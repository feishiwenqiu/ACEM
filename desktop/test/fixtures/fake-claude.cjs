// Stands in for `claude -p ... --output-format stream-json` in tests: checks the safety flags, reads the prompt from
// stdin and streams a reply the way Claude Code does. FAKE_CLAUDE_MODE=auth simulates a logged-out CLI,
// FAKE_CLAUDE_MODE=slow streams slowly (for cancellation).
'use strict';

const args = process.argv.slice(2);
const mode = process.env.FAKE_CLAUDE_MODE || '';
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

const required = [['-p'], ['--safe-mode'], ['--tools', ''], ['--strict-mcp-config'], ['--no-session-persistence']];
const missing = required.filter((seq) => {
  const i = args.indexOf(seq[0]);
  return i < 0 || (seq.length > 1 && args[i + 1] !== seq[1]);
});
const sys = args[args.indexOf('--system-prompt') + 1] || '';

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', async () => {
  out({ type: 'system', subtype: 'init', tools: [], mcp_servers: [], model: args[args.indexOf('--model') + 1] });
  if (mode === 'auth') {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' });
    process.exit(1);
  }
  if (missing.length || !sys.includes('输出格式')) {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: `bad args: ${JSON.stringify(missing)}` });
    process.exit(1);
  }
  const earlier = (prompt.match(/^主人：/gm) || []).length;
  const last = prompt.includes('主人现在说：') ? prompt.split('主人现在说：').pop() : prompt;
  const reply = JSON.stringify({
    emotion: 'composed',
    reply: `主人，您刚才说「${last.trim().slice(0, 12)}」。此前的对话有 ${earlier} 条。我会一直在这里。`,
  });
  for (let i = 0; i < reply.length; i += 4) {
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply.slice(i, i + 4) } } });
    await new Promise((r) => setTimeout(r, mode === 'slow' ? 80 : 2));
  }
  out({ type: 'result', subtype: 'success', is_error: false, result: reply });
});

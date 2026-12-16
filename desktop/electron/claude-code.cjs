// Chat through the locally installed Claude Code CLI (`claude -p`), using whatever account it is logged in with,
// so no separate API key is needed. Each turn is one headless run with every tool, MCP server, plugin, hook and
// CLAUDE.md switched off (--safe-mode, --tools "", --strict-mcp-config): it can only talk. The recent conversation
// travels in the prompt, so turns survive restarts and a turn is cancelled by ending its process.
'use strict';

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { EMOTIONS } = require('./chat-text.cjs');

const TURN_TIMEOUT_MS = 180_000;

/** Where `claude` is: an explicit path, then PATH, then the usual install locations. '' if not found. */
function findClaude(explicit = '') {
  const isFile = (p) => {
    try {
      return Boolean(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (explicit) return isFile(explicit) ? explicit : '';
  const names = process.platform === 'win32' ? ['claude.exe'] : ['claude'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const n of names) if (dir && isFile(path.join(dir, n))) return path.join(dir, n);
  }
  const home = os.homedir();
  const guesses =
    process.platform === 'win32'
      ? [path.join(home, '.local', 'bin', 'claude.exe')]
      : [path.join(home, '.local', 'bin', 'claude'), path.join(home, '.claude', 'local', 'claude'), '/usr/local/bin/claude'];
  return guesses.find(isFile) || '';
}

/** `claude --version`, e.g. "2.1.332 (Claude Code)"; '' if it does not run. */
function claudeVersion(exe) {
  return new Promise((resolve) => {
    if (!exe) return resolve('');
    execFile(exe, ['--version'], { timeout: 15_000, windowsHide: true, env: childEnv() }, (err, stdout) =>
      resolve(err ? '' : String(stdout).trim().split('\n')[0]),
    );
  });
}

// The app may have been started from inside a Claude Code session; its session variables must not leak into ours.
function childEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k === 'CLAUDECODE' || /^CLAUDE_(CODE|AGENT|PID|EFFORT|PREVIEW)/.test(k)) delete env[k];
  }
  return env;
}

/** The prompt for one turn: earlier turns as a transcript, then the new message. Pure, unit-tested. */
function buildPrompt(history, text) {
  if (!history.length) return text;
  const lines = history.map((m) => (m.role === 'user' ? `主人：${m.text}` : `你：${m.text}`));
  return `以下是你和主人最近的对话（最早的在前），供你参考上下文：\n\n${lines.join('\n')}\n\n主人现在说：${text}`;
}

const JSON_ONLY =
  `\n\n## 输出格式\n\n只输出一个 JSON 对象，不要代码块、不要任何其他文字：{"emotion": "${EMOTIONS.join('|')} 之一", "reply": "你的回复"}`;

/** Arguments for one headless turn. Pure, unit-tested. */
function buildArgs({ system, model, effort }) {
  const args = [
    '-p',
    '--safe-mode',
    '--tools',
    '',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--system-prompt',
    system + JSON_ONLY,
  ];
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  return args;
}

/**
 * Run one turn. The prompt goes in on stdin (no command-line length or quoting limits). Text deltas go to onText.
 * Resolves { ok: true, text } or { ok: false, code, message }; never rejects.
 */
function runTurn({ command, prefixArgs = [], system, prompt, model, effort, cwd, signal, onText }) {
  return new Promise((resolve) => {
    fs.mkdirSync(cwd, { recursive: true });
    const proc = spawn(command, [...prefixArgs, ...buildArgs({ system, model, effort })], {
      cwd,
      env: childEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let text = '';
    let result = null;
    let settled = false;
    const stderr = [];
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => {
      proc.kill();
      finish({ ok: false, code: 'CANCELLED', message: '已取消' });
    };
    const timer = setTimeout(() => {
      proc.kill();
      finish({ ok: false, code: 'TIMEOUT', message: `Claude Code ${TURN_TIMEOUT_MS / 1000} 秒内没有回复。` });
    }, TURN_TIMEOUT_MS);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);

    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
        text += ev.event.delta.text;
        onText(ev.event.delta.text);
      } else if (ev.type === 'result') {
        result = ev;
      }
    });
    readline.createInterface({ input: proc.stderr }).on('line', (line) => {
      stderr.push(line);
      if (stderr.length > 20) stderr.shift();
    });
    proc.on('error', (err) => finish({ ok: false, code: 'CLI_MISSING', message: `无法启动 Claude Code：${err.message}` }));
    proc.on('close', (code) => {
      if (result && !result.is_error && result.subtype === 'success') return finish({ ok: true, text });
      const detail = String((result && (result.result || result.subtype)) || stderr.slice(-3).join(' ') || `退出码 ${code}`).slice(0, 300);
      if (/log ?in|login|api key|unauthori[sz]ed|authenticat/i.test(detail)) {
        return finish({ ok: false, code: 'CLI_AUTH', message: `Claude Code 没有登录或登录已失效：在终端运行 claude 完成登录后再试。（${detail}）` });
      }
      finish({ ok: false, code: 'CLI_ERROR', message: `Claude Code 出错：${detail}` });
    });
    proc.stdin.on('error', () => {}); // the process may exit before reading everything
    proc.stdin.end(prompt);
  });
}

module.exports = { findClaude, claudeVersion, buildPrompt, buildArgs, runTurn, childEnv };

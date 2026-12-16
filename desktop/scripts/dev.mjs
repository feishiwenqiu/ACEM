// Runner: start the Vite dev server, then Electron pointed at it.
//   npm run dev             real voice (claude-lady CosyVoice worker)
//   npm run dev:fake        fake TTS engine (a tone) and a mock chat API (scripts/mock-anthropic.cjs), for UI work
//                           without the model, GPU or an account. Choose 本机 Claude Code in settings for real chat.
//   npm run selftest        fake engine + mock chat: speak once, chat once, check lip sync and the settings page, quit
//   npm run selftest:build  same, against the built renderer in dist/ (served as acem://app)
//   npm run selftest:dist   same, against the packaged release/win-unpacked/ACEM.exe (run `npm run dist:dir` first)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const has = (f) => process.argv.includes(f);
const packaged = has('--packaged');

let command = require('electron'); // resolves to the binary path in Node
let args = ['.'];
if (packaged) {
  command = path.join(root, 'release', 'win-unpacked', 'ACEM.exe');
  args = [];
  if (!fs.existsSync(command)) throw new Error(`${command} not found; run \`npm run dist:dir\` first`);
}

const env = { ...process.env };
// When launched from another Electron app's terminal this may be set and would turn Electron into plain Node.
delete env.ELECTRON_RUN_AS_NODE;
delete env.ACEM_RENDERER_URL;
delete env.ACEM_CHAT_BASE_URL;
delete env.ACEM_CHAT_API_KEY;
if (has('--fake')) env.ACEM_TTS_ENGINE = 'fake';
if (has('--selftest')) env.ACEM_SELFTEST = '1';

// The app must never borrow the credential of the Claude Code session that may have launched this script.
for (const k of Object.keys(env)) if (/^(ANTHROPIC_AUTH_TOKEN|ANTHROPIC_BASE_URL|CLAUDECODE|CLAUDE_CODE_)/.test(k)) delete env[k];

let mock = null;
if (has('--fake')) {
  const { startMockAnthropic } = require('./mock-anthropic.cjs');
  mock = await startMockAnthropic();
  env.ACEM_CHAT_BASE_URL = mock.url;
  env.ACEM_CHAT_API_KEY = mock.key;
  console.log(`[dev] mock chat API at ${mock.url}`);
}

let server = null;
if (!has('--prod') && !packaged) {
  const { createServer } = await import('vite');
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts') });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0];
  if (!url) throw new Error('Vite did not report a local URL');
  console.log(`[dev] renderer at ${url}`);
  env.ACEM_RENDERER_URL = url;
}

const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
child.on('exit', async (code) => {
  if (server) await server.close();
  if (mock) await mock.close();
  process.exit(code ?? 0);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());

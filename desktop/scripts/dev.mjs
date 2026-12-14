// Runner: start the Vite dev server, then Electron pointed at it.
//   npm run dev             real voice (claude-lady CosyVoice worker)
//   npm run dev:fake        fake TTS engine (a tone), for UI work without the model / GPU
//   npm run selftest        fake engine, speak once, check lip sync, quit
//   npm run selftest:build  same, against the built renderer in dist/ (served as acem://app)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron'); // resolves to the binary path in Node
const has = (f) => process.argv.includes(f);

const env = { ...process.env };
// When launched from another Electron app's terminal this may be set and would turn Electron into plain Node.
delete env.ELECTRON_RUN_AS_NODE;
delete env.ACEM_RENDERER_URL;
if (has('--fake')) env.ACEM_TTS_ENGINE = 'fake';
if (has('--selftest')) env.ACEM_SELFTEST = '1';

let server = null;
if (!has('--prod')) {
  const { createServer } = await import('vite');
  server = await createServer({ root, configFile: path.join(root, 'vite.config.ts') });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0];
  if (!url) throw new Error('Vite did not report a local URL');
  console.log(`[dev] renderer at ${url}`);
  env.ACEM_RENDERER_URL = url;
}

const child = spawn(electronPath, ['.'], { cwd: root, env, stdio: 'inherit' });
child.on('exit', async (code) => {
  if (server) await server.close();
  process.exit(code ?? 0);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());

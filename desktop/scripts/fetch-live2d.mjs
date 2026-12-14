// Download the Live2D Cubism Core runtime and an official sample model into public/live2d/ (git-ignored).
//
//   npm run fetch:live2d -- --accept                  Core + sample model "Hiyori"
//   npm run fetch:live2d -- --accept --model Mao      another sample from Live2D/CubismWebSamples
//   npm run fetch:live2d -- --accept --core-only
//
// These files are NOT redistributed by this repository:
//   * Cubism Core: Live2D Proprietary Software License
//     https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html
//   * Sample models: Free Material License Agreement + the terms of each model
//     https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html
// Passing --accept means you have read and accept those terms for your own use.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Node's fetch ignores HTTP(S)_PROXY unless NODE_USE_ENV_PROXY is set; re-run once with it.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
  });
  process.exit(r.status ?? 1);
}

const CORE_URL = 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';
const SAMPLES_REPO = 'https://raw.githubusercontent.com/Live2D/CubismWebSamples';
const SAMPLES_REFS = ['develop', 'master'];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const live2dDir = path.join(root, 'public', 'live2d');

if (!flag('--accept')) {
  console.log(`This downloads third-party files that are not part of ACEM:
  - Live2D Cubism Core (Live2D Proprietary Software License)
  - a Live2D sample model (Free Material License Agreement)
Read the licenses linked at the top of scripts/fetch-live2d.mjs, then run:
  npm run fetch:live2d -- --accept`);
  process.exit(1);
}

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function save(file, bytes) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
}

/** Relative path from a model3.json, refusing anything that would escape the model folder. */
function safeRel(rel) {
  const norm = path.posix.normalize(String(rel).replaceAll('\\', '/'));
  if (!norm || norm.startsWith('../') || norm === '..' || path.posix.isAbsolute(norm) || /^[a-z]+:/i.test(norm)) {
    throw new Error(`refusing unsafe path in model3.json: ${rel}`);
  }
  return norm;
}

function referencedFiles(json) {
  const refs = json.FileReferences ?? {};
  const files = new Set();
  const add = (f) => f && files.add(safeRel(f));
  add(refs.Moc);
  (refs.Textures ?? []).forEach(add);
  add(refs.Physics);
  add(refs.Pose);
  add(refs.DisplayInfo);
  add(refs.UserData);
  (refs.Expressions ?? []).forEach((e) => add(e.File));
  for (const group of Object.values(refs.Motions ?? {})) {
    for (const m of group) {
      add(m.File);
      add(m.Sound);
    }
  }
  return [...files];
}

async function fetchCore() {
  const file = path.join(live2dDir, 'core', 'live2dcubismcore.min.js');
  const bytes = await get(CORE_URL);
  await save(file, bytes);
  console.log(`core   ${(bytes.length / 1024).toFixed(0)} KB -> ${path.relative(root, file)}`);
}

async function fetchModel(name) {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`bad model name: ${name}`);
  let base;
  let jsonBytes;
  for (const ref of SAMPLES_REFS) {
    const candidate = `${SAMPLES_REPO}/${ref}/Samples/Resources/${name}/`;
    try {
      jsonBytes = await get(`${candidate}${name}.model3.json`);
      base = candidate;
      break;
    } catch (e) {
      console.log(`  (${ref}: ${e.message})`);
    }
  }
  if (!base) throw new Error(`sample model ${name} not found in Live2D/CubismWebSamples`);

  const modelDir = path.join(live2dDir, 'models', name);
  const json = JSON.parse(new TextDecoder().decode(jsonBytes));
  await save(path.join(modelDir, `${name}.model3.json`), jsonBytes);
  let total = jsonBytes.length;
  for (const rel of referencedFiles(json)) {
    const bytes = await get(base + rel.split('/').map(encodeURIComponent).join('/'));
    await save(path.join(modelDir, ...rel.split('/')), bytes);
    total += bytes.length;
  }
  console.log(`model  ${name}: ${(total / 1024 / 1024).toFixed(1)} MB -> ${path.relative(root, modelDir)}`);

  const indexFile = path.join(live2dDir, 'models.json');
  let index = [];
  try {
    index = JSON.parse(await fs.readFile(indexFile, 'utf8'));
  } catch {
    /* first model */
  }
  index = index.filter((m) => m.name !== name);
  index.push({ name, url: `./live2d/models/${name}/${name}.model3.json` });
  await fs.writeFile(indexFile, JSON.stringify(index, null, 2) + '\n');
}

await fetchCore();
if (!flag('--core-only')) await fetchModel(opt('--model', 'Hiyori'));
console.log('done. Restart the app (npm run dev) to load the model.');

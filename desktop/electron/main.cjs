// ACEM desktop — Electron main process.
// A transparent, frameless, always-on-top window that hosts the Live2D character. Transparent pixels are
// click-through (the renderer tells us when the pointer is over the character or the dock). Voice comes from
// the claude-lady bridge (spawned as a child process, loopback + token only). Chat runs here too (electron/chat.cjs):
// through the local Claude Code CLI or the Anthropic API, so no credential ever reaches the renderer.
'use strict';

const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  safeStorage,
  screen,
  Tray,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Bridge, isLadyRoot, ladyPythonPath } = require('./bridge.cjs');
const { ChatService, FALLBACK_PERSONA } = require('./chat.cjs');
const { normEmotion } = require('./chat-text.cjs');
const { findClaude } = require('./claude-code.cjs');
const { mergeSettings, normalizeSettings, SecretStore } = require('./settings.cjs');

const SELFTEST = process.env.ACEM_SELFTEST === '1';
const SELFTEST_SHOT = process.env.ACEM_SELFTEST_SHOT || '';
// A packaged build always shows its own bundled renderer; the dev-server URL is for `npm run dev` only.
const RENDERER_URL = app.isPackaged ? '' : process.env.ACEM_RENDERER_URL || '';
// `npm run dev:fake` / selftest point chat at scripts/mock-anthropic.cjs. Never honoured by a normal packaged run.
const DEV_CHAT =
  (!app.isPackaged || SELFTEST) && process.env.ACEM_CHAT_BASE_URL
    ? { baseUrl: process.env.ACEM_CHAT_BASE_URL, apiKey: process.env.ACEM_CHAT_API_KEY || '' }
    : null;
const BASE_W = 400;
const BASE_H = 620;
const MAX_TEXT = 300;

const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const APP_ORIGIN = 'acem://app';

// From source and as ACEM.exe the app is named "ACEM" (productName). Give source runs their own profile, and with
// it their own single-instance lock, so an ACEM.exe sitting in the tray doesn't swallow `npm run dev`. Selftests
// start from an empty profile every time.
if (SELFTEST) {
  const dir = path.join(app.getPath('appData'), 'ACEM-selftest');
  fs.rmSync(dir, { recursive: true, force: true });
  app.setPath('userData', dir);
} else if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'ACEM-dev'));
}

// Speech may start without a click (chat replies, greetings), so allow audio without a user gesture.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// The built renderer is served from acem://app/ rather than file:// so fetch() (models.json, model files) works
// and the page has a real origin for its CSP.
protocol.registerSchemesAsPrivileged([
  { scheme: 'acem', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

function serveDist() {
  protocol.handle('acem', (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response('not found', { status: 404 });
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(DIST_DIR, '.' + rel);
    if (file !== DIST_DIR && !file.startsWith(DIST_DIR + path.sep)) return new Response('forbidden', { status: 403 });
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

function pageUrl(page) {
  return RENDERER_URL ? new URL(page, RENDERER_URL).toString() : `${APP_ORIGIN}/${page}`;
}

/** @type {BrowserWindow | null} */
let win = null;
/** @type {BrowserWindow | null} */
let settingsWin = null;
/** @type {Tray | null} */
let tray = null;
let cursorTimer = null;
let dragTimer = null;
let lastCursor = '';
let hotkeyOk = true;
/** Models the renderer found (public/live2d/models.json), what each slot resolves to, and what it shows. */
let rendererModels = { list: [], slots: { regular: '', chibi: '' }, current: '', variant: 'regular' };
const VARIANT_TEXT = { regular: '常规', chibi: 'Q版' };

// --- config.json: settings, window position, claude-lady folder ---------------------------------------------------

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

function writeConfig(patch) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...readConfig(), ...patch }, null, 2));
}

let settings = normalizeSettings(readConfig().settings);
// `ACEM_SELFTEST_ENGINE=claude-code npm run selftest` runs the chat check through the real local CLI (uses its quota).
if (SELFTEST && process.env.ACEM_SELFTEST_ENGINE) {
  settings = mergeSettings(settings, { chat: { engine: process.env.ACEM_SELFTEST_ENGINE } });
}
const secrets = new SecretStore({ file: path.join(app.getPath('userData'), 'secrets.json'), safeStorage });
// The decrypted key lives only in this process, loaded once the app is ready (safeStorage needs that).
let apiKey = '';
let keyStorage = false;
async function loadSecrets() {
  keyStorage = await secrets.available();
  apiKey = await secrets.get();
}

// --- Where the claude-lady voice module lives -------------------------------------------------------------------
// From source it is the sibling folder in the repo. A packaged ACEM.exe cannot carry the Python venv, so it uses,
// in order: ACEM_LADY_ROOT, the folder the user picked earlier (userData/config.json), or a `claude-lady` folder
// next to / above the exe (a build run from release/ inside the repo finds the checkout this way).

function findLadyRoot() {
  if (process.env.ACEM_LADY_ROOT) return path.resolve(process.env.ACEM_LADY_ROOT);
  if (!app.isPackaged) return path.resolve(__dirname, '..', '..', 'claude-lady');
  const saved = readConfig().ladyRoot;
  if (typeof saved === 'string' && isLadyRoot(saved)) return saved;
  // PORTABLE_EXECUTABLE_DIR: the portable exe runs from a temp copy; this is where the user keeps it.
  const starts = [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.execPath)].filter(Boolean);
  for (const start of starts) {
    let dir = start;
    for (let i = 0; i < 6; i++) {
      const candidate = path.join(dir, 'claude-lady');
      if (isLadyRoot(candidate)) return candidate;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return '';
}

async function chooseLadyRoot() {
  const r = await dialog.showOpenDialog({
    title: '选择 claude-lady 语音模块目录',
    properties: ['openDirectory'],
    defaultPath: bridge.ladyRoot || undefined,
  });
  if (r.canceled || !r.filePaths[0]) return false;
  let root = r.filePaths[0];
  // Picking the repo root (the folder that contains claude-lady) is fine too.
  if (!isLadyRoot(root) && isLadyRoot(path.join(root, 'claude-lady'))) root = path.join(root, 'claude-lady');
  if (!isLadyRoot(root)) {
    await dialog.showMessageBox({
      type: 'warning',
      title: 'ACEM',
      message: '这个文件夹不是装好的 claude-lady 语音模块',
      detail: `没有找到 ${path.relative(root, ladyPythonPath(root))}。请选择 claude-lady 文件夹本身，并先在里面运行 scripts\\setup.ps1。`,
    });
    return false;
  }
  writeConfig({ ladyRoot: root });
  bridge.ladyRoot = root;
  personaCache = '';
  bridge.restart();
  return true;
}

const bridge = new Bridge({ ladyRoot: findLadyRoot(), engine: process.env.ACEM_TTS_ENGINE });
bridge.on('state', (s) => {
  console.log('[bridge state]', s.phase, s.message);
  sendToMain('bridge:state', s);
  sendToSettings('settings:state', settingsState());
});

// --- Chat ----------------------------------------------------------------------------------------------------------

let claudeCache = { at: 0, exe: '' };
function claudeExe() {
  if (Date.now() - claudeCache.at > 30_000) claudeCache = { at: Date.now(), exe: findClaude(process.env.ACEM_CLAUDE_PATH || '') };
  return claudeCache.exe;
}

/** Which engine and credential the next turn uses. The key itself stays in this process. */
function getCredential() {
  const engine = settings.chat.engine;
  if (DEV_CHAT && engine !== 'claude-code') {
    return { engine: 'api', apiKey: DEV_CHAT.apiKey, baseUrl: DEV_CHAT.baseUrl, source: 'dev' };
  }
  const apiSource = apiKey ? 'saved' : process.env.ANTHROPIC_API_KEY ? 'env' : '';
  if (engine === 'api' || (engine === 'auto' && apiSource)) {
    return { engine: 'api', apiKey: apiKey || undefined, source: apiSource || 'none' };
  }
  if (engine === 'claude-code' || claudeExe()) return { engine: 'claude-code', source: claudeExe() ? 'claude-code' : 'none' };
  return { engine: 'api', source: 'none' };
}

let personaCache = '';
async function getPersona() {
  if (personaCache) return personaCache;
  if (bridge.state.phase === 'ready') {
    try {
      const r = await bridge.persona();
      const md = r && r.persona && r.persona.prompt_markdown;
      if (typeof md === 'string' && md.trim()) personaCache = md.trim();
    } catch (e) {
      console.warn('[chat] persona not available from the voice bridge:', e && e.message ? e.message : e);
    }
  }
  return personaCache || FALLBACK_PERSONA;
}

const chat = new ChatService({
  // Chromium's network stack: it follows the system proxy, which Node's own fetch ignores on this kind of setup.
  fetch: (input, init) => net.fetch(input, init),
  historyFile: path.join(app.getPath('userData'), 'chat-history.json'),
  getSettings: () => settings.chat,
  getCredential,
  getPersona,
  cli: {
    cwd: path.join(app.getPath('userData'), 'claude-chat'),
    resolve: () => (claudeExe() ? { command: claudeExe(), prefixArgs: [] } : null),
  },
});
chat.on('event', (e) => sendToMain('chat:event', e));

function chatSummary() {
  const c = getCredential();
  return { engine: c.engine, source: c.source, model: settings.chat.model };
}

// --- Settings --------------------------------------------------------------------------------------------------

/** What the character window needs to know (no secrets). */
function publicSettings() {
  return {
    voice: settings.voice,
    character: settings.character,
    behavior: settings.behavior,
    hotkey: hotkeyOk ? settings.window.hotkey : '',
    chat: chatSummary(),
    selftest: SELFTEST, // no greeting or idle lines while the selftest drives the page
  };
}

/** Everything the settings window shows. */
function settingsState() {
  return {
    settings,
    key: secrets.status(),
    keyStorage,
    envKey: Boolean(process.env.ANTHROPIC_API_KEY),
    claudePath: claudeExe(),
    chat: chatSummary(),
    models: rendererModels,
    hotkeyOk,
    packaged: app.isPackaged,
    dev: Boolean(DEV_CHAT),
    version: app.getVersion(),
    voice: { phase: bridge.state.phase, message: bridge.state.message, ladyRoot: bridge.ladyRoot || '' },
  };
}

function saveSettings(next) {
  const prev = settings;
  settings = next;
  writeConfig({ settings });
  if (prev.window.alwaysOnTop !== next.window.alwaysOnTop && win) win.setAlwaysOnTop(next.window.alwaysOnTop);
  if (prev.character.scale !== next.character.scale) applyScale();
  if (prev.window.hotkey !== next.window.hotkey) registerHotkey();
  if (prev.window.openAtLogin !== next.window.openAtLogin) applyLoginItem();
  broadcastSettings();
}

function broadcastSettings() {
  sendToMain('settings:changed', publicSettings());
  sendToSettings('settings:state', settingsState());
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function sendToMain(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function sendToSettings(channel, payload) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send(channel, payload);
}

// --- Character window --------------------------------------------------------------------------------------------

function windowSize() {
  const s = settings.character.scale;
  return { width: Math.round(BASE_W * s), height: Math.round(BASE_H * s) };
}

function defaultBounds() {
  const { width, height } = windowSize();
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height, width, height };
}

/** The saved position if at least half the window would be on a screen, else bottom-right of the primary screen. */
function initialBounds() {
  const { width, height } = windowSize();
  const saved = readConfig().windowPos;
  if (!SELFTEST && saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const r = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
    const wa = screen.getDisplayMatching(r).workArea;
    const ix = Math.max(0, Math.min(r.x + width, wa.x + wa.width) - Math.max(r.x, wa.x));
    const iy = Math.max(0, Math.min(r.y + height, wa.y + wa.height) - Math.max(r.y, wa.y));
    if (ix * iy >= width * height * 0.5) return r;
  }
  return defaultBounds();
}

function savePosition() {
  if (!win || win.isDestroyed() || SELFTEST) return;
  const [x, y] = win.getPosition();
  writeConfig({ windowPos: { x, y } });
}

/** Resize for the current scale, keeping the bottom-right corner (where the character stands) in place. */
function applyScale() {
  if (!win || win.isDestroyed()) return;
  const b = win.getBounds();
  const { width, height } = windowSize();
  win.setBounds({ x: b.x + b.width - width, y: b.y + b.height - height, width, height });
  savePosition();
}

function createWindow() {
  const bounds = initialBounds();
  console.log(`[window] ${bounds.width}x${bounds.height} at ${bounds.x},${bounds.y}`);
  win = new BrowserWindow({
    ...bounds,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: settings.window.alwaysOnTop,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    title: 'ACEM',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win && win.show());
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => {
    win = null;
    stopCursorFeed();
  });

  win.loadURL(pageUrl('index.html'));

  // Start click-through; the renderer turns it off while the pointer is over the character or the dock.
  win.setIgnoreMouseEvents(true, { forward: true });
  startCursorFeed();
}

// Feed the global cursor position (window coordinates) so the character can look at it anywhere on screen.
function startCursorFeed() {
  stopCursorFeed();
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const key = `${p.x - b.x},${p.y - b.y}`;
    if (key === lastCursor) return;
    lastCursor = key;
    win.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y });
  }, 33);
}

function stopCursorFeed() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = null;
}

// Window dragging follows the global cursor; robust with a transparent, click-through window.
function startDrag() {
  if (!win || dragTimer) return;
  const start = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();
  dragTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return endDrag();
    const p = screen.getCursorScreenPoint();
    win.setPosition(wx + p.x - start.x, wy + p.y - start.y);
  }, 10);
}

function endDrag() {
  if (!dragTimer) return;
  clearInterval(dragTimer);
  dragTimer = null;
  savePosition();
}

/** Global hotkey / tray: bring her up with the input box focused. */
function summon() {
  if (!win) createWindow();
  else win.show();
  if (tray) tray.setContextMenu(buildTrayMenu());
  if (!win) return;
  win.focus();
  win.webContents.focus();
  win.webContents.send('app:focus-input');
}

function toggleVisible() {
  if (!win) return createWindow();
  if (win.isVisible()) win.hide();
  else win.show();
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function resetPosition() {
  if (!win) return;
  win.setBounds(defaultBounds());
  savePosition();
}

function registerHotkey() {
  globalShortcut.unregisterAll();
  hotkeyOk = true;
  const acc = settings.window.hotkey;
  if (!acc || SELFTEST) return;
  try {
    hotkeyOk = globalShortcut.register(acc, summon);
  } catch {
    hotkeyOk = false;
  }
  if (!hotkeyOk) console.warn(`[hotkey] ${acc} is taken by another program`);
}

function applyLoginItem() {
  if (!app.isPackaged) return; // a source run would register electron.exe itself
  // The portable build runs from a temp copy; register the exe the user actually keeps.
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  app.setLoginItemSettings({ openAtLogin: settings.window.openAtLogin, path: exe });
}

// --- Settings window -------------------------------------------------------------------------------------------

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return settingsWin;
  }
  settingsWin = new BrowserWindow({
    width: 560,
    height: 760,
    minWidth: 460,
    minHeight: 480,
    title: 'ACEM 设置',
    backgroundColor: '#fbf6f8',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  settingsWin.removeMenu();
  settingsWin.once('ready-to-show', () => settingsWin && settingsWin.show());
  settingsWin.webContents.on('will-navigate', (e) => e.preventDefault());
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
  settingsWin.loadURL(pageUrl('settings.html'));
  return settingsWin;
}

// --- Tray ------------------------------------------------------------------------------------------------------

function trayIcon() {
  // 32x32 BGRA soft-pink dot, drawn at runtime so the repo needs no binary icon yet.
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 15.5, y - 15.5);
      const a = Math.max(0, Math.min(1, 14.5 - d));
      const i = (y * size + x) * 4;
      buf[i] = 190; // B
      buf[i + 1] = 130; // G
      buf[i + 2] = 245; // R
      buf[i + 3] = Math.round(a * 255);
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
}

/** Tray submenu: switch between the regular and chibi slots, and pick the model for each slot. */
function characterMenu() {
  const { list, slots, current } = rendererModels;
  const labelOf = (name) => list.find((m) => m.name === name)?.label || name;
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = ['regular', 'chibi'].map((v) => ({
    label: `${VARIANT_TEXT[v]}（${slots[v] ? labelOf(slots[v]) : '未设置'}）`,
    type: 'radio',
    checked: Boolean(current) && current === slots[v] && rendererModels.variant === v,
    enabled: Boolean(slots[v]),
    click: () => saveSettings(mergeSettings(settings, { character: { variant: v } })),
  }));
  if (list.length > 1) {
    items.push({ type: 'separator' });
    for (const v of ['regular', 'chibi']) {
      items.push({
        label: `${VARIANT_TEXT[v]}形象用…`,
        submenu: list.map((m) => ({
          label: m.label,
          type: 'radio',
          checked: m.name === slots[v],
          click: () => saveSettings(mergeSettings(settings, { character: { [v]: m.name, variant: v } })),
        })),
      });
    }
  }
  return items;
}

function buildTrayMenu() {
  const scales = [0.7, 0.85, 1, 1.15, 1.3, 1.5];
  const hotkey = hotkeyOk && settings.window.hotkey ? `（${settings.window.hotkey}）` : '';
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const items = [
    { label: win && win.isVisible() ? '隐藏角色' : '显示角色', click: toggleVisible },
    { label: `和她说话${hotkey}`, click: summon },
    { type: 'separator' },
    {
      label: '总在最前',
      type: 'checkbox',
      checked: settings.window.alwaysOnTop,
      click: (item) => saveSettings(mergeSettings(settings, { window: { alwaysOnTop: item.checked } })),
    },
    {
      label: '大小',
      submenu: scales.map((s) => ({
        label: `${Math.round(s * 100)}%`,
        type: 'radio',
        checked: Math.abs(settings.character.scale - s) < 0.001,
        click: () => saveSettings(mergeSettings(settings, { character: { scale: s } })),
      })),
    },
  ];
  if (rendererModels.list.length) items.push({ label: '形象', submenu: characterMenu() });
  items.push(
    { label: '回到右下角', click: resetPosition },
    { type: 'separator' },
    { label: '设置…', click: () => openSettings() },
    {
      label: '清空对话记忆',
      click: () => {
        chat.clear();
        sendToMain('chat:cleared', null);
      },
    },
    { type: 'separator' },
    { label: '重启语音服务', click: () => bridge.restart() },
    { label: '选择语音模块目录…', click: () => void chooseLadyRoot() },
    { label: '重新加载界面', click: () => win && win.webContents.reload() },
    { label: '开发者工具', click: () => win && win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: '退出 ACEM', click: () => app.quit() },
  );
  return Menu.buildFromTemplate(items);
}

// --- Selftest --------------------------------------------------------------------------------------------------

/** Screenshot for the selftest; a locked or sleeping screen has nothing to capture, which is not a failure. */
async function capture(w, file) {
  try {
    const img = await w.webContents.capturePage();
    if (img.isEmpty()) return 'empty (screen locked?)';
    fs.writeFileSync(file, img.toPNG());
    return file;
  } catch (e) {
    return `not captured: ${e && e.message ? e.message : e}`;
  }
}

/** Selftest step: switch to the chibi slot and back; skipped when only one slot has a model. */
async function checkVariantSwitch(wait) {
  const { regular, chibi } = rendererModels.slots;
  if (!regular || !chibi || regular === chibi) return { ok: true, skipped: 'needs two different models in the slots' };
  const shows = async (variant, name, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end && !(rendererModels.current === name && rendererModels.variant === variant)) await wait(100);
    return rendererModels.current === name && rendererModels.variant === variant;
  };
  const origin = () => win.webContents.executeJavaScript('performance.timeOrigin', true);
  const before = await origin();

  // Changing the slot that is not on screen still reaches the tray and settings (the page re-reports).
  saveSettings(mergeSettings(settings, { character: { chibi: regular } }));
  let end = Date.now() + 5000;
  while (Date.now() < end && rendererModels.slots.chibi !== regular) await wait(100);
  const slotReported = rendererModels.slots.chibi === regular;
  saveSettings(mergeSettings(settings, { character: { chibi: '' } }));
  end = Date.now() + 5000;
  while (Date.now() < end && rendererModels.slots.chibi !== chibi) await wait(100);

  // The dock's ⇄ button: page -> character:variant -> settings -> page swaps the model.
  await win.webContents.executeJavaScript("document.getElementById('swap').click()", true);
  const toChibi = await shows('chibi', chibi, 20_000);
  let screenshot;
  if (toChibi && process.env.ACEM_SELFTEST_CHIBI_SHOT) {
    await wait(600);
    screenshot = await capture(win, process.env.ACEM_SELFTEST_CHIBI_SHOT);
  }
  saveSettings(mergeSettings(settings, { character: { variant: 'regular' } }));
  const back = await shows('regular', regular, 20_000);
  const reloaded = (await origin()) !== before;
  return { ok: slotReported && toChibi && back && !reloaded, regular, chibi, slotReported, toChibi, back, reloaded, screenshot };
}

// `npm run selftest`: wait for the page and the voice bridge, run the page's checks (speech, lip sync, chat against
// the mock API), resize, open the settings page, report, optionally screenshot, quit.
async function runSelfTest() {
  const deadline = Date.now() + 90_000;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  while (Date.now() < deadline && (!win || win.webContents.isLoading() || bridge.state.phase !== 'ready')) {
    if (bridge.state.phase === 'error') break;
    await wait(250);
  }
  let result;
  try {
    if (bridge.state.phase !== 'ready') throw new Error(`bridge ${bridge.state.phase}: ${bridge.state.message}`);
    result = await win.webContents.executeJavaScript('window.__acemSelfTest()', true);
    if (SELFTEST_SHOT) {
      await wait(300);
      result.screenshot = await capture(win, SELFTEST_SHOT);
    }

    // Scale: the window grows from its bottom-right corner and the setting persists.
    const before = win.getBounds();
    saveSettings(mergeSettings(settings, { character: { scale: 1.2 } }));
    const after = win.getBounds();
    result.scale = {
      ok: after.width === Math.round(BASE_W * 1.2) && after.x + after.width === before.x + before.width,
      width: after.width,
      saved: normalizeSettings(readConfig().settings).character.scale,
    };
    saveSettings(mergeSettings(settings, { character: { scale: 1 } }));

    // Regular <-> chibi: the page swaps the model in place (no reload) and reports what it shows.
    result.variant = await checkVariantSwitch(wait);

    // API key storage: the real OS keystore round trip (encrypted at rest, decrypts back, clears).
    const dummy = 'selftest-not-a-real-key-0123456789';
    if (keyStorage) {
      const saved = await secrets.set(dummy);
      const raw = fs.existsSync(secrets.file) ? fs.readFileSync(secrets.file, 'utf8') : '';
      const back = await secrets.get();
      secrets.clear();
      result.secrets = {
        ok: saved.ok && back === dummy && raw.length > 0 && !raw.includes(dummy) && !fs.existsSync(secrets.file),
        available: true,
      };
    } else {
      result.secrets = { ok: true, available: false };
    }

    // Settings page: loads, renders its sections, sees no API key.
    const sw = openSettings();
    const t0 = Date.now();
    while (sw.webContents.isLoading() && Date.now() - t0 < 15_000) await wait(100);
    await wait(800);
    result.settingsPage = await sw.webContents.executeJavaScript(
      `({
        sections: document.querySelectorAll("section").length,
        ready: window.__acemSettingsReady === true,
        key: document.getElementById("key-status")?.textContent ?? null,
        engine: document.getElementById("engine-status")?.textContent ?? null,
        slots: ["regular", "chibi"].map((v) => [...document.querySelectorAll("#char-" + v + " option")].map((o) => o.text).join("|")),
        credit: document.getElementById("char-credit")?.textContent ?? null,
      })`,
      true,
    );
    if (process.env.ACEM_SELFTEST_SETTINGS_SHOT) {
      result.settingsPage.screenshot = await capture(sw, process.env.ACEM_SELFTEST_SETTINGS_SHOT);
    }
    sw.close();
    result.ok = Boolean(
      result.ok &&
        result.scale.ok &&
        result.variant.ok &&
        result.secrets.ok &&
        result.settingsPage.ready &&
        result.settingsPage.sections >= 4,
    );
  } catch (e) {
    result = { ...(result || {}), ok: false, error: String(e && e.message ? e.message : e) };
  }
  console.log(`[selftest] ${JSON.stringify(result)}`);
  app.exit(result.ok ? 0 : 1);
}

// First run of an installed build: it cannot guess where the repo is, so ask once (the tray item can change it later).
async function offerChooseLadyRoot() {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: 'ACEM',
    message: '没有找到 claude-lady 语音模块',
    detail: '角色可以先显示，但要说话需要指定 claude-lady 文件夹（需已运行过 scripts\\setup.ps1）。\n以后也可以在托盘菜单「选择语音模块目录…」里修改。',
    buttons: ['选择目录…', '稍后'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await chooseLadyRoot();
}

// --- IPC: character window ---------------------------------------------------------------------------------------

function fromOurWindow(event) {
  return win && !win.isDestroyed() && event.sender === win.webContents;
}

function fromSettingsWindow(event) {
  return settingsWin && !settingsWin.isDestroyed() && event.sender === settingsWin.webContents;
}

ipcMain.handle('bridge:get-state', (event) => (fromOurWindow(event) ? bridge.state : null));

ipcMain.handle('voice:health', async (event) => {
  if (!fromOurWindow(event)) return null;
  try {
    return await bridge.health();
  } catch (e) {
    return { status: 'error', code: 'BRIDGE_UNREACHABLE', message: String(e && e.message ? e.message : e) };
  }
});

ipcMain.handle('voice:speak', async (event, text, emotion) => {
  if (!fromOurWindow(event)) return null;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) {
    return { status: 'error', code: 'INVALID_INPUT', message: `文本需为 1–${MAX_TEXT} 字` };
  }
  try {
    return await bridge.synthesize(text.trim(), normEmotion(emotion));
  } catch (e) {
    return { status: 'error', code: 'BRIDGE_UNREACHABLE', message: String(e && e.message ? e.message : e) };
  }
});

ipcMain.handle('chat:send', (event, text) => (fromOurWindow(event) ? chat.send(text) : null));
ipcMain.handle('chat:cancel', (event) => {
  if (fromOurWindow(event)) chat.cancel();
});
ipcMain.handle('chat:history', (event) => (fromOurWindow(event) ? chat.history(50) : []));
ipcMain.handle('settings:public', (event) => (fromOurWindow(event) ? publicSettings() : null));

ipcMain.on('app:open-settings', (event) => {
  if (fromOurWindow(event)) openSettings();
});

ipcMain.on('character:variant', (event, variant) => {
  if (!fromOurWindow(event) || (variant !== 'regular' && variant !== 'chibi')) return;
  if (settings.character.variant !== variant) saveSettings(mergeSettings(settings, { character: { variant } }));
});

ipcMain.on('window:scale-step', (event, dir) => {
  if (!fromOurWindow(event)) return;
  const step = dir > 0 ? 0.05 : -0.05;
  saveSettings(mergeSettings(settings, { character: { scale: settings.character.scale + step } }));
});

ipcMain.on('renderer:models', (event, report) => {
  if (!fromOurWindow(event) || !report || typeof report !== 'object') return;
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const list = (Array.isArray(report.list) ? report.list : [])
    .filter((m) => m && typeof m.name === 'string' && m.name)
    .slice(0, 50)
    .map((m) => ({
      name: str(m.name, 100),
      label: str(m.label, 40) || str(m.name, 40),
      variant: m.variant === 'regular' || m.variant === 'chibi' ? m.variant : '',
      credit: str(m.credit, 300),
    }));
  const known = (n) => (list.some((m) => m.name === n) ? n : '');
  rendererModels = {
    list,
    slots: { regular: known(report.slots?.regular), chibi: known(report.slots?.chibi) },
    current: known(report.current),
    variant: report.variant === 'chibi' ? 'chibi' : 'regular',
  };
  if (tray) tray.setContextMenu(buildTrayMenu());
  sendToSettings('settings:state', settingsState());
});

ipcMain.on('window:set-ignore-mouse', (event, ignore) => {
  if (!fromOurWindow(event)) return;
  if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
  else win.setIgnoreMouseEvents(false);
});

ipcMain.on('window:drag', (event, phase) => {
  if (!fromOurWindow(event)) return;
  if (phase === 'start') startDrag();
  else endDrag();
});

// --- IPC: settings window --------------------------------------------------------------------------------------

ipcMain.handle('settings:get', (event) => (fromSettingsWindow(event) ? settingsState() : null));

ipcMain.handle('settings:save', (event, patch) => {
  if (!fromSettingsWindow(event)) return null;
  saveSettings(mergeSettings(settings, patch));
  return settingsState();
});

ipcMain.handle('settings:set-key', async (event, key) => {
  if (!fromSettingsWindow(event)) return null;
  const r = await secrets.set(key);
  if (r.ok) apiKey = String(key).trim();
  broadcastSettings();
  return { ...r, state: settingsState() };
});

ipcMain.handle('settings:clear-key', (event) => {
  if (!fromSettingsWindow(event)) return null;
  secrets.clear();
  apiKey = '';
  broadcastSettings();
  return settingsState();
});

ipcMain.handle('settings:test-chat', async (event) => (fromSettingsWindow(event) ? chat.test() : null));

ipcMain.handle('settings:clear-history', (event) => {
  if (!fromSettingsWindow(event)) return null;
  chat.clear();
  sendToMain('chat:cleared', null);
  return { ok: true };
});

ipcMain.handle('settings:choose-lady', async (event) => {
  if (!fromSettingsWindow(event)) return null;
  await chooseLadyRoot();
  return settingsState();
});

ipcMain.handle('settings:restart-voice', (event) => {
  if (!fromSettingsWindow(event)) return null;
  bridge.restart();
  return settingsState();
});

// --- App lifecycle ---------------------------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  if (SELFTEST) {
    console.log('[selftest] {"ok":false,"error":"another ACEM instance is already running"}');
    app.exit(1);
  } else {
    app.quit();
  }
} else {
  app.on('second-instance', () => summon());

  app.whenReady().then(async () => {
    await loadSecrets();
    if (!RENDERER_URL) serveDist();
    createWindow();
    tray = new Tray(trayIcon());
    tray.setToolTip('ACEM');
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', toggleVisible);
    registerHotkey();
    if (settings.window.openAtLogin) applyLoginItem(); // keep the registered path current
    bridge.start();
    if (SELFTEST) void runSelfTest();
    else if (!bridge.ladyRoot) void offerChooseLadyRoot();
  });

  app.on('window-all-closed', () => {
    /* keep running in the tray */
  });

  app.on('before-quit', () => {
    endDrag();
    stopCursorFeed();
    chat.cancel();
    bridge.stop();
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
}

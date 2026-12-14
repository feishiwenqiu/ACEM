// ACEM desktop — Electron main process.
// A transparent, frameless, always-on-top window that hosts the Live2D character. Transparent pixels are
// click-through (the renderer tells us when the pointer is over the character or the dock). Voice comes from
// the claude-lady bridge (spawned as a child process, loopback + token only).
'use strict';

const { app, BrowserWindow, ipcMain, Menu, nativeImage, net, protocol, screen, Tray } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Bridge } = require('./bridge.cjs');

const RENDERER_URL = process.env.ACEM_RENDERER_URL || '';
const LADY_ROOT = process.env.ACEM_LADY_ROOT || path.resolve(__dirname, '..', '..', 'claude-lady');
const WIN_W = 400;
const WIN_H = 620;
const MAX_TEXT = 300;
const EMOTIONS = new Set(['composed', 'pleased', 'concerned', 'surprised']);
const SELFTEST = process.env.ACEM_SELFTEST === '1';
const SELFTEST_SHOT = process.env.ACEM_SELFTEST_SHOT || '';

const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const APP_ORIGIN = 'acem://app';

// Speech may be triggered without a click (later: by the chat model), so allow audio without a user gesture.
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

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let cursorTimer = null;
let dragTimer = null;
let lastCursor = '';
let alwaysOnTop = true;

const bridge = new Bridge({ ladyRoot: LADY_ROOT, engine: process.env.ACEM_TTS_ENGINE });
bridge.on('state', (s) => {
  console.log('[bridge state]', s.phase, s.message);
  if (win && !win.isDestroyed()) win.webContents.send('bridge:state', s);
});

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x: workArea.x + workArea.width - WIN_W - 24,
    y: workArea.y + workArea.height - WIN_H,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop,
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

  win.loadURL(RENDERER_URL || `${APP_ORIGIN}/index.html`);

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
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
}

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

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: win && win.isVisible() ? '隐藏角色' : '显示角色', click: toggleVisible },
    {
      label: '总在最前',
      type: 'checkbox',
      checked: alwaysOnTop,
      click: (item) => {
        alwaysOnTop = item.checked;
        if (win) win.setAlwaysOnTop(alwaysOnTop);
      },
    },
    { label: '回到右下角', click: resetPosition },
    { type: 'separator' },
    { label: '重启语音服务', click: () => { bridge.stop(); setTimeout(() => bridge.start(), 1500); } },
    { label: '重新加载界面', click: () => win && win.webContents.reload() },
    { label: '开发者工具', click: () => win && win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: '退出 ACEM', click: () => app.quit() },
  ]);
}

function toggleVisible() {
  if (!win) return createWindow();
  if (win.isVisible()) win.hide();
  else win.show();
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function resetPosition() {
  if (!win) return;
  const { workArea } = screen.getPrimaryDisplay();
  win.setPosition(workArea.x + workArea.width - WIN_W - 24, workArea.y + workArea.height - WIN_H);
}

// `npm run selftest`: wait for the page and the voice bridge, speak one line, report, optionally screenshot, quit.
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
      const img = await win.webContents.capturePage();
      fs.writeFileSync(SELFTEST_SHOT, img.toPNG());
      result.screenshot = SELFTEST_SHOT;
    }
  } catch (e) {
    result = { ok: false, error: String(e && e.message ? e.message : e) };
  }
  console.log(`[selftest] ${JSON.stringify(result)}`);
  app.exit(result.ok ? 0 : 1);
}

function fromOurWindow(event) {
  return win && !win.isDestroyed() && event.sender === win.webContents;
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
  if (!EMOTIONS.has(emotion)) emotion = 'composed';
  try {
    return await bridge.synthesize(text.trim(), emotion);
  } catch (e) {
    return { status: 'error', code: 'BRIDGE_UNREACHABLE', message: String(e && e.message ? e.message : e) };
  }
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    if (!RENDERER_URL) serveDist();
    createWindow();
    tray = new Tray(trayIcon());
    tray.setToolTip('ACEM');
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', toggleVisible);
    bridge.start();
    if (SELFTEST) void runSelfTest();
  });

  app.on('window-all-closed', () => {
    /* keep running in the tray */
  });

  app.on('before-quit', () => {
    endDrag();
    stopCursorFeed();
    bridge.stop();
  });
}

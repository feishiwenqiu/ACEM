// User settings (userData/config.json, key "settings") and the encrypted API key (userData/secrets.json).
// normalizeSettings is pure and unit-tested; the stores take their file paths and Electron's safeStorage as arguments.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MODEL = 'claude-opus-5-5';
const EFFORTS = ['low', 'medium', 'high'];
const ENGINES = ['auto', 'claude-code', 'api'];
const IDLE_CHOICES = [0, 10, 30, 60];
// Two character slots the user switches between: a regular-proportion one and a chibi (Q版) one.
const VARIANTS = ['regular', 'chibi'];

const DEFAULTS = Object.freeze({
  // engine: auto = an API key if one is set, else the local Claude Code CLI.
  chat: { engine: 'auto', model: DEFAULT_MODEL, effort: 'low', baseUrl: '', historyTurns: 12 },
  voice: { autoSpeak: true },
  // regular / chibi: model names (public/live2d/models.json) chosen for each slot; '' = the first fitting one.
  character: { variant: 'regular', regular: '', chibi: '', scale: 1 },
  behavior: { greeting: true, tapTalk: true, idleMinutes: 0 },
  window: { alwaysOnTop: true, hotkey: 'Control+Alt+L', openAtLogin: false },
});

const pick = (v, ok, dflt) => (ok(v) ? v : dflt);
const isBool = (v) => typeof v === 'boolean';
const clamp = (v, lo, hi, dflt) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);

function cleanString(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function cleanBaseUrl(v) {
  const s = cleanString(v, 300);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return ''; // credentials belong in the key field, not the URL
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function cleanModel(v) {
  const s = cleanString(v, 100);
  return /^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/.test(s) ? s : DEFAULT_MODEL;
}

// Electron accelerators: modifiers plus one key, e.g. "Control+Alt+L". '' turns the hotkey off.
function cleanHotkey(v) {
  const s = cleanString(v, 60);
  if (!s) return '';
  return /^((CommandOrControl|CmdOrCtrl|Control|Ctrl|Alt|Option|AltGr|Shift|Super|Meta)\+){1,3}([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|`|-|=|\[|\]|;|'|,|\.|\/|\\)$/i.test(
    s,
  )
    ? s
    : DEFAULTS.window.hotkey;
}

/** Fill defaults and drop anything invalid, so the rest of the app can trust every field. */
function normalizeSettings(input) {
  const s = input && typeof input === 'object' ? input : {};
  const chat = s.chat && typeof s.chat === 'object' ? s.chat : {};
  const voice = s.voice && typeof s.voice === 'object' ? s.voice : {};
  const character = s.character && typeof s.character === 'object' ? s.character : {};
  const behavior = s.behavior && typeof s.behavior === 'object' ? s.behavior : {};
  const win = s.window && typeof s.window === 'object' ? s.window : {};
  return {
    chat: {
      engine: pick(chat.engine, (v) => ENGINES.includes(v), DEFAULTS.chat.engine),
      model: chat.model === undefined ? DEFAULTS.chat.model : cleanModel(chat.model),
      effort: pick(chat.effort, (v) => EFFORTS.includes(v), DEFAULTS.chat.effort),
      baseUrl: cleanBaseUrl(chat.baseUrl),
      historyTurns: Math.round(clamp(chat.historyTurns, 2, 40, DEFAULTS.chat.historyTurns)),
    },
    voice: { autoSpeak: pick(voice.autoSpeak, isBool, DEFAULTS.voice.autoSpeak) },
    character: {
      variant: pick(character.variant, (v) => VARIANTS.includes(v), DEFAULTS.character.variant),
      // Before the two slots existed a single "model" was saved; it becomes the regular slot.
      regular: cleanString(character.regular === undefined ? character.model : character.regular, 100),
      chibi: cleanString(character.chibi, 100),
      scale: Math.round(clamp(character.scale, 0.7, 1.5, DEFAULTS.character.scale) * 100) / 100,
    },
    behavior: {
      greeting: pick(behavior.greeting, isBool, DEFAULTS.behavior.greeting),
      tapTalk: pick(behavior.tapTalk, isBool, DEFAULTS.behavior.tapTalk),
      idleMinutes: pick(behavior.idleMinutes, (v) => IDLE_CHOICES.includes(v), DEFAULTS.behavior.idleMinutes),
    },
    window: {
      alwaysOnTop: pick(win.alwaysOnTop, isBool, DEFAULTS.window.alwaysOnTop),
      hotkey: win.hotkey === undefined ? DEFAULTS.window.hotkey : cleanHotkey(win.hotkey),
      openAtLogin: pick(win.openAtLogin, isBool, DEFAULTS.window.openAtLogin),
    },
  };
}

/** Merge a partial update ({ section: { field } }) into normalized settings. Unknown sections are ignored. */
function mergeSettings(current, patch) {
  const next = JSON.parse(JSON.stringify(current));
  if (patch && typeof patch === 'object') {
    for (const section of Object.keys(DEFAULTS)) {
      const p = patch[section];
      if (p && typeof p === 'object') Object.assign(next[section], p);
    }
  }
  return normalizeSettings(next);
}

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const data = JSON.stringify(value, null, 2);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, file); // atomic where the file system allows it
  } catch {
    // Some virtualized profile folders (e.g. an app container's redirected AppData) refuse the rename: write in place.
    fs.writeFileSync(file, data);
    fs.rmSync(tmp, { force: true });
  }
}

/**
 * The API key, encrypted with the OS keystore via Electron safeStorage (DPAPI on Windows). Only a hint (last four
 * characters) is ever shown back; the renderer never receives the key. The async methods need the app to be ready.
 */
class SecretStore {
  /** @param {{ file: string, safeStorage: Electron.SafeStorage }} opts */
  constructor({ file, safeStorage }) {
    this.file = file;
    this.safeStorage = safeStorage;
  }

  /** @returns {Promise<boolean>} */
  async available() {
    try {
      return await this.safeStorage.isAsyncEncryptionAvailable();
    } catch {
      return false;
    }
  }

  status() {
    const data = readJson(this.file);
    return { saved: typeof data.anthropicApiKey === 'string', hint: typeof data.hint === 'string' ? data.hint : '' };
  }

  /** @returns {Promise<string>} the key, or '' if none is saved or it cannot be decrypted here */
  async get() {
    const data = readJson(this.file);
    if (typeof data.anthropicApiKey !== 'string' || !(await this.available())) return '';
    try {
      const r = await this.safeStorage.decryptStringAsync(Buffer.from(data.anthropicApiKey, 'base64'));
      if (r.shouldReEncrypt) await this._write(r.result);
      return r.result;
    } catch {
      return ''; // e.g. copied from another Windows account
    }
  }

  /** @returns {Promise<{ ok: boolean, message: string }>} */
  async set(key) {
    const k = typeof key === 'string' ? key.trim() : '';
    if (k.length < 10 || k.length > 400 || /\s/.test(k)) return { ok: false, message: 'API Key 格式不对：应为一整串没有空格的字符' };
    if (!(await this.available())) return { ok: false, message: '这台电脑上不能加密保存密钥；请改用环境变量 ANTHROPIC_API_KEY' };
    await this._write(k);
    return { ok: true, message: '已加密保存' };
  }

  async _write(k) {
    const enc = (await this.safeStorage.encryptStringAsync(k)).toString('base64');
    writeJson(this.file, { anthropicApiKey: enc, hint: k.slice(-4) });
  }

  clear() {
    try {
      fs.rmSync(this.file, { force: true });
    } catch {
      /* ignore */
    }
  }
}

module.exports = { DEFAULTS, DEFAULT_MODEL, VARIANTS, normalizeSettings, mergeSettings, cleanBaseUrl, cleanHotkey, readJson, writeJson, SecretStore };

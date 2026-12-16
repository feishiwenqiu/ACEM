'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS, normalizeSettings, mergeSettings, cleanBaseUrl, cleanHotkey, SecretStore } = require('../electron/settings.cjs');

test('normalizeSettings fills defaults from nothing', () => {
  assert.deepEqual(normalizeSettings(undefined), JSON.parse(JSON.stringify(DEFAULTS)));
  assert.deepEqual(normalizeSettings('junk'), JSON.parse(JSON.stringify(DEFAULTS)));
});

test('normalizeSettings clamps and rejects bad values', () => {
  const s = normalizeSettings({
    chat: { engine: 'gpt', model: 'bad model!', effort: 'max', baseUrl: 'ftp://x', historyTurns: 999 },
    voice: { autoSpeak: 'yes' },
    character: { scale: 9, model: '  Hiyori  ' },
    behavior: { idleMinutes: 7, greeting: false },
    window: { hotkey: 'Ctrl+Alt+Delete+X+Y', alwaysOnTop: false },
  });
  assert.equal(s.chat.engine, 'auto');
  assert.equal(s.chat.model, 'claude-opus-5-5');
  assert.equal(s.chat.effort, 'low');
  assert.equal(s.chat.baseUrl, '');
  assert.equal(s.chat.historyTurns, 40);
  assert.equal(s.voice.autoSpeak, true);
  assert.equal(s.character.scale, 1.5);
  assert.equal(s.character.regular, 'Hiyori'); // the old single "model" moves into the regular slot
  assert.equal(s.character.chibi, '');
  assert.equal(s.character.variant, 'regular');
  assert.equal('model' in s.character, false);
  assert.equal(s.behavior.idleMinutes, 0);
  assert.equal(s.behavior.greeting, false);
  assert.equal(s.window.hotkey, DEFAULTS.window.hotkey);
  assert.equal(s.window.alwaysOnTop, false);
});

test('mergeSettings applies a partial patch and ignores unknown sections', () => {
  const base = normalizeSettings({});
  const next = mergeSettings(base, { chat: { model: 'claude-sonnet-5-5' }, evil: { x: 1 } });
  assert.equal(next.chat.model, 'claude-sonnet-5-5');
  assert.equal(next.chat.effort, 'low');
  assert.equal('evil' in next, false);
  assert.equal(base.chat.model, 'claude-opus-5-5', 'input not mutated');
});

test('cleanBaseUrl keeps http(s) URLs without credentials', () => {
  assert.equal(cleanBaseUrl('https://gw.example.com/anthropic/'), 'https://gw.example.com/anthropic');
  assert.equal(cleanBaseUrl('https://user:pw@gw.example.com'), '');
  assert.equal(cleanBaseUrl('javascript:alert(1)'), '');
  assert.equal(cleanBaseUrl(''), '');
});

test('cleanHotkey accepts accelerators and empty (off)', () => {
  assert.equal(cleanHotkey('Control+Alt+L'), 'Control+Alt+L');
  assert.equal(cleanHotkey('CommandOrControl+Shift+F12'), 'CommandOrControl+Shift+F12');
  assert.equal(cleanHotkey(''), '');
  assert.equal(cleanHotkey('L'), DEFAULTS.window.hotkey);
});

test('SecretStore encrypts, hints and clears without exposing the key', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-secret-'));
  const file = path.join(dir, 'secrets.json');
  // Stand-in for Electron safeStorage: reversible but not plain text.
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s) => Buffer.from([...Buffer.from(s, 'utf8')].map((b) => b ^ 0x5a)),
    decryptStringAsync: async (b) => ({ shouldReEncrypt: false, result: Buffer.from([...b].map((x) => x ^ 0x5a)).toString('utf8') }),
  };
  const store = new SecretStore({ file, safeStorage });
  assert.deepEqual(store.status(), { saved: false, hint: '' });
  assert.equal((await store.set('short')).ok, false);
  assert.equal((await store.set('has space in it')).ok, false);
  const key = 'sk-test-0123456789abcdef';
  assert.equal((await store.set(key)).ok, true);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(key), 'key is not stored in plain text');
  assert.deepEqual(store.status(), { saved: true, hint: 'cdef' });
  assert.equal(await store.get(), key);
  store.clear();
  assert.deepEqual(store.status(), { saved: false, hint: '' });
  assert.equal(await store.get(), '');

  const locked = new SecretStore({ file, safeStorage: { ...safeStorage, isAsyncEncryptionAvailable: async () => false } });
  assert.equal((await locked.set(key)).ok, false, 'no keystore, no saving');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('character slots: variant is checked, an explicit regular slot wins over the legacy model', () => {
  const s = normalizeSettings({ character: { variant: 'giant', model: 'Old', regular: 'New', chibi: ' Little ' } });
  assert.equal(s.character.variant, 'regular');
  assert.equal(s.character.regular, 'New');
  assert.equal(s.character.chibi, 'Little');
  const next = mergeSettings(s, { character: { variant: 'chibi' } });
  assert.equal(next.character.variant, 'chibi');
  assert.equal(next.character.regular, 'New');
});

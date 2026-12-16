// The settings window. Every control saves as soon as it changes (except the API key, which has its own button);
// the main process validates and answers with the new state, which is what the page shows.
import './settings.css';
import type { SettingsPatch, SettingsState } from './env';

const api = window.acemSettings;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const SOURCE_TEXT: Record<string, string> = {
  saved: '已保存的 API Key',
  env: '环境变量 ANTHROPIC_API_KEY',
  dev: '开发用模拟服务',
  'claude-code': '本机 Claude Code',
  none: '未配置',
};

let savedTimer = 0;

function flashSaved(text = '已保存') {
  const el = $('saved');
  el.textContent = text;
  window.clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => (el.textContent = ''), 1600);
}

function get(obj: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

function patchFor(key: string, value: unknown): SettingsPatch {
  const [section, field] = key.split('.');
  return { [section]: { [field]: value } } as SettingsPatch;
}

async function save(patch: SettingsPatch) {
  if (!api) return;
  render(await api.save(patch));
  flashSaved();
}

function engineText(s: SettingsState): string {
  const c = s.chat;
  if (c.engine === 'claude-code') {
    return s.claudePath
      ? `当前使用：本机 Claude Code（${s.claudePath}），用它登录的账号和额度。`
      : '当前使用：本机 Claude Code，但没有找到 claude 命令。请安装并登录 Claude Code，或改用 API Key。';
  }
  if (c.source === 'none') {
    return s.settings.chat.engine === 'api'
      ? '当前使用：Claude API Key，但还没有 Key。请在下面填入。'
      : '还不能对话：没有 API Key，也没有找到本机 Claude Code。';
  }
  return `当前使用：Claude API（${SOURCE_TEXT[c.source] ?? c.source}）。`;
}

const VARIANT_TEXT = { regular: '常规', chibi: 'Q版' } as const;

/** The two slot pickers: "auto" (the first model meant for the slot) or a specific model, plus who made them. */
function renderCharacter(s: SettingsState) {
  const { list, slots } = s.models;
  const labelOf = (name: string) => list.find((m) => m.name === name)?.label ?? name;
  for (const v of ['regular', 'chibi'] as const) {
    const sel = $<HTMLSelectElement>(`char-${v}`);
    const picked = s.settings.character[v];
    const auto = !list.length ? '（没有可用的形象）' : slots[v] && picked !== slots[v] ? `自动（${labelOf(slots[v])}）` : slots[v] ? '自动' : '（未设置）';
    sel.replaceChildren(
      new Option(auto, ''),
      ...list.map((m) => new Option(m.variant && m.variant !== v ? `${m.label}（${VARIANT_TEXT[m.variant]}）` : m.label, m.name)),
    );
    sel.value = list.some((m) => m.name === picked) ? picked : '';
    sel.disabled = !list.length;
  }
  const variantSel = $<HTMLSelectElement>('char-variant');
  variantSel.options[1].text = slots.chibi ? 'Q版' : 'Q版（未设置）';
  variantSel.disabled = !list.length;

  // One line per credit text, so two models from the same source share a line.
  const byCredit = new Map<string, string[]>();
  for (const v of ['regular', 'chibi'] as const) {
    const m = list.find((x) => x.name === slots[v]);
    if (!m || (v === 'chibi' && slots.chibi === slots.regular)) continue;
    const names = byCredit.get(m.credit) ?? [];
    names.push(`${VARIANT_TEXT[v]}「${m.label}」`);
    byCredit.set(m.credit, names);
  }
  $('char-credit').textContent = [...byCredit]
    .map(([credit, names]) => `${names.join('、')}${credit ? ` — ${credit}` : ''}`)
    .join('\n');
}

function render(s: SettingsState) {
  const focused = document.activeElement;

  for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')) {
    if (el === focused && el instanceof HTMLInputElement && el.type !== 'checkbox') continue; // don't fight typing
    const v = get(s.settings, el.dataset.key!);
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(v);
    else if (el.id === 'char-regular' || el.id === 'char-chibi') continue; // filled below
    else el.value = String(v ?? '');
  }

  // Model list: keep an unknown saved value selectable.
  const modelSel = $<HTMLSelectElement>('model');
  if (![...modelSel.options].some((o) => o.value === s.settings.chat.model)) {
    modelSel.add(new Option(s.settings.chat.model, s.settings.chat.model));
  }
  modelSel.value = s.settings.chat.model;

  const engineStatus = $('engine-status');
  engineStatus.textContent = engineText(s);
  engineStatus.dataset.tone = s.chat.source === 'none' ? 'warn' : 'ok';

  const keyStatus = $('key-status');
  if (s.key.saved) keyStatus.textContent = `已保存（…${s.key.hint}），加密存放在本机。`;
  else if (s.envKey) keyStatus.textContent = '未保存；检测到环境变量 ANTHROPIC_API_KEY，会用它。';
  else if (!s.keyStorage) keyStatus.textContent = '这台电脑不能加密保存密钥；请改用环境变量 ANTHROPIC_API_KEY。';
  else keyStatus.textContent = '未保存。用本机 Claude Code 时可以不填。';
  $<HTMLButtonElement>('key-clear').disabled = !s.key.saved;
  $<HTMLButtonElement>('key-save').disabled = !s.keyStorage;

  $<HTMLInputElement>('base-url').disabled = s.chat.engine === 'claude-code'; // the CLI uses its own endpoint

  const voice = $('voice-status');
  const phaseText = { idle: '未启动', starting: '启动中', ready: '就绪', stopped: '已停止', error: '出错' }[s.voice.phase];
  voice.textContent = `语音服务：${phaseText}${s.voice.message ? ` — ${s.voice.message}` : ''}`;
  voice.dataset.tone = s.voice.phase === 'ready' ? 'ok' : s.voice.phase === 'error' || s.voice.phase === 'stopped' ? 'warn' : '';
  $('lady-root').textContent = s.voice.ladyRoot ? `语音模块：${s.voice.ladyRoot}` : '语音模块：未指定';

  renderCharacter(s);

  const scale = $<HTMLInputElement>('scale');
  if (scale !== focused) scale.value = String(Math.round(s.settings.character.scale * 100));
  $('scale-value').textContent = `${scale.value}%`;

  const hotkey = $<HTMLInputElement>('hotkey');
  if (hotkey !== focused) hotkey.value = s.settings.window.hotkey;
  const hk = $('hotkey-status');
  hk.textContent = !s.settings.window.hotkey
    ? '已关闭。'
    : s.hotkeyOk
      ? `按 ${s.settings.window.hotkey} 呼出她并聚焦输入框。`
      : `${s.settings.window.hotkey} 被其他程序占用了，请换一个。`;
  hk.dataset.tone = s.hotkeyOk ? '' : 'warn';

  $('login-row').querySelector('input')!.disabled = !s.packaged;
  $('login-hint').hidden = s.packaged;
  $('version').textContent = `ACEM ${s.version}${s.dev ? ' · 开发模式' : ''}`;
}

// ------------------------------------------------------------------ generic controls
for (const el of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')) {
  el.addEventListener('change', () => {
    const key = el.dataset.key!;
    let value: unknown = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.number !== undefined || (el instanceof HTMLInputElement && el.type === 'number')) value = Number(value);
    void save(patchFor(key, value));
  });
}

const scale = $<HTMLInputElement>('scale');
scale.addEventListener('input', () => ($('scale-value').textContent = `${scale.value}%`));
scale.addEventListener('change', () => void save({ character: { scale: Number(scale.value) / 100 } }));

// ------------------------------------------------------------------ API key
const keyInput = $<HTMLInputElement>('key');
async function saveKey() {
  if (!api || !keyInput.value.trim()) return;
  const r = await api.setKey(keyInput.value);
  keyInput.value = ''; // never keep it in the page
  render(r.state);
  $('key-status').textContent = r.ok ? `${r.message}（…${r.state.key.hint}）` : r.message;
  $('key-status').dataset.tone = r.ok ? 'ok' : 'warn';
}
$('key-save').addEventListener('click', () => void saveKey());
keyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void saveKey();
});
$('key-clear').addEventListener('click', async () => {
  if (!api) return;
  render(await api.clearKey());
  flashSaved('已清除');
});

// ------------------------------------------------------------------ actions
$('test').addEventListener('click', async () => {
  if (!api) return;
  const out = $('test-result');
  const btn = $<HTMLButtonElement>('test');
  btn.disabled = true;
  out.textContent = '正在测试…';
  out.dataset.tone = '';
  try {
    const r = await api.testChat();
    out.textContent = r.message;
    out.dataset.tone = r.ok ? 'ok' : 'warn';
  } finally {
    btn.disabled = false;
  }
});

$('clear-history').addEventListener('click', async () => {
  if (!api || !confirm('清空她记住的全部对话？')) return;
  await api.clearHistory();
  $('test-result').textContent = '对话记忆已清空。';
  $('test-result').dataset.tone = 'ok';
});

$('choose-lady').addEventListener('click', async () => api && render(await api.chooseLadyRoot()));
$('restart-voice').addEventListener('click', async () => api && render(await api.restartVoice()));

// ------------------------------------------------------------------ hotkey capture
const hotkey = $<HTMLInputElement>('hotkey');
const KEY_NAMES: Record<string, string> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Enter: 'Return',
};
hotkey.addEventListener('keydown', (e) => {
  e.preventDefault();
  if (e.key === 'Tab') return;
  if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
    hotkey.value = '';
    return;
  }
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) {
    $('hotkey-status').textContent = '至少要带 Ctrl 或 Alt，例如 Ctrl+Alt+L。';
    return;
  }
  const key = KEY_NAMES[e.key] ?? (e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key);
  hotkey.value = [...mods, key].join('+');
  void save({ window: { hotkey: hotkey.value } }).then(() => hotkey.blur());
});
$('hotkey-off').addEventListener('click', () => void save({ window: { hotkey: '' } }));

// ------------------------------------------------------------------ boot
async function boot() {
  if (!api) {
    document.body.textContent = '请在 ACEM 程序里打开设置。';
    return;
  }
  api.onState(render);
  render(await api.get());
  Object.assign(window, { __acemSettingsReady: true });
}
void boot();

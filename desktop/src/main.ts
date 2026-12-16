import './style.css';
import type { Character } from './character';
import type { BridgeState, CharacterSlots, ChatEvent, ChatLine, Emotion, PublicSettings, Variant } from './env';
import { greetingLine, idleLine, tapLine, type Line } from './lines';
import { createLive2DCharacter, loadCubismCore } from './live2d';
import { createSpriteCharacter } from './vector/sprite';
import { activeModel, listModels, modelInfo, resolveSlot, type ModelEntry } from './models';
import { createPlaceholderCharacter } from './placeholder';
import { SpeechQueue } from './speech';
import { createVectorCharacter, VECTOR_ARTS } from './vector';
import { VoicePlayer } from './voice';

const MAX_READ = 300;
const MAX_CHAT = 2000;
// Errors whose fix is in the settings window: clicking the notice opens it.
const SETTINGS_ERRORS = new Set(['NO_KEY', 'AUTH', 'FORBIDDEN', 'MODEL', 'CLI_MISSING', 'CLI_AUTH']);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $<HTMLDivElement>('stage');
const bubble = $<HTMLDivElement>('bubble');
const notice = $<HTMLDivElement>('notice');
const dock = $<HTMLFormElement>('dock');
const dot = $<HTMLSpanElement>('dot');
const modeSel = $<HTMLSelectElement>('mode');
const input = $<HTMLInputElement>('text');
const sayBtn = $<HTMLButtonElement>('say');
const logBtn = $<HTMLButtonElement>('log-btn');
const gearBtn = $<HTMLButtonElement>('gear');
const swapBtn = $<HTMLButtonElement>('swap');
const logPanel = $<HTMLElement>('log');
const logList = $<HTMLOListElement>('log-list');
const logClose = $<HTMLButtonElement>('log-close');

const api = window.acem;
const voice = new VoicePlayer();
const speech = new SpeechQueue(
  (text, emotion) =>
    api ? api.speak(text, emotion) : Promise.resolve({ status: 'error', code: 'NO_API', message: '没有语音接口' } as const),
  voice,
);
let character: Character | undefined;
let bridge: BridgeState = { phase: 'starting', message: '正在启动语音服务…' };
let prefs: PublicSettings | null = null;
let models: ModelEntry[] = [];
let modelsReady = false; // models.json read and Cubism Core checked
let coreOk = false;
let shownVariant: Variant = 'regular';
let swapChain: Promise<void> = Promise.resolve();
let swaps = 0;
let lastActivity = Date.now();
let spokenCount = 0;

/** The chat turn on screen. id stays 0 until chat:send answers with it; events for other ids are stale. */
interface Turn {
  id: number;
  user: string;
  reply: string;
  emotion: Emotion;
  sentences: number;
  done: boolean;
  error?: string;
}
let turn: Turn | null = null;
let early: ChatEvent[] = [];

const thinking = () => Boolean(turn && !turn.done);
const busy = () => thinking() || speech.active;
const canSpeak = () => Boolean(api) && bridge.phase === 'ready' && (prefs?.voice.autoSpeak ?? true);
const chatMode = () => modeSel.value === 'chat';

// ------------------------------------------------------------------ notices & status
let noticeTimer = 0;
let noticeAction: (() => void) | null = null;
function showNotice(text: string, ms = 6000, action: (() => void) | null = null) {
  notice.textContent = action ? `${text}（点此打开设置）` : text;
  notice.hidden = false;
  noticeAction = action;
  notice.classList.toggle('clickable', Boolean(action));
  window.clearTimeout(noticeTimer);
  if (ms > 0) noticeTimer = window.setTimeout(() => (notice.hidden = true), ms);
}
notice.addEventListener('click', () => {
  notice.hidden = true;
  noticeAction?.();
});

function renderStatus() {
  const phase = thinking() ? 'thinking' : speech.active ? 'busy' : bridge.phase;
  dot.dataset.phase = phase;
  dot.title = thinking() ? '她在想…' : speech.active ? '正在说话' : bridge.message;
  const stop = busy() && !input.value.trim();
  sayBtn.textContent = stop ? '停止' : chatMode() ? '发送' : '念';
  sayBtn.classList.toggle('stop', stop);
  sayBtn.disabled = !stop && !chatMode() && bridge.phase !== 'ready';
}

function setBridge(s: BridgeState | null) {
  if (!s) return;
  const wasError = bridge.phase === 'error';
  bridge = s;
  renderStatus();
  if (s.phase === 'error') showNotice(s.message, 0);
  else if (wasError) notice.hidden = true;
}

function setMode(mode: string) {
  modeSel.value = [...modeSel.options].some((o) => o.value === mode) ? mode : 'chat';
  input.maxLength = chatMode() ? MAX_CHAT : MAX_READ;
  input.placeholder = chatMode() ? '和她说点什么…' : '让她念一句…';
  localStorage.setItem('acem.mode', modeSel.value);
  renderStatus();
}
modeSel.addEventListener('change', () => setMode(modeSel.value));

// ------------------------------------------------------------------ speech bubble
let bubbleTimer = 0;
function showBubble(text: string, opts: { thinking?: boolean } = {}) {
  bubble.textContent = text;
  bubble.classList.toggle('thinking', Boolean(opts.thinking));
  bubble.hidden = false;
  placeBubble();
  bubble.scrollTop = bubble.scrollHeight;
  window.clearTimeout(bubbleTimer);
}
function placeBubble() {
  const top = character ? character.headTop() : 40;
  // Keep long replies scrollable above the face, including after a model switch.
  bubble.style.maxHeight = character?.kind === 'live2d' ? `min(38vh, ${Math.max(80, top - 14)}px)` : '';
  bubble.style.top = `${Math.max(8, top - bubble.offsetHeight - 6)}px`;
}
function hideBubbleAfter(ms: number) {
  window.clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => (bubble.hidden = true), ms);
}
/** How long a reply stays up when nobody reads it aloud. */
const readingTime = (text: string) => Math.min(15000, 2500 + text.length * 90);

speech.onStart = ({ emotion }) => {
  // A slow synthesis may finish well after the initial expression has faded.
  if (emotion === 'cold' || emotion === 'serious') character?.react(emotion);
  spokenCount++;
  renderStatus();
};
speech.onError = (_item, err) => {
  showNotice(`语音失败：${err.code ?? '错误'}：${err.message}`);
  renderStatus();
};
speech.onIdle = () => {
  if (!thinking()) hideBubbleAfter(2500);
  renderStatus();
};

// ------------------------------------------------------------------ talking
function stopAll() {
  if (thinking()) void api?.chatCancel();
  speech.clear();
  hideBubbleAfter(600);
  renderStatus();
}

/** Read text aloud as-is (念 mode, preset lines). Resolves true once it has been played. */
async function readAloud(text: string, emotion: Emotion): Promise<boolean> {
  if (turn && thinking()) {
    // Reading something else interrupts the reply; detach the turn so its cancellation doesn't touch the bubble.
    void api?.chatCancel();
    turn.done = true;
    turn.error = 'CANCELLED';
    turn = null;
    window.setTimeout(() => void refreshLog(), 400);
  }
  speech.clear();
  showBubble(text);
  character?.react(emotion);
  if (!canSpeak()) {
    hideBubbleAfter(readingTime(text));
    renderStatus();
    return false;
  }
  const done = speech.enqueue({ text, emotion });
  renderStatus();
  return done;
}

/** A preset line, only when she is not already talking. */
function sayLine(line: Line) {
  if (busy()) return;
  void readAloud(line.text, line.emotion);
}

async function sendChat(text: string) {
  if (!api) return showNotice('不在 ACEM 桌面窗口中运行：没有对话接口');
  speech.clear();
  const mine: Turn = { id: 0, user: text, reply: '', emotion: 'composed', sentences: 0, done: false };
  turn = mine;
  early = [];
  showBubble('', { thinking: true });
  appendLog({ role: 'user', text, ts: Date.now() });
  renderStatus();
  const r = await api.chat(text);
  if (turn !== mine) return; // already superseded by a newer message
  if (!r || !r.ok) {
    mine.done = true;
    mine.error = r ? r.code : 'NO_API';
    bubble.hidden = true;
    showNotice(r ? r.message : '对话接口不可用');
    void refreshLog();
    renderStatus();
    return;
  }
  mine.id = r.id;
  const queued = early.filter((e) => e.id === r.id);
  early = [];
  for (const e of queued) handleChatEvent(mine, e);
}

function onChatEvent(e: ChatEvent) {
  if (!turn) return;
  if (turn.id === 0) early.push(e);
  else if (e.id === turn.id) handleChatEvent(turn, e);
}

function handleChatEvent(t: Turn, e: ChatEvent) {
  switch (e.type) {
    case 'start':
      break;
    case 'emotion':
      t.emotion = e.emotion;
      character?.react(e.emotion);
      break;
    case 'text':
      t.reply = e.text;
      showBubble(e.text);
      updatePending(t);
      break;
    case 'sentence':
      t.sentences++;
      if (canSpeak()) void speech.enqueue({ text: e.text, emotion: e.emotion });
      break;
    case 'done':
      t.reply = e.reply;
      t.done = true;
      showBubble(e.reply);
      if (e.truncated) showNotice('回复太长，后面被截断了。');
      if (!speech.active) hideBubbleAfter(readingTime(e.reply));
      void refreshLog();
      break;
    case 'error':
      t.done = true;
      t.error = e.code;
      if (e.code !== 'CANCELLED') {
        bubble.hidden = true;
        showNotice(e.message, 10000, SETTINGS_ERRORS.has(e.code) ? () => api?.openSettings() : null);
      } else if (!speech.active) {
        hideBubbleAfter(1500);
      }
      void refreshLog();
      break;
  }
  renderStatus();
}

dock.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = input.value.trim();
  lastActivity = Date.now();
  if (!text) {
    if (busy()) stopAll();
    return;
  }
  input.value = '';
  if (chatMode()) void sendChat(text);
  else void readAloud(text, modeSel.value as Emotion);
});
input.addEventListener('input', renderStatus);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    if (busy()) stopAll();
    else input.blur();
  }
});
gearBtn.addEventListener('click', () => api?.openSettings());

// ------------------------------------------------------------------ chat log
let logLines: ChatLine[] = [];

function lineItem(line: ChatLine, pending = false): HTMLLIElement {
  const li = document.createElement('li');
  li.className = line.role + (pending ? ' pending' : '');
  const p = document.createElement('p');
  p.textContent = line.text || '…';
  li.appendChild(p);
  if (line.ts) {
    const time = document.createElement('time');
    const d = new Date(line.ts);
    time.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    li.appendChild(time);
  }
  return li;
}

function renderLog() {
  if (logPanel.hidden) return;
  logList.replaceChildren(...logLines.map((l) => lineItem(l)));
  if (turn && !turn.done) logList.appendChild(lineItem({ role: 'assistant', text: turn.reply, ts: 0 }, true));
  if (!logList.children.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '还没有对话。选「聊天」模式，在下面输入就能和她说话。';
    logList.appendChild(li);
  }
  logList.scrollTop = logList.scrollHeight;
}

async function refreshLog() {
  if (!api || logPanel.hidden) return;
  logLines = await api.chatHistory();
  renderLog();
}

function appendLog(line: ChatLine) {
  logLines.push(line);
  renderLog();
}

function updatePending(t: Turn) {
  if (logPanel.hidden) return;
  const p = logList.querySelector('li.pending p');
  if (p) {
    p.textContent = t.reply || '…';
    logList.scrollTop = logList.scrollHeight;
  } else {
    renderLog();
  }
}

function setLogOpen(open: boolean) {
  logPanel.hidden = !open;
  logBtn.setAttribute('aria-pressed', String(open));
  if (open) void refreshLog();
}
logBtn.addEventListener('click', () => setLogOpen(Boolean(logPanel.hidden)));
logClose.addEventListener('click', () => setLogOpen(false));

// ------------------------------------------------------------------ pointer: click-through, drag, tap, ctrl+wheel
let ignoring = true;
let lastPointer = { x: -1, y: -1 };
let dockAwakeUntil = 0;

function isInteractiveAt(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
  const hit = document.elementFromPoint(x, y);
  if (hit && hit.closest('.interactive')) return true;
  return Boolean(character?.contains(x, y));
}

function setIgnore(ignore: boolean) {
  if (ignore === ignoring) return;
  ignoring = ignore;
  api?.setIgnoreMouse(ignore);
}

let drag: { x: number; y: number; moved: boolean; id: number } | null = null;

function updatePointer(x: number, y: number) {
  lastPointer = { x, y };
  character?.lookAt(x, y);
  const interactive = drag !== null || isInteractiveAt(x, y);
  setIgnore(!interactive);
  if (interactive) dockAwakeUntil = performance.now() + 2500;
}

api?.onCursor((p) => updatePointer(p.x, p.y));
window.addEventListener('mousemove', (e) => updatePointer(e.clientX, e.clientY));

let lastTap = 0;
stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !character?.contains(e.clientX, e.clientY)) return;
  drag = { x: e.screenX, y: e.screenY, moved: false, id: e.pointerId };
  stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointermove', (e) => {
  if (!drag || drag.moved) return;
  if (Math.hypot(e.screenX - drag.x, e.screenY - drag.y) > 4) {
    drag.moved = true;
    api?.dragStart();
  }
});
const endDrag = (e: PointerEvent) => {
  if (!drag) return;
  if (drag.moved) {
    api?.dragEnd();
  } else {
    character?.tap(e.clientX, e.clientY);
    lastActivity = Date.now();
    if (prefs?.behavior.tapTalk && Date.now() - lastTap > 1500) {
      lastTap = Date.now();
      sayLine(tapLine());
    }
  }
  if (stage.hasPointerCapture(drag.id)) stage.releasePointerCapture(drag.id);
  drag = null;
};
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

let lastWheel = 0;
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (performance.now() - lastWheel < 90) return;
    lastWheel = performance.now();
    api?.scaleStep(e.deltaY < 0 ? 1 : -1);
  },
  { passive: false },
);

// ------------------------------------------------------------------ character: regular / chibi
const VARIANT_TEXT: Record<Variant, string> = { regular: '常规', chibi: 'Q版' };
let debugSlots: CharacterSlots | null = null; // dev preview in a plain browser (no settings from Electron)
const slots = (): CharacterSlots => prefs?.character ?? debugSlots ?? { variant: 'regular', regular: '', chibi: '' };

/**
 * Show the model the settings ask for; queued so quick toggles never build two at once. Reports afterwards in every
 * case: a slot that is not on screen may have changed, or a model may have failed and dropped out of the list.
 */
function syncCharacter(): Promise<void> {
  const report = () => {
    if (modelsReady) reportModels();
  };
  swapChain = swapChain.then(showWanted, showWanted).then(report, report);
  return swapChain;
}

/** Models that can be shown: Live2D ones only when the Cubism Core is installed. */
const usable = () => (coreOk ? models : models.filter((m) => m.kind !== 'live2d'));

function createCharacter(entry: ModelEntry): Promise<Character> {
  if (entry.kind === 'live2d') return createLive2DCharacter(stage, entry);
  if (entry.kind === 'sprite') return createSpriteCharacter(stage, entry);
  const art = VECTOR_ARTS[entry.name];
  if (!art) return Promise.reject(new Error('没有这个内置形象'));
  return Promise.resolve(createVectorCharacter(stage, entry, art));
}

async function showWanted(): Promise<void> {
  if (!modelsReady) return;
  const { entry, variant } = activeModel(usable(), slots());
  if (character && character.name === (entry?.name ?? 'placeholder')) {
    shownVariant = variant; // e.g. both slots hold the same model
    return;
  }
  let next: Character | undefined;
  if (entry) {
    try {
      next = await createCharacter(entry);
    } catch (e) {
      console.error(e);
      showNotice(`形象加载失败（${entry.label}）：${e instanceof Error ? e.message : String(e)}`, 0);
      models = models.filter((m) => m !== entry); // not again on every settings change
      return showWanted(); // the next fitting model, or the placeholder
    }
  }
  next ??= createPlaceholderCharacter(stage);
  const old = character;
  character = next;
  shownVariant = variant;
  swaps++;
  if (old) {
    // Cross-fade: the new one fades in over the old one, which is destroyed once it has faded out.
    next.view.classList.add('char-hidden');
    requestAnimationFrame(() => requestAnimationFrame(() => next!.view.classList.remove('char-hidden')));
    old.view.classList.add('char-hidden');
    window.setTimeout(() => old.destroy(), 350);
  }
  if (lastPointer.x >= 0) next.lookAt(lastPointer.x, lastPointer.y);
  if (!bubble.hidden) placeBubble();
}

function reportModels() {
  const s = slots();
  const list = usable();
  const regular = resolveSlot(list, s, 'regular');
  const chibi = resolveSlot(list, s, 'chibi');
  api?.reportModels({
    list: list.map(modelInfo),
    slots: { regular: regular?.name ?? '', chibi: chibi?.name ?? '' },
    current: character && character.kind !== 'placeholder' ? character.name : '',
    variant: shownVariant,
  });
  const other: Variant = shownVariant === 'chibi' ? 'regular' : 'chibi';
  const target = other === 'chibi' ? chibi : regular;
  swapBtn.hidden = !list.length;
  swapBtn.classList.toggle('unavailable', !target);
  swapBtn.title = target ? `切换到${VARIANT_TEXT[other]}（${target.label}）` : `还没有${VARIANT_TEXT[other]}形象`;
}

swapBtn.addEventListener('click', () => {
  const other: Variant = shownVariant === 'chibi' ? 'regular' : 'chibi';
  if (!resolveSlot(usable(), slots(), other)) {
    showNotice(`还没有${VARIANT_TEXT[other]}形象：在设置的「角色」里给它选一个模型`, 8000, () => api?.openSettings());
    return;
  }
  api?.setVariant(other);
});

// ------------------------------------------------------------------ settings, hotkey, idle lines
function applySettings(s: PublicSettings | null) {
  if (!s) return;
  prefs = s;
  void syncCharacter(); // regular <-> chibi or another model picked: swap in place
  if (!s.voice.autoSpeak && speech.active) speech.clear();
  dock.title = s.hotkey ? `呼出：${s.hotkey}` : '';
  renderStatus();
}

api?.onFocusInput(() => {
  dockAwakeUntil = performance.now() + 5000;
  input.focus();
  input.select();
  lastActivity = Date.now();
});

api?.onChatCleared(() => {
  if (thinking()) stopAll();
  turn = null;
  logLines = [];
  renderLog();
});

window.setInterval(() => {
  const minutes = prefs?.behavior.idleMinutes ?? 0;
  if (!minutes || prefs?.selftest || busy() || document.activeElement === input) return;
  if (Date.now() - lastActivity < minutes * 60_000) return;
  lastActivity = Date.now();
  sayLine(idleLine());
}, 30_000);

async function greet() {
  if (!prefs?.behavior.greeting || prefs.selftest || sessionStorage.getItem('acem.greeted')) return;
  sessionStorage.setItem('acem.greeted', '1'); // once per launch, not on every reload
  const deadline = Date.now() + 45_000; // the voice model may still be loading
  while (bridge.phase !== 'ready' && bridge.phase !== 'error' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
  }
  sayLine(greetingLine());
}

// ------------------------------------------------------------------ frame loop
let lastMouth = 0;
let voiceOverride = -1; // dev preview only
let frames = 0;
function frame() {
  frames++;
  const m = voiceOverride >= 0 ? voiceOverride : voice.mouth();
  lastMouth = m;
  character?.setMouth(m);
  character?.setThinking?.(Boolean(turn && !turn.done && !turn.reply)); // waiting for the first words
  character?.setListening?.(document.hasFocus() && document.activeElement === input && !busy());
  character?.setSpeaking?.(voice.playing || voiceOverride >= 0);
  const awake =
    busy() || !logPanel.hidden || document.activeElement === input || performance.now() < dockAwakeUntil;
  dock.classList.toggle('awake', awake);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
async function boot() {
  setMode(localStorage.getItem('acem.mode') ?? 'chat');
  if (api) {
    api.onBridgeState(setBridge);
    api.onSettings(applySettings);
    api.onChatEvent(onChatEvent);
    setBridge(await api.getBridgeState());
    applySettings(await api.getSettings());
  } else {
    setBridge({ phase: 'error', message: '请通过 ACEM 桌面程序打开（npm run dev）' });
  }

  [coreOk, models] = await Promise.all([loadCubismCore(), listModels()]);
  if (!coreOk && models.some((m) => m.kind === 'live2d')) {
    showNotice('装了 Live2D 模型但没有 Cubism Core，暂时只能用内置形象：在 desktop 目录运行 npm run fetch:live2d -- --accept --core-only', 12000);
  }
  modelsReady = true;
  await syncCharacter();
  window.addEventListener('resize', () => !bubble.hidden && placeBubble());
  requestAnimationFrame(frame);
  void greet();
}

const booted = boot();

// ------------------------------------------------------------------ selftest
const until = async (cond: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return cond();
};

// Dev preview in a plain browser (vite dev server, no Electron): poke the character from the console.
if (import.meta.env.DEV && !api) {
  Object.assign(window, {
    __acemDebug: {
      character: () => character,
      show(s: Partial<CharacterSlots>) {
        debugSlots = { ...slots(), ...s };
        return syncCharacter();
      },
      mouth(v: number, ms = 1500) {
        const until = performance.now() + ms;
        const tick = () => {
          voiceOverride = performance.now() < until ? v * (0.55 + 0.45 * Math.sin(performance.now() / 70)) : -1;
          if (voiceOverride >= 0) requestAnimationFrame(tick);
        };
        tick();
      },
    },
  });
}

// Smoke test hook for `npm run selftest` (electron/main.cjs calls it when ACEM_SELFTEST=1): read a line aloud,
// then chat once (against scripts/mock-anthropic.cjs) and check the reply streamed, was spoken and was logged.
Object.assign(window, {
  __acemSelfTest: async () => {
    await booted;
    let maxMouth = 0;
    // Sample the analyser directly: animation frames stop while the screen is locked, audio does not.
    let drawnMouth = 0;
    const framesBefore = frames;
    const timer = window.setInterval(() => {
      maxMouth = Math.max(maxMouth, lastMouth, voice.mouth());
      drawnMouth = Math.max(drawnMouth, character?.mouthLevel?.() ?? 0);
    }, 16);
    const spoke = await readAloud('主人，自检开始了。', 'pleased');

    const spokenBefore = spokenCount;
    setMode('chat');
    await sendChat('你好，请做个自我介绍。');
    const mine = turn;
    await until(() => Boolean(mine?.done) && !speech.active, 45_000);
    setLogOpen(true);
    await until(() => logList.querySelectorAll('li.assistant').length > 0, 3000);
    const chat = {
      ok: Boolean(mine?.done && !mine.error && mine.reply && spokenCount - spokenBefore > 0),
      engine: prefs?.chat.engine ?? null,
      source: prefs?.chat.source ?? null,
      reply: mine?.reply.slice(0, 40) ?? '',
      sentences: mine?.sentences ?? 0,
      spoken: spokenCount - spokenBefore,
      logged: logList.querySelectorAll('li.user, li.assistant').length,
      error: mine?.error ?? null,
    };
    window.clearInterval(timer);
    return {
      // a drawn character must also have moved its mouth (the analyser alone says nothing about the picture)
      // (only checkable while animation frames run: a locked screen pauses them)
      ok: spoke && maxMouth > 0.05 && (!character?.mouthLevel || frames - framesBefore < 30 || drawnMouth > 0.05) && chat.ok && chat.logged >= 2,
      spoke,
      maxMouth: Number(maxMouth.toFixed(3)),
      drawnMouth: character?.mouthLevel ? Number(drawnMouth.toFixed(3)) : null,
      chat,
      character: character?.kind ?? null,
      model: character?.name ?? null,
      slot: shownVariant,
      models: models.length,
      bridge: bridge.phase,
      engine: bridge.engine ?? null,
      notice: notice.hidden ? '' : notice.textContent,
    };
  },
});

import './style.css';
import type { Character } from './character';
import type { BridgeState, Emotion } from './env';
import { createLive2DCharacter, listModels, loadCubismCore } from './live2d';
import { createPlaceholderCharacter } from './placeholder';
import { VoicePlayer } from './voice';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $<HTMLDivElement>('stage');
const bubble = $<HTMLDivElement>('bubble');
const notice = $<HTMLDivElement>('notice');
const dock = $<HTMLFormElement>('dock');
const dot = $<HTMLSpanElement>('dot');
const emotionSel = $<HTMLSelectElement>('emotion');
const input = $<HTMLInputElement>('text');
const sayBtn = $<HTMLButtonElement>('say');

const api = window.acem;
const voice = new VoicePlayer();
let character: Character;
let bridge: BridgeState = { phase: 'starting', message: '正在启动语音服务…' };
let busy = false;
let modelCount = 0;

// ------------------------------------------------------------------ notices & status
let noticeTimer = 0;
function showNotice(text: string, ms = 6000) {
  notice.textContent = text;
  notice.hidden = false;
  window.clearTimeout(noticeTimer);
  if (ms > 0) noticeTimer = window.setTimeout(() => (notice.hidden = true), ms);
}

function renderStatus() {
  const phase = busy ? 'busy' : bridge.phase;
  dot.dataset.phase = phase;
  dot.title = busy ? '正在合成…' : bridge.message;
  sayBtn.disabled = busy || bridge.phase !== 'ready';
}

function setBridge(s: BridgeState | null) {
  if (!s) return;
  const wasError = bridge.phase === 'error';
  bridge = s;
  renderStatus();
  if (s.phase === 'error') showNotice(s.message, 0);
  else if (wasError) notice.hidden = true;
}

// ------------------------------------------------------------------ speech bubble
let bubbleTimer = 0;
function showBubble(text: string) {
  bubble.textContent = text;
  bubble.hidden = false;
  const top = character ? character.headTop() : 40;
  bubble.style.top = `${Math.max(8, top - bubble.offsetHeight - 6)}px`;
  window.clearTimeout(bubbleTimer);
}
function hideBubbleSoon(ms = 1800) {
  window.clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => (bubble.hidden = true), ms);
}

// ------------------------------------------------------------------ speaking
async function speak(text: string, emotion: Emotion): Promise<boolean> {
  if (!api) {
    showNotice('不在 ACEM 桌面窗口中运行：没有语音接口');
    return false;
  }
  if (busy) return false;
  busy = true;
  renderStatus();
  showBubble('…');
  try {
    const r = await api.speak(text, emotion);
    if (r.status !== 'generated') {
      bubble.hidden = true;
      showNotice(`${r.code ?? '错误'}：${r.message}`);
      return false;
    }
    showBubble(r.text);
    character.react(emotion);
    await voice.play(r.audio);
    hideBubbleSoon();
    return true;
  } catch (e) {
    bubble.hidden = true;
    showNotice(`播放失败：${e instanceof Error ? e.message : String(e)}`);
    return false;
  } finally {
    busy = false;
    renderStatus();
  }
}

dock.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  void speak(text, emotionSel.value as Emotion);
});

// ------------------------------------------------------------------ pointer: click-through, drag, tap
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
  if (drag.moved) api?.dragEnd();
  else character?.tap(e.clientX, e.clientY);
  if (stage.hasPointerCapture(drag.id)) stage.releasePointerCapture(drag.id);
  drag = null;
};
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

// ------------------------------------------------------------------ frame loop
let lastMouth = 0;
function frame() {
  const m = voice.mouth();
  lastMouth = m;
  character?.setMouth(m);
  const awake = busy || document.activeElement === input || performance.now() < dockAwakeUntil;
  dock.classList.toggle('awake', awake);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
async function boot() {
  if (api) {
    api.onBridgeState(setBridge);
    setBridge(await api.getBridgeState());
  } else {
    setBridge({ phase: 'error', message: '请通过 ACEM 桌面程序打开（npm run dev）' });
  }

  const [coreOk, models] = await Promise.all([loadCubismCore(), listModels()]);
  modelCount = models.length;
  const wanted = localStorage.getItem('acem.model');
  const entry = models.find((m) => m.name === wanted) ?? models[0];
  if (coreOk && entry) {
    try {
      character = await createLive2DCharacter(stage, entry);
    } catch (e) {
      console.error(e);
      showNotice(`Live2D 模型加载失败（${entry.name}）：${e instanceof Error ? e.message : String(e)}`, 0);
    }
  } else if (!coreOk) {
    showNotice('未安装 Live2D Cubism Core：在 desktop 目录运行 npm run fetch:live2d -- --accept（需同意 Live2D 许可）', 12000);
  } else {
    showNotice('没有 Live2D 模型：运行 npm run fetch:live2d -- --accept 下载示例模型，或把模型放到 public/live2d/models/', 12000);
  }
  character ??= createPlaceholderCharacter(stage);
  if (lastPointer.x >= 0) character.lookAt(lastPointer.x, lastPointer.y);
  requestAnimationFrame(frame);
}

const booted = boot();

// Smoke test hook for `npm run selftest` (electron/main.cjs calls it when ACEM_SELFTEST=1).
Object.assign(window, {
  __acemSelfTest: async () => {
    await booted;
    let maxMouth = 0;
    const timer = window.setInterval(() => (maxMouth = Math.max(maxMouth, lastMouth)), 16);
    const spoke = await speak('主人，自检开始了。', 'pleased');
    window.clearInterval(timer);
    showBubble('自检完成');
    return {
      ok: spoke && maxMouth > 0.05,
      spoke,
      maxMouth: Number(maxMouth.toFixed(3)),
      character: character.kind,
      model: character.name,
      models: modelCount,
      bridge: bridge.phase,
      engine: bridge.engine ?? null,
      notice: notice.hidden ? '' : notice.textContent,
    };
  },
});

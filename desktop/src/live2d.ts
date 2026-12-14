// Live2D (Cubism 4/5 .model3.json) character on a transparent PixiJS v6 stage.
// The Cubism Core runtime is not bundled (Live2D's proprietary license); it is loaded from
// public/live2d/core/ at runtime, see scripts/fetch-live2d.mjs.
import * as PIXI from 'pixi.js';
import { install as installUnsafeEval } from '@pixi/unsafe-eval';
import type { Character } from './character';
import type { Emotion } from './env';

// PixiJS v6 compiles shader uniform sync code with new Function(); this keeps it working under our CSP.
installUnsafeEval(PIXI);

const CORE_URL = './live2d/core/live2dcubismcore.min.js';
const BOTTOM_RESERVED = 64; // the dock lives below the character

export interface ModelEntry {
  name: string;
  url: string;
}

/** Load the Cubism Core script if it was downloaded. Resolves false when it is missing. */
export function loadCubismCore(): Promise<boolean> {
  if (window.Live2DCubismCore) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = CORE_URL;
    s.onload = () => resolve(Boolean(window.Live2DCubismCore));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

/** Models registered by scripts/fetch-live2d.mjs (public/live2d/models.json). */
export async function listModels(): Promise<ModelEntry[]> {
  try {
    const res = await fetch('./live2d/models.json', { cache: 'no-store' });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return [];
    return data.filter(
      (m): m is ModelEntry => typeof m?.name === 'string' && typeof m?.url === 'string' && m.url.endsWith('.model3.json'),
    );
  } catch {
    return []; // missing file (dev server may answer with index.html) or bad JSON
  }
}

export async function createLive2DCharacter(container: HTMLElement, entry: ModelEntry): Promise<Character> {
  const { Live2DModel } = await import('pixi-live2d-display/cubism4');
  Live2DModel.registerTicker(PIXI.Ticker);

  const app = new PIXI.Application({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: true,
    autoDensity: true,
    resolution: window.devicePixelRatio || 1,
  });
  container.appendChild(app.view);

  const model = await Live2DModel.from(entry.url, { autoInteract: false });
  app.stage.addChild(model);

  const internal = model.internalModel as unknown as {
    coreModel: { setParameterValueById(id: string, v: number, w?: number): void };
    settings: { json?: { Groups?: { Name?: string; Ids?: string[] }[] }; motions?: Record<string, unknown[]> };
    motionManager: { definitions: Record<string, unknown[] | undefined> };
    on(ev: 'beforeModelUpdate', fn: () => void): void;
  };

  // Lip-sync parameters declared by the model, else the standard mouth parameter.
  const groups = internal.settings.json?.Groups ?? [];
  const lipIds = groups.find((g) => g.Name === 'LipSync')?.Ids?.filter(Boolean) ?? [];
  const mouthIds = lipIds.length ? lipIds : ['ParamMouthOpenY'];
  let mouth = 0;
  let mouthActive = false;
  internal.on('beforeModelUpdate', () => {
    if (!mouthActive) return;
    for (const id of mouthIds) internal.coreModel.setParameterValueById(id, mouth);
  });

  const motionGroups = Object.keys(internal.motionManager.definitions ?? {});
  const pickGroup = (...prefer: string[]) =>
    prefer.find((g) => motionGroups.includes(g)) ?? motionGroups.find((g) => !/^idle$/i.test(g));

  const layout = () => {
    const w = window.innerWidth;
    const h = window.innerHeight - BOTTOM_RESERVED;
    model.scale.set(1);
    const s = Math.min((w * 0.95) / model.width, (h * 0.92) / model.height);
    model.scale.set(s);
    model.anchor.set(0.5, 1);
    model.position.set(w / 2, h);
  };
  layout();
  window.addEventListener('resize', layout);

  return {
    kind: 'live2d',
    name: entry.name,
    setMouth(v) {
      mouth = Math.max(0, Math.min(1, v));
      mouthActive = v > 0.001;
      if (!mouthActive) {
        for (const id of mouthIds) internal.coreModel.setParameterValueById(id, 0);
      }
    },
    lookAt(x, y) {
      model.focus(x, y);
    },
    contains(x, y) {
      const b = model.getBounds();
      const insetX = b.width * 0.12;
      return x >= b.x + insetX && x <= b.x + b.width - insetX && y >= b.y && y <= b.y + b.height;
    },
    tap(x, y) {
      const hits = model.hitTest(x, y);
      const group = hits.some((h) => /head|face/i.test(h)) ? pickGroup('TapHead', 'Tap', 'TapBody') : pickGroup('TapBody', 'Tap');
      if (group) void model.motion(group);
    },
    react(emotion: Emotion) {
      if (emotion === 'pleased' || emotion === 'surprised') {
        const group = pickGroup('TapBody', 'Tap');
        if (group) void model.motion(group);
      }
    },
    headTop() {
      return Math.max(0, model.getBounds().y);
    },
  };
}

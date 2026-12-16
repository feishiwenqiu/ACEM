// Live2D (Cubism 4/5 .model3.json) character on a transparent PixiJS v6 stage.
// The Cubism Core runtime is not bundled (Live2D's proprietary license); it is loaded from
// public/live2d/core/ at runtime, see scripts/fetch-live2d.mjs.
import * as PIXI from 'pixi.js';
import { install as installUnsafeEval } from '@pixi/unsafe-eval';
import type { Character } from './character';
import { Folio } from './folio';
import type { Emotion } from './env';
import type { ModelEntry, MotionCue } from './models';

// PixiJS v6 compiles shader uniform sync code with new Function(); this keeps it working under our CSP.
installUnsafeEval(PIXI);

const CORE_URL = './live2d/core/live2dcubismcore.min.js';

// Pixi caches textures by URL, so two models on screen at once (while switching) can share them. Count the users and
// free a texture only when the last model using it goes away.
const textureUsers = new Map<PIXI.Texture, number>();
const BOTTOM_RESERVED = 64; // the dock lives below the character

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

  let model: InstanceType<typeof Live2DModel>;
  try {
    model = await Live2DModel.from(entry.url, { autoInteract: false });
  } catch (e) {
    app.destroy(true); // don't leave an empty canvas and GL context behind
    throw e;
  }
  app.stage.addChild(model);
  const textures = [...model.textures];
  for (const t of textures) textureUsers.set(t, (textureUsers.get(t) ?? 0) + 1);

  const internal = model.internalModel as unknown as {
    coreModel: { setParameterValueById(id: string, v: number, w?: number): void };
    settings: { json?: { AcemPerformance?: string; Groups?: { Name?: string; Ids?: string[] }[] } };
    motionManager: { definitions: Record<string, unknown[] | undefined> };
    on(ev: 'beforeModelUpdate', fn: () => void): void;
  };

  // Lip-sync parameters declared by the model, else the standard mouth parameter.
  const groups = internal.settings.json?.Groups ?? [];
  const lipIds = groups.find((g) => g.Name === 'LipSync')?.Ids?.filter(Boolean) ?? [];
  const mouthIds = lipIds.length ? lipIds : ['ParamMouthOpenY'];
  let mouth = 0;
  let mouthActive = false;
  const folio = internal.settings.json?.AcemPerformance === 'folio-v2' ? new Folio() : undefined;
  // At desktop scale the lip line is thinner than a CSS pixel.
  if (folio && app.renderer.resolution < 2) {
    app.renderer.resolution = 2;
    app.renderer.resize(window.innerWidth, window.innerHeight);
  }
  let drawnMouth = 0;
  internal.on('beforeModelUpdate', () => {
    if (folio) {
      folio.mouth = mouth;
      const pose = folio.step(model.deltaTime / 1000);
      for (const [id, value] of Object.entries(pose)) internal.coreModel.setParameterValueById('Param' + id, value);
      drawnMouth = pose.MouthOpenY;
      return;
    }
    if (!mouthActive) return;
    for (const id of mouthIds) internal.coreModel.setParameterValueById(id, mouth);
  });

  // Motion group for a cue: the models.json mapping if there is one, else the first of the usual group names the model
  // has (case and separators ignored). Never an arbitrary group: a model's other groups may be "Failed" or "Sleep".
  const motionGroups = Object.keys(internal.motionManager.definitions ?? {});
  const norm = (g: string) => g.toLowerCase().replace(/[\s_-]/g, '');
  const groupFor = (cue: MotionCue, ...usual: string[]) => {
    const mapped = entry.motions?.[cue];
    if (mapped !== undefined) return motionGroups.includes(mapped) ? mapped : undefined;
    for (const want of usual) {
      const found = motionGroups.find((g) => norm(g) === norm(want));
      if (found) return found;
    }
    return undefined;
  };
  const play = (group: string | undefined) => {
    if (group) void model.motion(group);
  };

  const layout = () => {
    const w = window.innerWidth;
    const h = window.innerHeight - BOTTOM_RESERVED;
    model.scale.set(1);
    const s = Math.min((w * 0.95) / model.width, (h * (entry.fit ?? 0.92)) / model.height);
    model.scale.set(s);
    model.anchor.set(0.5, 1);
    model.position.set(w / 2, h);
  };
  layout();
  window.addEventListener('resize', layout);

  return {
    kind: 'live2d',
    name: entry.name,
    view: app.view,
    mouthLevel: folio ? () => drawnMouth : undefined,
    setListening(on) {
      if (folio) folio.listening = on;
    },
    setThinking(on) {
      if (folio) folio.thinking = on;
    },
    setSpeaking(on) {
      if (folio) folio.speaking = on;
    },
    setMouth(v) {
      mouth = Math.max(0, Math.min(1, v));
      if (folio) return;
      mouthActive = v > 0.001;
      if (!mouthActive) {
        for (const id of mouthIds) internal.coreModel.setParameterValueById(id, 0);
      }
    },
    lookAt(x, y) {
      if (folio) {
        const b = model.getBounds();
        folio.look((x - b.x - b.width / 2) / (b.width * 0.85), (b.y + b.height * 0.17 - y) / b.height);
        return;
      }
      model.focus(x, y);
    },
    contains(x, y) {
      const b = model.getBounds();
      const insetX = b.width * 0.12;
      return x >= b.x + insetX && x <= b.x + b.width - insetX && y >= b.y && y <= b.y + b.height;
    },
    tap(x, y) {
      if (folio) return folio.react('pleased');
      const onHead = model.hitTest(x, y).some((h) => /head|face/i.test(h));
      play(onHead ? (groupFor('tapHead', 'TapHead') ?? groupFor('tap', 'Tap', 'TapBody')) : groupFor('tap', 'TapBody', 'Tap'));
    },
    react(emotion: Emotion) {
      if (folio) return folio.react(emotion);
      if (emotion === 'pleased') play(groupFor('pleased', 'TapBody', 'Tap'));
      else if (emotion === 'surprised') play(groupFor('surprised', 'TapBody', 'Tap'));
      else if (emotion === 'concerned') play(groupFor('concerned'));
      else if (emotion === 'cold' || emotion === 'serious') play(groupFor(emotion, emotion));
    },
    headTop() {
      return Math.max(0, model.getBounds().y);
    },
    destroy() {
      window.removeEventListener('resize', layout);
      // Destroys the model's Cubism data with the stage, removes the canvas and releases the GL context.
      app.destroy(true, { children: true });
      for (const t of textures) {
        const left = (textureUsers.get(t) ?? 1) - 1;
        if (left > 0) {
          textureUsers.set(t, left);
        } else {
          textureUsers.delete(t);
          t.destroy(true);
        }
      }
    },
  };
}

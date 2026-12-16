// Layered-PNG characters ("sprite" models): a layout.json of parts (PNG file, position, z order, pivot) plus a
// presets.json of which parts each expression shows, the kind of kit an artist hands over for Live2D Cubism rigging.
// Without a Cubism model, the parts are stacked in an SVG and driven by the same rig as the vector characters: head
// turn and tilt, breathing, blinking, gaze, hair springs, lip sync and expressions by swapping eye, brow and mouth parts,
// and a book-holding pose while she thinks or reads a reply aloud.
import type { Character } from '../character';
import type { ModelEntry } from '../models';
import { makeSparkles, makeSweat } from './parts';
import { createVectorCharacter, type Art, type ArtRig, type FaceState, type Spring } from './rig';
import { parseKit, type Kit, type KitLayer } from './kit';
import { clamp, el, g } from './svg';

// ------------------------------------------------------------------ which rig group each part belongs to
type Group = 'back' | 'body' | 'head';
const HEAD =
  /^(Face|Nose|Mouth_[A-Za-z]+|Hair_Frame|Bangs|Fringe|Ahoge|(White|Iris|Gaze|Lower|Upper|Brow|Worry|Closed|Star|Pout|Blush|Lock)_[LR]|Veil|Bow|Flower|Chin_Shadow)$/;
const groupOf = (id: string): Group => (id === 'Hair_Back' ? 'back' : HEAD.test(id) ? 'head' : 'body');

/** Parts that swing; the limit is set from the part's length so long hair moves its tip only a little. */
const SPRINGS: Record<string, Omit<Spring, 'el' | 'pivot'> & { maxDeg: number }> = {
  Hair_Back: { gain: 1.2, hang: 0.6, stiffness: 26, damping: 5, breeze: 0.35, maxDeg: 3 },
  Lock_L: { gain: 2.4, hang: 0.8, stiffness: 38, damping: 5, breeze: 0.7, maxDeg: 6 },
  Lock_R: { gain: 2.4, hang: 0.8, stiffness: 38, damping: 5, breeze: 0.7, maxDeg: 6 },
  Ahoge: { gain: 6, hang: 0.4, stiffness: 70, damping: 4, breeze: 3, maxDeg: 10 },
  Veil: { gain: 3, hang: 0.8, stiffness: 45, damping: 5, breeze: 1, maxDeg: 6 },
  Sash: { gain: 2, hang: 0.9, stiffness: 40, damping: 4, breeze: 0.8, maxDeg: 4 },
};

let maskSeq = 0;
const HIT_SCALE = 1 / 8;

interface Loaded {
  img: HTMLImageElement;
  src: string;
}

async function loadImages(kit: Kit, base: URL): Promise<Map<string, Loaded>> {
  const images = new Map<string, Loaded>();
  await Promise.all(
    kit.layers.map(async (l) => {
      const img = new Image();
      // the load event rather than img.decode(): decode() waits for a rendered frame, which never comes while the
      // window is hidden (e.g. in the tray), and that would stall every later character switch
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error(`${l.file}: 无法加载`));
        img.src = new URL(l.file, base).href;
      });
      images.set(l.id, { img, src: img.src });
    }),
  );
  return images;
}

/** Alpha of every part that can show, at 1/8 scale, for hit testing in canvas units. */
function alphaMap(kit: Kit, images: Map<string, Loaded>): (p: DOMPoint) => boolean {
  const w = Math.ceil(kit.width * HIT_SCALE);
  const h = Math.ceil(kit.height * HIT_SCALE);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return () => false;
  for (const l of kit.layers) {
    if (!kit.idle.has(l.id) && !kit.readingOn.has(l.id)) continue;
    const im = images.get(l.id)?.img;
    if (im) ctx.drawImage(im, l.x * HIT_SCALE, l.y * HIT_SCALE, l.width * HIT_SCALE, l.height * HIT_SCALE);
  }
  const alpha = ctx.getImageData(0, 0, w, h).data;
  return (p) => {
    const x = Math.floor(p.x * HIT_SCALE);
    const y = Math.floor(p.y * HIT_SCALE);
    return x >= 0 && y >= 0 && x < w && y < h && alpha[(y * w + x) * 4 + 3] > 24;
  };
}

function buildArt(kit: Kit, images: Map<string, Loaded>): Art {
  const { width: W, height: H } = kit;
  const byId = new Map(kit.layers.map((l) => [l.id, l]));
  const face = byId.get('Face');
  const faceBox = face ?? { x: W * 0.35, y: H * 0.03, width: W * 0.3, height: H * 0.15 };
  const neckL = byId.get('Neck');
  const neck: [number, number] = neckL ? neckL.pivot : [faceBox.x + faceBox.width / 2, faceBox.y + faceBox.height];
  const boots = kit.layers.filter((l) => /^Boot/.test(l.id));
  const feetY = boots.length ? Math.max(...boots.map((b) => b.y + b.height)) : H * 0.97;
  const headTop = Math.min(...kit.layers.filter((l) => groupOf(l.id) === 'head' && kit.idle.has(l.id) && !/^Lock_/.test(l.id)).map((l) => l.y));

  return {
    viewBox: [W, H],
    fit: H / W > 1.6 ? 0.84 : 0.72,
    neck,
    feet: [W / 2, feetY],
    head: [faceBox.x + faceBox.width / 2, faceBox.y + faceBox.height * 0.55],
    headTop: Number.isFinite(headTop) ? headTop : faceBox.y,
    waist: feetY, // breathe from the ground up: dresses are drawn in one piece
    motion: { shift: H * 0.0045, tilt: 2.5, sway: 0.5, hop: H * 0.014, breath: 0.004 },
    build(svg, defs): ArtRig {
      const root = g(svg);
      const torso: SVGGElement[] = [];
      const headGroups: SVGGElement[] = [];
      const springs: Spring[] = [];
      const parts = new Map<string, SVGElement>(); // the element to show/hide per part id

      // the original pixels: the browser shrinks them to the window as well as a resampled copy would (checked
      // against Lanczos copies in the real window), and a fixed smaller copy gets blurry when shown big
      const image = (l: KitLayer, parent: Element) =>
        el('image', { href: images.get(l.id)?.src, x: l.x, y: l.y, width: l.width, height: l.height, preserveAspectRatio: 'none' }, parent);
      const follow = (grp: SVGGElement, group: Group) => (group === 'body' ? torso : headGroups).push(grp);
      const maskOf = (target: KitLayer) => {
        const id = `sprite-mask-${maskSeq++}`;
        const m = el('mask', { id, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: H, 'mask-type': 'alpha' }, defs);
        image(target, m);
        return `url(#${id})`;
      };

      // The eyes' moving part: the extended Gaze iris where the kit has one (it replaces Iris), drawn at Iris's place.
      const pupilOf = (side: 'L' | 'R') => byId.get(`Gaze_${side}`) ?? byId.get(`Iris_${side}`);
      const pupils: { el: SVGGElement; dx: number; dy: number }[] = [];

      let run: { group: Group; el: SVGGElement } | null = null;
      const runFor = (group: Group) => {
        if (!run || run.group !== group) {
          run = { group, el: g(root) };
          follow(run.el, group);
        }
        return run.el;
      };

      for (const l of kit.layers) {
        const side = /_([LR])$/.exec(l.id)?.[1] as 'L' | 'R' | undefined;
        let layer = l;
        const isPupil = Boolean(side && /^(Iris|Gaze)_/.test(l.id));
        if (isPupil && side) {
          const pupil = pupilOf(side);
          if (!pupil) continue;
          const irisHere = byId.has(`Iris_${side}`) ? l.id.startsWith('Iris_') : true;
          if (!irisHere) continue; // drawn at the iris's place in the stack
          layer = pupil;
        }
        const group = groupOf(layer.id);
        const targetId = kit.clip[layer.id] ?? (layer.id.startsWith('Gaze_') && side ? `White_${side}` : undefined);
        const target = targetId ? byId.get(targetId) : undefined;
        // A clipped part sits with its clip shape (the chin shadow stays on the neck) and follows its own group inside.
        const holderGroup = target ? groupOf(target.id) : group;
        let parent: SVGGElement = runFor(holderGroup);
        if (target) {
          parent = g(parent, { mask: maskOf(target) });
          if (holderGroup !== group) {
            parent = g(parent);
            follow(parent, group);
          }
        }
        const sp = SPRINGS[layer.id];
        if (sp) {
          parent = g(parent);
          const length = Math.max(1, layer.y + layer.height - layer.pivot[1]);
          const tipDeg = (Math.atan((H * 0.016) / length) * 180) / Math.PI;
          springs.push({ ...sp, el: parent, pivot: layer.pivot, limit: clamp(tipDeg, 0.8, sp.maxDeg) });
        }
        if (isPupil) {
          parent = g(parent);
          const white = byId.get(`White_${side}`);
          const room = white ? Math.max(2, (white.width - (byId.get(`Iris_${side}`)?.width ?? layer.width)) / 2) : 6;
          pupils.push({ el: parent, dx: room * 0.35, dy: room * 0.18 });
        }
        parts.set(layer.id, image(layer, parent));
      }

      // Generated blush when the kit has none, then sweat and sparkles; all ride with the head.
      const over = g(root);
      headGroups.push(over);
      const blush: SVGElement[] = ['Blush_L', 'Blush_R'].map((i) => parts.get(i)).filter((x): x is SVGElement => Boolean(x));
      if (!blush.length && face) {
        const grad = el('radialGradient', { id: `sprite-blush-${maskSeq++}` }, defs);
        el('stop', { offset: '0', 'stop-color': '#ff7f86', 'stop-opacity': 0.55 }, grad);
        el('stop', { offset: '1', 'stop-color': '#ff7f86', 'stop-opacity': 0 }, grad);
        for (const s of ['L', 'R'] as const) {
          const w = byId.get(`White_${s}`);
          if (!w) continue;
          blush.push(
            el('ellipse', { cx: w.x + w.width / 2, cy: w.y + w.height * 2.2, rx: w.width * 0.5, ry: w.width * 0.22, fill: `url(#${grad.id})`, opacity: 0 }, over),
          );
        }
      }
      const fw = faceBox.width;
      const sweat = makeSweat(over, { x: faceBox.x + fw * 0.1, y: faceBox.y + faceBox.height * 0.42, s: fw * 0.075 });
      const sparkles = makeSparkles(over, [
        [faceBox.x - fw * 0.22, faceBox.y + faceBox.height * 0.12, fw * 0.11],
        [faceBox.x + fw * 1.22, faceBox.y + faceBox.height * 0.45, fw * 0.08],
        [faceBox.x - fw * 0.12, faceBox.y + faceBox.height * 0.6, fw * 0.05],
      ]);

      // ---- face: which eye, brow and mouth parts show, set only when something changes
      const written = new WeakMap<Element, Record<string, string>>();
      const attr = (node: Element | undefined, name: string, value: string) => {
        if (!node) return;
        const seen = written.get(node) ?? {};
        if (seen[name] === value) return;
        seen[name] = value;
        written.set(node, seen);
        node.setAttribute(name, value);
      };
      const set = (id: string, name: string, value: string) => attr(parts.get(id), name, value);
      const show = (id: string, on: boolean) => set(id, 'display', on ? 'inline' : 'none');
      for (const l of kit.layers) show(l.id, kit.idle.has(l.id));

      const has = (id: string) => parts.has(id);
      const mouths = kit.layers.filter((l) => l.id.startsWith('Mouth_') && has(l.id)).map((l) => l.id);
      const pick = (...names: string[]) => names.map((n) => `Mouth_${n}`).find(has) ?? 'Mouth_Rest';
      const mouthFor = (s: FaceState) => {
        if (s.mouthOpen >= 0.1) {
          if (s.mouthForm <= -0.5 && has('Mouth_O')) return 'Mouth_O';
          if (s.mouthForm >= 0.95 && s.sparkle >= 0.95) return pick('Joy', 'Soft', 'Talk');
          if (s.mouthOpen >= 0.5 && has('Mouth_A')) return 'Mouth_A';
          return pick('Talk', 'A');
        }
        if (s.mouthForm >= 0.85) return pick('Smile', 'Soft');
        if (s.mouthForm >= 0.62) return pick('Soft', 'Smile');
        if (s.mouthForm <= -0.3) return pick('Frown', 'Rest');
        return 'Mouth_Rest';
      };
      const eyeParts = (s: 'L' | 'R') => [`White_${s}`, pupilOf(s)?.id ?? '', `Lower_${s}`, `Upper_${s}`];
      const browLift = faceBox.height * 0.02;
      const opacity = (node: Element, v: number) => attr(node, 'opacity', v.toFixed(2));

      return {
        root,
        torso,
        headGroups,
        layers: [],
        springs,
        hit: alphaMap(kit, images),
        face(s) {
          for (const side of ['L', 'R'] as const) {
            const blinking = s.eyeOpen < 0.32;
            const star = !blinking && s.sparkle >= 0.95 && has(`Star_${side}`);
            const closed = !star && (blinking || s.eyeSmile > 0.85) && has(`Closed_${side}`);
            for (const id of eyeParts(side)) show(id, !star && !closed);
            show(`Star_${side}`, star);
            show(`Closed_${side}`, closed);
            const worry = s.browWorry >= 0.44 && has(`Worry_${side}`);
            show(`Worry_${side}`, worry);
            show(`Brow_${side}`, !worry);
            set(`Brow_${side}`, 'transform', `translate(0 ${(-s.browY * browLift).toFixed(1)})`);
          }
          const mouth = mouthFor(s);
          for (const m of mouths) show(m, m === mouth);
          for (const p of pupils) attr(p.el, 'transform', `translate(${(s.lookX * p.dx).toFixed(1)} ${(s.lookY * p.dy).toFixed(1)})`);
          const cheek = blush.length && blush[0].tagName === 'image' ? clamp(0.7 + s.cheek * 0.4, 0, 1) : Math.max(0, s.cheek - 0.3) * 0.75;
          for (const b of blush) opacity(b, cheek);
          opacity(sweat, s.sweat);
          opacity(sparkles, s.sparkle);
          // Book pose: the book parts (in front) fade in first, then the hanging arms fade out.
          for (const id of kit.readingOn) set(id, 'opacity', clamp(s.pose * 2, 0, 1).toFixed(2));
          for (const id of kit.readingOn) show(id, s.pose > 0.01);
          for (const id of kit.readingOff) set(id, 'opacity', clamp(2 - s.pose * 2, 0, 1).toFixed(2));
          for (const id of kit.readingOff) show(id, s.pose < 0.99);
        },
      };
    },
  };
}

/** Loads a kit from its layout.json (entry.url; presets.json next to it) and puts the character on the stage. */
export async function createSpriteCharacter(container: HTMLElement, entry: ModelEntry): Promise<Character> {
  const base = new URL(entry.url, location.href);
  const get = async (url: URL, optional: boolean) => {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      if (optional) return {};
      throw new Error(`${url.pathname}: HTTP ${res.status}`);
    }
    return res.json() as Promise<unknown>;
  };
  const [layout, presets] = await Promise.all([get(base, false), get(new URL('presets.json', base), true).catch(() => ({}))]);
  const kit = parseKit(layout, presets);
  const images = await loadImages(kit, base);
  return createVectorCharacter(container, entry, buildArt(kit, images), 'sprite');
}

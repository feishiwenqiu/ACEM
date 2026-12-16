// Face and accessory parts shared by the vector characters. Each animated part returns an update function that
// redraws it from a few parameters (Live2D-style: eye open, smile, look direction, mouth open/form, brow height/tilt).
import { clamp, el, g, n, path, pt } from './svg';

export interface Palette {
  line: string; // soft outline for skin
  eyeLine: string; // lashes and closed eyes
  irisTop: string;
  irisBottom: string;
  pupil: string;
  mouth: string;
  tongue: string;
  mouthLine: string;
  brow: string;
  blush: string;
}

export interface EyeParams {
  open: number; // 0 closed .. 1 open (up to 1.2 wide)
  smile: number; // 0 .. 1: lower lid rises; above 0.85 the eye is a happy closed arc
  lookX: number; // -1 .. 1
  lookY: number;
}

let uid = 0;
/** Ids must be unique per page: two characters coexist while switching. */
export const newId = (base: string) => `${base}-${++uid}`;

/**
 * An anime eye: almond white, clipped iris with gradient and highlights, heavy upper lash with a flick at the outer
 * corner, a short lower lash. side = -1 for the eye on the viewer's left, 1 for the right.
 */
export function makeEye(
  parent: Element,
  defs: SVGDefsElement,
  o: { cx: number; cy: number; w: number; h: number; side: -1 | 1; lash: number; p: Palette },
) {
  const { cx, cy, w, h, side, lash, p } = o;
  const gradId = newId('iris');
  const grad = el('linearGradient', { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  el('stop', { offset: '0', 'stop-color': p.irisTop }, grad);
  el('stop', { offset: '1', 'stop-color': p.irisBottom }, grad);
  const clipId = newId('eyeclip');
  const clip = el('clipPath', { id: clipId }, defs);
  const clipPathEl = path(clip, '');

  const root = g(parent);
  const openG = g(root);
  const white = path(openG, '', { fill: '#fffdfb' });
  const irisG = g(openG, { 'clip-path': `url(#${clipId})` });
  const lidShade = path(irisG, '', { fill: 'none', stroke: 'rgba(90,50,60,0.18)', 'stroke-width': h * 0.22 });
  const iris = el('ellipse', { fill: `url(#${gradId})`, stroke: p.pupil, 'stroke-width': 0.8 }, irisG);
  const pupil = el('ellipse', { fill: p.pupil, opacity: 0.85 }, irisG);
  const hiBig = el('ellipse', { fill: '#fff' }, irisG);
  const hiSmall = el('circle', { fill: '#fff', opacity: 0.9 }, irisG);
  const upper = path(openG, '', { fill: 'none', stroke: p.eyeLine, 'stroke-width': lash, 'stroke-linecap': 'round' });
  const flick = path(openG, '', { fill: p.eyeLine });
  const lower = path(openG, '', { fill: 'none', stroke: p.eyeLine, 'stroke-width': lash * 0.35, 'stroke-linecap': 'round', opacity: 0.8 });
  const closed = path(root, '', { fill: 'none', stroke: p.eyeLine, 'stroke-width': lash * 0.85, 'stroke-linecap': 'round' });

  const inner = cx - side * (w / 2);
  const outer = cx + side * (w / 2);

  return function update(e: EyeParams) {
    const open = clamp(e.open, 0, 1.25);
    const smile = clamp(e.smile, 0, 1);
    if (open < 0.16 || smile > 0.85) {
      openG.setAttribute('display', 'none');
      closed.removeAttribute('display');
      // relaxed blink bows down; a happy closed eye bows up (^)
      const bow = smile > 0.85 ? -h * 0.55 : h * 0.22;
      closed.setAttribute('d', `M ${pt(inner, cy + h * 0.08)} Q ${pt(cx, cy + bow)} ${pt(outer, cy + h * 0.02)}`);
      return;
    }
    closed.setAttribute('display', 'none');
    openG.removeAttribute('display');
    const top = cy - h * 0.62 * open; // control height; the curve peaks at about 3/4 of it
    const bottom = cy + h * 0.5 * (0.95 - 0.55 * smile);
    const edge = 0.14 * w;
    const outline =
      `M ${pt(inner, cy + 1)} C ${pt(inner + side * edge, top)} ${pt(outer - side * edge, top)} ${pt(outer, cy - 1)} ` +
      `C ${pt(outer - side * edge * 0.8, bottom)} ${pt(inner + side * edge * 0.8, bottom)} ${pt(inner, cy + 1)} Z`;
    white.setAttribute('d', outline);
    clipPathEl.setAttribute('d', outline);
    const upperD = `M ${pt(inner, cy + 1)} C ${pt(inner + side * edge, top)} ${pt(outer - side * edge, top)} ${pt(outer, cy - 1)}`;
    upper.setAttribute('d', upperD);
    lidShade.setAttribute('d', upperD);
    // the lash flick at the outer corner
    flick.setAttribute(
      'd',
      `M ${pt(outer - side * w * 0.12, cy - h * 0.3 * open)} Q ${pt(outer + side * w * 0.1, cy - h * 0.28 * open)} ${pt(outer + side * w * 0.16, cy - h * 0.06)} ` +
        `Q ${pt(outer + side * w * 0.04, cy - h * 0.06)} ${pt(outer - side * w * 0.02, cy + h * 0.02)} Z`,
    );
    // short lower lash along the outer half of the bottom curve
    const lowY = cy + (bottom - cy) * 0.74;
    lower.setAttribute('d', `M ${pt(cx + side * w * 0.12, lowY)} Q ${pt(cx + side * w * 0.36, lowY)} ${pt(outer - side * w * 0.03, cy + h * 0.08)}`);
    const ix = cx + clamp(e.lookX, -1, 1) * w * 0.17;
    const iy = cy + h * 0.06 + clamp(e.lookY, -1, 1) * h * 0.12;
    const rx = w * 0.3;
    const ry = h * 0.44;
    iris.setAttribute('cx', n(ix));
    iris.setAttribute('cy', n(iy));
    iris.setAttribute('rx', n(rx));
    iris.setAttribute('ry', n(ry));
    pupil.setAttribute('cx', n(ix));
    pupil.setAttribute('cy', n(iy + ry * 0.12));
    pupil.setAttribute('rx', n(rx * 0.45));
    pupil.setAttribute('ry', n(ry * 0.52));
    hiBig.setAttribute('cx', n(ix - side * rx * 0.05 - rx * 0.3));
    hiBig.setAttribute('cy', n(iy - ry * 0.42));
    hiBig.setAttribute('rx', n(rx * 0.36));
    hiBig.setAttribute('ry', n(ry * 0.3));
    hiSmall.setAttribute('cx', n(ix + rx * 0.38));
    hiSmall.setAttribute('cy', n(iy + ry * 0.42));
    hiSmall.setAttribute('r', n(rx * 0.15));
  };
}

/** Mouth: a curved line when closed, an open shape with a tongue when talking. form -1 (frown/o) .. 1 (smile). */
export function makeMouth(parent: Element, defs: SVGDefsElement, o: { cx: number; cy: number; w: number; p: Palette }) {
  const { cx, cy, w, p } = o;
  const clipId = newId('mouthclip');
  const clip = el('clipPath', { id: clipId }, defs);
  const clipShape = path(clip, '');
  const root = g(parent);
  const fill = path(root, '', { fill: p.mouth });
  const tongue = el('ellipse', { fill: p.tongue, 'clip-path': `url(#${clipId})` }, root);
  const line = path(root, '', { fill: 'none', stroke: p.mouthLine, 'stroke-width': Math.max(1.2, w * 0.1), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });

  return function update(open: number, form: number) {
    open = clamp(open, 0, 1);
    form = clamp(form, -1, 1);
    const narrow = 1 - 0.38 * Math.max(0, -form) * Math.min(1, open * 2);
    const hw = (w / 2) * narrow * (0.85 + 0.15 * Math.max(0, form));
    const cornerY = cy - form * w * 0.14;
    const midY = cy + form * w * 0.12;
    const topD = `M ${pt(cx - hw, cornerY)} Q ${pt(cx, midY + form * w * 0.06)} ${pt(cx + hw, cornerY)}`;
    if (open < 0.06) {
      fill.setAttribute('display', 'none');
      tongue.setAttribute('display', 'none');
      line.setAttribute('d', topD);
      return;
    }
    fill.removeAttribute('display');
    tongue.removeAttribute('display');
    const depth = open * w * 0.95;
    const shape = `${topD} Q ${pt(cx, midY + depth + w * 0.1)} ${pt(cx - hw, cornerY)} Z`;
    fill.setAttribute('d', shape);
    clipShape.setAttribute('d', shape);
    line.setAttribute('d', shape);
    tongue.setAttribute('cx', n(cx));
    tongue.setAttribute('cy', n(midY + depth * 0.95));
    tongue.setAttribute('rx', n(hw * 0.75));
    tongue.setAttribute('ry', n(Math.max(1, depth * 0.45)));
  };
}

/** Eyebrow: y raises it (-1..1), worry lifts the inner end (0..1), cross lowers it (0..1). */
export function makeBrow(parent: Element, o: { cx: number; cy: number; w: number; side: -1 | 1; width: number; p: Palette }) {
  const { cx, cy, w, side, width, p } = o;
  const line = path(parent, '', { fill: 'none', stroke: p.brow, 'stroke-width': width, 'stroke-linecap': 'round' });
  return function update(y: number, worry: number, cross: number) {
    const base = cy - y * w * 0.18;
    const innerY = base - worry * w * 0.22 + cross * w * 0.16;
    const outerY = base + w * 0.06 + worry * w * 0.06;
    line.setAttribute(
      'd',
      `M ${pt(cx - side * w * 0.5, innerY)} Q ${pt(cx + side * w * 0.05, base - w * 0.14)} ${pt(cx + side * w * 0.52, outerY)}`,
    );
  };
}

/** Cheek blush with a few hatch lines; returns the group so its opacity can follow the cheek parameter. */
export function makeBlush(parent: Element, o: { cx: number; cy: number; rx: number; p: Palette }) {
  const root = g(parent, { opacity: 0 });
  el('ellipse', { cx: o.cx, cy: o.cy, rx: o.rx, ry: o.rx * 0.45, fill: o.p.blush, opacity: 0.55 }, root);
  for (let i = -1; i <= 1; i++) {
    const x = o.cx + i * o.rx * 0.45;
    path(root, `M ${pt(x + o.rx * 0.12, o.cy - o.rx * 0.18)} L ${pt(x - o.rx * 0.1, o.cy + o.rx * 0.18)}`, {
      stroke: '#ff7f78',
      'stroke-width': Math.max(0.8, o.rx * 0.09),
      'stroke-linecap': 'round',
      opacity: 0.6,
    });
  }
  return root;
}

/** Five-petal flower hair ornament. */
export function makeFlower(parent: Element, o: { cx: number; cy: number; r: number; rot?: number }) {
  const root = g(parent, { transform: `rotate(${o.rot ?? 0} ${o.cx} ${o.cy})` });
  for (let i = 0; i < 5; i++) {
    const a = (i * 72 * Math.PI) / 180;
    const px = o.cx + Math.sin(a) * o.r * 0.55;
    const py = o.cy - Math.cos(a) * o.r * 0.55;
    el(
      'ellipse',
      {
        cx: n(px),
        cy: n(py),
        rx: n(o.r * 0.42),
        ry: n(o.r * 0.58),
        transform: `rotate(${i * 72} ${n(px)} ${n(py)})`,
        fill: '#f28c52',
        stroke: '#c9603a',
        'stroke-width': Math.max(0.8, o.r * 0.06),
      },
      root,
    );
  }
  el('circle', { cx: o.cx, cy: o.cy, r: o.r * 0.26, fill: '#ffd27a', stroke: '#d9963f', 'stroke-width': Math.max(0.6, o.r * 0.05) }, root);
  return root;
}

/** Small black ribbon bow at the collar. */
export function makeBow(parent: Element, o: { cx: number; cy: number; s: number }) {
  const { cx, cy, s } = o;
  const root = g(parent);
  const ink = { fill: '#2f2a2c', stroke: '#1d191a', 'stroke-width': s * 0.06, 'stroke-linejoin': 'round' };
  path(root, `M ${pt(cx, cy)} L ${pt(cx - s * 1.1, cy - s * 0.55)} Q ${pt(cx - s * 1.25, cy)} ${pt(cx - s * 1.1, cy + s * 0.55)} Z`, ink);
  path(root, `M ${pt(cx, cy)} L ${pt(cx + s * 1.1, cy - s * 0.55)} Q ${pt(cx + s * 1.25, cy)} ${pt(cx + s * 1.1, cy + s * 0.55)} Z`, ink);
  path(root, `M ${pt(cx - s * 0.15, cy + s * 0.2)} L ${pt(cx - s * 0.55, cy + s * 1.3)} L ${pt(cx - s * 0.25, cy + s * 1.15)} Z`, ink);
  path(root, `M ${pt(cx + s * 0.15, cy + s * 0.2)} L ${pt(cx + s * 0.55, cy + s * 1.3)} L ${pt(cx + s * 0.25, cy + s * 1.15)} Z`, ink);
  el('ellipse', { cx, cy, rx: s * 0.28, ry: s * 0.32, ...ink }, root);
  return root;
}

/** A thick hardcover book seen from the front: brown cover, darker spine, cream page edges, gold tooling. */
export function makeBook(parent: Element, o: { x: number; y: number; w: number; h: number }) {
  const { x, y, w, h } = o;
  const root = g(parent);
  const r = Math.min(w, h) * 0.06;
  el('rect', { x: x + w * 0.04, y: y - h * 0.035, width: w * 0.92, height: h * 0.06, rx: r * 0.6, fill: '#f7ecd8', stroke: '#c7ad86', 'stroke-width': Math.max(0.6, w * 0.012) }, root);
  el('rect', { x, y, width: w, height: h, rx: r, fill: '#8a5433', stroke: '#4f2d19', 'stroke-width': Math.max(0.8, w * 0.02) }, root);
  el('rect', { x, y, width: w * 0.16, height: h, rx: r, fill: '#6b3d22' }, root);
  path(root, `M ${pt(x + w * 0.16, y + 1)} L ${pt(x + w * 0.16, y + h - 1)}`, { stroke: '#4f2d19', 'stroke-width': Math.max(0.6, w * 0.012) });
  el('rect', { x: x + w * 0.26, y: y + h * 0.08, width: w * 0.64, height: h * 0.84, rx: r * 0.5, fill: 'none', stroke: '#e2b365', 'stroke-width': Math.max(0.6, w * 0.018), opacity: 0.9 }, root);
  const cx = x + w * 0.58;
  const cy = y + h * 0.42;
  const s = w * 0.12;
  path(root, `M ${pt(cx, cy - s)} L ${pt(cx + s * 0.7, cy)} L ${pt(cx, cy + s)} L ${pt(cx - s * 0.7, cy)} Z`, { fill: '#e2b365', opacity: 0.95 });
  path(root, `M ${pt(cx - w * 0.2, cy + h * 0.24)} L ${pt(cx + w * 0.2, cy + h * 0.24)}`, { stroke: '#e2b365', 'stroke-width': Math.max(0.6, w * 0.02), 'stroke-linecap': 'round' });
  for (const k of [0.18, 0.5, 0.82]) {
    path(root, `M ${pt(x + w * 0.02, y + h * k)} L ${pt(x + w * 0.14, y + h * k)}`, { stroke: '#e2b365', 'stroke-width': Math.max(0.6, w * 0.016) });
  }
  return root;
}

/** A sweat drop (worried) and two sparkles (pleased / surprised); each returns its group for opacity. */
export function makeSweat(parent: Element, o: { x: number; y: number; s: number }) {
  const root = g(parent, { opacity: 0 });
  path(root, `M ${pt(o.x, o.y - o.s)} Q ${pt(o.x + o.s * 0.75, o.y + o.s * 0.2)} ${pt(o.x, o.y + o.s * 0.55)} Q ${pt(o.x - o.s * 0.75, o.y + o.s * 0.2)} ${pt(o.x, o.y - o.s)} Z`, {
    fill: '#bfe3ff',
    stroke: '#7fb6e0',
    'stroke-width': o.s * 0.1,
  });
  el('ellipse', { cx: o.x - o.s * 0.18, cy: o.y + o.s * 0.1, rx: o.s * 0.12, ry: o.s * 0.2, fill: '#fff' }, root);
  return root;
}

export function makeSparkles(parent: Element, spots: [number, number, number][]) {
  const root = g(parent, { opacity: 0 });
  for (const [x, y, s] of spots) {
    path(
      root,
      `M ${pt(x, y - s)} Q ${pt(x + s * 0.18, y - s * 0.18)} ${pt(x + s, y)} Q ${pt(x + s * 0.18, y + s * 0.18)} ${pt(x, y + s)} ` +
        `Q ${pt(x - s * 0.18, y + s * 0.18)} ${pt(x - s, y)} Q ${pt(x - s * 0.18, y - s * 0.18)} ${pt(x, y - s)} Z`,
      { fill: '#ffd36e', stroke: '#f2a541', 'stroke-width': s * 0.08 },
    );
  }
  return root;
}

// Small SVG helpers for the hand-drawn vector characters.
export const SVG_NS = 'http://www.w3.org/2000/svg';

type Attrs = Record<string, string | number | undefined>;

export function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

export const g = (parent: Element, attrs: Attrs = {}) => el('g', attrs, parent);
export const path = (parent: Element, d: string, attrs: Attrs = {}) => el('path', { d, ...attrs }, parent);

/** Number for path data: two decimals at most. */
export const n = (v: number) => (Math.round(v * 100) / 100).toString();
export const pt = (x: number, y: number) => `${n(x)} ${n(y)}`;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A jagged hair edge through alternating points (valley, tip, valley, ...), each segment a gentle curve bulging to
 * one side, as a path continuation (starts with the first point already current).
 */
export function hairEdge(points: [number, number][], bulge = 0.18): string {
  let d = '';
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    // perpendicular offset, alternating so the clumps curve like strands
    const dx = x1 - x0;
    const dy = y1 - y0;
    const s = (i % 2 ? 1 : -1) * bulge;
    d += ` Q ${pt(mx - dy * s, my + dx * s)} ${pt(x1, y1)}`;
  }
  return d;
}

/** Mirror an x coordinate around the character's center line. */
export const mirror = (x: number, cx = 200) => 2 * cx - x;

/** A path given in left-side coordinates, mirrored to the right side. Accepts only absolute M/L/Q/C/Z commands. */
export function mirrorPath(d: string, cx = 200): string {
  let flip = true;
  return d.replace(/-?\d+(\.\d+)?|[A-Za-z]/g, (tok) => {
    if (/[A-Za-z]/.test(tok)) {
      flip = true;
      return tok;
    }
    const out = flip ? n(2 * cx - Number(tok)) : tok;
    flip = !flip;
    return out;
  });
}

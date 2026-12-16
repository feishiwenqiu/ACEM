// The layout.json / presets.json pair of a layered-PNG character kit (see sprite.ts), checked before anything is drawn.
// No imports, so the unit tests can load it directly.

export interface KitLayer {
  id: string;
  file: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z: number;
  pivot: [number, number];
  visible: boolean;
}

export interface Kit {
  width: number;
  height: number;
  /** Sorted back to front. */
  layers: KitLayer[];
  /** Parts shown at rest; parts shown while holding the book (only the ones that differ from rest). */
  idle: Set<string>;
  readingOn: Set<string>;
  readingOff: Set<string>;
  /** Part -> the part whose shape clips it (iris to eye white, chin shadow to neck). */
  clip: Record<string, string>;
}

const ID = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
const FILE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.png$/; // relative, no "..", no scheme
const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const idList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ID.test(x)) : []);

/** Checks a layout.json / presets.json pair; throws on anything it cannot draw. */
export function parseKit(layout: unknown, presets: unknown): Kit {
  const L = (layout ?? {}) as { canvas?: { width?: unknown; height?: unknown }; layers?: unknown };
  const width = L.canvas?.width;
  const height = L.canvas?.height;
  if (!isNum(width, 16, 8192) || !isNum(height, 16, 8192)) throw new Error('layout.json: canvas size missing or out of range');
  if (!Array.isArray(L.layers) || !L.layers.length || L.layers.length > 300) throw new Error('layout.json: no layers');
  const layers: KitLayer[] = [];
  const seen = new Set<string>();
  for (const raw of L.layers as Record<string, unknown>[]) {
    const { id, file, x, y, z } = raw ?? {};
    const w = raw?.width;
    const h = raw?.height;
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id)) throw new Error(`layout.json: bad or repeated layer id ${String(id)}`);
    if (typeof file !== 'string' || !FILE.test(file)) throw new Error(`layout.json: bad file for ${id}`);
    if (!isNum(x, -width, width * 2) || !isNum(y, -height, height * 2) || !isNum(w, 1, 8192) || !isNum(h, 1, 8192)) {
      throw new Error(`layout.json: bad box for ${id}`);
    }
    const pv = raw.pivot;
    const pivot: [number, number] =
      Array.isArray(pv) && isNum(pv[0], -width, width * 2) && isNum(pv[1], -height, height * 2) ? [pv[0], pv[1]] : [x + w / 2, y + h / 2];
    seen.add(id);
    layers.push({ id, file, x, y, width: w, height: h, z: isNum(z, -1e4, 1e4) ? z : layers.length, pivot, visible: raw.visible !== false });
  }
  layers.sort((a, b) => a.z - b.z);

  const P = (presets ?? {}) as Record<string, { visible?: unknown; clip?: unknown } | undefined>;
  const known = (ids: string[]) => ids.filter((i) => seen.has(i));
  const idleList = known(idList(P.Idle?.visible));
  const idle = new Set(idleList.length ? idleList : layers.filter((l) => l.visible).map((l) => l.id));
  const reading = new Set(known(idList(P.Reading?.visible)));
  const notMouth = (i: string) => !i.startsWith('Mouth_');
  const readingOn = new Set(reading.size ? [...reading].filter((i) => !idle.has(i) && notMouth(i)) : []);
  const readingOff = new Set(reading.size ? [...idle].filter((i) => !reading.has(i) && notMouth(i)) : []);
  const clip: Record<string, string> = {};
  for (const preset of Object.values(P)) {
    const c = preset?.clip;
    if (!c || typeof c !== 'object') continue;
    for (const [a, b] of Object.entries(c as Record<string, unknown>)) {
      if (seen.has(a) && typeof b === 'string' && seen.has(b) && a !== b) clip[a] = b;
    }
  }
  return { width, height, layers, idle, readingOn, readingOff, clip };
}

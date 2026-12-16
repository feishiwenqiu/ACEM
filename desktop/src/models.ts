// The character models: the built-in vector ones, and those installed under public/live2d/ and listed in
// public/live2d/models.json (Live2D models, which scripts/fetch-live2d.mjs writes, and layered-PNG kits); and the two
// slots the user switches between: regular and chibi (Q版).
import type { CharacterSlots, ModelInfo, Variant } from './env';

/** Things the shell asks a model to do, mapped to one of the model's own motion groups. */
const CUES = ['tap', 'tapHead', 'pleased', 'surprised', 'concerned', 'cold', 'serious'] as const;
export type MotionCue = (typeof CUES)[number];

export interface ModelEntry {
  name: string;
  /** model3.json for Live2D, layout.json for a layered-PNG kit; unused for the built-in vector characters. */
  url: string;
  kind: 'live2d' | 'vector' | 'sprite';
  /** Shown in menus; defaults to name. */
  label: string;
  /** The slot this model is meant for, used when the user has not picked one. */
  variant?: Variant;
  /** Author, source and license, shown in the settings window. */
  credit?: string;
  /** Share of the window height the model fills (0.3..1, default 0.92); chibi models look right smaller. */
  fit?: number;
  /** Optional cue -> motion group overrides; without them the usual Tap/TapBody/TapHead groups are tried. */
  motions?: Partial<Record<MotionCue, string>>;
}

const DESIGN_CREDIT = 'ACEM 自绘矢量形象；外观参考 Claude 娘同人设定（原型：B 站 ZipZipPipe）';

/** Drawn in code (src/vector/), so they ship with the app and need no download or Cubism Core. */
export const BUILTIN_MODELS: readonly ModelEntry[] = [
  { name: 'claude-chan', url: '', kind: 'vector', label: 'Claude 娘', variant: 'regular', credit: DESIGN_CREDIT },
  { name: 'claude-chibi', url: '', kind: 'vector', label: 'Claude 娘 · Q版', variant: 'chibi', credit: DESIGN_CREDIT },
];

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** One models.json entry; null if it names no model this app can load. */
export function parseEntry(raw: unknown): ModelEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const name = text(m.name, 100);
  const url = text(m.url, 300);
  if (!name || url.includes('://') || url.startsWith('/') || url.split('/').includes('..')) return null; // stays in the app
  const kind = url.endsWith('.model3.json') ? 'live2d' : url.endsWith('/layout.json') ? 'sprite' : null;
  if (!kind) return null;
  const entry: ModelEntry = { name, url, kind, label: text(m.label, 40) || name };
  if (m.variant === 'regular' || m.variant === 'chibi') entry.variant = m.variant;
  const credit = text(m.credit, 300);
  if (credit) entry.credit = credit;
  if (typeof m.fit === 'number' && Number.isFinite(m.fit)) entry.fit = Math.min(1, Math.max(0.3, m.fit));
  if (m.motions && typeof m.motions === 'object') {
    const motions: Partial<Record<MotionCue, string>> = {};
    for (const cue of CUES) {
      const group = text((m.motions as Record<string, unknown>)[cue], 60);
      if (group) motions[cue] = group;
    }
    entry.motions = motions;
  }
  return entry;
}

/** The built-in characters, then models registered in public/live2d/models.json (bad or duplicate names skipped). */
export async function listModels(): Promise<ModelEntry[]> {
  const out: ModelEntry[] = BUILTIN_MODELS.map((m) => ({ ...m }));
  try {
    const res = await fetch('./live2d/models.json', { cache: 'no-store' });
    if (!res.ok) return out;
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return out;
    const seen = new Set<string>(out.map((m) => m.name));
    for (const raw of data) {
      const e = parseEntry(raw);
      if (e && !seen.has(e.name)) {
        seen.add(e.name);
        out.push(e);
      }
    }
    return out;
  } catch {
    return out; // missing file (the dev server may answer with index.html) or bad JSON
  }
}

/**
 * The model for one slot: the user's pick if it is installed, else the first model meant for that slot (an installed
 * model tagged for it before the built-in one). The regular slot also takes any model not meant to be chibi, so a
 * single model always shows; chibi may be empty.
 */
export function resolveSlot(models: ModelEntry[], slots: CharacterSlots, variant: Variant): ModelEntry | undefined {
  const picked = models.find((m) => m.name === slots[variant]);
  if (picked) return picked;
  const meant = models.find((m) => m.variant === variant && m.kind !== 'vector') ?? models.find((m) => m.variant === variant);
  if (meant || variant === 'chibi') return meant;
  return models.find((m) => m.variant !== 'chibi') ?? models[0];
}

/** What to show: the chosen variant's model, or the regular one while the chosen slot is empty. */
export function activeModel(models: ModelEntry[], slots: CharacterSlots): { entry?: ModelEntry; variant: Variant } {
  const entry = resolveSlot(models, slots, slots.variant);
  if (entry) return { entry, variant: slots.variant };
  return { entry: resolveSlot(models, slots, 'regular'), variant: 'regular' };
}

export function modelInfo(m: ModelEntry): ModelInfo {
  return { name: m.name, label: m.label, variant: m.variant ?? '', credit: m.credit ?? '' };
}

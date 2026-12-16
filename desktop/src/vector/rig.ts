// Runtime for the built-in vector characters and the layered-PNG ones (sprite.ts): a small Live2D-like parameter rig
// on top of plain SVG.
// Head angle (parallax between hair, face and features), tilt and body sway, breathing, blinking, eyes and head
// following the cursor, spring physics on hair locks and tassels, lip sync, and expressions per emotion.
import type { Character } from '../character';
import type { Emotion } from '../env';
import type { ModelEntry } from '../models';
import { clamp, el } from './svg';

const BOTTOM_RESERVED = 64; // the dock lives below the character

export interface FaceState {
  eyeOpen: number;
  eyeSmile: number;
  lookX: number;
  lookY: number;
  browY: number;
  browWorry: number;
  browCross: number;
  mouthOpen: number;
  mouthForm: number;
  cheek: number;
  sweat: number;
  sparkle: number;
  /** 0 = arms down, 1 = holding the book up (while thinking or reading a reply aloud); characters may ignore it. */
  pose: number;
}

/** A group that swings around a pivot like a pendulum (hair lock, tassel, ribbon). */
export interface Spring {
  el: SVGGElement;
  pivot: [number, number];
  /** Swing in degrees per unit of head speed (view units per second / 100). */
  gain: number;
  /** How much it counter-rotates against the head tilt to keep hanging down (0..1). */
  hang: number;
  stiffness?: number;
  damping?: number;
  /** Idle breeze amplitude in degrees. */
  breeze?: number;
  /** Largest swing either way, in degrees (default 25); long hair looks wrong swinging far. */
  limit?: number;
}

export interface ArtRig {
  /** Everything that sways and hops (pivot: feet). */
  root: SVGGElement;
  /** Body: breathes (scales up from the waist). Several groups when head parts sit between body parts. */
  torso: SVGGElement | SVGGElement[];
  /** Groups that follow the head (back hair behind the body, the head in front). */
  headGroups: SVGGElement[];
  /** Parallax layers inside the head groups: depth 1 moves with the face, negative moves the other way. */
  layers: { el: SVGGElement; depth: number }[];
  springs: Spring[];
  face(s: FaceState): void;
  /** Silhouette in view units, inside root, for hit testing; or a test of a point in view units. */
  hit: SVGGeometryElement | ((p: DOMPoint) => boolean);
}

export interface Art {
  viewBox: [number, number];
  /** Share of the available window height the figure fills. */
  fit: number;
  neck: [number, number];
  feet: [number, number];
  head: [number, number];
  headTop: number;
  waist: number;
  /** Head shift (view units), head tilt and body sway (degrees), hop height (view units), breathing (scale, default 0.007). */
  motion: { shift: number; tilt: number; sway: number; hop: number; breath?: number };
  build(svg: SVGSVGElement, defs: SVGDefsElement): ArtRig;
}

type ExprName = Emotion | 'thinking' | 'tap' | 'pat';
type Expr = Omit<FaceState, 'mouthOpen' | 'lookX' | 'lookY' | 'pose'> & { mouthBase: number };

const NEUTRAL: Expr = {
  eyeOpen: 1,
  eyeSmile: 0.12,
  browY: 0,
  browWorry: 0,
  browCross: 0,
  mouthForm: 0.5,
  mouthBase: 0,
  cheek: 0.3,
  sweat: 0,
  sparkle: 0,
};
const EXPRESSIONS: Record<ExprName, Expr> = {
  composed: NEUTRAL,
  pleased: { ...NEUTRAL, eyeSmile: 0.6, browY: 0.25, mouthForm: 1, cheek: 0.75, sparkle: 0.85 },
  cold: { ...NEUTRAL, eyeOpen: 0.49, eyeSmile: 0, browY: -0.45, browCross: 0.35, mouthForm: 0.18, cheek: 0 },
  serious: { ...NEUTRAL, eyeOpen: 0.87, eyeSmile: 0, browY: -0.52, browCross: 0.95, mouthForm: -0.48, cheek: 0.04 },
  concerned: { ...NEUTRAL, eyeOpen: 0.85, eyeSmile: 0, browY: -0.1, browWorry: 1, mouthForm: -0.6, cheek: 0.15, sweat: 1 },
  surprised: { ...NEUTRAL, eyeOpen: 1.2, eyeSmile: 0, browY: 1, mouthForm: -0.8, mouthBase: 0.55, cheek: 0.35, sparkle: 0.5 },
  thinking: { ...NEUTRAL, eyeOpen: 0.92, eyeSmile: 0.1, browY: 0.2, browWorry: 0.45, mouthForm: -0.05, cheek: 0.2 },
  tap: { ...NEUTRAL, eyeSmile: 1, browY: 0.3, mouthForm: 1, mouthBase: 0.25, cheek: 0.85, sparkle: 1 },
  pat: { ...NEUTRAL, eyeSmile: 1, browWorry: 0.4, mouthForm: 0.7, cheek: 1 },
};
const FACE_KEYS = Object.keys(NEUTRAL) as (keyof Expr)[];

export function createVectorCharacter(container: HTMLElement, entry: ModelEntry, art: Art, kind: 'vector' | 'sprite' = 'vector'): Character & {
  setThinking(on: boolean): void;
  mouthLevel(): number;
  expression(): string;
  settle(): void;
} {
  const [vw, vh] = art.viewBox;
  const svg = el('svg', { viewBox: `0 0 ${vw} ${vh}`, class: 'vector-character', 'aria-label': entry.label });
  const defs = el('defs', {}, svg);
  const rig = art.build(svg, defs);
  const torsos = Array.isArray(rig.torso) ? rig.torso : [rig.torso];
  container.appendChild(svg);

  const layout = () => {
    const availH = window.innerHeight - BOTTOM_RESERVED;
    let h = availH * (entry.fit ?? art.fit);
    let w = (h * vw) / vh;
    if (w > window.innerWidth * 0.98) {
      w = window.innerWidth * 0.98;
      h = (w * vh) / vw;
    }
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
    svg.style.left = `${(window.innerWidth - w) / 2}px`;
    svg.style.bottom = `${BOTTOM_RESERVED}px`;
  };
  layout();
  window.addEventListener('resize', layout);

  /** A point in view units -> window coordinates (through the root group's current transform). */
  const toWindow = (x: number, y: number) => {
    const m = rig.root.getScreenCTM();
    return m ? new DOMPoint(x, y).matrixTransform(m) : new DOMPoint(x, y);
  };
  const toView = (x: number, y: number) => {
    const m = rig.root.getScreenCTM();
    return m ? new DOMPoint(x, y).matrixTransform(m.inverse()) : new DOMPoint(x, y);
  };

  // ---- state
  const cur: Expr = { ...NEUTRAL };
  let expr: ExprName = 'composed';
  let exprUntil = 0;
  let thinking = false;
  let mouthIn = 0;
  let mouth = 0;
  let lookTX = 0;
  let lookTY = 0;
  let eyeX = 0;
  let eyeY = 0;
  let angX = 0;
  let angY = 0;
  let angZ = 0;
  let prevHeadX = 0;
  let headVel = 0;
  let hopStart = -10;
  let pose = 0;
  let lastTalk = -10;
  let nextBlink = performance.now() / 1000 + 1.5 + Math.random() * 3;
  let blinkStart = -10;
  let doubleBlink = false;
  const springState = rig.springs.map(() => ({ a: 0, v: 0 }));
  let last = performance.now();
  let raf = 0;

  const ease = (current: number, target: number, rate: number, dt: number) => current + (target - current) * (1 - Math.exp(-rate * dt));

  function blinkOpen(t: number): number {
    if (t >= nextBlink && t - blinkStart > 0.4) {
      blinkStart = t;
      doubleBlink = Math.random() < 0.2;
      nextBlink = t + 2.4 + Math.random() * 3.8;
    }
    const d = 0.17;
    let p = t - blinkStart;
    if (doubleBlink && p > d + 0.1) p -= d + 0.1;
    if (p < 0 || p > d) return 1;
    return 1 - Math.sin((p / d) * Math.PI);
  }

  function step(now: number, snap = false) {
    const dt = snap ? 1 : clamp((now - last) / 1000, 0.001, 0.05);
    last = now;
    const t = now / 1000;

    const name: ExprName = thinking ? 'thinking' : now < exprUntil ? expr : 'composed';
    const target = EXPRESSIONS[name];
    for (const k of FACE_KEYS) cur[k] = snap ? target[k] : ease(cur[k], target[k], 7, dt);

    mouth = snap ? mouthIn : ease(mouth, mouthIn, mouthIn > mouth ? 30 : 14, dt);
    const talking = mouth > 0.04;
    if (talking) lastTalk = t;
    const holdBook = thinking || t - lastTalk < 1.6;
    pose = snap ? (holdBook ? 1 : 0) : ease(pose, holdBook ? 1 : 0, 9, dt);

    // Head: idle drift + looking at the cursor (or up and aside while thinking) + a little nod while talking.
    const idleX = 0.16 * Math.sin(t * 0.41) + 0.06 * Math.sin(t * 1.13 + 2);
    const idleY = 0.08 * Math.sin(t * 0.33 + 1.7);
    const idleZ = 0.22 * Math.sin(t * 0.27 + 0.5) + 0.08 * Math.sin(t * 0.71);
    const wantX = thinking ? -0.45 + idleX * 0.3 : lookTX * 0.75 + idleX * 0.5;
    const wantY = thinking ? -0.35 : lookTY * 0.6 + idleY + (talking ? 0.08 * Math.sin(t * 8.5) * mouth : 0);
    const wantZ = thinking ? -0.5 : idleZ - lookTX * 0.15;
    angX = ease(angX, clamp(wantX, -1, 1), 3.5, dt);
    angY = ease(angY, clamp(wantY, -1, 1), 3.5, dt);
    angZ = ease(angZ, clamp(wantZ, -1, 1), 2.5, dt);
    eyeX = ease(eyeX, thinking ? -0.7 : clamp(lookTX * 1.6, -1, 1), 10, dt);
    eyeY = ease(eyeY, thinking ? -0.8 : clamp(lookTY * 1.6, -1, 1), 10, dt);

    // Body: slow sway, breathing, a hop after a tap.
    const { shift, tilt, sway, hop } = art.motion;
    const breath = (Math.sin((t * 2 * Math.PI) / 3.8) + 1) / 2;
    const hp = (t - hopStart) / 0.42;
    const hopY = hp >= 0 && hp <= 1 ? -Math.sin(hp * Math.PI) * hop : 0;
    const swayDeg = sway * Math.sin(t * 0.52) + angX * sway * 0.6;
    const [fx, fy] = art.feet;
    rig.root.setAttribute('transform', `translate(0 ${hopY.toFixed(2)}) rotate(${swayDeg.toFixed(3)} ${fx} ${fy})`);
    const breathScale = 1 + breath * (art.motion.breath ?? 0.007);
    const torsoT = `translate(0 ${art.waist}) scale(1 ${breathScale.toFixed(5)}) translate(0 ${-art.waist})`;
    for (const torso of torsos) torso.setAttribute('transform', torsoT);
    const [nx, ny] = art.neck;
    const neckRise = (art.waist - ny) * (breathScale - 1);
    const hx = angX * shift;
    const hy = angY * shift * 0.5 - neckRise;
    const headT = `translate(${hx.toFixed(2)} ${hy.toFixed(2)}) rotate(${(angZ * tilt).toFixed(3)} ${nx} ${ny})`;
    for (const grp of rig.headGroups) grp.setAttribute('transform', headT);
    for (const { el: layer, depth } of rig.layers) {
      layer.setAttribute('transform', `translate(${(angX * shift * depth).toFixed(2)} ${(angY * shift * 0.5 * depth).toFixed(2)})`);
    }

    // Springs: driven by how fast the head moves sideways and by its tilt, plus a breeze.
    const vel = (hx - prevHeadX) / dt;
    prevHeadX = hx;
    headVel = ease(headVel, vel, 12, dt);
    rig.springs.forEach((s, i) => {
      const st = springState[i];
      const rest = -angZ * tilt * s.hang - swayDeg * 0.5 * s.hang + (s.breeze ?? 0.6) * Math.sin(t * 1.3 + i * 1.7);
      const want = rest - (headVel / 100) * s.gain;
      const k = s.stiffness ?? 55;
      const c = s.damping ?? 6.5;
      if (snap) {
        st.a = clamp(want, -(s.limit ?? 25), s.limit ?? 25);
        st.v = 0;
      } else {
        st.v += (k * (want - st.a) - c * st.v) * dt;
        st.a = clamp(st.a + st.v * dt, -(s.limit ?? 25), s.limit ?? 25);
      }
      s.el.setAttribute('transform', `rotate(${st.a.toFixed(3)} ${s.pivot[0]} ${s.pivot[1]})`);
    });

    const blink = blinkOpen(t);
    rig.face({
      eyeOpen: cur.eyeOpen * blink,
      eyeSmile: cur.eyeSmile,
      lookX: eyeX,
      lookY: eyeY,
      browY: cur.browY,
      browWorry: cur.browWorry,
      browCross: cur.browCross,
      mouthOpen: Math.max(cur.mouthBase, mouth),
      mouthForm: talking ? Math.max(cur.mouthForm, 0.2) : cur.mouthForm,
      cheek: cur.cheek,
      sweat: cur.sweat,
      sparkle: cur.sparkle,
      pose,
    });
  }
  function frame(now: number) {
    step(now);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  rig.face({ ...NEUTRAL, lookX: 0, lookY: 0, mouthOpen: 0, pose: 0 }); // first paint before any frame

  const kick = (amount: number) => springState.forEach((s, i) => (s.v += amount * (i % 2 ? 1 : -1) * (0.6 + Math.random() * 0.8)));

  return {
    kind,
    name: entry.name,
    view: svg,
    setMouth(v) {
      mouthIn = clamp(v, 0, 1);
    },
    lookAt(x, y) {
      const head = toWindow(art.head[0], art.head[1]);
      lookTX = clamp((x - head.x) / (window.innerWidth * 0.8), -1, 1);
      lookTY = clamp((y - head.y) / (window.innerHeight * 0.8), -1, 1);
    },
    contains(x, y) {
      const p = toView(x, y);
      try {
        return typeof rig.hit === 'function' ? rig.hit(p) : rig.hit.isPointInFill(p);
      } catch {
        const b = svg.getBoundingClientRect();
        return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
      }
    },
    tap(x, y) {
      const p = toView(x, y);
      const onHead = p.y < art.neck[1];
      expr = onHead ? 'pat' : 'tap';
      exprUntil = performance.now() + (onHead ? 2200 : 1600);
      if (!onHead) hopStart = performance.now() / 1000;
      kick(onHead ? 40 : 90);
    },
    react(emotion: Emotion) {
      if (emotion === 'composed') {
        exprUntil = 0;
        return;
      }
      expr = emotion;
      exprUntil = performance.now() + 6000;
      if (emotion === 'surprised') kick(70);
    },
    setThinking(on: boolean) {
      thinking = on;
    },
    headTop() {
      return Math.max(0, toWindow(art.head[0], art.headTop).y);
    },
    mouthLevel() {
      return mouth;
    },
    /** Jump straight to the current targets (screenshots while animation frames are paused). */
    settle() {
      step(performance.now(), true);
    },
    expression() {
      return thinking ? 'thinking' : performance.now() < exprUntil ? expr : 'composed';
    },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', layout);
      svg.remove();
    },
  };
}

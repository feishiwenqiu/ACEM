import type { Emotion } from './env';

/** What the shell needs from whatever is drawing the character (a Live2D model or the placeholder). */
export interface Character {
  readonly kind: 'live2d' | 'placeholder';
  readonly name: string;
  /** Mouth openness 0..1 for lip sync; called every frame while audio plays (and once with 0 after). */
  setMouth(value: number): void;
  /** Look toward a point in window coordinates (may be outside the window). */
  lookAt(x: number, y: number): void;
  /** Whether a window point is on the character (used for click-through and dragging). */
  contains(x: number, y: number): boolean;
  /** A click on the character that was not a drag. */
  tap(x: number, y: number): void;
  /** A light reaction when she starts speaking with an emotion. */
  react(emotion: Emotion): void;
  /** Top of the character in window coordinates (to place the speech bubble). */
  headTop(): number;
}

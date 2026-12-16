import type { Emotion } from './env';

/** What the shell needs from whatever is drawing the character (a Live2D model, a vector or layered-PNG character, the placeholder). */
export interface Character {
  readonly kind: 'live2d' | 'vector' | 'sprite' | 'placeholder';
  readonly name: string;
  /** The element it draws into (a canvas or an svg), for fading between characters. */
  readonly view: HTMLElement | SVGElement;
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
  /** Remove it from the page and free its GPU and model resources. */
  destroy(): void;
  /** Optional: look thoughtful while a chat reply is on its way. */
  setThinking?(on: boolean): void;
  setListening?(on: boolean): void;
  setSpeaking?(on: boolean): void;
  /** Optional, for the selftest: how open the drawn mouth is now (0..1). */
  mouthLevel?(): number;
}

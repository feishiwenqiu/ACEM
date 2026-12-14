/// <reference types="vite/client" />

export type Emotion = 'composed' | 'pleased' | 'concerned' | 'surprised';

export type BridgePhase = 'idle' | 'starting' | 'ready' | 'stopped' | 'error';

export interface BridgeState {
  phase: BridgePhase;
  message: string;
  engine?: string;
  version?: string;
}

export interface SpeakOk {
  status: 'generated';
  message: string;
  text: string;
  emotion: Emotion;
  duration_s: number;
  temporary_voice: boolean;
  audio: Uint8Array;
}

export interface SpeakError {
  status: 'error';
  code: string | null;
  message: string;
  retryable?: boolean;
}

/** API exposed by electron/preload.cjs. */
export interface AcemApi {
  speak(text: string, emotion: Emotion): Promise<SpeakOk | SpeakError>;
  health(): Promise<Record<string, unknown> | null>;
  getBridgeState(): Promise<BridgeState | null>;
  onBridgeState(cb: (s: BridgeState) => void): () => void;
  onCursor(cb: (p: { x: number; y: number }) => void): () => void;
  setIgnoreMouse(ignore: boolean): void;
  dragStart(): void;
  dragEnd(): void;
}

declare global {
  interface Window {
    acem?: AcemApi;
    Live2DCubismCore?: unknown;
  }
}

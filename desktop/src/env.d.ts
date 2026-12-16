/// <reference types="vite/client" />

export type Emotion = 'composed' | 'pleased' | 'concerned' | 'surprised' | 'cold' | 'serious';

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

export type ChatEngine = 'auto' | 'claude-code' | 'api';

/** Which engine the next chat turn uses and where its credential comes from (never the credential itself). */
export interface ChatSummary {
  engine: 'claude-code' | 'api';
  source: 'saved' | 'env' | 'dev' | 'claude-code' | 'none';
  model: string;
}

/** Events of one chat turn, streamed from electron/chat.cjs. */
export type ChatEvent =
  | { id: number; type: 'start' }
  | { id: number; type: 'emotion'; emotion: Emotion }
  | { id: number; type: 'text'; text: string }
  | { id: number; type: 'sentence'; text: string; emotion: Emotion }
  | { id: number; type: 'done'; reply: string; emotion: Emotion; truncated: boolean }
  | { id: number; type: 'error'; code: string; message: string };

export interface ChatLine {
  role: 'user' | 'assistant';
  text: string;
  emotion?: Emotion;
  ts: number;
}

/** The two character slots: regular proportions and chibi (Q版). */
export type Variant = 'regular' | 'chibi';
export interface CharacterSlots {
  variant: Variant;
  regular: string;
  chibi: string;
}

/** An installed model as the menus show it (from public/live2d/models.json). */
export interface ModelInfo {
  name: string;
  label: string;
  /** The slot it is meant for, '' when untagged. */
  variant: Variant | '';
  credit: string;
}

/** What the character window reports: installed models, what each slot resolves to, and what is on screen. */
export interface ModelsReport {
  list: ModelInfo[];
  slots: { regular: string; chibi: string };
  current: string;
  variant: Variant;
}

export interface Settings {
  chat: { engine: ChatEngine; model: string; effort: 'low' | 'medium' | 'high'; baseUrl: string; historyTurns: number };
  voice: { autoSpeak: boolean };
  character: CharacterSlots & { scale: number };
  behavior: { greeting: boolean; tapTalk: boolean; idleMinutes: 0 | 10 | 30 | 60 };
  window: { alwaysOnTop: boolean; hotkey: string; openAtLogin: boolean };
}

export type SettingsPatch = { [K in keyof Settings]?: Partial<Settings[K]> };

/** What the character window gets (electron/main.cjs publicSettings). */
export interface PublicSettings {
  voice: Settings['voice'];
  character: Settings['character'];
  behavior: Settings['behavior'];
  hotkey: string;
  chat: ChatSummary;
  selftest: boolean;
}

/** What the settings window gets (electron/main.cjs settingsState). */
export interface SettingsState {
  settings: Settings;
  key: { saved: boolean; hint: string };
  keyStorage: boolean;
  envKey: boolean;
  claudePath: string;
  chat: ChatSummary;
  models: ModelsReport;
  hotkeyOk: boolean;
  packaged: boolean;
  dev: boolean;
  version: string;
  voice: { phase: BridgePhase; message: string; ladyRoot: string };
}

export interface Result {
  ok: boolean;
  code?: string;
  message: string;
}

/** API exposed by electron/preload.cjs to the character window. */
export interface AcemApi {
  speak(text: string, emotion: Emotion): Promise<SpeakOk | SpeakError>;
  health(): Promise<Record<string, unknown> | null>;
  getBridgeState(): Promise<BridgeState | null>;
  onBridgeState(cb: (s: BridgeState) => void): () => void;

  chat(text: string): Promise<{ ok: true; id: number } | { ok: false; code: string; message: string } | null>;
  chatCancel(): Promise<void>;
  chatHistory(): Promise<ChatLine[]>;
  onChatEvent(cb: (e: ChatEvent) => void): () => void;
  onChatCleared(cb: () => void): () => void;

  getSettings(): Promise<PublicSettings | null>;
  onSettings(cb: (s: PublicSettings) => void): () => void;
  openSettings(): void;
  onFocusInput(cb: () => void): () => void;

  onCursor(cb: (p: { x: number; y: number }) => void): () => void;
  setIgnoreMouse(ignore: boolean): void;
  dragStart(): void;
  dragEnd(): void;
  scaleStep(dir: number): void;
  reportModels(report: ModelsReport): void;
  setVariant(variant: Variant): void;
}

/** API exposed by electron/settings-preload.cjs to the settings window. */
export interface AcemSettingsApi {
  get(): Promise<SettingsState>;
  save(patch: SettingsPatch): Promise<SettingsState>;
  setKey(key: string): Promise<Result & { state: SettingsState }>;
  clearKey(): Promise<SettingsState>;
  testChat(): Promise<Result>;
  clearHistory(): Promise<{ ok: boolean }>;
  chooseLadyRoot(): Promise<SettingsState>;
  restartVoice(): Promise<SettingsState>;
  onState(cb: (s: SettingsState) => void): () => void;
}

declare global {
  interface Window {
    acem?: AcemApi;
    acemSettings?: AcemSettingsApi;
    Live2DCubismCore?: unknown;
  }
}

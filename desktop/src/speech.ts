// Plays sentences in order through the voice bridge. While one sentence plays, the next is already being
// synthesized, so a streamed chat reply starts speaking after its first sentence instead of after the whole reply.

import type { Emotion, SpeakError, SpeakOk } from './env';
import type { VoicePlayer } from './voice';

export interface SpeechItem {
  text: string;
  emotion: Emotion;
}

type Result = SpeakOk | SpeakError;

interface Entry extends SpeechItem {
  synth?: Promise<Result>;
  resolve: (played: boolean) => void;
}

export class SpeechQueue {
  private queue: Entry[] = [];
  private current: Entry | null = null;
  private state: 'idle' | 'synth' | 'play' = 'idle';
  private gen = 0;

  /** A sentence starts playing. */
  onStart?: (item: SpeechItem) => void;
  /** A sentence could not be synthesized or played; the queue moves on. */
  onError?: (item: SpeechItem, error: SpeakError) => void;
  /** Everything queued has been played (or failed). Not called after clear(). */
  onIdle?: () => void;

  constructor(
    private readonly synthesize: (text: string, emotion: Emotion) => Promise<Result>,
    private readonly voice: VoicePlayer,
  ) {}

  /** Anything playing, being synthesized or waiting. */
  get active(): boolean {
    return this.state !== 'idle' || this.queue.length > 0;
  }

  /** Queue a sentence; resolves true once it has been played, false if it failed or the queue was cleared. */
  enqueue(item: SpeechItem): Promise<boolean> {
    return new Promise((resolve) => {
      const e: Entry = { ...item, resolve };
      this.queue.push(e);
      // Something is playing and nothing is being prepared: start synthesizing this one now.
      if (this.state === 'play' && this.queue.length === 1) e.synth = this.synth(e);
      if (this.state === 'idle') void this.pump();
    });
  }

  /** Stop speaking and drop everything queued (a sentence already being synthesized still finishes server-side). */
  clear(): void {
    this.gen++;
    for (const e of this.queue) e.resolve(false);
    this.current?.resolve(false);
    this.queue = [];
    this.current = null;
    this.state = 'idle';
    this.voice.stop();
  }

  private synth(e: Entry): Promise<Result> {
    return this.synthesize(e.text, e.emotion).catch(
      (err: unknown): SpeakError => ({ status: 'error', code: 'BRIDGE_UNREACHABLE', message: String(err) }),
    );
  }

  private async pump(): Promise<void> {
    const gen = this.gen;
    while (gen === this.gen && this.queue.length) {
      const e = this.queue.shift()!;
      this.current = e;
      this.state = 'synth';
      e.synth ??= this.synth(e);
      const r = await e.synth;
      if (gen !== this.gen) return;
      if (r.status !== 'generated') {
        this.current = null;
        e.resolve(false);
        this.onError?.(e, r);
        continue;
      }
      this.state = 'play';
      if (this.queue.length) this.queue[0].synth ??= this.synth(this.queue[0]);
      this.onStart?.(e);
      let played = true;
      try {
        await this.voice.play(r.audio);
      } catch (err) {
        played = false;
        this.onError?.(e, { status: 'error', code: 'PLAYBACK', message: err instanceof Error ? err.message : String(err) });
      }
      if (gen !== this.gen) return;
      this.current = null;
      e.resolve(played);
    }
    if (gen === this.gen) {
      this.state = 'idle';
      this.onIdle?.();
    }
  }
}

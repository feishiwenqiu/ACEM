// Plays synthesized WAVs through Web Audio and turns the signal level into mouth openness for lip sync.

export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples = new Float32Array(1024);
  private source: AudioBufferSourceNode | null = null;
  private level = 0;

  get playing(): boolean {
    return this.source !== null;
  }

  private ensure(): { ctx: AudioContext; analyser: AnalyserNode } {
    if (!this.ctx || !this.analyser) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = this.samples.length;
      this.analyser.smoothingTimeConstant = 0.2;
      this.analyser.connect(this.ctx.destination);
    }
    return { ctx: this.ctx, analyser: this.analyser };
  }

  /** Plays the WAV; resolves when playback ends or is stopped. */
  async play(wav: Uint8Array): Promise<void> {
    const { ctx, analyser } = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume();
    this.stop();
    const buffer = await ctx.decodeAudioData(new Uint8Array(wav).buffer);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(analyser);
    this.source = src;
    await new Promise<void>((resolve) => {
      src.onended = () => {
        if (this.source === src) this.source = null;
        resolve();
      };
      src.start();
    });
  }

  stop(): void {
    const src = this.source;
    this.source = null;
    if (src) {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
    }
  }

  /** Mouth openness 0..1 for this frame: RMS of the current audio, fast attack, slower release. */
  mouth(): number {
    let target = 0;
    if (this.source && this.analyser) {
      this.analyser.getFloatTimeDomainData(this.samples);
      let sum = 0;
      for (let i = 0; i < this.samples.length; i++) sum += this.samples[i] * this.samples[i];
      const rms = Math.sqrt(sum / this.samples.length);
      target = Math.min(1, Math.max(0, (rms - 0.012) * 9));
    }
    this.level += (target - this.level) * (target > this.level ? 0.6 : 0.22);
    if (this.level < 0.002) this.level = 0;
    return this.level;
  }
}

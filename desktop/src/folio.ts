import type { Emotion } from './env';

const clamp = (x: number) => Math.min(1, Math.max(-1, x));
const ease = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/** Continuous performance for the Folio v2 rig. All timings are in seconds. */
export class Folio {
  thinking = false;
  listening = false;
  speaking = false;
  mouth = 0;
  private time = 0;
  private nextBlink = 2.1;
  private pointer = { x: 0, y: 0 };
  private gazeAge = Infinity;
  private eyeX = 0;
  private eyeY = 0;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private body = 0;
  private hair = 0;
  private curl = 0;
  private silk = 0;
  private listen = 0;
  private think = 0;
  private talk = 0;
  private cold = 0;
  private serious = 0;
  private emotion: Emotion = 'composed';
  private sinceReaction = 3;

  look(x: number, y: number) {
    this.pointer = { x: clamp(x), y: clamp(y) };
    this.gazeAge = 0;
  }

  react(emotion: Emotion) {
    this.emotion = emotion;
    this.sinceReaction = 0;
  }

  step(seconds: number, random = Math.random) {
    const dt = Math.max(0, Math.min(seconds, 0.1));
    const follow = (from: number, to: number, lag: number) => from + (to - from) * -Math.expm1(-dt / lag);
    const t = (this.time += dt);
    const age = (this.sinceReaction += dt);
    this.gazeAge += dt;
    const reaction = ease(age / 0.24) * ease((2.45 - age) / 0.72);
    const joy = this.emotion === 'pleased' ? reaction : 0;
    const surprise = this.emotion === 'surprised' ? reaction : 0;
    const worry = this.emotion === 'concerned' ? reaction : 0;
    // Carry the expression through a spoken line, including pauses between syllables.
    const hold = this.speaking || age < 2.25;
    const cold = (this.cold = follow(this.cold, +(hold && this.emotion === 'cold'), 0.24));
    const serious = (this.serious = follow(this.serious, +(hold && this.emotion === 'serious'), 0.16));
    const still = 1 - Math.min(1, cold + serious) * 0.82;
    const talk = (this.talk = follow(this.talk, +this.speaking, 0.13));
    const think = (this.think = follow(this.think, +(this.thinking && !this.speaking), 0.23));
    const listen = (this.listen = follow(this.listen, +(this.listening && !this.thinking && !this.speaking), 0.21));
    const attention = ease((5 - this.gazeAge) / 2) * (1 - think) * (0.3 + 0.7 * still);
    const { sin, cos } = Math;
    const breath = sin(1.56 * t + 0.21 * sin(0.81 * t));
    const x = this.pointer.x * attention + 0.09 * sin(t * 1.4) * still - 0.73 * think - 0.2 * cold;
    const y = this.pointer.y * attention + 0.07 * cos(t * 1.7) * still + 0.78 * think - 0.32 * worry + 0.24 * cold;
    this.eyeX = follow(this.eyeX, clamp(x), 0.045);
    this.eyeY = follow(this.eyeY, clamp(y), 0.052);
    const nod = talk * (2.6 * sin(t * 5.6) - 3 * this.mouth) + listen * (2.2 * sin(t * 3.5) - 3);
    this.yaw = follow(this.yaw, 21 * this.eyeX + 2 * sin(t * 0.95), 0.22);
    this.pitch = follow(this.pitch, 15 * this.eyeY + nod * still + 5 * surprise + 3 * joy - 19 * cold - 6 * serious, 0.23);
    this.roll = follow(this.roll, (3.3 * sin(1.11 * t) + 12 * listen) * still - 11 * think + 11 * joy - 13 * worry - 9 * cold, 0.26);
    this.body = follow(this.body, this.yaw * 0.24 + 1.1 * sin(0.87 * t), 0.36);

    // The tips trail the roots on reversals and settle toward a gravity offset on holds.
    const drive = this.yaw / 28 + this.roll / 37;
    this.curl = follow(this.curl, drive, 0.16);
    this.hair = follow(this.hair, this.curl, 0.27);
    this.silk = follow(this.silk, this.body / 8 + 0.22 * breath, 0.38);

    const blinkAge = t - this.nextBlink;
    if (blinkAge > 0.23) this.nextBlink = t + 2.35 + random() * 3.1;
    const blink = ease(blinkAge / 0.074) * ease((0.225 - blinkAge) / 0.125);
    const smile = joy * ease((age - 0.32) / 0.14) * ease((1.08 - age) / 0.23);
    const open = (1 - Math.max(blink, smile)) * (1 - 0.47 * cold - 0.14 * serious);
    return {
      EyeBallX: this.eyeX, EyeBallY: this.eyeY, EyeLOpen: open, EyeROpen: open,
      AngleX: this.yaw, AngleY: this.pitch, AngleZ: this.roll, BodyAngleX: this.body,
      Breath: 0.5 + (0.24 + 0.19 * still) * breath, Joy: joy, Light: sin(2.2 * t + this.yaw / 15) * (1 - cold) - cold,
      Chill: cold, Focus: serious,
      Brow: clamp((0.5 * listen + 0.4 * talk * this.mouth) * still - 0.42 * think + 0.8 * surprise - 0.65 * worry + 0.5 * joy - 0.55 * cold - 0.85 * serious),
      Bounce: joy * (0.17 + 0.24 * sin(8 * age)) + 0.46 * surprise + listen * 0.12,
      MouthForm: clamp(joy + (0.38 * listen + talk * (0.24 - 0.5 * this.mouth)) * still - 0.54 * think - 0.82 * worry + 0.13 * cold - 0.95 * serious),
      MouthOpenY: Math.max(this.mouth, 0.26 * surprise * (1 - talk)),
      Curl: clamp(1.7 * (this.curl - drive) - this.roll / 38 + 0.15 * sin(t * 1.66)),
      HairBack: clamp(1.24 * (this.hair - drive) + 0.12 * sin(t * 1.43)),
      Silk: clamp(this.silk - this.body / 8 + 0.14 * breath),
      Skirt: clamp(0.55 * this.silk - this.body / 14),
    };
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Folio } from '../src/folio.ts';

function sample(f, frames, fps = 60) {
  return Array.from({ length: frames }, () => f.step(1 / fps, () => 0.5));
}

test('Folio starts visible without an interaction and blinks at different frame rates', () => {
  for (const fps of [30, 60, 120]) {
    const poses = sample(new Folio(), 4 * fps, fps);
    assert.ok(poses.every(p => Object.values(p).every(Number.isFinite)));
    assert.ok(poses.some(p => p.EyeLOpen === 0 && p.EyeROpen === 0));
    assert.equal(poses.at(-1).EyeLOpen, 1);
  }
});

test('cold and serious remain distinct through speech, blink and recover', () => {
  const f = new Folio();
  f.speaking = true;
  f.mouth = 0.56;
  f.react('cold');
  const cold = sample(f, 210);
  assert.ok(cold.some(p => p.EyeLOpen === 0));
  assert.ok(cold.at(-1).Chill > 0.95 && cold.at(-1).EyeLOpen < 0.6);
  f.react('serious');
  const serious = sample(f, 210);
  assert.ok(serious.at(-1).Focus > 0.95 && serious.at(-1).Chill < 0.01);
  assert.ok(serious.at(-1).MouthForm < -0.8 && serious.at(-1).EyeLOpen > 0.8);
  assert.ok([...cold, ...serious].every(p => p.MouthOpenY === 0.56));
  f.speaking = false;
  f.mouth = 0;
  const rest = sample(f, 90).at(-1);
  assert.ok(rest.Focus < 0.001 && rest.Chill < 0.001 && rest.MouthOpenY === 0);
});

test('eyes lead the head and the hair settles after a direction change', () => {
  const f = new Folio();
  f.look(1, 0);
  const first = sample(f, 5).at(-1);
  assert.ok(first.EyeBallX > 0.7 && first.AngleX < 8);
  assert.ok(sample(f, 60).at(-1).AngleX > 15);
  f.look(-1, 0);
  const after = sample(f, 120);
  assert.ok(after[5].EyeBallX < 0 && after[5].AngleX > 0);
  assert.ok(Math.max(...after.map(p => p.HairBack)) > 0.55);
  assert.ok(Math.abs(after.at(-1).HairBack) < 0.25);
});

test('speech takes priority over thinking and lip sync survives a happy reaction', () => {
  const f = new Folio();
  f.listening = true;
  assert.ok(sample(f, 80).at(-1).AngleZ > 7);
  f.thinking = true;
  assert.ok(sample(f, 80).at(-1).EyeBallY > 0.5);
  f.speaking = true;
  f.mouth = 0.68;
  f.react('pleased');
  const happy = sample(f, 40).at(-1);
  assert.ok(happy.EyeBallY < 0.3 && happy.Joy > 0.95);
  assert.equal(happy.MouthOpenY, 0.68);
  f.mouth = 0;
  f.thinking = f.speaking = f.listening = false;
  const calm = sample(f, 180).at(-1);
  assert.equal(calm.Joy, 0);
  assert.equal(calm.MouthOpenY, 0);
});

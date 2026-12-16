// Layered-PNG character kits: models.json entries that point at a layout.json, and the layout/presets checks
// (src/models.ts and src/vector/kit.ts, loaded with Node's TypeScript type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEntry } from '../src/models.ts';
import { parseKit } from '../src/vector/kit.ts';

test('models.json: layout.json is a layered kit, model3.json is Live2D, paths stay inside the app', () => {
  assert.equal(parseEntry({ name: 'Lady', url: './live2d/models/Lady/layout.json', variant: 'regular' })?.kind, 'sprite');
  assert.equal(parseEntry({ name: 'Hiyori', url: './live2d/models/Hiyori/Hiyori.model3.json' })?.kind, 'live2d');
  for (const url of [
    'https://example.com/layout.json',
    '/abs/layout.json',
    './live2d/models/../../layout.json',
    './live2d/models/Lady/layout.txt',
    './live2d/models/Lady/mylayout.json',
  ]) {
    assert.equal(parseEntry({ name: 'X', url }), null, url);
  }
});

const layer = (id, z, extra = {}) => ({ id, file: `Parts/${id}.png`, x: 10, y: 20, width: 30, height: 40, z, visible: true, ...extra });
const layout = {
  canvas: { width: 400, height: 800 },
  layers: [
    layer('Face', 3),
    layer('Hair_Back', 0, { pivot: [200, 50] }),
    layer('Arm_R', 1),
    layer('Arm_Book_R', 9, { visible: false }),
    layer('Neck', 2),
    layer('Chin_Shadow', 2.5),
    layer('White_R', 4),
    layer('Iris_R', 5),
    layer('Mouth_Rest', 6),
    layer('Mouth_Talk', 7, { visible: false }),
  ],
};
const idle = ['Hair_Back', 'Arm_R', 'Neck', 'Chin_Shadow', 'Face', 'White_R', 'Iris_R', 'Mouth_Rest'];
const presets = {
  Idle: { visible: idle, clip: { Chin_Shadow: 'Neck' } },
  Reading: { visible: [...idle.filter((i) => i !== 'Arm_R' && i !== 'Mouth_Rest'), 'Arm_Book_R', 'Mouth_Talk'], clip: { Iris_R: 'White_R', Gone: 'Face' } },
};

test('kit: layers sorted back to front, pivots kept or centred, book pose and clips read from the presets', () => {
  const kit = parseKit(layout, presets);
  assert.deepEqual(kit.layers.map((l) => l.id).slice(0, 4), ['Hair_Back', 'Arm_R', 'Neck', 'Chin_Shadow']);
  assert.deepEqual(kit.layers.find((l) => l.id === 'Hair_Back').pivot, [200, 50]);
  assert.deepEqual(kit.layers.find((l) => l.id === 'Face').pivot, [25, 40]); // box centre
  assert.deepEqual([...kit.readingOn], ['Arm_Book_R']); // mouths are left to lip sync
  assert.deepEqual([...kit.readingOff], ['Arm_R']);
  assert.deepEqual(kit.clip, { Chin_Shadow: 'Neck', Iris_R: 'White_R' }); // unknown parts dropped
  assert.ok(kit.idle.has('Face') && !kit.idle.has('Mouth_Talk'));
});

test('kit: without presets the layout visibility is the rest pose and there is no book pose', () => {
  const kit = parseKit(layout, undefined);
  assert.ok(kit.idle.has('Mouth_Rest') && !kit.idle.has('Arm_Book_R'));
  assert.equal(kit.readingOn.size, 0);
});

test('kit: refuses files outside the kit, repeated ids and missing canvas', () => {
  const bad = (layers, canvas = layout.canvas) => () => parseKit({ canvas, layers }, {});
  assert.throws(bad([layer('Face', 0, { file: '../secret.png' })]), /bad file/);
  assert.throws(bad([layer('Face', 0, { file: 'https://x/a.png' })]), /bad file/);
  assert.throws(bad([layer('Face', 0), layer('Face', 1)]), /repeated/);
  assert.throws(bad([layer('Face', 0)], { width: 'big' }), /canvas/);
  assert.throws(bad([]), /no layers/);
});

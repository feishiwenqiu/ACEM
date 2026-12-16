// Slot resolution for the regular / chibi character (src/models.ts, loaded with Node's TypeScript type stripping).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeModel, BUILTIN_MODELS, resolveSlot } from '../src/models.ts';

const m = (name, variant) => ({ name, url: `./live2d/models/${name}/${name}.model3.json`, kind: 'live2d', label: name, variant });
const slots = (variant, regular = '', chibi = '') => ({ variant, regular, chibi });

test('a single untagged model is the regular slot; chibi stays empty', () => {
  const list = [m('Hiyori')];
  assert.equal(resolveSlot(list, slots('regular'), 'regular')?.name, 'Hiyori');
  assert.equal(resolveSlot(list, slots('regular'), 'chibi'), undefined);
  const shown = activeModel(list, slots('chibi'));
  assert.equal(shown.entry?.name, 'Hiyori');
  assert.equal(shown.variant, 'regular'); // falls back while the chibi slot is empty
});

test('tags fill the slots; an installed pick wins; a missing pick falls back', () => {
  const list = [m('Hiyori'), m('Little', 'chibi'), m('Chan', 'regular')];
  assert.equal(resolveSlot(list, slots('regular'), 'regular')?.name, 'Chan');
  assert.equal(resolveSlot(list, slots('regular'), 'chibi')?.name, 'Little');
  assert.equal(resolveSlot(list, slots('regular', 'Hiyori'), 'regular')?.name, 'Hiyori');
  assert.equal(resolveSlot(list, slots('regular', 'Gone', 'Gone'), 'chibi')?.name, 'Little');
  assert.deepEqual(
    (({ entry, variant }) => [entry?.name, variant])(activeModel(list, slots('chibi'))),
    ['Little', 'chibi'],
  );
});

test('the regular slot never takes a chibi model while another exists', () => {
  const list = [m('Little', 'chibi'), m('Hiyori')];
  assert.equal(resolveSlot(list, slots('regular'), 'regular')?.name, 'Hiyori');
  assert.equal(resolveSlot([m('Little', 'chibi')], slots('regular'), 'regular')?.name, 'Little');
});

test('the built-in characters fill both slots by default, and an installed Live2D model can still be picked', () => {
  const list = [...BUILTIN_MODELS, m('Hiyori')];
  assert.equal(resolveSlot(list, slots('regular'), 'regular')?.name, 'claude-chan');
  assert.equal(resolveSlot(list, slots('regular'), 'chibi')?.name, 'claude-chibi');
  assert.equal(resolveSlot(list, slots('regular', 'Hiyori'), 'regular')?.name, 'Hiyori');
  assert.ok(BUILTIN_MODELS.every((b) => b.kind === 'vector' && b.credit));
});

test('an installed model tagged for a slot takes it before the built-in one', () => {
  const list = [...BUILTIN_MODELS, m('Little', 'chibi'), m('Hiyori')];
  assert.equal(resolveSlot(list, slots('regular'), 'chibi')?.name, 'Little');
  assert.equal(resolveSlot(list, slots('regular'), 'regular')?.name, 'claude-chan'); // Hiyori is untagged
  assert.equal(resolveSlot(list, slots('regular', '', 'claude-chibi'), 'chibi')?.name, 'claude-chibi');
});

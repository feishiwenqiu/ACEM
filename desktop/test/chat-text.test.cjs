'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ReplyStream, SentenceSplitter, toSpeakable, normEmotion } = require('../electron/chat-text.cjs');

/** Feed text to a ReplyStream in fixed-size pieces; returns the stream and the concatenated added text. */
function feed(text, size) {
  const rs = new ReplyStream();
  let added = '';
  for (let i = 0; i < text.length; i += size) added += rs.push(text.slice(i, i + size));
  return { rs, added };
}

test('ReplyStream decodes the reply incrementally at every split point, escapes included', () => {
  const obj = { emotion: 'concerned', reply: '主人，"引号"\\反斜杠\n换行\t制表 \u00e9 结束。' };
  const json = JSON.stringify(obj).replace('é', '\\u00e9'); // force a \u escape into the stream
  for (let size = 1; size <= json.length; size++) {
    const { rs, added } = feed(json, size);
    assert.equal(added, obj.reply, `chunk size ${size}`);
    assert.equal(rs.emotion, 'concerned');
    assert.deepEqual(rs.finish(), { reply: obj.reply.trim(), emotion: 'concerned', complete: true });
  }
});

test('ReplyStream keeps the decoded part of a truncated object', () => {
  const { rs } = feed('{"emotion":"pleased","reply":"说到一半', 3);
  assert.deepEqual(rs.finish(), { reply: '说到一半', emotion: 'pleased', complete: false });
});

test('ReplyStream treats non-JSON output as the reply itself', () => {
  const { rs, added } = feed('  主人，这是纯文本。', 2);
  assert.equal(added, '主人，这是纯文本。');
  assert.deepEqual(rs.finish(), { reply: '主人，这是纯文本。', emotion: 'composed', complete: true });
});

test('ReplyStream maps an unknown emotion to composed', () => {
  const { rs } = feed('{"emotion":"furious","reply":"好的。"}', 4);
  assert.equal(rs.emotion, 'composed');
  assert.equal(rs.finish().emotion, 'composed');
  assert.equal(normEmotion('pleased'), 'pleased');
  assert.equal(normEmotion(undefined), 'composed');
});

test('cold and serious are available before the first sentence is spoken', () => {
  for (const emotion of ['cold', 'serious']) {
    const { rs } = feed(`{"emotion":"${emotion}","reply":"主人，`, 1);
    assert.equal(rs.emotion, emotion);
    rs.push('请听我说。"}');
    assert.equal(rs.finish().emotion, emotion);
  }
});

function split(text, size, opts) {
  const sp = new SentenceSplitter(opts);
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(...sp.push(text.slice(i, i + size)));
  return [...out, ...sp.flush()];
}

test('SentenceSplitter cuts at sentence ends; a short quoted aside joins what follows', () => {
  const text = '主人，早上好。今天天气不错！要出去走走吗？「当然。」好的…';
  for (const size of [1, 2, 7, 100]) {
    assert.deepEqual(split(text, size), ['主人，早上好。', '今天天气不错！', '要出去走走吗？', '「当然。」好的…'], `size ${size}`);
  }
});

test('SentenceSplitter keeps closing marks with their sentence and merges fragments too short to say alone', () => {
  assert.deepEqual(split('她说：“好的。”然后离开了。', 1), ['她说：“好的。”', '然后离开了。']);
  assert.deepEqual(split('嗯。好。这样就可以了。', 1), ['嗯。好。这样就可以了。']);
});

test('SentenceSplitter breaks run-on text near maxLen at a comma', () => {
  const long = '这是一句非常长的话，'.repeat(12);
  const parts = split(long, 3, { maxLen: 40 });
  assert.ok(parts.length > 2);
  for (const p of parts) assert.ok(p.length <= 40, p);
  assert.equal(parts.join(''), long.trim());
});

test('SentenceSplitter treats an English full stop, not a decimal point, as an end', () => {
  assert.deepEqual(split('Version 3.5 is out. Try it now.', 4), ['Version 3.5 is out.', 'Try it now.']);
});

test('toSpeakable strips markdown, code and links', () => {
  assert.equal(toSpeakable('**重点**：请看 `npm test` 的结果。'), '重点：请看 npm test 的结果。');
  assert.equal(toSpeakable('详见 https://example.com/a?b=1 。'), '详见 链接 。');
  assert.equal(toSpeakable('```js\nconst a = 1;\n```'), '');
  assert.equal(toSpeakable('## 标题\n- 第一项'), '标题 第一项');
  assert.equal(toSpeakable('……'), '');
});

test('ReplyStream looks past a ```json fence', () => {
  const text = '```json\n{"emotion":"surprised","reply":"哎呀。"}\n```';
  for (const size of [1, 3, 50]) {
    const { rs, added } = feed(text, size);
    assert.equal(added, '哎呀。', `size ${size}`);
    assert.deepEqual(rs.finish(), { reply: '哎呀。', emotion: 'surprised', complete: true });
  }
});

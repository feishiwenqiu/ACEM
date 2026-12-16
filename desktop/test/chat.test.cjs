// ChatService through the real Anthropic SDK against scripts/mock-anthropic.cjs (loopback, no network, no cost).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ChatService, buildRequest, FALLBACK_PERSONA } = require('../electron/chat.cjs');
const { startMockAnthropic } = require('../scripts/mock-anthropic.cjs');
const { buildPrompt, buildArgs } = require('../electron/claude-code.cjs');

const FAKE_CLAUDE = path.join(__dirname, 'fixtures', 'fake-claude.cjs');

function makeService(mock, dir, overrides = {}) {
  return new ChatService({
    fetch: globalThis.fetch,
    historyFile: path.join(dir, 'chat-history.json'),
    getSettings: () => ({ model: 'claude-opus-5-5', effort: 'low', baseUrl: '', historyTurns: 12 }),
    getCredential: () => ({ engine: 'api', apiKey: mock.key, baseUrl: mock.url, source: 'dev' }),
    getPersona: async () => FALLBACK_PERSONA,
    cli: { cwd: path.join(dir, 'cli'), resolve: () => ({ command: process.execPath, prefixArgs: [FAKE_CLAUDE] }) },
    ...overrides,
  });
}

/** Send one message and collect its events until done/error. */
function turn(svc, text) {
  return new Promise((resolve, reject) => {
    const seen = []; // events arrive before send() resolves with our id, and other turns' events interleave
    let id = null;
    const settle = () => {
      const mine = seen.filter((e) => e.id === id);
      if (mine.some((e) => e.type === 'done' || e.type === 'error')) {
        svc.off('event', onEvent);
        resolve(mine);
      }
    };
    const onEvent = (e) => {
      seen.push(e);
      if (id !== null) settle();
    };
    svc.on('event', onEvent);
    svc.send(text).then((r) => {
      if (!r.ok) {
        svc.off('event', onEvent);
        return reject(new Error(r.message));
      }
      id = r.id;
      settle();
    }, reject);
  });
}

test('buildRequest: official Opus gets caching, effort and refusal fallbacks; a gateway gets neither', () => {
  const common = { model: 'claude-opus-5-5', effort: 'low', system: [], messages: [{ role: 'user', content: 'hi' }] };
  const official = buildRequest({ ...common, official: true });
  assert.equal(official.beta, true);
  assert.deepEqual(official.params.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(official.params.fallbacks, 'default');
  assert.deepEqual(official.params.cache_control, { type: 'ephemeral' });
  assert.equal(official.params.output_config.effort, 'low');
  assert.equal(official.params.output_config.format.type, 'json_schema');

  const gateway = buildRequest({ ...common, official: false });
  assert.equal(gateway.beta, false);
  assert.equal('fallbacks' in gateway.params, false);
  assert.equal('cache_control' in gateway.params, false);

  const haiku = buildRequest({ ...common, model: 'claude-haiku-4-5', official: true });
  assert.equal(haiku.beta, false, 'no fallbacks param for models without server-side fallback');
  assert.equal('effort' in haiku.params.output_config, false, 'no effort for models that reject it');
});

test('ChatService streams a reply as text and sentences, remembers it, and sends history next turn', async (t) => {
  const mock = await startMockAnthropic();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-chat-'));
  t.after(async () => {
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const svc = makeService(mock, dir);

  const ev1 = await turn(svc, '你好');
  const done1 = ev1.find((e) => e.type === 'done');
  assert.ok(done1, JSON.stringify(ev1.find((e) => e.type === 'error')));
  assert.equal(done1.emotion, 'pleased');
  assert.match(done1.reply, /第 1 轮/);
  assert.ok(ev1.some((e) => e.type === 'emotion' && e.emotion === 'pleased'));
  const sentences = ev1.filter((e) => e.type === 'sentence').map((e) => e.text);
  assert.ok(sentences.length >= 3, sentences.join(' | '));
  assert.equal(sentences.join('').replace(/\s/g, ''), done1.reply.replace(/\s/g, ''), 'sentences cover the whole reply');
  const texts = ev1.filter((e) => e.type === 'text');
  assert.ok(texts.length > 3, 'reply streams in pieces');
  assert.equal(texts[texts.length - 1].text, done1.reply);

  const ev2 = await turn(svc, '再说一句');
  assert.match(ev2.find((e) => e.type === 'done').reply, /第 2 轮/);
  const sent = mock.requests[mock.requests.length - 1].body;
  assert.deepEqual(
    sent.messages.map((m) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.equal(JSON.parse(sent.messages[1].content).emotion, 'pleased');
  assert.equal(sent.model, 'claude-opus-5-5');

  // History survives a restart; clear() empties it.
  const again = makeService(mock, dir);
  assert.equal(again.history().length, 4);
  assert.equal(again.history()[1].role, 'assistant');
  again.clear();
  assert.equal(makeService(mock, dir).history().length, 0);
});

test('ChatService: a new message interrupts the previous turn and keeps history in order', async (t) => {
  const mock = await startMockAnthropic();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-chat-'));
  t.after(async () => {
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const svc = makeService(mock, dir);
  const first = turn(svc, '请来一段长篇回复');
  await new Promise((r) => setTimeout(r, 250)); // let it start streaming
  const second = turn(svc, '打断一下');
  const [ev1, ev2] = await Promise.all([first, second]);
  assert.equal(ev1[ev1.length - 1].code, 'CANCELLED');
  assert.ok(ev2.find((e) => e.type === 'done'));
  assert.deepEqual(
    svc.history().map((m) => m.role),
    ['user', 'assistant', 'user', 'assistant'],
  );

  // Three sends in a row: only one turn runs at a time and only the last one finishes.
  const a = turn(svc, '请来一段长篇回复');
  await new Promise((r) => setTimeout(r, 150));
  const b = turn(svc, '第二句');
  const c = turn(svc, '第三句');
  const [eva, evb, evc] = await Promise.all([a, b, c]);
  assert.equal(eva[eva.length - 1].code, 'CANCELLED');
  assert.equal(evb[evb.length - 1].code, 'CANCELLED');
  assert.ok(evc.find((e) => e.type === 'done'));
  const roles = svc.history().map((m) => m.role);
  for (let i = 0; i < roles.length; i++) assert.equal(roles[i], i % 2 ? 'assistant' : 'user', roles.join(','));
  assert.equal(svc.history().at(-2).text, '第三句');
});

test('ChatService reports a bad key and a missing key, and drops the failed message', async (t) => {
  const mock = await startMockAnthropic();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-chat-'));
  t.after(async () => {
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const bad = makeService(mock, dir, { getCredential: () => ({ engine: 'api', apiKey: 'wrong-key-123', baseUrl: mock.url, source: 'saved' }) });
  const ev = await turn(bad, '你好');
  assert.equal(ev[ev.length - 1].code, 'AUTH');
  assert.equal(bad.history().length, 0);

  const saved = { ...process.env };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_PROFILE;
  t.after(() => Object.assign(process.env, saved));
  const none = makeService(mock, dir, { getCredential: () => ({ engine: 'api', baseUrl: mock.url, source: 'none' }) });
  const ev2 = await turn(none, '你好');
  assert.ok(['NO_KEY', 'AUTH'].includes(ev2[ev2.length - 1].code), JSON.stringify(ev2[ev2.length - 1]));

  const ok = await makeService(mock, dir).test();
  assert.equal(ok.ok, true, ok.message);
  const notOk = await bad.test();
  assert.equal(notOk.code, 'AUTH');
});

test('Claude Code engine: tools and MCP off, transcript in the prompt, history kept', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mock = { key: '', url: '' };
  const svc = makeService(mock, dir, { getCredential: () => ({ engine: 'claude-code', source: 'claude-code' }) });

  const ev1 = await turn(svc, '你好');
  const done1 = ev1.find((e) => e.type === 'done');
  assert.ok(done1, JSON.stringify(ev1[ev1.length - 1]));
  assert.match(done1.reply, /此前的对话有 0 条/);
  assert.ok(ev1.filter((e) => e.type === 'sentence').length >= 2);

  const ev2 = await turn(svc, '还记得吗');
  assert.match(ev2.find((e) => e.type === 'done').reply, /您刚才说「还记得吗」。此前的对话有 1 条/);
  assert.deepEqual(svc.history().map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
});

test('Claude Code engine: a logged-out CLI and a cancelled turn are reported, nothing is kept', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acem-cli-'));
  const saved = process.env.FAKE_CLAUDE_MODE;
  t.after(() => {
    if (saved === undefined) delete process.env.FAKE_CLAUDE_MODE;
    else process.env.FAKE_CLAUDE_MODE = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const svc = makeService({ key: '', url: '' }, dir, { getCredential: () => ({ engine: 'claude-code', source: 'claude-code' }) });

  process.env.FAKE_CLAUDE_MODE = 'auth';
  const ev = await turn(svc, '你好');
  assert.equal(ev[ev.length - 1].code, 'CLI_AUTH');
  assert.equal(svc.history().length, 0);

  process.env.FAKE_CLAUDE_MODE = 'slow';
  const pending = turn(svc, '你好');
  await new Promise((r) => setTimeout(r, 300));
  svc.clear();
  const ev2 = await pending;
  assert.equal(ev2[ev2.length - 1].code, 'CANCELLED');
  assert.equal(svc.history().length, 0, 'clearing while a turn runs leaves nothing behind');

  const missing = makeService({ key: '', url: '' }, dir, {
    getCredential: () => ({ engine: 'claude-code', source: 'none' }),
    cli: { cwd: dir, resolve: () => null },
  });
  const ev3 = await turn(missing, '你好');
  assert.equal(ev3[ev3.length - 1].code, 'CLI_MISSING');
});

test('buildPrompt and buildArgs', () => {
  assert.equal(buildPrompt([], '你好'), '你好');
  const p = buildPrompt([{ role: 'user', text: 'A' }, { role: 'assistant', text: 'B' }], 'C');
  assert.match(p, /主人：A\n你：B/);
  assert.match(p, /主人现在说：C$/);
  const a = buildArgs({ system: 'S', model: 'claude-opus-5-5', effort: 'low' });
  for (const flag of ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--include-partial-messages']) assert.ok(a.includes(flag), flag);
  assert.equal(a[a.indexOf('--tools') + 1], '');
  assert.equal(a[a.indexOf('--model') + 1], 'claude-opus-5-5');
  assert.equal(a[a.indexOf('--effort') + 1], 'low');
  assert.ok(a[a.indexOf('--system-prompt') + 1].startsWith('S'));
});

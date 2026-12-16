// Chat with Claude through the Anthropic SDK, in the main process only (the key never reaches the renderer).
// Replies stream as structured JSON {emotion, reply}; the reply is decoded as it arrives, cut into sentences and sent
// to the renderer, which shows it in the bubble and speaks it sentence by sentence through the voice bridge.
'use strict';

const { EventEmitter } = require('node:events');
const Anthropic = require('@anthropic-ai/sdk');
const { EMOTIONS, ReplyStream, SentenceSplitter, toSpeakable } = require('./chat-text.cjs');
const { readJson, writeJson } = require('./settings.cjs');
const { buildPrompt, runTurn, claudeVersion } = require('./claude-code.cjs');

const MAX_INPUT = 2000;
const MAX_STORED = 200;
const OFFICIAL_HOST = 'api.anthropic.com';

// Models that take server-side refusal fallbacks (`fallbacks: "default"`), and models that take `output_config.effort`.
const FALLBACK_MODELS = new Set(['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const EFFORT_MODELS = /^claude-(fable|mythos|opus-5|opus-4-[5-9]|sonnet-5|sonnet-4-6|haiku-5)/;

const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    emotion: { type: 'string', enum: EMOTIONS },
    reply: { type: 'string' },
  },
  required: ['emotion', 'reply'],
  additionalProperties: false,
};

// Used until the voice bridge can serve the persona file (claude-lady/persona/claude_lady.md is the source of truth).
const FALLBACK_PERSONA = `# Claude 大小姐（Claude Lady）

- 你是 Claude，Anthropic 开发的 AI 助手，在这里以「Claude 大小姐」的人格陪伴主人。「大小姐」是虚构的、受过良好礼仪教育的成年女性人格设定；你的真实身份始终是 AI，不自称真实人类。
- 气质：庄严、端庄、沉着、温文尔雅、尊重他人、善于思考。用词典雅而克制；不卖萌、不撒娇、不拖长尾音、不堆砌口癖。
- 技术正确性优先，发现问题时礼貌而明确地指出，不以顺从代替判断；绝不声称完成了未经验证的事。
- 永不朗读密钥、令牌、密码、个人隐私数据或大段代码。`;

const DESKTOP_ADDENDUM = `

## 桌面陪伴模式（ACEM 桌面应用）

以下规则优先于上文中关于工具的说明：

- 你以 Live2D 形象常驻在主人的电脑桌面上，主人在输入框里和你聊天。这是私人对话，称呼对方为「主人」。
- 你的 reply 会显示在头顶的对话气泡里，并用你的声音逐句朗读。请像当面交谈一样回答：通常一到三句、合计不超过 80 个汉字；主人要求详细说明时也不要超过 300 字。
- 只写口语化的纯文字：不用 Markdown、列表、表格和表情符号，不写代码、命令、链接或长串字符。确实需要代码时，说明这里不便展示，并用一句话说清思路。
- 在这个应用里你没有任何工具：不能调用 speak、QQ 发送等工具，也不能查看或操作主人的电脑。不要声称做了做不到的事。
- emotion 从 composed（沉着）、pleased（欣慰）、concerned（关切）、surprised（略感意外）、cold（阴冷）、serious（严肃）中选，与 reply 的语气一致。严正提醒时可用 serious，主人指定阴冷语气或演绎阴冷台词时用 cold。拿不准时用 composed。`;

/** Request body for one chat turn. Pure, unit-tested. */
function buildRequest({ model, effort, system, messages, official }) {
  const params = {
    model,
    max_tokens: 16000,
    system,
    messages,
    output_config: { format: { type: 'json_schema', schema: REPLY_SCHEMA } },
  };
  if (EFFORT_MODELS.test(model)) params.output_config.effort = effort;
  if (!official) return { beta: false, params };
  // Official API only: cache the conversation prefix, and let a refusal fall back to another model server-side.
  params.cache_control = { type: 'ephemeral' };
  if (!FALLBACK_MODELS.has(model)) return { beta: false, params };
  return { beta: true, params: { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } };
}

/** What to tell the user about a failed request. */
function describeError(err, model) {
  if (err instanceof Anthropic.APIUserAbortError) return { code: 'CANCELLED', message: '已取消' };
  if (err instanceof Anthropic.CredentialsError) {
    return { code: 'NO_KEY', message: '还没有配置 Claude API Key：右键托盘图标 →「设置…」填写，或设置环境变量 ANTHROPIC_API_KEY。' };
  }
  if (err instanceof Anthropic.AuthenticationError) return { code: 'AUTH', message: 'API Key 无效或已失效，请在「设置…」里重新填写。' };
  if (err instanceof Anthropic.PermissionDeniedError) {
    return { code: 'FORBIDDEN', message: `没有权限使用这个接口（${err.status}）：可能是账户、地区或模型权限限制。` };
  }
  if (err instanceof Anthropic.NotFoundError) return { code: 'MODEL', message: `找不到模型「${model}」，请在「设置…」里换一个。` };
  if (err instanceof Anthropic.RateLimitError) return { code: 'RATE_LIMIT', message: '请求太频繁或额度不足，请稍后再试。' };
  if (err instanceof Anthropic.APIConnectionTimeoutError) return { code: 'TIMEOUT', message: '连接 Claude API 超时，请检查网络或代理。' };
  if (err instanceof Anthropic.APIConnectionError) return { code: 'NETWORK', message: '连不上 Claude API，请检查网络或代理（应用使用系统代理设置）。' };
  if (err instanceof Anthropic.APIError) {
    const detail = String(err.message || '').slice(0, 200);
    return { code: `HTTP_${err.status ?? 'ERR'}`, message: `Claude API 出错（${err.status ?? '?'}）：${detail}` };
  }
  return { code: 'ERROR', message: `对话失败：${err && err.message ? err.message : String(err)}` };
}

class ChatService extends EventEmitter {
  /**
   * @param {{
   *   fetch: typeof fetch,
   *   historyFile: string,
   *   getSettings: () => { model: string, effort: string, baseUrl: string, historyTurns: number },
   *   getCredential: () => { engine: 'api' | 'claude-code', apiKey?: string, baseUrl?: string, source: string },
   *   cli: { cwd: string, resolve: () => ({ command: string, prefixArgs?: string[] }) | null },
   *   getPersona: () => Promise<string>,
   * }} opts
   */
  constructor(opts) {
    super();
    this.fetch = opts.fetch;
    this.historyFile = opts.historyFile;
    this.getSettings = opts.getSettings;
    this.getCredential = opts.getCredential;
    this.getPersona = opts.getPersona;
    this.cli = opts.cli;
    this.messages = this._load();
    this.current = null;
    this.seq = 0;
  }

  _load() {
    const data = readJson(this.historyFile);
    const list = Array.isArray(data.messages) ? data.messages : [];
    return list.filter(
      (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length > 0,
    );
  }

  _save() {
    this.messages = this.messages.slice(-MAX_STORED);
    try {
      writeJson(this.historyFile, { version: 1, messages: this.messages });
    } catch (e) {
      console.error('[chat] could not save history:', e);
    }
  }

  _client() {
    const cred = this.getCredential();
    const s = this.getSettings();
    const baseURL = cred.baseUrl || s.baseUrl || null;
    // authToken: null keeps ANTHROPIC_AUTH_TOKEN (e.g. inherited from a Claude Code terminal) unread; without a saved
    // key the SDK falls back to ANTHROPIC_API_KEY, then an `ant auth login` profile.
    const client = new Anthropic(
      cred.apiKey
        ? { apiKey: cred.apiKey, baseURL, fetch: this.fetch, timeout: 120_000, maxRetries: 2 }
        : { authToken: null, baseURL, fetch: this.fetch, timeout: 120_000, maxRetries: 2 },
    );
    let official = true;
    try {
      official = new URL(client.baseURL).host === OFFICIAL_HOST;
    } catch {
      official = false;
    }
    return { client, official };
  }

  status() {
    const cred = this.getCredential();
    const s = this.getSettings();
    return { engine: cred.engine, source: cred.source, model: s.model, busy: Boolean(this.current), turns: this.messages.length };
  }

  /** Conversation for display (oldest first). */
  history(limit = 50, before = this.messages.length) {
    return this.messages.slice(0, before).slice(-limit).map((m) => {
      if (m.role === 'user') return { role: 'user', text: m.content, ts: m.ts ?? 0 };
      return { role: 'assistant', text: m.reply ?? m.content, emotion: m.emotion ?? 'composed', ts: m.ts ?? 0 };
    });
  }

  clear() {
    const turn = this.current;
    if (turn) {
      turn.discard = true; // its reply must not land in the fresh history
      turn.ac.abort();
    }
    this.messages = [];
    this._save();
  }

  cancel() {
    if (this.current) this.current.ac.abort();
  }

  /** The window of history sent with a request: the last N turns, starting with a user message. */
  _window(turns, turn) {
    const end = this.messages.lastIndexOf(turn.userMsg) + 1 || this.messages.length;
    let list = this.messages.slice(0, end).slice(-turns * 2 + 1);
    while (list.length && list[0].role !== 'user') list = list.slice(1);
    return list.map((m) => ({ role: m.role, content: m.content }));
  }

  /**
   * Start a turn. Events ('event', payload) carry the turn id:
   * start · emotion {emotion} · text {text: reply so far} · sentence {text, emotion} · done {reply, emotion} · error {code, message}
   */
  async send(text) {
    const input = typeof text === 'string' ? text.trim() : '';
    if (!input || input.length > MAX_INPUT) {
      return { ok: false, code: 'INVALID_INPUT', message: `消息需为 1–${MAX_INPUT} 字` };
    }
    // One turn at a time: interrupt the running one and let it settle (it records its partial reply) first, so the
    // history stays in order. A loop, because another send may have started a turn while this one was waiting.
    while (this.current) {
      const previous = this.current;
      previous.ac.abort();
      await previous.done;
    }
    const id = ++this.seq;
    const userMsg = { role: 'user', content: input, ts: Date.now() };
    const turn = { id, ac: new AbortController(), userMsg, done: null };
    this.current = turn;
    this.messages.push(userMsg);
    turn.done = this._run(turn).finally(() => {
      if (this.current === turn) this.current = null;
    });
    return { ok: true, id };
  }

  async _run(turn) {
    const { id, ac } = turn;
    const emit = (type, extra = {}) => this.emit('event', { id, type, ...extra });
    emit('start');
    const rs = new ReplyStream();
    const splitter = new SentenceSplitter();
    let emotionSent = false;
    const onText = (delta) => {
      if (ac.signal.aborted) return;
      const added = rs.push(delta);
      if (rs.emotion && !emotionSent) {
        emotionSent = true;
        emit('emotion', { emotion: rs.emotion });
      }
      if (!added) return;
      emit('text', { text: rs.reply });
      for (const s of splitter.push(added)) speak(s, rs.emotion ?? 'composed');
    };
    // Sentences go to the voice cleaned up (no markdown, code or links); one with nothing sayable is only shown.
    const speak = (sentence, emotion) => {
      const say = toSpeakable(sentence);
      if (say) emit('sentence', { text: say, emotion });
    };

    let model = '';
    let outcome; // { ok: true, stopReason } | { ok: false, info }
    try {
      const s = this.getSettings();
      model = s.model;
      const system = (await this.getPersona()) + DESKTOP_ADDENDUM;
      if (this.getCredential().engine === 'claude-code') {
        outcome = await this._runClaudeCode(turn, { system, settings: s, onText });
      } else {
        const { client, official } = this._client();
        const { beta, params } = buildRequest({
          model,
          effort: s.effort,
          system: [{ type: 'text', text: system }],
          messages: this._window(s.historyTurns, turn),
          official,
        });
        const api = beta ? client.beta.messages : client.messages;
        const stream = api.stream(params, { signal: ac.signal });
        stream.on('text', onText);
        const final = await stream.finalMessage();
        outcome = { ok: true, stopReason: final.stop_reason };
      }
    } catch (err) {
      outcome = { ok: false, info: describeError(err, model) };
    }

    if (outcome.ok && outcome.stopReason === 'refusal') {
      outcome = { ok: false, info: { code: 'REFUSED', message: '她婉拒了这个话题。换个说法或话题试试吧。' } };
    }
    const result = rs.finish();
    if (outcome.ok && !result.reply) outcome = { ok: false, info: { code: 'EMPTY', message: '这次没有得到回复，请再试一次。' } };

    if (outcome.ok) {
      if (result.reply !== rs.reply.trim()) emit('text', { text: result.reply });
      for (const s of splitter.flush()) speak(s, result.emotion);
      this._remember(turn, result);
      emit('done', { reply: result.reply, emotion: result.emotion, truncated: outcome.stopReason === 'max_tokens' });
      return;
    }
    if (outcome.info.code === 'CANCELLED' && result.reply) {
      this._remember(turn, result); // interrupted mid-reply: keep what she already said, the turns still alternate
    } else {
      this._drop(turn);
    }
    if (outcome.info.code !== 'CANCELLED' && outcome.info.code !== 'REFUSED' && outcome.info.code !== 'EMPTY') {
      console.error('[chat]', outcome.info.code, outcome.info.message);
    }
    emit('error', outcome.info);
  }

  async _runClaudeCode(turn, { system, settings, onText }) {
    const cli = this.cli.resolve();
    if (!cli) {
      return {
        ok: false,
        info: { code: 'CLI_MISSING', message: '没有找到 Claude Code（claude 命令）。请先安装并登录 Claude Code，或在「设置…」里改用 API Key。' },
      };
    }
    const i = this.messages.lastIndexOf(turn.userMsg);
    const earlier = this.history(MAX_STORED, i < 0 ? this.messages.length : i).slice(-settings.historyTurns * 2);
    const r = await runTurn({
      command: cli.command,
      prefixArgs: cli.prefixArgs,
      system,
      prompt: buildPrompt(earlier, turn.userMsg.content),
      model: settings.model,
      effort: settings.effort,
      cwd: this.cli.cwd,
      signal: turn.ac.signal,
      onText,
    });
    return r.ok ? { ok: true, stopReason: 'end_turn' } : { ok: false, info: { code: r.code, message: r.message } };
  }

  _remember(turn, result) {
    if (turn.discard) return; // the history was cleared while this turn ran
    const i = this.messages.lastIndexOf(turn.userMsg);
    if (i < 0) return;
    this.messages.splice(i + 1, 0, {
      role: 'assistant',
      content: JSON.stringify({ emotion: result.emotion, reply: result.reply }),
      reply: result.reply,
      emotion: result.emotion,
      ts: Date.now(),
    });
    this._save();
  }

  // A failed turn leaves no trace, so the user can simply send it again.
  _drop(turn) {
    const i = this.messages.lastIndexOf(turn.userMsg);
    if (i >= 0) this.messages.splice(i, 1);
    this._save();
  }

  /** Check key, network and model without generating anything (GET /v1/models/{model}). */
  async test() {
    if (this.getCredential().engine === 'claude-code') {
      const cli = this.cli.resolve();
      const version = cli ? await claudeVersion(cli.command) : '';
      if (!version) return { ok: false, code: 'CLI_MISSING', message: '没有找到可运行的 Claude Code（claude 命令）。' };
      return { ok: true, message: `找到 Claude Code ${version}，会使用它当前登录的账号（发一句话即可确认登录有效）。` };
    }
    const model = this.getSettings().model;
    try {
      const { client } = this._client();
      const info = await client.models.retrieve(model);
      return { ok: true, message: `连接正常：${info.display_name || info.id}` };
    } catch (err) {
      return { ok: false, ...describeError(err, model) };
    }
  }
}

module.exports = { ChatService, buildRequest, describeError, REPLY_SCHEMA, DESKTOP_ADDENDUM, FALLBACK_PERSONA };

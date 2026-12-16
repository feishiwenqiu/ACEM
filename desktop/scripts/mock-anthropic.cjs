// A stand-in for the Claude Messages API on 127.0.0.1, for `npm run dev:fake`, `npm run selftest` and `npm test`.
// It streams Server-Sent Events shaped like the real API (an omitted-thinking block, then the JSON reply in small
// deltas that split escapes), checks the request the way the app is expected to send it, and never calls out.
'use strict';

const http = require('node:http');

const KEY = 'mock-key';

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserText(messages) {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') return '';
  if (typeof last.content === 'string') return last.content;
  return (last.content || []).map((b) => (b && b.type === 'text' ? b.text : '')).join('');
}

/** Problems with a request body, or [] if it is what the app should send. */
function check(body) {
  const problems = [];
  if (typeof body.model !== 'string' || !body.model) problems.push('model missing');
  if (body.stream !== true) problems.push('expected stream: true');
  if (!Array.isArray(body.messages) || !body.messages.length) problems.push('messages missing');
  else {
    if (body.messages[0].role !== 'user') problems.push('first message must be user');
    if (body.messages[body.messages.length - 1].role !== 'user') problems.push('last message must be user');
  }
  const sys = Array.isArray(body.system) ? body.system.map((b) => b.text).join('') : String(body.system || '');
  if (!sys.includes('桌面陪伴模式')) problems.push('system prompt lacks the desktop addendum');
  if (body.output_config?.format?.type !== 'json_schema') problems.push('expected output_config.format json_schema');
  return problems;
}

function replyFor(body) {
  const text = lastUserText(body.messages).replace(/\s+/g, ' ').slice(0, 24);
  const turn = body.messages.filter((m) => m.role === 'user').length;
  if (text.includes('长篇')) {
    return {
      emotion: 'concerned',
      reply: '主人，这是一段比较长的模拟回复，用来检查逐句朗读与打断。第一句先说完；第二句紧随其后；第三句则稍微长一些，好让您有时间打断我。最后一句：请多保重。',
    };
  }
  return {
    emotion: 'pleased',
    reply: `主人，我收到了您的话：「${text}」。这是第 ${turn} 轮的模拟回复，用来检查流式朗读。祝您今天一切顺利！`,
  };
}

async function streamReply(res, body) {
  const json = JSON.stringify(replyFor(body));
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': 'req_mock' });
  sse(res, 'message_start', {
    type: 'message_start',
    message: {
      id: `msg_mock_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 42, output_tokens: 1 },
    },
  });
  // Claude Opus 5.5 always thinks; with display omitted the block streams no text, only a signature.
  sse(res, 'content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  sse(res, 'content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'bW9jaw==' } });
  sse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
  sse(res, 'content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
  for (let i = 0; i < json.length; i += 5) {
    if (res.destroyed) return;
    sse(res, 'content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: json.slice(i, i + 5) } });
    await wait(12);
  }
  sse(res, 'content_block_stop', { type: 'content_block_stop', index: 1 });
  sse(res, 'message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 64 } });
  sse(res, 'message_stop', { type: 'message_stop' });
  res.end();
}

function apiError(res, status, type, message) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ type: 'error', error: { type, message } }));
}

/** Start the mock on a free loopback port. Resolves to { url, key, requests, close() }. */
function startMockAnthropic() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (auth !== KEY) return apiError(res, 401, 'authentication_error', 'invalid x-api-key');
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname.startsWith('/v1/models/')) {
      const id = decodeURIComponent(url.pathname.slice('/v1/models/'.length));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ type: 'model', id, display_name: `${id}（模拟）`, created_at: '2026-01-01T00:00:00Z' }));
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/messages') return apiError(res, 404, 'not_found_error', 'not found');
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return apiError(res, 400, 'invalid_request_error', 'invalid JSON');
      }
      requests.push({ headers: req.headers, body });
      const problems = check(body);
      if (problems.length) return apiError(res, 400, 'invalid_request_error', problems.join('; '));
      streamReply(res, body).catch(() => res.destroy());
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        key: KEY,
        requests,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

module.exports = { startMockAnthropic, MOCK_KEY: KEY };

if (require.main === module) {
  startMockAnthropic().then((m) => console.log(`[mock-anthropic] ${m.url} (key: ${m.key})`));
}

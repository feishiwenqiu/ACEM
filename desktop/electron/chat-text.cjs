// Text plumbing for the chat pipeline: pull the reply out of a streamed JSON object, cut it into sentences for
// speech, and clean a sentence up for the voice. Pure functions, no Electron: unit-tested in test/chat-text.test.cjs.
'use strict';

const EMOTIONS = ['composed', 'pleased', 'concerned', 'surprised', 'cold', 'serious'];

/** Any emotion the voice module knows, else the calm default. */
function normEmotion(value) {
  return EMOTIONS.includes(value) ? value : 'composed';
}

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * Decodes `{"emotion": "...", "reply": "..."}` while it streams in, so the reply can be shown and spoken before the
 * object is complete. If the model answers in plain text instead (a gateway without structured outputs), the whole
 * text is the reply.
 */
class ReplyStream {
  constructor() {
    this.raw = '';
    this.reply = '';
    this.emotion = null;
    this.mode = 'unknown'; // 'json' | 'plain'
    this._pos = -1; // index in raw of the next undecoded reply character
    this._closed = false;
  }

  /** Feed a text delta; returns the reply text it added ('' if none yet). */
  push(delta) {
    this.raw += delta;
    if (this.mode === 'unknown') {
      let head = this.raw.trimStart();
      // A model told (not forced) to answer in JSON sometimes wraps it in a ```json fence: look past the fence line.
      if (head.startsWith('`')) {
        if (!/^`{3}[^\n]*\n/.test(head)) return head.length < 12 ? '' : this._plain();
        head = head.replace(/^`{3}[^\n]*\n/, '').trimStart();
      }
      const first = head[0];
      if (first === undefined) return '';
      if (first !== '{') return this._plain();
      this.mode = 'json';
    }
    if (this.mode === 'plain') return this._plain();
    if (this.emotion === null) {
      const m = /"emotion"\s*:\s*"([a-z]+)"/.exec(this.raw);
      if (m) this.emotion = normEmotion(m[1]);
    }
    if (this._pos < 0) {
      const m = /"reply"\s*:\s*"/.exec(this.raw);
      if (!m) return '';
      this._pos = m.index + m[0].length;
    }
    return this._decode();
  }

  _plain() {
    this.mode = 'plain';
    const before = this.reply.length;
    this.reply = this.raw.trimStart();
    return this.reply.slice(before);
  }

  _decode() {
    let out = '';
    const s = this.raw;
    let i = this._pos;
    while (i < s.length && !this._closed) {
      const c = s[i];
      if (c === '"') {
        this._closed = true;
        i++;
        break;
      }
      if (c !== '\\') {
        out += c;
        i++;
        continue;
      }
      if (i + 1 >= s.length) break; // escape split across deltas: wait for the rest
      const e = s[i + 1];
      if (e === 'u') {
        const hex = s.slice(i + 2, i + 6);
        if (hex.length < 4) break;
        out += /^[0-9a-fA-F]{4}$/.test(hex) ? String.fromCharCode(parseInt(hex, 16)) : '';
        i += 6;
      } else {
        out += ESCAPES[e] ?? e;
        i += 2;
      }
    }
    this._pos = i;
    this.reply += out;
    return out;
  }

  /** Final reply and emotion. A complete JSON object wins over the incremental decode. */
  finish() {
    if (this.mode === 'json') {
      try {
        const obj = JSON.parse(this.raw.trim().replace(/^`{3}[^\n]*\n/, '').replace(/`{3}\s*$/, ''));
        if (obj && typeof obj.reply === 'string') {
          return { reply: obj.reply.trim(), emotion: normEmotion(obj.emotion), complete: true };
        }
      } catch {
        /* truncated (max_tokens, cancelled): keep what was decoded */
      }
      return { reply: this.reply.trim(), emotion: normEmotion(this.emotion), complete: false };
    }
    return { reply: this.raw.trim(), emotion: 'composed', complete: this.mode === 'plain' };
  }
}

// Sentence ends, and what may trail them (closing quotes/brackets, more marks).
const TERMINATORS = new Set(['。', '！', '？', '!', '?', '；', ';', '…', '\n']);
const TRAILERS = new Set(['。', '！', '？', '!', '?', '…', '”', '’', '」', '』', '）', ')', '"', "'", '~', '～']);
const SOFT_BREAKS = ['，', ',', '、', '：', ':', ' '];
const READABLE = /[\p{L}\p{N}]/u;

function readableLength(s) {
  let n = 0;
  for (const ch of s) if (READABLE.test(ch)) n++;
  return n;
}

/**
 * Cuts streamed text into sentence-sized chunks for speech: emit at sentence ends, merge fragments too short to be
 * worth a synthesis call, and break run-on text near maxLen at a comma.
 */
class SentenceSplitter {
  constructor({ maxLen = 80, minLen = 4 } = {}) {
    this.maxLen = maxLen;
    this.minLen = minLen;
    this.buf = '';
  }

  push(text) {
    this.buf += text;
    const out = [];
    for (;;) {
      const cut = this._findCut();
      if (cut < 0) break;
      const piece = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (piece) out.push(piece);
    }
    return out;
  }

  flush() {
    const piece = this.buf.trim();
    this.buf = '';
    return readableLength(piece) ? [piece] : [];
  }

  _findCut() {
    const s = this.buf;
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      let end = -1;
      if (TERMINATORS.has(ch)) {
        end = i + 1;
      } else if (ch === '.' && i + 1 < s.length && /\s/.test(s[i + 1])) {
        end = i + 1; // English full stop (not a decimal point)
      }
      if (end > 0) {
        while (end < s.length && TRAILERS.has(s[end])) end++;
        // Trailing marks may still be arriving; only cut once something else follows (or the text grows long).
        if (end >= s.length && s.length < this.maxLen) return -1;
        if (readableLength(s.slice(0, end)) >= this.minLen) return end;
        i = end; // too short to say on its own ("嗯。"): keep it with the next sentence
        continue;
      }
      i++;
    }
    if (s.length > this.maxLen) {
      let best = -1;
      for (const b of SOFT_BREAKS) best = Math.max(best, s.lastIndexOf(b, this.maxLen - 1));
      return best > this.maxLen / 3 ? best + 1 : this.maxLen;
    }
    return -1;
  }
}

/** A sentence as the voice should get it: no markdown, code or links. '' when nothing is left worth saying. */
function toSpeakable(text) {
  let t = String(text);
  t = t.replace(/```[\s\S]*?(```|$)/g, ' '); // code blocks are shown, never read
  t = t.replace(/`([^`]*)`/g, '$1');
  t = t.replace(/https?:\/\/\S+/g, '链接');
  t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  t = t.replace(/(\*\*|__|~~)/g, '');
  t = t.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '');
  t = t.replace(/[*_#>|]/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return readableLength(t) ? t : '';
}

module.exports = { EMOTIONS, normEmotion, ReplyStream, SentenceSplitter, toSpeakable, readableLength };

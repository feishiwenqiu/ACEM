// Spawns and talks to the claude-lady desktop bridge (python -m claude_lady.bridge).
// The bridge binds 127.0.0.1 on a free port, prints one JSON "ready" line, and exits when our stdin closes.
'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');

const READY_TIMEOUT_MS = 30_000;
const SYNTH_TIMEOUT_MS = 15 * 60_000; // first call may wait for the model to load

/** The claude-lady venv interpreter for a given claude-lady folder. */
function ladyPythonPath(ladyRoot) {
  const venv = path.join(ladyRoot, '.venv');
  return process.platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python');
}

/** True if the folder is a claude-lady checkout whose venv has been set up. */
function isLadyRoot(dir) {
  return Boolean(dir) && fs.existsSync(ladyPythonPath(dir));
}

class Bridge extends EventEmitter {
  /** @param {{ ladyRoot: string, engine?: string }} opts */
  constructor(opts) {
    super();
    this.ladyRoot = opts.ladyRoot;
    this.engine = opts.engine || '';
    this.proc = null;
    this.port = 0;
    this.token = '';
    this.state = { phase: 'idle', message: '' };
    this.stderrTail = [];
  }

  _set(phase, message = '', extra = {}) {
    this.state = { phase, message, ...extra };
    this.emit('state', this.state);
  }

  pythonPath() {
    return ladyPythonPath(this.ladyRoot);
  }

  start() {
    if (this.proc) return;
    if (!this.ladyRoot) {
      this._set('error', '未找到 claude-lady 语音模块。右键托盘图标 →「选择语音模块目录…」指定它所在的文件夹。');
      return;
    }
    const py = this.pythonPath();
    if (!fs.existsSync(py)) {
      this._set('error', `未找到语音模块的 Python 环境：${py}。请先在 claude-lady 目录运行 scripts\\setup.ps1。`);
      return;
    }
    this.token = crypto.randomBytes(16).toString('hex');
    const env = { ...process.env, ACEM_BRIDGE_TOKEN: this.token, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' };
    if (this.engine) env.ACEM_TTS_ENGINE = this.engine;
    this._set('starting', '正在启动语音服务…');

    const proc = spawn(py, ['-m', 'claude_lady.bridge'], {
      cwd: this.ladyRoot,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = proc;

    const timer = setTimeout(() => {
      if (this.state.phase === 'starting') {
        this._set('error', `语音服务 ${READY_TIMEOUT_MS / 1000}s 内未就绪：${this.stderrTail.slice(-3).join(' | ')}`);
        this.stop();
      }
    }, READY_TIMEOUT_MS);

    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return; // not ours
      }
      if (msg.event === 'ready') {
        clearTimeout(timer);
        this.port = msg.port;
        this._set('ready', msg.engine === 'fake' ? '语音服务就绪（假引擎：只有提示音）' : '语音服务就绪', {
          engine: msg.engine,
          version: msg.version,
        });
      } else if (msg.event === 'error') {
        this._set('error', msg.message || '语音服务启动失败');
      }
    });

    readline.createInterface({ input: proc.stderr }).on('line', (line) => {
      this.stderrTail.push(line);
      if (this.stderrTail.length > 50) this.stderrTail.shift();
      console.log('[bridge]', line);
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      this._set('error', `无法启动语音服务：${err.message}`);
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      this.proc = null;
      this.port = 0;
      if (this.state.phase !== 'error') {
        this._set(code === 0 ? 'stopped' : 'error', code === 0 ? '语音服务已停止' : `语音服务退出（code ${code}）`);
      }
    });
  }

  /** Stop (if running) and start again once the old process has exited. */
  restart() {
    const proc = this.proc;
    if (!proc) return this.start();
    proc.once('exit', () => setImmediate(() => this.start()));
    this.stop();
  }

  stop() {
    const proc = this.proc;
    if (!proc) return;
    try {
      proc.stdin.end(); // bridge exits when stdin closes
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill();
    }, 3000).unref();
  }

  async _request(method, pathname, body, { raw = false, timeoutMs = 10_000 } = {}) {
    if (this.state.phase !== 'ready' || !this.port) {
      return { status: 'error', code: 'BRIDGE_NOT_READY', message: this.state.message || '语音服务未就绪' };
    }
    const res = await fetch(`http://127.0.0.1:${this.port}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-ACEM-Token': this.token },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (raw) {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    }
    return res.json();
  }

  health() {
    return this._request('GET', '/health');
  }

  /** The persona (claude-lady/persona), whose prompt_markdown is the chat system prompt. */
  persona() {
    return this._request('GET', '/persona');
  }

  /** Synthesize and return the result plus the WAV bytes (renderer plays them for lip sync). */
  async synthesize(text, emotion) {
    const r = await this._request('POST', '/synthesize', { text, emotion }, { timeoutMs: SYNTH_TIMEOUT_MS });
    if (r.status !== 'generated') return r;
    const audio = await this._request('GET', r.audio_url, undefined, { raw: true, timeoutMs: 30_000 });
    return {
      status: 'generated',
      message: r.message,
      text: r.text,
      emotion: r.emotion,
      duration_s: r.duration_s,
      temporary_voice: r.temporary_voice,
      audio,
    };
  }
}

module.exports = { Bridge, isLadyRoot, ladyPythonPath };

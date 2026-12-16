"""Local HTTP bridge for the ACEM desktop app (Electron).

The desktop app spawns this as a child process:

    .venv\\Scripts\\python.exe -m claude_lady.bridge

with ACEM_BRIDGE_TOKEN set. The bridge binds 127.0.0.1 on a free port, prints ONE JSON line to stdout
({"event": "ready", "port": N, ...}) and then serves token-protected JSON. It exits when stdin closes, so it
never outlives the app.

It reuses LadyService for synthesis (same persona, same worker, same text checks) and returns WAV files to the app,
which plays them itself (needed for Live2D lip sync). It never exposes QQ sending: send_enabled is forced off.

Endpoints (header X-ACEM-Token required on all of them):
  GET  /health                  -> {status, version, tts}           cheap, no device or QQ probing
  GET  /status                  -> LadyService.get_status()
  GET  /persona                 -> LadyService.get_persona()
  POST /synthesize {text, emotion}  -> generate_voice result + audio_url
  GET  /audio/<audio_id>.wav    -> the WAV bytes (only files this service produced, by id)
  POST /shutdown

Env: ACEM_BRIDGE_TOKEN (required), ACEM_BRIDGE_PORT (default 0 = any free port),
     ACEM_TTS_ENGINE (override tts.engine, e.g. "fake" for UI work without the model).
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable

from . import __version__, errors
from .config import load_config
from .service import LadyService

log = logging.getLogger("claude_lady.bridge")

AUDIO_ID = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{6}$")
MAX_BODY = 64 * 1024
TOKEN_HEADER = "X-ACEM-Token"


def make_server(svc: LadyService, token: str, host: str = "127.0.0.1", port: int = 0) -> ThreadingHTTPServer:
    if not token:
        raise ValueError("bridge token must not be empty")
    expected = token.encode("utf-8")
    outputs = svc.cfg.outputs_dir.resolve()

    class Handler(BaseHTTPRequestHandler):
        server_version = "acem-bridge"

        def log_message(self, fmt, *args):
            log.debug("http " + fmt, *args)

        # ------------------------------------------------------------ helpers
        def _send_json(self, obj: dict, code: int = 200) -> None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self) -> bool:
            got = (self.headers.get(TOKEN_HEADER) or "").encode("utf-8")
            if hmac.compare_digest(got, expected):
                return True
            self._send_json(errors.fail("FORBIDDEN", "forbidden"), 403)
            return False

        def _run(self, fn: Callable[[], dict]) -> None:
            try:
                self._send_json(fn())
            except errors.LadyError as e:
                self._send_json(e.to_result())
            except Exception as e:  # noqa: BLE001
                log.exception("bridge handler failed")
                self._send_json(errors.fail("INTERNAL_ERROR", str(e)), 500)

        def _body(self) -> dict | None:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_BODY:
                self._send_json(errors.fail(errors.INVALID_INPUT, "请求体过大"), 413)
                return None
            try:
                data = json.loads(self.rfile.read(n) or b"{}")
            except (json.JSONDecodeError, UnicodeDecodeError):
                self._send_json(errors.fail(errors.INVALID_INPUT, "请求体不是合法 JSON"), 400)
                return None
            if not isinstance(data, dict):
                self._send_json(errors.fail(errors.INVALID_INPUT, "请求体必须是 JSON 对象"), 400)
                return None
            return data

        # ------------------------------------------------------------ routes
        def do_GET(self):  # noqa: N802
            if not self._authorized():
                return
            if self.path == "/health":
                self._run(lambda: errors.ok("bridge ready", version=__version__, tts=svc.engine.status(),
                                            busy=svc.serial.current))
            elif self.path == "/status":
                self._run(svc.get_status)
            elif self.path == "/persona":
                self._run(svc.get_persona)
            elif self.path.startswith("/audio/") and self.path.endswith(".wav"):
                self._serve_audio(self.path[len("/audio/"):-len(".wav")])
            else:
                self._send_json(errors.fail("NOT_FOUND", "not found"), 404)

        def do_POST(self):  # noqa: N802
            if not self._authorized():
                return
            body = self._body()
            if body is None:
                return
            if self.path == "/synthesize":
                text, emotion = body.get("text", ""), body.get("emotion", "composed")
                if not isinstance(text, str) or not isinstance(emotion, str):
                    return self._send_json(errors.fail(errors.INVALID_INPUT, "text 和 emotion 必须是字符串"), 400)

                def synth() -> dict:
                    res = svc.generate_voice(text, emotion)
                    res["audio_url"] = f"/audio/{res['audio_id']}.wav"
                    return res

                self._run(synth)
            elif self.path == "/shutdown":
                self._send_json(errors.ok("bye"))
                threading.Thread(target=self.server.shutdown, daemon=True).start()
            else:
                self._send_json(errors.fail("NOT_FOUND", "not found"), 404)

        def _serve_audio(self, audio_id: str) -> None:
            if not AUDIO_ID.match(audio_id):
                return self._send_json(errors.fail(errors.INVALID_INPUT, "audio_id 无效"), 400)
            path = (outputs / f"{audio_id}.wav").resolve()
            if path.parent != outputs or not path.is_file():
                return self._send_json(errors.fail(errors.JOB_NOT_FOUND, "音频不存在或已清理"), 404)
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

    return ThreadingHTTPServer((host, port), Handler)


def build_service() -> LadyService:
    cfg = load_config()
    engine = os.environ.get("ACEM_TTS_ENGINE")
    if engine:
        cfg.tts.engine = engine
    # The desktop app never sends QQ messages through the bridge; keep the switch off whatever config says.
    cfg.qq.send_enabled = False
    cfg.qq.adapter = "disabled"
    return LadyService(cfg)


def _exit_when_stdin_closes(srv: ThreadingHTTPServer) -> None:
    try:
        while sys.stdin.buffer.read(1024):
            pass
    except (OSError, ValueError):
        pass
    log.info("stdin closed (parent gone); shutting down")
    srv.shutdown()


def _housekeeping(svc: LadyService, stop: threading.Event) -> None:
    while not stop.wait(60):
        try:
            svc.housekeeping()
        except Exception:  # noqa: BLE001
            log.exception("housekeeping failed")


def main() -> None:
    token = os.environ.get("ACEM_BRIDGE_TOKEN", "")
    if not token:
        print(json.dumps({"event": "error", "message": "ACEM_BRIDGE_TOKEN is required"}), flush=True)
        sys.exit(2)
    svc = build_service()
    handlers = [logging.StreamHandler(sys.stderr),
                logging.FileHandler(svc.cfg.logs_dir / "bridge.log", encoding="utf-8")]
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s",
                        handlers=handlers)
    srv = make_server(svc, token, port=int(os.environ.get("ACEM_BRIDGE_PORT", "0")))
    port = srv.server_address[1]
    log.info("ACEM bridge %s on 127.0.0.1:%s (engine=%s, root=%s)", __version__, port, svc.cfg.tts.engine,
             svc.cfg.root)

    stop = threading.Event()
    threading.Thread(target=_housekeeping, args=(svc, stop), daemon=True, name="housekeeping").start()
    threading.Thread(target=_exit_when_stdin_closes, args=(srv,), daemon=True, name="stdin-watch").start()
    if svc.cfg.tts.preload and hasattr(svc.engine, "warmup"):
        threading.Thread(target=svc.engine.warmup, daemon=True, name="tts-warmup").start()

    print(json.dumps({"event": "ready", "port": port, "version": __version__, "engine": svc.cfg.tts.engine}),
          flush=True)
    t0 = time.monotonic()
    try:
        srv.serve_forever(poll_interval=0.5)
    finally:
        stop.set()
        srv.server_close()
        getattr(svc.engine, "kill", svc.engine.unload)()
        log.info("bridge stopped after %.0fs", time.monotonic() - t0)


if __name__ == "__main__":
    main()

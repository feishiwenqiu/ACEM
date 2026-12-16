"""Loopback-only control endpoint inside the MCP server process, for the local console window.
Shares the same LadyService (same worker, same jobs) as the MCP tools. Token is written to data/control.json.
It exposes only status / devices / test-speak / stop / speaker selection — never QQ sending."""

from __future__ import annotations

import json
import logging
import re
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import errors

log = logging.getLogger(__name__)


def persist_device(cfg, output: str, name: str) -> bool:
    """Write [audio] speakers/virtual_cable into config/config.toml (if it exists). Returns True if written."""
    path = cfg.root / "config" / "config.toml"
    if not path.exists():
        return False
    key = "speakers" if output == "speakers" else "virtual_cable"
    text = path.read_text(encoding="utf-8")
    pat = re.compile(rf'^({key}\s*=\s*)"[^"\n]*"', re.M)
    if not pat.search(text):
        return False
    path.write_text(pat.sub(lambda m: f'{m.group(1)}{json.dumps(name, ensure_ascii=False)}', text, count=1),
                    encoding="utf-8")
    return True


def start_control_server(get_svc, cfg, port: int = 50732) -> ThreadingHTTPServer | None:
    token = secrets.token_hex(16)

    class H(BaseHTTPRequestHandler):
        def log_message(self, fmt, *a):
            log.debug("control " + fmt, *a)

        def _send(self, obj, code=200):
            b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def _guard(self):
            if self.headers.get("X-Lady-Token") != token:
                self._send({"status": "error", "message": "forbidden"}, 403)
                return False
            return True

        def _run(self, fn, *a):
            try:
                self._send(fn(*a))
            except errors.LadyError as e:
                self._send(e.to_result())
            except Exception as e:  # noqa: BLE001
                log.exception("control error")
                self._send(errors.fail("INTERNAL_ERROR", str(e)))

        def do_GET(self):
            if not self._guard():
                return
            svc = get_svc()
            if self.path == "/status":
                self._run(svc.get_status)
            elif self.path == "/devices":
                self._run(svc.list_audio_devices)
            else:
                self._send({"status": "error", "message": "not found"}, 404)

        def do_POST(self):
            if not self._guard():
                return
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            svc = get_svc()
            if self.path == "/speak":
                self._run(svc.speak, body.get("text", ""), body.get("emotion", "composed"), "speakers")
            elif self.path == "/stop":
                self._run(svc.stop_audio)
            elif self.path == "/device":
                out, name = body.get("output"), str(body.get("name", ""))
                if out not in ("speakers", "virtual_cable"):
                    return self._send(errors.fail(errors.INVALID_INPUT, "output 无效"))
                if out == "speakers":
                    svc.cfg.audio.speakers = name
                else:
                    svc.cfg.audio.virtual_cable = name
                saved = persist_device(svc.cfg, out, name)
                self._send(errors.ok(f"{out} = {name or '(系统默认)'}", saved_to_config=saved))
            else:
                self._send({"status": "error", "message": "not found"}, 404)

    try:
        srv = ThreadingHTTPServer(("127.0.0.1", port), H)
    except OSError as e:
        log.warning("control endpoint not started (port %d busy?): %s", port, e)
        return None
    port = srv.server_address[1]
    cfg.data_dir.mkdir(parents=True, exist_ok=True)
    (cfg.data_dir / "control.json").write_text(json.dumps({"port": port, "token": token}), encoding="utf-8")
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log.info("control endpoint on 127.0.0.1:%d", port)
    return srv

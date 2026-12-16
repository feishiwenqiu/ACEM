"""Client for the local CosyVoice worker (separate venv, 127.0.0.1 only, token-protected)."""

from __future__ import annotations

import json
import logging
import os
import secrets
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from .. import errors
from .base import SynthResult, TTSEngine

log = logging.getLogger(__name__)


class CosyVoiceEngine(TTSEngine):
    name = "cosyvoice"

    def __init__(self, cfg):
        self.cfg = cfg
        self.t = cfg.tts
        self._proc: subprocess.Popen | None = None
        self._token = secrets.token_hex(16)
        self._lock = threading.RLock()
        self._last_used = 0.0
        self._last_error: str | None = None
        self._log_fh = None
        self._port = self.t.port

    # -- worker lifecycle ---------------------------------------------------
    @property
    def base_url(self) -> str:
        return f"http://{self.t.host}:{self._port}"

    def _pick_port(self) -> int:
        """Use the configured port if free, otherwise an ephemeral one — so a second MCP server instance
        (or a stale process) never makes every call fail with a bind error."""
        import socket

        for port in ([self.t.port] if self.t.port else []) + [0]:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                try:
                    s.bind((self.t.host, port))
                    return s.getsockname()[1]
                except OSError:
                    continue
        raise errors.LadyError(errors.MODEL_UNAVAILABLE, "没有可用的本地端口启动 TTS worker")

    def _request(self, method: str, path: str, body: dict | None = None, timeout: float = 5.0) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            self.base_url + path, data=data, method=method,
            headers={"Content-Type": "application/json", "X-Lady-Token": self._token},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _check_prereqs(self) -> None:
        py = self.cfg.path(self.t.worker_python)
        model = self.cfg.path(self.t.model_dir)
        wav = self.cfg.path(self.cfg.voice.prompt_wav)
        missing = [str(p) for p in (py, model, wav) if not p.exists()]
        if missing:
            raise errors.LadyError(errors.MODEL_UNAVAILABLE, "语音模型或 worker 环境未就绪，缺少：" + "; ".join(missing))

    def _start(self) -> None:
        self._check_prereqs()
        self._port = self._pick_port()
        env = dict(os.environ)
        env.update({
            "LADY_WORKER_TOKEN": self._token,
            "LADY_HOST": self.t.host,
            "LADY_PORT": str(self._port),
            "LADY_MODEL_DIR": str(self.cfg.path(self.t.model_dir)),
            "LADY_DEVICE": self.t.device,
            "LADY_PARENT_PID": str(os.getpid()),
            "LADY_OUTPUT_DIR": str(self.cfg.outputs_dir),
            "PYTHONIOENCODING": "utf-8",
            "MODELSCOPE_CACHE": str(self.cfg.data_dir / "cache" / "modelscope"),
            "HF_HOME": str(self.cfg.data_dir / "cache" / "hf"),
        })
        # Logs go to a file: MCP stdout is reserved for JSON-RPC.
        self._log_fh = open(self.cfg.logs_dir / "worker.log", "a", encoding="utf-8")
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        self._proc = subprocess.Popen(
            [str(self.cfg.path(self.t.worker_python)), "-u", str(self.cfg.path(self.t.worker_script))],
            cwd=str(self.cfg.root / "worker"), env=env, stdin=subprocess.DEVNULL,
            stdout=self._log_fh, stderr=subprocess.STDOUT, creationflags=flags,
        )
        deadline = time.monotonic() + self.t.startup_timeout_s
        while time.monotonic() < deadline:
            if not self._alive():
                raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"TTS worker 启动后退出（code {self._proc.returncode}），详见 data/logs/worker.log")
            try:
                h = self._request("GET", "/health")
                if h.get("state") == "ready":
                    return
                if h.get("state") == "error":
                    self._last_error = h.get("error")
                    self.unload()
                    raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"模型加载失败：{h.get('error')}")
            except (urllib.error.URLError, ConnectionError, TimeoutError, json.JSONDecodeError):
                pass
            time.sleep(1.0)
        self.unload()
        raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"TTS worker 在 {self.t.startup_timeout_s}s 内未就绪")

    def ensure_ready(self) -> None:
        with self._lock:
            if not self._alive():
                self._start()

    def kill(self) -> None:
        """Shutdown path: terminate the worker without waiting for the engine lock (a warm-up may hold it)."""
        p = self._proc
        if p is not None and p.poll() is None:
            p.kill()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass

    def unload(self) -> None:
        with self._lock:
            if self._proc is not None:
                try:
                    self._request("POST", "/shutdown", {}, timeout=3)
                except Exception:
                    pass
                try:
                    self._proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    self._proc.kill()
                    self._proc.wait(timeout=5)
            self._proc = None
            if self._log_fh:
                self._log_fh.close()
                self._log_fh = None

    def maybe_unload_idle(self) -> bool:
        if self.t.idle_unload_s and self._alive() and time.monotonic() - self._last_used > self.t.idle_unload_s:
            log.info("unloading idle TTS worker")
            self.unload()
            return True
        return False

    def warmup(self) -> None:
        """Start the worker and run one short synthesis so GPU kernels are compiled before the first real call."""
        out = self.cfg.outputs_dir / "_warmup.wav"
        try:
            self.synthesize("各位好。", "", out)
            log.info("TTS warm-up done")
        except Exception as e:  # noqa: BLE001
            self._last_error = str(e)
            log.warning("TTS warm-up failed: %s", e)
        finally:
            out.unlink(missing_ok=True)

    # -- API ----------------------------------------------------------------
    def status(self) -> dict:
        st = {
            "engine": self.name,
            "model_dir": self.t.model_dir,
            "model_present": self.cfg.path(self.t.model_dir).exists(),
            "worker_env_present": self.cfg.path(self.t.worker_python).exists(),
            "voice_version": self.cfg.voice.version,
            "temporary_voice": self.cfg.voice.temporary,
            "state": "stopped",
            "last_error": self._last_error,
        }
        if self._alive():
            try:
                st.update(self._request("GET", "/health"))
            except Exception as e:  # noqa: BLE001
                st["state"] = f"unreachable: {e}"
        return st

    def synthesize(self, text: str, instruct: str, out_path: Path) -> SynthResult:
        with self._lock:
            self.ensure_ready()
            self._last_used = time.monotonic()
            body = {
                "text": text,
                "instruct": instruct,
                "prompt_wav": str(self.cfg.path(self.cfg.voice.prompt_wav)),
                "prompt_text": self.cfg.voice.prompt_text,
                "speed": self.t.speed,
                "out_path": str(out_path),
                "mode": self.t.mode,
            }
            try:
                r = self._request("POST", "/synthesize", body, timeout=self.t.request_timeout_s)
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")
                raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"合成失败：{detail}") from e
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                self.unload()
                raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"TTS worker 无响应：{e}") from e
            finally:
                self._last_used = time.monotonic()
            if r.get("status") != "ok":
                raise errors.LadyError(errors.MODEL_UNAVAILABLE, f"合成失败：{r.get('error')}")
            return SynthResult(
                path=Path(r["out_path"]),
                duration_s=r["duration_s"],
                sample_rate=r["sample_rate"],
                engine=f"{self.name}:{r.get('model', '')}@{r.get('device', '')}",
                voice_version=self.cfg.voice.version,
                temporary_voice=self.cfg.voice.temporary,
                elapsed_s=r["elapsed_s"],
                rtf=r["elapsed_s"] / max(r["duration_s"], 1e-6),
                peak=r.get("peak"),
                clamped_samples=r.get("clamped_samples"),
            )

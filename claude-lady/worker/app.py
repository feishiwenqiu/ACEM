"""Claude Lady TTS worker — runs in its own venv with CosyVoice; HTTP on 127.0.0.1 only, token-protected.

Endpoints (JSON):
  GET  /health      -> {state: loading|ready|error, model, device, sample_rate, load_s, error}
  POST /synthesize  -> {text, instruct, prompt_wav, prompt_text, speed, out_path, mode?}
  POST /shutdown
Run standalone for a smoke test:  worker\\.venv\\Scripts\\python.exe worker\\app.py --selftest out.wav
"""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENDOR = HERE / "vendor" / "CosyVoice"

DEVICE = os.environ.get("LADY_DEVICE", "auto")
if DEVICE == "cpu":  # hide GPUs before torch is imported (works for CUDA and ROCm builds)
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    os.environ["HIP_VISIBLE_DEVICES"] = ""

sys.path.insert(0, str(VENDOR))
sys.path.insert(0, str(VENDOR / "third_party" / "Matcha-TTS"))

logging.basicConfig(level=logging.INFO, format="%(asctime)s worker %(levelname)s %(message)s", stream=sys.stdout)
log = logging.getLogger("worker")

TOKEN = os.environ.get("LADY_WORKER_TOKEN", "")
OUTPUT_DIR = Path(os.environ.get("LADY_OUTPUT_DIR", HERE.parent / "data" / "outputs")).resolve()
MODEL_DIR = os.environ.get("LADY_MODEL_DIR", str(HERE.parent / "data" / "models" / "Fun-CosyVoice3-0.5B"))
SYS_PREFIX = "You are a helpful assistant."
END = "<|endofprompt|>"


class State:
    model = None
    state = "loading"
    error: str | None = None
    device = "?"
    load_s = 0.0
    lock = threading.Lock()
    server: ThreadingHTTPServer | None = None


def _patch_torchaudio_load() -> None:
    """torchaudio>=2.9 routes load() through torchcodec (needs shared FFmpeg DLLs on Windows).
    CosyVoice only loads the prompt WAV, so read it with soundfile instead."""
    import soundfile as sf
    import torch
    import torchaudio

    def load(path, *args, **kwargs):
        data, sr = sf.read(path, dtype="float32", always_2d=True)  # (frames, channels)
        return torch.from_numpy(data.T.copy()), sr

    torchaudio.load = load


def _patch_missing_distributed() -> None:
    """AMD's ROCm-on-Windows torch is built without torch.distributed (no _distributed_c10d). transformers 4.51.3
    (the version CosyVoice3 needs — newer ones produce gibberish) does a bare `import torch.distributed.tensor` for
    type hints; all real uses are guarded by torch.distributed.is_available(). Register an inert stub so the import
    succeeds. No-op on builds that have distributed support."""
    import types

    import torch
    import torch.distributed as dist

    if dist.is_available() or "torch.distributed.tensor" in sys.modules:
        return
    stub = types.ModuleType("torch.distributed.tensor")

    class DTensor:  # never instantiated; makes isinstance(x, DTensor) simply False
        pass

    stub.DTensor = DTensor
    sys.modules["torch.distributed.tensor"] = stub
    dist.tensor = stub
    log.info("torch.distributed unavailable (%s): installed torch.distributed.tensor stub", torch.__version__)


WETEXT_DIR = Path(os.environ.get("LADY_WETEXT_DIR", HERE.parent / "data" / "models" / "wetext"))
FRONTEND = {"text_frontend": "?"}


def _patch_wetext_offline() -> None:
    """wetext calls modelscope.snapshot_download on every start (network!). Serve the pre-downloaded zh/en
    resources from data/models/wetext instead; if they are missing, fail fast so CosyVoice falls back to its
    built-in handling (Fun-CosyVoice3 normalizes text itself) — never silently hit the network."""
    try:
        import wetext.wetext as ww
    except ImportError:
        return
    required = [WETEXT_DIR / "zh" / "tn" / "tagger.fst", WETEXT_DIR / "en" / "tn" / "tagger.fst"]

    def local_snapshot(*_a, **_k):
        if all(p.exists() for p in required):
            return str(WETEXT_DIR)
        raise FileNotFoundError(f"wetext resources not found in {WETEXT_DIR}")

    ww.snapshot_download = local_snapshot


def _cache_prompt_features(frontend) -> None:
    """The prompt WAV is the same for every request; cache its speech feat / speech tokens / speaker embedding
    (ONNX + fbank work) per (path, mtime). Works for both zero_shot and instruct2 (unlike upstream spk2info,
    which would replace the instruct text)."""
    cache: dict = {}

    def wrap(name):
        orig = getattr(frontend, name)

        def cached(prompt_wav, *a, **k):
            if not isinstance(prompt_wav, str):
                return orig(prompt_wav, *a, **k)
            key = (name, prompt_wav, os.path.getmtime(prompt_wav))
            if key not in cache:
                cache[key] = orig(prompt_wav, *a, **k)
            return tuple(x.clone() for x in cache[key]) if isinstance(cache[key], tuple) else cache[key].clone()

        setattr(frontend, name, cached)

    for n in ("_extract_speech_feat", "_extract_speech_token", "_extract_spk_embedding"):
        wrap(n)


FP16 = os.environ.get("LADY_FP16", "0") == "1"


def load_model() -> None:
    t0 = time.perf_counter()
    try:
        import torch

        _patch_missing_distributed()
        _patch_torchaudio_load()
        _patch_wetext_offline()
        from cosyvoice.cli.cosyvoice import AutoModel

        if getattr(torch.version, "hip", None) and os.environ.get("LADY_MIOPEN", "0") != "1":
            # Measured on RX 7900 XTX / ROCm 7.2.1 Windows: MIOpen's 1-D convs made the HiFT vocoder ~30x slower
            # (3.4s vs 0.1s per 10s of audio). Native kernels are much faster here. LADY_MIOPEN=1 re-enables.
            torch.backends.cudnn.enabled = False
            log.info("ROCm build: MIOpen disabled for conv layers (set LADY_MIOPEN=1 to re-enable)")
        State.model = AutoModel(model_dir=MODEL_DIR, fp16=FP16 and torch.cuda.is_available())
        _cache_prompt_features(State.model.frontend)
        FRONTEND["text_frontend"] = getattr(State.model.frontend, "text_frontend", "?") or "none"
        log.info("text frontend: %s", FRONTEND["text_frontend"])
        State.device = str(getattr(State.model.model, "device", "cuda" if torch.cuda.is_available() else "cpu"))
        if State.device.startswith("cuda"):
            State.device += f" ({torch.cuda.get_device_name(0)})"
        State.load_s = round(time.perf_counter() - t0, 2)
        State.state = "ready"
        log.info("model loaded from %s on %s in %.1fs", MODEL_DIR, State.device, State.load_s)
    except Exception as e:  # noqa: BLE001
        log.exception("model load failed")
        State.state, State.error = "error", f"{type(e).__name__}: {e}"


def synthesize(text: str, instruct: str, prompt_wav: str, prompt_text: str, speed: float, out_path: str,
               mode: str = "instruct") -> dict:
    import numpy as np
    import soundfile as sf
    import torch

    out = Path(out_path).resolve()
    if not out.is_relative_to(OUTPUT_DIR):
        raise ValueError("out_path must be inside the output dir")
    if not Path(prompt_wav).exists():
        raise FileNotFoundError(prompt_wav)
    m = State.model
    t0 = time.perf_counter()
    if mode == "instruct" and instruct:
        gen = m.inference_instruct2(text, f"{SYS_PREFIX} {instruct}{END}", prompt_wav, stream=False, speed=speed)
    else:
        gen = m.inference_zero_shot(text, f"{SYS_PREFIX}{END}{prompt_text}", prompt_wav, stream=False, speed=speed)
    pieces = [j["tts_speech"].detach().to("cpu", torch.float32).numpy().reshape(-1) for j in gen]
    if not pieces:
        raise RuntimeError("model produced no audio")
    audio = np.concatenate(pieces)
    elapsed = time.perf_counter() - t0
    sr = int(m.sample_rate)
    out.parent.mkdir(parents=True, exist_ok=True)
    peak = float(np.max(np.abs(audio)))
    # HiFT clamps its output to ±0.99: samples at that ceiling were clipped inside the vocoder (flat tops),
    # which our later scaling cannot undo. Count them so clipping is measured, not assumed away.
    clamped = int(np.count_nonzero(np.abs(audio) >= 0.9899))
    if peak > 0.89:  # scale-only peak limit (~-1 dBFS) so the stored PCM never clips; no other processing
        audio = audio * (0.89 / peak)
    sf.write(str(out), audio, sr, subtype="PCM_16")  # raw PCM WAV (trim/resample happen at playback)
    dur = len(audio) / sr
    log.info("synth %d chars -> %.2fs audio in %.2fs (rtf %.2f, peak %.3f, mode %s)", len(text), dur, elapsed,
             elapsed / max(dur, 1e-6), peak, mode)
    return {"status": "ok", "out_path": str(out), "duration_s": round(dur, 3), "sample_rate": sr,
            "elapsed_s": round(elapsed, 3), "peak": round(peak, 4), "clamped_samples": clamped, "mode": mode,
            "model": Path(MODEL_DIR).name, "device": State.device}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # route to our logger (stdout -> worker.log)
        log.info("http " + fmt, *args)

    def _send(self, code: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        if TOKEN and self.headers.get("X-Lady-Token") != TOKEN:
            self._send(403, {"status": "error", "error": "forbidden"})
            return False
        return True

    def do_GET(self):
        if not self._authorized():
            return
        if self.path == "/health":
            vram = {}
            try:
                import torch

                if torch.cuda.is_available():
                    vram = {"vram_allocated_mb": round(torch.cuda.memory_allocated() / 2**20),
                            "vram_reserved_mb": round(torch.cuda.memory_reserved() / 2**20),
                            "vram_peak_mb": round(torch.cuda.max_memory_allocated() / 2**20)}
            except Exception:  # noqa: BLE001
                pass
            self._send(200, {**vram,"state": State.state, "error": State.error, "device": State.device,
                             "model": Path(MODEL_DIR).name, "load_s": State.load_s,
                             "text_frontend": FRONTEND["text_frontend"],
                             "sample_rate": getattr(State.model, "sample_rate", None),
                             "busy": State.lock.locked()})
        else:
            self._send(404, {"status": "error", "error": "not found"})

    def do_POST(self):
        if not self._authorized():
            return
        n = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
        except json.JSONDecodeError:
            return self._send(400, {"status": "error", "error": "bad json"})
        if self.path == "/shutdown":
            self._send(200, {"status": "ok"})
            threading.Thread(target=State.server.shutdown, daemon=True).start()
            return
        if self.path != "/synthesize":
            return self._send(404, {"status": "error", "error": "not found"})
        if State.state != "ready":
            return self._send(503, {"status": "error", "error": f"model {State.state}: {State.error}"})
        if not State.lock.acquire(timeout=1):
            return self._send(409, {"status": "error", "error": "busy"})
        try:
            r = synthesize(body["text"], body.get("instruct", ""), body["prompt_wav"], body.get("prompt_text", ""),
                           float(body.get("speed", 1.0)), body["out_path"], body.get("mode", "instruct"))
            self._send(200, r)
        except Exception as e:  # noqa: BLE001
            log.exception("synthesis failed")
            self._send(500, {"status": "error", "error": f"{type(e).__name__}: {e}"})
        finally:
            State.lock.release()


def _exit_with_parent() -> None:
    """If the MCP server dies without shutting us down (e.g. host killed it), exit too: never leave an
    orphan worker holding VRAM and the port."""
    ppid = int(os.environ.get("LADY_PARENT_PID", "0") or 0)
    if not ppid or sys.platform != "win32":
        return
    import ctypes

    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x00100000, False, ppid)  # SYNCHRONIZE
    if not h:
        log.warning("parent %d not found; exiting", ppid)
        os._exit(0)

    def wait():
        k32.WaitForSingleObject(h, 0xFFFFFFFF)
        log.info("parent process %d exited; worker exiting", ppid)
        os._exit(0)

    threading.Thread(target=wait, daemon=True).start()


def main() -> None:
    if len(sys.argv) >= 3 and sys.argv[1] == "--selftest":
        # Direct smoke test without HTTP: python app.py --selftest <out.wav> [text] [mode]
        global OUTPUT_DIR
        out = Path(sys.argv[2]).resolve()
        OUTPUT_DIR = out.parent
        load_model()
        if State.state != "ready":
            sys.exit(f"load failed: {State.error}")
        text = sys.argv[3] if len(sys.argv) > 3 else "各位贵安。我是 Claude，一名协助主人进行游戏开发的人工智能助手。"
        mode = sys.argv[4] if len(sys.argv) > 4 else "zero_shot"
        r = synthesize(text, "请用端庄、优雅、沉着的语气，吐字清晰，语速略缓地说。", str(VENDOR / "asset" / "zero_shot_prompt.wav"),
                       "希望你以后能够做的比我还好呦。", 0.95, str(out), mode)
        print(json.dumps({**r, "load_s": State.load_s}, ensure_ascii=False))
        return
    host = os.environ.get("LADY_HOST", "127.0.0.1")
    if host not in ("127.0.0.1", "localhost", "::1"):
        sys.exit("worker must bind to loopback only")
    port = int(os.environ.get("LADY_PORT", "50731"))
    _exit_with_parent()
    State.server = ThreadingHTTPServer((host, port), Handler)
    threading.Thread(target=load_model, daemon=True).start()
    log.info("listening on %s:%d (model %s, device pref %s)", host, port, MODEL_DIR, DEVICE)
    State.server.serve_forever()
    log.info("worker exiting")


if __name__ == "__main__":
    main()

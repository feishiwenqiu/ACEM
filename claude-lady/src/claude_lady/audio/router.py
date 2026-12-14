"""Audio routing: device listing (by name, re-queried each time), conditioning, playback with real end detection."""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from .. import errors

log = logging.getLogger(__name__)

PEAK_LIMIT = 0.89  # ~ -1 dBFS
MAX_EDGE_SILENCE_S = 0.25


def _sd():
    import sounddevice as sd  # imported lazily so tests can run without PortAudio devices

    return sd


# Prefer host APIs that let Windows resample/mix (shared mode) for robustness.
_HOSTAPI_PREF = ["Windows WASAPI", "Windows DirectSound", "MME", "Windows WDM-KS"]


def list_devices() -> list[dict]:
    sd = _sd()
    apis = sd.query_hostapis()
    out = []
    for i, d in enumerate(sd.query_devices()):
        if d["max_output_channels"] <= 0:
            continue
        out.append({
            "id": i,
            "name": d["name"],
            "host_api": apis[d["hostapi"]]["name"],
            "channels": d["max_output_channels"],
            "default_samplerate": d["default_samplerate"],
            "is_default": i == sd.default.device[1],
        })
    return out


def resolve_device(name: str) -> dict:
    """Find an output device by case-insensitive substring. '' means system default output."""
    devs = list_devices()
    if not name:
        defaults = [d for d in devs if d["is_default"]]
        if defaults:
            return defaults[0]
        raise errors.LadyError(errors.DEVICE_NOT_FOUND, "没有找到系统默认输出设备")
    matches = [d for d in devs if name.lower() in d["name"].lower()]
    if not matches:
        raise errors.LadyError(
            errors.DEVICE_NOT_FOUND,
            f"找不到输出设备 '{name}'。可用：{sorted({d['name'] for d in devs})}",
        )
    matches.sort(key=lambda d: _HOSTAPI_PREF.index(d["host_api"]) if d["host_api"] in _HOSTAPI_PREF else 99)
    return matches[0]


def condition(audio: np.ndarray, sr: int) -> np.ndarray:
    """Mono float32, trim long edge silence, limit peak to avoid clipping."""
    a = np.asarray(audio, dtype=np.float32)
    if a.ndim > 1:
        a = a.mean(axis=1)
    if a.size == 0:
        return a
    thr = 10 ** (-45 / 20)
    idx = np.flatnonzero(np.abs(a) > thr)
    if idx.size:
        keep = int(MAX_EDGE_SILENCE_S * sr)
        a = a[max(idx[0] - keep, 0): min(idx[-1] + keep, a.size)]
    peak = float(np.max(np.abs(a))) if a.size else 0.0
    if peak > PEAK_LIMIT:
        a = a * (PEAK_LIMIT / peak)
    return a


def resample(a: np.ndarray, sr_from: int, sr_to: int) -> np.ndarray:
    if sr_from == sr_to:
        return a
    try:
        import soxr

        return soxr.resample(a, sr_from, sr_to).astype(np.float32)
    except ImportError:  # fallback: linear interpolation
        n = int(round(a.size * sr_to / sr_from))
        return np.interp(np.linspace(0, a.size - 1, n), np.arange(a.size), a).astype(np.float32)


@dataclass
class PlaybackResult:
    device: str
    host_api: str
    duration_s: float
    played_s: float
    completed: bool  # False if stopped early

    def to_dict(self) -> dict:
        return self.__dict__.copy()


class Player:
    """Plays one buffer at a time; stop() interrupts. play() blocks until playback has actually finished."""

    def __init__(self):
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self.current: str | None = None

    @property
    def busy(self) -> bool:
        return self._lock.locked()

    def stop(self) -> bool:
        was = self.busy
        self._stop.set()
        return was

    def play_file(self, path: Path, device_name: str) -> PlaybackResult:
        data, sr = sf.read(str(path), dtype="float32", always_2d=False)
        return self.play(condition(data, sr), sr, device_name)

    def play(self, audio: np.ndarray, sr: int, device_name: str) -> PlaybackResult:
        sd = _sd()
        if not self._lock.acquire(blocking=False):
            raise errors.LadyError(errors.BUSY, "正在播放其他音频，请先 stop_audio")
        try:
            self._stop.clear()
            dev = resolve_device(device_name)
            self.current = dev["name"]
            target_sr = int(dev["default_samplerate"])
            channels = min(2, dev["channels"])
            # Try the file's native rate first (shared-mode APIs usually resample); otherwise resample ourselves.
            for rate in ([sr, target_sr] if sr != target_sr else [sr]):
                try:
                    sd.check_output_settings(device=dev["id"], samplerate=rate, channels=channels, dtype="float32")
                    break
                except Exception:  # noqa: BLE001
                    continue
            else:
                raise errors.LadyError(errors.DEVICE_NOT_FOUND, f"设备 {dev['name']} 不支持采样率 {sr}/{target_sr}")
            buf = resample(audio, sr, rate)
            frames = np.repeat(buf[:, None], channels, axis=1) if channels > 1 else buf[:, None]
            pos = 0
            done = threading.Event()

            def cb(outdata, nframes, _time, _status):
                nonlocal pos
                if self._stop.is_set():
                    outdata[:] = 0
                    raise sd.CallbackStop
                chunk = frames[pos: pos + nframes]
                outdata[: len(chunk)] = chunk
                if len(chunk) < nframes:
                    outdata[len(chunk):] = 0
                    pos += len(chunk)
                    raise sd.CallbackStop
                pos += nframes

            total = len(frames) / rate
            t0 = time.monotonic()
            with sd.OutputStream(device=dev["id"], samplerate=rate, channels=channels, dtype="float32",
                                 callback=cb, finished_callback=done.set):
                # wait for the stream to drain (finished_callback fires after the last buffer is played)
                done.wait(timeout=total + 10)
            played = min(pos / rate, total)
            completed = not self._stop.is_set() and pos >= len(frames)
            log.info("played %.2fs/%.2fs on %s in %.2fs", played, total, dev["name"], time.monotonic() - t0)
            return PlaybackResult(dev["name"], dev["host_api"], round(total, 3), round(played, 3), completed)
        finally:
            self.current = None
            self._lock.release()

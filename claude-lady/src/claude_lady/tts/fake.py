"""Fake engine for tests and MCP Inspector runs without the model: writes a soft tone, clearly labeled."""

from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import soundfile as sf

from .base import SynthResult, TTSEngine


class FakeEngine(TTSEngine):
    name = "fake"

    def __init__(self, sample_rate: int = 24000, fail: Exception | None = None):
        self.sample_rate = sample_rate
        self.fail = fail
        self.calls: list[tuple[str, str]] = []

    def status(self) -> dict:
        return {"engine": self.name, "state": "ready", "note": "测试用假引擎：只生成提示音，不是人声"}

    def synthesize(self, text: str, instruct: str, out_path: Path) -> SynthResult:
        if self.fail:
            raise self.fail
        self.calls.append((text, instruct))
        t0 = time.perf_counter()
        dur = min(0.08 * len(text), 4.0) + 0.2
        t = np.arange(int(dur * self.sample_rate)) / self.sample_rate
        tone = 0.2 * np.sin(2 * np.pi * 440 * t) * np.hanning(len(t))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(out_path, tone.astype(np.float32), self.sample_rate, subtype="PCM_16")
        el = time.perf_counter() - t0
        return SynthResult(out_path, dur, self.sample_rate, self.name, "fake-tone", True, el, el / dur)

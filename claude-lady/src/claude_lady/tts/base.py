"""TTS engine interface."""

from __future__ import annotations

import abc
from dataclasses import dataclass, asdict
from pathlib import Path


@dataclass
class SynthResult:
    path: Path
    duration_s: float
    sample_rate: int
    engine: str
    voice_version: str
    temporary_voice: bool
    elapsed_s: float
    rtf: float  # real-time factor = elapsed / duration
    peak: float | None = None  # raw model output peak (before peak limiting)
    clamped_samples: int | None = None  # samples clipped at the vocoder's ±0.99 ceiling

    def to_dict(self) -> dict:
        d = asdict(self)
        d["path"] = str(self.path)
        return d


class TTSEngine(abc.ABC):
    name: str = "base"

    @abc.abstractmethod
    def status(self) -> dict:
        """Report model/worker state without loading anything."""

    @abc.abstractmethod
    def synthesize(self, text: str, instruct: str, out_path: Path) -> SynthResult:
        """Synthesize `text` with the persona voice into a WAV at `out_path`. Raises LadyError."""

    def unload(self) -> None:
        """Release model memory (terminate worker)."""

    def maybe_unload_idle(self) -> bool:
        return False

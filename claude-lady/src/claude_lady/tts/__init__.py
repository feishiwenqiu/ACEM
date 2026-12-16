from .base import SynthResult, TTSEngine

__all__ = ["SynthResult", "TTSEngine", "make_engine"]


def make_engine(cfg) -> TTSEngine:
    if cfg.tts.engine == "fake":
        from .fake import FakeEngine

        return FakeEngine()
    if cfg.tts.engine == "cosyvoice":
        from .cosyvoice import CosyVoiceEngine

        return CosyVoiceEngine(cfg)
    raise ValueError(f"unknown tts engine: {cfg.tts.engine}")

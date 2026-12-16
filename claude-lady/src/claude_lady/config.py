"""Configuration loading. All paths resolve inside the project root; data stays in data/."""

from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

PROJECT_ROOT = Path(os.environ.get("CLAUDE_LADY_ROOT", Path(__file__).resolve().parents[2]))
PERSONA_ID = "claude_lady"


@dataclass
class TTSConfig:
    engine: str = "cosyvoice"
    worker_python: str = "worker/.venv/Scripts/python.exe"
    worker_script: str = "worker/app.py"
    model_dir: str = "data/models/Fun-CosyVoice3-0.5B"
    device: str = "auto"
    host: str = "127.0.0.1"
    port: int = 50731
    startup_timeout_s: float = 600
    request_timeout_s: float = 600
    idle_unload_s: float = 900
    max_text_chars: int = 300
    speed: float = 0.95
    mode: str = "instruct"  # instruct (style/emotion instruction) | zero_shot (pure prompt-voice cloning)
    preload: bool = True  # start worker + warm-up synthesis when the MCP server starts (avoids cold-start timeouts)


@dataclass
class VoiceConfig:
    version: str = "temp-upstream-sample-v1"
    temporary: bool = True
    prompt_wav: str = "worker/vendor/CosyVoice/asset/zero_shot_prompt.wav"
    prompt_text: str = "希望你以后能够做的比我还好呦。"


@dataclass
class AudioConfig:
    speakers: str = ""
    virtual_cable: str = "CABLE Input"
    output_retention_hours: float = 24


@dataclass
class QQConfig:
    send_enabled: bool = False
    adapter: str = "disabled"
    group_whitelist: list[str] = field(default_factory=list)
    job_ttl_s: float = 300
    approval_timeout_s: float = 120


@dataclass
class Config:
    root: Path
    persona_id: str = PERSONA_ID
    tts: TTSConfig = field(default_factory=TTSConfig)
    voice: VoiceConfig = field(default_factory=VoiceConfig)
    audio: AudioConfig = field(default_factory=AudioConfig)
    qq: QQConfig = field(default_factory=QQConfig)

    def path(self, rel: str | Path) -> Path:
        p = Path(rel)
        return p if p.is_absolute() else (self.root / p)

    @property
    def data_dir(self) -> Path:
        return self.root / "data"

    @property
    def outputs_dir(self) -> Path:
        d = self.data_dir / "outputs"
        d.mkdir(parents=True, exist_ok=True)
        return d

    @property
    def logs_dir(self) -> Path:
        d = self.data_dir / "logs"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def safe_data_path(self, p: str | Path) -> Path:
        """Resolve p and ensure it lies inside data/ (no arbitrary file access)."""
        resolved = self.path(p).resolve()
        if not resolved.is_relative_to(self.data_dir.resolve()):
            raise ValueError(f"path outside data dir: {p}")
        return resolved


def _merge(dc, values: dict):
    for k, v in values.items():
        if hasattr(dc, k):
            setattr(dc, k, v)
    return dc


def load_config(path: str | Path | None = None, root: Path | None = None) -> Config:
    root = Path(root or PROJECT_ROOT)
    if path is None:
        env = os.environ.get("CLAUDE_LADY_CONFIG")
        candidates = [Path(env)] if env else [root / "config" / "config.toml", root / "config" / "config.example.toml"]
        path = next((c for c in candidates if c.exists()), None)
    raw: dict = {}
    if path is not None:
        with open(path, "rb") as f:
            raw = tomllib.load(f)
    if raw.get("persona_id", PERSONA_ID) != PERSONA_ID:
        raise ValueError("persona_id must be 'claude_lady' (V0.1 supports a single fixed persona)")
    cfg = Config(root=root)
    _merge(cfg.tts, raw.get("tts", {}))
    _merge(cfg.voice, raw.get("voice", {}))
    _merge(cfg.audio, raw.get("audio", {}))
    _merge(cfg.qq, raw.get("qq", {}))
    cfg.qq.group_whitelist = [str(g) for g in cfg.qq.group_whitelist]
    return cfg

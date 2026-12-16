from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from claude_lady import errors
from claude_lady.audio import router
from claude_lady.config import load_config
from claude_lady.qq.adapter import MockAdapter
from claude_lady.service import LadyService
from claude_lady.tts.fake import FakeEngine

ROOT = Path(__file__).resolve().parents[1]

FAKE_DEVICES = [
    {"id": 3, "name": "扬声器 (Realtek High Definition Audio)", "host_api": "MME", "channels": 2,
     "default_samplerate": 48000.0, "is_default": True},
    {"id": 7, "name": "CABLE Input (VB-Audio Virtual Cable)", "host_api": "Windows WASAPI", "channels": 2,
     "default_samplerate": 48000.0, "is_default": False},
]


class FakePlayer:
    def __init__(self, complete: bool = True):
        self.complete = complete
        self.played: list[tuple[Path, str]] = []
        self.current = None
        self.stopped = False

    def play_file(self, path, device_name):
        dev = router.resolve_device(device_name)
        self.played.append((Path(path), dev["name"]))
        return router.PlaybackResult(dev["name"], dev["host_api"], 1.0, 1.0 if self.complete else 0.3,
                                     self.complete and not self.stopped)

    def stop(self):
        self.stopped = True
        return True


@pytest.fixture
def devices(monkeypatch):
    monkeypatch.setattr(router, "list_devices", lambda: [dict(d) for d in FAKE_DEVICES])
    return FAKE_DEVICES


@pytest.fixture
def project(tmp_path):
    """A throwaway project root with the real persona files, so tests never write into the real data/."""
    root = tmp_path / "proj"
    shutil.copytree(ROOT / "persona", root / "persona")
    (root / "config").mkdir()
    return root


def make_cfg(project, **qq):
    cfg = load_config(path=ROOT / "config" / "config.example.toml", root=project)
    cfg.tts.engine = "fake"
    for k, v in qq.items():
        setattr(cfg.qq, k, v)
    return cfg


@pytest.fixture
def make_service(project, devices):
    def _make(approve=lambda p, t: "send", adapter=None, player=None, engine=None, **qq):
        qq.setdefault("send_enabled", True)
        qq.setdefault("group_whitelist", ["Claude 测试群"])
        cfg = make_cfg(project, **qq)
        return LadyService(cfg, engine=engine or FakeEngine(), adapter=adapter or MockAdapter(),
                           player=player or FakePlayer(), approve=approve)

    return _make


__all__ = ["errors", "FakePlayer", "make_cfg"]

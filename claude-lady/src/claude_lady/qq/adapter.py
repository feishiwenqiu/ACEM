"""QQ transport adapters. Only the official client's own UI is used; no protocol hacks, injection or credentials."""

from __future__ import annotations

import abc
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .. import errors


@dataclass
class SendOutcome:
    status: str  # sent | unverified | handoff (manual assist: nothing was sent by us)
    detail: str
    verified: bool
    method: str  # native_voice | manual_file
    extra: dict | None = None

    def to_dict(self) -> dict:
        return self.__dict__.copy()


class QQAdapter(abc.ABC):
    name = "base"
    method_label = "QQ 原生语音"  # shown in the approval window
    needs_cable = True  # whether send_voice plays the WAV into the virtual cable

    @abc.abstractmethod
    def availability(self) -> dict:
        """{available: bool, reason: str, ...} without side effects."""

    @abc.abstractmethod
    def send_voice(self, group: str, wav: Path, duration_s: float, play: Callable[[Path], object]) -> SendOutcome:
        """Record+send the WAV as a native voice message into `group`. Must re-verify the target before
        sending, raise LadyError on any failure, and never report sent without on-screen evidence."""


class DisabledAdapter(QQAdapter):
    name = "disabled"

    def availability(self) -> dict:
        return {"available": False, "adapter": self.name, "reason": "QQ 适配器未启用（config: qq.adapter = disabled）"}

    def send_voice(self, group, wav, duration_s, play):
        raise errors.LadyError(errors.QQ_NOT_AVAILABLE, "QQ 适配器未启用")


class MockAdapter(QQAdapter):
    """For tests / MCP Inspector: records calls, never touches QQ."""

    name = "mock"

    def __init__(self, current_group: str | None = None, verify: bool = True, fail: Exception | None = None):
        self.current_group = current_group
        self.verify = verify
        self.fail = fail
        self.sent: list[tuple[str, Path]] = []

    def availability(self) -> dict:
        return {"available": True, "adapter": self.name, "reason": "模拟适配器（不会真正发送）"}

    def send_voice(self, group, wav, duration_s, play):
        if self.fail:
            raise self.fail
        if self.current_group is not None and self.current_group != group:
            raise errors.LadyError(errors.TARGET_MISMATCH, f"当前窗口群名 {self.current_group} ≠ {group}")
        play(wav)
        self.sent.append((group, wav))
        if not self.verify:
            return SendOutcome("unverified", "模拟：无法确认语音条", False, "native_voice")
        return SendOutcome("sent", "模拟发送成功（未真正发送到 QQ）", True, "native_voice")


def make_adapter(cfg) -> QQAdapter:
    if cfg.qq.adapter == "mock":
        return MockAdapter()
    if cfg.qq.adapter == "windows_ui":
        from .windows_ui import WindowsUIAdapter

        return WindowsUIAdapter(cfg)
    if cfg.qq.adapter == "manual":
        from .manual import ManualAssistAdapter

        return ManualAssistAdapter(cfg)
    return DisabledAdapter()

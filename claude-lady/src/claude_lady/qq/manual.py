"""Manual-assist QQ adapter (spec §5.8 fallback).

Used when the installed QQ client has no native voice-message entry, or before that flow is verified.
After the owner approves in the local window, the WAV is copied under a clearly labelled name, placed on the
clipboard as a file and revealed in Explorer. The owner pastes it into the QQ group themselves.

This adapter NEVER touches the QQ window, never clicks anything, and never reports `sent`: the outcome is
`handoff`. A file message is not a native voice message, and the result says so.
"""

from __future__ import annotations

import logging
import shutil
import struct
import subprocess
import sys
from pathlib import Path

from .. import errors
from .adapter import QQAdapter, SendOutcome

log = logging.getLogger(__name__)


def _qq_running() -> bool:
    try:
        import psutil
    except ImportError:
        return True  # cannot tell; the owner is doing the sending anyway
    return any((p.info["name"] or "").lower() == "qq.exe" for p in psutil.process_iter(["name"]))


def copy_file_to_clipboard(path: Path) -> bool:
    """Put `path` on the Windows clipboard as a file (CF_HDROP), so Ctrl+V in a QQ chat attaches it."""
    if sys.platform != "win32":
        return False
    try:
        import win32clipboard
        import win32con
    except ImportError:
        return False
    files = (str(path.resolve()) + "\0\0").encode("utf-16-le")
    dropfiles = struct.pack("<IiiII", 20, 0, 0, 0, 1)  # pFiles, pt.x, pt.y, fNC, fWide
    effect = win32clipboard.RegisterClipboardFormat("Preferred DropEffect")
    for _ in range(5):  # the clipboard may be briefly held by another process
        try:
            win32clipboard.OpenClipboard()
            break
        except Exception:  # noqa: BLE001
            import time

            time.sleep(0.1)
    else:
        return False
    try:
        win32clipboard.EmptyClipboard()
        win32clipboard.SetClipboardData(win32con.CF_HDROP, dropfiles + files)
        win32clipboard.SetClipboardData(effect, struct.pack("<I", 1))  # DROPEFFECT_COPY
        return True
    except Exception as e:  # noqa: BLE001
        log.warning("clipboard copy failed: %s", e)
        return False
    finally:
        win32clipboard.CloseClipboard()


class ManualAssistAdapter(QQAdapter):
    name = "manual"
    method_label = "人工辅助：主人手动粘贴为文件（不是原生语音条）"
    needs_cable = False

    def __init__(self, cfg, clipboard=copy_file_to_clipboard, reveal=None, qq_running=_qq_running):
        self.cfg = cfg
        self._clipboard = clipboard
        self._reveal = reveal if reveal is not None else self._reveal_in_explorer
        self._qq_running = qq_running

    @staticmethod
    def _reveal_in_explorer(path: Path) -> None:
        if sys.platform == "win32":
            subprocess.Popen(["explorer", f"/select,{path.resolve()}"])  # noqa: S603,S607

    def availability(self) -> dict:
        running = self._qq_running()
        return {"available": running, "adapter": self.name,
                "reason": "就绪（人工辅助：由主人手动粘贴发送）" if running else "未检测到 QQ 进程"}

    def handoff_path(self, group: str, wav: Path) -> Path:
        tag = "临时音色" if self.cfg.voice.temporary else self.cfg.voice.version
        safe_group = "".join(c for c in group if c not in '\\/:*?"<>|').strip() or "group"
        return wav.with_name(f"Claude大小姐语音_{tag}_{safe_group}_{wav.stem}.wav")

    def send_voice(self, group, wav, duration_s, play):
        if not wav.exists():
            raise errors.LadyError(errors.INVALID_INPUT, "待发送音频文件已不存在（可能已被清理）")
        dst = self.handoff_path(group, wav)
        shutil.copyfile(wav, dst)
        on_clip = self._clipboard(dst)
        try:
            self._reveal(dst)
        except Exception as e:  # noqa: BLE001
            log.warning("reveal failed: %s", e)
        how = "已复制到剪贴板，在 QQ 群「%s」的输入框按 Ctrl+V 即可附上" % group if on_clip else \
              "已在资源管理器中选中，请拖入 QQ 群「%s」的聊天窗口" % group
        detail = (f"未自动发送。语音文件{how}，由主人亲自确认发送。注意：这是文件消息，不是原生语音条。")
        return SendOutcome("handoff", detail, False, "manual_file",
                           extra={"handoff_path": str(dst), "clipboard": on_clip})

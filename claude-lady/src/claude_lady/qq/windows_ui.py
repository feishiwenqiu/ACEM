"""QQ Windows UI adapter (Slice 3): native push-to-talk voice message via the official client's own UI.

Flow observed with the owner present on QQ 9.9.23.42430 (2026-12-13, group 「测试群A」):
  「语音消息」 button  ->  panel with Button「退出」 + 「按住空格键开始说话…」
  hold Space          ->  Button「取消发送」 + timer Text「0:00」「0:01」…  (= recording)
  release Space       ->  sent immediately; message list gains Group「语音N秒」 + Text「N″」
  Esc / 「取消发送」     ->  recording discarded

Safety: elements are located by UI Automation name only (never screen coordinates); the target window must be the
only QQ window whose title is exactly the whitelisted group name, and it is re-checked right before release; keys
are sent only while that window is verified foreground; any abort clicks 「取消发送」 (by UIA) *before* Space is
released; success is reported only when a new 「语音N秒」 bubble of the expected length appears; QQ builds other than
the verified one are refused.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field

from .. import errors
from .adapter import QQAdapter, SendOutcome

log = logging.getLogger(__name__)

VERIFIED_QQ_VERSIONS = {"9.9.23.42430"}
VOICE_LABEL = re.compile(r"^语音(\d+)秒$")
MAX_VOICE_S = 55.0  # QQ caps voice messages at 60 s; keep headroom for lead-in/tail


# ----------------------------------------------------------------------------- UI driver (real QQ)
def title_matches(title: str, group: str) -> bool:
    """QQ truncates long window titles with '…' (seen: 'AI · DEMO…' for 'AI · DEMO与示例交流群').
    Accept the exact name or a truncation of it; the chat header button must still carry the full name."""
    if not title or not group:
        return False
    if title == group:
        return True
    return title.endswith("…") and len(title) > 1 and group.startswith(title[:-1])


@dataclass
class PanelState:
    panel_open: bool = False  # Button「退出」 visible
    recording: bool = False  # Button「取消发送」 visible
    voice_labels: list[int] = field(default_factory=list)  # seconds of every 「语音N秒」 in the message list, top→bottom


class QQUiDriver:
    """Thin pywinauto/UIA wrapper. Everything is looked up by accessible name inside one window."""

    def __init__(self, exe_name: str = "qq.exe"):
        self.exe_name = exe_name
        self.win = None

    # -- discovery
    def qq_pids(self) -> set[int]:
        import psutil

        return {p.pid for p in psutil.process_iter(["name"]) if (p.info["name"] or "").lower() == self.exe_name}

    def qq_version(self) -> str | None:
        import psutil

        for pid in self.qq_pids():
            try:
                exe = psutil.Process(pid).exe()
            except Exception:  # noqa: BLE001
                continue
            try:
                import win32api

                info = win32api.GetFileVersionInfo(exe, "\\")
                ms, ls = info["FileVersionMS"], info["FileVersionLS"]
                return f"{ms >> 16}.{ms & 0xFFFF}.{ls >> 16}.{ls & 0xFFFF}"
            except Exception:  # noqa: BLE001
                return None
        return None

    def window_titles(self) -> list[str]:
        from pywinauto import Desktop

        pids = self.qq_pids()
        desk = Desktop(backend="uia")
        desk.windows()  # QQNT builds its accessibility tree lazily; the first query wakes it
        time.sleep(0.5)
        return [w.window_text() for w in desk.windows() if w.process_id() in pids and w.is_visible()]

    def attach(self, group: str) -> None:
        from pywinauto import Desktop

        pids = self.qq_pids()
        if not pids:
            raise errors.LadyError(errors.QQ_NOT_AVAILABLE, "QQ 未运行")
        desk = Desktop(backend="uia")
        desk.windows()
        time.sleep(0.5)
        wins = []
        for w in desk.windows():
            if w.process_id() in pids and w.is_visible() and title_matches(w.window_text(), group):
                self.win = w
                if self._buttons(group):  # chat header button carries the full, exact group name
                    wins.append(w)
        self.win = None
        if len(wins) != 1:
            raise errors.LadyError(errors.TARGET_MISMATCH,
                                   f"需要恰好一个会话标题为「{group}」的 QQ 聊天窗口（请把该群单独打开），找到 {len(wins)} 个")
        self.win = wins[0]

    # -- helpers
    def _buttons(self, name: str):
        return [d for d in self.win.descendants(control_type="Button") if d.window_text() == name]

    def title_ok(self, group: str) -> bool:
        try:
            return title_matches(self.win.window_text(), group) and bool(self._buttons(group))
        except Exception:  # noqa: BLE001
            return False

    def state(self) -> PanelState:
        st = PanelState()
        lst = [d for d in self.win.descendants(control_type="Pane") if d.window_text() == "消息列表"]
        lr = lst[0].rectangle() if lst else None
        for d in self.win.descendants():
            n = d.window_text()
            ct = d.element_info.control_type
            if ct == "Button" and n == "退出":
                st.panel_open = True
            elif ct == "Button" and n == "取消发送":
                st.recording = True
            elif ct == "Group" and lr is not None:
                m = VOICE_LABEL.match(n.strip())
                if m and lr.top <= d.rectangle().top < lr.bottom:
                    st.voice_labels.append((d.rectangle().top, int(m.group(1))))
        # QQNT briefly exposes duplicate nodes while a bubble re-renders (seen live: [16,7,6,6] -> [16,7,6]);
        # one bubble per position.
        st.voice_labels = [s for _, s in sorted(set(st.voice_labels))]
        return st

    def stable_labels(self, tries: int = 4, gap: float = 0.4) -> list[int]:
        """Voice labels read twice in a row with the same result (guards against transient UIA nodes)."""
        prev = self.state().voice_labels
        for _ in range(tries):
            time.sleep(gap)
            cur = self.state().voice_labels
            if cur == prev:
                return cur
            prev = cur
        return prev

    def invoke(self, name: str) -> bool:
        b = self._buttons(name)
        if len(b) != 1:
            return False
        try:
            b[0].invoke()
        except Exception:  # noqa: BLE001
            b[0].click_input()  # still element-based: centre of that control's own rectangle
        return True

    # -- foreground + keyboard
    @property
    def hwnd(self) -> int:
        return int(self.win.handle)

    def is_foreground(self) -> bool:
        import ctypes

        return ctypes.windll.user32.GetForegroundWindow() == self.hwnd

    def bring_to_front(self) -> bool:
        import ctypes

        u = ctypes.windll.user32
        if self.is_foreground():
            return True
        try:
            if u.IsIconic(self.hwnd):
                u.ShowWindow(self.hwnd, 9)  # SW_RESTORE
            fg = u.GetForegroundWindow()
            cur = ctypes.windll.kernel32.GetCurrentThreadId()
            fg_thread = u.GetWindowThreadProcessId(fg, None)
            u.AttachThreadInput(cur, fg_thread, True)
            try:
                u.BringWindowToTop(self.hwnd)
                u.SetForegroundWindow(self.hwnd)
            finally:
                u.AttachThreadInput(cur, fg_thread, False)
        except Exception as e:  # noqa: BLE001
            log.warning("bring_to_front: %s", e)
        time.sleep(0.25)
        if not self.is_foreground():
            try:
                self.win.set_focus()
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.25)
        return self.is_foreground()

    _repeat = None

    def space(self, down: bool) -> None:
        """Hold/release Space like a physical key: while held, keydown auto-repeats (typematic) as the keyboard
        driver would; QQ's push-to-talk only starts on a *held* key."""
        import ctypes
        import threading

        kb = ctypes.windll.user32.keybd_event
        if down:
            if self._repeat is not None:
                return
            stop = threading.Event()
            hwnd = self.hwnd
            fg = ctypes.windll.user32.GetForegroundWindow

            def run():
                kb(0x20, 0x39, 0, 0)
                if stop.wait(0.30):  # typematic delay
                    return
                while not stop.wait(0.033):  # ~30 repeats/s
                    if fg() != hwnd:  # focus moved: never type spaces into another window
                        return
                    kb(0x20, 0x39, 0, 0)

            t = threading.Thread(target=run, name="space-hold", daemon=True)
            self._repeat = (stop, t)
            t.start()
        else:
            if self._repeat is not None:
                stop, t = self._repeat
                stop.set()
                t.join(timeout=1)
                self._repeat = None
            kb(0x20, 0x39, 0x0002, 0)  # KEYEVENTF_KEYUP


# ----------------------------------------------------------------------------- adapter
class WindowsUIAdapter(QQAdapter):
    name = "windows_ui"
    method_label = "QQ 原生语音（按住空格录制虚拟声卡，松开即发送）"
    max_duration_s = MAX_VOICE_S
    LEAD_S = 0.6  # recording runs this long before the first sample (QQ starts slightly late)
    TAIL_S = 0.5  # and this long after the last one, so the end is not clipped

    def __init__(self, cfg, driver: QQUiDriver | None = None, sleep=time.sleep, clock=time.monotonic,
                 list_devices=None):
        self.cfg = cfg
        self.ui = driver or QQUiDriver()
        self.sleep = sleep
        self.clock = clock
        self._list_devices = list_devices

    # -- availability
    def availability(self) -> dict:
        if self._list_devices is None:
            from ..audio.router import list_devices
        else:
            list_devices = self._list_devices
        info: dict = {"adapter": self.name}
        reasons = []
        try:
            info["qq_version"] = self.ui.qq_version()
            info["qq_windows"] = self.ui.window_titles()
        except Exception as e:  # noqa: BLE001
            info["qq_windows"] = []
            info["qq_probe_error"] = str(e)
        if not info.get("qq_windows"):
            reasons.append("未检测到可见的 QQ 窗口")
        elif info.get("qq_version") not in VERIFIED_QQ_VERSIONS:
            reasons.append(f"QQ 版本 {info.get('qq_version')} 未经实测（已验证：{sorted(VERIFIED_QQ_VERSIONS)}），拒绝自动操作")
        cable = self.cfg.audio.virtual_cable.lower()
        info["virtual_cable_present"] = any(cable in d["name"].lower() for d in list_devices())
        if not info["virtual_cable_present"]:
            reasons.append(f"未检测到虚拟声卡 '{self.cfg.audio.virtual_cable}'")
        info["available"] = not reasons
        info["reason"] = "；".join(reasons) or "就绪（请保持目标群聊窗口单独打开）"
        return info

    # -- helpers
    def _wait(self, pred, timeout: float, step: float = 0.1) -> bool:
        end = self.clock() + timeout
        while self.clock() < end:
            if pred():
                return True
            self.sleep(step)
        return pred()

    def _abort_recording(self, why: str) -> None:
        """Discard the recording *before* releasing Space (release would send)."""
        cancelled = self.ui.invoke("取消发送")
        self.sleep(0.2)
        self.ui.space(False)
        log.warning("recording aborted (%s); cancel button invoked=%s", why, cancelled)
        self.sleep(0.5)
        if not cancelled:
            raise errors.LadyError(errors.SEND_UNVERIFIED,
                                   f"{why}；且未能点到「取消发送」，可能已发出一条不完整语音，请主人检查群聊")

    # -- the flow
    def send_voice(self, group, wav, duration_s, play):
        av = self.availability()
        if not av["available"]:
            code = errors.DEVICE_NOT_FOUND if not av.get("virtual_cable_present") else (
                errors.QQ_NOT_AVAILABLE if not av.get("qq_windows") else errors.VOICE_UI_UNSUPPORTED)
            raise errors.LadyError(code, av["reason"], qq=av)
        if duration_s > self.max_duration_s:
            raise errors.LadyError(errors.INVALID_INPUT, f"语音 {duration_s:.1f}s 超过 QQ 语音上限，拒绝")

        self.ui.attach(group)  # TARGET_MISMATCH unless exactly one window titled == group
        before = self.ui.state()
        if before.recording:
            raise errors.LadyError(errors.BUSY, "QQ 当前已在录音，拒绝操作")
        if not before.panel_open:
            if not self.ui.invoke("语音消息"):
                raise errors.LadyError(errors.VOICE_UI_UNSUPPORTED, "找不到「语音消息」按钮")
            if not self._wait(lambda: self.ui.state().panel_open, 3.0):
                raise errors.LadyError(errors.VOICE_UI_UNSUPPORTED, "点了「语音消息」但录音面板没有出现")
        if not self.ui.bring_to_front():
            raise errors.LadyError(errors.VOICE_UI_UNSUPPORTED,
                                   "无法把目标群聊窗口切到前台（未按任何键，未发送）")
        if not self.ui.title_ok(group):
            raise errors.LadyError(errors.TARGET_MISMATCH, "切到前台后窗口不再是目标群，未发送")
        labels_before = list(self.ui.stable_labels())

        # ---- recording: Space down
        self.ui.space(True)
        t_down = self.clock()
        try:
            if not self._wait(lambda: self.ui.state().recording, 4.0):
                self.ui.space(False)
                self.sleep(0.3)
                if self.ui.state().recording:  # started late after all -> discard
                    self._abort_recording("录音启动过慢")
                raise errors.LadyError(errors.VOICE_UI_UNSUPPORTED, "按下空格后 QQ 没有进入录音状态，未发送")
            self.sleep(self.LEAD_S)
            try:
                play(wav)  # raises CANCELLED if stopped / incomplete
            except errors.LadyError as e:
                self._abort_recording(e.message)
                raise
            except Exception as e:  # noqa: BLE001
                self._abort_recording(f"播放失败：{e}")
                raise errors.LadyError(errors.DEVICE_NOT_FOUND, f"向虚拟声卡播放失败：{e}，已取消录音") from e
            self.sleep(self.TAIL_S)
            # ---- re-verify the target right before release (release == send)
            st = self.ui.state()
            if not st.recording:
                self.ui.space(False)
                raise errors.LadyError(errors.SEND_UNVERIFIED, "播放期间 QQ 录音状态消失，结果不确定，请主人检查群聊")
            if not (self.ui.is_foreground() and self.ui.title_ok(group)):
                self._abort_recording("录音期间目标窗口失去焦点或已不是目标群")
                raise errors.LadyError(errors.TARGET_MISMATCH, "目标窗口在录音期间发生变化，已取消发送")
        except BaseException:
            # never leave Space held down
            self.ui.space(False)
            raise
        self.ui.space(False)
        held = self.clock() - t_down

        # ---- verify: a new 「语音N秒」 bubble of about the right length
        expect = held
        def new_bubble():
            labels = self.ui.state().voice_labels
            return len(labels) > len(labels_before) or (labels and labels[-1:] != labels_before[-1:])
        if not self._wait(new_bubble, 8.0, 0.25):
            return SendOutcome("unverified", "松开空格后没有看到新的语音条", False, "native_voice")
        after = self.ui.stable_labels()
        if not (len(after) > len(labels_before) or after[-1:] != labels_before[-1:]):
            return SendOutcome("unverified", "新语音条没有稳定出现（可能是界面暂时的重复节点）", False, "native_voice")
        got = after[-1]
        if abs(got - expect) > 2.5:
            return SendOutcome("unverified", f"出现了语音条 {got}s，但与录制时长 {expect:.1f}s 不符", False,
                               "native_voice")
        if not self.ui.state().panel_open:
            log.info("voice panel closed after send (fine)")
        return SendOutcome("sent", f"已在「{group}」发送原生语音 {got} 秒（界面出现新语音条）", True, "native_voice",
                           extra={"voice_seconds": got, "held_s": round(held, 2)})

"""Native push-to-talk flow against a simulated QQ UI: Space is released only when everything checks out, every
abort clicks 「取消发送」 before Space goes up, and `sent` requires a new voice bubble of the right length."""

import pytest

from claude_lady import errors
from claude_lady.qq.windows_ui import PanelState, WindowsUIAdapter

from .conftest import FAKE_DEVICES, make_cfg

G = "Claude 测试群"


class Clock:
    def __init__(self):
        self.t = 0.0

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += s


class FakeUI:
    """Simulates the observed QQ 9.9.23 behaviour: panel → hold Space = recording → release = send."""

    def __init__(self, clock, *, title=G, start_ok=True, foreground_ok=True, lose_focus_during_play=False,
                 bubble=True, bubble_delta=0, version="9.9.23.42430", cancel_ok=True):
        self.clock = clock
        self.title = title
        self.start_ok = start_ok
        self.foreground_ok = foreground_ok
        self.lose_focus = lose_focus_during_play
        self.bubble = bubble
        self.bubble_delta = bubble_delta
        self.version = version
        self.cancel_ok = cancel_ok
        self.events = []
        self.panel_open = False
        self.recording = False
        self.cancelled = False
        self.down_at = None
        self.labels = [16]
        self.fg = False

    # discovery
    def qq_version(self):
        return self.version

    def window_titles(self):
        return [self.title]

    def attach(self, group):
        if self.title != group:
            raise errors.LadyError(errors.TARGET_MISMATCH, "no such window")

    def title_ok(self, group):
        return self.title == group

    def state(self):
        return PanelState(self.panel_open, self.recording, list(self.labels))

    def stable_labels(self):
        return list(self.labels)

    def invoke(self, name):
        self.events.append(("invoke", name))
        if name == "语音消息":
            self.panel_open = True
            return True
        if name == "取消发送" and self.recording and self.cancel_ok:
            self.recording = False
            self.cancelled = True
            return True
        return False

    def bring_to_front(self):
        self.fg = self.foreground_ok
        return self.fg

    def is_foreground(self):
        return self.fg

    def space(self, down):
        self.events.append(("space", down))
        if down:
            self.down_at = self.clock.now()
            if self.start_ok and self.fg and self.panel_open:
                self.recording = True
        elif self.recording:
            self.recording = False
            if self.bubble:
                self.labels.append(round(self.clock.now() - self.down_at) + self.bubble_delta)

    @property
    def sent(self):
        return len(self.labels) - 1


def make_adapter(project, ui, clock):
    return WindowsUIAdapter(make_cfg(project), driver=ui, sleep=clock.sleep, clock=clock.now,
                            list_devices=lambda: FAKE_DEVICES)


@pytest.fixture
def rig(project, make_service):
    def _rig(play_hook=None, **ui_kw):
        clock = Clock()
        ui = FakeUI(clock, **ui_kw)
        ad = make_adapter(project, ui, clock)
        s = make_service(adapter=ad)
        if play_hook:
            orig = s.player.play_file

            def play_file(path, dev):
                play_hook(ui)
                return orig(path, dev)

            s.player.play_file = play_file
        else:
            orig = s.player.play_file

            def play_file(path, dev):  # simulate the WAV taking time to play
                clock.sleep(3.0)
                return orig(path, dev)

            s.player.play_file = play_file
        return s, ui

    return _rig


def released_after_cancel(ui):
    ev = ui.events
    return ("invoke", "取消发送") in ev and ev.index(("invoke", "取消发送")) < len(ev) - 1 - ev[::-1].index(("space", False))


def test_happy_path(rig):
    s, ui = rig()
    p = s.prepare_qq_voice(G, "各位贵安。")
    r = s.send_qq_voice(p["job_id"])
    assert r["status"] == "sent" and r["method"] == "native_voice" and ui.sent == 1
    assert s.player.played[0][1].startswith("CABLE Input")
    assert ui.events[0] == ("invoke", "语音消息") and ui.events[-1] == ("space", False)
    assert call(s.send_qq_voice, p["job_id"])["status"] != "sent" and ui.sent == 1


def call(fn, *a):
    try:
        return fn(*a)
    except errors.LadyError as e:
        return e.to_result()


def test_wrong_window_never_presses_keys(rig):
    s, ui = rig(title="别的群")
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.TARGET_MISMATCH and not any(e[0] == "space" for e in ui.events)


def test_not_foreground_never_presses_keys(rig):
    s, ui = rig(foreground_ok=False)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.VOICE_UI_UNSUPPORTED and not any(e[0] == "space" for e in ui.events)
    assert ui.sent == 0


def test_recording_never_starts(rig):
    s, ui = rig(start_ok=False)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.VOICE_UI_UNSUPPORTED and ui.sent == 0
    assert ui.events[-1] == ("space", False) and s.player.played == []


def test_stop_during_playback_cancels_before_release(rig):
    def stop(ui):
        s.stop_audio()

    s, ui = rig(play_hook=lambda ui: s.player.stop())
    p = s.prepare_qq_voice(G, "你好。")
    s.player.complete = False
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.CANCELLED and ui.sent == 0 and ui.cancelled
    assert released_after_cancel(ui)


def test_focus_lost_during_recording_cancels(rig):
    def lose(ui):
        ui.fg = False

    s, ui = rig(play_hook=lose)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.TARGET_MISMATCH and ui.sent == 0 and released_after_cancel(ui)


def test_window_renamed_during_recording_cancels(rig):
    def rename(ui):
        ui.title = "别的群"

    s, ui = rig(play_hook=rename)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.TARGET_MISMATCH and ui.sent == 0


def test_cancel_button_missing_reports_unverified(rig):
    s, ui = rig(play_hook=lambda ui: setattr(ui, "fg", False), cancel_ok=False)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.SEND_UNVERIFIED and r["status"] == "failed"


def test_no_bubble_is_unverified(rig):
    s, ui = rig(bubble=False)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.SEND_UNVERIFIED and r["status"] == "unverified"


def test_wrong_length_bubble_is_unverified(rig):
    s, ui = rig(bubble_delta=9)
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.SEND_UNVERIFIED


def test_unverified_qq_version_refused(rig):
    s, ui = rig(version="9.9.30.1")
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.QQ_NOT_AVAILABLE and ui.events == []


def test_rejection_never_touches_qq(project, make_service):
    clock = Clock()
    ui = FakeUI(clock)
    s = make_service(adapter=make_adapter(project, ui, clock), approve=lambda p, t: "cancel")
    p = s.prepare_qq_voice(G, "你好。")
    assert s.send_qq_voice(p["job_id"])["code"] == errors.CANCELLED and ui.events == []


def test_title_matches_truncation_only():
    from claude_lady.qq.windows_ui import title_matches

    g = "AI · DEMO与示例交流群"
    assert title_matches(g, g)
    assert title_matches("AI · DEMO…", g)
    assert not title_matches("AI · DEMX…", g)
    assert not title_matches("AI · DEMO", g)  # no ellipsis -> must be exact
    assert not title_matches("…", g) and not title_matches("", g)
    assert not title_matches("AI · DEMO与示例交流群2", g)


def test_too_long_rejected_at_prepare(project, make_service):
    clock = Clock()
    ad = make_adapter(project, FakeUI(clock), clock)
    ad.max_duration_s = 0.01
    s = make_service(adapter=ad)
    assert call(s.prepare_qq_voice, G, "你好。")["code"] == errors.INVALID_INPUT

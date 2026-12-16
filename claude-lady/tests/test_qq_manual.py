"""Manual-assist adapter: hands the approved WAV to the owner; never sends, never claims a native voice message."""

from pathlib import Path

from claude_lady import errors
from claude_lady.qq.manual import ManualAssistAdapter

from .conftest import make_cfg

G = "Claude 测试群"


def _adapter(project, **kw):
    calls = {"clip": [], "reveal": []}
    ad = ManualAssistAdapter(
        make_cfg(project),
        clipboard=lambda p: calls["clip"].append(p) or True,
        reveal=lambda p: calls["reveal"].append(p),
        qq_running=kw.get("qq_running", lambda: True),
    )
    return ad, calls


def call(fn, *a):
    try:
        return fn(*a)
    except errors.LadyError as e:
        return e.to_result()


def test_handoff_is_not_sent(project, make_service):
    ad, calls = _adapter(project)
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "各位贵安。")
    r = s.send_qq_voice(p["job_id"])
    assert r["status"] == "manual_handoff" and r["native_voice"] is False
    assert r["status"] != "sent" and "不是原生语音条" in r["message"]
    out = Path(r["handoff_path"])
    assert out.exists() and out.parent == Path(p["audio_path"]).parent
    assert "临时音色" in out.name and G in out.name
    assert calls["clip"] == [out] and calls["reveal"] == [out]
    assert s.player.played == []  # nothing played into the cable
    # one-shot: a second call does nothing
    r2 = call(s.send_qq_voice, p["job_id"])
    assert r2["status"] != "manual_handoff" and len(calls["clip"]) == 1


def test_handoff_requires_approval(project, make_service):
    ad, calls = _adapter(project)
    seen = {}
    s = make_service(adapter=ad, approve=lambda p, t: seen.update(p) or "cancel")
    p = s.prepare_qq_voice(G, "你好。")
    r = s.send_qq_voice(p["job_id"])
    assert r["code"] == errors.CANCELLED and calls["clip"] == []
    assert "不是原生语音条" in seen["method"]


def test_handoff_still_gated(project, make_service):
    ad, calls = _adapter(project)
    s = make_service(adapter=ad, send_enabled=False)
    p = s.prepare_qq_voice(G, "你好。")
    assert call(s.send_qq_voice, p["job_id"])["code"] == errors.SEND_DISABLED
    assert call(s.prepare_qq_voice, "别的群", "你好。")["code"] == errors.TARGET_MISMATCH
    assert calls["clip"] == []


def test_handoff_needs_qq(project, make_service):
    ad, calls = _adapter(project, qq_running=lambda: False)
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    assert call(s.send_qq_voice, p["job_id"])["code"] == errors.QQ_NOT_AVAILABLE
    assert calls["clip"] == []


def test_group_name_sanitised(project):
    ad, _ = _adapter(project)
    out = ad.handoff_path('a/b:c*?"<>|', Path("x/abc.wav"))
    assert out.name == "Claude大小姐语音_临时音色_abc_abc.wav"

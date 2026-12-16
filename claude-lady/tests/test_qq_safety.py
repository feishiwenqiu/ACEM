"""Safety properties of the QQ flow: nothing is ever sent without whitelist + enable switch + explicit local approval."""

import threading

import pytest

from claude_lady import errors
from claude_lady.qq.adapter import DisabledAdapter, MockAdapter

from .conftest import FakePlayer

G = "Claude 测试群"


def call(fn, *a):
    try:
        return fn(*a)
    except errors.LadyError as e:
        return e.to_result()


def test_happy_path_sends_once(make_service):
    ad = MockAdapter(current_group=G)
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "各位贵安。")
    assert p["status"] == "prepared" and ad.sent == []
    r = s.send_qq_voice(p["job_id"])
    assert r["status"] == "sent" and len(ad.sent) == 1
    assert s.player.played[0][1].startswith("CABLE Input")
    # double call never re-sends
    r2 = call(s.send_qq_voice, p["job_id"])
    assert r2["status"] != "sent" and len(ad.sent) == 1


def test_prepare_never_sends(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad)
    s.prepare_qq_voice(G, "你好。")
    assert ad.sent == [] and s.player.played == []


def test_send_disabled_by_default_switch(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad, send_enabled=False)
    p = s.prepare_qq_voice(G, "你好。")
    assert p["warning"]
    assert call(s.send_qq_voice, p["job_id"])["code"] == errors.SEND_DISABLED
    assert ad.sent == []


def test_group_not_whitelisted(make_service):
    s = make_service()
    assert call(s.prepare_qq_voice, "别的群", "你好。")["code"] == errors.TARGET_MISMATCH
    assert call(s.prepare_qq_voice, "", "你好。")["code"] == errors.TARGET_MISMATCH


def test_whitelist_removed_after_prepare(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    s.cfg.qq.group_whitelist = []
    assert call(s.send_qq_voice, p["job_id"])["code"] == errors.TARGET_MISMATCH
    assert ad.sent == []


def test_wrong_window_group_not_sent(make_service):
    ad = MockAdapter(current_group="另一个群")
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.TARGET_MISMATCH and ad.sent == []


@pytest.mark.parametrize("decision,code", [("cancel", errors.CANCELLED), ("timeout", errors.APPROVAL_TIMEOUT)])
def test_user_rejects_or_times_out(make_service, decision, code):
    ad = MockAdapter()
    s = make_service(adapter=ad, approve=lambda p, t: decision)
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == code and ad.sent == []
    assert call(s.send_qq_voice, p["job_id"])["status"] != "sent"


def test_cancel_job_before_send(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    assert s.cancel_job(p["job_id"])["status"] == "cancelled"
    assert call(s.send_qq_voice, p["job_id"])["status"] != "sent" and ad.sent == []


def test_cancel_during_approval_window(make_service):
    ad = MockAdapter()
    holder = {}

    def approve(payload, t):
        holder["svc"].cancel_job(payload["job_id"])  # user cancels via tool while the window is open
        return "send"

    s = make_service(adapter=ad, approve=approve)
    holder["svc"] = s
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.CANCELLED and ad.sent == []


def test_stopped_playback_aborts_send(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad, player=FakePlayer(complete=False))
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.CANCELLED and ad.sent == []


def test_device_disconnected_not_sent(make_service, monkeypatch):
    from claude_lady.audio import router

    ad = MockAdapter()
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    monkeypatch.setattr(router, "list_devices", lambda: [])
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.DEVICE_NOT_FOUND and ad.sent == []


def test_unverified_is_not_success(make_service):
    ad = MockAdapter(verify=False)
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] == errors.SEND_UNVERIFIED and r["status"] == "unverified"
    # no automatic retry
    assert len(ad.sent) == 1
    assert call(s.send_qq_voice, p["job_id"])["status"] != "sent" and len(ad.sent) == 1


def test_disabled_adapter_refuses(make_service):
    s = make_service(adapter=DisabledAdapter())
    p = s.prepare_qq_voice(G, "你好。")
    assert call(s.send_qq_voice, p["job_id"])["code"] == errors.QQ_NOT_AVAILABLE


def test_concurrent_double_send_only_once(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    results, barrier = [], threading.Barrier(4)

    def go():
        barrier.wait()
        results.append(call(s.send_qq_voice, p["job_id"]))

    ts = [threading.Thread(target=go) for _ in range(4)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert sum(r["status"] == "sent" for r in results) == 1 and len(ad.sent) == 1


def test_expired_job_not_sent(make_service):
    ad = MockAdapter()
    s = make_service(adapter=ad)
    p = s.prepare_qq_voice(G, "你好。")
    s.jobs.clock = lambda: 10**12
    r = call(s.send_qq_voice, p["job_id"])
    assert r["code"] in (errors.JOB_EXPIRED, errors.INVALID_INPUT) and ad.sent == []


def test_server_has_no_dangerous_tools():
    import asyncio

    from claude_lady import server

    tools = asyncio.run(server.mcp.list_tools())
    names = {t.name for t in tools}
    send = next(t for t in tools if t.name == "send_qq_voice")
    assert send.annotations.open_world_hint is True and send.annotations.idempotent_hint is False
    assert names == {"get_persona", "get_status", "list_audio_devices", "speak", "generate_voice",
                     "prepare_qq_voice", "send_qq_voice", "cancel_job", "stop_audio"}

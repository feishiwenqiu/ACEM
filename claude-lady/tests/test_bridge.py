"""Desktop bridge: token-protected loopback API that synthesizes WAVs for the Electron app and never sends QQ."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request

import pytest

from claude_lady import errors
from claude_lady.bridge import TOKEN_HEADER, make_server

TOKEN = "t0ken-for-tests"


@pytest.fixture
def bridge(make_service):
    svc = make_service()
    srv = make_server(svc, TOKEN)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    yield svc, base
    srv.shutdown()
    srv.server_close()


def call(base, method, path, body=None, token=TOKEN):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json", TOKEN_HEADER: token})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.headers.get("Content-Type"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type"), e.read()


def as_json(resp):
    return resp[0], json.loads(resp[2].decode("utf-8"))


def test_requires_token(bridge):
    _, base = bridge
    code, body = as_json(call(base, "GET", "/health", token="wrong"))
    assert code == 403 and body["code"] == "FORBIDDEN"


def test_empty_token_refused(make_service):
    with pytest.raises(ValueError):
        make_server(make_service(), "")


def test_health(bridge):
    _, base = bridge
    code, body = as_json(call(base, "GET", "/health"))
    assert code == 200 and body["status"] == "ok" and body["tts"]["engine"] == "fake"


@pytest.mark.parametrize("emotion", ["pleased", "cold", "serious"])
def test_synthesize_then_fetch_audio(bridge, emotion):
    svc, base = bridge
    code, body = as_json(call(base, "POST", "/synthesize", {"text": "你好，主人。", "emotion": emotion}))
    assert code == 200 and body["status"] == "generated", body
    assert body["audio_url"] == f"/audio/{body['audio_id']}.wav"
    code, ctype, wav = call(base, "GET", body["audio_url"])
    assert code == 200 and ctype == "audio/wav" and wav[:4] == b"RIFF"
    assert svc.engine.calls and svc.engine.calls[0][0] == "你好，主人。"
    assert svc.engine.calls[0][1] == svc.persona.instruct_for(emotion)


def test_bad_emotion_is_reported(bridge):
    _, base = bridge
    code, body = as_json(call(base, "POST", "/synthesize", {"text": "你好。", "emotion": "furious"}))
    assert body["status"] == "error" and body["code"] == errors.INVALID_INPUT


def test_audio_path_traversal_rejected(bridge):
    _, base = bridge
    for bad in ("/audio/..%2F..%2Fconfig.wav", "/audio/../x.wav", "/audio/20261213-000000-zzzzzz.wav"):
        code, body = as_json(call(base, "GET", bad))
        assert code in (400, 404) and body["status"] == "error"


def test_missing_audio_is_404(bridge):
    _, base = bridge
    code, body = as_json(call(base, "GET", "/audio/20261213-000000-abcdef.wav"))
    assert code == 404 and body["code"] == errors.JOB_NOT_FOUND


def test_invalid_json_body(bridge):
    _, base = bridge
    req = urllib.request.Request(base + "/synthesize", data=b"{not json", method="POST",
                                 headers={TOKEN_HEADER: TOKEN})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req, timeout=10)
    assert e.value.code == 400


def test_no_qq_routes(bridge):
    _, base = bridge
    for path in ("/prepare_qq_voice", "/send_qq_voice", "/speak"):
        code, _ = as_json(call(base, "POST", path, {"group": "Claude 测试群", "text": "hi"}))
        assert code == 404


def test_build_service_forces_qq_off(monkeypatch, tmp_path):
    from claude_lady import bridge as b

    monkeypatch.setenv("ACEM_TTS_ENGINE", "fake")
    svc = b.build_service()
    assert svc.cfg.qq.send_enabled is False and svc.cfg.qq.adapter == "disabled"
    assert svc.engine.name == "fake"

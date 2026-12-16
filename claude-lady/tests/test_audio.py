import numpy as np
import pytest
import soundfile as sf

from claude_lady import errors
from claude_lady.audio import router
from claude_lady.tts.fake import FakeEngine

from .conftest import FakePlayer


def test_condition_limits_peak_and_trims_silence():
    sr = 24000
    sil = np.zeros(sr * 2, dtype=np.float32)
    tone = 1.5 * np.sin(np.linspace(0, 200 * np.pi, sr)).astype(np.float32)
    out = router.condition(np.concatenate([sil, tone, sil]), sr)
    assert np.max(np.abs(out)) <= router.PEAK_LIMIT + 1e-6
    assert len(out) < sr * 1.6  # 2s edges trimmed to <= 0.25s each


def test_condition_stereo_to_mono():
    a = np.ones((100, 2), dtype=np.float32) * 0.1
    assert router.condition(a, 24000).ndim == 1


def test_resample_length():
    a = np.zeros(24000, dtype=np.float32)
    assert abs(len(router.resample(a, 24000, 48000)) - 48000) <= 2


def test_resolve_device_by_name(devices):
    assert router.resolve_device("cable input")["id"] == 7
    assert router.resolve_device("")["is_default"]
    with pytest.raises(errors.LadyError) as e:
        router.resolve_device("does-not-exist")
    assert e.value.code == errors.DEVICE_NOT_FOUND


def test_speak_plays_and_reports_status(make_service):
    s = make_service()
    r = s.speak("各位贵安。")
    assert r["status"] == "played" and r["code"] is None
    assert r["playback"]["completed"] is True
    assert "未发送" in r["message"]
    assert s.player.played[0][1].startswith("扬声器")
    assert r["duration_s"] > 0 and r["engine"] == "fake"


def test_speak_missing_device(make_service):
    s = make_service()
    s.cfg.audio.speakers = "Nonexistent Speaker"
    r = _call(s.speak, "你好。")
    assert r["code"] == errors.DEVICE_NOT_FOUND
    assert s.engine.calls == []  # failed fast, no synthesis


def test_speak_empty_and_bad_emotion_and_output(make_service):
    s = make_service()
    assert _call(s.speak, "")["code"] == errors.INVALID_INPUT
    assert _call(s.speak, "你好。", "angry")["code"] == errors.INVALID_INPUT
    assert _call(s.speak, "你好。", "composed", "C:/Windows")["code"] == errors.INVALID_INPUT


def test_speak_model_failure(make_service):
    s = make_service(engine=FakeEngine(fail=errors.LadyError(errors.MODEL_UNAVAILABLE, "boom")))
    r = _call(s.speak, "你好。")
    assert r["code"] == errors.MODEL_UNAVAILABLE and r["retryable"] is True


def test_speak_stopped_reports_stopped(make_service):
    s = make_service(player=FakePlayer(complete=False))
    assert s.speak("你好。")["status"] == "stopped"


def test_generate_voice_writes_wav(make_service):
    s = make_service()
    r = s.generate_voice("主人，问题已经妥善解决。", "pleased")
    data, sr = sf.read(r["path"])
    assert sr == 24000 and len(data) > 0
    assert r["status"] == "generated" and r["audio_id"]
    assert s.engine.calls[0][1].endswith(s.persona.emotions["pleased"]["instruct"])
    assert s.player.played == []


def test_concurrent_speak_gets_busy(make_service):
    s = make_service()
    s.serial.wait_s = 0.05
    with s.serial.run("other"):
        assert _call(s.speak, "你好。")["code"] == errors.BUSY


def test_cleanup_outputs(make_service):
    import os
    import time

    s = make_service()
    r = s.generate_voice("你好。")
    old = time.time() - 48 * 3600
    os.utime(r["path"], (old, old))
    assert s.cleanup_outputs() == 1


def _call(fn, *a):
    try:
        return fn(*a)
    except errors.LadyError as e:
        return e.to_result()

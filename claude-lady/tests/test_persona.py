import pytest

from claude_lady import errors
from claude_lady.config import load_config
from claude_lady.persona import load_persona, split_sentences, validate_spoken_text

from .conftest import ROOT


def test_persona_loads_and_matches_markdown():
    p = load_persona(ROOT)
    assert p.id == "claude_lady"
    assert set(p.emotions) == {"composed", "pleased", "concerned", "surprised", "cold", "serious"}
    assert p.default_emotion == "composed"
    d = p.describe()
    assert d["prompt_markdown"] == (ROOT / "persona" / "claude_lady.md").read_text(encoding="utf-8")
    assert "人工智能" in d["samples"]["introduction"]
    assert "AI" in d["prompt_markdown"] and "不自称真实人类" in d["prompt_markdown"]


def test_instruct_contains_style_and_rejects_unknown_emotion():
    p = load_persona(ROOT)
    assert "端庄" in p.instruct_for("composed")
    with pytest.raises(errors.LadyError) as e:
        p.instruct_for("angry")
    assert e.value.code == errors.INVALID_INPUT


@pytest.mark.parametrize("bad", ["", "   ", "。。。", "！？"])
def test_empty_text_rejected(bad):
    with pytest.raises(errors.LadyError) as e:
        validate_spoken_text(bad, 300)
    assert e.value.code == errors.INVALID_INPUT


def test_too_long_rejected():
    with pytest.raises(errors.LadyError):
        validate_spoken_text("好" * 301, 300)


@pytest.mark.parametrize("secret", [
    "我的密钥是 sk-abcdefghijklmnopqrstuvwxyz123456",
    "password: hunter2",
    "token=abc123",
    "哈希 0123456789abcdef0123456789abcdef",
])
def test_secrets_rejected(secret):
    with pytest.raises(errors.LadyError):
        validate_spoken_text(secret, 300)


@pytest.mark.parametrize("code", ["```python\nprint(1)\n```", "def foo(x):\n    return x", "const f = (a) => a"])
def test_code_rejected(code):
    with pytest.raises(errors.LadyError):
        validate_spoken_text(code, 300)


def test_normal_text_ok():
    t = "各位贵安。初次见面，请容许我做一个简短的自我介绍。"
    assert validate_spoken_text(t, 300) == t


def test_split_sentences():
    s = split_sentences("一句话。第二句！第三句？" + "很长" * 50 + "，结尾。", max_len=40)
    assert all(len(c) <= 40 for c in s)
    assert "".join(s).startswith("一句话。")


def test_config_rejects_other_persona(tmp_path):
    f = tmp_path / "c.toml"
    f.write_text('persona_id = "someone_else"\n', encoding="utf-8")
    with pytest.raises(ValueError):
        load_config(path=f, root=ROOT)


def test_config_defaults_send_disabled():
    cfg = load_config(path=ROOT / "config" / "config.example.toml", root=ROOT)
    assert cfg.qq.send_enabled is False
    assert cfg.qq.group_whitelist == []
    assert cfg.qq.adapter == "disabled"


def test_safe_data_path(tmp_path):
    cfg = load_config(path=ROOT / "config" / "config.example.toml", root=tmp_path)
    assert cfg.safe_data_path("data/outputs/x.wav").name == "x.wav"
    with pytest.raises(ValueError):
        cfg.safe_data_path("../evil.txt")

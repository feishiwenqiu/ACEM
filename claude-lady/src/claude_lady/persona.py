"""Persona definition and spoken-text safety checks."""

from __future__ import annotations

import re
import tomllib
from dataclasses import dataclass
from pathlib import Path

from . import errors
from .config import PERSONA_ID, PROJECT_ROOT


@dataclass
class Persona:
    id: str
    name: str
    prompt_markdown: str
    base_style: str
    emotions: dict[str, dict]
    default_emotion: str
    samples: dict[str, str]

    def instruct_for(self, emotion: str) -> str:
        if emotion not in self.emotions:
            raise errors.LadyError(
                errors.INVALID_INPUT,
                f"不支持的情绪 '{emotion}'，可选：{', '.join(self.emotions)}",
            )
        return f"{self.base_style}{self.emotions[emotion]['instruct']}"

    def describe(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "default_emotion": self.default_emotion,
            "emotions": {k: v.get("label", k) for k, v in self.emotions.items()},
            "style": self.base_style,
            "samples": self.samples,
            "prompt_markdown": self.prompt_markdown,
        }


def load_persona(root: Path | None = None) -> Persona:
    root = Path(root or PROJECT_ROOT)
    meta = tomllib.loads((root / "persona" / "claude_lady.toml").read_text(encoding="utf-8"))
    if meta.get("id") != PERSONA_ID:
        raise ValueError("persona file id must be claude_lady")
    return Persona(
        id=meta["id"],
        name=meta["name"],
        prompt_markdown=(root / "persona" / "claude_lady.md").read_text(encoding="utf-8"),
        base_style=meta["base_style"],
        emotions=meta["emotions"],
        default_emotion=meta.get("default_emotion", "composed"),
        samples=meta.get("samples", {}),
    )


# --- spoken text validation -------------------------------------------------

_SECRET_PATTERNS = [
    re.compile(r"\bsk-[A-Za-z0-9_\-]{16,}"),            # API-key style
    re.compile(r"\b(?:ghp|gho|xox[abp])_?[A-Za-z0-9]{16,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"\b[A-Fa-f0-9]{32,}\b"),                  # long hex tokens
    re.compile(r"\b[A-Za-z0-9+/=_\-]{40,}\b"),            # long base64-ish blobs
    re.compile(r"(?i)\b(password|passwd|api[_ ]?key|secret|token)\s*[:=]\s*\S+"),
]
_CODE_HINTS = re.compile(r"```|\bdef \w+\(|\bclass \w+[:(]|;\s*$|\{\s*\n|=>|#include", re.M)


def validate_spoken_text(text: str, max_chars: int) -> str:
    """Return normalized text or raise INVALID_INPUT. Speech should be short prose, never code or secrets."""
    if not isinstance(text, str):
        raise errors.LadyError(errors.INVALID_INPUT, "text 必须是字符串")
    t = re.sub(r"\s+", " ", text).strip()
    if not t or not re.search(r"[\w一-鿿]", t):
        raise errors.LadyError(errors.INVALID_INPUT, "朗读文本为空或没有可读文字")
    if len(t) > max_chars:
        raise errors.LadyError(
            errors.INVALID_INPUT,
            f"朗读文本过长（{len(t)} 字 > 上限 {max_chars}）。请只朗读简短摘要，详细内容以文字显示。",
        )
    for pat in _SECRET_PATTERNS:
        if pat.search(t):
            raise errors.LadyError(errors.INVALID_INPUT, "文本疑似包含密钥/令牌/密码，拒绝朗读。")
    if _CODE_HINTS.search(text):
        raise errors.LadyError(errors.INVALID_INPUT, "文本疑似包含代码，代码只显示不朗读。请改为口语摘要。")
    return t


_SENT_SPLIT = re.compile(r"(?<=[。！？!?；;…])")


def split_sentences(text: str, max_len: int = 80) -> list[str]:
    """Split into sentence-sized chunks for synthesis (keeps punctuation)."""
    parts = [p.strip() for p in _SENT_SPLIT.split(text) if p.strip()]
    chunks: list[str] = []
    buf = ""
    for p in parts:
        if len(p) > max_len and buf:  # keep order: flush pending text before hard-splitting
            chunks.append(buf)
            buf = ""
        while len(p) > max_len:  # hard-split overly long sentences at commas or length
            cut = max(p.rfind("，", 0, max_len), p.rfind(",", 0, max_len))
            cut = cut + 1 if cut > 0 else max_len
            chunks.append(p[:cut])
            p = p[cut:]
        if buf and len(buf) + len(p) > max_len:
            chunks.append(buf)
            buf = p
        else:
            buf += p
    if buf:
        chunks.append(buf)
    return chunks

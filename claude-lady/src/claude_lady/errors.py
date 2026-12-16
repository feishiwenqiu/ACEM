"""Unified error codes (spec §4). Every tool result is a dict with status/message/code/retryable."""

from __future__ import annotations

from typing import Any

MODEL_UNAVAILABLE = "MODEL_UNAVAILABLE"
DEVICE_NOT_FOUND = "DEVICE_NOT_FOUND"
QQ_NOT_AVAILABLE = "QQ_NOT_AVAILABLE"
VOICE_UI_UNSUPPORTED = "VOICE_UI_UNSUPPORTED"
TARGET_MISMATCH = "TARGET_MISMATCH"
APPROVAL_REQUIRED = "APPROVAL_REQUIRED"
APPROVAL_TIMEOUT = "APPROVAL_TIMEOUT"
CANCELLED = "CANCELLED"
SEND_UNVERIFIED = "SEND_UNVERIFIED"
BUSY = "BUSY"
# Extra codes for input validation / lookup (not in the spec list but needed to be explicit).
INVALID_INPUT = "INVALID_INPUT"
JOB_NOT_FOUND = "JOB_NOT_FOUND"
JOB_EXPIRED = "JOB_EXPIRED"
SEND_DISABLED = "SEND_DISABLED"

_RETRYABLE = {BUSY, MODEL_UNAVAILABLE, DEVICE_NOT_FOUND, QQ_NOT_AVAILABLE, APPROVAL_TIMEOUT}


class LadyError(Exception):
    def __init__(self, code: str, message: str, **extra: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra

    def to_result(self) -> dict[str, Any]:
        return fail(self.code, self.message, **self.extra)


def ok(message: str, **data: Any) -> dict[str, Any]:
    return {"status": data.pop("status", "ok"), "message": message, "code": None, "retryable": False, **data}


def fail(code: str, message: str, **data: Any) -> dict[str, Any]:
    return {
        "status": data.pop("status", "error"),
        "message": message,
        "code": code,
        "retryable": code in _RETRYABLE,
        **data,
    }

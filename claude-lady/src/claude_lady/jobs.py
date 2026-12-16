"""Job store: one-shot, expiring send jobs + a serial lock for audio work."""

from __future__ import annotations

import threading
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field, asdict
from typing import Any

from . import errors

# Job lifecycle for QQ sends: prepared -> awaiting_approval -> sending -> sent | unverified | failed
#                              prepared/awaiting_approval -> cancelled | expired | rejected | timeout
TERMINAL = {"sent", "unverified", "failed", "cancelled", "expired", "rejected", "timeout", "handed_off"}


@dataclass
class Job:
    id: str
    kind: str
    status: str
    created: float
    expires: float
    data: dict[str, Any] = field(default_factory=dict)
    history: list[tuple[float, str]] = field(default_factory=list)

    def public(self) -> dict:
        d = asdict(self)
        d.pop("history")
        d["expires_in_s"] = max(0, round(self.expires - time.time(), 1))
        return d


class JobStore:
    def __init__(self, ttl_s: float = 300, clock=time.time):
        self.ttl_s = ttl_s
        self.clock = clock
        self._jobs: dict[str, Job] = {}
        self._lock = threading.Lock()

    def create(self, kind: str, **data) -> Job:
        now = self.clock()
        job = Job(uuid.uuid4().hex[:12], kind, "prepared", now, now + self.ttl_s, data, [(now, "prepared")])
        with self._lock:
            self._jobs[job.id] = job
        return job

    def _get_locked(self, job_id: str) -> Job:
        job = self._jobs.get(job_id)
        if job is None:
            raise errors.LadyError(errors.JOB_NOT_FOUND, f"任务 {job_id} 不存在")
        if job.status not in TERMINAL and self.clock() > job.expires:
            self._set(job, "expired")
        return job

    def _set(self, job: Job, status: str) -> None:
        job.status = status
        job.history.append((self.clock(), status))

    def get(self, job_id: str) -> Job:
        with self._lock:
            return self._get_locked(job_id)

    def transition(self, job_id: str, from_status: str | set[str], to_status: str) -> Job:
        """Atomic compare-and-set. Guarantees a second send_qq_voice(job_id) can never re-send."""
        allowed = {from_status} if isinstance(from_status, str) else from_status
        with self._lock:
            job = self._get_locked(job_id)
            if job.status == "expired":
                raise errors.LadyError(errors.JOB_EXPIRED, f"任务 {job_id} 已过期，请重新 prepare")
            if job.status not in allowed:
                raise errors.LadyError(
                    errors.INVALID_INPUT,
                    f"任务 {job_id} 当前状态为 {job.status}，不能变为 {to_status}（一次性任务，不会重复发送）",
                    job_status=job.status,
                )
            self._set(job, to_status)
            return job

    def finish(self, job_id: str, status: str, **data) -> Job:
        with self._lock:
            job = self._jobs[job_id]
            job.data.update(data)
            self._set(job, status)
            return job

    def cancel(self, job_id: str) -> Job:
        return self.transition(job_id, {"prepared", "awaiting_approval"}, "cancelled")

    def active(self) -> list[dict]:
        with self._lock:
            return [j.public() for j in self._jobs.values() if j.status not in TERMINAL]

    def purge(self, older_than_s: float = 3600) -> None:
        cutoff = self.clock() - older_than_s
        with self._lock:
            for jid in [j.id for j in self._jobs.values() if j.status in TERMINAL and j.created < cutoff]:
                del self._jobs[jid]


class SerialWorker:
    """Audio tasks (synthesis/playback/recording) run one at a time; others wait briefly then get BUSY."""

    def __init__(self, wait_s: float = 120):
        self.wait_s = wait_s
        self._lock = threading.Lock()
        self.current: str | None = None

    @contextmanager
    def run(self, label: str, wait_s: float | None = None):
        if not self._lock.acquire(timeout=self.wait_s if wait_s is None else wait_s):
            raise errors.LadyError(errors.BUSY, f"正在执行其他语音任务（{self.current}），请稍后再试")
        self.current = label
        try:
            yield
        finally:
            self.current = None
            self._lock.release()

    @property
    def busy(self) -> bool:
        return self._lock.locked()

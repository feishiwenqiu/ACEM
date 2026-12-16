import threading

import pytest

from claude_lady import errors
from claude_lady.jobs import JobStore, SerialWorker


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def test_job_one_shot_transition():
    js = JobStore(ttl_s=60)
    j = js.create("qq_voice", group="g")
    js.transition(j.id, "prepared", "awaiting_approval")
    with pytest.raises(errors.LadyError):
        js.transition(j.id, "prepared", "awaiting_approval")


def test_concurrent_claims_only_one_wins():
    js = JobStore(ttl_s=60)
    j = js.create("qq_voice")
    wins, barrier = [], threading.Barrier(8)

    def claim():
        barrier.wait()
        try:
            js.transition(j.id, "prepared", "awaiting_approval")
            wins.append(1)
        except errors.LadyError:
            pass

    ts = [threading.Thread(target=claim) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert len(wins) == 1


def test_job_expires():
    clk = Clock()
    js = JobStore(ttl_s=10, clock=clk)
    j = js.create("qq_voice")
    clk.t += 11
    with pytest.raises(errors.LadyError) as e:
        js.transition(j.id, "prepared", "awaiting_approval")
    assert e.value.code == errors.JOB_EXPIRED
    assert js.get(j.id).status == "expired"


def test_unknown_job():
    with pytest.raises(errors.LadyError) as e:
        JobStore().get("nope")
    assert e.value.code == errors.JOB_NOT_FOUND


def test_cancel_then_cannot_send():
    js = JobStore()
    j = js.create("qq_voice")
    js.cancel(j.id)
    with pytest.raises(errors.LadyError):
        js.transition(j.id, "prepared", "awaiting_approval")
    assert js.active() == []


def test_serial_worker_busy():
    sw = SerialWorker(wait_s=0.05)
    with sw.run("a"):
        assert sw.busy and sw.current == "a"
        with pytest.raises(errors.LadyError) as e:
            with sw.run("b"):
                pass
        assert e.value.code == errors.BUSY
    assert not sw.busy

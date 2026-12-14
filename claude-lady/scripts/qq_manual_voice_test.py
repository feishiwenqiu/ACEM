"""Spec §5.4: the OWNER records one voice message by hand in the test group, with the Lady's audio on the cable.

    .venv\\Scripts\\python.exe scripts\\qq_manual_voice_test.py "测试群A" [wav]

You do the QQ part (click 「语音消息」, hold Space, release, send if QQ asks). This script only:
  * counts down, then plays the WAV into the virtual cable (QQ's microphone must be CABLE Output);
  * meanwhile watches the group window's input area and voice-duration labels (see qq_ptt_observe.py) and logs
    what changes, so the automated flow can later confirm "recording started" and "voice bubble appeared".
It never clicks or presses keys in QQ.
"""

from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

from qq_ptt_observe import find_group_window, snapshot  # noqa: E402

from claude_lady.audio import router  # noqa: E402
from claude_lady.config import load_config  # noqa: E402

LOG = []


def log(msg: str, t0: float) -> None:
    line = f"[{time.time() - t0:5.1f}] {msg}"
    LOG.append(line)
    print(line, flush=True)


def watch(group: str, t0: float, stop: threading.Event) -> None:
    import comtypes

    comtypes.CoInitialize()
    w = find_group_window(group)
    prev = None
    while not stop.is_set():
        try:
            snap = snapshot(w)
        except Exception as e:  # noqa: BLE001
            log(f"probe error {e}", t0)
            time.sleep(0.3)
            continue
        if prev is None:
            log(f"输入区初始 {sorted(snap[0])}；列表条目 {snap[2]}；语音标签 {snap[1][-3:]}", t0)
        else:
            for x in sorted(snap[0] - prev[0]):
                log(f"+ 输入区 {x}", t0)
            for x in sorted(prev[0] - snap[0]):
                log(f"- 输入区 {x}", t0)
            if snap[2] != prev[2]:
                log(f"消息列表条目 {prev[2]} -> {snap[2]}", t0)
            if snap[1] != prev[1]:
                log(f"语音标签 {snap[1][-3:]}", t0)
        prev = snap
        time.sleep(0.12)


def beep(cfg, n: int) -> None:
    """Audible cue on the owner's speakers (never on the cable)."""
    import numpy as np

    sr = 48000
    t = np.arange(int(sr * 0.15)) / sr
    tone = (0.25 * np.sin(2 * np.pi * 880 * t)).astype(np.float32)
    gap = np.zeros(int(sr * 0.12), np.float32)
    sig = np.concatenate([np.concatenate([tone, gap]) for _ in range(n)])
    router.Player().play(sig, sr, cfg.audio.speakers)


def main() -> int:
    group = sys.argv[1]
    wav = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data/outputs/qq_manual_test.wav"
    cfg = load_config()
    t0 = time.time()
    stop = threading.Event()
    th = threading.Thread(target=watch, args=(group, t0, stop), daemon=True)
    th.start()
    print("\n请先在「%s」窗口点「语音消息」。倒数结束时按住空格，听到/看到播放结束后再松开。\n" % group)
    for i in range(15, 0, -1):
        print(f"  {i} …", flush=True)
        time.sleep(1)
    beep(cfg, 1)
    log(">>> 嘀（一声）：现在按住空格", t0)
    time.sleep(1.5)  # give QQ a moment to start recording before the first syllable
    log(">>> 开始向虚拟线播放", t0)
    pb = router.Player().play_file(wav, cfg.audio.virtual_cable)
    time.sleep(0.6)
    log(f">>> 播放结束（{pb.played_s:.2f}s / {pb.duration_s:.2f}s）。嘀嘀（两声）：松开空格", t0)
    beep(cfg, 2)
    time.sleep(12)
    stop.set()
    th.join(timeout=3)
    out = ROOT / "data/logs/qq_manual_voice_test.log"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(LOG), encoding="utf-8")
    print(f"\n日志：{out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

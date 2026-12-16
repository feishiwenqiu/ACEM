"""Observe QQ's push-to-talk voice flow while the OWNER records one message by hand (spec §5.4).

    .venv\\Scripts\\python.exe scripts\\qq_ptt_observe.py "测试群A" 45

Polls the named group window for N seconds and prints what changes. Clicks and types nothing.
Privacy: it logs only (a) control names/types inside the input area below the message list and (b) in the message
list, only how many items there are plus labels that look like a voice duration (e.g. 5" / 0:05) or contain 「语音」.
No message text or member names are printed.
"""

from __future__ import annotations

import re
import sys
import time
import warnings

warnings.filterwarnings("ignore", category=SyntaxWarning)
sys.path.insert(0, __file__.rsplit("\\", 1)[0])
from qq_voice_panel import find_group_window  # noqa: E402

DURATION = re.compile(r"^\s*\d{1,3}\s*(\"|″|”|''|秒)\s*$|^\s*\d{1,2}:\d{2}\s*$")


def snapshot(w):
    lst = [d for d in w.descendants() if d.window_text() == "消息列表"]
    lr = lst[0].rectangle() if lst else None
    bottom = lr.bottom if lr else 10**9
    input_area, voice_labels = set(), []
    items = len(lst[0].children()) if lst else -1
    for d in w.descendants():
        n = d.window_text().strip()
        ct = d.element_info.control_type
        r = d.rectangle()
        if r.top >= bottom - 2 and n and len(n) <= 30:
            input_area.add(f"{ct}:{n}")
        elif lr and lr.top <= r.top < bottom:
            if n and (DURATION.match(n) or "语音" in n) and len(n) <= 12:
                voice_labels.append(f"{ct}:{n}@y{r.top}")
    return input_area, voice_labels, items


def main() -> int:
    group, secs = sys.argv[1], float(sys.argv[2] if len(sys.argv) > 2 else 45)
    w = find_group_window(group)
    prev = None
    t0 = time.time()
    print(f"观察「{group}」{secs:.0f} 秒，请现在开始：点「语音消息」→ 按住空格说话 → 松开 → （如需）发送")
    while time.time() - t0 < secs:
        try:
            snap = snapshot(w)
        except Exception as e:  # noqa: BLE001
            print(f"[{time.time()-t0:5.1f}] probe error {e}")
            time.sleep(0.5)
            continue
        if prev is not None:
            ia, vl, n = snap
            pia, pvl, pn = prev
            for x in sorted(ia - pia):
                print(f"[{time.time()-t0:5.1f}] + 输入区 {x}")
            for x in sorted(pia - ia):
                print(f"[{time.time()-t0:5.1f}] - 输入区 {x}")
            if n != pn:
                print(f"[{time.time()-t0:5.1f}] 消息列表条目 {pn} -> {n}")
            if vl != pvl:
                print(f"[{time.time()-t0:5.1f}] 语音标签 {vl[-3:]}")
        else:
            print(f"[  0.0] 输入区初始 {sorted(snap[0])}；列表条目 {snap[2]}；语音标签 {snap[1][-3:]}")
        prev = snap
        time.sleep(0.15)
    return 0


if __name__ == "__main__":
    sys.exit(main())

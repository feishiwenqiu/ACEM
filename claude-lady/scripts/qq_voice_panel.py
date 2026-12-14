"""Read-mostly probe of QQ's voice-message panel in ONE named group window (spec §5.1 / §5.5).

    .venv\\Scripts\\python.exe scripts\\qq_voice_panel.py "测试群A"            # list controls + rects only
    .venv\\Scripts\\python.exe scripts\\qq_voice_panel.py "测试群A" --open     # also invoke 「语音消息」 once

`--open` presses only the button whose accessible name is exactly 「语音消息」 inside the window whose title is
exactly the given group name, then lists the controls that appeared. It never presses send/发送 and prints control
names + rectangles only (no message text).
"""

from __future__ import annotations

import sys
import time
import warnings

warnings.filterwarnings("ignore", category=SyntaxWarning)


def find_group_window(group: str):
    import psutil
    from pywinauto import Desktop

    pids = {p.pid for p in psutil.process_iter(["name"]) if (p.info["name"] or "").lower() == "qq.exe"}
    desk = Desktop(backend="uia")
    desk.windows()
    time.sleep(1.0)
    wins = [w for w in desk.windows() if w.process_id() in pids and w.window_text() == group]
    if len(wins) != 1:
        raise SystemExit(f"需要恰好一个标题为「{group}」的 QQ 窗口，找到 {len(wins)} 个")
    return wins[0]


def controls(w):
    out = []
    for d in w.descendants():
        ct = d.element_info.control_type
        # Group/Pane/Text are skipped: inside the message list they carry member names and message text.
        if ct in ("Button", "MenuItem", "SplitButton", "CheckBox", "Slider", "ProgressBar", "ComboBox"):
            n = d.window_text().strip()
            if n and len(n) <= 24:
                out.append((ct, n, d.rectangle(), d.element_info.automation_id))
    return out


def main() -> int:
    group = sys.argv[1]
    w = find_group_window(group)
    print("窗口", w.window_text(), w.rectangle())
    before = controls(w)
    names_before = {(c[0], c[1]) for c in before}
    for ct, n, r, aid in before:
        print(f"  {ct:10} {n!r:28} {r} id={aid!r}")
    if "--open" in sys.argv:
        btn = [d for d in w.descendants(control_type="Button") if d.window_text() == "语音消息"]
        if len(btn) != 1:
            raise SystemExit(f"「语音消息」按钮数量 = {len(btn)}，停止")
        print("\n>>> invoke 语音消息", btn[0].rectangle())
        try:
            btn[0].invoke()
        except Exception:  # noqa: BLE001
            btn[0].click_input()  # still element-based: clicks the centre of that control's own rectangle
        time.sleep(1.5)
        after = controls(w)
        print("\n新出现的控件：")
        for ct, n, r, aid in after:
            if (ct, n) not in names_before:
                print(f"  {ct:10} {n!r:28} {r} id={aid!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

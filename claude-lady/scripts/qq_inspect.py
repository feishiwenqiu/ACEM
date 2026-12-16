"""Read-only QQ capability probe for Slice 3 (spec §5.1).

Lists visible QQ windows and the *names of their buttons/menu items only* — never message text, Edit contents or
chat history — and flags anything that looks like a voice-message entry. Clicks nothing.

    .venv\\Scripts\\python.exe scripts\\qq_inspect.py            # all visible QQ windows
    .venv\\Scripts\\python.exe scripts\\qq_inspect.py --json
"""

from __future__ import annotations

import json
import sys
import time
import warnings

warnings.filterwarnings("ignore", category=SyntaxWarning)

VOICE_WORDS = ("语音", "录音", "按住", "麦克风", "voice", "record")
NOT_VOICE = ("语音通话", "语音输入文字", "视频通话")  # calls and speech-to-text are not voice messages
CONTROL_TYPES = ("Button", "MenuItem", "SplitButton")


def qq_windows():
    import psutil
    from pywinauto import Desktop

    pids = {p.pid for p in psutil.process_iter(["name"]) if (p.info["name"] or "").lower() == "qq.exe"}
    desk = Desktop(backend="uia")
    desk.windows()  # QQNT (Electron) builds its accessibility tree lazily: the first query wakes it up
    time.sleep(1.5)
    return [w for w in desk.windows() if w.process_id() in pids and w.is_visible()]


def inspect() -> dict:
    report = {"windows": [], "voice_entry_candidates": []}
    for w in qq_windows():
        names = []
        for ct in CONTROL_TYPES:
            try:
                names += [d.window_text().strip() for d in w.descendants(control_type=ct)]
            except Exception:  # noqa: BLE001
                pass
        names = sorted({n[:20] for n in names if n})
        cands = [n for n in names if any(k in n.lower() for k in VOICE_WORDS) and n not in NOT_VOICE]
        report["windows"].append({"title": w.window_text()[:40], "controls": names, "voice_candidates": cands})
        report["voice_entry_candidates"] += cands
    return report


def main() -> int:
    r = inspect()
    if "--json" in sys.argv:
        print(json.dumps(r, ensure_ascii=False, indent=2))
    else:
        if not r["windows"]:
            print("没有可见的 QQ 窗口（主窗口可能缩在托盘里）")
        for w in r["windows"]:
            print(f"窗口「{w['title']}」：{len(w['controls'])} 个按钮/菜单项")
            print("  " + "、".join(w["controls"]))
            print("  可能的语音消息入口：" + ("、".join(w["voice_candidates"]) or "无"))
    return 0 if r["voice_entry_candidates"] else 1


if __name__ == "__main__":
    sys.exit(main())

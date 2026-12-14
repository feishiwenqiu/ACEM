"""Dry run of the native push-to-talk flow that ALWAYS cancels: focus the group window, open the voice panel, hold
Space, confirm QQ is recording, then click 「取消发送」 (by UIA) BEFORE releasing Space. Nothing is sent.

    .venv\\Scripts\\python.exe scripts\\qq_ptt_dryrun.py "测试群A" [strategy]

strategy: reopen (default) = 「退出」 then real click on 「语音消息」; front = only bring window to front.
Prints foreground/focus diagnostics so a failure can be explained.
"""

from __future__ import annotations

import sys
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from claude_lady.qq.windows_ui import QQUiDriver  # noqa: E402


def focused_name() -> str:
    try:
        from pywinauto.uia_defines import IUIA

        el = IUIA().iuia.GetFocusedElement()
        return f"{el.CurrentControlType}:{el.CurrentName[:30]!r}"
    except Exception as e:  # noqa: BLE001
        return f"? {e}"


def main() -> int:
    group = sys.argv[1]
    strategy = sys.argv[2] if len(sys.argv) > 2 else "reopen"
    ui = QQUiDriver()
    ui.attach(group)
    st = ui.state()
    print(f"before: panel={st.panel_open} rec={st.recording} labels={st.voice_labels} fg={ui.is_foreground()} focus={focused_name()}")
    labels0 = st.voice_labels
    print("bring_to_front:", ui.bring_to_front(), "focus:", focused_name())
    if strategy == "reopen":
        if st.panel_open:
            ui.invoke("退出")
            time.sleep(0.6)
        b = [d for d in ui.win.descendants(control_type="Button") if d.window_text() == "语音消息"]
        print("语音消息 buttons:", len(b))
        b[0].click_input()
        time.sleep(0.8)
    st = ui.state()
    print(f"ready: panel={st.panel_open} fg={ui.is_foreground()} title_ok={ui.title_ok(group)} focus={focused_name()}")
    if not (st.panel_open and ui.is_foreground() and ui.title_ok(group)):
        print("NOT READY — no key pressed")
        return 2
    ui.space(True)
    t0 = time.time()
    rec = False
    while time.time() - t0 < 2.5:
        if ui.state().recording:
            rec = True
            break
        time.sleep(0.1)
    print(f"recording started: {rec} after {time.time()-t0:.2f}s")
    if rec:
        if len(sys.argv) > 4:  # play a WAV into the cable while QQ records (still cancelled afterwards)
            from claude_lady.audio import router
            from claude_lady.config import load_config

            pb = router.Player().play_file(Path(sys.argv[4]), load_config().audio.virtual_cable)
            print(f"played into cable: {pb.played_s:.2f}s completed={pb.completed} on {pb.device}")
        time.sleep(float(sys.argv[3]) if len(sys.argv) > 3 else 1.0)
        print("invoke 取消发送:", ui.invoke("取消发送"))
        time.sleep(0.3)
    ui.space(False)
    time.sleep(2.0)
    st = ui.state()
    print(f"after: panel={st.panel_open} rec={st.recording} labels={st.voice_labels} (before {labels0})")
    print("NOTHING SENT" if st.voice_labels == labels0 else "WARNING: voice labels changed")
    return 0 if rec and st.voice_labels == labels0 else 1


if __name__ == "__main__":
    sys.exit(main())

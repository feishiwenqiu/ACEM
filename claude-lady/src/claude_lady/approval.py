"""Local approval window for QQ sends.

Runs as a separate process (Tk must own its main thread and must never touch the MCP stdio channel).
The window is independent of any chat content: it shows the exact target group, the exact spoken text,
duration and voice label, with preview / send / cancel. No decision within the timeout = not sent.

    python -m claude_lady.approval <payload.json>   -> prints {"decision": "send"|"cancel"|"timeout"}
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from . import errors


def request_approval(payload: dict, timeout_s: float, python_exe: str | None = None) -> str:
    """Show the window and block until the user decides. Returns send|cancel|timeout."""
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump({**payload, "timeout_s": timeout_s}, f, ensure_ascii=False)
        pfile = f.name
    try:
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        r = subprocess.run(
            [python_exe or sys.executable, "-m", "claude_lady.approval", pfile],
            capture_output=True, text=True, encoding="utf-8", timeout=timeout_s + 30,
            stdin=subprocess.DEVNULL, creationflags=flags,
        )
        for line in reversed(r.stdout.strip().splitlines()):
            try:
                d = json.loads(line).get("decision")
                if d in ("send", "cancel", "timeout"):
                    return d
            except json.JSONDecodeError:
                continue
        raise errors.LadyError(errors.APPROVAL_REQUIRED, f"确认窗口异常退出：{r.stderr[-500:]}")
    except subprocess.TimeoutExpired:
        return "timeout"
    finally:
        Path(pfile).unlink(missing_ok=True)


def _window(p: dict) -> str:
    import tkinter as tk
    from tkinter import font as tkfont

    decision = {"v": "timeout"}
    root = tk.Tk()
    root.title("Claude 大小姐 · 发送确认")
    root.attributes("-topmost", True)
    root.resizable(False, False)
    base = tkfont.nametofont("TkDefaultFont")
    base.configure(family="Microsoft YaHei UI", size=10)
    big = ("Microsoft YaHei UI", 12, "bold")

    frm = tk.Frame(root, padx=18, pady=14)
    frm.pack()
    tk.Label(frm, text="即将向以下 QQ 群发送语音", font=big).grid(row=0, column=0, columnspan=3, sticky="w")
    rows = [
        ("目标群", p["group"]),
        ("时长", f"{p['duration_s']:.1f} 秒"),
        ("声线", p["voice"] + ("（临时音色）" if p.get("temporary_voice") else "")),
        ("方式", p.get("method", "QQ 原生语音")),
        ("任务", p["job_id"]),
    ]
    for i, (k, v) in enumerate(rows, start=1):
        tk.Label(frm, text=k + "：", fg="#555").grid(row=i, column=0, sticky="ne", pady=2)
        tk.Label(frm, text=v, font=big if k == "目标群" else None, fg="#8a1c1c" if k == "目标群" else None,
                 wraplength=420, justify="left").grid(row=i, column=1, columnspan=2, sticky="w", pady=2)
    r = len(rows) + 1
    tk.Label(frm, text="朗读文本：", fg="#555").grid(row=r, column=0, sticky="ne", pady=2)
    txt = tk.Text(frm, width=52, height=5, wrap="word", relief="solid", bd=1)
    txt.insert("1.0", p["text"])
    txt.configure(state="disabled")
    txt.grid(row=r, column=1, columnspan=2, pady=4)

    status = tk.StringVar(value="")
    tk.Label(frm, textvariable=status, fg="#666").grid(row=r + 1, column=0, columnspan=3, sticky="w")

    def preview():
        def run():
            try:
                from .audio.router import Player

                status.set("试听中…")
                Player().play_file(Path(p["audio_path"]), p.get("preview_device", ""))
                status.set("试听结束")
            except Exception as e:  # noqa: BLE001
                status.set(f"试听失败：{e}")

        threading.Thread(target=run, daemon=True).start()

    def decide(v):
        decision["v"] = v
        root.destroy()

    btns = tk.Frame(frm)
    btns.grid(row=r + 2, column=0, columnspan=3, pady=(10, 0), sticky="e")
    tk.Button(btns, text="试听", width=10, command=preview).pack(side="left", padx=4)
    tk.Button(btns, text="取消", width=10, command=lambda: decide("cancel")).pack(side="left", padx=4)
    send_btn = tk.Button(btns, text="确认发送", width=12, bg="#8a1c1c", fg="white", state="disabled",
                         command=lambda: decide("send"))
    send_btn.pack(side="left", padx=4)
    # Short arming delay so a stray click/keypress can't approve instantly.
    root.after(1500, lambda: send_btn.configure(state="normal"))

    remaining = {"s": int(p.get("timeout_s", 120))}

    def tick():
        remaining["s"] -= 1
        if remaining["s"] <= 0:
            decide("timeout")
            return
        root.title(f"Claude 大小姐 · 发送确认（{remaining['s']}s 后自动取消）")
        root.after(1000, tick)

    root.protocol("WM_DELETE_WINDOW", lambda: decide("cancel"))
    root.bind("<Escape>", lambda _e: decide("cancel"))
    root.after(1000, tick)
    root.lift()
    root.focus_force()
    root.after(150, lambda: _announce(root))
    root.mainloop()
    return decision["v"]


def _announce(root) -> None:
    """Make the window hard to miss: chime, flash the taskbar button, and ask for the foreground."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        import winsound

        winsound.MessageBeep(0x30)  # MB_ICONEXCLAMATION
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id()) or root.winfo_id()

        class FLASHWINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("hwnd", ctypes.c_void_p), ("dwFlags", ctypes.c_uint),
                        ("uCount", ctypes.c_uint), ("dwTimeout", ctypes.c_uint)]

        fi = FLASHWINFO(ctypes.sizeof(FLASHWINFO), hwnd, 0x3 | 0xC, 0, 0)  # FLASHW_ALL | FLASHW_TIMERNOFG
        ctypes.windll.user32.FlashWindowEx(ctypes.byref(fi))
        ctypes.windll.user32.SetForegroundWindow(hwnd)
    except Exception:  # noqa: BLE001
        pass


if __name__ == "__main__":
    payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    print(json.dumps({"decision": _window(payload)}))

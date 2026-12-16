"""Claude 大小姐 · 本地控制台 — small window: status, speaker selection, test speech, stop.
Talks to the running MCP server (started by Claude Desktop) via its loopback control endpoint.

    .venv\\Scripts\\pythonw.exe -m claude_lady.console
"""

from __future__ import annotations

import json
import queue
import threading
import tkinter as tk
import urllib.request
from tkinter import ttk

from .config import load_config


class Client:
    def __init__(self):
        self.cfg = load_config()

    def _conn(self):
        info = json.loads((self.cfg.data_dir / "control.json").read_text(encoding="utf-8"))
        return f"http://127.0.0.1:{info['port']}", info["token"]

    def req(self, method, path, body=None, timeout=5):
        base, token = self._conn()
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(base + path, data=data, method=method,
                                   headers={"X-Lady-Token": token, "Content-Type": "application/json"})
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))


def main():
    c = Client()
    root = tk.Tk()
    root.title("Claude 大小姐 · 控制台")
    root.geometry("560x430")
    f = ttk.Frame(root, padding=12)
    f.pack(fill="both", expand=True)

    status = tk.StringVar(value="连接中…")
    ttk.Label(f, textvariable=status, justify="left", wraplength=530).grid(row=0, column=0, columnspan=3, sticky="w")

    ttk.Label(f, text="试听输出设备：").grid(row=1, column=0, sticky="w", pady=(10, 0))
    dev = ttk.Combobox(f, width=48, state="readonly")
    dev.grid(row=1, column=1, columnspan=2, sticky="w", pady=(10, 0))

    ttk.Label(f, text="试听文本：").grid(row=2, column=0, sticky="nw", pady=6)
    txt = tk.Text(f, width=52, height=4, wrap="word")
    txt.insert("1.0", "主人，我在这里。今天也请多多指教。")
    txt.grid(row=2, column=1, columnspan=2, sticky="w", pady=6)
    ttk.Label(f, text="情绪：").grid(row=3, column=0, sticky="w")
    emo = ttk.Combobox(f, values=["composed", "pleased", "concerned", "surprised", "cold", "serious"], width=14, state="readonly")
    emo.set("composed")
    emo.grid(row=3, column=1, sticky="w")

    msg = tk.StringVar(value="")
    ttk.Label(f, textvariable=msg, foreground="#555", wraplength=530).grid(row=5, column=0, columnspan=3, sticky="w", pady=8)

    ui_q: queue.Queue = queue.Queue()  # Tk is not thread-safe: workers enqueue, the main loop applies

    def setv(var, value):
        ui_q.put((var, value))

    def pump():
        while not ui_q.empty():
            var, value = ui_q.get_nowait()
            if callable(var):
                var(value)
            else:
                var.set(value)
        root.after(100, pump)

    def bg(fn):
        threading.Thread(target=fn, daemon=True).start()

    def speak():
        body = {"text": txt.get("1.0", "end").strip(), "emotion": emo.get()}  # read widgets on the main thread

        def run():
            setv(msg, "合成并播放中…")
            try:
                r = c.req("POST", "/speak", body, timeout=600)
                setv(msg, f"{r['status']}：{r['message']}" + (f"（{r.get('duration_s')}s，合成 {r.get('elapsed_s')}s）" if r.get("duration_s") else ""))
            except Exception as e:  # noqa: BLE001
                setv(msg, f"失败：{e}")
        bg(run)

    def stop():
        bg(lambda: setv(msg, c.req("POST", "/stop", {})["message"]))

    def choose(_e=None):
        name = "" if dev.get().startswith("(系统默认)") else dev.get().split(" | ")[0]
        bg(lambda: setv(msg, c.req("POST", "/device", {"output": "speakers", "name": name})["message"]))

    dev.bind("<<ComboboxSelected>>", choose)
    b = ttk.Frame(f)
    b.grid(row=4, column=1, columnspan=2, sticky="w", pady=6)
    ttk.Button(b, text="试听", command=speak).pack(side="left", padx=(0, 8))
    ttk.Button(b, text="停止", command=stop).pack(side="left")

    def apply_devices(d):
        names = ["(系统默认)"] + sorted({f"{x['name']} | {x['host_api']}" for x in d["devices"]})
        dev["values"] = names
        cur = d["configured"]["speakers"]
        dev.set(next((n for n in names if cur != "(系统默认)" and n.startswith(cur)), names[0]))

    def load_devices():
        def run():
            try:
                setv(apply_devices, c.req("GET", "/devices"))
            except Exception as e:  # noqa: BLE001
                setv(msg, f"无法连接 MCP 服务（Claude Desktop 是否已启动并加载 claude-lady？）：{e}")
        bg(run)

    def refresh():
        def run():
            try:
                s = c.req("GET", "/status")
                t = s["tts"]
                vram = f"，显存 {t.get('vram_allocated_mb')} MB" if t.get("vram_allocated_mb") is not None else ""
                q = s["qq"]
                setv(status, 
                    f"语音引擎：{t.get('state')} · {t.get('device', '-')}{vram}\n"
                    f"声线：{t.get('voice_version')}{'（临时音色）' if t.get('temporary_voice') else ''}\n"
                    f"当前任务：{s.get('current_task') or '无'} · 正在播放：{s.get('playing') or '无'}\n"
                    f"QQ：{'可用' if q.get('available') else '不可用'}（{q.get('reason', '')}）· "
                    f"发送开关：{'开' if q.get('send_enabled') else '关'} · 待确认任务：{len(s.get('active_jobs', []))}")
            except Exception as e:  # noqa: BLE001
                setv(status, f"未连接：{e}")
        bg(run)
        root.after(3000, refresh)

    root.after(50, pump)
    root.after(100, load_devices)
    root.after(200, refresh)
    root.mainloop()


if __name__ == "__main__":
    main()

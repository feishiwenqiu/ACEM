"""Slice 1 end-to-end check with the REAL engine: three consecutive speak() calls, a stop mid-playback,
error cases, and worker unload. Prints one JSON line per step. Plays audio on the configured speakers.

    .venv\\Scripts\\python.exe scripts\\slice1_e2e.py
"""

import json
import threading
import time

from claude_lady import errors
from claude_lady.config import load_config
from claude_lady.service import LadyService


def show(step, r):
    keep = {k: r.get(k) for k in ("status", "code", "message", "duration_s", "elapsed_s", "rtf", "engine",
                                   "voice_version", "temporary_voice", "path")}
    if "playback" in r:
        keep["playback"] = r["playback"]
    print(json.dumps({"step": step, **keep}, ensure_ascii=False), flush=True)


def call(fn, *a):
    try:
        return fn(*a)
    except errors.LadyError as e:
        return e.to_result()


cfg = load_config()
svc = LadyService(cfg)
s = svc.persona.samples
t0 = time.perf_counter()
show("speak_1_intro", call(svc.speak, s["introduction"], "composed"))
show("speak_2_report", call(svc.speak, s["dev_report"], "pleased"))
show("speak_3_advice", call(svc.speak, s["polite_advice"], "concerned"))

# stop mid-playback
res = {}
th = threading.Thread(target=lambda: res.update(r=call(svc.speak, "诸位，这是一段用于测试停止功能的较长语音，播放开始后不久就会被主人叫停。", "composed")))
th.start()
while svc.player.current is None and th.is_alive():
    time.sleep(0.05)
time.sleep(1.0)
show("stop_audio", svc.stop_audio())
th.join()
show("speak_4_stopped", res["r"])

show("empty_text", call(svc.speak, "   "))
show("bad_emotion", call(svc.speak, "你好。", "angry"))
svc.cfg.audio.speakers = "No Such Device"
show("missing_device", call(svc.speak, "你好。"))
svc.cfg.audio.speakers = ""
print(json.dumps({"step": "status", "tts": svc.engine.status()}, ensure_ascii=False))
svc.engine.unload()
print(json.dumps({"step": "unloaded", "state": svc.engine.status()["state"], "total_s": round(time.perf_counter() - t0, 1)}))

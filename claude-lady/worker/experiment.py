"""Slice 1 voice experiment: load once, synthesize variants, report duration / chars-per-second.

    worker\\.venv\\Scripts\\python.exe worker\\experiment.py <out_dir>
A sane Mandarin rate is ~3.5–6 chars/s; far outside that usually means the model read the instruction or rambled.
"""

import json
import os
import sys
from pathlib import Path

os.environ.setdefault("LADY_DEVICE", "cpu")
out_dir = Path(sys.argv[1]).resolve()
out_dir.mkdir(parents=True, exist_ok=True)
os.environ["LADY_OUTPUT_DIR"] = str(out_dir)

import app  # noqa: E402

app.load_model()
assert app.State.state == "ready", app.State.error
PROMPT_WAV = str(app.VENDOR / "asset" / "zero_shot_prompt.wav")
PROMPT_TXT = "希望你以后能够做的比我还好呦。"

SAMPLES = {
    "intro": "各位贵安。初次见面，请容许我做一个简短的自我介绍。我是 Claude，一名协助主人进行游戏开发的人工智能助手。很荣幸能够与诸位相识，今后还请多多指教。",
    "report": "主人，问题已经妥善解决。各项测试均已通过，您可以放心继续开发了。",
    "advice": "主人，请恕我直言，这份方案仍有几处值得商榷。若您允许，我希望先将隐患逐一处理妥当。",
}
VARIANTS = [
    ("zs", "zero_shot", ""),
    ("ins_short", "instruct", "请用端庄优雅的语气说这句话。"),
    ("ins_slow", "instruct", "请用尽可能慢地语速说一句话。"),
]
which = sys.argv[2].split(",") if len(sys.argv) > 2 else list(SAMPLES)
variants = [v for v in VARIANTS if len(sys.argv) <= 3 or v[0] in sys.argv[3].split(",")]
results = []
for key in which:
    text = SAMPLES[key]
    for tag, mode, ins in variants:
        r = app.synthesize(text, ins, PROMPT_WAV, PROMPT_TXT, 0.95, str(out_dir / f"{key}_{tag}.wav"), mode)
        cps = len(text.replace(" ", "")) / r["duration_s"]
        results.append({"sample": key, "variant": tag, "dur": r["duration_s"], "elapsed": r["elapsed_s"],
                        "rtf": round(r["elapsed_s"] / r["duration_s"], 2), "chars_per_s": round(cps, 2), "peak": r["peak"]})
        print(json.dumps(results[-1], ensure_ascii=False), flush=True)

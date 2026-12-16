"""Generate audition samples through the PRODUCTION path (LadyService.generate_voice → worker), for both modes:
  A = instruct (persona base_style + emotion text, exactly what speak() uses)
  B = zero_shot (pure reference-voice cloning)
Writes data/outputs/audition_v2/*.wav and manifest.json {file: {text, mode, emotion, peak, clamped_samples, ...}}.

    .venv\\Scripts\\python.exe scripts\\audition.py
"""

import json
import shutil

from claude_lady.config import load_config
from claude_lady.service import LadyService

cfg = load_config()
svc = LadyService(cfg)
s = svc.persona.samples
plan = [("1_自我介绍", s["introduction"], "composed"), ("2_开发报告", s["dev_report"], "pleased"),
        ("3_礼貌建议", s["polite_advice"], "concerned")]
out = cfg.outputs_dir / "audition_v2"
out.mkdir(exist_ok=True)
manifest = {}
for mode, tag in (("instruct", "A_人格风格指令"), ("zero_shot", "B_纯音色复刻")):
    cfg.tts.mode = mode
    for name, text, emo in plan:
        r = svc.generate_voice(text, emo)
        dst = out / f"{name}_{tag}.wav"
        shutil.copy2(r["path"], dst)
        manifest[dst.name] = {k: r.get(k) for k in ("text", "emotion", "duration_s", "elapsed_s", "rtf", "peak",
                                                       "clamped_samples", "engine", "voice_version")} | {"mode": mode}
        print(json.dumps({"file": dst.name, **manifest[dst.name]}, ensure_ascii=False), flush=True)
(out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
svc.engine.unload()

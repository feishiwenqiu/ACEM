"""Send ONE voice message through the production flow (whitelist → synthesis → local approval window → native QQ).

    .venv\\Scripts\\python.exe scripts\\qq_send.py "<group>" [text] [emotion]

Text defaults to the persona's introduction sample. The owner must click 「确认发送」 in the approval window; the
group must be in qq.group_whitelist and its chat window open on its own.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from claude_lady import errors  # noqa: E402
from claude_lady.config import load_config  # noqa: E402
from claude_lady.service import LadyService  # noqa: E402


def main() -> int:
    group = sys.argv[1]
    cfg = load_config()
    svc = LadyService(cfg)
    text = sys.argv[2] if len(sys.argv) > 2 else svc.persona.samples["introduction"]
    emotion = sys.argv[3] if len(sys.argv) > 3 else "composed"
    try:
        try:
            p = svc.prepare_qq_voice(group, text, emotion)
            print("prepared:", json.dumps({k: p[k] for k in ("job_id", "group", "preview_text", "duration_s")},
                                          ensure_ascii=False), flush=True)
            r = svc.send_qq_voice(p["job_id"])
        except errors.LadyError as e:
            r = e.to_result()
    finally:
        svc.engine.kill()
    print("result:", json.dumps({k: v for k, v in r.items() if k != "qq"}, ensure_ascii=False))
    return 0 if r.get("status") == "sent" else 1


if __name__ == "__main__":
    sys.exit(main())

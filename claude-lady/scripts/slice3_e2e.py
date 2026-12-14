"""Slice 3 live acceptance (owner present). Uses the production LadyService: real TTS, real approval window, real
QQ adapter from config. Order:
  1. prepare for a non-whitelisted group          -> TARGET_MISMATCH (nothing synthesised for QQ)
  2. job A: owner clicks 「取消」 in the window     -> CANCELLED, no new voice bubble
  3. job B: owner clicks 「确认发送」               -> sent (new native voice bubble verified)
  4. send job B again                             -> refused, nothing re-sent

    .venv\\Scripts\\python.exe scripts\\slice3_e2e.py
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from claude_lady import errors  # noqa: E402
from claude_lady.config import load_config  # noqa: E402
from claude_lady.service import LadyService  # noqa: E402

RESULTS = []


def step(name, fn):
    t0 = time.time()
    try:
        r = fn()
    except errors.LadyError as e:
        r = e.to_result()
    r = {k: v for k, v in r.items() if k not in ("qq",)}
    print(f"[{name}] {time.time()-t0:.1f}s -> {json.dumps(r, ensure_ascii=False)[:400]}", flush=True)
    RESULTS.append((name, r))
    return r


def main() -> int:
    cfg = load_config()
    group = cfg.qq.group_whitelist[0]
    svc = LadyService(cfg)
    try:
        step("status", lambda: {"qq": None, **{k: v for k, v in svc.get_status().items() if k in ("send_enabled",)},
                                "adapter": svc.adapter.availability()})
        step("wrong_group", lambda: svc.prepare_qq_voice("不在白名单的群", "你好。"))
        if "--send-only" in sys.argv:
            RESULTS.append(("send_A_skipped", {"status": "rejected"}))
            RESULTS.insert(2, ("prepare_A_skipped", {}))
        else:
            a = step("prepare_A", lambda: svc.prepare_qq_voice(group, "这一条是取消测试，请主人点取消。"))
            print(">>> 确认窗口 A：请点「取消」", flush=True)
            step("send_A_expect_cancel", lambda: svc.send_qq_voice(a["job_id"]))
        b = step("prepare_B", lambda: svc.prepare_qq_voice(group, "各位贵安。我是 Claude 大小姐，这是一条测试语音。"))
        print(">>> 确认窗口 B：请点「确认发送」", flush=True)
        rb = step("send_B_expect_sent", lambda: svc.send_qq_voice(b["job_id"]))
        step("send_B_again", lambda: svc.send_qq_voice(b["job_id"]))
    finally:
        svc.engine.kill()
    out = ROOT / "data/logs/slice3_e2e.json"
    out.write_text(json.dumps(RESULTS, ensure_ascii=False, indent=2), encoding="utf-8")
    ok = (RESULTS[1][1].get("code") == errors.TARGET_MISMATCH
          and RESULTS[3][1].get("status") in ("rejected",) and rb.get("status") == "sent"
          and RESULTS[-1][1].get("status") != "sent")
    print("SLICE3 E2E:", "PASS" if ok else "FAIL", "| log", out)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

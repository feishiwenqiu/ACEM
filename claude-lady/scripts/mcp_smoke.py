"""Slice 2 smoke test over real MCP stdio, launched exactly like Claude Desktop launches it
(absolute venv python, -m claude_lady.server, arbitrary cwd). Plays one sentence on the speakers.

    .venv\\Scripts\\python.exe scripts\\mcp_smoke.py [--no-speak]
"""

import asyncio
import json
import sys
import time
from pathlib import Path

from mcp.client.session import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

ROOT = Path(__file__).resolve().parents[1]
PY = ROOT / ".venv" / "Scripts" / "python.exe"


def short(obj, n=260):
    s = json.dumps(obj, ensure_ascii=False)
    return s if len(s) <= n else s[:n] + "…"


async def main(speak: bool):
    params = StdioServerParameters(command=str(PY), args=["-m", "claude_lady.server"], cwd="C:\\")
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            init = await s.initialize()
            print("server:", init.server_info.name, init.server_info.version)
            tools = await s.list_tools()
            print("tools:", sorted(t.name for t in tools.tools))
            res = await s.list_resources()
            print("resources:", [str(x.uri) for x in res.resources])

            async def call(name, args=None, label=None):
                t = time.perf_counter()
                out = await s.call_tool(name, args or {}, read_timeout_seconds=900)
                data = out.structured_content or json.loads(out.content[0].text)
                data = data.get("result", data) if isinstance(data, dict) and set(data) == {"result"} else data
                print(f"[{label or name}] {time.perf_counter() - t:.1f}s ->", short(data))
                return data

            p = await call("get_persona")
            assert p["persona"]["id"] == "claude_lady"
            await call("get_status")
            await call("list_audio_devices")
            assert (await call("speak", {"text": "   "}, "speak_empty"))["code"] == "INVALID_INPUT"
            assert (await call("speak", {"text": "你好。", "output": "D:/x"}, "speak_bad_output"))["code"] == "INVALID_INPUT"
            assert (await call("prepare_qq_voice", {"group": "任意群", "text": "你好。"}, "prepare_not_whitelisted"))["code"] == "TARGET_MISMATCH"
            # nothing is ever sent for an unknown job: SEND_DISABLED when the switch is off, else JOB_NOT_FOUND
            assert (await call("send_qq_voice", {"job_id": "nope"}, "send_unknown_job"))["code"] in (
                "SEND_DISABLED", "JOB_NOT_FOUND")
            if speak:
                r1 = await call("speak", {"text": p["persona"]["samples"]["introduction"]}, "speak_intro")
                assert r1["status"] == "played", r1
                g = await call("generate_voice", {"text": "主人，语音工具已经接入完毕。", "emotion": "pleased"})
                assert g["status"] == "generated"
            await call("stop_audio")
            await call("get_status", label="status_after")
    print("MCP smoke test: PASS")


if __name__ == "__main__":
    asyncio.run(main("--no-speak" not in sys.argv))

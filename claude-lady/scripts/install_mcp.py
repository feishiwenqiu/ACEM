"""Register (or remove) the claude-lady MCP server in Claude Desktop's config — safely.

* Finds the live config: standard %APPDATA%\\Claude, MSIX package LocalCache, and the relocated
  %LOCALAPPDATA%\\Claude-Data\\<package> location; picks the most recently modified existing file
  (override with --config).
* Backs it up (timestamped copy next to it), then merges ONLY mcpServers["claude-lady"]; every other key and
  every other MCP server is preserved byte-for-byte in content (json round-trip keeps order).

    .venv\\Scripts\\python.exe scripts\\install_mcp.py            # install / update
    .venv\\Scripts\\python.exe scripts\\install_mcp.py --uninstall
    .venv\\Scripts\\python.exe scripts\\install_mcp.py --dry-run
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAME = "claude-lady"


def candidates() -> list[Path]:
    appdata, local = os.environ.get("APPDATA", ""), os.environ.get("LOCALAPPDATA", "")
    pats = [
        os.path.join(appdata, "Claude", "claude_desktop_config.json"),
        os.path.join(local, "Packages", "Claude_*", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"),
        os.path.join(local, "Claude-Data", "*", "claude_desktop_config.json"),
    ]
    found = {Path(p) for pat in pats for p in glob.glob(pat)}
    return sorted(found, key=lambda p: p.stat().st_mtime, reverse=True)


def entry() -> dict:
    return {
        "command": str(ROOT / ".venv" / "Scripts" / "python.exe"),
        "args": ["-m", "claude_lady.server"],
        "env": {"PYTHONIOENCODING": "utf-8", "CLAUDE_LADY_ROOT": str(ROOT)},
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", type=Path)
    ap.add_argument("--uninstall", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    cands = candidates()
    for c in cands:
        print(f"found: {c}  (modified {time.strftime('%Y-%m-%d %H:%M', time.localtime(c.stat().st_mtime))})")
    cfg_path = a.config or (cands[0] if cands else None)
    if cfg_path is None:
        print("No Claude Desktop config found. Open Claude Desktop → Settings → Developer → Edit Config once, "
              "then re-run, or pass --config <path>.")
        return 2
    print(f"target: {cfg_path}")
    raw = cfg_path.read_text(encoding="utf-8-sig") if cfg_path.exists() else "{}"
    data = json.loads(raw or "{}")
    servers = data.setdefault("mcpServers", {})
    before = json.dumps(servers.get(NAME), ensure_ascii=False)
    if a.uninstall:
        servers.pop(NAME, None)
        if not servers:
            data.pop("mcpServers")
    else:
        if not (ROOT / ".venv" / "Scripts" / "python.exe").exists():
            print("project venv missing: run scripts\\setup.ps1 first")
            return 2
        servers[NAME] = entry()
    print(f"{NAME}: {before} -> {json.dumps(servers.get(NAME), ensure_ascii=False)}")
    print("other MCP servers kept:", [k for k in data.get("mcpServers", {}) if k != NAME])
    if a.dry_run:
        print("dry run: nothing written")
        return 0
    if cfg_path.exists():
        bak = cfg_path.with_name(f"{cfg_path.name}.bak-{time.strftime('%Y%m%d-%H%M%S')}")
        shutil.copy2(cfg_path, bak)
        print(f"backup: {bak}")
    tmp = cfg_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    json.loads(tmp.read_text(encoding="utf-8"))  # validate before replacing
    os.replace(tmp, cfg_path)
    print("written. Fully quit Claude Desktop (tray icon → Quit) and start it again, then check the tools list.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

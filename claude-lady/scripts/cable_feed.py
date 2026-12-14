"""Loop a WAV into the virtual cable for N seconds (for QQ's own microphone test / level meter).

    .venv\\Scripts\\python.exe scripts\\cable_feed.py [seconds] [wav]
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from claude_lady.audio import router  # noqa: E402
from claude_lady.config import load_config  # noqa: E402


def main() -> int:
    secs = float(sys.argv[1]) if len(sys.argv) > 1 else 60
    wav = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "data/outputs/qq_manual_test.wav"
    cable = load_config().audio.virtual_cable
    end = time.time() + secs
    n = 0
    while time.time() < end:
        pb = router.Player().play_file(wav, cable)
        n += 1
        time.sleep(0.3)
    print(f"played {n}x {wav.name} into {pb.device}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

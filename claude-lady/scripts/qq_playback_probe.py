"""Play our own newest voice bubble in the group (UIA click on that bubble only) and capture the cable's recording
end at the same time, to tell "message is silent" apart from "QQ plays into the wrong device".

    .venv\\Scripts\\python.exe scripts\\qq_playback_probe.py "测试群A"
"""

from __future__ import annotations

import subprocess
import sys
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import numpy as np  # noqa: E402
import sounddevice as sd  # noqa: E402

from claude_lady.qq.windows_ui import VOICE_LABEL, QQUiDriver  # noqa: E402


def main() -> int:
    group = sys.argv[1]
    ui = QQUiDriver()
    ui.attach(group)
    bubbles = [d for d in ui.win.descendants(control_type="Group") if VOICE_LABEL.match(d.window_text().strip())]
    bubbles.sort(key=lambda d: d.rectangle().top)
    target = bubbles[-1]
    print("bubble:", target.window_text(), target.rectangle())
    src = sys.argv[2] if len(sys.argv) > 2 else "CABLE Output"
    rec = [i for i, d in enumerate(sd.query_devices()) if src in d["name"] and d["max_input_channels"] > 0
           and sd.query_hostapis(d["hostapi"])["name"] == "Windows WASAPI"][0]
    chunks = []
    with sd.InputStream(device=rec, samplerate=48000, channels=1, dtype="float32",
                        callback=lambda i, f, t, s: chunks.append(i[:, 0].copy())):
        target.click_input()  # element-based click on our own bubble = play it
        time.sleep(2.5)
        out = subprocess.run(["powershell", "-ExecutionPolicy", "Bypass", "-File",
                              str(ROOT / "scripts/audio_sessions.ps1"), "-Process", "QQ"],
                             capture_output=True, text=True, encoding="utf-8", errors="replace")
        print("QQ sessions during playback:\n" + out.stdout.strip())
        time.sleep(6)
    a = np.concatenate(chunks)
    rms = float(np.sqrt(np.mean(a ** 2)))
    print(f"{src} capture: {len(a)/48000:.1f}s peak {np.abs(a).max():.3f} rms {rms:.4f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

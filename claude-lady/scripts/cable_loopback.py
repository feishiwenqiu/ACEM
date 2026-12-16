"""Verify the virtual cable carries clean audio (spec §5.3).

Plays a WAV into the cable's playback end through the production Player, records the cable's recording end at the
same time, aligns the two by cross-correlation, and reports delay, gain and residual SNR.

    .venv\\Scripts\\python.exe scripts\\cable_loopback.py [wav]
"""

from __future__ import annotations

import sys
import threading
from pathlib import Path

import numpy as np
import sounddevice as sd
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from claude_lady.audio import router  # noqa: E402
from claude_lady.config import load_config  # noqa: E402


def main() -> int:
    cfg = load_config()
    wav = Path(sys.argv[1]) if len(sys.argv) > 1 else sorted((ROOT / "data/outputs/audition_v2").glob("*_A_*.wav"))[0]
    play_dev = router.resolve_device(cfg.audio.virtual_cable)
    rec_name = cfg.audio.virtual_cable.replace("Input", "Output")
    rec = [d for d in sd.query_devices() if rec_name.lower() in d["name"].lower() and d["max_input_channels"] > 0
           and sd.query_hostapis(d["hostapi"])["name"] == "Windows WASAPI"]
    if not rec:
        print(f"找不到录音端 {rec_name}")
        return 2
    rec = rec[0]
    sr = int(rec["default_samplerate"])
    ref, ref_sr = sf.read(wav, dtype="float32")
    if ref.ndim > 1:
        ref = ref.mean(axis=1)
    ref = router.resample(router.condition(ref, ref_sr), ref_sr, sr)
    total = len(ref) / sr + 1.5
    buf = []

    def cb(indata, frames, t, status):
        buf.append(indata[:, 0].copy())

    print(f"播放 {wav.name} -> {play_dev['name']} [{play_dev['host_api']}]；录制 <- {rec['name']} @ {sr} Hz")
    with sd.InputStream(device=rec["index"], samplerate=sr, channels=1, dtype="float32", callback=cb):
        # Same thread on purpose: starting a WASAPI stream from another thread while this capture stream is open
        # fails in PortAudio ("Unanticipated host error"). Production never captures — QQ does — so test-only.
        res = {"pb": router.Player().play_file(wav, cfg.audio.virtual_cable)}
        sd.sleep(800)
    got = np.concatenate(buf) if buf else np.zeros(1, np.float32)
    pb = res.get("pb")
    print(f"播放完成={getattr(pb, 'completed', None)}  录到 {len(got)/sr:.2f}s  录音峰值 {np.abs(got).max():.3f}")
    if np.abs(got).max() < 1e-4:
        print("FAIL：录音端是静音")
        return 1
    n = 1 << int(np.ceil(np.log2(len(got) + len(ref))))
    xc = np.fft.irfft(np.fft.rfft(got, n) * np.conj(np.fft.rfft(ref, n)), n)
    lag = int(np.argmax(xc[: len(got)]))
    seg = got[lag: lag + len(ref)]
    r = ref[: len(seg)]
    gain = float(np.dot(seg, r) / np.dot(r, r))
    resid = seg - gain * r
    snr = 10 * np.log10(np.sum((gain * r) ** 2) / max(np.sum(resid ** 2), 1e-12))
    corr = float(np.corrcoef(seg, r)[0, 1])
    clipped = int(np.sum(np.abs(got) >= 0.999))
    print(f"延迟 {lag/sr*1000:.0f} ms  增益 {gain:.3f}  相关系数 {corr:.4f}  残差SNR {snr:.1f} dB  削波样本 {clipped}")
    ok = corr > 0.98 and snr > 20 and clipped == 0
    print("PASS：虚拟线另一端收到干净音频" if ok else "FAIL：音频不干净")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

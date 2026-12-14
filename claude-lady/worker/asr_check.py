"""Dev tool: transcribe WAVs with Whisper and (optionally) score them against the intended text.

    python asr_check.py "<glob>"                      # print transcripts
    python asr_check.py --manifest <dir>/manifest.json [--model small]
Score = tone-insensitive pinyin syllable error rate (edit distance / reference syllables), so homophones the ASR
picks (贵安→鬼安) are not counted, but wrong syllables (主人→如然) are. Needs: openai-whisper, pypinyin (dev only).
Whisper-base is weak on Chinese; treat scores as a sanity check, not as proof of correct pronunciation.
"""

import glob
import json
import os
import re
import sys

import librosa
import soundfile as sf
import whisper

MODEL_DIR = os.path.join(os.path.dirname(__file__), "..", "data", "models", "whisper")


def syllables(text: str) -> list[str]:
    from pypinyin import Style, lazy_pinyin

    text = re.sub(r"(?i)claude", "克劳德", text)  # compare the name phonetically, not by spelling
    text = re.sub(r"[^一-鿿]", "", text)
    return lazy_pinyin(text, style=Style.NORMAL)


def edit_distance(a: list[str], b: list[str]) -> int:
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        prev, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (x != y))
    return d[-1]


def transcribe(m, path: str) -> str:
    a, sr = sf.read(path, dtype="float32")
    a = librosa.resample(a, orig_sr=sr, target_sr=16000)
    return m.transcribe(a, language="zh", initial_prompt="以下是普通话的句子。")["text"]


def main():
    args = sys.argv[1:]
    size = args[args.index("--model") + 1] if "--model" in args else "base"
    m = whisper.load_model(size, download_root=MODEL_DIR)
    if "--manifest" in args:
        mf = args[args.index("--manifest") + 1]
        man = json.load(open(mf, encoding="utf-8"))
        tot_err = tot_ref = 0
        for fname, info in man.items():
            hyp = transcribe(m, os.path.join(os.path.dirname(mf), fname))
            ref_s, hyp_s = syllables(info["text"]), syllables(hyp)
            err = edit_distance(ref_s, hyp_s)
            tot_err += err
            tot_ref += len(ref_s)
            print(f"{fname} | pinyin-SER {err}/{len(ref_s)} = {err / max(len(ref_s), 1):.1%} | {hyp}")
        print(f"TOTAL pinyin-SER {tot_err}/{tot_ref} = {tot_err / max(tot_ref, 1):.1%} (whisper-{size})")
    else:
        for f in sorted(glob.glob(args[0])):
            print(os.path.basename(f), "|", transcribe(m, f))


if __name__ == "__main__":
    main()

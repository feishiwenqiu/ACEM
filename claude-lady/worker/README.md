# TTS worker

Separate process/venv running Fun-CosyVoice3-0.5B. Started on demand by the MCP server
(`src/claude_lady/tts/cosyvoice.py`); listens on 127.0.0.1 only and requires the per-launch token.

- `app.py` — HTTP worker (`/health`, `/synthesize`, `/shutdown`); `--selftest out.wav [text] [mode]` for a direct test.
  Windows/AMD shims it applies: torchaudio.load→soundfile, wetext served from `data/models/wetext` (no network),
  `torch.distributed.tensor` stub on ROCm-Windows torch, MIOpen disabled on ROCm, prompt-feature cache, exit with parent.
- `requirements.in` → `requirements.lock` (`uv pip compile … --python-version 3.12 --python-platform windows`).
  CPU env: `uv pip sync --python .venv\Scripts\python.exe requirements.lock`. ROCm env: see `scripts\setup.ps1 -Rocm`.
- Dev tools: `experiment.py` (A/B variants), `asr_check.py` (Whisper-base transcription to verify content),
  `profile_tts.py` (LLM vs token2wav timing).
- `vendor/` (git-ignored): CosyVoice @ 06becc8, Matcha-TTS @ dd9105b.

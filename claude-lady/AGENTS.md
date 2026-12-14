# AGENTS.md — rules for agents working on Claude Lady

- Spec: `Claude_Lady_MCP_V0.1_开发任务书.md` (owner's Downloads). Single persona `claude_lady` only. No multi-role, no auto group bot, no reading QQ history.
- Two Python environments, never mix: `.venv` (MCP server, Python 3.12, `uv sync`) and `worker/.venv-rocm` / `worker/.venv` (CosyVoice). Set `UV_PYTHON=3.12` — this machine exports `UV_PYTHON=3.13` globally.
- Worker deps are locked in `worker/requirements.lock`. **Do not bump transformers past 4.51.3** — Fun-CosyVoice3 then produces fluent gibberish. Always ASR-check new TTS output with `worker/asr_check.py`; durations/peaks alone do not catch it.
- MCP stdout is JSON-RPC only. Log to stderr / `data/logs/`. Data files only under `data/`.
- Safety invariants (tests/test_qq_safety.py must stay green): send disabled by default; whitelist; local approval window per send; one-shot expiring jobs; no auto retry; `SEND_UNVERIFIED` when not provable; never click blind screen coordinates.
- `qq/windows_ui.py` native flow was verified with the owner present on QQ 9.9.23.42430 (2026-12-13). Any other QQ build is refused (`VERIFIED_QQ_VERSIONS`) until re-observed with the owner present. Push-to-talk needs an auto-repeating held Space; aborts must click 「取消发送」 before releasing Space (release = send). QQ mic = CABLE Output and QQ「音频降噪」must be OFF — with it on, QQ records pure silence from the cable (the adapter cannot detect this; only listening or decoding the saved voice file can).
- Ask the owner before: installing drivers (VB-CABLE), changing system audio defaults, downloading large models, sending any real QQ message.
- Checks: `scripts\run_checks.ps1` (quick) / `-Full` (plays audio, uses GPU).

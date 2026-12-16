# AGENTS.md — ACEM monorepo

- Remote `origin` = github.com/feishiwenqiu/ACEM, a **SHA-256** git repo (init clones with `--object-format=sha256`). Public.
- `InitialAudio` is a frozen snapshot (tag `initial-audio-v0.1`). Never commit to it. Develop on `DesktopApp` (or branches cut from it).
- `claude-lady/` — voice module (Python). Its own rules: [claude-lady/AGENTS.md](claude-lady/AGENTS.md). Tests: `claude-lady\.venv\Scripts\python.exe -m pytest -q` (run from `claude-lady/`).
- `desktop/` — Electron app. Checks: `npm run typecheck`, `npm run build`, `npm run selftest` (fake TTS; opens a window briefly and plays a tone).
- The desktop app reaches the voice module only through `claude_lady.bridge` (loopback, per-launch token, no QQ routes). Keep it that way.
- Never commit Live2D Cubism Core or models (`desktop/public/live2d/` is ignored); downloading them needs the owner's OK (`npm run fetch:live2d -- --accept`).
- Node's fetch ignores `HTTPS_PROXY` on this machine unless `NODE_USE_ENV_PROXY=1`; the Electron binary download needed that once.
- Real QQ group names, QQ numbers and local user paths must not land in tracked files (the repo is public).

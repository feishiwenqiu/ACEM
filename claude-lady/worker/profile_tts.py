"""Where does synthesis time go? Times LLM token generation vs token2wav (flow+vocoder). Dev tool only."""

import os
import sys
import time

os.environ.setdefault("LADY_DEVICE", "auto")
import app  # noqa: E402

app.load_model()
m = app.State.model
T = {"llm": 0.0, "llm_tokens": 0, "token2wav": 0.0, "frontend": 0.0}

orig_llm = m.model.llm.inference


def llm_inference(*a, **k):
    t = time.perf_counter()
    for tok in orig_llm(*a, **k):
        T["llm_tokens"] += 1
        T["llm"] += time.perf_counter() - t
        yield tok
        t = time.perf_counter()
    T["llm"] += time.perf_counter() - t


m.model.llm.inference = llm_inference
orig_t2w = m.model.token2wav


def token2wav(*a, **k):
    t = time.perf_counter()
    r = orig_t2w(*a, **k)
    T["token2wav"] += time.perf_counter() - t
    return r


m.model.token2wav = token2wav
orig_fe = m.frontend.frontend_instruct2


def fe(*a, **k):
    t = time.perf_counter()
    r = orig_fe(*a, **k)
    T["frontend"] += time.perf_counter() - t
    return r


m.frontend.frontend_instruct2 = fe
text = "主人，请恕我直言，这份方案仍有几处值得商榷。若您允许，我希望先将隐患逐一处理妥当。"
pw = str(app.VENDOR / "asset" / "zero_shot_prompt.wav")
out = os.path.abspath(sys.argv[1])
app.OUTPUT_DIR = app.Path(out).parent
for i in range(2):
    for k in T:
        T[k] = 0
    t0 = time.perf_counter()
    r = app.synthesize(text, "请用端庄优雅的语气说这句话。", pw, "", 0.95, out, "instruct")
    tot = time.perf_counter() - t0
    print(f"run{i}: total {tot:.2f}s audio {r['duration_s']}s | frontend {T['frontend']:.2f}s | "
          f"llm {T['llm']:.2f}s for {T['llm_tokens']} tokens ({1000 * T['llm'] / max(T['llm_tokens'], 1):.1f} ms/tok) | "
          f"token2wav {T['token2wav']:.2f}s", flush=True)

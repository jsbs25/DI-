#!/usr/bin/env python3
"""ONE LIVE INTELLIGENCE — E1/E2 retest: stall-watchdog OFF vs ON.

Re-runs the benchmark zh/en testset (real-time pacing, 100ms chunks, one
fresh sidecar per item — same protocol as benchmark/run_benchmark.py) with
--stall-reset-ms 0 (pre-fix baseline) and 1000/1500/2000 (fix on), plus
the ar items via the untouched faster-whisper whole-file path, and 0.wav.

Scoring uses the benchmark's normalization verbatim (zh CER: strip
whitespace + punctuation; en WER: lowercase, strip punctuation).

Usage (1 core, same as benchmark):
  taskset -c 0 ./venv/bin/python retestE1E2.py --stall-ms 0 --runs 1
  taskset -c 0 ./venv/bin/python retestE1E2.py --stall-ms 1000 --runs 2
  taskset -c 0 ./venv/bin/python retestE1E2.py --stall-ms 1500 --runs 2 --items 01_zh_continuous,07_zh_pause
Note: stall 0 = full pre-fix baseline (watchdog AND tail rescue off);
stall >0 = full fix (shadow watchdog at that suspicion threshold + rescue on).
Output: JSON on stdout (+ --out to write a file).
"""
import argparse
import base64
import json
import os
import re
import select
import subprocess
import sys
import time

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
TEST_TMP = os.path.expanduser("~/workspace/one-live-intelligence/test-tmp")
VENV_PY = os.path.join(TEST_TMP, "venv", "bin", "python")
ZB = os.path.join(TEST_TMP, "models",
                  "sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16")
VAD = os.path.join(TEST_TMP, "models", "silero_vad.onnx")
SIDECAR = os.path.join(HERE, "..", "asr", "sherpaSidecar.py")
FW_SIDECAR = os.path.join(HERE, "..", "asr", "fasterWhisperSidecar.py")
TESTSET_DIR = os.path.expanduser("~/workspace/one-live-intelligence/benchmark/testset")
TESTSET = os.path.join(TESTSET_DIR, "testset.json")
WAV_0 = os.path.join(ZB, "test_wavs", "0.wav")

CJK_PUNCT = "，。、；：？！·…—「」『』（）《》〈〉“”‘’～"
ASCII_PUNCT = ".,;:?!\"'()[]{}<>/-_—–…"
AR_DIACRITICS = re.compile(r"[\u064b-\u0652\u0670\u0640]")


def norm_zh(s):
    return "".join(ch for ch in s if not ch.isspace() and ch not in CJK_PUNCT + ASCII_PUNCT)


def norm_en_words(s):
    s = s.lower()
    return "".join(ch if ch not in ASCII_PUNCT else " " for ch in s).split()


def norm_ar_words(s):
    s = AR_DIACRITICS.sub("", s)
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ٱ", "ا")
    s = s.replace("ى", "ي")
    return "".join(ch if ch not in "،؟.,;:?!\"'()[]{}" else " " for ch in s).split()


def levenshtein(a, b):
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = cur
    return prev[-1]


def read_wav_16k(path):
    samples, sr = sf.read(path, dtype="float32")
    if samples.ndim > 1:
        samples = samples[:, 0]
    assert sr == 16000, f"{path}: sr={sr}"
    return np.clip(samples * 32768, -32768, 32767).astype(np.int16)


def rss_hwm_mb(pid):
    try:
        with open(f"/proc/{pid}/status") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return round(int(line.split()[1]) / 1024.0, 1)
    except OSError:
        return None
    return None


def _read_available(f, buf):
    """Non-blocking read of every complete line currently available on pipe f.

    buf is a one-element list holding leftover partial-line bytes.
    必须用 os.read 而不是 buffered readline：readline 一次会把多行都读进
    Python 内部缓冲、只吐一行，之后 select 看不到管里的数据，剩下行就
    永远卡在缓冲里——flush 时 FINAL 与抢救 FINAL 背靠背发出，正撞上这 bug。
    """
    lines = []
    while True:
        while b"\n" in buf[0]:
            line, buf[0] = buf[0].split(b"\n", 1)
            lines.append(line.decode())
        ready, _, _ = select.select([f], [], [], 0)
        if not ready:
            return lines
        chunk = os.read(f.fileno(), 65536)
        if not chunk:
            return lines
        buf[0] += chunk


def run_sherpa(wav_path, stall_ms, ref=None, lang="zh"):
    pcm = read_wav_16k(wav_path)
    dur = len(pcm) / 16000.0
    proc = subprocess.Popen(
        [VENV_PY, SIDECAR, "--model-dir", ZB, "--vad-model", VAD,
         "--stall-reset-ms", str(stall_ms),
         "--rescue-secs", "0" if stall_ms == 0 else "2.0"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, bufsize=1)
    first = json.loads(proc.stdout.readline())
    assert first.get("type") == "ready", f"sherpa not ready: {first}"
    events, finals, partials, resets, suspects = [], [], [], [], []
    first_partial, first_final = None, None
    linebuf = [b""]
    t0 = time.time()

    def handle(msg):
        nonlocal first_partial, first_final
        msg["_t"] = round(time.time() - t0, 3)
        events.append(msg)
        if msg.get("type") == "partial":
            partials.append(msg)
            if first_partial is None:
                first_partial = msg["_t"]
        elif msg.get("type") == "final":
            finals.append(msg)
            if first_final is None:
                first_final = msg["_t"]
        elif msg.get("type") == "stall-reset":
            resets.append(msg)
        elif msg.get("type") == "stall-suspect":
            suspects.append(msg)

    def drain():
        for raw in _read_available(proc.stdout, linebuf):
            handle(json.loads(raw))

    chunk = 1600
    for i in range(0, len(pcm), chunk):
        piece = pcm[i:i + chunk]
        proc.stdin.write(json.dumps(
            {"type": "audio", "data": base64.b64encode(piece.tobytes()).decode()}) + "\n")
        proc.stdin.flush()
        drain()
        target = (i + len(piece)) / 16000.0
        sleep = target - (time.time() - t0)
        if sleep > 0:
            time.sleep(sleep)
            drain()
    proc.stdin.write(json.dumps({"type": "flush", "final": True}) + "\n")
    proc.stdin.flush()
    deadline = time.time() + 5.0
    while time.time() < deadline:
        drain()
        if finals and time.time() - t0 > dur + 2.0:
            break
        ready, _, _ = select.select([proc.stdout], [], [], 0.2)
        if ready:
            drain()
    peak = rss_hwm_mb(proc.pid)
    proc.stdin.write(json.dumps({"type": "shutdown"}) + "\n")
    proc.stdin.flush()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    hyp = " ".join(e.get("text", "") for e in finals)
    out = {"hypothesis": hyp, "num_partials": len(partials),
           "num_finals": len(finals), "stall_resets": len(resets),
           "stall_suspects": len(suspects),
           "reset_times_s": [e["_t"] for e in resets],
           "first_partial_s": first_partial, "first_final_s": first_final,
           "peak_rss_mb": peak, "audio_s": round(dur, 2)}
    if ref is not None:
        if lang == "zh":
            r, h = norm_zh(ref), norm_zh(hyp)
            out.update({"metric": "CER", "cer": round(levenshtein(h, r) / len(r), 4) if r else None,
                        "cer_edits": levenshtein(h, r), "ref_units": len(r)})
        elif lang == "ar":
            r, h = norm_ar_words(ref), norm_ar_words(hyp)
            out.update({"metric": "WER", "wer": round(levenshtein(h, r) / len(r), 4) if r else None,
                        "wer_edits": levenshtein(h, r), "ref_units": len(r)})
        else:
            r, h = norm_en_words(ref), norm_en_words(hyp)
            out.update({"metric": "WER", "wer": round(levenshtein(h, r) / len(r), 4) if r else None,
                        "wer_edits": levenshtein(h, r), "ref_units": len(r)})
    return out


_fw_proc = None


def run_fw(wav_path, ref):
    global _fw_proc
    if _fw_proc is None:
        _fw_proc = subprocess.Popen(
            [VENV_PY, FW_SIDECAR, "--vad-model", VAD],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1)
        first = json.loads(_fw_proc.stdout.readline())
        assert first.get("type") == "ready", f"fw not ready: {first}"
    pcm = read_wav_16k(wav_path)
    _fw_proc.stdin.write(json.dumps(
        {"type": "transcribe", "id": "retest", "data": base64.b64encode(pcm.tobytes()).decode(),
         "language": "ar"}) + "\n")
    _fw_proc.stdin.flush()
    msg = None
    deadline = time.time() + 180
    while time.time() < deadline:
        line = _fw_proc.stdout.readline()
        if not line:
            break
        msg = json.loads(line)
        if msg.get("type") == "result":
            break
    assert msg and msg.get("type") == "result", f"fw no result: {msg}"
    hyp = msg.get("text", "")
    r, h = norm_ar_words(ref), norm_ar_words(hyp)
    return {"hypothesis": hyp, "metric": "WER",
            "wer": round(levenshtein(h, r) / len(r), 4) if r else None,
            "wer_edits": levenshtein(h, r), "ref_units": len(r),
            "audio_s": round(len(pcm) / 16000.0, 2)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stall-ms", default="0",
                    help="comma list, e.g. 0,1000,1500,2000")
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--items", default="",
                    help="comma list of testset ids; default all zh/en + 0.wav")
    ap.add_argument("--include-ar", action="store_true",
                    help="also re-run ar items via faster-whisper (untouched path)")
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    with open(TESTSET) as f:
        testset = json.load(f)["items"]
    wanted = set(args.items.split(",")) if args.items else None
    zh_en = [it for it in testset
             if it["source_lang"] in ("zh", "en", "zh+en")
             and (wanted is None or it["id"] in wanted)]
    ar_items = [it for it in testset
                if it["source_lang"] == "ar" and (wanted is None or it["id"] in wanted)]
    results = {"sidecar": os.path.abspath(SIDECAR), "items": {}}
    for stall in [int(x) for x in args.stall_ms.split(",")]:
        for it in zh_en:
            key = f"{it['id']}@stall{stall}"
            runs = []
            for _ in range(args.runs):
                lang = "zh" if it["source_lang"].startswith("zh") else "en"
                runs.append(run_sherpa(os.path.join(TESTSET_DIR, it["wav"]),
                                       stall, ref=it["reference"], lang=lang))
            results["items"][key] = {"id": it["id"], "stall_ms": stall,
                                     "reference": it["reference"], "runs": runs}
            print(f"{key}: " + " | ".join(
                f"run{i+1} {r.get('metric')}={r.get('cer', r.get('wer'))} "
                f"susp={r['stall_suspects']} resets={r['stall_resets']} hyp={r['hypothesis']!r}"
                for i, r in enumerate(runs)), flush=True)
        # 0.wav: no gold reference in benchmark (classroom transcript inferred);
        # report raw hypothesis only.
        if wanted is None or "0.wav" in wanted:
            runs = [run_sherpa(WAV_0, stall,
                                ref="昨天是 Monday，today is the day after tomorrow，是星期三",
                                lang="zh") for _ in range(args.runs)]
            results["items"][f"0.wav@stall{stall}"] = {
                "id": "0.wav", "stall_ms": stall, "runs": runs}
            print(f"0.wav@stall{stall}: " + " | ".join(
                f"run{i+1} CER={r.get('cer')} susp={r['stall_suspects']} resets={r['stall_resets']} hyp={r['hypothesis']!r}"
                for i, r in enumerate(runs)), flush=True)
    if args.include_ar:
        for it in ar_items:
            runs = [run_fw(os.path.join(TESTSET_DIR, it["wav"]), it["reference"])
                    for _ in range(args.runs)]
            results["items"][f"{it['id']}@fw"] = {
                "id": it["id"], "stall_ms": None, "reference": it["reference"], "runs": runs}
            print(f"{it['id']}@fw: " + " | ".join(
                f"run{i+1} WER={r.get('wer')} hyp={r['hypothesis']!r}"
                for i, r in enumerate(runs)), flush=True)
    if _fw_proc is not None:
        try:
            _fw_proc.stdin.write(json.dumps({"type": "shutdown"}) + "\n")
            _fw_proc.stdin.flush()
            _fw_proc.wait(timeout=10)
        except Exception:
            _fw_proc.kill()
    if args.out:
        with open(args.out, "w") as f:
            json.dump(results, f, ensure_ascii=False, indent=2)
        print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

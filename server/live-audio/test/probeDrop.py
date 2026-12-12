#!/usr/bin/env python3
"""ONE LIVE INTELLIGENCE — E1/E2 丢从句查因探针（可复现）。

直接驱动 server/live-audio/asr/sherpaSidecar.py（stdio JSON-Lines 协议），
记录每一条 partial / final / vad 事件 + 时间戳，回答：
  丢句到底是 VAD 切段、transducer 流式解码、还是 segment 结束过早造成的？

用法（1 核，与 A 组 bench 同口径）：
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode baseline
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode tail --tail-secs 2
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode novad
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode slice --from-s 1.7
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode repeat
  taskset -c 0 ./venv/bin/python probeDrop.py --wav tts_zh.wav --mode direct
  taskset -c 0 ./venv/bin/python probeDrop.py --wav 0.wav --mode tail --tail-secs 2

模式说明：
  baseline  100ms 块尽快喂 + flush(final=True，垫 0.4s 零音）+ 等 2s（A 组 bench 原样）
  tail      喂完音频后先喂 N 秒零音频（每块都 drain），再 flush(final=False）+ 等 2s
            ——区分“尾巴解码需要更多后文”与“flush 的 0.4s 垫音不够”
  novad     --silence-ms 100000：VAD 永不段中定稿，只有最后 flush 定稿
            ——区分 VAD 切段与解码本身
  slice     只喂 [from-s, to-s) 切片（fresh stream）：该切片模型本身能不能认出来
  repeat    整段音频喂两遍（同一 stream）：后文到来后，前文尾巴会不会补出来
  realtime  100ms 块按真实时间 pacing 喂：排除“尽快喂块”造成的人工假象
  direct    绕开 sidecar，直接调 sherpa_onnx：分块喂 + 逐步加尾巴（0/0.4/1/2/4s），
            每步打印全文 ——把 transducer 本身的行为与 sidecar 的 VAD/finalize 彻底分开

参考文本（合成输入原文，见 benchmark/dataset.md）：
  tts_zh.wav: 你好，今天怎么样？我想明天去大学。
  tts_en.wav: Hello, how are you today? I want to go to the university tomorrow.
  0.wav: 昨天是 Monday，today is the day after tomorrow，是星期三（推断文本，仅供参考）
"""
import argparse
import base64
import json
import os
import select
import subprocess
import sys
import time

import numpy as np
import soundfile as sf

TEST_TMP = os.path.expanduser("~/workspace/one-live-intelligence/test-tmp")
ZB = os.path.join(TEST_TMP, "models",
                  "sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16")
VAD = os.path.join(TEST_TMP, "models", "silero_vad.onnx")
SIDECAR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "asr", "sherpaSidecar.py")

REFS = {
    "tts_zh.wav": ("你好，今天怎么样？我想明天去大学。", "zh"),
    "tts_en.wav": ("Hello, how are you today? I want to go to the university tomorrow.", "en"),
    "0.wav": ("昨天是 Monday，today is the day after tomorrow，是星期三", "zh"),
}

SAMPLE_RATE = 16000


def read_wav_16k(path):
    samples, sr = sf.read(path, dtype="float32")
    if samples.ndim > 1:
        samples = samples[:, 0]
    if sr != 16000:
        n_out = int(round(len(samples) * 16000 / sr))
        x_old = np.linspace(0, 1, len(samples))
        x_new = np.linspace(0, 1, n_out)
        samples = np.interp(x_new, x_old, samples).astype(np.float32)
    return np.clip(samples * 32768, -32768, 32767).astype(np.int16)


def lev(a, b):
    """编辑距离（字符或词序列通用）。"""
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = cur
    return prev[-1]


def norm_zh(s):
    import re
    return re.sub(r"[，。？！、；：\s]", "", s)


def norm_en(s):
    import re
    return re.sub(r"[^a-z0-9 ]", "", s.lower()).split()


def score(hyp, wav_name):
    ref, lang = REFS.get(os.path.basename(wav_name), ("", "zh"))
    if lang == "zh":
        r, h = norm_zh(ref), norm_zh(hyp)
        return f"CER={lev(h, r)}/{len(r)}={lev(h, r) / len(r):.3f}" if r else "no-ref"
    r, h = norm_en(ref), norm_en(hyp)
    return f"WER={lev(h, r)}/{len(r)}={lev(h, r) / len(r):.3f}" if r else "no-ref"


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


class Sidecar:
    def __init__(self, python, silence_ms=500, chunk_ms=100, stall_reset_ms=1000):
        # stall 0 = 修复前基线：看门狗与尾巴抢救都关（抢救单独开关见 sidecar --rescue-secs）。
        rescue_secs = "0" if stall_reset_ms == 0 else "2.0"
        self.proc = subprocess.Popen(
            [python, SIDECAR, "--model-dir", ZB, "--vad-model", VAD,
             "--silence-ms", str(silence_ms), "--chunk-ms", str(chunk_ms),
             "--stall-reset-ms", str(stall_reset_ms),
             "--rescue-secs", rescue_secs],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1)
        first = json.loads(self.proc.stdout.readline())
        assert first.get("type") == "ready", f"sidecar not ready: {first}"
        self.events = []
        self.t0 = time.time()
        self._linebuf = [b""]

    def drain(self, timeout=0.0):
        deadline = time.time() + timeout
        while True:
            for raw in _read_available(self.proc.stdout, self._linebuf):
                msg = json.loads(raw)
                msg["_t"] = round(time.time() - self.t0, 3)
                self.events.append(msg)
            now = time.time()
            if now >= deadline:
                return
            ready, _, _ = select.select([self.proc.stdout], [], [], deadline - now)
            if not ready:
                return

    def send(self, obj):
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(obj) + "\n")
        self.proc.stdin.flush()

    def feed_pcm(self, pcm, chunk=1600, realtime=False, drain_each=True):
        for i in range(0, len(pcm), chunk):
            piece = pcm[i:i + chunk]
            self.send({"type": "audio",
                       "data": base64.b64encode(piece.tobytes()).decode()})
            if drain_each:
                self.drain()
            if realtime:
                time.sleep(len(piece) / SAMPLE_RATE)

    def wait_idle(self, secs=2.0):
        end = time.time() + secs
        while time.time() < end:
            self.drain(timeout=min(0.2, max(0.0, end - time.time())))

    def close(self):
        try:
            self.send({"type": "shutdown"})
            self.proc.wait(timeout=10)
        except Exception:
            self.proc.kill()

    def report(self, wav_name):
        partials = [e for e in self.events if e.get("type") == "partial"]
        finals = [e for e in self.events if e.get("type") == "final"]
        vads = [e for e in self.events if e.get("type") == "vad"]
        resets = [e for e in self.events if e.get("type") == "stall-reset"]
        suspects = [e for e in self.events if e.get("type") == "stall-suspect"]
        print(f"  stall-suspects ({len(suspects)}): {[(e['_t'], e.get('stalled_speech_ms')) for e in suspects]}")
        print(f"  stall-resets ({len(resets)}): {[(e['_t'], e.get('stalled_speech_ms'), e.get('adopted_text')) for e in resets]}")
        print(f"  VAD events: {[(e['_t'], e.get('speech')) for e in vads]}")
        print(f"  partials ({len(partials)}):")
        for e in partials:
            print(f"    t={e['_t']:>6.3f} seg={e.get('segment')} {e.get('text')!r}")
        print(f"  finals ({len(finals)}):")
        for e in finals:
            print(f"    t={e['_t']:>6.3f} seg={e.get('segment')} {e.get('text')!r}")
        hyp = " ".join(e.get("text", "") for e in finals)
        print(f"  JOINED FINAL: {hyp!r}  [{score(hyp, wav_name)}]")
        return hyp


def find_wav(name):
    for cand in (os.path.join(TEST_TMP, name),
                 os.path.join(os.path.expanduser(
                     "~/workspace/one-live-intelligence/benchmark/testset"), name),
                 os.path.join(ZB, "test_wavs", name),
                 name):
        if os.path.exists(cand):
            return cand
    raise FileNotFoundError(name)


def run_sidecar_mode(args, pcm, wav_path):
    sc = Sidecar(args.python, silence_ms=args.silence_ms, chunk_ms=args.chunk_ms,
                 stall_reset_ms=args.stall_reset_ms)
    try:
        if args.mode == "baseline":
            sc.feed_pcm(pcm)
            sc.send({"type": "flush", "final": True})
            sc.wait_idle(2.0)
        elif args.mode == "tail":
            sc.feed_pcm(pcm)
            zeros = np.zeros(int(args.tail_secs * SAMPLE_RATE), dtype=np.int16)
            sc.feed_pcm(zeros)
            sc.send({"type": "flush", "final": False})
            sc.wait_idle(2.0)
        elif args.mode == "novad":
            sc.feed_pcm(pcm)
            sc.send({"type": "flush", "final": True})
            sc.wait_idle(2.0)
        elif args.mode == "slice":
            s0 = int(args.from_s * SAMPLE_RATE)
            s1 = int(args.to_s * SAMPLE_RATE) if args.to_s else len(pcm)
            sc.feed_pcm(pcm[s0:s1])
            sc.send({"type": "flush", "final": True})
            sc.wait_idle(2.0)
        elif args.mode == "repeat":
            sc.feed_pcm(pcm)
            sc.feed_pcm(pcm)
            sc.send({"type": "flush", "final": True})
            sc.wait_idle(2.0)
        elif args.mode == "realtime":
            sc.feed_pcm(pcm, realtime=True)
            sc.send({"type": "flush", "final": True})
            sc.wait_idle(2.0)
        else:
            raise ValueError(f"unknown mode {args.mode}")
        return sc.report(wav_path)
    finally:
        sc.close()


def run_direct(args, pcm):
    """绕开 sidecar：直接调 sherpa_onnx，逐步加尾巴看全文变化。"""
    import sherpa_onnx
    rec = sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=os.path.join(ZB, "tokens.txt"),
        encoder=os.path.join(ZB, "encoder-epoch-99-avg-1.int8.onnx"),
        decoder=os.path.join(ZB, "decoder-epoch-99-avg-1.int8.onnx"),
        joiner=os.path.join(ZB, "joiner-epoch-99-avg-1.int8.onnx"),
        num_threads=1, decoding_method="greedy_search")
    stream = rec.create_stream()

    def decode_all():
        while rec.is_ready(stream):
            rec.decode_stream(stream)

    def full():
        return rec.get_result(stream).strip()

    chunk = 1600
    for i in range(0, len(pcm), chunk):
        stream.accept_waveform(SAMPLE_RATE, pcm[i:i + chunk].astype(np.float32) / 32768.0)
        decode_all()
    print(f"  direct: after audio, no tail: {full()!r}")
    for tail_s in (0.4, 1.0, 2.0, 4.0):
        n = int(tail_s * SAMPLE_RATE)
        have = getattr(run_direct, "_fed", 0)
        add = n - have
        if add > 0:
            stream.accept_waveform(SAMPLE_RATE, np.zeros(add, dtype=np.float32))
            decode_all()
            run_direct._fed = n
        print(f"  direct: after +{tail_s}s zero tail: {full()!r}")
    print(f"  direct FINAL: {full()!r}  [{score(full(), args.wav)}]")
    return full()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--python", default=os.path.join(TEST_TMP, "venv", "bin", "python"))
    ap.add_argument("--wav", required=True)
    ap.add_argument("--mode", default="baseline",
                    choices=["baseline", "tail", "novad", "slice", "repeat", "realtime", "direct"])
    ap.add_argument("--tail-secs", type=float, default=2.0)
    ap.add_argument("--silence-ms", type=int, default=500)
    ap.add_argument("--chunk-ms", type=int, default=100)
    ap.add_argument("--stall-reset-ms", type=int, default=1000,
                    help="0=watchdog off (pre-fix baseline); 1000=fix on (suspicion threshold)")
    ap.add_argument("--from-s", type=float, default=0.0)
    ap.add_argument("--to-s", type=float, default=0.0)
    ap.add_argument("--runs", type=int, default=1)
    args = ap.parse_args()
    if args.mode == "novad":
        args.silence_ms = 100000

    wav_path = find_wav(args.wav)
    pcm = read_wav_16k(wav_path)
    print(f"== {args.wav} mode={args.mode} dur={len(pcm)/SAMPLE_RATE:.2f}s "
          f"silence_ms={args.silence_ms} chunk_ms={args.chunk_ms} ==")
    for run in range(args.runs):
        if args.runs > 1:
            print(f"-- run {run + 1}/{args.runs} --")
        if args.mode == "direct":
            run_direct(args, pcm)
        else:
            run_sidecar_mode(args, pcm, wav_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""ONE LIVE INTELLIGENCE — Milestone 2/3 实测 bench（走真实 sidecar stdio 协议）。

跑法（1 核模拟）：taskset -c 0 ./venv/bin/python benchAsr.py --out <json>
用到的模型与音频都在 ~/workspace/one-live-intelligence/test-tmp/ 里，
与研究报告同一批素材，便于对照。

测什么：
- Sherpa 流式 Zipformer：中（tts_zh.wav）、英（tts_en.wav）、中英混杂（0.wav）
  各一段：首 partial 延迟、RTF、sidecar 峰值内存（VmHWM）、识别文本。
- faster-whisper tiny：阿语（tts_ar.wav，Piper ar_JO-kareem 合成，约旦标签语音——
  是合成音不是真人约旦口音，报告里如实写）：RTF、峰值内存、文本、检出语言。
- 静音 1 秒：两路都不应出识别结果。

方法说明（写进报告，不藏着）：
- 音频“尽快喂块、不按实时 pacing”，所以首 partial 是下限；
  真实流式延迟 = 分块长度 + 解码时间。
- WER/CER 未测：无带标准转写文本的对照测试集，不编造。
- 约旦口音真人录音：无样本，未测；tts_ar.wav 只是约旦标签合成音。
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

BASE = os.path.dirname(os.path.abspath(__file__))
# bench 放在 worktree 内：server/live-audio/test/benchAsr.py
# 测试素材在 ~/workspace/one-live-intelligence/test-tmp/
TEST_TMP = os.path.expanduser("~/workspace/one-live-intelligence/test-tmp")
ZB = os.path.join(TEST_TMP, "models",
                  "sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16")
VAD = os.path.join(TEST_TMP, "models", "silero_vad.onnx")
SIDECAR_DIR = os.path.dirname(os.path.abspath(__file__))
SHERPA_SIDECAR = os.path.join(SIDECAR_DIR, "..", "asr", "sherpaSidecar.py")
FW_SIDECAR = os.path.join(SIDECAR_DIR, "..", "asr", "fasterWhisperSidecar.py")


def read_wav_16k(path):
    samples, sr = sf.read(path, dtype="float32")
    if samples.ndim > 1:
        samples = samples[:, 0]
    if sr != 16000:
        # 线性重采样到 16k（测试用；产品链路由 OneAudioEngine 做）
        n_out = int(round(len(samples) * 16000 / sr))
        x_old = np.linspace(0, 1, len(samples))
        x_new = np.linspace(0, 1, n_out)
        samples = np.interp(x_new, x_old, samples).astype(np.float32)
    pcm = np.clip(samples * 32768, -32768, 32767).astype(np.int16)
    return pcm, len(pcm) / 16000.0


def rss_hwm_mb(pid):
    try:
        with open(f"/proc/{pid}/status") as f:
            for line in f:
                if line.startswith("VmHWM:"):
                    return round(int(line.split()[1]) / 1024.0, 1)
    except OSError:
        return None
    return None


def drain_available(proc, events, t0, first_partial_box, last_event_box):
    """非阻塞收完当前已到的 sidecar 输出行；记录首 partial 与最后事件时间。"""
    while True:
        ready, _, _ = select.select([proc.stdout], [], [], 0)
        if not ready:
            return
        line = proc.stdout.readline()
        if not line:
            return
        msg = json.loads(line)
        events.append(msg)
        last_event_box[0] = time.time()
        if msg.get("type") == "partial" and first_partial_box[0] is None:
            first_partial_box[0] = time.time() - t0


def run_sherpa(python, cases):
    # 每个 case 一个全新 sidecar（全新会话）：与研究报告的测量方法一致
    # （每文件一个 fresh stream），测的是模型本身的能力；
    # 单会话多段行为由 0.wav 一个文件内的 5 个 VAD 段覆盖。
    results = {}
    for name, path in cases:
        proc = subprocess.Popen(
            [python, SHERPA_SIDECAR, "--model-dir", ZB, "--vad-model", VAD],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1,
        )
        assert proc.stdout is not None and proc.stdin is not None
        first = json.loads(proc.stdout.readline())
        assert first.get("type") == "ready", f"sherpa sidecar not ready: {first}"
        pcm, dur = read_wav_16k(path)
        events: list = []
        first_partial_box = [None]
        last_event_box = [None]
        t0 = time.time()
        # 100ms 一块喂（5×20ms 帧），每块后非阻塞收 partial——
        # 这样首 partial 时间才是真实的“喂块+解码”下限，而不是喂完全部才读。
        chunk = 1600
        for i in range(0, len(pcm), chunk):
            piece = pcm[i:i + chunk]
            proc.stdin.write(json.dumps(
                {"type": "audio", "data": base64.b64encode(piece.tobytes()).decode()}) + "\n")
            proc.stdin.flush()
            drain_available(proc, events, t0, first_partial_box, last_event_box)
        proc.stdin.write(json.dumps({"type": "flush", "final": True}) + "\n")
        proc.stdin.flush()
        # flush 后等 final：读到 2 秒无输出即认为本段收完。
        # 注意：wall 按“最后一个事件到达”算，不含这 2 秒空等，否则 RTF 虚高。
        while True:
            ready, _, _ = select.select([proc.stdout], [], [], 2.0)
            if not ready:
                break
            line = proc.stdout.readline()
            if not line:
                break
            msg = json.loads(line)
            events.append(msg)
            last_event_box[0] = time.time()
            if msg.get("type") == "partial" and first_partial_box[0] is None:
                first_partial_box[0] = time.time() - t0
        wall = (last_event_box[0] - t0) if last_event_box[0] is not None else (time.time() - t0)
        peak = rss_hwm_mb(proc.pid)
        proc.stdin.write(json.dumps({"type": "shutdown"}) + "\n")
        proc.stdin.flush()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
        finals = [e["text"] for e in events if e.get("type") == "final"]
        partials = [e["text"] for e in events if e.get("type") == "partial"]
        results[name] = {
            "audio_s": round(dur, 2),
            "wall_s": round(wall, 2),
            "rtf": round(wall / dur, 3) if dur else None,
            "first_partial_s": round(first_partial_box[0], 3) if first_partial_box[0] is not None else None,
            "num_partials": len(partials),
            "num_finals": len(finals),
            "final_text": " ".join(finals),
            "sidecar_peak_rss_mb": peak,
        }
        print(f"[sherpa] {name}: rtf={results[name]['rtf']} "
              f"first_partial={results[name]['first_partial_s']}s "
              f"finals={len(finals)} text={results[name]['final_text']!r}")
    # 静音测试：单独起一个 sidecar，1 秒零音频，不应出 final
    proc = subprocess.Popen(
        [python, SHERPA_SIDECAR, "--model-dir", ZB, "--vad-model", VAD],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, bufsize=1,
    )
    assert proc.stdout is not None and proc.stdin is not None
    json.loads(proc.stdout.readline())
    silence_events: list = []
    proc.stdin.write(json.dumps(
        {"type": "audio", "data": base64.b64encode(np.zeros(16000, dtype=np.int16).tobytes()).decode()}) + "\n")
    proc.stdin.write(json.dumps({"type": "flush", "final": True}) + "\n")
    proc.stdin.flush()
    time.sleep(1.0)
    drain_available(proc, silence_events, time.time(), [None], [None])
    silence_finals = [e for e in silence_events if e.get("type") == "final"]
    results["silence_1s_no_final"] = len(silence_finals) == 0
    print(f"[sherpa] silence 1s: finals={len(silence_finals)} (expect 0)")
    proc.stdin.write(json.dumps({"type": "shutdown"}) + "\n")
    proc.stdin.flush()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    return results


def run_fw(python, cases):
    results = {}
    proc = subprocess.Popen(
        [python, FW_SIDECAR, "--vad-model", VAD],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, bufsize=1,
    )
    assert proc.stdout is not None and proc.stdin is not None
    first = json.loads(proc.stdout.readline())
    assert first.get("type") == "ready", f"fw sidecar not ready: {first}"
    for name, path, language in cases:
        pcm, dur = read_wav_16k(path)
        t0 = time.time()
        proc.stdin.write(json.dumps(
            {"type": "transcribe", "id": name,
             "data": base64.b64encode(pcm.tobytes()).decode(),
             "language": language}) + "\n")
        proc.stdin.flush()
        msg = None
        deadline = time.time() + 120
        while time.time() < deadline:
            line = proc.stdout.readline()
            if not line:
                break
            msg = json.loads(line)
            if msg.get("type") == "result":
                break
        wall = time.time() - t0
        assert msg and msg.get("type") == "result", f"fw no result for {name}: {msg}"
        results[name] = {
            "audio_s": round(dur, 2),
            "wall_s": round(wall, 2),
            "rtf": round(wall / dur, 3) if dur else None,
            "text": msg.get("text", ""),
            "language": msg.get("language"),
            "language_probability": msg.get("language_probability"),
            "num_segments": len(msg.get("segments", [])),
            "sidecar_peak_rss_mb": rss_hwm_mb(proc.pid),
        }
        print(f"[fw] {name}: rtf={results[name]['rtf']} lang={msg.get('language')} "
              f"prob={msg.get('language_probability')} text={msg.get('text')!r}")
    proc.stdin.write(json.dumps({"type": "shutdown"}) + "\n")
    proc.stdin.flush()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    return results


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--python", default=os.path.join(TEST_TMP, "venv", "bin", "python"))
    ap.add_argument("--out", default=os.path.expanduser(
        "~/workspace/one-live-intelligence/m2-m3-bench.json"))
    args = ap.parse_args()

    out = {"env": {"cpu": "taskset -c 0 (1 core)", "python": args.python}}
    print("=== Sherpa streaming Zipformer (zh/en) ===")
    out["sherpa"] = run_sherpa(args.python, [
        ("zh_0.wav (zh-en classroom)", os.path.join(ZB, "test_wavs", "0.wav")),
        ("zh_tts (zh)", os.path.join(TEST_TMP, "tts_zh.wav")),
        ("en_tts (en)", os.path.join(TEST_TMP, "tts_en.wav")),
    ])
    print("=== faster-whisper tiny (ar) ===")
    out["faster_whisper"] = run_fw(args.python, [
        ("ar_tts (ar, Piper ar_JO-kareem synthetic)", os.path.join(TEST_TMP, "tts_ar.wav"), "ar"),
    ])
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(f"results written to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

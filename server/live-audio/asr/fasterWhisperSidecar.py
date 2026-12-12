#!/usr/bin/env python3
"""ONE LIVE INTELLIGENCE — Milestone 3: faster-whisper 整句识别 sidecar.

用途：阿语（及流式主路覆盖不到的语言）按 VAD 切句后整句识别。
Whisper 类模型本质是非流式（见规格第三部分与研究报告 §2.1），
所以本 sidecar 只出 FINAL，不出 PARTIAL——不假装自己是流式。

模型：faster-whisper tiny int8（MIT，76MB，1 核 RTF 0.07–0.29）
VAD：Silero VAD v6（MIT），与 sherpaSidecar 相同的切句参数。

协议（stdin/stdout 各一行一个 JSON）：
  入：{"type": "ping"}
      {"type": "transcribe", "id": "...", "data": "<base64 PCM16 LE @16kHz>",
       "language": "ar"|null}   # language 省略/null 时自动检测
      {"type": "shutdown"}
  出：{"type": "ready", "model": "faster-whisper-tiny-int8"}
      {"type": "result", "id": ..., "text": "...", "language": "ar"|null,
       "language_probability": 0.98|null,
       "segments": [{"start": 0.0, "end": 1.2, "text": "..."}]}
      {"type": "error", "message": "..."}

诚实边界：
- 不输出 confidence：faster-whisper 每段只有 avg_logprob（解码分数，
  不是校准置信度），不把它冒充成置信度；只原样返回语言检测概率
  `language_probability`（模型实际提供的值）。
- 阿语 tiny 的质量有限（合成语音 smoke test 有词错；文献中约旦口语
  WER 30–40% 是 large-v3 的水平，tiny 只会更差）。本路先解决
  “阿语能认出来”，不宣称达到规格 15 部分 15% WER 目标。
"""

import argparse
import base64
import json
import os
import sys
import time

import numpy as np

SAMPLE_RATE = 16000
VAD_WINDOW = 512  # 32ms @ 16kHz


def log(msg: str) -> None:
    print(f"[fw-sidecar] {msg}", file=sys.stderr, flush=True)


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def build_vad(vad_model_path: str, threshold: float) -> object:
    import sherpa_onnx

    cfg = sherpa_onnx.VadModelConfig()
    cfg.silero_vad.model = vad_model_path
    cfg.silero_vad.threshold = threshold
    cfg.silero_vad.min_silence_duration = 0.5
    cfg.silero_vad.min_speech_duration = 0.25
    cfg.sample_rate = SAMPLE_RATE
    return sherpa_onnx.VadModel.create(cfg)


def vad_segments(vad, samples: np.ndarray, min_speech_ms: int, min_silence_ms: int,
                 pad_ms: int = 150) -> list:
    """返回 [(start_sample, end_sample)]：语音段，含前后各 pad_ms 垫音。"""
    pad = int(SAMPLE_RATE * pad_ms / 1000)
    min_speech_windows = max(1, min_speech_ms // 32)
    min_silence_windows = max(1, min_silence_ms // 32)
    segments: list = []
    in_speech = False
    speech_windows = 0
    silence_windows = 0
    seg_start = 0
    n_windows = len(samples) // VAD_WINDOW
    for w in range(n_windows):
        window = samples[w * VAD_WINDOW:(w + 1) * VAD_WINDOW]
        is_speech = bool(vad.is_speech(window))
        if is_speech:
            if not in_speech:
                in_speech = True
                seg_start = w
                speech_windows = 0
                silence_windows = 0
            speech_windows += 1
            silence_windows = 0
        else:
            if in_speech:
                silence_windows += 1
                if silence_windows >= min_silence_windows:
                    if speech_windows >= min_speech_windows:
                        segments.append((max(0, (seg_start * VAD_WINDOW) - pad),
                                         min(len(samples), ((w - silence_windows + 1) * VAD_WINDOW) + pad)))
                    in_speech = False
    if in_speech and speech_windows >= min_speech_windows:
        segments.append((max(0, (seg_start * VAD_WINDOW) - pad), len(samples)))
    try:
        vad.reset()
    except Exception:
        pass
    return segments


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="tiny")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--compute-type", default="int8")
    ap.add_argument("--vad-model", required=True, help="silero_vad.onnx 路径")
    ap.add_argument("--vad-threshold", type=float, default=0.5)
    ap.add_argument("--min-speech-ms", type=int, default=250)
    ap.add_argument("--min-silence-ms", type=int, default=500)
    args = ap.parse_args()

    if not os.path.exists(args.vad_model):
        emit({"type": "error", "message": f"vad model missing: {args.vad_model}"})
        return 2

    t0 = time.time()
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(args.model, device=args.device,
                             compute_type=args.compute_type, cpu_threads=1, num_workers=1)
        vad = build_vad(args.vad_model, args.vad_threshold)
    except Exception as exc:  # noqa: BLE001
        emit({"type": "error", "message": f"model load failed: {exc}"})
        return 3
    log(f"models loaded in {time.time() - t0:.2f}s")
    emit({"type": "ready", "model": f"faster-whisper-{args.model}-{args.compute_type}"})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            emit({"type": "error", "message": "bad json line"})
            continue
        kind = msg.get("type")
        try:
            if kind == "ping":
                emit({"type": "ready", "model": f"faster-whisper-{args.model}-{args.compute_type}"})
            elif kind == "transcribe":
                raw = base64.b64decode(msg.get("data", ""))
                pcm = np.frombuffer(raw, dtype=np.int16)
                samples = pcm.astype(np.float32) / 32768.0
                language = msg.get("language") or None
                spans = vad_segments(vad, samples, args.min_speech_ms, args.min_silence_ms)
                out_segments = []
                texts: list = []
                detected_lang = None
                detected_prob = None
                for (s, e) in spans:
                    chunk = samples[s:e]
                    if len(chunk) < int(0.1 * SAMPLE_RATE):
                        continue
                    # beam_size=1（与研究报告的 bench 一致；1 核机上 beam=5
                    # 会让解码慢数倍）。vad_filter=False：切句已由 Silero VAD 做。
                    # 中文加简体提示词：tiny 无提示时常出繁体
                    # （实测 09/10 整句繁体），提示后出简体。
                    prompt = ("以下是简体中文普通话的句子。"
                              if language == "zh" else None)
                    segs, info = model.transcribe(chunk, language=language,
                                                  beam_size=1, vad_filter=False,
                                                  initial_prompt=prompt)
                    if detected_lang is None:
                        detected_lang = info.language
                        detected_prob = info.language_probability
                    for seg in segs:
                        text = seg.text.strip()
                        if text:
                            texts.append(text)
                            out_segments.append({
                                "start": round(s / SAMPLE_RATE + seg.start, 2),
                                "end": round(s / SAMPLE_RATE + seg.end, 2),
                                "text": text,
                            })
                emit({"type": "result", "id": msg.get("id"),
                      "text": " ".join(texts),
                      "language": detected_lang,
                      "language_probability": detected_prob,
                      "segments": out_segments})
            elif kind == "shutdown":
                break
            else:
                emit({"type": "error", "message": f"unknown message type: {kind}"})
        except Exception as exc:  # noqa: BLE001
            emit({"type": "error", "message": f"{kind} failed: {exc}"})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

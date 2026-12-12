#!/usr/bin/env python3
"""ONE LIVE INTELLIGENCE — Milestone 3: Sherpa-ONNX 流式 ASR sidecar.

跑在独立进程里（TS 侧 `SherpaStreamingProvider` 用 stdio JSON-lines 驱动），
这样 160MB 的 ONNX 运行时与 Node 事件循环彻底隔离——这就是规格第二部分
“采集放独立工作线程”思想在服务端的落地。

模型：流式 Zipformer small bilingual zh-en int8（Apache-2.0，约 50MB int8 三件套）
VAD：Silero VAD v6（MIT，1.2MB），32ms 窗口，本文件自己做语音段切分
  （sherpa-onnx 2.x 的 VadModel 只有逐窗 `is_speech`，没有 1.x 的段缓冲）。

协议（stdin/stdout 各一行一个 JSON）：
  入：{"type": "audio", "data": "<base64 PCM16 LE @16kHz>"}
      {"type": "flush"}     # 立即定稿当前段
      {"type": "reset"}     # 丢弃当前段，换新 stream
      {"type": "shutdown"}  # 退出
  出：{"type": "ready", "model": ..., "sample_rate": 16000}
      {"type": "partial", "segment": n, "text": "..."}
      {"type": "final", "segment": n, "text": "..."}
      {"type": "vad", "speech": true|false}
      {"type": "error", "message": "..."}
  入 flush 可带 {"final": true}：仅会话真正结束时用（垫 0.4s 静音吐尾巴）；
  段中 flush 不垫音——实测证明 mid-stream 垫音会毁掉下一段。

诚实边界：
- Zipformer greedy 解码不提供置信度，本 sidecar 不输出 confidence。
- 阿语不在此模型覆盖范围（中英双语）；阿语走 faster-whisper 整句路。
- 首 partial 延迟下限见 bench：100ms 分块下几十毫秒；真实流式延迟 =
  分块长度 + 解码时间。
"""

import argparse
import base64
import json
import os
import sys
import time

import numpy as np

SAMPLE_RATE = 16000


def log(msg: str) -> None:
    print(f"[sherpa-sidecar] {msg}", file=sys.stderr, flush=True)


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


def build_recognizer(model_dir: str, num_threads: int) -> object:
    import sherpa_onnx

    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=os.path.join(model_dir, "tokens.txt"),
        encoder=os.path.join(model_dir, "encoder-epoch-99-avg-1.int8.onnx"),
        decoder=os.path.join(model_dir, "decoder-epoch-99-avg-1.int8.onnx"),
        joiner=os.path.join(model_dir, "joiner-epoch-99-avg-1.int8.onnx"),
        num_threads=num_threads,
        decoding_method="greedy_search",
    )


class StreamingSession:
    """一段会话 = 一个 recognizer stream（不因停顿重建——规格第二部分硬要求）。

    关键设计（2026-12-12 实测结论）：
    - 同一段课堂录音，单 stream 全程识别为
      '昨天是 MONDAY TODAY IS THE AFTER TOMORROW是星'；
      若在 2.6s 处另开新 stream（冷启动），后半段被认成 '台灯鼎阿'。
      transducer 冷启动丢上下文会直接认错语种/乱出字。
    - 所以 VAD 只做“段落边界”判断，不建新 stream：定稿时把当前全文
      减去已定稿前缀作为 FINAL，下段的 PARTIAL 是同一 stream 全文
      减去前缀后的增量。上下文全程保留，FINAL 落账后也绝不改写前缀。
    """

    def __init__(self, recognizer, vad, silence_ms: int, min_speech_ms: int, chunk_ms: int):
        self.rec = recognizer
        self.vad = vad
        self.silence_ms = silence_ms
        self.min_speech_ms = min_speech_ms
        self.chunk_samples = int(SAMPLE_RATE * chunk_ms / 1000)
        self.stream = self.rec.create_stream()
        self.segment = 0
        self.finalized_prefix = ""
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0
        self.vad_window = 512  # 32ms @ 16kHz
        self.vad_buf = np.zeros(0, dtype=np.float32)
        self.audio_buf = np.zeros(0, dtype=np.float32)

    def _decode_ready(self) -> None:
        while self.rec.is_ready(self.stream):
            self.rec.decode_stream(self.stream)

    def _full_text(self) -> str:
        return self.rec.get_result(self.stream).strip()

    def _current_delta(self) -> str:
        """当前段尚未定稿的增量文本（全文减去已定稿前缀）。"""
        full = self._full_text()
        if full.startswith(self.finalized_prefix):
            return full[len(self.finalized_prefix):].strip()
        # transducer 极少数情况下会微调已定稿区内的词：前缀对不上时，
        # 不改写已定稿文本，当前段暂取全文（下次定稿时以前缀为准）。
        return full

    def _maybe_emit_partial(self) -> None:
        text = self._current_delta()
        if text and text != self.last_partial:
            self.last_partial = text
            emit({"type": "partial", "segment": self.segment, "text": text})

    def _finalize(self, inject_tail: bool = False) -> None:
        # 注意：mid-stream 绝不垫静音。实测（2026-12-12）：在 2.6s 处垫
        # 0.4s 零音频会把后半段认成 '昨天是 MONDAY琦AL'（无垫音时全对）。
        # 零音频会打断 transducer 编码器的流式上下文。只在会话真正结束
        # （flush(final=True)）时才垫 0.4s，把最后的尾巴吐出来。
        if inject_tail:
            tail = np.zeros(int(0.4 * SAMPLE_RATE), dtype=np.float32)
            self.stream.accept_waveform(SAMPLE_RATE, tail)
            self._decode_ready()
        delta = self._current_delta()
        if delta:
            emit({"type": "final", "segment": self.segment, "text": delta})
            self.finalized_prefix = self._full_text()
        self.segment += 1
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0

    def feed(self, pcm16: np.ndarray) -> None:
        samples = pcm16.astype(np.float32) / 32768.0
        self.audio_buf = np.concatenate([self.audio_buf, samples])
        self.vad_buf = np.concatenate([self.vad_buf, samples])
        # --- VAD：32ms 窗口逐窗判断 ---
        while len(self.vad_buf) >= self.vad_window:
            window = self.vad_buf[: self.vad_window]
            self.vad_buf = self.vad_buf[self.vad_window :]
            is_speech = bool(self.vad.is_speech(window))
            if is_speech:
                if not self.speech_active:
                    self.speech_active = True
                    self.speech_run_ms = 0
                    self.silence_run_ms = 0
                    emit({"type": "vad", "speech": True})
                self.speech_run_ms += 32
                self.silence_run_ms = 0
            else:
                if self.speech_active:
                    self.silence_run_ms += 32
                    if (
                        self.silence_run_ms >= self.silence_ms
                        and self.speech_run_ms >= self.min_speech_ms
                    ):
                        emit({"type": "vad", "speech": False})
                        # 先把已攒的音频喂完再定稿，保证 final 含完整尾巴。
                        self._flush_audio_buf()
                        self._finalize()
                        return
        # --- 流式解码：100ms 一块喂 recognizer ---
        self._flush_audio_buf()

    def _flush_audio_buf(self) -> None:
        while len(self.audio_buf) >= self.chunk_samples:
            chunk = self.audio_buf[: self.chunk_samples]
            self.audio_buf = self.audio_buf[self.chunk_samples :]
            self.stream.accept_waveform(SAMPLE_RATE, chunk)
            self._decode_ready()
            self._maybe_emit_partial()

    def flush(self, final: bool = False) -> None:
        """定稿当前段。final=True 仅用于会话真正结束（可垫静音吐尾巴）；
        段中 flush（endSegment）不垫音，避免打断下一段的编码器上下文。"""
        self._flush_audio_buf()
        if self.speech_active or self._current_delta():
            self._finalize(inject_tail=final)

    def reset(self) -> None:
        # 显式重置：只用于新会话/明确丢弃上下文；正常停顿绝不调它。
        self.stream = self.rec.create_stream()
        self.finalized_prefix = ""
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0
        self.audio_buf = np.zeros(0, dtype=np.float32)
        self.vad_buf = np.zeros(0, dtype=np.float32)
        try:
            self.vad.reset()
        except Exception:
            pass


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir", required=True, help="int8 三件套 + tokens.txt 所在目录")
    ap.add_argument("--vad-model", required=True, help="silero_vad.onnx 路径")
    ap.add_argument("--num-threads", type=int, default=1)
    ap.add_argument("--vad-threshold", type=float, default=0.5)
    ap.add_argument("--silence-ms", type=int, default=500, help="静音满此值即定稿一段")
    ap.add_argument("--min-speech-ms", type=int, default=250)
    ap.add_argument("--chunk-ms", type=int, default=100, help="流式解码分块")
    args = ap.parse_args()

    for name in ("tokens.txt", "encoder-epoch-99-avg-1.int8.onnx",
                 "decoder-epoch-99-avg-1.int8.onnx", "joiner-epoch-99-avg-1.int8.onnx"):
        if not os.path.exists(os.path.join(args.model_dir, name)):
            emit({"type": "error", "message": f"model file missing: {name} in {args.model_dir}"})
            return 2
    if not os.path.exists(args.vad_model):
        emit({"type": "error", "message": f"vad model missing: {args.vad_model}"})
        return 2

    t0 = time.time()
    try:
        recognizer = build_recognizer(args.model_dir, args.num_threads)
        vad = build_vad(args.vad_model, args.vad_threshold)
    except Exception as exc:  # noqa: BLE001 — sidecar 只报错不崩协议
        emit({"type": "error", "message": f"model load failed: {exc}"})
        return 3
    log(f"models loaded in {time.time() - t0:.2f}s")
    emit({"type": "ready", "model": "streaming-zipformer-small-bilingual-zh-en-int8",
          "sample_rate": SAMPLE_RATE})
    session = StreamingSession(recognizer, vad, args.silence_ms, args.min_speech_ms, args.chunk_ms)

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
            if kind == "audio":
                raw = base64.b64decode(msg.get("data", ""))
                pcm = np.frombuffer(raw, dtype=np.int16)
                if len(pcm):
                    session.feed(pcm)
            elif kind == "flush":
                session.flush(final=bool(msg.get("final", False)))
            elif kind == "reset":
                session.reset()
            elif kind == "shutdown":
                break
            else:
                emit({"type": "error", "message": f"unknown message type: {kind}"})
        except Exception as exc:  # noqa: BLE001
            emit({"type": "error", "message": f"{kind} failed: {exc}"})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

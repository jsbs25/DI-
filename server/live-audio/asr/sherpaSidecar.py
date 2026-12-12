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
      {"type": "final", "segment": n, "text": "...",
       "start_sample": s, "end_sample": e}  # 段音频在会话流中的样本区间
      {"type": "vad", "speech": true|false}
      {"type": "stall-suspect", "segment": n, "stalled_speech_ms": ...}
      {"type": "stall-reset", "segment": n, "stalled_speech_ms": ...}
      {"type": "error", "message": "..."}
  入 flush 可带 {"final": true}：仅会话真正结束时用（垫 0.4s 静音吐尾巴）；
  段中 flush 不垫音——实测证明 mid-stream 垫音会毁掉下一段。

看门狗（E1/E2 查因结论，2026-12-12）：
  流式 Zipformer transducer 会在连续语音中锁死：第一句/前 2–4 秒解完后，
  后续语音再也不出 token；补 4 秒尾巴、插静音、重喂一遍、换 beam 搜索
  都救不回来，只有新 stream 能恢复（新 stream 解同一段音频正常出字；
  非流式 faster-whisper tiny 整句解同一音频则全部找回）。
  但“锁死多久才算死”没有单一阈值：实测阈值表（retestE1E2.py，
  1000/1500/2000ms 三档）显示 1000ms 能救 0.wav 尾巴却误伤快语速
  （05_zh_fast CER 0.77→0.88），2000ms 救 05/09 却错过 01/0.wav。
  所以看门狗分两步走——怀疑与采纳分离（probation）：
  ① 怀疑：连续语音中无新 token 满 stall_reset_ms（默认 1000ms，只计
     VAD 判为语音的窗口）即分叉一个影子 stream：把锁死窗口的音频
     （环形回放缓冲 + 300ms 裕量）重喂给它，之后的新音频同时喂主备
     两路；主路不丢，只发 {"type": "stall-suspect"} 事件供观测。
  ② 采纳：只有影子攒出 ≥adopt_min_chars（默认 4 字）有效文本、且主路
     仍未恢复时，才先把主路已解增量定稿落账、再把影子扶正为主路，
     发 {"type": "stall-reset"} 事件。主路一旦恢复出字，影子直接丢弃。
     影子自己也锁死（同样阈值无增长）则丢弃重分叉，分叉点随之前移。
  这样快语速的“假死”（主路晚 1–2 秒自己恢复）零代价，换人/换语种后
  的真锁死（主路永不恢复）仍能找回后半句；噪声下影子只吐 1–3 字
  垃圾时因不够采纳门槛而被丢弃，不污染 FINAL。
  会话结束时另有尾巴抢救（_rescue_tail）：新 stream 重解最后
  一段音频（默认试 1.5/2.0 秒窗，--rescue-secs 调大才试更长窗），
  须以已定稿尾巴为锚点才采纳剩余部分
  （0.wav '期三'靠 1.5 秒窗找回；无锚点的噪声文本一律丢弃）。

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

    def __init__(self, recognizer, vad, silence_ms: int, min_speech_ms: int, chunk_ms: int,
                 stall_reset_ms: int = 1000, adopt_min_chars: int = 4,
                 replay_margin_ms: int = 300, rescue_secs: float = 2.0):
        self.rec = recognizer
        self.vad = vad
        self.silence_ms = silence_ms
        self.min_speech_ms = min_speech_ms
        self.chunk_samples = int(SAMPLE_RATE * chunk_ms / 1000)
        self.stall_reset_ms = stall_reset_ms
        self.adopt_min_chars = adopt_min_chars
        self.replay_margin_ms = replay_margin_ms
        self.rescue_secs = rescue_secs
        self.stream = self.rec.create_stream()
        self.segment = 0
        # 段音频定位（供 TS 侧 CORRECTION 离线复核切音频）：累计喂入
        # 样本数与当前段起始样本。段起点取“上一段定稿处/语音开始前
        # 0.3 秒”（VAD 判定滞后，留裕量防切掉句首）；定稿时随 FINAL
        # 发 start_sample/end_sample，旧消费者忽略未知字段。
        self.total_samples = 0
        self.segment_start_sample = 0
        # 本段文本最后一次增长时的样本位置：段音频的真实终点。
        # 定稿时刻 total_samples 可能已包含下一句开头（影子采纳
        # 定稿时尤其明显，实测 CORRECTION 切片因此重复下一句），
        # FINAL 的 end_sample 必须以最后增长点 + 裕量为准。
        self.last_growth_sample = 0
        self.shadow_start_sample = 0
        self.finalized_prefix = ""
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0
        # 看门狗：只计 VAD 判为语音的窗口；文本一增长就清零。
        self.speech_ms_since_growth = 0
        # 回放缓冲：最近 3 秒音频（float32），供影子 stream 重解锁死窗口。
        self.replay_max_samples = 3 * SAMPLE_RATE
        self.replay_buf = np.zeros(0, dtype=np.float32)
        # 自上次文本增长以来喂入的全部音频时长（含静音）：回放窗口长度。
        self.audio_ms_since_growth = 0
        # 影子 stream：怀疑期与主路并行解码，未被采纳前绝不输出。
        self.shadow = None
        self.shadow_text = ""
        self.shadow_ms_since_growth = 0
        self.vad_window = 512  # 32ms @ 16kHz
        self.vad_buf = np.zeros(0, dtype=np.float32)
        self.audio_buf = np.zeros(0, dtype=np.float32)

    def _decode_stream(self, stream) -> None:
        while self.rec.is_ready(stream):
            self.rec.decode_stream(stream)

    def _decode_ready(self) -> None:
        self._decode_stream(self.stream)

    def _shadow_full_text(self) -> str:
        if self.shadow is None:
            return ""
        return self.rec.get_result(self.shadow).strip()

    def _drop_shadow(self) -> None:
        self.shadow = None
        self.shadow_text = ""
        self.shadow_ms_since_growth = 0

    def _fork_shadow(self) -> None:
        """怀疑：主路疑似锁死，分叉影子 stream（不丢主路、不改文本）。

        回放锁死窗口的音频给影子：窗口 = 自上次增长以来的音频 +
        replay_margin_ms 裕量（补偿 token 出字滞后造成的边界偏移），
        上限 3 秒。回放也可能当场解出 ≥ 门槛的文本，随后立即走采纳检查。
        """
        stalled_ms = self.speech_ms_since_growth
        shadow = self.rec.create_stream()
        self.shadow = shadow
        self.shadow_text = ""
        self.shadow_ms_since_growth = 0
        window_ms = self.audio_ms_since_growth + self.replay_margin_ms
        n = min(len(self.replay_buf), int(window_ms * SAMPLE_RATE / 1000))
        self.shadow_start_sample = max(0, self.total_samples - n)
        if n > 0:
            replay = self.replay_buf[len(self.replay_buf) - n:]
            for i in range(0, len(replay), self.chunk_samples):
                shadow.accept_waveform(SAMPLE_RATE, replay[i:i + self.chunk_samples])
                self._decode_stream(shadow)
            self.shadow_text = self._shadow_full_text()
        emit({"type": "stall-suspect", "segment": self.segment,
              "stalled_speech_ms": stalled_ms})
        log(f"stall-suspect: no token growth for {stalled_ms}ms of speech; "
            f"shadow forked, replay={n / SAMPLE_RATE:.2f}s, "
            f"shadow_text={self.shadow_text!r}")
        self._maybe_adopt_shadow()

    def _maybe_adopt_shadow(self) -> None:
        """采纳：影子攒出足够文本、且主路仍未恢复，才扶正影子。

        门槛是去空格后的字符数：冷启动影子的前 1–3 字多为垃圾（实测噪声下
        影子只吐 '将'/'僵尸战'），不够门槛的直接不要；够门槛才采纳。
        顺序必须是“先定稿、再换 stream”：先在旧 stream 上把未定稿的增量
        发 FINAL 落账（已出的 PARTIAL 一字不丢），再把影子扶正为主路。
        调用点保证：主路一恢复出字就先丢弃影子，所以走到这里时主路仍死。
        """
        if self.shadow is None:
            return
        text = self.shadow_text
        if len("".join(text.split())) < self.adopt_min_chars:
            return
        stalled_ms = self.speech_ms_since_growth
        shadow = self.shadow
        # ① 先落账：旧 stream 的增量发 FINAL（无增量时只推段号）。
        self._finalize()
        # ② 再扶正：影子成为主路；它的全文就是新段的增量（前缀清空）。
        self.stream = shadow
        self.segment_start_sample = self.shadow_start_sample
        self.last_growth_sample = self.total_samples
        self.finalized_prefix = ""
        self.last_partial = text
        self.shadow = None
        self.shadow_text = ""
        self.shadow_ms_since_growth = 0
        self.speech_ms_since_growth = 0
        self.audio_ms_since_growth = 0
        emit({"type": "stall-reset", "segment": self.segment,
              "stalled_speech_ms": stalled_ms, "adopted_text": text})
        log(f"stall-reset: adopted shadow after {stalled_ms}ms stall; "
            f"segment={self.segment} text={text!r}")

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
            # 文本增长了：看门狗清零（锁死的定义就是“语音在继续、文本不增长”），
            # 回放窗口清零，主路恢复——怀疑期的影子直接丢弃（假死零代价）。
            self.speech_ms_since_growth = 0
            self.audio_ms_since_growth = 0
            self.last_growth_sample = self.total_samples
            self._drop_shadow()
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
        # 段终点 = 最后增长点 + 0.5 秒裕量（token 出字滞后），
        # 不超过已喂入总量；无增长记录时退回总量。
        end_sample = self.total_samples
        if self.last_growth_sample > self.segment_start_sample:
            end_sample = min(self.total_samples,
                             self.last_growth_sample + SAMPLE_RATE // 2)
        if delta:
            emit({"type": "final", "segment": self.segment, "text": delta,
                  "start_sample": self.segment_start_sample,
                  "end_sample": end_sample})
            self.finalized_prefix = self._full_text()
            self.speech_ms_since_growth = 0
        self.segment += 1
        self.segment_start_sample = end_sample
        self.last_growth_sample = end_sample
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0
        # 段落边界是干净点：回放窗口不跨段，怀疑期的影子到此为止
        # （采纳路径已在调用前把影子存到局部变量，不受影响）。
        self.audio_ms_since_growth = 0
        self._drop_shadow()

    def feed(self, pcm16: np.ndarray) -> None:
        self.total_samples += len(pcm16)
        samples = pcm16.astype(np.float32) / 32768.0
        self.audio_buf = np.concatenate([self.audio_buf, samples])
        self.vad_buf = np.concatenate([self.vad_buf, samples])
        # 回放环：只留最近 3 秒；回放窗口长度按自上次增长以来的音频计。
        self.replay_buf = np.concatenate([self.replay_buf, samples])
        if len(self.replay_buf) > self.replay_max_samples:
            self.replay_buf = self.replay_buf[len(self.replay_buf) - self.replay_max_samples:]
        self.audio_ms_since_growth += int(round(len(samples) * 1000 / SAMPLE_RATE))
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
                # 看门狗只计语音窗口：静音里不出字是正常的，不算锁死。
                self.speech_ms_since_growth += 32
                if self.shadow is not None:
                    self.shadow_ms_since_growth += 32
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
                        # 影子若已攒够文本，先采纳再定稿，别让段落边界丢掉它。
                        self._maybe_adopt_shadow()
                        self._finalize()
                        return
        # --- 流式解码：100ms 一块喂 recognizer（有影子时两路同喂） ---
        self._flush_audio_buf()
        # --- 看门狗：怀疑与采纳分离 ---
        if self.stall_reset_ms > 0:
            if self.shadow is None:
                if self.speech_ms_since_growth >= self.stall_reset_ms:
                    self._fork_shadow()
            elif self.shadow_ms_since_growth >= self.stall_reset_ms:
                # 影子自己也锁死了：丢弃重分叉，分叉点随之前移。
                log(f"shadow stalled too ({self.shadow_ms_since_growth}ms); re-forking")
                self._drop_shadow()
                self._fork_shadow()
            else:
                self._maybe_adopt_shadow()

    def _flush_audio_buf(self) -> None:
        while len(self.audio_buf) >= self.chunk_samples:
            chunk = self.audio_buf[: self.chunk_samples]
            self.audio_buf = self.audio_buf[self.chunk_samples :]
            self.stream.accept_waveform(SAMPLE_RATE, chunk)
            self._decode_ready()
            self._maybe_emit_partial()
            if self.shadow is not None:
                self.shadow.accept_waveform(SAMPLE_RATE, chunk)
                self._decode_stream(self.shadow)
                text = self._shadow_full_text()
                if text and text != self.shadow_text:
                    self.shadow_text = text
                    self.shadow_ms_since_growth = 0

    def _rescue_tail(self) -> str:
        """会话结束时的尾巴抢救（E4）：用新 stream 重解最后一段音频。

        流式模型有时到会话结束都吐不出最后半秒（0.wav '期三'：+4 秒尾巴
        也不出）；但新 stream 重解最后一段却能解出 '是星期三'。
        解码对窗口起点极敏感（8.0 秒起 '是星期三'，8.05 秒起只剩 '是星'），
        所以依次试 1.5/2.0/2.5/3.0 秒窗口（不超过 rescue_secs，默认
        2.0 即只试前两个），取第一个过关的。
        采纳条件（防幻觉）：抢救文本必须包含“已定稿文本的尾巴”作锚点——
        已定稿全文的最长后缀（≥2 字）出现在抢救文本中；锚点之后的剩余
        部分 ≥2 字才作为独立 FINAL 发出。无锚点（如噪声下抢救出
        '天早日渝上'、'今天早日窖'）一律丢弃；剩余为空（如尾巴早已解出）
        不发。窗口扫过表（dbg_windows.py）：0.wav 靠 1.5 秒窗找回 '期三'，
        07/09/06/05 各窗均无锚点或剩余不足，全数丢弃、结果不变。
        本方法只读 self.replay_buf / self.finalized_prefix，绝不动主 stream。
        """
        known = self.finalized_prefix
        if not known or len(self.replay_buf) < SAMPLE_RATE:
            return ""
        for secs in (1.5, 2.0, 2.5, 3.0):
            if secs > self.rescue_secs:  # rescue_secs 是最长窗口；0=禁用抢救
                continue
            n = min(len(self.replay_buf), int(secs * SAMPLE_RATE))
            rescue = self.rec.create_stream()
            tail = self.replay_buf[len(self.replay_buf) - n:]
            for i in range(0, len(tail), self.chunk_samples):
                rescue.accept_waveform(SAMPLE_RATE, tail[i:i + self.chunk_samples])
                self._decode_stream(rescue)
            # 补 0.4 秒静音垫：新 stream 的编码器需要后随帧才吐最后的 token。
            rescue.accept_waveform(SAMPLE_RATE, np.zeros(int(0.4 * SAMPLE_RATE), dtype=np.float32))
            self._decode_stream(rescue)
            text = self.rec.get_result(rescue).strip()
            if not text:
                continue
            # 最长锚点：known 的后缀出现在 text 中（上限 60 字）。
            remainder = ""
            for k in range(min(len(known), 60), 1, -1):
                anchor = known[-k:]
                pos = text.find(anchor)
                if pos >= 0:
                    remainder = text[pos + len(anchor):].strip()
                    break
            if not remainder or len("".join(remainder.split())) < 2:
                continue
            log(f"rescue-tail: window={secs}s anchor={anchor!r} remainder={remainder!r}")
            return remainder
        log("rescue-tail: no anchored remainder in any window")
        return ""

    def flush(self, final: bool = False) -> None:
        """定稿当前段。final=True 仅用于会话真正结束（可垫静音吐尾巴）；
        段中 flush（endSegment）不垫音，避免打断下一段的编码器上下文。
        会话结束时影子若已攒够文本先采纳（尾巴也能找回），不够门槛的丢弃，
        不让 1–3 字垃圾进 FINAL；随后抢救尾巴（见 _rescue_tail）。"""
        self._flush_audio_buf()
        if self.shadow is not None:
            self._maybe_adopt_shadow()
            if self.shadow is not None:
                self._drop_shadow()
        if self.speech_active or self._current_delta():
            self._finalize(inject_tail=final)
        if final:
            # 不要求本次 flush 刚定稿：endSegment 已先定稿、endSession 再
            # flush(final=True) 是常见收尾顺序，抢救仍须跑。防幻觉靠
            # _rescue_tail 内的锚点校验（无已定稿文本直接返回空）。
            remainder = self._rescue_tail()
            if remainder:
                # 并入已定稿全文并推进段号：重复 flush(final=True) 不会
                # 把同一段尾巴发两遍，段号与其它 FINAL 不冲突。
                self.finalized_prefix += remainder
                # rescue=True：尾巴抢救段不走 CORRECTION 复核（它本身
                # 就是重解结果，再复核会与前段重复）。
                emit({"type": "final", "segment": self.segment, "text": remainder,
                      "rescue": True,
                      "start_sample": max(0, self.total_samples - 2 * SAMPLE_RATE),
                      "end_sample": self.total_samples})
                self.segment += 1

    def reset(self) -> None:
        # 显式重置：只用于新会话/明确丢弃上下文；正常停顿绝不调它。
        self.stream = self.rec.create_stream()
        self.total_samples = 0
        self.segment_start_sample = 0
        self.last_growth_sample = 0
        self.shadow_start_sample = 0
        self.finalized_prefix = ""
        self.last_partial = ""
        self.speech_active = False
        self.speech_run_ms = 0
        self.silence_run_ms = 0
        self.speech_ms_since_growth = 0
        self.audio_ms_since_growth = 0
        self._drop_shadow()
        self.audio_buf = np.zeros(0, dtype=np.float32)
        self.vad_buf = np.zeros(0, dtype=np.float32)
        self.replay_buf = np.zeros(0, dtype=np.float32)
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
    ap.add_argument("--stall-reset-ms", type=int, default=1000,
                    help="连续语音中无新 token 满此值即怀疑 transducer 锁死、分叉影子 "
                         "stream 试探；0=禁用看门狗。怀疑≠切换：只有影子攒够文本才采纳")
    ap.add_argument("--stall-adopt-chars", type=int, default=4,
                    help="采纳影子的门槛：去空格后字符数；冷启动前 1–3 字多为垃圾")
    ap.add_argument("--stall-replay-margin-ms", type=int, default=300,
                    help="影子回放裕量：补偿 token 出字滞后造成的窗口边界偏移")
    ap.add_argument("--rescue-secs", type=float, default=2.0,
                    help="会话结束时抢救尾巴重解的音频长度（秒）；0=禁用尾巴抢救")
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
    session = StreamingSession(recognizer, vad, args.silence_ms, args.min_speech_ms,
                               args.chunk_ms, args.stall_reset_ms,
                               args.stall_adopt_chars, args.stall_replay_margin_ms,
                               args.rescue_secs)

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

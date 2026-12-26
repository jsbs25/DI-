# 04. OpenAI / Whisper — Official Source Code Audit

- **Official Repository**: `https://github.com/openai/whisper` (115,591★, Python, branch `main`)
- **Inspected Source Files**: `whisper/model.py` (352L), `whisper/transcribe.py` (623L), `whisper/decoding.py` (826L)
- **Code & Weight License**: **MIT** (100% permissive for both code & weights!)

---

## Inspected Core Architecture & Symbols
- `ModelDimensions`, `LayerNorm`, `Linear`, `Conv1d`, `MultiHeadAttention`, `ResidualAttentionBlock`, `sinusoids` (`whisper/model.py`)
- `transcribe` (`whisper/transcribe.py` — 30s seek-window loop, temperature fallback, compression-ratio & logprob hallucination filters)
- `DecodingOptions`, `DecodingResult`, `Inference`, `PyTorchInference`, `SequenceRanker`, `MaximumLikelihoodRanker`, `detect_language`, `decode` (`whisper/decoding.py`)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: Unified **Multitask Encoder-Decoder Transformer** over 80/128-bin log-Mel spectrograms (16kHz PCM) predicting language ID tokens (`<|zh|>`, `<|ar|>`, `<|en|>`), timestamp tokens (`<|0.00|>`), transcription, and translation in a single autoregressive sequence.
2. **最值得吸收的底层技术**: Hallucination suppression via **gzip compression-ratio threshold (`compression_ratio_threshold = 2.4`) + average logprob + `no_speech_prob` gating + temperature fallback ladder `(0.0, 0.2, 0.4, 0.6, 0.8, 1.0)`** in `whisper/transcribe.py`!
3. **最优秀的核心算法**: Cross-attention DTW word-level timestamp alignment (`whisper/timing.py`) and zero-shot multilingual language identification (`detect_language`) from the first 30s encoder frame.
4. **最值得借鉴的工程模式**: Clean separation between audio framing (`audio.py`), stateless decoding options (`DecodingOptions`), and stateful seek-window orchestration (`transcribe.py`).
5. **性能优化方式**: On Apple Silicon, `whisper.cpp` (MIT, CoreML + Metal/ANE) runs `large-v3-turbo` / `medium` quantized Q5_0 at >5x real-time without Python overhead.
6. **可靠性和错误恢复机制**: Automatic temperature fallback when degenerate repetition or low-confidence decoding occurs, plus `condition_on_previous_text` reset on failed windows to prevent error propagation.
7. **对 ONE 有价值的创新**: **Solving original Whisper's non-streaming 30s window latency!** `StreamingWhisperEngine` implements **LocalAgreement overlapping sliding-window chunked transcription** (e.g., 1.6s chunk + 0.4s overlap + committed-prefix stability), compression-ratio hallucination filtering, and **Arabic dialect normalization** (Gulf/Levantine/Egyptian colloquial → normalized Arabic/MSA hints) over dual local backends (`whisper.cpp` CLI/Metal when installed + Apple on-device `SFSpeechRecognizer`).
8. **与 ONE 现有架构的冲突**: Original Python Whisper is batch-oriented (30s padded windows) and slow on macOS without Metal/CoreML; integrating it naively would break ONE's sub-500ms real-time voice & interpreter UX.
9. **原生实现难度**: **Medium** (Swift sliding-window chunker + LocalAgreement stabilizer + Arabic dialect normalizer + dual `whisper.cpp`/Apple Speech backend).
10. **实际接入成本及资源需求**: Native Swift `StreamingWhisperEngine` uses `< 25 MB` RAM; optional offline `whisper.cpp` `medium`/`large-v3-turbo` Q5_0 requires ~1.0–1.5 GB disk & ~1.5 GB Unified Memory.

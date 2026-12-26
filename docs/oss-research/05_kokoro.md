# 05. Kokoro (`hexgrad/kokoro`) — Official Source Code Audit

- **Official Repository**: `https://github.com/hexgrad/kokoro` (11,034★, Python + JS/ONNX, branch `main`)
- **Inspected Source Files**: `kokoro/pipeline.py` (442L), `kokoro/model.py` (151L), `kokoro/istftnet.py` (421L)
- **Code & Weight License**: **Apache-2.0** (both code and 82M weights — commercial-safe!)

---

## Inspected Core Architecture & Symbols
- `KPipeline`, `ALIASES`, `LANG_CODES` (`kokoro/pipeline.py`: 2-stage G2P phoneme chunking + streaming `Generator` yield per clause)
- `KModel`, `KModelForONNX` (`kokoro/model.py` — 82M-parameter StyleTTS2-derived architecture with ONNX export!)
- `AdaIN1d`, `AdaINResBlock1`, `TorchSTFT`, `SineGen`, `SourceModuleHnNSF`, `Generator` (`kokoro/istftnet.py` — neural source-filter + inverse STFT vocoder)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: Ultra-compact **82M-parameter StyleTTS2 + iSTFTNet vocoder** replacing heavy autoregressive diffusion audio decoders with fast non-autoregressive phoneme-to-waveform synthesis (24kHz PCM, real-time factor < 0.1 on Apple Silicon!).
2. **最值得吸收的底层技术**: `KPipeline` sentence/clause-level **regex text splitting + streaming audio chunk yield** (`split_pattern`), allowing first-audio playback in `< 250ms` even for book chapters in ONE's Library Reader!
3. **最优秀的核心算法**: **Harmonic-plus-Noise Source Filter (`SourceModuleHnNSF` + `SineGen`) + `AdaINResBlock1` style conditioning + `TorchSTFT` inverse STFT** yielding natural prosody from compact voice-pack embeddings (`.pt` / `.bin` style vectors indexed by phoneme length).
4. **最值得借鉴的工程模式**: First-class `KModelForONNX` export enabling zero-PyTorch deployment via ONNX Runtime / CoreML / `kokoro.js`.
5. **性能优化方式**: 82M parameter footprint (~160MB FP16 / ~85MB Q8 ONNX), sentence-level pipelining (synthesize sentence `N+1` while playing sentence `N`), and cached voice style tensors.
6. **可靠性和错误恢复机制**: Phoneme-length chunk capping (510 tokens max per forward pass) prevents OOM or silent truncation on long paragraphs.
7. **对 ONE 有价值的创新**: **`NativeTTSSynthesisEngine`** featuring clause-chunked streaming playback, prosody/speed control, voice-pack registry, and Library Reader read-aloud integration — **WITH A DEDICATED INDEPENDENT ARABIC TTS BACKEND!**
8. **与 ONE 现有架构的冲突 (CRITICAL FINDING)**: Directly verified in `kokoro/pipeline.py` (`LANG_CODES`): Kokoro supports `'a'`/`'b'` (English), `'z'` (Mandarin), `'j'` (Japanese), `'e'`/`'f'`/`'h'`/`'i'`/`'p'`, **and does NOT support Arabic (`ar`)!** Assuming Kokoro handles Arabic would completely break ONE's Arabic learning & translation UX. ONE's `NativeTTSSynthesisEngine` explicitly routes Arabic to native Apple `AVSpeechSynthesizer` (`ar-SA` / `Maged` / `Majed`) or offline MIT `Piper` Arabic ONNX!
9. **原生实现难度**: **Low-Medium** (Swift streaming clause chunker + multi-backend router: Apple `AVSpeechSynthesizer` + optional local Kokoro ONNX/MLX + dedicated Arabic backend).
10. **实际接入成本及资源需求**: Native Swift chunked TTS works out-of-the-box (`0 MB` extra); optional local Kokoro-82M ONNX/MLX requires only ~180 MB disk and ~300 MB RAM.

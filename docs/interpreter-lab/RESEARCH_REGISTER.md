# Research register

Last reviewed: 2026-12-13. Re-check vendor documentation and repository activity before adopting any component. A repository being useful for research does not mean its weights, datasets, or hosted APIs are licensed or priced suitably for production.

## Primary live-translation systems

### Google Gemini 4 Live Translate
- Official model documentation: https://docs.cloud.google.com/gemini/platform/models/gemini/4-live-translate
- Official launch notes: https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-live-gemini-4-live-translate/
- Why it matters: dedicated continuous speech-to-speech translation, synchronized input/output transcripts, a persistent bidirectional WebSocket session, documented 16 kHz mono PCM input and 24 kHz PCM output, and support for Arabic plus Simplified/Traditional Chinese.
- Test in One: retain as the primary production route while validating translation configuration, source/target hints, audio chunk size, partial transcript behavior, speaker echo handling, and actual p50/p95 latency. Google's guide recommends 100 ms audio chunks; One currently captures smaller frames, so compare aggregated 20/40/60/100 ms uplink packets without losing onset audio.
- Important product distinction: this is a translation-specific interpreter model, not a general turn-based voice agent. Keep translation streaming separate from planning/chat workflows.

### OpenAI Realtime Translation
- Official guide: https://developers.openai.com/api/docs/guides/realtime-translation
- Cookbook implementation guide: https://developers.openai.com/cookbook/examples/voice_solutions/realtime_translation_guide
- Why it matters: a dedicated continuous translation session that returns translated audio and transcript deltas while the speaker is still talking; the guide distinguishes interpreter sessions from assistant/voice-agent sessions and shows one session per target language for listen-along translation.
- Test in One: keep as a research comparator only until cost, credentials, language-pair quality, latency, and concurrency are verified. Do not switch production routing or activate paid calls as part of an unapproved experiment.

### Apple Live Translation (product UX reference)
- Apple Support: https://support.apple.com/en-mide/123185
- Why it matters: a concrete UX benchmark for live conversation, translated audio through supported AirPods, transcript sharing in the Translate app, and use of iPhone microphones in noisy environments.
- Test in One: compare turn-taking, first useful translation, transcript readability, microphone placement guidance, translated speech, interruption recovery, and noisy-room behavior. Apple does not publish its proprietary implementation, so do not present guesses about its internal architecture as facts.

## Open-source streaming and simultaneous translation

### WhisperLiveKit
- Repository: https://github.com/QuentinFuxa/WhisperLiveKit
- License shown in repository: Apache-2.0 for the project; check each model and dependency license independently.
- Why it matters: actively maintained self-hosted streaming ASR, speaker diarization, translation, native WebSocket APIs, incremental/diff protocol, Simul-Whisper/AlignAtt, LocalAgreement, Streaming Sortformer, and recent causal streaming ASR integrations.
- Test in One: run as an isolated benchmark worker, not as a production dependency initially. Measure Chinese and Arabic partial stability, first partial latency, GPU/CPU memory, throughput, language identification, and transcript revision behavior. Verify Qwen3-ASR and every downloaded model's license separately.

### SimulStreaming
- Repository: https://github.com/ufal/SimulStreaming
- Paper / project information: https://github.com/ufal/SimulStreaming
- Why it matters: simultaneous speech recognition plus LLM translation with explicit streaming policies such as AlignAtt and LocalAgreement; it demonstrates that repeatedly translating arbitrary tiny chunks is not equivalent to true simultaneous translation.
- Test in One: evaluate policy ideas and replay benchmarks on long-form recordings. The upstream setup describes substantial compute requirements for larger Whisper/LLM combinations; do not assume it can run economically on the production VPS.

### Meta Seamless Communication / SeamlessStreaming
- Repository: https://github.com/facebookresearch/seamless_communication
- Research page: https://ai.meta.com/research/publications/seamless-multilingual-expressive-and-streaming-speech-translation/
- Model overview: https://ai.meta.com/resources/models-and-libraries/seamless-communication-models/
- Why it matters: streaming speech-to-text and speech-to-speech translation, with a learned read/write policy that decides when to emit target language and when to wait for more context. This is a useful reference for avoiding premature, fragmented output.
- Licensing caution: the repository contains components with different licenses; the SeamlessStreaming model weights are marked CC-BY-NC 4.0 in the repository. Do not deploy non-commercial model weights in a commercial product without an appropriate license.

### sherpa-onnx
- Repository: https://github.com/k2-fsa/sherpa-onnx
- Documentation: https://k2-fsa.github.io/sherpa/onnx/
- Why it matters: local streaming ASR, VAD, diarization, endpointing, speech enhancement, and deployment targets including Node.js, WebAssembly, Android, and iOS.
- Test in One: evaluate streaming Chinese models and available Arabic models separately. The existence of a framework does not establish that a production-quality streaming model exists for every target language; maintain an explicit per-language inventory.

## Evaluation methods to reuse

- Simultaneous translation policies: AlignAtt, LocalAgreement, and learned read/write decisions.
- Streaming text stability: track provisional revisions, committed prefixes, and the delay before a phrase can be safely finalized.
- Speech translation quality: use human review plus text metrics; BLEU/chrF alone cannot fully assess adequacy, terminology, or naturalness.
- Long-form behavior: use authentic continuous audio, not only sentence-sliced clips. Measure whether the system handles pauses, restarts, names, numbers, code-switching, and overlapping speakers.
- Runtime behavior: collect end-to-end timestamps and resource metrics under controlled bandwidth, jitter, packet loss, echo, and background noise.

## Adoption rules

1. Verify repository activity, release state, license, model-weight license, dataset terms, and hardware requirements at the time of each experiment.
2. Benchmark a candidate offline or in a separate worker before routing any production traffic to it.
3. Keep the current primary route and a tested fallback available during experiments.
4. No paid provider, cloud GPU, hosted API, or increased production usage is enabled without a clear cost estimate and approval.
5. Record rejected options and the evidence for rejection; do not silently substitute a weaker or non-commercial model.


## Fresh review — 2026-12-13

### Provider transport contracts (do not mix)
- Google Gemini 4 Live Translate guide (reviewed 2026-12-13): https://docs.cloud.google.com/gemini/platform/models/gemini/4-live-translate — 16 kHz mono little-endian PCM16 input, 24 kHz PCM16 output, recommends 100 ms input chunks. Arabic and Chinese are supported. This is the current primary route; retain 20 ms capture but evaluate 40/60/100 ms transport aggregation separately.
- OpenAI Realtime Translation guide and API reference (reviewed 2026-12-13): https://developers.openai.com/api/docs/guides/realtime-translation and https://developers.openai.com/api/reference/cli/resources/realtime — dedicated translation endpoint streams transcript/audio deltas while source audio arrives. WebSocket input is 24 kHz mono PCM16 and the current reference says the engine consumes 200 ms frames; smaller chunks are buffered by the service. The model page lists $0.034/min and the Free tier is unsupported. Comparator only; no key, paid call, or routing change is authorized.

### Streaming ASR candidates
- Qwen3-ASR repository/model docs: https://github.com/QwenLM/Qwen3-ASR and https://huggingface.co/docs/transformers/main/model_doc/qwen3_asr — Apache-2.0 repository/package license; 0.6B and 1.7B checkpoints list Arabic, Chinese, and English among 30 supported languages, with offline and streaming inference. Official language list does not identify Levantine Arabic as a separately validated dialect. Model card does not provide a production-ready VRAM floor in the cited docs; do not estimate one. Keep it as an offline isolated candidate, not a VPS dependency.
- WhisperLiveKit latest reviewed release: https://github.com/QuentinFuxa/WhisperLiveKit/releases — v0.2.28 dated 2026-11-22; Apache-2.0 project code. Release notes include streaming ASR and Apple Silicon MLX backend work. Individual backend packages and model weights have separate terms and hardware requirements; check before use. Its Qwen3 causal streaming notes previously described the causal streaming mode as English-only, so do not infer Arabic streaming parity from offline Qwen3-ASR coverage.
- Meta SeamlessStreaming model card: https://huggingface.co/facebook/seamless-streaming — 2.5B parameter streaming model; supports 96-language streaming ASR, 101 source languages and 96 text target languages, but only 36 speech-output targets. The checkpoint is CC-BY-NC-4.0 and approximately 8 GB of model files in the repository listing; reject for commercial production use unless licensing changes or permission is obtained.
- sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx and https://k2-fsa.github.io/sherpa/onnx/ — useful deployment/runtime framework for streaming ASR, VAD and endpointing across Node/WASM/mobile. Model coverage is model-specific; the framework alone is not proof of a robust Arabic/Levantine model. No new dependency is added.

**Adoption decision:** retain Gemini Live as current production route; continue transport-only experiments without changing the default. Qwen3-ASR is the strongest low-cost research candidate to test on the user's Apple Silicon laptop first, but actual real-time factor, memory, Arabic/Levantine error rate, and streaming revision quality must be measured before any deployment decision.


## Fresh review — 2026-12-16

### OpenAI Realtime Translation guide and model page
- Official guide: https://developers.openai.com/api/docs/guides/realtime-translation — reviewed 2026-12-16. It describes a dedicated continuously streaming translation session, transcript deltas and translated audio while source audio is arriving; WebRTC is recommended for browser media and WebSocket for server-provided raw audio. It explicitly says to keep appending audio including silence and to drain `session.close` through `session.closed` so final output is not lost.
- Official reference: https://developers.openai.com/api/reference/cli/resources/realtime — WebSocket audio is 24 kHz mono PCM16; translation engine frames are 200 ms, with shorter appends buffered and longer appends split. This is an endpoint-specific contract and must not be copied to Gemini's 16 kHz route.
- Official model/pricing: https://developers.openai.com/api/docs/models/gpt-realtime-translate and https://developers.openai.com/api/docs/pricing — current listed rate is $0.034/min; Free tier unsupported. Comparator only; no paid usage approved.

### Qwen3-ASR official repository/model inventory
- https://github.com/QwenLM/Qwen3-ASR — reviewed 2026-12-16. Qwen3-ASR-0.6B and 1.7B list Arabic, Chinese, English and additional languages; repository reports offline and streaming inference. Arabic is listed as a language, but the documented dialect list does not establish Jordanian/Levantine quality. Project license is Apache-2.0 (https://github.com/QwenLM/Qwen3-ASR/blob/main/LICENSE). Model deployment memory/throughput must be measured on actual hardware; no production VPS sizing claim is made.

**Decision:** keep the existing production provider unchanged. The bounded preview scheduler in PR #518 is zero-provider-cost and does not add a vendor, model, API key, hardware, or runtime cost. OpenAI remains a paid comparator, not enabled.

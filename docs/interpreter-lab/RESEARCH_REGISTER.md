# Research register

Last reviewed: 2026-12-12. Re-check vendor documentation and repository activity before adopting any component. A repository being useful for research does not mean its weights, datasets, or hosted APIs are licensed or priced suitably for production.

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

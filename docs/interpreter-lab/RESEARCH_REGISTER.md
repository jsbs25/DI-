# Research Register

Last reviewed: 2026-12-25. Public sources only; prices and availability vary by region/date.

| Resource | Date/licence | Coverage and relevance | Cost/hardware | Decision |
|---|---|---|---|---|
| Qwen realtime translation docs: https://docs.qwencloud.com/developer-guides/speech/realtime-translation | Vendor hosted service; proprietary | Vendor states 60 languages; 29 audio+text output including Chinese, English and Arabic; incremental text/audio and diarization | Paid: listed realtime models bill 7 input-audio tokens/sec and 12.5 output-audio tokens/sec; token prices vary by region | Research only; not enabled or approved. 2.3s is vendor claim, not our measurement. |
| Qwen3.8 LiveTranslate: https://www.alibabacloud.com/help/en/model-studio/qwen3-8-livetranslate-flash-realtime | Vendor model docs updated 2026-12-02 | 60-language audio understanding; 29-language speech output; hotwords and speaker detection | Singapore listed prices: $7.5/M input-audio tokens, $20/M text output, $30/M audio output; confirm region and discounts before cost review | Do not activate without explicit approval. |
| SimulStreaming: https://github.com/ufal/SimulStreaming | MIT repository licence | Whisper 99 source languages to EuroLLM 35 targets; simultaneous ASR/translation; AlignAtt and LocalAgreement | README describes optimized 1–2 GPU setup (Whisper large-v3 + EuroLLM 9B); smaller distilled models possible | Research benchmark candidate; check individual model licences. |
| simulstream: https://github.com/hlt-mt/simulstream | Apache-2.0; 2025 toolkit; EMNLP Demos paper October 2026 | Continuous audio, incremental and re-translation modes, browser demo, fine-grained latency/quality/flicker metrics | Python 3.11 tested; backend compute depends on selected models | Strong evaluation methodology candidate. |
| Paper: https://aclanthology.org/2026.emnlp-demos.8/ | EMNLP 2026, October | Explains fragmented StreamST evaluation; supports continuous long-form, re-translation and latency/flicker reporting | Research toolkit, no hosted inference price | Adopt evaluation concepts. |
| WhisperLiveKit language matrix: https://github.com/QuentinFuxa/WhisperLiveKit | Verify pinned model/backend licences before use | Whisper backend includes Arabic, Chinese, English; SenseVoiceSmall backend has narrower coverage and omits Arabic | Hardware depends on model/backend; profile before assuming VPS feasibility | Candidate local ASR research; Arabic dialect quality unverified. |
| W3C Media Capture: https://www.w3.org/TR/mediacapture-streams/ | W3C specification | Browser microphone capture, permission and constraints; not speech recognition | No inference cost; device support varies | Browser baseline contract. |

## Open questions
- No verified MSA/Jordanian dialect real-audio results in this repository.
- No iOS Safari/PWA or Android Chrome/PWA latency matrix found.
- VAD/endpointing must be measured separately from translation cadence; silence must not gate interim output.
- Vendor headline latency is not comparable without identical audio, event definitions, hardware/network and decoding policy.

# One Live Interpreter — Research Register

Reviewed 2026-12-21. Research informs experiments; it does not imply adoption or measured quality.

| Area | Source and verified finding | License / cost / hardware | Decision |
|---|---|---|---|
| Hosted simultaneous speech translation | [Qwen real-time audio/video translation](https://docs.qwencloud.com/developer-guides/speech/realtime-translation), documentation updated 2026-12-03. Describes 60 languages including Arabic, Chinese and English; incremental translated text, provisional `stash`, item IDs, and incremental audio deltas. Documentation says translation is normally generated during streaming, not only after speech ends. | Hosted service; not an open-source model license. Metered pricing and regional availability must be checked before any use. No production enablement authorized. | Useful protocol reference. Prototype only after explicit cost review. |
| Streaming ASR | [Qwen3-ASR repository](https://github.com/QwenLM/Qwen3-ASR). README says streaming inference currently requires vLLM; streaming mode does not support batch inference or timestamps. Supports Arabic, Chinese and English. | Repository/model license and exact model-weight terms must be verified from the pinned release/model card before redistribution. vLLM implies a GPU-oriented serving path; no paid GPU authorized. Hosted API pricing is separate. | Candidate for offline/server lab evaluation, not assumed suitable for the current production VPS. |
| Streaming ASR service coverage | [Alibaba Cloud ASR model documentation](https://help.aliyun.com/en/model-studio/asr-model/). Lists Arabic and many Chinese varieties for streaming ASR model families. | Hosted service; check current region-specific price, retention and terms before use. | Coverage listing is not proof of Jordanian dialect accuracy. Require local test corpus. |
| Audio capture | [W3C Media Capture and Streams](https://w3c.github.io/mediacapture-main/). `getUserMedia` requires permission and valid active document context; supported constraints are browser-dependent. | Web standard; no model license or API charge. Hardware and browser permission behavior vary. | Feature-detect capabilities; do not assume exact sample-rate constraints are honored. |
| Safari/WebRTC | [WebKit WebRTC capture overview](https://webkit.org/blog/7763/a-closer-look-into-webrtc/). Documents Safari's user-controlled capture permission/device behavior. | Browser implementation; no API charge. | Validate on real iOS devices, including PWA lifecycle and audio-route changes. |
| Simultaneous translation policy | [Google Research, Re-translation versus Streaming for Simultaneous Translation (IWSLT 2020)](https://research.google/pubs/re-translation-versus-streaming-for-simultaneous-translation/). Studies re-translation with bounded revisions as a competitive baseline. | Research paper; not a deployable model. | Supports testing controlled revisions rather than assuming append-only output is always best. |
| Stable-prefix research | [Dynamic Lagging using Stable-Prefix Training for Simultaneous Translation](https://arxiv.org/abs/2609.05799), submitted 2026-09-05. Studies stable-prefix training and latency/quality trade-offs in cascaded translation. | Research paper; no production model or service license implied. | Use stable-prefix and revision metrics; paper's reported language pairs do not establish Arabic results. |

## Open questions
- Public, comparable streaming price and regional availability for hosted translation.
- Exact model-card license and hardware profile for each pinned Qwen3-ASR checkpoint.
- MSA vs Jordanian/Levantine word error rate on a locally consented corpus.
- iOS Safari/PWA background and Bluetooth route behavior under sustained capture/playback.
- Translation quality and latency for Chinese↔Arabic under continuous speech.

No paid provider was enabled and no GPU was provisioned during this research.

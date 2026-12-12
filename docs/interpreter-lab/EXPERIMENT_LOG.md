# Experiment log

## 2026-12-12 — PCM uplink packetization profile

**Question:** should One's current 20 ms PCM16 capture frames be aggregated before uplinking to Gemini 4 Live Translate?

**Source guidance:** Google's official Gemini 4 Live Translate documentation recommends sending 100 ms chunks to balance throughput and latency: https://docs.cloud.google.com/gemini/platform/models/gemini/4-live-translate

**Test scope:** deterministic transport simulation at 16 kHz, mono, PCM16. Each 20 ms capture frame contains 640 bytes of PCM payload. The experiment validates byte preservation, channel separation, contiguous sequence handling, malformed frame rejection, and tail flushing.

| Target chunk | Frames/packet | Packets/second | PCM bytes/packet | Max extra buffering | Average extra buffering |
|---:|---:|---:|---:|---:|---:|
| 20 ms | 1 | 50.0 | 640 | 0 ms | 0 ms |
| 40 ms | 2 | 25.0 | 1,280 | 20 ms | 10 ms |
| 60 ms | 3 | 16.7 | 1,920 | 40 ms | 20 ms |
| 100 ms | 5 | 10.0 | 3,200 | 80 ms | 40 ms |

**Result:** 100 ms reduces message count by 80% versus 20 ms, but delays the first frame in each batch by up to 80 ms. The actual impact on provider latency, transcript stability, and translation accuracy is not measured by this transport simulation.

**Decision:** do not change the production default. Keep 20 ms capture/uplink until a same-audio, same-provider A/B test with real network conditions proves a better end-to-end outcome.

**Next experiment:** replay the same consented Chinese ↔ Arabic speech set through 20/40/60/100 ms packetization. Collect first source transcript, first translated text, first translated audio, p50/p95 latency, ASR CER/WER, human-rated translation adequacy, partial revisions, dropped frames, and reconnect behavior. Include iOS Safari/PWA, Android Chrome/PWA, and desktop browsers where device access is available.

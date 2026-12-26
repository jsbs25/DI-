# ONE Native Intelligence Engine — Third-Party Open-Source License & Compliance Audit

All 10 studied open-source projects were inspected directly from their official GitHub repositories. ONE strictly separates **code licenses** from **model weight licenses** and enforces `ONE_PAID_SERVICES_ALLOWED = false`.

| # | Project | Official Repository | Code License | Weight License | Commercial Safe for ONE? | ONE Adoption Strategy |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **FLUX** | `black-forest-labs/flux` | Apache-2.0 | `FLUX.1-schnell`: **Apache-2.0**; `FLUX.1-dev`: **Non-Commercial v1.1.1** | `schnell`: **YES** / `dev`: **NO** | Absorb DiT conditioning & flow-matching architecture in native Swift; allow only `FLUX.1-schnell` (Apache-2.0) or native CoreImage/ImagePlayground for production |
| 2 | **Wan2.1** | `Wan-Video/Wan2.1` | Apache-2.0 | **Apache-2.0** (1.3B & 14B) | **YES** | Absorb 3D causal VAE chunking & offload scheduler; native `AVAssetWriter` + optional Wan2.1 1.3B/server adapter |
| 3 | **DeepSeek** | `deepseek-ai/DeepSeek-R1` & `DeepSeek-V3` | MIT | R1: **MIT**; V3: **DeepSeek Model License** | **YES** | Absorb `<think>` verification & MLA context budgeting in model-independent Swift reasoning engine + optional local MIT `DeepSeek-R1` distilled via Ollama |
| 4 | **Whisper** | `openai/whisper` | MIT | **MIT** | **YES** | Absorb log-Mel framing, compression-ratio hallucination gate & sliding-window LocalAgreement streaming + optional `whisper.cpp` (MIT) |
| 5 | **Kokoro** | `hexgrad/kokoro` | Apache-2.0 | **Apache-2.0** (82M) | **YES (EN/ZH/JA)** — **No Arabic** | Absorb clause-chunked iSTFTNet streaming pipeline for EN/ZH; route Arabic to dedicated Apple `AVSpeechSynthesizer ar-SA` / MIT `Piper` Arabic backend |
| 6 | **NLLB-200** | `facebookresearch/fairseq` (`ref=nllb`) | MIT | **CC-BY-NC 4.0 (NON-COMMERCIAL!)** | **NO (Weights Restricted!)** | **BLOCK CC-BY-NC weights from commercial defaults!** Absorb FLORES-200 BCP-47 tag routing (`zho_Hans`↔`arb_Arab`↔`eng_Latn`) & chrF++/back-translation QC, paired with **Apache-2.0 / MIT** weights (`Qwen2.5` Apache-2.0, `MADLAD-400` Apache-2.0, `OPUS-MT` CC-BY-4.0) |
| 7 | **Mem0** | `mem0ai/mem0` | Apache-2.0 | N/A (Engine) | **YES** | Absorb 2-phase fact extraction & `ADD / UPDATE / DELETE / NOOP` reconciliation + entity linking directly into native `MemoryService` (preserving `夫妻001`/`夫妻002` isolation) |
| 8 | **OpenHands** | `All-Hands-AI/OpenHands` + `software-agent-sdk` | MIT | N/A (Agent SDK) | **YES** | Absorb typed Action-Observation EventStream, isolated worktree/branch dev workflow & sandbox guards in `AutonomousDevEngine` |
| 9 | **Agent S** | `simular-ai/Agent-S` | Apache-2.0 | N/A (GUI Agent) | **YES** | Absorb `Worker` reflection + `ACI` (`OSWorldACI`) grounding combining `AXUIElement` + `VisionOCRService` + real CoreGraphics HID across all authorized macOS apps |
| 10 | **vLLM** | `vllm-project/vllm` | Apache-2.0 | N/A (Serving Engine) | **YES (GPU Server)** | Absorb PagedAttention KV-cache budgeting, continuous-batching queue & dynamic load/unload in `UnifiedModelRuntimeScheduler`; use native `MLX`/`Ollama`/`llama.cpp` on Apple Silicon and `vLLM` on CUDA/ROCm servers |

## NOTICE Preservation Rule
No third-party Python/C++ source code from these 10 repositories was blindly copied into `ONEJarvisCore`; all 13 ONE Native Intelligence Engine subsystems are clean-room native Swift implementations inspired by audited architectural patterns. Any optional external runtime (`whisper.cpp`, `kokoro`, `mflux`, `ollama`, `vllm`) installed by the user retains its upstream `LICENSE` and `NOTICE` verbatim.

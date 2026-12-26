# ONE Native Intelligence Engine — Architecture Comparison & Fusion Blueprint

Synthesizes all 10 official GitHub source-code audits (`docs/oss-research/01_flux.md` … `10_vllm.md`) into ONE's unified **13-Subsystem Native Intelligence Engine** on branch `feat/one-native-intelligence-engine` (`EARTH ONE v91.0.0` / `9100`).

---

## 1. Source Architecture vs ONE Native Fusion Matrix

| OSS Project | Core Upstream Mechanism Audited | Conflict / Constraint on macOS ONE | ONE Native Subsystem & Adapter | License Safety |
| :--- | :--- | :--- | :--- | :--- |
| **1. FLUX** | MMDiT + `prepare_fill`/`prepare_kontext` + `time_shift` Rectified Flow | 12B CUDA weights heavy on laptop; `FLUX.1-dev` is Non-Commercial | `NativeVisionGenerationEngine` (Swift flow-schedule & CoreImage/ImagePlayground + optional Apache-2.0 `FLUX.1-schnell`/MLX adapter) | **Apache-2.0 only** (`dev` blocked) |
| **2. Wan2.1** | 3D Causal VAE + `WanT2V`/`WanI2V` + stage offload | 14B diffusion too heavy for real-time laptop; needs chunked checkpoints | `NativeVideoGenerationEngine` (T2V/I2V checkpointable pipeline + real macOS `AVAssetWriter` H.264/HEVC assembly + optional Wan2.1 1.3B/server adapter) | **Apache-2.0** |
| **3. DeepSeek** | `MLA` + `DeepSeekMoE` + `<think>` self-verification | 671B server-scale; ONE must stay model-independent | `DeepSeekReasoningPatternEngine` (structured `<think>` decomposition, hypothesis verify, root-cause replanning over local MIT `deepseek-r1` / free Gateway / symbolic core) | **MIT** |
| **4. Whisper** | 30s log-Mel encoder-decoder + compression-ratio hallucination filter | Original Whisper is non-streaming (high latency) | `StreamingWhisperEngine` (LocalAgreement overlapping sliding-window incremental ASR + Arabic dialect normalizer + `whisper.cpp`/Apple Speech dual backend) | **MIT** |
| **5. Kokoro** | 82M StyleTTS2 + `iSTFTNet` + clause-chunked `KPipeline` | **NO Arabic support** in Kokoro `LANG_CODES` | `NativeTTSSynthesisEngine` (clause-chunked streaming EN/ZH Kokoro/Apple TTS + **dedicated Arabic TTS backend** `AVSpeechSynthesizer ar-SA`/Piper MIT) | **Apache-2.0** + MIT |
| **6. NLLB** | FLORES-200 BCP-47 dialect tags + MoE + chrF++ eval | **NLLB-200 weights are CC-BY-NC 4.0 (Non-Commercial!)** | `MultilingualTranslationEngine` (BCP-47 `zho_Hans`↔`arb_Arab`↔`eng_Latn` routing, glossary lock, Arabic root/morphology for Library, back-translation QC; **CC-BY-NC blocked**, uses Apache-2.0/MIT models) | **Apache-2.0 / MIT** (`CC-BY-NC` blocked!) |
| **7. Mem0** | 2-phase fact extraction + `ADD/UPDATE/DELETE/NOOP` + entity graph | Python/OpenAI defaults violate offline & `ONE_PAID_SERVICES_ALLOWED=false` | Upgraded `MemoryService.shared` (`reconcileFactWithMem0Protocol` + `KnowledgeGraphEngine` link, preserving `memories.json` & `夫妻001`/`夫妻002`) | **Apache-2.0** |
| **8. OpenHands** | Agent Canvas + typed Action–Observation EventStream + sandbox | Heavy Docker-per-chat on laptop | `AutonomousDevEngine` (immutable EventStream, repo inspector, isolated `feat/*` worktree workflow, diff/test verifier, hard `main`/prod fence) | **MIT** |
| **9. Agent S** | `Worker` reflection + `ACI` OCR/visual grounding + `resize_coordinates` | Python `pyautogui` + paid vision APIs | `AgentSDesktopGrounding` fused onto `JarvisDesktopControlRuntime.shared` (`AXUIElement` + `VisionOCRService` `25ms` + real CoreGraphics HID across all 7 Mac apps) | **Apache-2.0** |
| **10. vLLM** | V1 `EngineCore` + continuous batching `Scheduler` + `KVCacheManager` | CUDA/ROCm server engine — not native Apple Silicon Metal primary | `UnifiedModelRuntimeScheduler` (KV/Unified-Memory block budgeting, priority preemption, concurrency limiter, Apple Silicon `Ollama`/`MLX`/`llama.cpp` + remote `vLLM` adapter) | **Apache-2.0** |

---

## 2. Unified 13-Subsystem ONE Native Intelligence Engine (`OneNativeIntelligenceEngine.swift`)

1. **Reasoning Engine**: `DeepSeekReasoningPatternEngine` + `CognitiveIntelligenceCore` + `IntentUnderstandingEngine`
2. **Memory Engine**: `MemoryService` (7-tier + Mem0 `ADD/UPDATE/DELETE/NOOP` + `夫妻001`/`夫妻002` fence) + `KnowledgeGraphEngine`
3. **Computer Use Engine**: `JarvisDesktopControlRuntime` + `AgentSDesktopGrounding` + `NativeCursorIntelligenceEngine` + `VisionOCRService`
4. **Voice Engine**: `StreamingWhisperEngine` + `NativeTTSSynthesisEngine` (EN/ZH + dedicated Arabic backend) + `FullDuplexVoiceAgent`
5. **Translation Engine**: `MultilingualTranslationEngine` (ZH↔AR↔EN, MSA/dialect, glossary, Arabic root/morphology, CC-BY-NC license fence)
6. **Vision Engine**: `NativeVisionGenerationEngine` (T2I/Inpaint/Kontext + CoreImage/ImagePlayground + Apache-2.0 FLUX.1-schnell adapter)
7. **Video Engine**: `NativeVideoGenerationEngine` (T2V/I2V checkpointing + real `AVAssetWriter` MP4 assembly + optional Wan2.1 adapter)
8. **Development Engine**: `AutonomousDevEngine` (OpenHands EventStream + repo inspector + isolated worktree/diff/test workflow)
9. **Model Runtime**: `UnifiedModelRuntimeScheduler` (vLLM-style KV/memory budgeting, priority queue, Apple Silicon local + server vLLM, `ONE_PAID_SERVICES_ALLOWED = false`)
10. **Task Orchestrator**: `AutonomousTaskEngine` + `MultiAgentOrchestrator` (10 native roles) + `JarvisUnifiedDispatcher`
11. **Permission Manager**: `PermissionManager` + `SecurityKernel` + `ExecutionGovernanceEngine`
12. **Verification Engine**: `VerificationEngine` + `AutonomousTaskVerifier` + `JarvisUltimateEvaluationEngine`
13. **Recovery Engine**: `AutonomousTaskRecovery` + `NativeCursorIntelligenceEngine` (12-class failure recovery) + `AutonomousTaskMemory` (restart recovery)

# 03. DeepSeek (`DeepSeek-R1` & `DeepSeek-V3`) — Official Source Code Audit

- **Official Repositories**: `https://github.com/deepseek-ai/DeepSeek-R1` (92,116★) & `https://github.com/deepseek-ai/DeepSeek-V3` (105,063★, Python)
- **Inspected Source Files**: `DeepSeek-V3/inference/model.py` (808L), `DeepSeek-V3/inference/generate.py` (185L), `DeepSeek-V3/LICENSE-MODEL` (91L), `DeepSeek-R1/LICENSE` (21L)
- **Code & Weight Licenses**:
  - `DeepSeek-R1`: **MIT** (code & weights, including Qwen/Llama distilled checkpoints!)
  - `DeepSeek-V3`: Code **MIT**; Weights **DeepSeek Model License** (permissive commercial with standard responsible-use restrictions)

---

## Inspected Core Architecture & Symbols
- `ModelArgs`, `ParallelEmbedding`, `Linear`, `ColumnParallelLinear`, `RowParallelLinear`, `RMSNorm`, **`MLA` (Multi-Head Latent Attention)**, `MLP`, **`Gate`**, **`Expert`**, **`MoE`**, `Block`, `Transformer` (`inference/model.py`)
- `sample`, `generate`, `main` (`inference/generate.py`)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: **Multi-Head Latent Attention (`MLA`)** compressing Key-Value states into a low-rank latent vector (`kv_lora_rank`) + **Fine-Grained DeepSeekMoE** with auxiliary-loss-free load balancing (`Gate` + shared/routed `Expert`s) + **GRPO Reinforcement Learning** producing explicit `<think>…</think>` self-verification chains.
2. **最值得吸收的底层技术**: Structured `<think>` reasoning/verification separation (separating internal hypothesis exploration, error diagnosis, and self-correction from final committed tool actions) and FP8 block-wise quantization (`fp8_cast_bf16.py` + `kernel.py`).
3. **最优秀的核心算法**: **Group Relative Policy Optimization (GRPO)** teaching models to verify intermediate steps, backtrack on contradictions, and refine plans before emitting final output.
4. **最值得借鉴的工程模式**: Minimal, zero-bloat 808-line reference inference implementation (`inference/model.py`) with clean tensor-parallel primitives (`ColumnParallelLinear`/`RowParallelLinear`) and explicit context-window YaRN RoPE scaling.
5. **性能优化方式**: MLA cuts KV cache memory by ~90% for long contexts; sparse MoE activates only ~37B of 671B parameters per token; FP8 native GEMM kernels.
6. **可靠性和错误恢复机制**: Explicit separation of reasoning trace vs validated final answer prevents truncated or malformed reasoning from corrupting downstream tool execution.
7. **对 ONE 有价值的创新**: `DeepSeekReasoningPatternEngine` giving ONE JARVIS structured `<think>` decomposition, hypothesis comparison, root-cause failure diagnosis, and dynamic replanning — **strictly independent of any single model provider** (works over local Ollama `deepseek-r1:7b/14b`, free ONE Gateway, or deterministic symbolic fallback!).
8. **与 ONE 现有架构的冲突**: Full 671B DeepSeek-V3/R1 cannot run on a laptop; ONE must consume distilled 7B–14B local weights (Ollama/MLX, MIT) or free ONE AI Gateway endpoints while keeping planning/tool control inside native Swift.
9. **原生实现难度**: **Low-Medium** for ONE's model-independent `DeepSeekReasoningPatternEngine` in Swift; **Low** for local Ollama `deepseek-r1` distilled adapter.
10. **实际接入成本及资源需求**: Zero paid APIs (`ONE_PAID_SERVICES_ALLOWED = false`); optional local `deepseek-r1:8b/14b` runs on 16GB Apple Silicon via Ollama/MLX.

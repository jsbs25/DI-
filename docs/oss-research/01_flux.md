# 01. Black Forest Labs / FLUX — Official Source Code Audit

- **Official Repository**: `https://github.com/black-forest-labs/flux` (26,116★, Python, branch `main`)
- **Inspected Source Files**: `src/flux/model.py` (143L), `src/flux/sampling.py` (364L), `model_licenses/LICENSE-FLUX1-dev` (54L)
- **Code License**: **Apache-2.0**
- **Weight Licenses**:
  - `FLUX.1 [schnell]`: **Apache-2.0** (commercial-safe, 4-step distilled!)
  - `FLUX.1 [dev]`: **FLUX.1 [dev] Non-Commercial License v1.1.1** (non-commercial & non-production — MUST NOT be shipped as commercial default!)

---

## Inspected Core Architecture & Symbols
- `FluxParams`, `Flux`, `FluxLoraWrapper` (`src/flux/model.py`)
- `get_noise`, `prepare`, `prepare_control`, `prepare_fill`, `prepare_redux`, `prepare_kontext`, `time_shift`, `get_lin_function` (`src/flux/sampling.py`)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: Hybrid **Double-Stream (MMDiT) + Single-Stream DiT** transformer fusing dual text encoders (T5-XXL dense semantics + CLIP-L pooled style/composition) via Rotary Position Embeddings (RoPE) across image patches & text tokens.
2. **最值得吸收的底层技术**: Resolution-aware `time_shift` flow-matching schedule (`get_lin_function` dynamically shifting timestep density by image token count) and unified conditioning adapters (`prepare_fill` for inpainting, `prepare_control` for Canny/Depth, `prepare_kontext` for instruction-guided image editing).
3. **最优秀的核心算法**: **Rectified Flow / Optimal-Transport Flow Matching** with velocity prediction, enabling 4-step generation on `FLUX.1-schnell` without classifier-free guidance overhead.
4. **最值得借鉴的工程模式**: Single unified conditioning interface (`prepare_*`) feeding one immutable `Flux` backbone, avoiding forked pipelines for T2I, fill/inpainting, control, and editing.
5. **性能优化方式**: FP8/NF4/Q4 weight quantization, sequential CPU/GPU component offload (`ae` / `t5` / `clip` / `model`), and 4-step timestep distillation (`schnell`).
6. **可靠性和错误恢复机制**: Deterministic seeded latent noise (`get_noise(seed)`), explicit OOM offload boundaries, and modular LoRA wrapper (`FluxLoraWrapper`) isolation.
7. **对 ONE 有价值的创新**: Unified visual generation & editing task state machine (`T2I` / `Inpaint` / `Kontext Edit` / `Style Redux`) with resolution-aware step budgeting and deterministic seed reproducibility.
8. **与 ONE 现有架构的冲突**: Official PyTorch/CUDA repo requires ~12–24GB VRAM; macOS Apple Silicon requires native Swift `CoreImage` / `ImagePlayground` or MLX (`mflux` Apache-2.0) / remote self-hosted adapter rather than bundling PyTorch CUDA directly into `EARTH ONE.app`.
9. **原生实现难度**: **Medium-High** (native Swift conditioning/task scheduler + CoreImage/ImagePlayground integration = Low/Medium; full 12B DiT Metal weights = external optional local MLX/server backend).
10. **实际接入成本及资源需求**: Native Swift `NativeVisionGenerationEngine` (~0 MB extra app bloat); optional local `FLUX.1-schnell` 4-bit MLX weights require ~6–8 GB Unified Memory on Apple Silicon (16GB+ Mac recommended).

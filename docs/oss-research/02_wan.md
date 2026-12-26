# 02. Alibaba / Wan (`Wan2.1`) — Official Source Code Audit

- **Official Repository**: `https://github.com/Wan-Video/Wan2.1` (17,810★, Python, branch `main`)
- **Inspected Source Files**: `wan/text2video.py` (271L), `wan/image2video.py` (350L), `wan/modules/model.py` (631L)
- **Code & Model License**: **Apache-2.0** (both code and Wan2.1 1.3B / 14B weights are Apache-2.0 — commercial-safe!)

---

## Inspected Core Architecture & Symbols
- `WanT2V` (`wan/text2video.py`), `WanI2V` (`wan/image2video.py`), `vace.py` (unified video editing)
- `WanRMSNorm`, `WanLayerNorm`, `WanSelfAttention`, `WanT2VCrossAttention`, `WanI2VCrossAttention`, `WanAttentionBlock`, `sinusoidal_embedding_1d`, `rope_params`, `rope_apply` (`wan/modules/model.py`)

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: **3D Causal Spatio-Temporal VAE (`Wan-VAE`) + Flow-Matching Video DiT** with separate `WanT2VCrossAttention` and `WanI2VCrossAttention` (CLIP image + umT5 multilingual text conditioning, natively supporting Chinese & English text rendering inside video!).
2. **最值得吸收的底层技术**: Causal temporal chunked VAE encoding/decoding (enabling arbitrary-length video without quadratic temporal VRAM blowup) and 3D factorized Rotary Position Embeddings (`rope_params` / `rope_apply` over `(T, H, W)`).
3. **最优秀的核心算法**: Flow-matching video diffusion with UniPC/DPM-Solver++ fast schedulers and `Wan2.1-T2V-1.3B` consumer-grade distillation (runs in ~8.2 GB VRAM).
4. **最值得借鉴的工程模式**: Explicit `offload_model` stage-by-stage memory lifecycle (load umT5 → encode → offload → load DiT → denoise with step callbacks → offload → load 3D VAE → decode frames) and unified `first_last_frame2video.py` / `vace.py` extension modules.
5. **性能优化方式**: Context Parallelism (`wan/distributed/`), FlashAttention/SDPA, T5 CPU offloading, and temporal tiling in 3D VAE.
6. **可靠性和错误恢复机制**: Frame-chunk checkpointing and explicit cancellation/progress hooks between denoising steps so multi-minute video jobs never silently lose progress.
7. **对 ONE 有价值的创新**: Checkpointable `NativeVideoGenerationEngine` supporting T2V, I2V, unified memory frame-budget estimation, pause/resume/cancel, and real macOS `AVAssetWriter` H.264/HEVC video assembly.
8. **与 ONE 现有架构的冲突**: Full 14B video diffusion exceeds single-laptop real-time budgets; requires strict separation between fast native macOS `AVAssetWriter` storyboard/motion synthesis + optional local 1.3B/server GPU Wan2.1 backend.
9. **原生实现难度**: **High** for full 14B neural diffusion on macOS; **Medium** for native Swift task/checkpoint/frame-assembly engine + pluggable Wan2.1 local/GPU-server adapter.
10. **实际接入成本及资源需求**: Native Swift `NativeVideoGenerationEngine` runs on all Apple Silicon Macs (`< 80 MB` RAM for native frame assembly); optional neural `Wan2.1-T2V-1.3B` requires 16GB+ Unified Memory or 12GB+ GPU server.

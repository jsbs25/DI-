# 06. Meta / NLLB (`NLLB-200` via `facebookresearch/fairseq`) — Official Source Code Audit

- **Official Repository**: `https://github.com/facebookresearch/fairseq` (32,196★, Python, branch `nllb`)
- **Inspected Source Files**: `examples/nllb/modeling/README.md` (288L, `ref=nllb`), `examples/nllb/modeling/train/train_script.py` (294L, `ref=nllb`)
- **Code License**: **MIT**
- **Model Weight License (CRITICAL COMPLIANCE FINDING)**: **CC-BY-NC 4.0 (NON-COMMERCIAL ONLY)** — explicitly stated in `examples/nllb/modeling/README.md`: *"All models are licensed under CC-BY-NC 4.0 available in LICENSE.model.md"*.

---

## Inspected Core Architecture & Symbols
- FLORES-200 200-language BCP-47 script-aware tagging (`zho_Hans`, `zho_Hant`, `arb_Arab`, `arz_Arab`, `ars_Arab`, `eng_Latn`)
- Sparsely Gated Mixture-of-Experts (`flores_200_full_moe`, MoE-128), Expert Output Masking, Curriculum Learning, Online Distillation, Hydra config (`train/conf/cfg/default.yaml`)
- Evaluation methodology: `spBLEU(SPM-200)` & `chrF++` across 40,602 translation directions

## 10-Dimension Architecture Extraction

1. **最优秀的架构设计**: Script-qualified **FLORES-200 BCP-47 Language Routing** (`arb_Arab` Modern Standard Arabic vs `arz_Arab` Egyptian vs `ars_Arab` Najdi/Gulf Arabic vs `apc_Arab` Levantine vs `zho_Hans` Simplified Chinese) fed into a unified multilingual encoder-decoder with Sparsely Gated MoE specialization.
2. **最值得吸收的底层技术**: Explicit script+dialect routing tags, sentence-boundary long-text segmentation with glossary placeholder preservation, and automated quality checking (`chrF++` / back-translation semantic consistency).
3. **最优秀的核心算法**: **Sparsely Gated MoE + Expert Output Masking** preventing cross-lingual interference between high-resource (English/Chinese) and morphologically rich Arabic dialects.
4. **最值得借鉴的工程模式**: Declarative Hydra configuration separating language-pair routing tables, tokenizer profiles, and quality evaluation benchmarks.
5. **性能优化方式**: Distilled 600M/1.3B dense student models via Online Distillation from the 54B MoE teacher, plus CTranslate2 INT8 quantization for fast offline CPU/Apple Silicon inference.
6. **可靠性和错误恢复机制**: Back-translation round-trip divergence check catching dropped clauses, hallucinated numbers, or untranslated glossary terms before surfacing results to the user.
7. **对 ONE 有价值的创新**: **`MultilingualTranslationEngine`** implementing FLORES-200 BCP-47 routing (`zho_Hans` ↔ `arb_Arab` / Gulf / Levantine / Egyptian ↔ `eng_Latn`), domain terminology glossary lock, long-document sentence chunking, Arabic morphological root/stem lookup (for ONE Library!), and back-translation verification.
8. **与 ONE 现有架构的冲突 (CRITICAL LICENSE FENCE)**: **NLLB-200 weights are CC-BY-NC 4.0** and MUST NOT be used for commercial ONE features! ONE strictly enforces a license fence rejecting CC-BY-NC weights from production defaults and routes offline/local translation to **Apache-2.0 / MIT / CC-BY-4.0 commercial-safe backends**: `Qwen2.5` (Apache-2.0 via local Ollama), `google/madlad400` (Apache-2.0), `Helsinki-NLP/opus-mt` (CC-BY-4.0), and native macOS `Translation` / offline lexicon fallback!
9. **原生实现难度**: **Medium** (Swift BCP-47 router + glossary lock + Arabic dialect/root analyzer + chunker + back-translation verifier + license-safe backend adapter).
10. **实际接入成本及资源需求**: Native Swift translation orchestration + offline glossary/morphology engine (`< 15 MB` RAM); optional local `Qwen2.5-7B` or `MADLAD-400` Q4 backend uses ~2–4 GB Unified Memory.

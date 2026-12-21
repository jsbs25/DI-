# ONE-ULI 全球主流语言与语音模型深度横向对比 (`MODEL_COMPARISON.md`)

> 所有参数量、延迟量级、离线能力与许可证均依据官方论文、仓库与模型卡核查；未实测项目明确标注“论文/官方报告值”，不伪造本机实测成绩。

## 1. 语音识别（ASR）模型对比

| 模型 / 体系 | 架构 | 参数量 | 原生流式 | 约旦/黎凡特阿语能力 | 离线运行 | 商用许可证 | 算力门槛 | ONE 选型定位 |
| :--- | :--- | :--- | :---: | :--- | :---: | :--- | :--- | :--- |
| **Whisper large-v3-turbo** (Faster-Whisper / Whisper.cpp) | Transformer Enc-Dec | ~809M | ❌（需滑窗+LocalAgreement） | 中-高（MSA 强，口语偶有标准化） | ✅ | **MIT**（可商用） | INT8 2–4GB VRAM / Apple Silicon CoreML | 离线与私有部署主力多语/阿语 ASR 适配器 |
| **w2v-BERT 2.0** (`facebook/w2v-bert-2.0`) | 24L Conformer SSL | ~580M | ⚠️ 需因果微调 | 极高微调潜力（143 语预训练） | ✅ | **MIT**（可商用） | 微调需 24GB GPU；推理 ~2GB | ONE 阿语方言实验室未来专属 ASR 微调底座 |
| **sherpa-onnx Zipformer** (zh-en) | 因果 Zipformer + RNN-T/CTC | ~30–70M | ✅ 原生 | **无（仅中/英）** | ✅ 极佳 | **Apache-2.0** | 单核 CPU 即可实时（RTF<0.3） | 中/英纯离线极速流式 ASR（严禁路由阿语） |
| **Qwen3-ASR**（Sidecar） | Audio Encoder + LLM | 1.7B / 0.6B | ✅ 流式/分块 | 中-高（含多方言） | ✅（私有 GPU） | **Apache-2.0** | 4–8GB VRAM | 可选开源自托管多语/阿语流式 ASR 适配器 |
| **Gemini Live / Transcribe Live** | 闭源多模态流式 | 未公开 | ✅ 原生 | 高（现有线上主路） | ❌ 仅云端 | 闭源 API（商业条款） | 云端 API | 现有生产主路（保留，通过 Adapter 解耦防锁定） |

## 2. 神经机器翻译（NMT）与多语翻译模型对比

| 模型 / 体系 | 架构 | 参数量 | 语境窗口 | 约旦阿语→中文 | 离线运行 | 商用许可证 | ONE 选型定位 |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| **NLLB-200 (600M / 3.3B)** | Transformer Enc-Dec | 600M–54.5B | 单句 | 中（支持 `ajp_Arab`→`zho_Hans`） | ✅ | **⚠️ CC-BY-NC 4.0（禁商用）** | **仅限离线科研对照基准，禁止进生产** |
| **OPUS-MT / MarianNMT** | 6L+6L Transformer | 70M–300M | 单句 | 中-低（需先做约旦→MSA 归一化） | ✅ 极佳（CPU） | **MIT / CC-BY-4.0**（需逐卡核查） | 纯离线/弱网极速直译适配器（配合 ONE 方言前置归一化） |
| **Qwen3-8B (Ollama/MLX/vLLM + LoRA)** | Decoder-only LLM | 8B (Q4 ~5.2GB) | 8K–32K 多轮语境 | 高（支持术语/语义约束/方言提示） | ✅（本机已验证可用） | **Apache-2.0**（可商用） | 私有化/本地主力上下文翻译与语义精修引擎 |
| **SeamlessM4T v2 / SeamlessStreaming** | w2v-BERT 2.0 + UnitY2 + EMMA | ~2.3B | 句级/流式 | 中（MSA 优，缺课堂术语注入） | ✅（需 GPU） | **⚠️ CC-BY-NC 4.0（禁商用）** | **架构研究参考对象，严禁复制权重入生产** |
| **LibreTranslate / Argos (OpenNMT)** | CTranslate2 Transformer | 50M–200M | 单句 | 中-低（多经英文中转） | ✅（自托管） | **AGPLv3 / MIT**（注意 AGPL 边界） | 独立服务化开源兜底适配器（网络隔离调用） |

## 3. 语音生成（TTS）与直接语音到语音（S2S）对比

| 模型 / 体系 | 架构 | 首包延迟（官方/论文） | 离线运行 | 阿语发音质量 | 商用许可证 | ONE 选型定位 |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| **Piper (VITS ONNX)** | 剪枝 VITS | <60ms（CPU） | ✅ 极佳 | 中（强依赖前端变音+G2P） | **MIT** | 纯离线零依赖 CPU TTS 兜底 |
| **Kokoro-82M** | 精简 StyleTTS 2 | <100ms | ✅ | 有限（英/中佳） | **Apache-2.0** | 超轻量高自然度中/英 TTS |
| **CosyVoice 2/3** | LLM + Causal Flow Matching | ~150ms（双向流式） | ✅（GPU） | 中-高 | **Apache-2.0** | 私有化流式高表达力 TTS（禁用未经授权克隆） |
| **SeamlessExpressive (PRETSSEL)** | Expressivity Enc + Unit Vocoder | 离线/准流式 | ✅（GPU） | 中 | **Custom SEAMLESS_LICENSE** | 仅研究韵律迁移机制 |
| **StreamUni / Moshi / Direct S2S** | Unified Speech LM / Dual-Stream | 200ms–1.5s | ✅（GPU） | 低-中（缺阿中专项） | 视底座（MIT/Apache/CC-BY） | 纳入 ONE Direct S2S 实验分支对照评测 |

## 4. 关键选型结论（零供应商锁定矩阵）

1. **禁止引入生产的高风险权重**：SeamlessM4T v2、SeamlessStreaming、NLLB-200、Aya-23（均受 CC-BY-NC 4.0 限制），以及未获商业授权的 pyannote 预训练权重。
2. **ONE-ULI 推荐的可商用开源自托管技术栈**：
   - **流式/离线 ASR**：`sherpa-onnx Zipformer`（中/英，Apache-2.0）+ `Faster-Whisper / Whisper.cpp large-v3-turbo`（多语/阿语，MIT）+ 可选 `Qwen3-ASR`（Apache-2.0）+ 远期 `w2v-BERT 2.0`（MIT）微调约旦专属头。
   - **翻译与语义精修**：`Qwen3` 系列（Apache-2.0，支持本地 Ollama/vLLM 与 LoRA）+ `Marian/OPUS-MT`（CC-BY-4.0，离线轻量层）+ 现有生产链路通过统一 `TranslationAdapter` 接入。
   - **语音合成**：`Piper`（MIT，纯离线）+ `CosyVoice 2 / Kokoro-82M`（Apache-2.0，流式高自然度）+ 阿语变音/G2P 预处理。
   - **阿拉伯语语言学**：ONE 自研 TypeScript **Arabic Morphology & Dialect Engine**（零外部依赖、亚毫秒离线执行）+ 参考 CAMeL Tools（MIT）与 SHAMS 评测范式。

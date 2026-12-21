# ONE-ULI 开源技术清单与许可证合规审查档案 (`OPEN_SOURCE_INVENTORY.md`)

> **铁律**：严禁未经许可证审查即复制模型权重、数据集或训练代码。本清单严格划分 **🟢 商用允许（Permissive）**、**🟡 需注意传染性/门控条款（Conditional）** 与 **🔴 禁止商用入生产（Non-Commercial / Restricted）** 三类。

---

## 🟢 一、商用允许（可直接自托管、修改并用于 ONE 生产）

| 类别 | 项目 / 模型 | 许可证 | 离线支持 | 备注与合规要求 |
| :--- | :--- | :--- | :---: | :--- |
| **ASR** | OpenAI Whisper (`large-v3-turbo` 等) | MIT | ✅ | 保留版权声明即可商用与微调 |
| **ASR** | Faster-Whisper / CTranslate2 | MIT | ✅ | CPU/GPU INT8 加速推理 |
| **ASR** | whisper.cpp | MIT | ✅ | Apple Silicon CoreML/Metal 与纯 CPU 推理 |
| **ASR** | `facebook/w2v-bert-2.0` (HF 编码器权重) | MIT | ✅ | 允许商业微调约旦/黎凡特专属 CTC/Transducer |
| **ASR** | sherpa-onnx / Icefall / Zipformer (zh-en) | Apache-2.0 | ✅ | 仅用于中/英离线流式；需逐权重核查数据集协议 |
| **ASR** | Qwen3-ASR | Apache-2.0 | ✅ | 支持多语及阿拉伯语，私有 GPU 可商用 |
| **NMT** | MarianNMT 框架 | MIT | ✅ | 高性能 C++ 离线翻译推理与训练 |
| **NMT** | OPUS-MT（多数 Helsinki-NLP 模型） | CC-BY-4.0 | ✅ | 需署名并核查单个模型卡语料来源 |
| **LLM** | Qwen3-8B / Qwen2.5 系列（含 LoRA 微调） | Apache-2.0 | ✅ | 商业友好，本机 Ollama 已检出 `qwen3:8b` |
| **TTS** | Piper (VITS ONNX) | MIT | ✅ | 极速 CPU 离线合成（需核查单音色语料协议） |
| **TTS** | Kokoro-82M | Apache-2.0 | ✅ | 轻量高自然度流式 TTS |
| **TTS** | CosyVoice 2 / 3 | Apache-2.0 | ✅ | 双向流式 TTS（须关闭未经授权的声音克隆） |
| **Arabic NLP** | CAMeL Tools（代码框架） | MIT | ✅ | 可参考其形态学与方言分析范式 |
| **OCR / PDF** | `tesseract.js` / `pdfjs-dist` / `PaddleOCR` | Apache-2.0 | ✅ | `tesseract.js` 与 `pdfjs-dist` 已内置于 ONE 仓库 |
| **运行时** | ONNX Runtime (`onnxruntime-node`) / WebAssembly / Core ML | MIT / Apache-2.0 | ✅ | 本地量化与端侧推理基础设施 |
| **向量与存储** | `sqlite-vec` / `better-sqlite3` | MIT / Apache-2.0 | ✅ | 已内置于 ONE，用于本地语义记忆与术语检索 |

---

## 🟡 二、条件受限（使用前必须隔离或额外审查）

| 类别 | 项目 / 模型 | 许可证 | 风险点 | ONE 处理策略 |
| :--- | :--- | :--- | :--- | :--- |
| **NMT 服务** | LibreTranslate | AGPLv3 | 网络交互触发 AGPL 源码披露义务 | 仅作为独立部署外部 HTTP 微服务通过 `TranslationAdapter` 调用，不内嵌其源码 |
| **说话人日志** | `pyannote.audio` / `Diart` 预训练权重 | 代码 MIT；**权重 Gated / 商业需另购** | HF 权重常带商业限制或需商业许可 | 不打包 pyannote 受限权重；默认使用 ONE 自研零依赖声学特征声纹或纯 Apache/MIT 嵌入模型 |
| **语音表达** | SeamlessExpressive | Custom `SEAMLESS_LICENSE` | 含防深度伪造与特定使用条款限制 | 仅作学术研究参考，不直接用于生产 |
| **阿拉伯语数据集** | MADAR / JODA / SHAMS / MGB-2/3 | 各学术协议（多为科研限定或需签数据协议） | 不可未经授权直接混入商用模型权重 | 仅作公开学术指标参考与评测方法借鉴；ONE 生产训练仅使用明确授权或自有审核语料 |

---

## 🔴 三、禁止直接商用入生产（仅限内部科研对照）

| 类别 | 项目 / 模型 | 许可证 | 禁令说明 |
| :--- | :--- | :--- | :--- |
| **S2S / S2T** | Meta SeamlessM4T v1 / v2 | **CC-BY-NC 4.0** | 非商业许可，**严禁**复制权重进入 ONE 商业生产 |
| **Streaming S2T** | Meta SeamlessStreaming | **CC-BY-NC 4.0** | 非商业许可，仅借鉴 EMMA 动态读/写思想 |
| **NMT** | Meta NLLB-200（全部尺寸权重） | **CC-BY-NC 4.0** | 非商业许可，仅可作非商业离线研究对照 |
| **Multilingual LLM** | Cohere Aya-23 / Aya-Expanse（NC 权重） | **CC-BY-NC 4.0** | 非商业许可，严禁用于生产 |

---

## 许可审查执行门禁
ONE-ULI 的 `ModelRegistry` 与 `LanguageKnowledgeStore` 强制字段 `license` 与 `commercialAllowed: boolean`：
- 任何 `commercialAllowed === false` 的模型条目，**AdaptiveModelRouter 在生产路由模式下自动硬屏蔽**，仅允许在 `mode: 'research_benchmark'` 下参与离线研究对照，防止误上线。

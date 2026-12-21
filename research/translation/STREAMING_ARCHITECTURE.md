# ONE-ULI 实时流式架构研究与设计 (`STREAMING_ARCHITECTURE.md`)

## 1. 为什么传统流式方案在阿↔中同传中频繁失败？

1. **语序跨度大（VSO / 后置定语 vs SVO / 前置定语）**：阿拉伯语动词常在句首、形容词/关系从句在名词之后、否定词（如 `ما...ش`、`لم`、`لن`）与主语可能跨越多个词。简单按固定字数或盲目 Wait-k（如 $k=2$）提前输出中文，极易在句尾出现否定或主宾翻转时整句重刷。
2. **双言制与课堂停顿**：约旦大学课堂教授常在阐述概念时停顿 0.5–1.0 秒思考（例如 `يعني... عشان هيك...`），固定短静音切句（300–500ms）会把完整思想切碎。
3. **音频积压雪崩**：弱网重连时若不按采集时间戳（TTL）丢弃过期帧，旧音频涌入导致延迟从 1s 滚雪球至 10s+。
4. **字幕闪烁（Flicker）**：每次 ASR 增量变化就整句重译并覆写 UI，导致读者眼睛无法跟踪。

---

## 2. 固定分块 vs 动态分块对比研究

| 维度 | 固定分块（Fixed Chunking） | 动态分块（Dynamic Semantic/Acoustic Chunking） | ONE-ULI 采用策略 |
| :--- | :--- | :--- | :--- |
| **触发条件** | 固定时间窗（如每 1000ms / 2000ms） | VAD 能量谷底 + 重叠上下文 + 语速估计 + 句法/语义完整性信号 | **混合动态分块为主，硬最大窗（如 3.2s）作防饿死兜底** |
| **延迟可预测性** | 高（确定性周期） | 中-高（短句极快，长从句自动延展） | 通过 `maxWaitMs` 与 `minEmitTokens` 双重护栏保证上限 |
| **断词/断义风险** | 高（极易在阿语三辅音词中段或复合否定中间切开） | 低（在词边界、连词/关系词非悬挂处切分） | 结合阿拉伯语连词悬挂检测（`لأن`、`عشان`、`الذي`、`ولكن`、`ما`） |
| **计算浪费** | 静音/停顿期仍空转推理 | 静音门控挂起推理，仅高信噪比语音段计算 | 声学 VAD + Hangover 350ms + 重叠尾窗 240ms |

---

## 3. 流式 READ / WRITE 策略与稳定性算法对比

| 算法 | 来源 | 核心机制 | 优点 | 缺陷 | ONE-ULI 吸收方式 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wait-k** | Ma et al. (ACL 2019) | 先读 $k$ 个源词元，随后读一写一 | 简单确定，AL 可控 | 无法适应语序重排与信息密度波动 | 仅作为冷启动基线与基准对照组 |
| **EMMA** | SeamlessStreaming | 多头单调注意力自适应 READ/WRITE | 端到端低延迟 | 依赖 CC-BY-NC 权重，黑盒不可注入规则 | 吸收“动态按置信度 READ/WRITE”思想 |
| **LocalAgreement-n** | Liu et al. / WhisperLiveKit | 连续 $n$ 次滑窗输出最长公共前缀即锁定 | 极大幅度降低闪烁，模型无关 | 前缀锁定过晚增加稳定延迟 | 用于源文 ASR 与目标译文双端前缀稳定 |
| **StreamUni Speech-CoT** | ICT/CAS (2025) | 在单一 LSLM 内联合做转写→截断→翻译 | 语境完整 | 全程重型大模型成本与延迟高 | 吸收“语义先于输出”的显式中间态思想 |
| **ONE-ULI Semantic-First + Revision Budget** | **ONE 自研** | **USIR 语义槽完整度 + LocalAgreement-2 + 修订预算（Revision Budget）** | 兼顾首字速度、阿中倒装准确度与低闪烁 | 需要语义解析层低耗时（<5ms） | **ONE-ULI 核心流式稳定引擎** |

---

## 4. ONE-ULI 四态字幕生命周期与修订预算

系统严格区分以下四种状态（禁止混为一谈）：

1. **`tentative_asr`（临时识别结果）**：刚从增量 ASR 收到、尚未经过两次窗口一致确认的源文片段，仅展示为浅色预览，不触发昂贵精修模型。
2. **`provisional_tx`（暂定翻译）**：当稳定前缀达到最小可译语义单元（或超过 `maxWaitMs`），轻量快速层输出的草稿译文；允许在修订预算内修改。
3. **`stable_prefix`（稳定翻译前缀）**：经过 LocalAgreement 确认且 USIR 语义槽（主/谓/否定极性）无冲突的前缀；**进入冻结保护区**，除非触发高严重度语义反转（如句尾出现否定词 `مش / لا / ليس` 或修订预算允许），否则**禁止回滚重写**，彻底消除屏幕闪烁。
4. **`final`（最终翻译）**：端点完成（强终结符 / 语义完整停顿 / 说话人切换）后由自适应计算路由器决定“零成本晋升”或“强模型语义精修”，落盘并进入可选上下文记忆。

---

## 5. 端到端处理流水线与分阶段耗时口径

```text
Audio Capture (Mic / System / LiveKit)
  → Audio Normalization (PCM16 16kHz Mono, DC Removal, Peak/RMS/SNR Check)
  → Noise Reduction (Spectral Floor / Adaptive Gate)
  → VAD (Energy + ZCR + 350ms Hangover + 240ms Pre-Roll)
  → Backpressure Ring Buffer (Size + 1200ms TTL Guard)
  → Incremental ASR (Chunked / Streaming Adapter + Overlap Context)
  → Language & Dialect ID (Script + Lexicon + Jordanian/Levantine/MSA)
  → Universal Semantic Layer (USIR: Roles, Negation, Tense, Entities, Uncertainty)
  → Read/Write & Stability Policy (Semantic-First + Revision Budget)
  → Adaptive Model Router (Lightweight / Strong / Verification Tier)
  → Incremental Translation (Glossary-First + Uncertainty Guard + Stability Lock)
  → Subtitle Output (4-State Wire Event) + Optional TTS / Direct S2S Experimental Branch
```

### 严格分阶段延迟分离原则（严禁混为一谈）
所有观测点与报告必须独立记录 P50 / P90 / P95 / P99：
- `captureToIngestMs`（音频采集到服务端接收，含网络传输）
- `queueWaitMs`（缓冲区与并发队列等待耗时）
- `asrInferenceMs`（模型 ASR 推理耗时）
- `semanticAnalysisMs`（方言+形态学+USIR 语义分析耗时）
- `translationInferenceMs`（翻译模型推理耗时）
- `firstAsrMs`（首次部分识别时间，初期目标 ≤800ms，优化目标 ≤400ms）
- `firstMeaningfulTxMs`（首次有意义翻译时间，初期目标 ≤1.5s，优化目标 ≤1.0s）
- `stableTxMs`（稳定翻译前缀锁定时间，初期目标 ≤2.5s，优化目标 ≤1.5s）
- `finalTxMs`（最终定稿时间）

---

## 6. 独立 Direct Speech-to-Speech 实验分支设计

在主模块化流式引擎之外，架构保留独立的 `DirectS2SExperimentBranch`（通过 `StreamingAdapter` 接口接入）：
- 主链路（Modular Cascade + USIR）：优先保障术语可控、否定精确、约旦方言可追溯与零锁定可替换。
- 实验分支（Direct S2S）：支持接入 Gemini Live / 开源 Moshi / 未来开源 S2S 模型，与主链路在**完全相同的 ONE Benchmark 音频测试集**上对比端到端延迟、BLEU/chrF、语义完整度与成本，以实测数据而非概念偏好驱动演进。

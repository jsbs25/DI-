# ONE-ULI 新旧架构对照与模块化演进图 (`ARCHITECTURE_COMPARISON.md`)

## 1. 新旧架构核心对照

| 维度 | 旧架构 (`main@6ffb180`) | ONE-ULI 新架构 (`server/one-language-intelligence/`) | 兼容性与回滚保障 |
| :--- | :--- | :--- | :--- |
| **翻译编排模式** | 直接将文本/音频发给单供应商（Gemini Live / Google 免费端点） | 8 层独立内核：Perception → Streaming Cognition → Dialect/Arabic Lab → Universal Semantic (USIR) → Translation Intelligence → Multimodal Context → Adaptive Model Router → Knowledge & Local Intelligence | 旧主链路 `/ws/interpreter` 与 `/api/interpreter/*` 100% 保留，ONE-ULI 通过 `/api/uli/*` 及独立适配器并行运行，随时可零影响关闭 |
| **语义处理** | 无显式语义层，依赖提示词拼接 | 显式 **USIR（跨语言语义中间表示）**：谓词-论元、否定/双重否定作用域、条件/时态/语气、实体指代、歧义/不确定性标注与跨语言信息损失检测 | 与任意底层模型解耦，可独立单测与替换 |
| **阿拉伯语专项** | 26–34 条静态正则词表 | 原生 **Arabic Morphology & Dialect Engine**：三辅音词根提取、Forms I–X 词型（Wazn）、前后缀/附着代词切分、环缀否定 `ما...ش`、约旦城市/乡村/巴勒斯坦/黎凡特↔MSA 双轨对照与 G2P | 向后兼容现有 `dialectLexicon.ts` 与 `v3/arabicLinguistics.ts` |
| **模型路由** | 硬编码 `gemini-3.5-flash-lite` / `gemini-4-hydrogen` | `AdaptiveModelRouter`：Model/Capability/LanguagePair Registry + 许可证商用门控 + Health/P50-P99 延迟/成本监控 + **基于 ONE 实测评测分数选模型** | 所有外部模型通过 7 大统一 Adapter 接入，零供应商锁定 |
| **流式稳定性** | 单层 LocalAgreement-2，缺修订预算与语义门控 | 四态生命周期（`tentative_asr` → `provisional_tx` → `stable_prefix` → `final`）+ 固定/动态双分块 + USIR 语义 READ/WRITE + Revision Budget 防闪烁 | 严格区分临时、暂定、稳定、终稿四态 |
| **多模态与知识** | 分散且未关联实时翻译；缺审核学习闭环 | `MultimodalContextEngine`（黑板 OCR + PDF/课件 + 说话人时间戳接地）+ `LanguageKnowledgeStore`（来源/许可/冲突/审批/回滚）+ 12 步持续学习流水线 | 严守 `TranslationSecurityBoundary`，默认私有，训练默认 `consent=false` |
| **离线边界** | 边界模糊 | 严格代码级区分 `full_offline` / `weak_network` / `online_enhanced` 并实测本地运行时探测 | 严禁把联网能力标成离线 |

---

## 2. 旧架构流程图（保留为稳定基线）

```mermaid
flowchart LR
  UI["Frontend (OneInterpreter.tsx + audioEngine.ts)"] --> WS["/ws/interpreter (wsBridge.ts)"]
  WS --> GL["Gemini 4 Live Translate (Cloud)"]
  WS --> FB["Universal Fallback (Transcribe Live + Free Google / Gemini)"]
  WS --> V3["Interpreter V3 (Shadow / Partial)"]
  GL --> DB["interpreterDb (SQLite)"]
  FB --> DB
```

---

## 3. ONE-ULI 独立语言智能内核架构图

```mermaid
flowchart TD
  subgraph L1["1. Audio Perception Layer"]
    A1["PCM16 Normalize + DC Removal + SNR/RMS Quality"] --> A2["Adaptive Noise Gate + Energy/ZCR VAD + Hangover"]
    A2 --> A3["Backpressure Ring Buffer (Size + TTL) + Speaker Turn"]
  end

  subgraph L2["2. Streaming Cognition Layer"]
    S1["Fixed / Dynamic Chunker + Overlap Context"] --> S2["Incremental ASR Coordinator"]
    S2 --> S3["Language & Dialect Engine (MSA / JO-Urban / JO-Rural / PS / LEV / ZH)"]
  end

  subgraph L3["3. Universal Semantic Layer (USIR) & Arabic Lab"]
    U1["Arabic Morphology Engine (Roots, Wazn, Affixes, Negation, G2P)"] --> U2["USIR Builder (Roles, Negation/Double-Negation, Tense, Entities, Uncertainty)"]
    U2 --> U3["Cross-Lingual Semantic Memory & Fidelity Checker"]
  end

  subgraph L4["4. Multimodal Context & Knowledge Layer"]
    M1["Whiteboard OCR + PDF/Slides + Diarization Grounding"] --> U2
    K1["Versioned Knowledge Store (Provenance, License, Conflict, Rollback)"] --> T1
  end

  subgraph L5["5. Translation Intelligence & Stability Layer"]
    T1["Semantic-First READ/WRITE Policy + Revision Budget (4-State)"] --> T2["Uncertainty-Aware & Glossary-First Translator"]
    T2 --> T3["Self-Evaluator + Direct S2S Experimental Branch"]
  end

  subgraph L6["6. Adaptive Model Router & Local Intelligence"]
    R1["Registry (Model/Capability/LangPair) + License Gate"] --> R2["Benchmark-Driven Scorer + Health/Latency/Cost/Failover"]
    R2 --> R3["Local/Offline Runtime Probe (full_offline / weak_network / online_enhanced)"]
  end

  subgraph SEC["Translation Security Boundary"]
    B1["User/Session & 001/002 Isolation + PII Redaction + Opt-In Training Consent + Audit Log"]
  end

  L1 --> L2 --> L3 --> L5
  R2 -.-> S2
  R2 -.-> T2
  SEC -.-> L1
  SEC -.-> L4
  SEC -.-> L5
```

---

## 4. 工程目录映射（`server/one-language-intelligence/`）

```text
server/one-language-intelligence/
├── types.ts                      # 统一数据/错误/超时/取消协议与核心类型
├── index.ts                      # ONE-ULI 统一门面与引擎装配器
├── routes.ts                     # 增量、只读/可选 /api/uli/* 路由（零侵入旧接口）
├── adapters/
│   ├── contracts.ts              # 7 大标准适配器接口
│   └── builtinAdapters.ts        # 开源自托管 + 现有 ONE 链路 + 确定性离线适配器
├── perception/
│   └── audioPerception.ts        # 归一化、DC 去除、SNR/RMS 质检、降噪门、VAD、说话人分段
├── audio-stream/
│   └── ringBuffer.ts             # 背压感知 + TTL 过期淘汰环形音频缓冲区
├── streaming-asr/
│   └── streamingCoordinator.ts   # 固定/动态分块、重叠上下文、增量 ASR 生命周期
├── language-detection/
│   └── languageDetector.ts       # 多脚本+词法自动语种检测与代码切换识别
├── dialect-engine/
│   └── dialectClassifier.ts      # MSA/约旦城市/约旦乡村/巴勒斯坦/黎凡特/叙/黎/海湾/埃及分类器
├── arabic-lab/
│   ├── morphologyEngine.ts       # 词根提取、词型(Wazn)、形态切分、动词变位、名词屈折、变音提示、G2P
│   └── jordanianNormalizer.ts    # 约旦/黎凡特 ↔ MSA 双轨转换与中阿课堂术语词表
├── semantic-engine/
│   ├── usirBuilder.ts            # USIR 语义角色、否定/双重否定、条件、时态、实体、歧义与不确定度
│   └── fidelityChecker.ts        # 跨语言信息损失检测与语义一致性校验
├── translation-engine/
│   ├── stabilityController.ts    # 4 态字幕控制、Semantic-First READ/WRITE 与 Revision Budget
│   └── translationEngine.ts      # 术语优先、不确定性感知、阿→MSA→中对照与自适应计算翻译核心
├── speech-generation/
│   └── speechOrchestrator.ts     # TTS 编排（含阿语变音/G2P 前置）+ Direct S2S 独立实验分支
├── multimodal-context/
│   └── multimodalContext.ts      # 黑板 OCR、PDF/课件、说话人日志跨模态接地引擎
├── model-router/
│   └── adaptiveRouter.ts         # 注册表、商用许可门控、实测分路由、健康/延迟/成本/故障转移
├── knowledge-engine/
│   ├── knowledgeStore.ts         # 溯源、许可、去重、冲突检测、人工审核、回滚知识库
│   └── continuousLearning.ts     # 12 步安全自主持续学习闭环（严禁 AI 自动改生产模型）
├── memory/
│   └── semanticMemory.ts         # 受隐私隔离保护的跨语言长期语义记忆
├── local-inference/
│   └── capabilityProbe.ts        # full_offline / weak_network / online_enhanced 真实能力边界探测
├── telemetry/
│   └── metrics.ts                # 分阶段 P50/P90/P95/P99 耗时与吞吐遥测
├── security/
│   └── securityBoundary.ts       # 用户/会话/001-002 隔离、日志脱敏、训练授权默认拒绝、音频保留与审计
├── evaluation/
│   └── metrics.ts                # WER、CER、分层错误率、chrF、BLEU、AL、AP、闪烁率与自评校准
└── benchmarks/
    ├── datasets.ts               # 16 类场景固定测试集 + 隐藏测试集 + 真实场景占位规范
    └── runner.ts                 # ONE Translation Benchmark 统一执行器与版本对比
```

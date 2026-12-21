# ONE-ULI 技术差距分析 (`TECHNICAL_GAPS.md`)

> 本报告对照世界第一梯队语言智能架构与 ONE 仓库 `main@6ffb180` 真实代码现状，逐层列出工程差距与对应攻关计划，绝不用概念宣传掩盖缺口。

| 能力维度 | ONE 现状 (`main@6ffb180`) | 世界第一梯队 / ONE-ULI 目标 | 真实技术差距 | 对应攻关模块 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 音频感知与流式缓冲** | `wsBridge.ts` 存在 6 处真实缺陷（`universal_fallback` 僵尸看门狗误杀、开场队列漏 TTL、硬编码伪 RMS、定稿未释放 turn 锁等） | 真实 PCM16 RMS/SNR/DC 去除/自适应能量+ZCR VAD + 背压环形队列 + 精确分阶段计时 | 音频信号质量无真实度量，异常路径丢锁与误杀 | Phase 3 修复 + `perception/` & `audio-stream/` |
| **2. 流式认知与稳定控制** | `SubtitleStateMachineV3` 已实现 3 态，但仅按文本公共前缀，缺动态分块、语义槽完整度判断与修订预算（Revision Budget） | 4 态（`tentative_asr` / `provisional_tx` / `stable_prefix` / `final`）+ 固定/动态双分块策略 + 语义优先 READ/WRITE + 修订预算 | 缺少语义驱动的稳定前缀锁定与闪烁预算控制 | `streaming-asr/` + `translation-engine/stabilityController.ts` |
| **3. 跨语言语义中间层** | **完全缺失**（直接把 ASR 文本拼进提示词发给翻译模型） | 显式跨语言语义中间表示（USIR）：谓词-论元、否定/双重否定作用域、条件/时态/语气、实体/指代、歧义检测、跨语言信息损失校验 | 零显式语义中间层，否定与指代极易在流式翻译中丢失或幻觉补全 | `semantic-engine/`（USIR + Semantic Fidelity Checker） |
| **4. 阿拉伯语与约旦方言实验室** | `dialectLexicon.ts` 26 条 + `arabicLinguistics.ts` 34 条静态正则，无词根/词型/形态切分/动词变位/变音歧义/G2P | 完整 Arabic Morphology Engine（词根提取、Wazn 词型、前后缀切分、动词变位、名词屈折、环缀否定 `ما...ش`、约旦城市/乡村/巴勒斯坦/黎凡特↔MSA 对照与 G2P） | 仅词表替换，缺少形态学与句法-语义联动 | `arabic-lab/` + `dialect-engine/` |
| **5. 自主自适应模型路由** | `v3/multiModelRouter.ts` 硬编码 `gemini-3.5-flash-lite` 与 `gemini-4-hydrogen`，按规则选模型，不依赖 ONE 自测指标 | Model/Capability/LanguagePair Registry + Health/Latency(P50-P99)/Cost/Failover Controller + **基于 ONE 真实评测分数路由** + 许可证商用门控 | 存在供应商硬绑定，未以实测质量分数驱动调度 | `model-router/` + `adapters/` |
| **6. 自主语言知识与持续学习** | 仅有临时会话术语表与简单 `loraExporter.ts`，缺来源/许可/质量/冲突检测/人工审批/回滚闭环 | 版本化 Language Knowledge Store（去重、冲突检测、人工审核、回滚）+ 12 步 Continuous Language Improvement Pipeline | 缺数据治理与安全可控的持续演进机制 | `knowledge-engine/` + `memory/` |
| **7. 多模态课堂语境接地** | PDF/OCR 工具分散在图书馆与 AI 中心，未与实时同传语境融合 | 统一 Multimodal Context Engine：黑板 OCR、PDF 讲义、课件、说话人日志按时间戳对齐并参与代词/术语接地 | 课堂黑板与语音翻译完全割裂 | `multimodal-context/` |
| **8. 离线与端侧能力边界** | 部分模块混用云端与离线描述；本地 `ollama` / `onnxruntime` / 规则引擎未做严格分层探测 | 严格区分 `full_offline` / `weak_network` / `online_enhanced`，动态探测真实本地运行时，绝不虚标离线能力 | 离线能力边界未代码化验证 | `local-inference/` |
| **9. 评测体系与诚实度量** | `v3/eval/benchmarkSuite.ts` 仅含简单合成用例，缺 16 类专项场景、缺 chrF/BLEU/AL/AP/否定完整度/闪烁率与版本回归对比 | ONE Translation Benchmark：覆盖 16 类场景、固定/隐藏/真实三集分离、WER/CER/方言分层/chrF/BLEU/AL/AP/语义完整度/P50-P99 与跨版本 diff | 缺少系统性多维客观基准与防退化门禁 | `evaluation/` + `benchmarks/` + `telemetry/` |
| **10. 翻译安全与隐私边界** | 会话权限分散在 `routes.ts`，缺统一日志脱敏、训练授权默认拒绝、音频保留策略与模型版本审计 | 独立 `TranslationSecurityBoundary`：用户/会话/001-002 隔离校验、PII/密钥脱敏、训练授权默认 `false`、删除策略与不可抵赖审计日志 | 缺少专门面向语言智能与长期记忆的安全治理边界 | `security/` |

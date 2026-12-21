# ONE-ULI 原创技术创新提案 (`INNOVATION_PROPOSALS.md`)

> 本文件详细定义 ONE-ULI 区别于普通翻译封装器的 **7 项原创核心技术机制**，全部在本期工程实现中落地可运行代码与可验证单测/基准，不作空泛构想。

---

## 创新 1：Semantic-First Streaming Translation（语义优先流式翻译）
- **痛点**：传统流式翻译直接将未完整 ASR 字串喂给 MT，在 VSO 阿拉伯语 ↔ SVO 中文转换中因词序倒装与否定后置导致高频误译与整句重刷。
- **ONE 方案**：在增量译文生成之前，通过亚毫秒级 `UniversalSemanticEngine` 构建可修订的 **USIR（Universal Semantic Intermediate Representation）**：
  - 实时提取谓词（动词/伪动词）、论元/主宾线索、否定极性（含 `ما...ش`、`مش`、`لم`、`لن`、`فش` 与双重否定）、时态/体（`بـ` 进行体、`رح` 将来体）、条件关系（`إذا / لو / إن`）及悬挂连词。
  - **READ/WRITE 策略耦合 USIR**：若当前增量处于悬挂否定、悬挂介词/连词或未闭合条件从句，策略返回 `READ_WAIT`（有 `maxWaitMs` 上限防死等）；一旦核心语义槽闭合，立即返回 `WRITE_PROVISIONAL` 或 `COMMIT_STABLE`。
- **可验证指标**：在含否定/倒装的阿→中流式用例中，早期极性错误率显著低于盲目固定分块。

## 创新 2：Uncertainty-Aware Translation（不确定性感知翻译）
- **痛点**：现有商业大模型与神经翻译器遇到听不清、方言歧义（如无音标阿语同形异义词 `علم / درس / كتب`）或上下文缺失时，倾向于“脑补流畅废话”，严重违背学术与课堂忠实原则。
- **ONE 方案**：计算多因子不确定度 $U \in [0, 1]$：
  - 声学 SNR / ASR 置信度折减
  - 阿语未标音同形异义词冲突度
  - 未登录约旦方言词比例
  - 跨语言实体/数字/否定信息损失检出
  - 当 $U \ge \tau_{\text{warn}}$ 时：系统在译文元数据中显式标注 `uncertaintyMarkers`（含歧义候选释义），并在翻译约束中强制注入 `NO_HALLUCINATION_FILLER` 策略，绝不为了流畅凭空捏造原文不存在的事实。

## 创新 3：Cross-Lingual Semantic Memory（跨语言长期语义记忆）
- **痛点**：90 分钟大学课程或跨周系列讲座中，同一专业术语、人名、语法概念反复出现，普通翻译器每场从零开始。
- **ONE 方案**：在严格的 `TranslationSecurityBoundary`（用户级 + 会话级隔离、绝对尊重 001/002 边界、默认仅会话内存、持久化需显式授权）下维护结构化跨语言语义记忆：
  - 记录经确认的术语映射、课程核心实体、阿拉伯语词根族与用户偏好的学术译名；
  - 支持时间衰减 + 领域标签过滤 + 冲突告警（同一源词出现互斥译法时提示确认而非静默覆盖）。

## 创新 4：Adaptive Translation Computation（自适应翻译计算调度）
- **痛点**：把所有简单问候句与复杂长难句都发给重型大模型，导致延迟与成本失控。
- **ONE 方案**：基于 `SemanticComplexityScore`（句长、从句深度、否定/条件复杂度、方言密度、专业术语命中、不确定度）实施三级计算分配：
  - **Tier 0（轻量/本地/缓存晋升）**：高置信简单句、未变更稳定前缀零成本晋升、或本地轻量离线模型；
  - **Tier 1（标准均衡模型）**：中等复杂度 MSA 与常规会话；
  - **Tier 2（高精强模型 + 二次语义校验）**：仅对高风险、高不确定度、双重否定、约旦方言学术长句触发强模型精修 + `SemanticFidelityChecker` 二次校验（检测是否漏译否定、数字或强制术语）。

## 创新 5：Translation Stability Intelligence（翻译稳定性智能控制）
- **痛点**：字幕频繁回跳闪烁严重损害实时阅读体验。
- **ONE 方案**：在 `StabilityController` 中联合建模：
  - **LocalAgreement-2 稳定前缀冻结**（自动对齐阿语词边界与中文字符边界）
  - **Revision Budget（修订预算）**：每条字幕在进入 `stable_prefix` 后，普通措辞微调若未改变 USIR 语义极性/实体且修订代价超过剩余预算，则**冻结已展示前缀，仅追加尾部**；仅当检测到**语义反转（如否定极性变化、数字错误、术语违约）**时允许突破预算进行受控修订，并记录 `revisionReason` 与 `flickerScore`。

## 创新 6：Unified Speech-Language Representation（统一语音-语义-知识对照实验框架）
- **痛点**：业界对“模块化级联”与“端到端 Direct S2S”争论往往缺乏同集对照数据。
- **ONE 方案**：在 ONE-ULI 内同时提供模块化主引擎（Audio → ASR → Dialect/Morphology → USIR → Adaptive Translation → TTS）与独立 `DirectS2SExperimentBranch` 适配器接口，确保两者共享同一 `BenchmarkSuite` 与分阶段遥测口径，用相同测试集持续量化对比优劣。

## 创新 7：Self-Evaluating Translation System（多维自评与防自欺校验）
- **痛点**：让大模型“自己给自己打 9.8 分”毫无工程价值。
- **ONE 方案**：`SelfEvaluationEngine` 采用 **确定性客观校验 + 人工/黄金参考基准锚定**：
  1. 确定性维度（零幻觉）：否定极性一致性、数字/日期保留率、强制术语命中率、语言纯净度（无意外串语）、修订闪烁率、实测延迟分位；
  2. 参考相似度维度：WER、CER、chrF、BLEU；
  3. **防自欺规则**：任何自评高分若未通过黄金参考集与人工标注抽检校准，状态强制标记为 `uncalibrated_heuristic`，绝不作为模型发布依据。

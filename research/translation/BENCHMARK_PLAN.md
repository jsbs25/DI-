# ONE Translation Benchmark 全球领先级评测体系规划 (`BENCHMARK_PLAN.md`)

> **诚实度量原则**：
> 1. 严格区分 **确定性离线引擎基准（`deterministic_engine_eval`）**、**真实 PCM 信号处理基准（`real_pcm_signal_eval`）**、**本地真实开源模型基准（`live_local_model_eval`）** 与 **真实人类录音端到端基准（`real_human_audio_eval`）**，严禁把模拟延迟或假字幕冒充真人实测成绩！
> 2. 所有延迟必须报告 **P50 / P90 / P95 / P99**，并严格分离采集、网络、队列等待、ASR 推理、语义分析、翻译推理六大阶段。

---

## 1. 16 类强制覆盖测试场景矩阵

| 编号 | 场景类别 | 覆盖方向与核心难点 |
| :---: | :--- | :--- |
| S01 | **现代标准阿拉伯语（MSA）** | 大学学术讲授、正式新闻、书面语 `ar-MSA → zh` |
| S02 | **约旦城市口语（Amman/Zarqa）** | `هسا`、`بدي/بدنا`、`عشان هيك`、`إشي`、`بالزبط`、`فش` |
| S03 | **约旦乡村口语** | `هاظ`、`مليح`、`غاد`、`ق→g` 变体口语 |
| S04 | **巴勒斯坦与黎凡特口语** | `هلق`、`كرمال`、`ما فيش`、`دغري`、`إيمتى` |
| S05 | **中国普通话（zh → ar）** | 日常交流、学术术语、中→标准阿语与约旦口语双轨 |
| S06 | **快速连续讲话** | 高语速流式增量分块、无丢词、低平均滞后 |
| S07 | **低音量语音** | PCM16 极低幅值（RMS ~0.008–0.02）检测与增益保持 |
| S08 | **背景噪声** | 低 SNR（5–10dB）白噪/教室杂音下 VAD 抗误触发 |
| S09 | **课堂混响** | 衰减尾音拖尾场景下的断句与回声抑制 |
| S10 | **多说话者切换** | 教师↔学生交替发言、声纹/说话人归属不串台 |
| S11 | **专业术语强制控制** | 语法学（`النحو/الصرف/الجذر/الوزن`）、历史、医学、金融术语 100% 一致 |
| S12 | **长句与多从句嵌套** | 35+ 词阿语长句、关系从句（`الذي/التي`）、倒装结构 |
| S13 | **复杂阿拉伯语语法形态** | 派生词型 Forms I–X、附着代词（`-هم/-ها/-نا`）、词根辨析 |
| S14 | **否定句** | `لا / لم / لن / ليس / مش / فش / ما...ش` 极性零反转 |
| S15 | **双重否定与条件句** | `ليس من غير الممكن`、`ما فش إشي مستحيل`、`لو ما درست...` |
| S16 | **语义歧义与中阿混合表达** | 无音标同形异义词（`علم/درس/كتب`）+ 代码切换（如 `هسا خلينا نراجع 语法规则 في الفصل الثالث`） |

---

## 2. 三层数据集切分与版本对照机制

1. **Fixed Benchmark Set（固定公开回归集）**：版本化存储于 `server/one-language-intelligence/benchmarks/datasets.ts`，每次代码变更必须全量运行并与基线版本做指标 diff。
2. **Hidden Holdout Set（隐藏验证集）**：独立隔离分片，严禁用于调参或写入规则词典，防止过拟合，用于发布候选门禁。
3. **Real-Scene Audio Set（真实场景测试集）**：由经明确授权的真实录音 WAV（16kHz PCM16 Mono）组成，通过真实音频校验器与实测流水线执行；未提供真实录音时系统明确报告 `real_human_audio_eval: NOT_RUN (requires authorized human recordings)`，绝不造假。

---

## 3. 五大类量化评测指标定义

1. **ASR 指标**：
   - **WER**（Word Error Rate，阿语归一化正字法前后分别报告）
   - **CER**（Character Error Rate，中文主指标）
   - **Dialect-Stratified Error Rate**（按 `ar-MSA`、`ar-JO-urban`、`ar-JO-rural`、`ar-PS`、`ar-LEV`、`zh` 分层汇报）
2. **Translation 指标**：
   - **chrF**（字符 n-gram F-score，对中文与形态丰富阿语最稳健）
   - **BLEU**（词/字级 n-gram 精确度 + 简短惩罚）
   - **COMET**（神经参考评测指标接口；本地无 COMET Python 权重时明确标记 `not_installed`，使用确定性语义完整性分作为辅助指标而非伪造 COMET 分数！）
   - **Semantic Fidelity Score**（否定极性一致率、数字保留率、术语准确率、歧义诚实标记率）
3. **Streaming 指标**：
   - **Average Lagging (AL)** & **Average Proportion (AP)**
   - **First ASR Latency / First Meaningful Translation Latency / Stable Prefix Latency / Final Latency**
   - **Normalized Erasure / Flicker Rate**（已展示稳定前缀被回滚改写的字符比例）
4. **Speech 指标**（TTS / S2S 链路）：
   - 音频完整性（无削波/静音截断）、采样率一致性、实时因子 RTF、人工 MOS 评测表（自然度、可懂度、韵律一致性）
5. **System 指标**：
   - 各阶段 **P50 / P90 / P95 / P99**、吞吐量（frames/sec、segments/sec）、RSS 内存增量、单小时音频估算成本（USD）。

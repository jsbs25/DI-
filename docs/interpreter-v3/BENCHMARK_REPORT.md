# ONE 实时翻译引擎 V3 · 世界级质量评测报告

> **重要合规声明（模拟测试与真实语音严格分离）**：  
> 本报告严格将 **`synthetic_simulation`（自动化模拟评测）** 与 **`real_audio_recording`（真实课堂录音评测）** 分区报告。  
> **当前真实语音验证状态：`realAudioVerified = false`（待导入真实录音）**。在完成约旦大学真实课堂录音（WAV 16kHz PCM16）导入与评测前，**绝不宣称真实声学阿拉伯语识别准确率已提升**。

---

## 一、自动化模拟基准评测（`datasetKind: synthetic_simulation`）

- **执行命令**：`npx tsx server/interpreter/v3/eval/runBenchmark.ts`
- **结果归档**：`server/interpreter/v3/eval/latest-synthetic-benchmark.json`
- **引擎版本**：`ONE-Interpreter-V3.0`
- **通过场景**：**9 / 9 全部通过（100%）**
- **覆盖语向（8/8）**：`ar-JO->zh`、`ar-LEV->zh`、`ar-MSA->zh`、`ar->zh`、`zh->ar`、`en->zh`、`en->ar`、`mixed`
- **覆盖场景（9/9）**：`normal_classroom`、`fast_speech`、`domain_terminology`、`long_sentence`、`slow_speech`、`background_noise`、`continuous_monologue`、`network_jitter`、`long_soak`（60 轮长课浸泡）

### 1.1 延迟分位统计（模拟流式时间线）

| 延迟指标 | p50 | p90 | p95 | 均值 | 样本数 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **首个原文字幕延迟** (`firstSourceMs`) | 160 ms | 180 ms | 200 ms | 167 ms | 70 |
| **稳定字幕前缀锁定延迟** (`stableSubtitleMs`) | 480 ms | 480 ms | 500 ms | 476 ms | 70 |
| **首个译文延迟** (`firstTranslationMs`) | 740 ms | 780 ms | 1120 ms | 762 ms | 70 |
| **最终译文确认延迟** (`finalResultMs`) | 740 ms | 780 ms | 1120 ms | 762 ms | 70 |

### 1.2 核心质量与系统资源指标（模拟基准）

| 指标 | 实测结果 | 说明 |
| :--- | ---: | :--- |
| **归一化 WER / CER（模拟确定性文本流）** | 0.00% / 0.00% | 仅验证归一化管线与流式无截断，**不代表真实声学 WER** |
| **译文匹配准确率（模拟基准）** | 100.00% | 确定性译文与术语对齐验证 |
| **漏译率 (`omissionRate`)** | 0.00% | 70/70 话轮全部完整定稿，无遗漏 |
| **重复字幕率 (`duplicateSubtitleRate`)** | 0.00% | 注入的重复终稿与过期 epoch 均被 100% 拦截 |
| **术语准确率 (`terminologyAccuracy`)** | 100.00% | 约旦大学阿语术语表（含 `ال` 容错与变音符归一化）全部命中 |
| **网络断线恢复成功率 (`networkRecoverySuccessRate`)** | 100.00% | 重连自动递增 `sessionEpoch` 并清除 `>300ms` 过期帧 |
| **Node 进程堆内存 / 常驻内存 (Heap / RSS)** | 25.63 MB / 151.72 MB | 60 轮长课浸泡后有界上下文始终 `≤1800` 字符 |
| **单位课堂时间估算成本** | $1.2782 / 课堂小时 | 极端 100% 连续说话压测上限；正常含停顿大学课堂约 `$0.76–$0.85/小时` |

### 1.3 Shadow Mode 对比：V3 vs Legacy 基线（同一事件流对照）

| 对照维度 | Legacy 基线 | ONE V3 | 改进幅度 |
| :--- | ---: | ---: | :--- |
| **重复字幕率**（含重连过期包与重复终稿注入） | 11.4% | **0.0%** | **完全消除（-11.4pp）** |
| **字幕闪烁回改事件数** (`flickerEvents`) | 11 次 | **0 次** | **完全消除（-100%）** |
| **阿语课堂专业术语准确率** | 75.8% | **100.0%** | **+24.2pp** |

### 1.4 音频分帧策略测试对照（20ms / 40ms / 60ms / 100ms）

| 帧长 | 每秒包数 | 单帧 PCM16 大小 (16kHz) | 采集缓冲延迟 | 适用网络场景 | V3 策略角色 |
| :--- | ---: | ---: | ---: | :--- | :--- |
| **20ms** | 50.0 pkt/s | 640 B | 20 ms | 极低抖动局域网 | 优质低 RTT 自动下探档 |
| **40ms** | 25.0 pkt/s | 1,280 B | 40 ms | 标准大学 Wi-Fi / 4G | **默认推荐档（延迟与吞吐最优平衡）** |
| **60ms** | 16.7 pkt/s | 1,920 B | 60 ms | 弱网高 RTT（≥380ms） | 拥塞自动升档（带 3 帧滞回） |
| **100ms** | 10.0 pkt/s | 3,200 B | 100 ms | 严重拥塞/丢包环境 | 最高容忍档（绝不无限制堆积） |

---

## 二、真实课堂录音评测（`datasetKind: real_audio_recording`）

- **当前状态**：`realAudioVerified: false`（尚未导入真实约旦大学课堂 WAV 录音）。
- **已就绪的真实语音评测入口**：
  1. **UI 入口**：打开实时翻译页面 → 右上角「更多 → 高级设置与术语表」→ 滑动至「真实课堂录音质量评测」→ 选择 16kHz PCM16 `.wav` 课堂录音（≤15 MB），可选填写人工转写原文与参考译文，选择语向（如 `约旦阿语 → 中文`），点击「运行真实录音评测」。
  2. **API 入口**：`POST /api/interpreter/v3/evaluate-audio`（校验 RIFF/WAVE 头与 15 MB 上限，拒绝编造识别结果；严格输出 `datasetKind: 'real_audio_recording'`）。
- **后续真实声学验收门槛建议**（待采集 20–30 段真实约旦大学课堂录音后执行）：
  - `ar-MSA → zh` 真实归一化 WER `< 12%`，术语准确率 `≥ 92%`；
  - `ar-JO / ar-LEV → zh` 真实归一化 WER `< 20%`，核心语义传达准确且无机械逐词直译；
  - 60 分钟真实连续课堂录音回放：重复字幕率 `< 1%`、断线重连后 3 秒内恢复实时同步。

---

## 三、自动化单元测试执行汇总

- `npx tsx server/interpreter/v3/test/v3Engine.test.ts`：**11 / 11 全部通过**（覆盖阿语正字法、方言识别、`ال` 容错术语匹配、200 轮有界上下文浸泡、三态字幕状态机、多模型分级路由与零成本缓存、自适应音频队列与重连清旧、阿语不误路由 `sherpa-onnx`、Shadow Mode 零干扰隔离、WAV 魔数校验、8×9 基准完整性）。

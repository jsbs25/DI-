# ONE 实时翻译引擎 · 现有系统全面审计报告

> **审计基线**：当前工作区 `ONE` 代码快照（注：当前 AI Studio 运行环境为不含 `.git` 元数据的代码快照，无法直接运行 `git log` 查询 GitHub 历史 PR #529/#518/#470/#459/#433/#417 的提交图；本审计严格以工作区实际存在的源码文件、导入关系、运行链路与测试状态为唯一事实依据，绝不猜测或虚构未验证状态。）

---

## 一、核心审计结论：三代代码并存与「已实现 ≠ 已接入生产」

对 `server/interpreter/`、`server/live-audio/`、`server/interpreter/evaluation/`、`src/services/interpreter/` 与 `src/components/interpreter/` 的逐文件静态与依赖审计发现，升级前 ONE 实时翻译模块实际存在 **三代并行代码**，彼此成熟度差异巨大：

| 模块 / 子系统 | 已实现 | 已接入主链路 | 已过自动化测试 | 已过真实语音验证 | 已在生产验证 | 审计事实说明 |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **1. Legacy Gemini Live + 通用回退主路**<br>(`wsBridge.ts` + `translationEngine.ts` + `OneInterpreter.tsx`) | ✅ | ✅ | ✅ | ⚠️ 部分人工使用，无标准化 WER 数据集 | ✅ | 线上真实承载流量的唯一主链路；使用 `gemini-4-live-translate` / `gemini-3.5-transcribe-live` + `gemini-3.5-flash-lite` / `gemini-4-hydrogen` + `gemini-3.8-flash-lite-tts`。 |
| **2. V2 模块**<br>(`server/interpreter/v2/*`) | ✅ | ❌ **未接入** | ✅（合成场景） | ❌ | ❌ | **关键发现**：`server.ts` 与 `wsBridge.ts` 对 `server/interpreter/v2/` 的引用数为 **0**；前端虽发送 `pipelineVersion: 'v2'` 并监听 `session.segment.update`，但升级前 `wsBridge.ts` 完全忽略该字段，导致 V2 状态机从未在真实请求中执行。 |
| **3. Live-Audio 本地 Sidecar 链路**<br>(`server/live-audio/*`) | ✅ | ⚠️ 门控隐藏（默认 `legacy`） | ⚠️ 仅脚本级 | ❌（`UNVERIFIED.md` 明确标注未验证） | ❌ | 依赖本地 Python Sidecar（`sherpaSidecar.py` 仅支持中/英 Zipformer、`fasterWhisperSidecar.py` 阿拉伯语为静默切句批处理而非真流式），模型权重未内置，且 `server/live-audio/UNVERIFIED.md` 明确记载 M4/M5/M6/M7-M8 未经真实语音验证。 |
| **4. 音频分帧研究模块**<br>(`server/interpreter/evaluation/audioPacketization.ts`) | ✅ | ❌ **未接入** | ✅ | ❌ | ❌ | 独立单元测试文件，未被 `wsBridge.ts` 或 `audioEngine.ts` 调用。 |
| **5. 录音归档、精校、PDF 与伴听问答**<br>(`db.ts`, `pdfEngine.ts`, `routes.ts`) | ✅ | ✅ | ⚠️ 接口稳定 | ⚠️ 常规使用 | ✅ | 分片上传、HMAC 签名流式回放、6 种双语 PDF 布局、课件术语提取、跨场汇总均已接入并可用。 |

---

## 二、升级前现状架构与模块依赖图

```text
[Browser: OneInterpreter.tsx + InterpreterWorkspaceViews.tsx]
    │  (AudioWorklet PCM16 + AdaptiveSpeechFrontEnd + localStorage preferences)
    │  preRollQueue / uplinkQueue (升级前仅限制条数，无 TTL 过期丢弃)
    ▼
[src/services/interpreter/audioEngine.ts] ──WS /ws/interpreter──► [server/interpreter/wsBridge.ts]
    │                                                                    │
    ├─ 监听 session.segment.update (升级前服务端未发出)                   ├─ Legacy Gemini Live Session
    ├─ 本地 transcriptStore.ts (升级前仅 4 态，无 epoch 隔离)            │   (pendingAudioQueue 无 TTL)
    └─ 客户端 LocalAgreement-2 (仅译文单端防抖)                          ├─ Speculative Flash-Lite Preview
                                                                         ├─ translationEngine.ts (通用文本翻/TTS)
                                                                         └─ interpreterDb (SQLite 持久化)

[孤岛模块 - 升级前零生产流量]
  • server/interpreter/v2/*            ──► ZERO imports in server.ts / wsBridge.ts
  • server/live-audio/*                ──► 隐藏在 ONE_LIVE_PIPELINE，缺本地模型，阿语非流式
  • server/interpreter/evaluation/*    ──► 仅离线单测，未进入运行链路
```

---

## 三、性能瓶颈与技术债务清单（升级前）

1. **P0 — 字幕状态与去重脆弱性**：
   - 升级前 `wsBridge.ts` 直接转发 `session.partial` / `session.segment`，缺少服务端权威的三态生命周期（`PROVISIONAL → STABLE → FINAL`）与单调递增 `sessionEpoch`。网络重连或延迟到达的旧会话包可能污染当前字幕，或在无 `providerSegmentId` 时重复创建终稿。
2. **P0 — 音频队列缺少 TTL 双重限制与断线清旧机制**：
   - `wsBridge.ts` 中的 `pendingAudioQueue` 与 `audioEngine.ts` 中的 `preRollQueue` / `uplinkQueue` 仅限制了队列长度，未记录采集时间戳（`capturedAtMs`）。在校园 Wi-Fi 短暂卡顿后重连，积压数秒的过期音频会被连续灌入模型，造成严重“字幕滞后雪崩”。
3. **P0 — 阿拉伯语课堂专项能力缺失**：
   - 预设列表（`scenePresets.ts`）缺少「约旦大学阿语课堂」专项预设；术语表上限仅 24 条且匹配未做阿拉伯语变音符号归一化与定冠词 `ال` 容错；未区分约旦口语（`ar-JO`）、黎凡特口语（`ar-LEV`）与现代标准阿语（`ar-MSA`），导致如 `هسا`、`بدنا`、`عشان هيك`、`إشي` 等课堂高频口语易被直译或漏译语用含义。
4. **P1 — 上下文窗口无硬字符边界与结构化记忆**：
   - 依赖松散拼接最近文本与单段 `contextSummary`，缺乏课堂主题锚点、命名实体 LRU 记忆及 90 分钟长课下的严格字符预算上限。
5. **P1 — 缺乏多模型置信度/成本门控与统一 ASR 路由抽象**：
   - 难以在不改动主链路的前提下接入可选开源 ASR（如 `Qwen3-ASR`）或隔离不支持阿拉伯语的本地 `sherpa-onnx`；草稿与终稿之间缺乏零成本缓存晋升，导致简单短句重复调用大模型。
6. **P1 — 缺乏标准化 8 语向 × 9 场景评测基准与真实录音独立评测通道**：
   - 升级前没有将「模拟测试」与「真实录音评测」严格分离的自动化框架，导致难以客观度量 WER/CER、首字/稳定/终稿延迟分位（p50/p90/p95）与术语准确率。

---

## 四、针对上述债务的 V3 精准治理映射

| 审计债务 | V3 对应治理模块 | 安全上线保障 |
| :--- | :--- | :--- |
| 字幕闪烁/重复/旧会话污染 | `server/interpreter/v3/subtitleStateMachine.ts` + 前端 `transcriptStore.ts` | Shadow Mode 并行对照，零删旧代码 |
| 弱网音频积压滞后 | `server/interpreter/v3/adaptiveAudioQueue.ts` + `wsBridge.ts` / `audioEngine.ts` TTL 保护 | 重连强制丢弃 >300ms 过期帧 |
| 约旦/黎凡特阿语课堂专项不足 | `server/interpreter/v3/arabicLinguistics.ts` + `jordan_university_arabic` 预设 | `ال` 冠词容错 + 34 条口语语用映射 |
| 长课上下文膨胀 | `server/interpreter/v3/classroomContextEngine.ts` | 硬上限：6 轮 / 1800 字符 / 48 术语 / 32 实体 |
| 多模型成本失控与阿语误路由 | `asrProviderRouter.ts` + `multiModelRouter.ts` | 简单句缓存零成本晋升；阿语永不误路由 `sherpa-onnx` |
| 评测体系缺失与真实语音混淆 | `eval/benchmarkSuite.ts` + `eval/realAudioHarness.ts` + `/api/interpreter/v3/evaluate-audio` | `synthetic_simulation` 与 `real_audio_recording` 严格分离 |

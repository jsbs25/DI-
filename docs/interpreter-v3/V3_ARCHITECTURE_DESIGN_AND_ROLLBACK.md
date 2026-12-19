# ONE 实时翻译引擎 V3 · 新旧架构对比、模块设计、成本评估与回滚预案

---

## 一、新旧架构对比图

### 升级前（Legacy 单层转发架构）
```text
Mic/System PCM16 ──► audioEngine.ts (无 TTL 队列) ──WS──► wsBridge.ts
                                                            ├── pendingAudioQueue (仅限数量)
                                                            ├── Gemini Live ──► 直接透传 partial / segment
                                                            └── 简单文本回退（无方言检测 / 无三态锁 / 无 Shadow 对照）
```

### 升级后（V3 分层协同 + Shadow Mode 安全对照架构）
```text
[Frontend: OneInterpreter.tsx + LiveTranslatorCanvas + InterpreterSettingsDrawer]
  ├─ 课堂主题 (classroomTopic) + 48 组阿语术语表 + 约旦大学阿语课堂预设
  ├─ 引擎模式开关：稳定主路 (legacy) | Shadow 对照 (shadow, 默认) | 新一代 V3 (v3)
  ├─ 3-State 字幕呈现：稳定前缀实色锁定 + 草稿尾部柔化 + 方言/术语内联提示
  └─ 真实课堂录音评测入口 (WAV 16kHz -> POST /api/interpreter/v3/evaluate-audio)
        │
        ▼ (audioEngine.ts: preRollQueue/uplinkQueue 双重容量+1200ms TTL + 重连清 >350ms 旧帧)
[WebSocket Bridge: server/interpreter/wsBridge.ts]
  ├─ 全局应急熔断开关：ONE_INTERPRETER_V3_MODE=legacy
  ├─ Legacy Gemini Live 主链路（完整保留，一行未删）
  │     ├─ legacy 模式：仅跑 Legacy，零额外开销
  │     ├─ shadow 模式：Legacy 正常输出给用户 + DB；V3 在旁路静默运行并上报 session.shadow.metrics
  │     └─ v3 模式：V3 权威输出 session.segment.update 与终稿落库；异常瞬间自动降级回 Legacy
  │
  └─ [ONE Interpreter Engine V3: server/interpreter/v3/engineV3.ts]
        ├─ 1. AdaptiveAudioQueue      (20/40/60/100ms 滞回自适应 + TTL≤1200ms + 重连清旧)
        ├─ 2. UnifiedAsrRouter        (Gemini Live 主路 | Gemini Transcribe | Qwen3-ASR Sidecar | sherpa-onnx 仅zh/en)
        ├─ 3. ArabicLinguistics       (正字法归一化 | ar-JO/ar-LEV/ar-MSA/mixed 识别 | 34条约旦/黎凡特语用 | ال容错术语)
        ├─ 4. BoundedClassroomContext (≤6 轮 | ≤1800 字符 | ≤200 字符主题 | ≤48 术语 | ≤32 实体 LRU)
        ├─ 5. SubtitleStateMachineV3  (PROVISIONAL -> STABLE -> FINAL | LA-2 词/字边界 | epoch/去重/迟到保护)
        └─ 6. MultiModelRouter        (fast_draft -> cache_hit 零成本晋升 -> 按置信度/术语/方言门控 standard_refine)
```

---

## 二、核心模块详细设计

| 模块文件 | 核心职责 | 关键不变量 / 边界保护 |
| :--- | :--- | :--- |
| `server/interpreter/v3/types.ts` | 全链路统一类型定义 | 强制区分 `synthetic_simulation` 与 `real_audio_recording` |
| `server/interpreter/v3/arabicLinguistics.ts` | 阿拉伯语正字法归一化、方言/语域分类、34 条约旦/黎凡特口语语用表、`ال` 容错术语匹配、形态学 Prompt 生成、归一化 WER/CER 计算 | Prompt 严格截断 `≤1600` 字符；归一化消除变音符/Alef/圆尾 Taa/东阿数字偏差 |
| `server/interpreter/v3/classroomContextEngine.ts` | 有界课堂上下文引擎 | 最多 `6` 轮、硬预算 `1800` 字符、主题 `≤200` 字符、术语 `≤48` 条、实体 LRU `≤32` 个 |
| `server/interpreter/v3/subtitleStateMachine.ts` | 三态字幕权威状态机 | 稳定 `segmentId`、单调 `sessionEpoch` & `version`、通道级 4s 重复终稿与迟到草稿拦截 |
| `server/interpreter/v3/asrProviderRouter.ts` | 统一 ASR Provider 适配与路由 | `SherpaOnnxAsrAdapter` 明确 `arabicDialectSupport='none'`；`Qwen3AsrAdapter` 含 SSRF 安全 URL 校验 |
| `server/interpreter/v3/multiModelRouter.ts` | 置信度/术语/方言/成本分级翻译路由 | 简单句 `STABLE→FINAL` 零成本缓存晋升；`AbortController` 取消过期草稿；绝不每句并发调用多个昂贵模型 |
| `server/interpreter/v3/adaptiveAudioQueue.ts` | 20/40/60/100ms 自适应分帧与防堆积队列 | `maxQueueFrames` + `maxFrameAgeMs=1200ms` 双重限制；重连自动丢弃 `>300ms` 过期帧 |
| `server/interpreter/v3/engineV3.ts` | V3 统一编排器与 Shadow 对照器 | `shadow` 模式下严格零前端字幕发射、零 DB 写入；`v3` 模式下故障单次触发 `onFallbackToLegacy` |

---

## 三、成本模型与单位课堂时间估算（基于现有已配置模型，零新增付费订阅）

| 通道 / 路由档位 | 对应模型 | 触发条件 | 估算单价 | 1 小时连续课堂（约 360 句，含 50% 有效讲话）估算 |
| :--- | :--- | :--- | :--- | :--- |
| **实时主语音流** | `gemini-4-live-translate` / `gemini-3.5-transcribe-live` | 课堂持续开启（静音待机保活降低无效上行） | `~$0.012/min`（沿用现有配置参考价） | `~$0.72 / 小时` |
| **V3 快速流式草稿** | `gemini-3.5-flash-lite` | `STABLE` 阶段稳定前缀首次/增量翻译 | `~$0.00004 / 次` | `~$0.014 / 小时` |
| **V3 零成本缓存晋升** | 本地缓存命中（`cache_hit`） | 简单句终稿未变化且无低置信/术语/方言复杂特征 | `$0.00` | `$0.00` |
| **V3 门控终稿精修** | `gemini-4-hydrogen` | 仅当 `FINAL` 且命中以下任一：阿语约旦/黎凡特口语复杂句、命中课堂术语表、ASR 置信度 `<0.82`、事后修订 | `~$0.00018 / 次`（约占终稿 35%–55%） | `~$0.03–$0.04 / 小时` |
| **合成基准实测折算** | V3 全量模拟（含高密度连续 60 轮压测） | 详见 `BENCHMARK_REPORT.md` | 极端高密折算 `~$1.28/h`；常规大学课堂（含停顿板书）约 **`$0.76–$0.85/小时`** | 远低于 OpenAI Realtime 单独方案（`~$2.04/小时`） |

> **成本安全约束**：零新增第三方付费 API、零新密钥；所有精修调用受置信度/术语门控与 `AbortController` 取消保护。

---

## 四、长时间课堂运行与 iPhone Safari / PWA 兼容性报告

| 运行风险场景 | 现有机制 + V3 加固方案 | 验证状态 |
| :--- | :--- | :--- |
| **1. 长连接与模型会话过期（90–120 分钟大课）** | WS 心跳保活 + 指数退避自动重连；重连时调用 `engineV3.handleReconnect()` 递增 `sessionEpoch` 并清理过期队列，避免旧会话滞后字幕污染新会话。 | ✅ 自动化模拟验证 |
| **2. 网络抖动与断线重连积压** | `AdaptiveAudioQueue` 按 RTT（`≥380ms` 升档、`≤140ms` 降档）在 `20/40/60/100ms` 间滞回自适应；前后端队列均强制 `TTL ≤ 1200ms`，重连瞬间丢弃 `>300–350ms` 过期帧。 | ✅ 单元测试 + 基准验证 |
| **3. 长时间运行内存增长** | `BoundedClassroomContextEngine` 严格封顶（6 轮 / 1800 字符 / 48 术语 / 32 实体）；`SubtitleStateMachineV3` 内存保留上限 `600` 段自动裁剪最老终稿；延迟数组上限 `256` 采样。 | ✅ 200 轮浸泡单测 + 60 轮基准验证 |
| **4. iPhone Safari 与 PWA 兼容** | 在用户点击手势内同步调用 `engine.unlockAudio()` 解锁 `AudioContext`；屏蔽移动端不支持的 `getDisplayMedia` 系统音频采集并自动回退麦克风；支持 `100dvh` (`--one-vvh`) 与安全区 `env(safe-area-inset-*)`；建议佩戴蓝牙/有线耳机并保持屏幕常亮以绕过 iOS 锁屏后后台停止 WebAudio 采集的系统限制。 | ⚠️ WebAudio 逻辑已加固；需真机 iPhone Safari 实测最终确认 |
| **5. 音频设备热切换（插拔耳机/麦克风）** | `OneInterpreter.tsx` 监听 `navigator.mediaDevices.addEventListener('devicechange')` 动态刷新设备列表，并在 `localStorage` 记忆 `inputDeviceId`。 | ✅ 浏览器标准事件已接入 |
| **6. 静音期流量与误触发控制** | 保留 `silenceStandby` 静默保活机制与自适应噪声门，教室板书/翻页静默期间降低无效音频发送。 | ✅ 现有 + V3 兼容保留 |

---

## 五、分阶段灰度上线与 10 秒零停机回滚预案

### 上线三阶段策略
1. **阶段 A（当前默认：`shadow`）**：用户侧界面与数据库写入 **100% 沿用现有 Legacy 主路**；V3 在服务端旁路静默运行并收集 `session.shadow.metrics` 对照数据（重复拦截数、防闪烁次数、术语命中数、估算成本）。
2. **阶段 B（小范围切流：`v3`）**：由测试同学/约旦大学课堂志愿者在「同传设置 → 实时翻译引擎模式」手动切换为「新一代 V3」，采集真实课堂录音并通过「真实课堂录音质量评测」回传 `real_audio_recording` 指标。
3. **阶段 C（全量评估）**：仅当真实课堂录音评测（WER/CER、术语准确率、长课零掉线）全面优于 Legacy 后，才申请将默认模式调整为 `v3`。

### 应急回滚操作（任选其一，10 秒生效，零数据丢失）
- **服务端全局硬熔断（推荐运维应急）**：将环境变量 `ONE_INTERPRETER_V3_MODE` 设为 `legacy` 并重启服务。此时 `resolveV3EngineMode()` 将忽略所有客户端请求参数，强制全站仅运行原生 Legacy 主路，V3 实例不再创建。
- **用户端即时回退**：打开「同传设置 → 实时翻译引擎模式 → 稳定主路」，无需刷新页面即可在下一场或当前连接中退回 Legacy。
- **自动故障回退**：当用户处于 `v3` 模式时，若 `InterpreterEngineV3` 捕获到任何不可恢复异常，立即触发 `onFallbackToLegacy`，自动切回 Legacy 主路继续当前课堂，不中断字幕、不丢失已有数据库记录。

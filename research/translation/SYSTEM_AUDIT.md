# ONE-ULI Phase 0 — 现有系统能力全面审计报告 (`SYSTEM_AUDIT.md`)

> **审计基线**：Git 仓库 `/Users/mafucheng/.gemini/antigravity/scratch/DI-one-uli`（独立 worktree 分支 `feat/one-uli`，基线提交 `6ffb180 fix(interpreter): restore real-time live subtitles, merge streaming deltas & sync live language changes`）。
> **审计铁律**：严格以当前仓库真实源码、导入链路与实际可执行测试为依据，绝不虚构模型能力、延迟指标或生产状态。

---

## 1. 现有系统版图与保留边界（不可破坏项）

| 子系统 | 核心路径 | 当前状态 | 隐私与不可破坏约束 |
| :--- | :--- | :--- | :--- |
| **主服务入口与鉴权** | `server.ts`（14,400+ 行） | 生产运行中 | 保留全部路由、钥匙码鉴权、CSRF 校验、Session 与审计日志 |
| **夫妻 001/002 隐私隔离与独立书架** | `server.ts`（L547、L1417、L3568、L3684、L6433、L10196、L11843）、`server/coupleVoiceCall.ts` | 生产运行中 | **绝对禁止修改** 00001/00002 隐私隔离边界、隐身可见性、专属书架与传话通道 |
| **实时音视频 / LiveKit / WebRTC** | `server.ts`（L203、L1522、L4349–L4484）、`server/calls/`、`src/services/interpreter/livekitBridge.ts` | 生产运行中 | 不修改 LiveKit token 签发、WebRTC/TURN 降级与现有通话配置 |
| **同声传译主链路（Legacy + V3）** | `server/interpreter/wsBridge.ts`、`routes.ts`、`translationEngine.ts`、`db.ts`、`v3/*`、`src/services/interpreter/*` | 生产运行中 | **禁止未经回归验证直接替换主翻译链路** |
| **消息/结构化文本翻译** | `server/translationEngine.ts`、`server/dialectLexicon.ts` | 生产运行中 | 保留 `translateStructured` / `translateStructuredStream` 接口与聊天互译 |
| **AI 中心与 ONE CORE** | `server/ai/*`、`server/oneAi/*`、`server/oneCore/*` | 生产运行中 | 保留多模型免费池与 `test:one-core`（22 项断言通过） |
| **世界书库 & 语言中心** | `server/library/*`、`server/languageIntel/*`、`server/learningLoop/*` | 生产运行中 | 保留 PDF/EPUB 阅读、生词本、FSRS、口语/语法/测验全链路 |

---

## 2. 翻译与语音子系统四代代码并存现状

逐文件静态依赖审计确认，当前仓库存在 **四套并存的语言/翻译代码资产**：

| 代际 / 模块 | 文件位置 | 已接入主链路 | 自动化测试 | 真实语音/实网基准 | 客观现状评估 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **第 1 代：消息结构化翻译** | `server/translationEngine.ts` + `server/dialectLexicon.ts` | ✅（聊天/消息） | ⚠️ 隐式 | ⚠️ 线上常规使用 | 基于 `aiGateway` + Google 免费端点 + MyMemory + 26 条黎凡特规则；无语义中间层、无词根形态学分析。 |
| **第 2 代：同传主路 + V2 孤岛** | `server/interpreter/wsBridge.ts` + `translationEngine.ts` + `v2/*` | ✅（主路）；⚠️ `v2` 仅 `parseV2AudioFrame` & `semanticSegmenter` 被导入 | ✅（11 项单测） | ⚠️ 线上常规使用，缺标准化基准 | 生产主路强依赖 `gemini-4-live-translate` / `gemini-3.5-transcribe-live` 与 Google 免费竞速端点，存在供应商锁定与状态机缺陷（见第 3 节）。 |
| **第 3 代：Live-Audio Sidecar** | `server/live-audio/*` | ⚠️ 门控隐藏（`ONE_LIVE_PIPELINE` 默认 `legacy`） | ✅（音频/字幕单测） | ❌ `UNVERIFIED.md` 明示未真机验证 | 本地 `sherpa-onnx` 仅支持中/英 Zipformer，不支持阿语；`fasterWhisperSidecar.py` 阿语为静默切句批处理而非真流式；权重未随仓分发。 |
| **第 4 代：Interpreter V3** | `server/interpreter/v3/*` | ⚠️ 部分接入（`wsBridge.ts` 默认 `v3` 模式仅在 `!cleanTgt` 或 `shadow` 时触发） | ✅（11/11 合成测试通过） | ❌ 仅合成基准，无真实录音集评测 | 已有 `AdaptiveAudioQueue`、`SubtitleStateMachineV3`、`arabicLinguistics.ts`（34 条约旦/黎凡特语用词条）、`MultiModelTranslationRouter`（仍硬编码 `gemini-3.5-flash-lite`/`gemini-4-hydrogen`）、`BoundedClassroomContextEngine`。但缺少：跨语言语义中间层（USIR）、阿语词根/变位形态学引擎、基于 ONE 自测指标的自适应模型路由器、独立语言知识库与审核学习闭环、多模态黑板/课件语义融合与明确离线能力边界。 |

---

## 3. 代码级真实缺陷审计（Phase 3 必须定点修复）

通过逐行审计 `server/interpreter/wsBridge.ts`（2,680 行），发现 **6 处真实存在的运行时缺陷**：

1. **[P0 严重缺陷] `universal_fallback` 分支未更新 `ch.lastServerMessageAt`，触发僵尸看门狗误杀**
   - **位置**：`server/interpreter/wsBridge.ts` L1286–L1306（看门狗）对比 L2055–L2169（`gemini-3.5-transcribe-live` 回调）。
   - **成因**：`connectDirectLiveTranslate` 在 `onopen`（L1398）与 `onmessage`（L1428）均刷新 `ch.lastServerMessageAt = Date.now()`；但 `universal_fallback` 分支的 `onopen` 和 `onmessage` **从未更新 `ch.lastServerMessageAt`**。当用户在 fallback 模式连续讲话超过 8.5 秒，`now - ch.activeTurnFirstAudioAt >= 8500 && ch.lastServerMessageAt < ch.activeTurnFirstAudioAt` 必然成立，导致健康会话每 8.5 秒被强行断开重连并清空缓冲。
2. **[P0 严重缺陷] `universal_fallback` 与 `live-new` 开场音频队列冲洗缺少 1200ms TTL 淘汰**
   - **位置**：`server/interpreter/wsBridge.ts` L1895–L1904（`live-new`）与 L2181–L2190（`universal_fallback`）。
   - **成因**：直连路径（L2023–L2036）已检查 `flushNow - q.capturedAtMs > 1200` 丢弃过期帧，但另外两条路径直接回放全部 `pendingAudioQueue`，弱网重连时会灌入过期音频造成字幕滞后雪崩。
3. **[P1 缺陷] `finalizeChannelSegment` 未释放 `activeTurnChannel` 锁、未取消 `liveRefine`、未重置 `suppressedTurnAt`**
   - **位置**：`server/interpreter/wsBridge.ts` L1025–L1036。
   - **后果**：说话人 A 结束当前句并完成定稿后，`activeTurnChannel` 仍锁定长达 2.6 秒，导致面对面场景中说话人 B 立即接话被误判为 `isTurnLockedByOther` 而丢弃开头部分。
4. **[P1 缺陷] `closeChannel` 未清理 `liveRefineTimer`、`activeTurnChannel` 锁、`pendingAudioQueue` 与 `voiceBuf`**
   - **位置**：`server/interpreter/wsBridge.ts` L1178–L1212。
   - **后果**：通道关闭瞬间若存在延迟触发的 `liveRefineTimer` 或残余语音锁，会产生悬空定时器与内存残留。
5. **[P1 缺陷] `sendAudioToChannel` 传递伪造常量 RMS 给 `v3Engine` 且重复扫描同一 PCM 缓冲**
   - **位置**：`server/interpreter/wsBridge.ts` L1224、L1245–L1253。
   - **后果**：将 `rms: audible ? 0.04 : 0.002` 硬编码传入 `AdaptiveAudioQueue` 和 V3 语音起始检测，失真了真实声学能量指标，也不符合真实信号度量原则。
6. **[P2 缺陷] `cancelAndResetChannelTurn` 重复调用 + `fallbackFlushTimer` 缺少 epoch 守卫与定时器置空**
   - **位置**：`server/interpreter/wsBridge.ts` L893–L896（重复调用 `cancelLiveRefine` / `releaseActiveTurn` 两次）；L2109–L2153（`fallbackFlushTimer` 回调未清空句柄、未校验 `channelEpoch[dir] !== myEpoch`）。

---

## 4. 现有运行环境与工具链实况

- **OS / 硬件**：macOS (Apple Silicon `darwin-arm64`)
- **Node.js**：`v26.13.0`；Python：`3.9.6`
- **本地开源推理环境检测**：
  - `ollama` 已安装，本地已有模型：`qwen3:8b`（5.2 GB）、`qwen3:8b-8k`（5.2 GB）
  - `ffmpeg`：未安装
  - `sherpa-onnx` / `faster-whisper` 权重目录：未预置在仓库内
- **基线自动化测试执行结果（审计实测）**：
  - `server/interpreter/v3/test/v3Engine.test.ts`：**11/11 通过**
  - `server/interpreter/test/liveVadConfig.test.ts`：**6/6 通过**
  - `server/interpreter/test/chineseScriptAndDetector.test.ts`：**5/5 通过**
  - `scripts/test-one-core-evaluation.ts`：**22/22 断言通过**
- **依赖发现**：原 `DI-/node_modules` 缺少 `darwin-arm64` 可选原生绑定（`@typescript/typescript-darwin-arm64` 与 `@rolldown/binding-darwin-arm64`），在独立 worktree `DI-one-uli` 中执行 `--package-lock=false --include=optional` 安装以恢复原生 `tsc --noEmit` 与 `vite build` 能力，且零改动 `package-lock.json`。

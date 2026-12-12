# server/live-audio/ — 未验证文件清单（整合分支内）

> 本目录下的文件分两类：**已验证**（在其来源分支跑过 lint/build/测试）
> 与**待验证**（原样并入，未跑过仓库级 lint/build/测试）。
> 待验证文件**不得**在验收报告、上线说明或对用户的话里宣称“已完成/已验证”。

## 已验证（合并自 A、D 组分支，lint + build 通过，实测有数字）

| 文件 | 来源 | 验证状态 |
|---|---|---|
| `audioEngine.ts` | A 组 `feat/live-audio-asr` d43efa2 | tsc 0 错误、vite build 通过、单元自测 12/12、1 核实测有数字 |
| `asr/*`（types、router、segmentLedger、sidecarProcess、sherpaStreamingProvider、fasterWhisperProvider、sherpaSidecar.py、fasterWhisperSidecar.py、models/README.md） | A 组 d43efa2 | 同上；TS 端到端 smoke 退出码 0 |
| `index.ts`、`test/audioEngine.test.ts`、`test/asrSmoke.ts`、`test/benchAsr.py` | A 组 d43efa2 | 同上 |
| `ttsProvider.ts`、`sherpaTtsBridge.py`、`languageIntelligence.ts` | D 组 `feat/live-tts-learn` 6547091 | tsc 通过、vite build 通过、三语 TTS 实测、语言学习 17 项检查全过 |
| `perfMonitor.ts`、`test/perfMonitor.test.ts` | 整合组（M11，新建） | 见下——本整合分支内待跑 |

## 待验证（原样并入，未编译、未测试）

| 文件 | 来源 | 状态与原因 |
|---|---|---|
| `segmentManager.ts`（M4 语义断句） | B 组 `wt-seg-trans` 未提交文件，原样复制 | **2026-12-12 整合分支内更新：`tsc --noEmit` 0 错误、`vite build` 通过**（见下“整合分支内已跑”）。但 B 组自拟的 T1–T8 真实测试计划（断句、方言标注、首翻延迟、译文质量）**仍未执行**；与 M3 真实事件流的对接未做。文件本身仍按“待验证”管理，直到 T1–T8 跑完。 |
| `translationEngine.ts`（M5 连续翻译引擎） | B 组 `wt-seg-trans` 未提交文件，原样复制 | **2026-12-12 整合分支内更新：`tsc --noEmit` 0 错误、`vite build` 通过**。但 T1–T8 未执行；`oneAiRouter.executeUnifiedTurn` 的运行时表现（免费池真实调用、六向译文质量、首翻延迟）**未测**；与 M4 真实输出的联调未做。仍按“待验证”管理。 |
| `subtitleManager.ts`（M6 字幕时间线） | C 组 `m6-m8-draft/` 草稿，原样复制 | **2026-12-12 整合分支内更新：`tsc --noEmit` 0 错误、`vite build` 通过；`node test/subtitle-timeline.test.ts` 48/48 通过（在本分支内跑过）**。但与 B 组真实事件流的对接、与 `/ws/interpreter` 的集成、真人真机 30 分钟 soak、iOS 实测**仍未做**。 |
| `../test/subtitle-timeline.test.ts`（M6 行为测试） | C 组草稿，原样复制到仓库根 `test/` | **2026-12-12 在本分支内跑过：48/48 通过。** 仍为模拟事件流 + 人工核对句对，不是现场语音链路验证。 |
| `src/components/live/LiveIntelligence.tsx` + `LiveIntelligence.css`（M7/M8 界面） | C 组草稿，原样复制 | **2026-12-12 整合分支内更新：`tsc --noEmit` 0 错误、`vite build` 通过**（JSX 编译与跨目录 import 已验证）。但与 `/ws/interpreter` 的集成、声纹透传、TTS 播放状态接回、真机两人面对面实测**仍未做**。 |

## 整合分支内已跑（2026-12-12，本组执行，结果见 final-acceptance 报告）

- `node node_modules/typescript/bin/tsc --noEmit`：**0 错误通过**（全部新文件均在检查范围内，含 B/C 文件）。
- `node node_modules/vite/bin/vite.js build`：**通过**（约 94 秒；`dist/` 为构建产物，已忽略；`public/` 无改动）。
- `npx tsx server/live-audio/test/perfMonitor.test.ts`：**30/30 通过**（M11 新建；修掉 1 处测试期望错误后通过，实现未改）。
- `node test/subtitle-timeline.test.ts`：**48/48 通过**（C 组测试，在本分支内跑过）。
- `npx tsx server/live-audio/test/audioEngine.test.ts`：**12/12 通过**（A 组测试，在整合分支内复跑）。
- `taskset -c 0 npx tsx server/live-audio/test/benchmark/runBenchmark.ts`：**跑完**（9 例，见 benchmark/results-2026-12-12.json）。
- `npx tsx server/live-audio/test/benchmark/translationProbe.ts`：**跑完**（现有兜底链路 6 向全通，见 translation-probe-2026-12-12.json）。
- 未跑：B 组 T1–T8 测试计划；与 `/ws/interpreter` 的接线；真人真机；30 分钟真实 soak。

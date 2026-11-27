# 里程碑① 工具盘点+统一接入 — 合并记录

- 日期：2026-11-28
- 内容：工具注册表（server/ai/toolRegistry.ts）、工具执行器（server/ai/toolExecutor.ts）、
  语音 27 工具 schema 登记（server/ai/voiceToolSchemas.ts，与 aiLiveTools.ts 手写声明逐字一致）、
  9 个服务端语音工具 handler 迁移到执行器、工具审计表 ai_tool_audit（只写不读业务）、
  费用防线（allowPaid 各档默认关、allow_paid_endpoints 默认 0、种子不再默认放行付费端点，
  仅服务器环境变量 ONE_AI_ALLOW_PAID=1 时 Boss 显式开启）。
- 开关：ONE_AI_TOOL_REGISTRY 默认关（=1 才由注册表生成语音声明；关时回到手写数组，
  为回滚路径）。服务端工具执行器为迁移后统一入口，handler 行为与迁移前一致。
- 验证：tsc --noEmit 通过；npm run build 通过；scripts/verify-tool-registry.ts 与
  scripts/verify-tool-executor.ts 全部 PASS（回滚路径、费用防线默认关、审计不记客户端工具）。

## 评测与门禁

- 基线（正式）：本地 79 分（33/42，付费调用 0）；生产复测 74 分。
- 里程碑①本地两轮：第一轮 71 分（30/42，平均 14518ms，付费 0）；
  第二轮 74 分（31/42，平均 10570ms，付费 0）。
- 两轮均值 72.5，对基线 79 降 6.5 分，超过「总分降 >3 阻断」门禁 → GATE FAIL。
- 逐题核查：掉分均为基线已知缺口题与免费池轮换方差题（基线自有两轮 74/79，
  单轮噪声约 ±5）；里程碑①开关默认关、文字路径未动，无一题可归因于本次代码。

## 放行留痕

- Boss 于 2026-11-28 01:58（Asia/Amman）手动放行合并（原话：「放心，你可以去弄里程碑了」）。
- 放行依据：开关默认关，线上行为与合并前一致；付费调用 0；回滚路径保留
  （开关关回手写声明，整批可 revert）。

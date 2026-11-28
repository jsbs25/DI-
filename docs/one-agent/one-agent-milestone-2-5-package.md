# 里程碑②–⑤+第二阶段 完整包 — 合并记录

- 日期：2026-11-28
- 内容（七块，开关全部默认关，合并本身不改变线上行为）：
  - ② 规划与执行循环（reasoningEngine/agentExecutor/taskPlanner；开关 ONE_AI_TEXT_TOOLS、ONE_AI_PLANNER）
  - ③ 任务持久化暂停恢复（taskState；随 ONE_AI_TEXT_TOOLS）
  - ④ 纠错与验证（errorRecovery/resultVerifier；开关 ONE_AI_ERROR_RECOVERY、ONE_AI_VERIFIER）
  - ⑤ 多模型协作（teacherDistill+知识沉淀+github_read/workspace_files/memory_search；开关 ONE_AI_TEACHER_DISTILL）
  - 工具扩充（generate_image_file/set_companion_avatar/set_reminder/download_file+Cloudflare Boss 表单位；开关 ONE_AI_TOOLBOX）
  - 语义记忆（语义召回过渡实现+画像+身份签发；开关 ONE_AI_SEMANTIC_MEMORY）
  - 人格状态机（personaState；开关 ONE_AI_PERSONA_STATE）
  - 里程碑①开关 ONE_AI_TOOL_REGISTRY 仍默认关；费用防线默认关（allowPaid 各档 false，仅 ONE_AI_ALLOW_PAID=1 时 Boss 显式开启）。
- 权限边界：自主执行不自动获得删除/部署等高风险权限；高风险动作走确认门。
- 接入方式：以最新 main（里程碑①合并后）为底叠加本包改动；src/components/boss/BossAdminPortal.tsx 与 main 的 TMDB/OMDb 表单做三方合并（两边表单均保留）。

## 评测与门禁（日志原件在本地评测记录中）

- 基线（正式）：本地 79 分（付费调用 0）；生产复测 74 分。
- ② 规划与执行循环：开关关 71 / 开关开 69，两轮均低于基线 79 → 门禁未过（GATE FAIL）；付费调用 0；回滚演练通过。
- ③ 任务持久化：两轮 79/74，均值 76.5；A7/A8 定向 27/27；付费 0。
- ④ 纠错与验证：全量轮 64（免费池耗尽轮）；定向全过；付费 0。
- ⑤ 多模型协作：两轮 83/83；付费 0。
- 工具扩充：79，与基线持平；付费 0。
- 语义记忆：88；付费 0。
- 人格状态机：两轮 79/79；付费 0。

## 放行留痕

- Boss 于 2026-11-28 11:12（Asia/Amman）在选项卡点了「现在接入」。此前已如实告知：里程碑②两轮 71/69 低于基线 79、门禁未过、接入合并需明确放行并留痕；此点视为 Boss 放行里程碑②门禁（按里程碑①先例）。
- 放行依据：全部开关默认关，线上行为与合并前一致；付费调用 0；回滚路径保留（关开关回旧链路，整批可 revert）。

## 灰度状态

- 合并部署后不擅自打开全部开关。建议先灰度 ONE_AI_TEXT_TOOLS 并跑生产评测对生产基线 74，再逐个开其余开关；开开关属线上行为变更，等 Boss 决定后再执行。

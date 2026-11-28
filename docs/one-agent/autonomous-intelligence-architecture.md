# ONE AUTONOMOUS INTELLIGENCE 架构设计

> 版本：2026-11-28（Boss 2026-11-28 21:27 总指令，硬截止 2026-11-29 12:00 Asia/Amman）
> 基线：GitHub jsbs25/DI- main `4c63161`（PR #214 合并后）。开发在独立分支 `feat/one-autonomous-intelligence`，**未合并生产、未部署**，等 Boss 授权。
> 原则：复用已有自主执行核心七模块与小浏览器成果；新能力全部开关默认关，关时零行为变化；免费模型优先、付费调用 0；全站声音只用谷歌；AI 对外只自称 ONE AI。

## 1. 现状盘点（动手前核查结论）

| 能力 | 现状（已上线） | 本次补缺口 |
|---|---|---|
| One Brain | reasoningEngine + taskPlanner + agentExecutor（文字侧执行循环）+ personaState | Orchestrator 主控编排层（角色分工/并行/合并/验证） |
| One Memory | memoryStore（SQLite+FTS5 长期记忆）、semanticMemory（同义混合过渡版，开关关） | 记忆管理 API（查/改/删/导出/去重）、前端令牌接线核实 |
| One Runtime | taskState（单会话任务状态机：暂停/恢复/幂等） | **真后台任务引擎**：队列+租约+重试+重启恢复+worker 循环（不依赖用户开网页） |
| One Scheduler | 无服务端用户级调度 | 一次性/间隔/cron 子集调度 + 通知 |
| One Browser | browserProxy（代理重写/去广告/无痕/下载/拦截器命令通道）+ control_browser 20 动作 | 页面快照（DOM 语义提取+编号引用）、浏览器任务记录、无头浏览器可选层 |
| One Workspace | workspace_files 工具（用户文件） | 每用户隔离工作区 + 白名单命令执行 + 配额 + 审计 |
| One Orchestrator | agentOrchestrator（server/oneAi，旧编排）+ teacherDistill 双答 | 角色化多智能体（主控/研究/浏览器/开发/测试/安全/运维） |
| One Tools | toolRegistry（统一注册/校验/审计） | 健康检查 + 工具目录/版本 API |
| One Developer | selfDevEngine（沙盒提案/快照/应用/验证/回滚） | 提案→应用→验证→报告闭环 API + GitHub 分支/PR 流程（默认关、四重门） |
| One Sentinel | 确认门、ai_tool_audit、费用防线、quotaAndSecurity | 权限分级（read/dev/repo_write/deploy/prod_data）、紧急停止、审计查询、提示注入过滤 |
| AI Center 集成 | AIHub 聊天+小浏览器+状态行 | Agent Workspace 面板（任务/定时/子智能体/浏览器/工作空间/记忆/安全/工具） |

## 2. 新增模块与文件

```
server/agentRuntime/      Runtime 任务引擎 + Scheduler + 路由（开关 ONE_AGENT_RUNTIME）
server/agentOrchestrator/ 多智能体编排（开关 ONE_AGENT_ORCHESTRATOR）
server/agentWorkspace/    云端工作空间（开关 ONE_AGENT_WORKSPACE，执行另加 ONE_AGENT_WORKSPACE_EXEC）
server/agentBrowser/      浏览器快照/任务记录/无头可选层（开关 ONE_AGENT_BROWSER / ONE_AGENT_BROWSER_HEADLESS）
server/agentSecurity/     Sentinel 权限/急停/审计/注入防护（开关 ONE_AGENT_SENTINEL）
server/ai/toolHealth.ts   工具健康检查与目录
server/agentMemory/       记忆管理（开关 ONE_AGENT_MEMORY_ADMIN）
server/agentDeveloper/    自主开发闭环（开关 ONE_AGENT_DEVELOPER_GITHUB_WRITE 控制 GitHub 写）
src/components/ai/AgentWorkspacePanel.tsx  前端面板（后端 health 404 时不显示入口）
```

数据库：复用现有 one_ai.db（node:sqlite，WAL），新增表全部 `CREATE TABLE IF NOT EXISTS`，只加表不改旧表：
`agent_runtime_tasks`、`agent_runtime_logs`、`agent_schedules`、`agent_notifications`、
`agent_orch_runs`、`agent_orch_subtasks`、`agent_workspace_jobs`、`agent_browser_tasks`、
`agent_security_flags`、`agent_audit_logs`、`agent_dev_runs`。回滚 = 关开关即可，残留空表无害。

## 3. 全流程（验收主线）

```
用户提任务（AI Center / API）
  → Runtime 入队（agent_runtime_tasks, queued）
  → worker 领取（租约+心跳）→ Orchestrator 主控拆解
  → 子智能体按角色执行（研究走 web_research、浏览器走 snapshot/control_browser、
    开发走 Workspace+selfDev、测试走验证、 安全走 Sentinel 检查）
  → 结果验证（resultVerifier 确定性检查）→ 失败走 errorRecovery/重试
  → 完成：结果落库 + 通知 + 记忆沉淀 → AI Center 汇报
  → 失败：退避重试，超限标 failed 并如实汇报
暂停/恢复/取消：Runtime 状态机；服务重启：过期租约自动回收续跑。
```

## 4. 安全模型（Sentinel）

- 权限五级：read < dev < repo_write < deploy < prod_data。deploy/prod_data 仅 Boss 且必须确认；repo_write 仅 Boss 且确认。
- 紧急停止：环境变量 `ONE_AGENT_EMERGENCY_STOP=1` 或 Boss 在面板一键停（DB flag），停后所有新工具执行被守卫拒绝。
- 凭据隔离：Workspace 命令执行只透传 PATH/HOME/LANG；GitHub token 只从 Boss 后台表单存储读取，绝不入代码/日志；审计日志参数脱敏。
- 提示注入防护：工具/网页返回内容进模型前过 `sanitizeToolResultForModel`（不可信数据边界标记 + 指令句式过滤）。
- 自主开发红线：只建分支+开 PR，绝不合并、绝不推 main、绝不部署。

## 5. 开关清单（全部默认关，生产行为不变）

| 开关 | 作用 |
|---|---|
| ONE_AGENT_RUNTIME | 后台任务引擎+调度+通知 |
| ONE_AGENT_ORCHESTRATOR | 多智能体编排 |
| ONE_AGENT_WORKSPACE | 工作区文件服务 |
| ONE_AGENT_WORKSPACE_EXEC | 工作区命令执行（白名单） |
| ONE_AGENT_BROWSER | 浏览器快照/任务记录 API |
| ONE_AGENT_BROWSER_HEADLESS | 无头浏览器截图/真渲染（需浏览器二进制） |
| ONE_AGENT_SENTINEL | 安全接口+守卫 |
| ONE_AGENT_MEMORY_ADMIN | 记忆管理 API |
| ONE_AGENT_DEVELOPER_GITHUB_WRITE | 自主开发 GitHub 写（分支/PR） |
| ONE_AGENT_EMERGENCY_STOP | 全局急停（=1 停） |

## 6. 部署与回滚（Boss 授权后）

部署：合并分支到 main → 现有 GitHub Actions 自动部署（流程不变）。新表自动建；开关默认关，上线后按需要逐个开（环境变量），每开一个跑一次生产评测对基线 74。
回滚：单个开关设 0 重启即关；整体回滚 = revert 合并提交重新部署；新增表残留无害，不删数据。

## 7. 诚实边界

- 大脑仍是免费模型池，不是 Pip 本人；Pip 原声搬不进来。
- Workspace 是进程+目录围栏，不是容器级隔离；生产小服务器资源有限，命令白名单收得很紧。
- 无头真浏览器取决于生产服务器能否装 Chromium（见浏览器子任务结论）；代理小浏览器仍是 iframe+重写，不是真 Chrome 内核（登录风控/验证码/DRM 边界不变）。
- 语义记忆真向量仍需免费 embedding 端点，现为同义混合过渡版；开关默认关等 Boss 拍板。
- 训练自有模型权重/自有声音引擎不在本期（需数据积累+外部 GPU）。

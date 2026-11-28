# ONE AUTONOMOUS INTELLIGENCE 交付报告

> Boss 指令：2026-11-28 21:27 立即启动研发，硬截止 2026-11-29 12:00 (Asia/Amman)。
> 基线：GitHub jsbs25/DI- main `4c63161`。成果在独立分支 `feat/one-autonomous-intelligence`
> （首批提交 `c2c5c0159be2` + 接续轮次提交），**未合并 main、未部署生产、未改生产服务器/配置**，等 Boss 授权。
>
> **接续轮次（2026-11-28 21:55 后，Boss 定版授权范围：研发/仓库写入/测试全权交开发侧，唯独上线权利 Boss 保留）**：
> 独立复验全部套件后补齐四项缺口——Sentinel 守卫接进 toolExecutor 执行链、Runtime 通知接 Web Push、
> Developer 多轮自愈修复、前端 HTTP 请求带记忆令牌头；并修复 search_movies 目录重复登记与
> 4 条语音工具声明手写/生成漂移（verify-tool-registry 转全绿）。已推送提交 `eece1518`。
>
> **深夜轮次（2026-11-28 22:10 后，Boss 休息并令「今晚绝不再弹批准卡」）**：只在本地克隆继续——
> 编排器工具子集改代码级硬过滤、cron 补英文名与 @别名、Workspace node 内存封顶、服务器启动冒烟
> 两轮真实验证。**以下 10 个文件为本地未推送改动**（明天 Boss 授权时随合并一起推送）：
> server/ai/agentExecutor.ts、server/ai/reasoningEngine.ts、server/agentOrchestrator/orchestrator.ts、
> server/agentOrchestrator/roles.ts、server/agentRuntime/scheduler.ts、server/agentWorkspace/commandRunner.ts、
> scripts/test_oai_tool_filter.ts、scripts/test_oai_cron_names.ts、scripts/test_oai_workspace_memory.ts、
> scripts/test_oai_boot_smoke.ts（外加本文件更新）。详见第 9 节更新。
> 架构设计见 `autonomous-intelligence-architecture.md`；技术研究见 `research-2026-11-28.md`。
>
> **时序说明（2026-11-28 21:55 Boss 追加「今晚不推送、不弹批准卡」）**：该追加指令到达时，
> 独立分支的创建与推送已经完成（推送只到独立分支，不触发部署；main 与生产全程未动）。
> 追加指令到达后已立即停用一切连接器操作，后续只用本地文件工作。明天授权时可直接用
> 该分支合并，也可弃用重推——本地工作区 `~/workspace/earth-one-di-oai` 与分支内容一致。

## 1. 十个模块交付状态

| 模块 | 状态 | 说明 |
|---|---|---|
| One Brain 智能核心 | ✅ 复用+增强 | 原 reasoningEngine/agentExecutor/taskPlanner 不变；新增 Orchestrator 主控拆解/合并/验证 |
| One Memory 长期记忆 | ✅ 管理层完成 | 查/改/删/导出/去重 API；前端身份令牌：语音 WS + HTTP 两条路径均已接线（接续轮次补 HTTP 头）；语义开关仍关待 Boss 拍板 |
| One Runtime 持久化任务引擎 | ✅ 完成 | 队列+租约+心跳+退避重试+暂停/恢复/取消+重启恢复+worker 循环+通知，86 项测试 |
| One Browser 浏览器操作 | ✅ 完成（边界内） | 页面语义快照+编号引用+拦截检测+浏览器任务记录+无头可选层；真 Chromium 需服务器装包，见已知问题 |
| One Workspace 云端工作空间 | ✅ 完成 | 每用户隔离目录+配额+白名单命令+审计+node 内存封顶，97+10 项测试；进程级围栏非容器隔离 |
| One Orchestrator 多智能体 | ✅ 完成 | 七角色（主控/研究/浏览器/开发/测试/安全/运维）、并行分层、失败隔离、合并验证、工具子集代码级硬过滤，54+12 项测试 |
| One Tools 动态工具系统 | ✅ 补强完成 | 工具健康检查+目录/版本 API；search_movies 双来源登记已在目录层按优先级去重（校验语义不变）；4 条语音声明手写/生成漂移已同步，verify-tool-registry 全绿 |
| One Developer 自主开发 | ✅ 闭环+自愈完成 | 提案→校验→快照→应用→验证→回滚→报告；多轮自愈（失败喂回模型修复、默认 2 轮上限 3、每轮独立快照回滚，`POST /api/agent-developer/apply-repair`）；GitHub 只开 PR（四重门、默认关），47+14 项测试 |
| One Scheduler 主动任务 | ✅ 完成 | 一次性/间隔/cron（5 段全语法+英文名+@别名）+通知（随 Runtime 套件 86 项）；任务通知已接 Web Push（尽力而为，7 项测试） |
| One Sentinel 安全管理 | ✅ 完成+接线 | 五级权限+急停+审计脱敏+提示注入过滤，51 项测试；守卫已接进 toolExecutor 执行链（开关开才生效，关时零变化，6 项接线测试） |

全流程端到端（任务→入队→编排拆解→三角色执行→合并→完成→通知→记忆→工作区→快照→守卫）：
`scripts/test_oai_e2e.ts` 全部通过。

## 2. 测试结果

| 套件 | 结果 |
|---|---|
| test_oai_runtime | 86/86 通过 |
| test_oai_orchestrator | 54/54 通过 |
| test_oai_workspace | 97/97 通过 |
| test_oai_browser | 42/42 通过 |
| test_oai_sentinel | 51/51 通过 |
| test_oai_memory_dev | 47/47 通过 |
| test_oai_e2e | 全部通过（13 项断言） |
| test_oai_sentinel_wiring（接续轮次新增） | 6/6 通过（守卫接线：急停拦截/确认门/开关关零变化） |
| test_oai_runtime_push（接续轮次新增） | 7/7 通过（通知落库+推送调用+推送抛错不影响任务） |
| test_oai_dev_repair（接续轮次新增） | 14/14 通过（自愈成功/轮次耗尽/首轮直通） |
| test_oai_tool_filter（接续轮次新增） | 12/12 通过（声明层过滤+编排器透传） |
| test_oai_cron_names（接续轮次新增） | 22/22 通过（英文名/别名/下一次计算/非法报错） |
| test_oai_workspace_memory（接续轮次新增） | 10/10 通过（内存封顶：正常跑/OOM 被终止/宿主存活） |
| test_oai_boot_smoke（接续轮次新增） | 13/13 通过（真实启动两轮：关时首页 200+新路由 404，开时新路由 401 已注册） |
| 既有套件抽查 | test_store_concurrency、test_notification_policy 通过；**test_ai_session_history 失败为既有问题**（src/utils/aiSessionHistory.ts 有 `window` 守卫、Node 下无操作，main 上同样失败，与本批无关） |
| scripts/verify-tool-registry | 全部通过（接续轮次修复 4 条声明漂移后转绿） |
| `npx tsc --noEmit` | 干净（接续轮次复验） |
| `npm run build` | 通过（PWA 预缓存 242 条；接续轮次复验） |

模型评测（43 题对基线 79/生产 74）：沙箱无免费模型凭据，未跑；新开关默认全关，
生产行为零变化。开开关后请 Boss 在 Boss 后台「评测基线」跑一轮对生产基线 74，
或在有凭据的环境跑。付费调用：全部测试 0（stub 模型）。

## 3. API 文档（新增，全部需登录；开关关时 404/503）

- Runtime：`POST/GET /api/agent-runtime/tasks`、`GET /tasks/:id`、`POST /tasks/:id/pause|resume|cancel|retry`、`GET/POST/DELETE /api/agent-runtime/schedules`、`GET /api/agent-runtime/notifications`、`POST /notifications/:id/read`、`GET /api/agent-runtime/health`
- Orchestrator：`POST /api/agent-orchestrator/run`、`GET /runs`、`GET /runs/:id`、`GET /roles`
- Workspace：`GET /api/agent-workspace/files`、`GET/PUT/DELETE /file`、`POST /mkdir`、`POST /run`、`GET /jobs`、`GET /usage`
- Browser：`POST /api/agent-browser/snapshot`、`GET /tasks`、`GET /tasks/:id`、`POST /screenshot`、`GET /capabilities`
- Security/Tools：`GET /api/agent-security/matrix|status|audit`、`POST /api/agent-security/emergency-stop`（仅 Boss）、`GET /api/agent-tools/health|catalog`
- Memory：`GET /api/agent-memory/list`、`PATCH/DELETE /:id`、`GET /export`、`POST /dedup`、`GET /status`
- Developer：`POST /api/agent-developer/propose|apply|apply-repair`（apply-repair 为多轮自愈：验证失败喂回模型修复再应用，默认 2 轮上限 3）、`GET /runs`、`GET /runs/:id/report`、`POST /github/pr`（四重门）

## 4. 数据库迁移

复用现有 one_ai.db（WAL），全部 `CREATE TABLE IF NOT EXISTS` 只加表：
agent_runtime_tasks、agent_runtime_logs、agent_schedules、agent_notifications、
agent_orch_runs、agent_orch_subtasks、agent_workspace_jobs、agent_browser_tasks、
agent_security_flags、agent_audit_logs、agent_dev_runs。
回滚不删表（残留空表无害），不改任何旧表旧数据。

## 5. 环境变量清单（新增，全部默认关）

ONE_AGENT_RUNTIME、ONE_AGENT_ORCHESTRATOR、ONE_AGENT_WORKSPACE、ONE_AGENT_WORKSPACE_EXEC、
ONE_AGENT_BROWSER、ONE_AGENT_BROWSER_HEADLESS、ONE_AGENT_SENTINEL、ONE_AGENT_MEMORY_ADMIN、
ONE_AGENT_DEVELOPER_GITHUB_WRITE、ONE_AGENT_EMERGENCY_STOP（=1 急停）。
可选：CHROMIUM_PATH（无头浏览器路径）、ONE_AGENT_WORKSPACE_ROOT（工作区根目录）、
ONE_AGENT_WORKSPACE_NODE_MEMORY_MB（工作区 node 内存上限，默认 256，钳制 64–2048）。
既有开关（ONE_AI_*）与费用防线（ONE_AI_ALLOW_PAID 默认关）不变。

## 6. 安装/启动（本地或测试环境）

1. `npm ci && npm run build`（与现流程一致）。
2. 需要哪个模块就设对应环境变量 =1 后启动服务；Runtime worker 随服务启动自动跑（开关开时）。
3. 前端面板入口在 AI 中心，`GET /api/agent-runtime/health` 404 时自动隐藏。

## 7. 部署方案（Boss 授权后执行）

0. 先把深夜轮次 10 个本地文件推送到 `feat/one-autonomous-intelligence`（清单见文首），复跑全部套件确认绿。
1. 合并 `feat/one-autonomous-intelligence` → main（现有 GitHub Actions 自动部署，流程不变）。
2. 上线后开关默认全关，行为与现网一致；新表自动建。
3. 逐个开开关（建议顺序：SENTINEL → RUNTIME → ORCHESTRATOR → BROWSER → MEMORY_ADMIN → WORKSPACE → WORKSPACE_EXEC → DEVELOPER_GITHUB_WRITE），每开一个跑生产评测对基线 74 + 手机实测。
4. 无头浏览器：先确认 Enzonic 能否装 Chromium（约 150MB+，单实例 200–500MB 内存），能装再开 ONE_AGENT_BROWSER_HEADLESS。

## 8. 回滚方案

- 单模块：环境变量设 0 重启即关（路由 404/503、worker 停）。
- 整体：revert 合并提交重新部署；新增表残留无害，不删数据。
- 紧急：ONE_AGENT_EMERGENCY_STOP=1 或面板急停按钮（Boss），立即停所有新工具执行。

## 9. 已知问题与未完成清单（诚实列出）

1. **模型评测未跑**：沙箱无免费模型凭据；需 Boss 后台或有凭据环境跑对基线（见第 2 节）。
2. **真 Chromium/Playwright 未落地**：沙箱与现服务器无浏览器二进制；无头层接口已备好（装 Chromium 后设 CHROMIUM_PATH 即用其 CLI 截图/真渲染），是否装包待 Boss 确认服务器权限。
3. **语义记忆真向量未接**：仍同义混合过渡版；前端令牌语音 WS + HTTP 两条路径均已接线（接续轮次补 HTTP x-memory-token 头）；开关默认关，待 Boss 拍板（开开关前需定匿名旧记忆迁移口径）。
4. ~~编排器工具子集是提示词级约束~~ **已改代码级硬过滤（接续轮次）**：runAgentTask 新增 allowedTools——只向模型声明名单内工具（listTextAgentTools 过滤），executeToolCall 对名单外调用直接拦截（tool_not_allowed）；编排器子任务/拆解/合并三处均透传角色子集。12 项测试（执行层拦截与 coupleOnly 同构，无模型 stub 未做全链路断言，声明层已保证模型看不到名单外工具）。确认门仍由执行器把守。
5. **Workspace 是进程+目录围栏**，非容器隔离；工作区脚本以服务进程身份运行——真沙箱（容器/独立用户）未做。接续轮次已加 node 进程 V8 内存封顶（默认 256MB 可调，npm/npx 经 NODE_OPTIONS 下传，10 项测试），防脚本吃光宿主内存。
6. ~~search_movies 工具重复登记~~ **已处理（接续轮次）**：双来源登记各有用途（语音 def + clientAction 类型校验），listTools 目录层按 getToolDef 优先级去重，校验语义不变；另修复 4 条语音声明手写/生成漂移（browser_and_search、recall_or_save_memory、control_youtube、control_browser 以 voiceToolSchemas 为准同步），verify-tool-registry 全绿。
7. ~~Sentinel 守卫未接进 toolExecutor 执行链~~ **已接线（接续轮次）**：executeVoiceServerTool 在开关 ONE_AGENT_SENTINEL=1 时先过守卫（enabled→急停→权限等级→确认门，拦截写审计如实回包）；语音路径以当场指令为确认、文字路径以执行器确认门为确认；开关关零行为变化（6 项接线测试）。
8. ~~Runtime 通知未接推送~~ **已接（接续轮次）**：worker 完成/失败/待确认通知落库后尽力而为 Web Push（无订阅静默、推送失败不影响任务，7 项测试）。
9. ~~Developer 多轮自愈修复未做~~ **已做（接续轮次）**：devApplyWithRepair 验证失败把诊断喂回模型生成修复提案再应用（默认 2 轮上限 3，每轮独立快照+回滚），`POST /api/agent-developer/apply-repair`（同 apply 的 confirm+Boss 门），14 项测试。
10. **前端面板未做真机验收**：构建通过、接口降级齐全；需 Boss 手机 PWA 实测（开关开后）。
11. **训练自有模型/自有声音引擎**：不在本期（需数据积累+外部 GPU），与既定路线一致。
12. cron 支持 5 段全语法（接续轮次补英文月份/星期名与 @别名，22 项测试）；仍不支持秒级 6 段；interval/cron 错过不补跑。
13. 浏览器快照不执行 JS（无头层可用时才真渲染）；不带登录 Cookie，登录后页面只见登录页。

## 10. 性能与成本评估

- 新增代码约 7,300 行服务端 + 2,200 行前端 + 7 个测试套件；全部开关关时零运行时开销（路由守卫直接 404、worker 不启动）。
- 开 Runtime 后：worker 轮询默认 2s、并发 2；任务本身走既有免费模型链路（每任务约 4–11 次模型调用，与里程碑计划估算一致），费用防线不变，付费调用 0。
- Workspace 配额：单文件 5MB / 每用户 200MB / 2000 文件；命令超时 60s 上限 300s、输出 256KB、每用户并发 2。小服务器需留意磁盘总量。

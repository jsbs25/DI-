# ONE 自主智能体执行核心 · 开关打开记录（2026-11-28）

- 指令：用户 2026-11-28 11:24 下令「全部开了」。
- 背景：整包（里程碑②③④⑤+工具扩充+语义记忆+人格状态机）已于 11:23 合并上线，
  开关原为纯环境变量（=== '1' 才开、默认关）；生产环境变量在服务器面板，
  部署不碰 .env，故本次以代码侧集中默认值打开（server/ai/oneAiSwitches.ts），
  环境变量仍双向覆盖（=1 开 / =0 关），随时可回滚。

## 打开前 → 打开后

| 开关 | 打开前 | 打开后 | 改动位置 |
|---|---|---|---|
| ONE_AI_TOOL_REGISTRY | 关 | 开 | oneAiSwitches.ts 默认值 |
| ONE_AI_TEXT_TOOLS（③任务持久化随此） | 关 | 开 | 同上 |
| ONE_AI_PLANNER | 关 | 开 | 同上 |
| ONE_AI_ERROR_RECOVERY | 关 | 开 | 同上 |
| ONE_AI_VERIFIER | 关 | 开 | 同上 |
| ONE_AI_TEACHER_DISTILL | 关 | 开 | 同上 |
| ONE_AI_TOOLBOX | 关 | 开 | 同上 |
| ONE_AI_PERSONA_STATE | 关 | 开 | 同上 |
| ONE_AI_SEMANTIC_MEMORY | 关 | 保持关 | 见下 |
| ONE_AI_ALLOW_PAID（费用防线） | 关 | 保持关 | 未动，仍纯环境变量 |

## 语义记忆为何先停

服务端签发接口 POST /api/ai/memory-identity 已在，但前端从不调用、也不带
memoryToken（只带自报 profileKey）。此时打开语义开关，匿名语音/文字用户会
全部落到共享 guest 记忆空间（丢各自匿名记忆且互相串话）。登录用户不受影响。
待前端接线（调用签发接口、保存令牌、WS 与请求带上令牌）后再开此开关。

## 费用防线

- ONE_AI_ALLOW_PAID 未打开（纯环境变量、默认关）；各层级 allowPaid 硬编码 false。
- 存量路由策略旧行：启动时归零 allow_paid_endpoints（server/oneAi/db.ts，
  仅当 ONE_AI_ALLOW_PAID 未设为 1 时执行），与层级硬过滤双重保险，付费调用必须为 0。

## 回滚方法

- 单个开关：服务器面板设环境变量 ONE_AI_<开关>=0 后重启（立即生效，不用部署）。
- 全部回滚：回退本次提交，或把 oneAiSwitches.ts 默认值改回 false 后重新部署。
- 回滚演练（全关路径）已本地通过：旧链路聊天正常、ONE AI 自称不变。

## 权限边界

开开关不授予删除/部署等高风险权限：工具确认门（requiresConfirm）、夫妻边界、
ONE AI 自称、谷歌声音、自问自答防护均未改动。

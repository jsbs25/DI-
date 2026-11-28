# One Workspace 完整容器隔离 + 真浏览器（2026-11-28）

Boss 2026-11-28 22:27 语音授权：所有权利全部授权，包括生产服务器改动。
把 One Workspace 的「进程 + 目录围栏」升级为完整容器隔离，并落地真浏览器
（Chromium + Playwright/CDP）。本分支基于 main `26efec5`（PR #215 已合并）。

## 做了什么

### 容器隔离（One Workspace）
- `deploy/agent-workspace/Dockerfile`：工作空间镜像（Node 22 + Python3 + Git +
  构建工具 + Playwright 自带 Chromium + 中文字体），非 root 用户 oneagent(10001)。
- `deploy/agent-workspace/docker-compose.agent.yml`：workspace-exec（无网络）与
  browser（bridge 出网）两服务；只读根、tmpfs /tmp、cap_drop ALL、
  no-new-privileges、seccomp 白名单、内存 1g/1.5g、CPU 1 核、pids 256、
  每用户持久化命名卷 `one-ws-<用户编号>`。
- `deploy/agent-workspace/seccomp.json`：默认拒绝的系统调用白名单。
- `server/agentWorkspace/containerRunner.ts`：一次性加固 `docker run --rm`
  执行层（纯 argv 构建可测、Docker/镜像探测、超时强杀容器、输出封顶、
  只透传 HOME/LANG、每用户命名卷）。`commandRunner.ts` 新增后端分发：
  `ONE_AGENT_WORKSPACE_BACKEND=container` 且 Docker 可用时走容器，
  否则诚实回退进程围栏；白名单/围栏/审计不变。

### 真浏览器（One Browser）
- `server/agentBrowser/playwright.ts`：Chromium + Playwright（CDP 可选外部连接），
  动作：goto/click/fill/press/scroll/screenshot/accessibility（无障碍树）/
  download/upload；每用户独立 BrowserContext + storageState 文件隔离登录状态；
  每步写 agent_browser_tasks 记录；只接受 http/https；下载/上传经工作区围栏。
- `playwright` 进 `optionalDependencies`（1.49.1，免费 MIT）；未装包/无二进制时
  `detectPlaywright()` 诚实返回 available:false，与现有代理小浏览器共存。

### 部署文档
- `deploy/agent-workspace/README.md`：服务器装 Docker、构建镜像、验收命令、
  开关表、回滚，逐步中文。注意 Enzonic 面板机装不了 Docker，需一台能装
  Docker 的小 VPS 专门跑容器（网站本体不动）。

## 测试（沙箱实跑，付费调用 0）
- 新增 `scripts/test_oai_container_browser.ts`：**50 项断言全过**——加固 argv
  全量、后端诚实降级、部署资产结构、seccomp 白名单、Playwright 诚实降级、
  路径/符号链接逃逸被拒、容器开关下回退进程围栏且命令真执行。
- 回归：test_oai_workspace 97 项、test_oai_browser 42 项、
  test_oai_workspace_memory 10 项全过；`tsc --noEmit` 干净；`npm run build` 通过。
- 沙箱无 Docker/Chromium，真实容器起停与真网页操作需在装好 Docker 的
  服务器上按 README 验收命令验证（已写明步骤）。

## 还差什么
- 生产服务器实际装 Docker + 构建镜像（需一台可装 Docker 的 VPS，Boss 面板
  步骤见 README；Enzonic 装不了）。
- 装好后开 `ONE_AGENT_WORKSPACE_BACKEND=container` 与
  `ONE_AGENT_BROWSER_PLAYWRIGHT=1`，真机验收容器执行与真浏览器动作。
- 语义记忆真向量、模型评测等不在本批（见 autonomous-intelligence-delivery.md）。

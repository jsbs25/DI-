# One Workspace 容器隔离 + 真浏览器 · 部署说明

Boss 2026-11-28 22:27 授权：所有权利全部授权，包括生产服务器改动。本目录把
One Workspace 从「进程 + 目录围栏」升级为完整容器隔离，并落地真浏览器
（Chromium + Playwright/CDP）。

## 这套东西是什么

- `Dockerfile`：工作空间镜像（Node 22 + Python3 + Git + 构建工具 + Playwright
  自带 Chromium + 中文字体），非 root 用户 `oneagent`（10001）。
- `docker-compose.agent.yml`：两个服务——`workspace-exec`（命令执行，无网络）
  与 `browser`（真浏览器，出网 bridge）；都是只读根文件系统、capabilities
  全收紧、no-new-privileges、seccomp 白名单、内存/CPU/pids 封顶、
  每用户一个持久化命名卷 `one-ws-<用户编号>`。
- `seccomp.json`：系统调用白名单（默认拒绝，只放行 Node/Python/Chromium 必需）。
- 服务端代码：`server/agentWorkspace/containerRunner.ts`（一次性加固容器执行，
  无 Docker 时诚实回退进程围栏）、`server/agentBrowser/playwright.ts`
  （真浏览器动作：打开/点击/输入/滚动/截图/无障碍树/下载/上传，
  每用户登录状态隔离，每步写任务记录）。

## 服务器要装什么（一次性）

需要一台能装 Docker 的 Linux 服务器（有 root 或 sudo）。

> 注意：现在的 Enzonic 面板机只有 NAT 端口、没有完整系统权限，**装不了 Docker**。
> 两条路二选一：
> 1. 新开一台能装 Docker 的小 VPS（比如 Cloudzy 法兰克福同规格，约 $2/月），
>    专门跑容器工作空间与真浏览器；网站本体不动。
> 2. 或把网站整体迁到能装 Docker 的机器（动作大，不推荐本轮做）。
> 选 1 时，网站服务器通过环境变量把容器后端指过去（见下「开关」）。

### 步骤（在新 VPS 上，照着敲）

1. 登录 VPS（SSH），装 Docker：
   ```
   curl -fsSL https://get.docker.com | sh
   docker --version
   ```
   看到版本号就是装好了。
2. 把本目录（`deploy/agent-workspace`）拷到 VPS 上（git clone 仓库后进入该目录即可）。
3. 构建镜像（第一次约 5–10 分钟）：
   ```
   cd deploy/agent-workspace
   docker build -t one-agent-workspace:latest .
   ```
4. 验收容器能起、工作卷持久：
   ```
   docker run --rm -v one-ws-00001:/workspace one-agent-workspace:latest sh -c 'echo hello > /workspace/a.txt && cat /workspace/a.txt'
   docker run --rm -v one-ws-00001:/workspace one-agent-workspace:latest cat /workspace/a.txt
   ```
   第二次还能读到 `hello`，说明文件持久化正常。
5. 验收真浏览器能开网页（截图落地到工作卷）：
   ```
   docker run --rm -v one-ws-00001:/workspace one-agent-workspace:latest node -e "const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage();await p.goto('https://example.com');await p.screenshot({path:'/workspace/shot.png'});console.log(await p.title());await b.close();})()"
   ```
   输出网页标题、工作卷里有 `shot.png`，就是通了。

## 开关（网站服务器环境变量）

在网站的启动配置（面板「启动设置/环境变量」）里加：

| 变量 | 值 | 说明 |
|---|---|---|
| `ONE_AGENT_WORKSPACE_BACKEND` | `container` | 命令走容器隔离；无 Docker 时自动回退进程围栏 |
| `ONE_AGENT_BROWSER_PLAYWRIGHT` | `1` | 启用真浏览器层 |
| `ONE_AGENT_WORKSPACE_IMAGE` | `one-agent-workspace:latest` | 镜像名（默认即此） |
| `ONE_AGENT_WORKSPACE_CONTAINER_MEMORY_MB` | `1024` | 单容器内存上限（默认 1024） |
| `ONE_AGENT_WORKSPACE_CONTAINER_CPUS` | `1` | 单容器 CPU 上限（默认 1） |
| `ONE_AGENT_BROWSER_CDP_URL` | （可选） | 外部 Chromium 的 CDP 地址；不填则本机启动 |

工作空间与浏览器总开关不变：`ONE_AGENT_WORKSPACE=1`、
`ONE_AGENT_WORKSPACE_EXEC=1`、`ONE_AGENT_BROWSER=1`。

## 验收清单

- [ ] `docker --version` 有输出
- [ ] 镜像构建成功（`docker images` 能看到 one-agent-workspace）
- [ ] 上面第 4 步两次读到 hello（持久化）
- [ ] 上面第 5 步输出标题且有 shot.png（真浏览器）
- [ ] 网站设好开关重启后，Boss 后台/日志无报错；让 AI 在工作区跑一条命令，
      审计记录（agent_workspace_jobs）里有这条
- [ ] 容器内读不到宿主文件：`docker run --rm one-agent-workspace:latest cat /etc/hostname`
      读到的是容器自己的，不是宿主的

## 回滚

- 关容器后端：把 `ONE_AGENT_WORKSPACE_BACKEND` 改回空（或删掉）重启，即回进程围栏。
- 关真浏览器：`ONE_AGENT_BROWSER_PLAYWRIGHT` 改回空重启。
- 删镜像/卷：`docker rmi one-agent-workspace:latest`、`docker volume rm one-ws-<编号>`
  （删卷会删该用户工作区文件，慎用）。

## 远程对接（网站服务端 ↔ VPS，2026-11-29）

网站服务端不在装 Docker 的机器上时，走远程对接：VPS 上跑
`vps-agent.mjs`（systemd 服务 one-vps-agent，端口 8791，HMAC 签名鉴权），该脚本依赖同目录的 `ssrf-guard.mjs`；更新时必须一起同步，不能只覆盖单个 `.mjs` 文件。浏览器会对初始目标、页面请求和重定向逐次做公网 DNS/IP 校验；网络诊断接口也会校验目标并禁止自动跟随重定向。DNS 解析与实际连接之间仍存在理论竞态，完整生产防护还需 VPS 网络层出口 ACL。
网站侧 `server/agentWorkspace/remoteContainerRunner.ts` 远程调用。
Boss 在 VPS 上的操作步骤见操作清单（拉代码 → 装 nodejs → 生成密钥 →
systemd 启动 → 验证 → Boss 后台「VPS 容器服务」表单填地址+密钥）。
VPS 未连通时网站诚实回退进程围栏，Boss 后台表单会显示连通状态。

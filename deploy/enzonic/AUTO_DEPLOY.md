# EARTH ONE GitHub 全自动部署配置说明（Enzonic Node 11 - France）

本工作流位于 `.github/workflows/deploy-production.yml`。配置完成下方 Secrets 后，每次执行：

```bash
git push origin main
```

GitHub Actions 将自动完成：
**安装依赖 → TypeScript 检查 → 构建 `dist/` → 增量上传代码（严格跳过并保护 `.env`、`server_data/`、`server_data.json`、`uploads/` 与数据库文件）→ 自动重启 Node.js → 轮询验证 `https://www.xn--dqry4os3s3gb.com/` 与 `/api/system/health` 是否正常。**

---

## 一、GitHub Secrets 配置（二选一）

进入 GitHub 仓库 `https://github.com/jsbs25/DI-/settings/secrets/actions` 点击 **New repository secret**：

### 模式 A：Enzonic / Pterodactyl 面板（SFTP + 面板 API 重启，最常见）

| Secret 名称 | 填写说明 |
| --- | --- |
| `SFTP_HOST` | Enzonic 面板 **Settings → SFTP Details** 中显示的服务器主机名或 IP（不含 `sftp://`） |
| `SFTP_PORT` | SFTP 端口（Pterodactyl/Enzonic 通常为 `2022`） |
| `SFTP_USERNAME` | Enzonic SFTP 用户名（如 `user.xxxx`） |
| `SFTP_PASSWORD` | Enzonic 面板登录密码（或使用 `SFTP_PRIVATE_KEY`） |
| `PANEL_URL` | Enzonic 控制面板地址（例如 `https://panel.enzonic.com` 或您的面板网址，不含末尾 `/`） |
| `PANEL_API_KEY` | 在面板右上角 **Account → API Credentials** 创建的 Client API Key |
| `PANEL_SERVER_ID` | 服务器短 ID（面板网址 `/server/xxxxxxxx` 中的 8 位 ID） |

可选 Secrets：
- `DEPLOY_REMOTE_DIR`：默认 `.`（Pterodactyl SFTP 根目录即容器 `/home/container`）。
- `DEPLOY_HEALTHCHECK_URL`：默认 `https://www.xn--dqry4os3s3gb.com`。
- `SYNC_NODE_MODULES`：默认 `true`（仅在 `package.json` 变动时增量上传，平时自动跳过以秒级完成部署）。

---

### 模式 B：独立 VPS（若服务器支持 SSH 登录）

| Secret 名称 | 填写说明 |
| --- | --- |
| `DEPLOY_MODE` | 填写 `ssh` |
| `SSH_HOST` | 服务器 IP 或域名 |
| `SSH_PORT` | SSH 端口（默认 `22`） |
| `SSH_USERNAME` | 登录用户名 |
| `SSH_PRIVATE_KEY` | SSH 私钥内容（推荐，或填写 `SSH_PASSWORD`） |
| `DEPLOY_REMOTE_DIR` | 服务器上 EARTH ONE 所在绝对路径（例如 `/var/www/earthone`） |
| `DEPLOY_RESTART_CMD` | 可选；自定义重启命令（如 `pm2 restart earthone`），留空会自动识别 `pm2` / `systemd` / 端口 `26027` 进程 |

---

## 二、Enzonic 启动环境变量核对

请确保 Enzonic **Startup** 页面已配置：
- 启动命令：`npx tsx server.ts`（或 `npm start`）
- `NODE_ENV=production`
- `EARTH_ONE_SERVE_DIST=true`
- `TRUST_PROXY=1`
- `PORT=26027`
- `APP_URL=https://www.xn--dqry4os3s3gb.com`

---

## 三、数据安全保护清单（自动部署严格禁止覆盖或删除）

无论采用 SFTP 还是 SSH 模式，工作流都会强制排除且绝不删除服务器上的：
- `.env`、`.env.local`、`.env.production`、`.env.development`
- `server_data/` 目录及内部书籍、音频、字体、SQLite 数据库文件
- `server_data.json` 及临时文件
- `uploads/` 用户上传目录
- `var_data/`、所有 `*.db` / `*.db-wal` / `*.db-shm` / `*.sqlite` 及 `*.one_ai_master_key*`

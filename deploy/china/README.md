# EARTH ONE 中国大陆直连部署指南

本指南用于将 **EARTH ONE** 部署为**中国大陆用户无需翻墙即可直接高速访问**的正式网站。

---

## 为什么当前的预览链接在中国大陆打不开？

1. `*.run.app`（AI Studio 预览地址）属于 Google Cloud Run 域名，在中国大陆无法直连。
2. `*.onrender.com` 或套了 Cloudflare 免费小黄云代理的海外节点，在国内三网经常超时或被阻断。
3. **前端资源说明**：本项目已将核心 3D 贴图、图标、封面本地化，并通过服务端 `/api/fonts/reader.css` 代理字体（优先国内镜像 `fonts.loli.net` 且不阻塞首屏），不会因为 Google Fonts 白屏。

---

## 两种最佳部署方案对比

| 方案 | 推荐服务器 | 是否需要 ICP 备案 | 国内直连速度 | 适用场景 |
| --- | --- | --- | --- | --- |
| **方案 A（最快当天上线）** | 阿里云香港 / 腾讯云香港 轻量应用服务器（2核4G） | **免备案** | 40–70ms，三网直连 | 想今天立刻让国内用户直接打开，同时兼容 Gemini 与 DeepSeek |
| **方案 B（国内极致稳定）** | 阿里云 / 腾讯云 / 华为云 国内机房（上海/广州/北京 2核4G） | **需要 ICP 备案**（个人可备，约 7–15 天） | 10–30ms，国内最高稳定度 | 长期正式面向中国大陆用户运营 |

> **关键提醒**：购买独立域名后，在域名 DNS 解析里直接添加一条 **`A` 记录指向服务器公网 IP**（**不要开启 Cloudflare 代理小黄云**），由本仓库内置的 Caddy 自动签发免费 HTTPS 证书。

---

## 一键部署步骤（阿里云 / 腾讯云 Ubuntu 22.04+ 通用）

### 1. 服务器放行端口
在云厂商控制台安全组 / 防火墙中放行：
- `TCP 80`（HTTPS 证书自动签发与跳转）
- `TCP 443`（HTTPS 网站与 WebSocket）

### 2. 安装 Docker 并拉取仓库
```bash
curl -fsSL https://get.docker.com | sh
git clone https://github.com/jsbs25/DI-.git earthone
cd earthone
cp .env.example .env
```

### 3. 编辑 `.env` 核心配置
```dotenv
# 你的正式域名（不带 https://，例如 earthone.yourdomain.com）
SITE_DOMAIN="earthone.yourdomain.com"
APP_URL="https://earthone.yourdomain.com"

# AI 模型（国内机房推荐使用 DeepSeek / 智谱 / 通义千问；香港机房可同时配 GEMINI_API_KEY）
DEEPSEEK_API_KEY="你的_DeepSeek_Key"
GEMINI_API_KEY=""

# 邮箱验证码（国内最稳：QQ 邮箱 16 位 POP3/SMTP 授权码，不是 QQ 密码）
SMTP_USER="你的QQ号@qq.com"
SMTP_PASS="你的16位QQ邮箱授权码"
```

### 4. 启动服务（自动签发 HTTPS 证书）
- **中国大陆机房**（使用国内 npm 镜像加速构建）：
```bash
NPM_REGISTRY=https://registry.npmmirror.com docker compose -f docker-compose.china.yml up -d --build
```
- **香港 / 新加坡机房**：
```bash
docker compose -f docker-compose.china.yml up -d --build
```

启动后等待约 30 秒，直接访问 `https://你的域名` 即可（所有账号、聊天、上传的 EPUB/PDF 均持久化在 `./var_data/` 目录中）。

---

## 日常更新代码
```bash
cd earthone
git pull origin main
docker compose -f docker-compose.china.yml up -d --build
```

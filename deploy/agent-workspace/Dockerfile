# One Workspace · 容器隔离工作空间镜像
# 完整容器隔离（Boss 2026-11-28 22:27 授权）：Linux 工作环境 + 真浏览器运行时。
# 构建：docker build -t one-agent-workspace:latest deploy/agent-workspace
# 运行时由 server/agentWorkspace/containerRunner.ts 以加固参数 `docker run` 拉起，
# 或由 docker-compose.agent.yml 常驻（浏览器服务）。镜像本身不含任何密钥。

FROM node:22-bookworm

# 系统工具：Python / Git / 构建工具链 / Chromium 运行依赖（Playwright 自带浏览器）
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-venv \
      git ca-certificates curl \
      build-essential \
      fonts-noto-cjk fonts-liberation \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 \
      libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
      libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 \
      libatspi2.0-0 libx11-6 libxcb1 libxext6 \
    && rm -rf /var/lib/apt/lists/*

# Playwright + Chromium（免费开源；浏览器二进制装进镜像，运行时不联网下载）
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm install -g playwright@1.49.1 \
    && npx playwright install chromium \
    && chmod -R a+rX /ms-playwright

# 非 root 运行用户（uid/gid 固定 10001，与 containerRunner 的 --user 对齐）
RUN groupadd -g 10001 oneagent \
    && useradd -m -u 10001 -g 10001 -s /bin/bash oneagent \
    && mkdir -p /workspace /home/oneagent \
    && chown -R oneagent:oneagent /workspace /home/oneagent

USER oneagent
WORKDIR /workspace
ENV HOME=/workspace
ENV LANG=C.UTF-8
ENV NODE_ENV=production

# 默认命令：保持容器存活（compose 常驻模式用）；一次性 exec 模式由 docker run 覆盖 CMD
CMD ["sleep", "infinity"]

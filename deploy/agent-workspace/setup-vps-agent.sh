#!/usr/bin/env bash
# ONE VPS Agent 对接服务一键安装（幂等，可重复运行）
# 等价于 boss-steps.md 第 2 步：装 Node、生成密钥、写 systemd 单元、启动服务。
# 密钥文件已存在时保留旧密钥，不覆盖，避免与网站后台已填的密钥不一致。
set -e

# vps-agent.mjs now imports this policy module; fail safely before touching the service if checkout is incomplete.
if [ ! -f /root/DI-/deploy/agent-workspace/ssrf-guard.mjs ]; then
  echo "缺少 ssrf-guard.mjs。请先将修复分支完整更新到 /root/DI-，未重启现有服务。" >&2
  exit 1
fi

apt-get update && apt-get install -y nodejs

if [ -f /root/one-vps-agent.env ]; then
  echo "密钥文件已存在，保留旧密钥不覆盖。"
else
  SECRET=$(openssl rand -hex 32)
  printf 'ONE_VPS_AGENT_SECRET=%s\nONE_VPS_AGENT_PORT=8791\nONE_VPS_AGENT_REPO=/root/DI-\n' "$SECRET" > /root/one-vps-agent.env
  echo "密钥已生成并写入 /root/one-vps-agent.env（数值不显示）。"
fi
chmod 600 /root/one-vps-agent.env

cat > /etc/systemd/system/one-vps-agent.service <<'EOF'
[Unit]
Description=ONE VPS Agent
After=docker.service network.target
[Service]
EnvironmentFile=/root/one-vps-agent.env
ExecStart=/usr/bin/node /root/DI-/deploy/agent-workspace/vps-agent.mjs
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now one-vps-agent
systemctl restart one-vps-agent

echo "服务状态：$(systemctl is-active one-vps-agent || true)"
echo "安装完成。下一步跑验证：bash deploy/agent-workspace/verify-vps-agent.sh"

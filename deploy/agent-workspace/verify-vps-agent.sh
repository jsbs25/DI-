#!/usr/bin/env bash
# ONE VPS Agent 验证（等价于 boss-steps.md 第 3 步）
# 预期：第一行 ONE VPS Agent 运行中；第二行 JSON 含 "ok":true、"docker":true、"image":true；
# 最后列出 one-ws-exec-00001 与 one-ws-browser-00001 两个容器，状态 Up。
curl -s http://127.0.0.1:8791/; echo
SECRET=$(grep ONE_VPS_AGENT_SECRET /root/one-vps-agent.env | cut -d= -f2)
TS=$(date +%s)
SIG=$(printf '%s.' "$TS" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/.*= //')
curl -s -H "X-One-Timestamp: $TS" -H "X-One-Signature: $SIG" http://127.0.0.1:8791/health; echo
docker ps --format '{{.Names}} {{.Status}}'

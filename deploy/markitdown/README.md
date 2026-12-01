# deploy/markitdown — VPS markitdown 转换小服务

2026-12-01 Boss 批准接入。微软 markitdown（MIT）把原生解析器覆盖不了的格式
（xlsx/xls/pptx/csv/json/xml）转成 Markdown，网站侧客户端在
`server/libraryIntel/markitdownClient.ts`，接入点为书库导入
（`server/libraryIntel/ingest.ts` 的 parseByFormat 兜底）与 AI 中心
`read_workspace_document` 工具（`server/ai/toolExecutor.ts`）。
开关 `ONE_AI_MARKITDOWN` 默认开，env=0 回滚。

## VPS 部署（/root/one-markitdown，端口 8793）

- `md_service.py`：极简 HTTP 服务（HMAC-SHA256 鉴权，与 VPS agent 同口径；
  POST /convert 收原始文件字节 + X-One-Filename 头，返回 JSON markdown；
  MemAvailable < 150MB 回 503；并发 1；单文件上限 64MB）
- `md_convert.py`：单文件转换子进程（转完即退出，内存不常驻，保护真浏览器暖机槽）
- `one-markitdown.service`：systemd 单元（MemoryMax=600M、Nice=10、
  EnvironmentFile=/root/one-vps-agent.env 复用 ONE_VPS_AGENT_SECRET）
- venv：`python3 -m venv /root/one-markitdown/venv && venv/bin/pip install 'markitdown[xlsx,pptx]'`
  （实际安装含 pandas/openpyxl/python-pptx/magika；pdf/docx 由站内原生解析器覆盖，不在此装）

安装：把本目录三个文件拷到 VPS 对应位置，`systemctl daemon-reload && systemctl enable --now one-markitdown`。
健康检查：`curl http://127.0.0.1:8793/health`。

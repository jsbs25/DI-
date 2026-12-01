# deploy/mem0 — VPS mem0 真向量语义记忆小服务

2026-12-01 Boss 批准接入。mem0ai/oss（Apache-2.0）+ 本地 fastembed 嵌入
（fast-bge-small-zh-v1.5，512 维；mem0ai 3.3.1 的 huggingface embedder 是
远程 TEI 端点非本地嵌入，沙箱实测通过的是 fastembed 路线）+ memory 向量库落 VPS 磁盘持久化，
infer:false（不调 LLM）。网站侧客户端在 `server/ai/mem0Client.ts`，接入点为
`server/ai/memoryStore.ts`（upsert 后异步同步、异步召回合并语义命中）与
`server/ai/semanticMemory.ts` 的 EmbeddingProvider。开关 `ONE_AI_MEM0`
默认开，env=0 回落纯词面。

## VPS 部署（/root/one-mem0，端口 8794）

- `mem0_service.mjs`：Node HTTP 服务（HMAC-SHA256 鉴权，与 VPS agent 同口径；
  /add /search /delete /embed；模型懒加载 + MemAvailable < 250MB 回 503 +
  串行队列 + 空闲 300 秒退出还内存；按 userId 隔离）
- `package.json`：仅依赖 mem0ai
- `one-mem0.service`：systemd 单元（MemoryMax=600M、Nice=10、
  OOMScoreAdjust=500、MEM0_TELEMETRY=false、WorkingDirectory=/root/one-mem0，
  模型缓存与向量库都落此目录持久化）
- 数据：`/root/one-mem0/data/mem0.db`（向量库）；模型缓存约 90MB（首次请求下载）

安装：把本目录文件拷到 VPS `/root/one-mem0/`，`cd /root/one-mem0 && mkdir -p data && npm install --omit=dev`，
单元文件放 `/etc/systemd/system/`，`systemctl daemon-reload && systemctl enable --now one-mem0`。
健康检查：`curl http://127.0.0.1:8794/health`（ready=false 表示模型尚未懒加载，正常）。

# 部署说明（2026-12-02）

## 双工作流竞态（待修复）

仓库里有两条部署工作流同时在 push main 时触发、部署到同一台 Enzonic 服务器：

- `.github/workflows/deploy-production.yml`（并发组 `deploy-earth-one-production`，带面板重启 + 健康检查）
- `.github/workflows/deploy-fr-one.yml`（并发组 `fr-one-deploy`，不重启服务器）

两条流水线并发组不同、互不排队，会互相覆盖 `dist/` 与 `server/`。
2026-12-01 晚实证：服务端已是最新代码（#361），前端 dist 却被旧提交的
fr-one 运行覆盖回 19:31 UTC 的旧构建，用户手机上看不到 #345/#351 等新界面。

## 永久修复（需仓库所有者操作）

连接器 GitHub App 无 `workflows` 权限，无法通过 API 修改工作流文件。
请仓库所有者在 GitHub 网页端把 `deploy-fr-one.yml` 改为仅手动触发，
并把并发组改为与主工作流一致：

```yaml
on:
  workflow_dispatch:

concurrency:
  group: deploy-earth-one-production
  cancel-in-progress: false
```

改完后自动部署只走 deploy-production.yml 一条链。

## 本次提交目的

触发两条流水线对当前 main 重新部署一次，使生产前端与服务端收敛到同一提交。

## 重新上线记录（2026-12-02）

用户 2026-12-02 17:28（Asia/Amman）下令「那就重新上线」。
本次提交仅更新本说明文件一行记录，目的是触发 deploy-production.yml
对当前 main 重新部署，使生产前端收敛到最新构建（#345–#363 及后续修复）。

## 第二次重新上线触发（2026-12-02 17:57 Asia/Amman）

第一次触发后轮询约 27 分钟生产哈希未变；用户催「同步到网站，快点」。
本次再次仅更新本说明，触发对最新 main（含 #365 音乐下线）重新部署。
- 2026-12-02 20:57 Boss 下令部署 AI 中心 2.0（fab6d43），触发重新部署收敛生产。

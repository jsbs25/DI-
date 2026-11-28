# 语义记忆开关打开记录（2026-11-28）

- **开关状态**：`ONE_AI_SEMANTIC_MEMORY` 默认开（`server/ai/oneAiSwitches.ts`），
  Boss 于 2026-11-28 23:34 下令「都开了，你现在都开」，23:46 再次下令
  「你把后台没有开的开关全部开了」后应用。
- **匿名旧记忆迁移**：签发时认领旧编号。前端领取令牌时带上旧 `profileKey`，
  服务端按旧口径规范化成 `anon_<key>` 作令牌 uid（`server.ts`
  `/api/ai/memory-identity`），旧记忆原地续用、无需搬数据。前端已缓存的
  随机 uid 令牌（开关关时领取）会在下次领取时自动丢弃并换发认领旧编号的
  令牌（`src/utils/aiProfile.ts`）。登录用户不受影响（会话 userId 优先）。
- **认领信任级别**：与旧自报 profileKey 相同（key 为随机字符串）；认领后
  身份由服务端签名令牌锁定。
- **找不回的情况**：无 profileKey 的匿名用户（清过缓存/换设备）拿新随机
  身份，旧记忆找不回——与旧系统同。
- **真向量**：仍未接（无免费 embedding 端点；现为本地混合召回，接口预留）。
- **回滚**：env `ONE_AI_SEMANTIC_MEMORY=0` 即关（代码默认值仍可被环境变量
  双向覆盖）。费用防线 `ONE_AI_ALLOW_PAID` 保持关，付费调用必须为 0。

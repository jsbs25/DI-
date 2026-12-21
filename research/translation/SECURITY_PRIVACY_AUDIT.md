# ONE-ULI 安全、隐私与数据治理审计报告 (`SECURITY_PRIVACY_AUDIT.md`)

> 对应执行总纲第 1 章（18 条铁律）与第 10 章（Translation Security Boundary）。

---

## 1. 铁律核验清单（全部已通过代码审查与自动化测试）

| 审计项 | 实现位置与机制 | 自动化验证状态 |
| :--- | :--- | :---: |
| **夫妻 001/002 隐私隔离与独立书架零改动** | `git diff` 确认未修改 `server.ts` 中任何 00001/00002 鉴权/隐身/书架/传话代码；`TranslationSecurityBoundary.assertResourceAccess()` 显式锁定 `memberNumber === '00001' \|\| '00002'` 为严格本人专属，连其他管理员也无法跨界读取 | ✅ 单测通过 |
| **所有私人对话默认私有** | `CrossLingualSemanticMemory` 与 `MultimodalContextEngine` 严格按 `(ownerUserId, sessionId)` 索引并执行所有权校验；`/api/uli/status` 仅返回聚合遥测与脱敏元数据，不返回任何用户文本 | ✅ 单测通过 |
| **禁止未经授权将私人音频/对话/书籍用于训练** | `TranslationSecurityBoundary.canUseForTraining()` 默认严格返回 `false`；游客账号恒返回 `false`；`ContinuousLanguageImprovementPipeline.collectAuthorizedCorrection()` 强制调用 `assertTrainingAuthorized()`，无授权抛 `CONSENT_REQUIRED` | ✅ 单测通过 |
| **密钥、服务器配置与内部提示词零泄漏到客户端** | `redactSensitiveText()` 过滤 API Key（`AIza*`、`sk-*`、`Bearer *`、环境变量密钥）、邮箱与手机号；`/api/uli/*` 不输出环境变量或系统提示词 | ✅ 单测通过 |
| **音频保留与删除策略** | `defaultPolicy.rawAudioMaxRetentionHours = 0`（默认内存即用即清），`recordAudioDeletion()` 审计落账；游客坚持不落盘 | ✅ 代码与单测 verified |
| **商用开源许可证硬门禁** | `AdaptiveModelRouter` 强制校验 `descriptor.license.commercialAllowed`；生产路由自动硬屏蔽 `CC-BY-NC-4.0`（如 Meta NLLB-200 / SeamlessM4T） | ✅ 单测通过 |
| **禁止 AI 自动修改生产模型** | `LanguageKnowledgeStore.propose()` 恒以 `approved: false` 进入人工审核区；`ContinuousLanguageImprovementPipeline` 强制经历 `offline_eval -> human_approval -> canary >= 0.95 -> release`，并支持一键 `rollbackCandidate()` | ✅ 单测通过 |
| **零破坏性 Git / 零擅自上线或合并 main** | 全部工作在独立 worktree `/Users/mafucheng/.gemini/antigravity/scratch/DI-one-uli` 的新分支 `feat/one-uli` 完成，未动 `main`，未动 `feat/ai-center-frontier-engine`，未重启任何生产服务 | ✅ `git status` 已核验 |

/**
 * One Sentinel 安全管理 · 统一出口（供协调人接线）。
 *
 * 接线要点：
 * - 开关 ONE_AGENT_SENTINEL==='1' 时，在 server.ts 里调用
 *   registerAgentSecurityRoutes(app, { getSessionUser }) 注册接口；
 * - 在 toolExecutor 执行前调用 guardToolExecution(toolDef, ctx)，
 *   allowed=false 即拦截（code 区分 disabled/emergency_stop/permission/needs_confirm）；
 * - 工具/网页结果回给模型前过 sanitizeToolResultForModel(text)。
 */
export {
  PERMISSION_MATRIX,
  PERMISSION_TIERS,
  TIER_ORDER,
  BOSS_ONLY_TIERS,
  ALWAYS_CONFIRM_TIERS,
  checkPermission,
  type PermissionAction,
  type PermissionContext,
  type PermissionResult,
  type PermissionTier,
} from './permissions.ts';
export {
  EMERGENCY_STOP_FLAG_KEY,
  FILTERED_MARK,
  UNTRUSTED_BEGIN,
  UNTRUSTED_END,
  guardToolExecution,
  isEmergencyStopped,
  isSentinelEnabled,
  sanitizeToolResultForModel,
  setEmergencyStop,
  type GuardContext,
  type GuardResult,
  type SanitizeResult,
} from './sentinel.ts';
export {
  queryAudit,
  recordAudit,
  sanitizeAuditDetail,
  type AuditEntryInput,
  type AuditFilters,
  type AuditPage,
  type AuditRow,
} from './audit.ts';
export { registerAgentSecurityRoutes, type AgentSecurityDeps } from './routes.ts';

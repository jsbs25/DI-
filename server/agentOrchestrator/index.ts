/**
 * ONE AUTONOMOUS INTELLIGENCE · One Orchestrator 多智能体协作 — 汇总导出
 *
 * 接线（协调人统一处理，本期未改 server.ts）：
 *   import { registerAgentOrchestratorRoutes } from './server/agentOrchestrator/index.ts';
 *   registerAgentOrchestratorRoutes(app, { getSessionUser });
 * 开关：环境变量 ONE_AGENT_ORCHESTRATOR==='1' 才启用（默认关）。
 * Runtime worker 可用 createOrchestratedExecutor() 作为 executor。
 */
export {
  ORCH_ROLES,
  buildRoleSystemPrompt,
  getOrchRole,
  isOrchRoleId,
  listOrchRoles,
  validateRoleToolAllowlists,
  type OrchRole,
  type OrchRoleId,
} from './roles.ts';

export {
  OrchDb,
  getOrchDb,
  resolveOrchDbPath,
  type OrchRunRecord,
  type OrchRunStatus,
  type OrchSubtaskRecord,
  type OrchSubtaskStatus,
} from './db.ts';

export {
  ORCH_CONCURRENCY_LIMIT,
  ORCH_DEFAULT_DEADLINE_MS,
  ORCH_DEFAULT_MAX_SUBTASKS,
  ORCH_HARD_MAX_SUBTASKS,
  buildDeterministicReport,
  createDefaultPlanner,
  createOrchestratedExecutor,
  isAgentOrchestratorEnabled,
  layerSubtasks,
  pickFallbackRole,
  runOrchestratedTask,
  sanitizePlannedSubtasks,
  type OrchEvent,
  type OrchPlannerFn,
  type OrchPlannerInput,
  type OrchRunTaskFn,
  type OrchSubtaskOutcome,
  type OrchestratedDeps,
  type OrchestratedInput,
  type OrchestratedResult,
  type PlannedSubtask,
} from './orchestrator.ts';

export {
  registerAgentOrchestratorRoutes,
  type AgentOrchestratorRouteDeps,
} from './routes.ts';

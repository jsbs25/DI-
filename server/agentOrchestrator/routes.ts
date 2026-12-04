/**
 * ONE AUTONOMOUS INTELLIGENCE · One Orchestrator — HTTP 路由
 *
 * POST /api/agent-orchestrator/run   同步跑一次编排并返回结果（本期同步+超时上限；
 *                                     更长的任务提示走 Runtime 异步通道）
 * GET  /api/agent-orchestrator/runs  本人的编排记录列表（按用户隔离）
 * GET  /api/agent-orchestrator/runs/:id  本人单条记录+子任务（别人的返回 404）
 * GET  /api/agent-orchestrator/roles 七个角色清单（前端展示用）
 *
 * 未登录一律 401；开关 ONE_AGENT_ORCHESTRATOR 未开时 run 返回 503。
 * 本文件只导出注册函数，不直接改 server.ts（由协调人统一接线）。
 */
import type { Express, Request } from 'express';
import type { UserTier } from '../oneAi/types.ts';
import { getOrchDb, type OrchDb } from './db.ts';
import {
  isAgentOrchestratorEnabled,
  runOrchestratedTask,
  type OrchPlannerFn,
  type OrchRunTaskFn,
} from './orchestrator.ts';
import { listOrchRoles } from './roles.ts';

export interface AgentOrchestratorRouteDeps {
  getSessionUser: (req: Request) => { id: string; tier?: string } | null | undefined;
  isBoss?: (user: { id: string }) => boolean;
  /** 测试注入：stub 执行函数（绝不真调模型） */
  runTask?: OrchRunTaskFn;
  /** 测试注入：stub 拆解函数 */
  planner?: OrchPlannerFn;
  /** 测试注入：临时 DB */
  db?: OrchDb;
  /** 显式覆盖开关（测试用）；不传则读环境变量 */
  enabled?: boolean;
  /** 是否用模型合并（默认 true） */
  mergeWithModel?: boolean;
}

const VALID_TIERS: UserTier[] = ['guest', 'free', 'pro', 'admin'];
const SYNC_DEADLINE_CAP_MS = 300_000;

function resolveTier(user: { tier?: string }): UserTier {
  return VALID_TIERS.includes(user.tier as UserTier) ? (user.tier as UserTier) : 'free';
}

export function registerAgentOrchestratorRoutes(app: Express, deps: AgentOrchestratorRouteDeps): void {
  const enabled = () => deps.enabled ?? isAgentOrchestratorEnabled();
  const db = () => deps.db || getOrchDb();

  app.post('/api/agent-orchestrator/run', async (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录再使用多智能体编排。' });
    if (!enabled()) {
      return res.status(503).json({ success: false, error: '多智能体编排功能还没启用。' });
    }
    const goal = String(req.body?.goal || '').trim();
    if (!goal) return res.status(400).json({ success: false, error: '缺少目标（goal）。' });
    if (goal.length > 4000) return res.status(400).json({ success: false, error: '目标太长了，请控制在 4000 字内。' });

    const sessionId = String(req.body?.sessionId || '').trim().slice(0, 128) || `orch_${user.id}`;
    const deadlineRaw = Number(req.body?.deadlineMs);
    const deadlineMs = Number.isFinite(deadlineRaw)
      ? Math.max(10_000, Math.min(SYNC_DEADLINE_CAP_MS, Math.floor(deadlineRaw)))
      : 240_000;
    const maxSubtasksRaw = Number(req.body?.maxSubtasks);
    const maxSubtasks = Number.isFinite(maxSubtasksRaw)
      ? Math.max(1, Math.min(6, Math.floor(maxSubtasksRaw)))
      : undefined;
    const lang = String(req.body?.lang || 'zh').slice(0, 16);
    // 前端可预生成 runId 以便并行轮询 GET /runs/:id 看子任务进度（格式校验在编排层）
    const clientRunId = String(req.body?.runId || '').trim().slice(0, 64) || undefined;

    try {
      const result = await runOrchestratedTask(
        {
          userId: user.id,
          sessionId,
          goal,
          runId: clientRunId,
          lang,
          userTier: resolveTier(user),
          deadlineMs,
          maxSubtasks,
        },
        {
          runTask: deps.runTask,
          planner: deps.planner,
          db: db(),
          enabled: true,
          mergeWithModel: deps.mergeWithModel,
        }
      );
      return res.json({
        success: true,
        runId: result.runId,
        status: result.status,
        report: result.report,
        subtasks: result.subtasks,
        verified: result.verification ? result.verification.verified : undefined,
        note: '本期为同步执行（最长 300 秒）；更长的任务请走 Runtime 异步通道。',
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: `编排执行出错：${String(err?.message || err).slice(0, 200)}`,
      });
    }
  });

  app.get('/api/agent-orchestrator/runs', (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
    const limitRaw = Number(req.query?.limit);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 20;
    try {
      const runs = db().listRuns(user.id, limit).map((r) => ({
        id: r.id,
        goal: r.goal,
        status: r.status,
        subtaskCount: r.subtaskCount,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
      }));
      return res.json({ success: true, runs });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: `读取记录出错：${String(err?.message || err).slice(0, 200)}` });
    }
  });

  app.get('/api/agent-orchestrator/runs/:id', (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
    try {
      const found = db().getRun(user.id, String(req.params.id || ''));
      if (!found) return res.status(404).json({ success: false, error: '记录不存在。' });
      return res.json({
        success: true,
        run: {
          id: found.run.id,
          goal: found.run.goal,
          status: found.run.status,
          report: found.run.report,
          subtaskCount: found.run.subtaskCount,
          createdAt: found.run.createdAt,
          finishedAt: found.run.finishedAt,
        },
        subtasks: found.subtasks.map((s) => ({
          id: s.id,
          role: s.role,
          title: s.title,
          dependsOn: s.dependsOn,
          status: s.status,
          summary: s.summary,
          error: s.error,
        })),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: `读取记录出错：${String(err?.message || err).slice(0, 200)}` });
    }
  });

  app.get('/api/agent-orchestrator/roles', (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
    return res.json({
      success: true,
      roles: listOrchRoles().map((r) => ({
        id: r.id,
        nameZh: r.nameZh,
        dutyZh: r.dutyZh,
        toolAllowlist: r.toolAllowlist,
        maxSteps: r.maxSteps,
      })),
    });
  });
}

/**
 * ONE AI · Unified Master Control Plane HTTP + SSE Routes (`/api/control-plane/*`)
 *
 * Security Invariants:
 *  - Every route enforces authenticated session user (`getSessionUser`) — never trusts body userId.
 *  - Every state-mutating route enforces `verifyMutationOrigin`.
 *  - All reads, writes, SSE streams, tasks, memories, agents, teams, and KG data are strictly owner-isolated.
 */
import type { Express, Request, Response } from 'express';
import { buildPrincipal } from '../sovereignCore/securityGovernance.ts';
import {
  ALL_MEMORY_PLANES,
  type CognitiveMemoryPlane,
  type EpistemicKind,
  type HighRiskActionCategory,
  type SovereignPrincipal,
} from '../sovereignCore/types.ts';
import type { WorldActionType } from '../sovereignCore/worldModel.ts';
import type { SkillStatus } from '../sovereignCore/skillIntelligence.ts';
import type { ComputerActionRequest } from '../sovereignCore/computerIntelligence.ts';
import type { PermissionTier } from '../agentSecurity/permissions.ts';
import type { ToolSideEffect } from '../ai/toolRegistry.ts';
import { listSchedules } from '../agentRuntime/index.ts';
import { getMasterControlPlane } from './masterControlPlane.ts';

export interface ControlPlaneRouteDeps {
  getSessionUser: (req: Request) => { id: string; memberNumber?: string | null; role?: string | null } | null | undefined;
  isBoss: (user: { id: string; memberNumber?: string | null; role?: string | null } | null | undefined) => boolean;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

const VALID_WORLD_ACTIONS = new Set<WorldActionType>([
  'code_modify',
  'file_write',
  'file_delete',
  'prod_deploy',
  'workflow_run',
  'browser_submit',
  'read_only',
]);

const VALID_MEMORY_PLANES = new Set<string>(ALL_MEMORY_PLANES);

export function registerControlPlaneRoutes(app: Express, deps: ControlPlaneRouteDeps): void {
  const cp = getMasterControlPlane();

  const requirePrincipal = (req: Request, res: Response): SovereignPrincipal | null => {
    const user = deps.getSessionUser(req);
    if (!user?.id) {
      res.status(401).json({ ok: false, error: '请先登录后再访问 ONE AI 总控中心。' });
      return null;
    }
    return buildPrincipal({
      userId: user.id,
      memberNumber: user.memberNumber || undefined,
      isBoss: deps.isBoss(user),
    });
  };

  // 1. Live Digital Twin & Control Plane Overview
  app.get('/api/control-plane/overview', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      res.json({ ok: true, overview: cp.getDigitalTwinOverview(principal) });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || '获取总控概览失败' });
    }
  });

  // 2. Unified Communication Bus (History + Real-Time SSE Stream)
  app.get('/api/control-plane/events', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 40));
    res.json({ ok: true, events: cp.commBus.listEvents(principal.userId, limit) });
  });

  app.get('/api/control-plane/events/stream', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const initial = cp.commBus.listEvents(principal.userId, 16);
    res.write(`event: snapshot\ndata: ${JSON.stringify(initial)}\n\n`);

    const unsub = cp.commBus.subscribe(principal.userId, (ev) => {
      try {
        res.write(`event: comm\ndata: ${JSON.stringify(ev)}\n\n`);
      } catch {}
    });

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {}
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsub();
    });
  });

  // 3. Global Emergency Stop / Resume
  app.post('/api/control-plane/emergency-stop', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : '总控中心手动触发全局急停';
      const result = cp.triggerGlobalEmergencyStop(principal, reason);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '触发急停失败' });
    }
  });

  app.post('/api/control-plane/emergency-resume', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const result = cp.resumeFromEmergencyStop(principal);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '恢复系统失败' });
    }
  });

  // 4. Agent Factory & Swarm Registry
  app.get('/api/control-plane/agents', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({
      ok: true,
      builtinArchetypes: cp.kernel.agentSociety.getRegistrySnapshot().dynamicArchetypes,
      agents: cp.agentFactory.listAgents(principal.userId),
      teams: cp.agentFactory.listTeams(principal.userId),
    });
  });

  app.post('/api/control-plane/agents', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const name = String(req.body?.name || '').trim();
      const role = String(req.body?.role || '').trim();
      if (!name || !role) {
        res.status(400).json({ ok: false, error: '请填写智能体名称与角色职责。' });
        return;
      }
      const capabilities = Array.isArray(req.body?.capabilities)
        ? req.body.capabilities.map(String)
        : String(req.body?.capabilities || '')
            .split(/[,，、\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
      const allowedTools = Array.isArray(req.body?.allowedTools)
        ? req.body.allowedTools.map(String)
        : ['research_cycle', 'memory_read', 'knowledge_graph_read'];
      const tierRaw = String(req.body?.permissionTier || 'read');
      const permissionTier = (['read', 'write', 'execute'].includes(tierRaw) ? tierRaw : 'read') as
        | 'read'
        | 'write'
        | 'execute';

      const agent = cp.createAgentAndNotify(principal, {
        name,
        role,
        archetype: String(req.body?.archetype || 'ResearchAgent'),
        description: String(req.body?.description || ''),
        capabilities,
        allowedTools,
        permissionTier,
        teamId: typeof req.body?.teamId === 'string' ? req.body.teamId : null,
      });
      res.json({ ok: true, agent });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '创建智能体失败' });
    }
  });

  app.post('/api/control-plane/agents/:agentId/status', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const status = req.body?.status === 'quarantined' ? 'quarantined' : 'active';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : undefined;
      const agent = cp.agentFactory.setAgentStatus(principal, req.params.agentId, status, reason, (ev) =>
        cp.commBus.emit(principal.userId, ev),
      );
      res.json({ ok: true, agent });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '更新智能体状态失败' });
    }
  });

  app.get('/api/control-plane/teams', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, teams: cp.agentFactory.listTeams(principal.userId) });
  });

  app.post('/api/control-plane/teams/create-from-goal', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const goal = String(req.body?.goal || '').trim();
      if (goal.length < 4) {
        res.status(400).json({ ok: false, error: '请描述希望团队承担的长期目标。' });
        return;
      }
      const team = await cp.createTeamAndNotify(principal, goal);
      res.json({ ok: true, team });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '自动建队失败' });
    }
  });

  app.post('/api/control-plane/teams/:teamId/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const goal = String(req.body?.goal || '').trim();
      const team = cp.agentFactory.getTeamById(principal.userId, req.params.teamId);
      if (!team) {
        res.status(404).json({ ok: false, error: '未找到对应团队。' });
        return;
      }
      const result = await cp.runUnifiedMission(principal, {
        goal: goal || team.mission,
        mode: 'team',
        teamId: team.teamId,
      });
      res.json({ ok: true, result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '运行团队任务失败' });
    }
  });

  // 5. Unified Task Runtime & Autonomous Scheduler
  app.get('/api/control-plane/tasks', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    const limit = Math.max(1, Math.min(80, Number(req.query.limit) || 40));
    res.json({ ok: true, tasks: cp.listUnifiedTasks(principal, limit) });
  });

  app.post('/api/control-plane/tasks/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const goal = String(req.body?.goal || '').trim();
      const modeRaw = String(req.body?.mode || 'sovereign_dag');
      const mode = (['sovereign_dag', 'team', 'background'].includes(modeRaw) ? modeRaw : 'sovereign_dag') as
        | 'sovereign_dag'
        | 'team'
        | 'background';
      const teamId = typeof req.body?.teamId === 'string' && req.body.teamId ? req.body.teamId : undefined;
      const result = await cp.runUnifiedMission(principal, { goal, mode, teamId });
      res.json({ ok: true, result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '任务执行失败' });
    }
  });

  app.post('/api/control-plane/tasks/:taskId/resume', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const source = String(req.body?.source || 'sovereign_dag') as 'sovereign_dag' | 'background_runtime' | 'desktop_control';
      const result = await cp.resumeUnifiedTask(principal, req.params.taskId, source);
      res.json({ ok: true, result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '恢复任务失败' });
    }
  });

  app.post('/api/control-plane/tasks/:taskId/cancel', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const source = String(req.body?.source || 'sovereign_dag') as 'sovereign_dag' | 'background_runtime' | 'desktop_control';
      const result = cp.cancelUnifiedTask(principal, req.params.taskId, source);
      res.json({ ok: true, result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '取消任务失败' });
    }
  });

  app.get('/api/control-plane/schedules', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, schedules: listSchedules(principal.userId) });
  });

  app.post('/api/control-plane/schedules', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const name = String(req.body?.name || '').trim();
      const goal = String(req.body?.goal || '').trim();
      if (!goal) {
        res.status(400).json({ ok: false, error: '请填写持续计划要执行的任务内容。' });
        return;
      }
      const kind = req.body?.kind === 'cron' ? 'cron' : 'interval';
      const schedule = cp.createRecurringMissionSchedule(principal, {
        name: name || goal.slice(0, 48),
        goal,
        kind,
        everyMinutes: Number(req.body?.everyMinutes || 60),
        cronExpr: typeof req.body?.cronExpr === 'string' ? req.body.cronExpr : '@daily',
        teamId: typeof req.body?.teamId === 'string' && req.body.teamId ? req.body.teamId : undefined,
      });
      res.json({ ok: true, schedule });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '创建定时计划失败' });
    }
  });

  app.post('/api/control-plane/schedules/:scheduleId/toggle', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const enabled = Boolean(req.body?.enabled);
      const schedule = cp.toggleScheduleForOwner(principal, req.params.scheduleId, enabled);
      res.json({ ok: true, schedule });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '切换定时计划失败' });
    }
  });

  // 6. 8-Layer Memory Factory & Dynamic Knowledge Graph
  app.get('/api/control-plane/memories', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    const rawPlane = String(req.query.plane || '').trim();
    const plane = VALID_MEMORY_PLANES.has(rawPlane) ? (rawPlane as CognitiveMemoryPlane) : undefined;
    const query = String(req.query.q || '').trim();
    const counts = cp.kernel.memory.getPlaneCounts(principal);
    const items = query
      ? cp.kernel.memory.retrieve({
          principal,
          query,
          planes: plane ? [plane] : undefined,
          limit: 25,
        })
      : cp.kernel.memory.listByPlane(principal, plane, 40);
    res.json({ ok: true, counts, planeOrder: ALL_MEMORY_PLANES, memories: items });
  });

  app.post('/api/control-plane/memories', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const rawPlane = String(req.body?.plane || 'semantic');
      const plane = (VALID_MEMORY_PLANES.has(rawPlane) ? rawPlane : 'semantic') as CognitiveMemoryPlane;
      const rawEp = String(req.body?.epistemicKind || 'fact');
      const epistemicKind = (['fact', 'inference', 'preference', 'model_generated'].includes(rawEp)
        ? rawEp
        : 'fact') as EpistemicKind;
      const content = String(req.body?.content || '').trim();
      const result = cp.storeMemoryRecord(principal, {
        plane,
        epistemicKind,
        content,
        keywords: typeof req.body?.keywords === 'string' ? req.body.keywords : undefined,
        importance: Number(req.body?.importance || 7),
      });
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '写入记忆失败' });
    }
  });

  app.get('/api/control-plane/knowledge-graph', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    const q = String(req.query.q || '').trim();
    res.json({ ok: true, ...cp.knowledgeGraph.queryGraph(principal.userId, q, 40) });
  });

  app.post('/api/control-plane/knowledge-graph/relations', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const sourceName = String(req.body?.sourceName || '').trim();
      const targetName = String(req.body?.targetName || '').trim();
      const relationType = String(req.body?.relationType || 'related_to').trim();
      if (!sourceName || !targetName) {
        res.status(400).json({ ok: false, error: '请填写源实体与目标实体名称。' });
        return;
      }
      const added = cp.knowledgeGraph.addRelation(principal.userId, {
        sourceName,
        targetName,
        relationType,
        evidence: typeof req.body?.evidence === 'string' ? req.body.evidence : '',
      });
      res.json({ ok: true, ...added });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '新增知识图谱关系失败' });
    }
  });

  // 7. World Model & Digital Twin Pre-Execution Simulator
  app.get('/api/control-plane/simulations', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, ...cp.listSimulations(20) });
  });

  app.post('/api/control-plane/simulate', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const rawAction = String(req.body?.actionType || 'workflow_run') as WorldActionType;
      const actionType: WorldActionType = VALID_WORLD_ACTIONS.has(rawAction) ? rawAction : 'workflow_run';
      const target = String(req.body?.target || '').trim();
      if (!target) {
        res.status(400).json({ ok: false, error: '请填写要推演的目标动作或变更对象。' });
        return;
      }
      const stepCount = Number(req.body?.stepCount || 4);
      const simulation = cp.simulatePlanBeforeExecution(principal, { actionType, target, stepCount });
      res.json({ ok: true, simulation });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '世界模型模拟失败' });
    }
  });

  // 8. Live 12-Metric Evaluation Factory, Human-Gated Evolution Lab & Audit Log
  app.get('/api/control-plane/evaluations', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({
      ok: true,
      benchmarks: cp.kernel.evaluation.listBenchmarks(15),
    });
  });

  app.post('/api/control-plane/evaluations/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const rawSuite = String(req.body?.suiteKind || 'full');
      const suiteKind = (['fixed', 'hidden', 'full'].includes(rawSuite) ? rawSuite : 'full') as
        | 'fixed'
        | 'hidden'
        | 'full';
      const outcome = await cp.runLiveTwelveMetricEvaluation(principal, suiteKind);
      res.json({ ok: true, ...outcome });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || '执行 12 维基准评测失败' });
    }
  });

  app.get('/api/control-plane/evolution/proposals', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({
      ok: true,
      proposals: cp.kernel.evolutionLab.listProposals(30),
    });
  });

  app.post('/api/control-plane/evolution/proposals/:proposalId/review', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      const proposal = cp.kernel.evolutionLab.reviewProposal(req.params.proposalId, principal, decision);
      cp.commBus.emit(principal.userId, {
        channel: 'evolution',
        fromAgent: 'HumanReviewer',
        toAgent: 'EvolutionLab',
        eventType: decision === 'approved' ? 'ProposalApproved' : 'ProposalRejected',
        summary: `人工审批${decision === 'approved' ? '通过' : '拒绝'}进化提案「${proposal.title}」`,
        payload: { proposalId: proposal.proposalId, decision },
      });
      res.json({ ok: true, proposal });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '审批进化提案失败' });
    }
  });

  app.post('/api/control-plane/evolution/proposals/:proposalId/rollback', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : undefined;
      const proposal = cp.kernel.evolutionLab.rollbackProposal(req.params.proposalId, principal, reason);
      cp.commBus.emit(principal.userId, {
        channel: 'evolution',
        fromAgent: 'HumanReviewer',
        toAgent: 'EvolutionLab',
        eventType: 'ProposalRolledBack',
        summary: `已回滚进化提案「${proposal.title}」至变更前版本`,
        payload: { proposalId: proposal.proposalId },
      });
      res.json({ ok: true, proposal });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '回滚进化提案失败' });
    }
  });

  app.get('/api/control-plane/audit', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, logs: cp.kernel.governance.listAuditLogs(40) });
  });

  // 9. P3 — Governed Skill Intelligence Foundry
  const VALID_SKILL_STATUSES = new Set<SkillStatus>([
    'candidate',
    'validated',
    'pending_approval',
    'published',
    'rejected',
    'rolled_back',
  ]);

  app.get('/api/control-plane/skills', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    const rawStatus = String(req.query.status || '').trim() as SkillStatus;
    const status = VALID_SKILL_STATUSES.has(rawStatus) ? rawStatus : undefined;
    const query = String(req.query.q || '').trim();
    const skills = cp.listSkills({ status, query, limit: 80 });
    res.json({ ok: true, skills });
  });

  app.post('/api/control-plane/skills', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const slug = String(req.body?.slug || '').trim();
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const codeBody = String(req.body?.codeBody || '').trim();
      if (!slug || !name || !codeBody) {
        res.status(400).json({ ok: false, error: '请填写技能标识、名称以及纯 JS 执行代码体。' });
        return;
      }
      const rawTests = Array.isArray(req.body?.tests) ? req.body.tests : [];
      const tests = rawTests
        .filter((t: any) => t && typeof t === 'object')
        .slice(0, 10)
        .map((t: any, idx: number) => ({
          name: String(t.name || `test_${idx + 1}`).slice(0, 80),
          input: t.input && typeof t.input === 'object' ? t.input : {},
          expectedContains: typeof t.expectedContains === 'string' && t.expectedContains ? t.expectedContains : undefined,
          expectedKey: typeof t.expectedKey === 'string' && t.expectedKey ? t.expectedKey : undefined,
        }));
      const rawTier = String(req.body?.requiredTier || 'read');
      const requiredTier = (['read', 'dev'].includes(rawTier) ? rawTier : 'read') as PermissionTier;
      const rawRisk = String(req.body?.riskLevel || 'low');
      const riskLevel = (['low', 'medium', 'high'].includes(rawRisk) ? rawRisk : 'low') as 'low' | 'medium' | 'high';

      const skill = cp.proposeSkillAndNotify(principal, {
        slug,
        name,
        description: description || `${name} 沙箱技能`,
        codeBody,
        tests,
        requiredTier,
        riskLevel,
      });
      res.json({ ok: true, skill });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '创建候选技能失败' });
    }
  });

  app.post('/api/control-plane/skills/:skillId/validate', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const outcome = cp.validateSkillAndNotify(principal, req.params.skillId);
      res.json({ ok: true, ...outcome });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '技能沙箱验证失败' });
    }
  });

  app.post('/api/control-plane/skills/:skillId/approve', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const skill = cp.approveSkillAndNotify(principal, req.params.skillId);
      res.json({ ok: true, skill });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '审批发布技能失败' });
    }
  });

  app.post('/api/control-plane/skills/:skillId/rollback', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 160) : undefined;
      const skill = cp.rollbackSkillAndNotify(principal, req.params.skillId, reason);
      res.json({ ok: true, skill });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '回滚技能失败' });
    }
  });

  app.post('/api/control-plane/skills/:skillId/execute', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const input = req.body?.input && typeof req.body.input === 'object' ? req.body.input : {};
      const result = cp.executeSkillAndNotify(principal, req.params.skillId, input);
      res.json({ ok: true, result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '运行技能失败' });
    }
  });

  // 10. P4 — Adaptive Model Intelligence Router & Cost/Health Observatory
  app.get('/api/control-plane/models', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, ...cp.listModelsSnapshot() });
  });

  app.post('/api/control-plane/models/sync', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const models = cp.syncModelsAndNotify(principal);
      res.json({ ok: true, models });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || '同步模型注册表失败' });
    }
  });

  app.post('/api/control-plane/models/register', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const modelId = String(req.body?.modelId || '').trim().slice(0, 80);
      const provider = String(req.body?.provider || '').trim().slice(0, 48);
      if (!modelId || !provider) {
        res.status(400).json({ ok: false, error: '请填写模型 ID 与提供商标识。' });
        return;
      }
      const rawTier = String(req.body?.tier || 'balanced');
      const tier = (['lightweight', 'balanced', 'strong', 'local'].includes(rawTier) ? rawTier : 'balanced') as
        | 'lightweight'
        | 'balanced'
        | 'strong'
        | 'local';
      const profile = cp.registerModelAndNotify(principal, {
        modelId,
        provider,
        upstreamModelId: String(req.body?.upstreamModelId || modelId).trim().slice(0, 80),
        family: String(req.body?.family || provider).trim().slice(0, 48),
        tier,
        capabilities: {
          reasoning: req.body?.capabilities?.reasoning !== false,
          coding: req.body?.capabilities?.coding !== false,
          research: Boolean(req.body?.capabilities?.research ?? true),
          tools: req.body?.capabilities?.tools !== false,
          structuredOutput: req.body?.capabilities?.structuredOutput !== false,
          multilingual: true,
        },
        contextLength: Math.max(4096, Math.min(2_000_000, Number(req.body?.contextLength) || 128_000)),
        modalities: Array.isArray(req.body?.modalities) && req.body.modalities.length > 0 ? req.body.modalities : ['text'],
        avgLatencyMs: Math.max(50, Math.min(30_000, Number(req.body?.avgLatencyMs) || 650)),
        qualityScore: Math.max(1, Math.min(100, Number(req.body?.qualityScore) || 85)),
        availability: 'healthy',
        cooldownUntil: 0,
        costPer1mTokensUsd: Math.max(0, Math.min(100, Number(req.body?.costPer1mTokensUsd) || 0)),
        resourceProfile: tier === 'strong' ? 'high' : tier === 'lightweight' || tier === 'local' ? 'low' : 'medium',
        license: String(req.body?.license || 'Open / Custom').slice(0, 48),
        localCapable: Boolean(req.body?.localCapable || tier === 'local'),
        safetyConstraints: {
          zdrSupported: req.body?.zdrSupported !== false,
          noTraining: true,
        },
      });
      res.json({ ok: true, model: profile });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '注册模型失败' });
    }
  });

  app.post('/api/control-plane/models/route', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const rawComp = String(req.body?.complexity || 'standard');
      const complexity = (['simple', 'standard', 'complex'].includes(rawComp) ? rawComp : 'standard') as
        | 'simple'
        | 'standard'
        | 'complex';
      const decision = cp.routeModelAndNotify(principal, {
        complexity,
        requiredCapabilities: Array.isArray(req.body?.requiredCapabilities) ? req.body.requiredCapabilities : undefined,
        estimatedInputTokens: Number(req.body?.estimatedInputTokens) || 4096,
        requireZdr: Boolean(req.body?.requireZdr),
        preferLocal: Boolean(req.body?.preferLocal),
        maxCostPer1mUsd:
          req.body?.maxCostPer1mUsd !== undefined && req.body?.maxCostPer1mUsd !== ''
            ? Math.max(0, Number(req.body.maxCostPer1mUsd))
            : 0,
      });
      res.json({ ok: true, decision });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '模拟路由决策失败' });
    }
  });

  app.post('/api/control-plane/models/health', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const modelId = String(req.body?.modelId || '').trim();
      if (!modelId) {
        res.status(400).json({ ok: false, error: '缺少 modelId 参数。' });
        return;
      }
      const action = req.body?.action === 'cooldown' ? 'cooldown' : 'recover';
      const cooldownMs = Math.max(5_000, Math.min(600_000, Number(req.body?.cooldownMs) || 60_000));
      const model = cp.updateModelHealthAndNotify(principal, modelId, action, cooldownMs);
      res.json({ ok: true, model });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '更新模型健康状态失败' });
    }
  });

  // 11. P5 — Autonomous Research Engine & Cross-Device Computer Control
  app.get('/api/control-plane/research', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, runs: cp.listResearchRuns(principal, 25) });
  });

  app.post('/api/control-plane/research/run', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const question = String(req.body?.question || '').trim();
      if (question.length < 4) {
        res.status(400).json({ ok: false, error: '请填写需要开展自主研究的明确问题。' });
        return;
      }
      const experiments = Array.isArray(req.body?.experiments)
        ? req.body.experiments
            .filter((e: any) => e && typeof e.sandboxCode === 'string' && e.sandboxCode.trim())
            .slice(0, 4)
            .map((e: any, idx: number) => ({
              name: String(e.name || `experiment_${idx + 1}`).slice(0, 80),
              hypothesis: String(e.hypothesis || question).slice(0, 240),
              sandboxCode: String(e.sandboxCode).slice(0, 3000),
            }))
        : undefined;
      const out = await cp.runResearchCycleAndNotify(principal, {
        question,
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        experiments,
        autoIngest: Boolean(req.body?.autoIngest),
      });
      res.json({ ok: true, ...out });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '运行自主研究失败' });
    }
  });

  app.post('/api/control-plane/research/:researchId/ingest', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const result = cp.ingestResearchToMemoryAndKg(principal, req.params.researchId);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '沉淀研究结论失败' });
    }
  });

  const VALID_COMPUTER_ACTIONS = new Set<ComputerActionRequest['action']>([
    'calculate_precision',
    'world_clock',
    'repo_analyze',
    'file_read',
    'mcp_catalog',
    'file_delete',
    'prod_deploy',
    'external_publish',
    'financial_spend',
  ]);

  app.get('/api/control-plane/computer', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, snapshot: cp.getComputerControlSnapshot(principal) });
  });

  app.post('/api/control-plane/computer/execute', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const action = String(req.body?.action || '').trim() as ComputerActionRequest['action'];
      if (!VALID_COMPUTER_ACTIONS.has(action)) {
        res.status(400).json({ ok: false, error: '不支持的受控计算机动作类型。' });
        return;
      }
      const target = String(req.body?.target || '').trim();
      const args = req.body?.args && typeof req.body.args === 'object' ? req.body.args : undefined;
      const approvalId = typeof req.body?.approvalId === 'string' && req.body.approvalId.trim() ? req.body.approvalId.trim() : undefined;
      const outcome = await cp.executeComputerActionAndNotify(principal, { action, target, args, approvalId });
      res.json({ ok: true, outcome });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '执行计算机控制动作失败' });
    }
  });

  // 12. P6 — Human Approval Gate, Governance Policy Simulator, World Calibration & KG Conflict Resolution
  app.get('/api/control-plane/governance', (req, res) => {
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    res.json({ ok: true, ...cp.listGovernanceState(principal) });
  });

  app.post('/api/control-plane/approvals/:approvalId/resolve', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : undefined;
      const approval = cp.resolveApprovalAndNotify(principal, req.params.approvalId, decision, note);
      res.json({ ok: true, approval });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '审批决策失败' });
    }
  });

  app.post('/api/control-plane/governance/test-policy', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const action = String(req.body?.action || '').trim().slice(0, 80);
      const target = String(req.body?.target || '').trim().slice(0, 240);
      if (!action || !target) {
        res.status(400).json({ ok: false, error: '请填写测试动作名称与目标对象。' });
        return;
      }
      const rawTier = String(req.body?.requiredTier || 'read');
      const requiredTier = (['read', 'dev', 'prod_data', 'deploy', 'root'].includes(rawTier) ? rawTier : 'read') as PermissionTier;
      const rawSide = String(req.body?.sideEffect || 'read');
      const sideEffect = (['read', 'write', 'external'].includes(rawSide) ? rawSide : 'read') as ToolSideEffect;
      const rawCat = String(req.body?.highRiskCategory || '').trim();
      const highRiskCategory = rawCat ? (rawCat as HighRiskActionCategory) : undefined;
      const approvalId = typeof req.body?.approvalId === 'string' && req.body.approvalId.trim() ? req.body.approvalId.trim() : undefined;

      const decision = cp.testGovernancePolicyAndNotify(principal, {
        action,
        target,
        requiredTier,
        sideEffect,
        highRiskCategory,
        approvalId,
      });
      res.json({ ok: true, decision });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '策略校验失败' });
    }
  });

  app.post('/api/control-plane/simulations/:predictionId/reconcile', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const actualSucceeded = Boolean(req.body?.actualSucceeded);
      const observedEffects = Array.isArray(req.body?.observedEffects)
        ? req.body.observedEffects.map(String).filter(Boolean).slice(0, 10)
        : String(req.body?.observedEffects || '')
            .split(/[\n,，]/)
            .map((s) => s.trim())
            .filter(Boolean);
      const unexpectedSideEffects = Array.isArray(req.body?.unexpectedSideEffects)
        ? req.body.unexpectedSideEffects.map(String).filter(Boolean).slice(0, 10)
        : String(req.body?.unexpectedSideEffects || '')
            .split(/[\n,，]/)
            .map((s) => s.trim())
            .filter(Boolean);
      const out = cp.reconcileWorldSimulationAndNotify(principal, {
        predictionId: req.params.predictionId,
        actualSucceeded,
        observedEffects: observedEffects.length > 0 ? observedEffects : [actualSucceeded ? '按预期完成' : '执行未达预期'],
        unexpectedSideEffects,
      });
      res.json({ ok: true, ...out });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '世界模型实测校准失败' });
    }
  });

  app.post('/api/control-plane/knowledge-graph/relations/:relationId/resolve', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const principal = requirePrincipal(req, res);
    if (!principal) return;
    try {
      const resolution = req.body?.resolution === 'remove' ? 'remove' : 'keep';
      const out = cp.resolveKgConflictAndNotify(principal, req.params.relationId, resolution);
      res.json({ ok: true, ...out });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err?.message || '消解知识图谱冲突失败' });
    }
  });
}

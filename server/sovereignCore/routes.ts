/**
 * ONE SOVEREIGN INTELLIGENCE · Express REST API Routes (/api/sovereign-core/*)
 *
 * Non-destructive additive mount exposing the full Sovereign Operating Kernel:
 *  - GET  /api/sovereign-core/overview
 *  - POST /api/sovereign-core/tasks/run
 *  - GET  /api/sovereign-core/tasks
 *  - GET  /api/sovereign-core/tasks/:taskId/events
 *  - POST /api/sovereign-core/tasks/:taskId/resume
 *  - POST /api/sovereign-core/tasks/:taskId/cancel
 *  - GET  /api/sovereign-core/memories
 *  - POST /api/sovereign-core/memories
 *  - POST /api/sovereign-core/skills/propose
 *  - POST /api/sovereign-core/skills/:skillId/validate
 *  - POST /api/sovereign-core/skills/:skillId/approve
 *  - POST /api/sovereign-core/skills/:skillId/rollback
 *  - GET  /api/sovereign-core/models
 *  - POST /api/sovereign-core/world-model/simulate
 *  - POST /api/sovereign-core/research/run
 *  - POST /api/sovereign-core/approvals/:approvalId/resolve
 *  - GET  /api/sovereign-core/audit
 *  - GET  /api/sovereign-core/evolution/proposals
 */
import type { Express, Request, Response } from 'express';
import { getSharedSovereignKernel } from './kernel.ts';
import { buildPrincipal } from './securityGovernance.ts';
import { isRuntimeEnabled, serializeLog, serializeTask } from '../agentRuntime/runtimeDb.ts';
import { cancel as cancelRuntimeQueueTask, getTask as getRuntimeTask, listLogs as listRuntimeLogs } from '../agentRuntime/taskQueue.ts';
import {
  getSovereignBackgroundTask,
  listSovereignBackgroundTasks,
  queueSovereignGoal,
  queueSovereignResume,
  queueSovereignSkillDiscovery,
} from './backgroundRuntime.ts';
import type { SovereignPrincipal } from './types.ts';

export interface SovereignCoreRouteDeps {
  getAuthUser?: (req: Request) => { id?: string; memberNumber?: string; isBoss?: boolean } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  cancelRuntimeTask?: (runtimeTaskId: string) => boolean;
}

function resolvePrincipal(req: Request, deps: SovereignCoreRouteDeps): SovereignPrincipal {
  const user = deps.getAuthUser?.(req);
  return buildPrincipal({
    userId: user?.id || (typeof req.body?.profileKey === 'string' ? `profile:${req.body.profileKey}` : 'guest'),
    memberNumber: user?.memberNumber || undefined,
    isBoss: Boolean(user?.isBoss),
  });
}

export function mountSovereignCoreRoutes(app: Express, deps: SovereignCoreRouteDeps = {}): void {
  const guardMutation = (req: Request, res: Response): boolean => {
    if (!deps.verifyMutationOrigin) return true;
    return deps.verifyMutationOrigin(req, res);
  };

  app.get('/api/sovereign-core/overview', (_req, res) => {
    const kernel = getSharedSovereignKernel();
    res.json({ ok: true, overview: kernel.getSystemOverview() });
  });

  app.get('/api/sovereign-core/models', (_req, res) => {
    const kernel = getSharedSovereignKernel();
    res.json({ ok: true, models: kernel.modelRouter.listModels() });
  });

  app.post('/api/sovereign-core/tasks/queue', (req, res) => {
    if (!guardMutation(req, res)) return;
    if (!isRuntimeEnabled()) {
      return res.status(503).json({ ok: false, error: 'Persistent Agent Runtime is disabled.' });
    }
    const user = deps.getAuthUser?.(req);
    if (!user?.id) return res.status(401).json({ ok: false, error: 'Please sign in to queue a persistent task.' });
    try {
      const principal = resolvePrincipal(req, deps);
      const goal = String(req.body?.goal || '').trim();
      if (!goal) return res.status(400).json({ ok: false, error: 'Goal is required.' });
      const queued = queueSovereignGoal({
        principal,
        goal,
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined,
        requestKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        lang: req.body?.lang === 'en' ? 'en' : 'zh',
        priority: typeof req.body?.priority === 'number' ? req.body.priority : undefined,
      });
      return res.status(queued.deduplicated ? 200 : 202).json({
        ok: true,
        queued: queued.task.status === 'queued' || queued.task.status === 'running',
        deduplicated: queued.deduplicated,
        runtimeTask: serializeTask(queued.task),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Sovereign queue failed') });
    }
  });

  app.post('/api/sovereign-core/tasks/:taskId/queue-resume', (req, res) => {
    if (!guardMutation(req, res)) return;
    if (!isRuntimeEnabled()) {
      return res.status(503).json({ ok: false, error: 'Persistent Agent Runtime is disabled.' });
    }
    const user = deps.getAuthUser?.(req);
    if (!user?.id) return res.status(401).json({ ok: false, error: 'Please sign in to queue a persistent task.' });
    try {
      const principal = resolvePrincipal(req, deps);
      const queued = queueSovereignResume({
        principal,
        sovereignTaskId: String(req.params.taskId),
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined,
        requestKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        lang: req.body?.lang === 'en' ? 'en' : 'zh',
        priority: typeof req.body?.priority === 'number' ? req.body.priority : undefined,
      });
      return res.status(queued.deduplicated ? 200 : 202).json({
        ok: true,
        queued: queued.task.status === 'queued' || queued.task.status === 'running',
        deduplicated: queued.deduplicated,
        runtimeTask: serializeTask(queued.task),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Sovereign resume queue failed') });
    }
  });

  app.post('/api/sovereign-core/tools/discover', (req, res) => {
    if (!guardMutation(req, res)) return;
    if (!isRuntimeEnabled()) {
      return res.status(503).json({ ok: false, error: 'Persistent Agent Runtime is disabled.' });
    }
    const user = deps.getAuthUser?.(req);
    if (!user?.id) return res.status(401).json({ ok: false, error: 'Please sign in to research new tool capabilities.' });
    try {
      const principal = resolvePrincipal(req, deps);
      const goal = String(req.body?.goal || '').trim();
      if (!goal) return res.status(400).json({ ok: false, error: 'A tool-discovery goal is required.' });
      const queued = queueSovereignSkillDiscovery({
        principal,
        goal,
        sessionId: typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined,
        requestKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        lang: req.body?.lang === 'en' ? 'en' : 'zh',
        priority: typeof req.body?.priority === 'number' ? req.body.priority : undefined,
      });
      return res.status(queued.deduplicated ? 200 : 202).json({
        ok: true,
        queued: queued.task.status === 'queued' || queued.task.status === 'running',
        deduplicated: queued.deduplicated,
        runtimeTask: serializeTask(queued.task),
      });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: String(err?.message || 'Tool discovery queue failed') });
    }
  });

  app.get('/api/sovereign-core/background/:runtimeTaskId', (req, res) => {
    const user = deps.getAuthUser?.(req);
    if (!user?.id) return res.status(401).json({ ok: false, error: 'Please sign in.' });
    const task = getSovereignBackgroundTask(String(req.params.runtimeTaskId), user.id);
    if (!task) return res.status(404).json({ ok: false, error: 'Background task not found.' });
    return res.json({
      ok: true,
      runtimeTask: serializeTask(task),
      logs: listRuntimeLogs(task.id).map(serializeLog),
    });
  });

  app.post('/api/sovereign-core/background/:runtimeTaskId/cancel', (req, res) => {
    if (!guardMutation(req, res)) return;
    const user = deps.getAuthUser?.(req);
    if (!user?.id) return res.status(401).json({ ok: false, error: 'Please sign in.' });
    const task = getSovereignBackgroundTask(String(req.params.runtimeTaskId), user.id);
    if (!task) return res.status(404).json({ ok: false, error: 'Background task not found.' });
    let cancelledByWorker = false;
    try {
      cancelledByWorker = deps.cancelRuntimeTask?.(task.id) === true;
    } catch {}
    const updated = cancelledByWorker
      ? getRuntimeTask(task.id)
      : cancelRuntimeQueueTask(task.id);
    if (!updated || updated.status !== 'cancelled') {
      return res.status(409).json({ ok: false, error: 'Background task is already terminal.' });
    }
    return res.json({ ok: true, runtimeTask: serializeTask(updated) });
  });

  app.post('/api/sovereign-core/tasks/run', async (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const goal = String(req.body?.goal || '').trim();
      if (!goal) return res.status(400).json({ ok: false, error: 'Goal is required.' });
      const outcome = await kernel.runGoal({
        principal,
        sessionId: String(req.body?.sessionId || `sess_${Date.now().toString(36)}`),
        goal,
        idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
        pauseAfterSteps: typeof req.body?.pauseAfterSteps === 'number' ? req.body.pauseAfterSteps : undefined,
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        agentExecutionMode: 'agent',
        lang: req.body?.lang === 'en' ? 'en' : 'zh',
      });
      res.json({ ok: true, outcome });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Task execution failed') });
    }
  });

  app.get('/api/sovereign-core/tasks', (req, res) => {
    const kernel = getSharedSovereignKernel();
    const principal = resolvePrincipal(req, deps);
    const tasks = kernel.eventBus.listTasksForOwner(principal.userId, { limit: 30 });
    const backgroundTasks = listSovereignBackgroundTasks(principal.userId, 30).map(serializeTask);
    res.json({ ok: true, tasks, backgroundTasks });
  });

  app.get('/api/sovereign-core/tasks/:taskId/events', (req, res) => {
    const kernel = getSharedSovereignKernel();
    const principal = resolvePrincipal(req, deps);
    const task = kernel.eventBus.getTaskForOwner(String(req.params.taskId), principal.userId);
    if (!task) return res.status(404).json({ ok: false, error: 'Task not found or access denied.' });
    const events = kernel.eventBus.getTaskEvents(task.taskId);
    res.json({ ok: true, task, events });
  });

  app.post('/api/sovereign-core/tasks/:taskId/resume', async (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const outcome = await kernel.resumeTask({
        taskId: String(req.params.taskId),
        principal,
        newSessionId: String(req.body?.sessionId || `resume_${Date.now().toString(36)}`),
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        agentExecutionMode: 'agent',
        lang: req.body?.lang === 'en' ? 'en' : 'zh',
      });
      res.json({ ok: true, outcome });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Resume failed') });
    }
  });

  app.post('/api/sovereign-core/tasks/:taskId/cancel', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const task = kernel.eventBus.cancelTask(String(req.params.taskId), principal.userId, String(req.body?.reason || 'Cancelled'));
      res.json({ ok: true, task });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Cancel failed') });
    }
  });

  app.get('/api/sovereign-core/memories', (req, res) => {
    const kernel = getSharedSovereignKernel();
    const principal = resolvePrincipal(req, deps);
    const q = String(req.query.q || '').trim();
    const memories = kernel.memory.retrieve({ principal, query: q || 'preferences projects', limit: 20 });
    res.json({ ok: true, memories });
  });

  app.post('/api/sovereign-core/memories', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const result = kernel.memory.store({
        principal,
        plane: req.body?.plane || 'semantic',
        epistemicKind: req.body?.epistemicKind || 'fact',
        content: String(req.body?.content || ''),
        canonicalKey: typeof req.body?.canonicalKey === 'string' ? req.body.canonicalKey : undefined,
        importance: typeof req.body?.importance === 'number' ? req.body.importance : 6,
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Memory write failed') });
    }
  });

  app.post('/api/sovereign-core/skills/propose', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const skill = kernel.skills.proposeCandidateSkill(req.body || {});
      res.status(201).json({ ok: true, skill });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Skill proposal failed') });
    }
  });

  app.post('/api/sovereign-core/skills/:skillId/validate', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const result = kernel.skills.validateCandidateSkill(String(req.params.skillId));
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Skill validation failed') });
    }
  });

  app.post('/api/sovereign-core/skills/:skillId/approve', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const skill = kernel.skills.approveAndPublishSkill(String(req.params.skillId), principal);
      res.json({ ok: true, skill });
    } catch (err: any) {
      res.status(403).json({ ok: false, error: String(err?.message || 'Skill approval denied') });
    }
  });

  app.post('/api/sovereign-core/skills/:skillId/rollback', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const skill = kernel.skills.rollbackSkill(String(req.params.skillId), principal, String(req.body?.reason || 'Rollback'));
      res.json({ ok: true, skill });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Rollback failed') });
    }
  });

  app.post('/api/sovereign-core/world-model/simulate', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const simulation = kernel.worldModel.simulateAction({
        actionType: req.body?.actionType || 'workflow_run',
        target: String(req.body?.target || 'unspecified'),
        stateBefore: req.body?.stateBefore,
        stepCount: typeof req.body?.stepCount === 'number' ? req.body.stepCount : undefined,
      });
      res.json({ ok: true, simulation });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Simulation failed') });
    }
  });

  app.post('/api/sovereign-core/research/run', async (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const report = await kernel.research.runResearchCycle({
        ownerId: principal.userId,
        question: String(req.body?.question || ''),
        enableLiveWeb: req.body?.enableLiveWeb !== false,
        experiments: Array.isArray(req.body?.experiments) ? req.body.experiments : undefined,
      });
      res.json({ ok: true, report });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: String(err?.message || 'Research run failed') });
    }
  });

  app.post('/api/sovereign-core/approvals/:approvalId/resolve', (req, res) => {
    if (!guardMutation(req, res)) return;
    try {
      const kernel = getSharedSovereignKernel();
      const principal = resolvePrincipal(req, deps);
      const decision = req.body?.decision === 'approved' ? 'approved' : 'rejected';
      const approval = kernel.governance.resolveApproval(
        String(req.params.approvalId),
        principal,
        decision,
        String(req.body?.note || ''),
      );
      res.json({ ok: true, approval });
    } catch (err: any) {
      res.status(403).json({ ok: false, error: String(err?.message || 'Approval resolution failed') });
    }
  });

  app.get('/api/sovereign-core/audit', (req, res) => {
    const principal = resolvePrincipal(req, deps);
    if (!principal.isBoss) return res.status(403).json({ ok: false, error: 'Boss authorization required.' });
    const kernel = getSharedSovereignKernel();
    res.json({ ok: true, logs: kernel.governance.listAuditLogs(80) });
  });

  app.get('/api/sovereign-core/evolution/proposals', (_req, res) => {
    const kernel = getSharedSovereignKernel();
    res.json({ ok: true, proposals: kernel.evolutionLab.listProposals(40) });
  });
}

/**
 * ONE AUTONOMOUS RUNTIME · M3 HTTP Routes (MCP JSON-RPC 2.0 + Unified Task State Machine)
 */
import type { Express, Request, Response } from 'express';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { executeVoiceServerTool } from '../ai/toolExecutor.ts';
import { handleMcpJsonRpc, listMcpTools } from './index.ts';
import {
  completeOrCancelUnifiedTask,
  createOrReuseUnifiedTask,
  getUnifiedTaskForUser,
  listUnifiedTasksForUser,
  recordUnifiedTaskCheckpoint,
  resumeUnifiedTask,
  type UnifiedTaskChannel,
} from '../agentRuntime/unifiedTaskStore.ts';

export interface McpRuntimeRoutesDeps {
  getSessionUser: (req: Request) => {
    id: string;
    username?: string;
    memberNumber?: string;
    earthId?: string;
  } | null | undefined;
  isBoss?: (user: { id: string; username?: string; memberNumber?: string; earthId?: string } | null) => boolean;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

export function registerMcpAndUnifiedRuntimeRoutes(app: Express, deps: McpRuntimeRoutesDeps): void {
  const guardSwitch = (res: Response): boolean => {
    if (!isOneAiSwitchOn('ONE_UNIFIED_RUNTIME_MCP')) {
      res.status(404).json({ error: 'unified_runtime_mcp_disabled' });
      return false;
    }
    return true;
  };

  app.get('/api/mcp/tools', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const channel =
      req.query.channel === 'voice' || req.query.channel === 'text'
        ? req.query.channel
        : undefined;
    const onlyAvailable = req.query.onlyAvailable === '1' || req.query.onlyAvailable === 'true';
    const tools = listMcpTools({
      channel,
      onlyAvailable,
      includeBossOnly: Boolean(deps.isBoss?.(user)),
    });
    res.json({ ok: true, protocolVersion: '2024-11-05', count: tools.length, tools });
  });

  app.post('/api/mcp/rpc', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // MCP clients cannot self-authorize high-risk actions by sending { confirmed: true }.
    // Until a server-issued, user-approved confirmation token is presented through a
    // dedicated endpoint, confirmation-required tools remain blocked on this HTTP surface.
    const confirmed = false;
    const isBoss = Boolean(deps.isBoss?.(user));
    const rpcRes = await handleMcpJsonRpc(body, {
      userId: user.id,
      isBoss,
      confirmed,
      executeTool: async (name, args) => {
        const result = await executeVoiceServerTool(name, args, {
          uid: user.id,
          authUserId: user.id,
          memberNumber: user.memberNumber || user.earthId || undefined,
          lang: body?.params?.lang === 'en' ? 'en' : 'zh',
          urlProfileKey: 'mcp',
          sessionId: `mcp_${String(body?.id ?? 'request').slice(0, 72)}`,
          confirmed,
          isBoss,
        });
        if (result === null) {
          return {
            ok: false,
            error: 'This tool has no server-side executor and cannot be run through the MCP server.',
            code: 'mcp_executor_unavailable',
          };
        }
        return result;
      },
    });
    res.json(rpcRes);
  });

  app.get('/api/runtime/unified-tasks', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const tasks = listUnifiedTasksForUser(user.id, limit);
    res.json({ ok: true, tasks });
  });

  app.get('/api/runtime/unified-tasks/:id', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const task = getUnifiedTaskForUser(user.id, String(req.params.id || ''));
    if (!task) return res.status(404).json({ error: 'task_not_found' });
    res.json({ ok: true, task });
  });

  app.post('/api/runtime/unified-tasks', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const goal = String(body.goal || '').trim();
    if (!goal) return res.status(400).json({ error: 'goal_required' });

    const allowedChannels: UnifiedTaskChannel[] = ['chat', 'browser', 'voice', 'background', 'mcp'];
    const channel: UnifiedTaskChannel = allowedChannels.includes(body.channel)
      ? body.channel
      : 'chat';

    const { task, deduplicated } = createOrReuseUnifiedTask({
      userId: user.id,
      goal,
      title: typeof body.title === 'string' ? body.title : undefined,
      channel,
      idempotencyKey:
        typeof body.idempotencyKey === 'string'
          ? body.idempotencyKey
          : typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key']
            : undefined,
      maxSteps: typeof body.maxSteps === 'number' ? body.maxSteps : undefined,
    });
    res.status(deduplicated ? 200 : 201).json({ ok: true, deduplicated, task });
  });

  app.post('/api/runtime/unified-tasks/:id/checkpoint', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const phase = String(body.phase || '').trim();
    if (!phase) return res.status(400).json({ error: 'phase_required' });

    const out = recordUnifiedTaskCheckpoint({
      userId: user.id,
      taskId: String(req.params.id || ''),
      phase,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      cursor: typeof body.cursor === 'string' ? body.cursor : undefined,
      data: body.data && typeof body.data === 'object' ? body.data : undefined,
      nextStatus: body.nextStatus,
      pendingConfirm: body.pendingConfirm,
      incrementStep: body.incrementStep !== false,
    });
    if (!out.ok) return res.status(400).json({ ok: false, error: out.error });
    res.json({ ok: true, task: out.task });
  });

  app.post('/api/runtime/unified-tasks/:id/resume', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const out = resumeUnifiedTask({
      userId: user.id,
      taskId: String(req.params.id || ''),
      approved: typeof body.approved === 'boolean' ? body.approved : undefined,
      extendMaxSteps: typeof body.extendMaxSteps === 'number' ? body.extendMaxSteps : undefined,
    });
    if (!out.ok) return res.status(400).json({ ok: false, error: out.error });
    res.json({ ok: true, task: out.task });
  });

  app.post('/api/runtime/unified-tasks/:id/cancel', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const out = completeOrCancelUnifiedTask({
      userId: user.id,
      taskId: String(req.params.id || ''),
      status: 'cancelled',
      error: 'cancelled_by_user',
    });
    if (!out.ok) return res.status(400).json({ ok: false, error: out.error });
    res.json({ ok: true, task: out.task });
  });
}

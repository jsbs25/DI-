/**
 * ONE AUTONOMOUS RUNTIME · M3 HTTP Routes (MCP JSON-RPC 2.0 + Unified Task State Machine)
 */
import type { Express, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { oneAiDb } from '../oneAi/db.ts';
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
  /** Test seam; production uses executeVoiceServerTool with current Sentinel checks. */
  executeTool?: (input: {
    userId: string;
    name: string;
    args: Record<string, unknown>;
    confirmed: boolean;
    isBoss: boolean;
    lang: 'zh' | 'en';
  }) => Promise<Record<string, unknown> | null>;
  /** Isolated confirmation storage for tests; defaults to the production ONE DB. */
  confirmationStore?: typeof oneAiDb;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

export function registerMcpAndUnifiedRuntimeRoutes(app: Express, deps: McpRuntimeRoutesDeps): void {
  const confirmationStore = deps.confirmationStore || oneAiDb;
  const guardSwitch = (res: Response): boolean => {
    if (!isOneAiSwitchOn('ONE_UNIFIED_RUNTIME_MCP')) {
      res.status(404).json({ error: 'unified_runtime_mcp_disabled' });
      return false;
    }
    return true;
  };

  const executeMcpTool = async (
    user: { id: string; username?: string; memberNumber?: string; earthId?: string },
    name: string,
    args: Record<string, unknown>,
    confirmed: boolean,
    requestId: unknown,
    lang: 'zh' | 'en',
  ): Promise<Record<string, unknown> | null> => {
    const isBoss = Boolean(deps.isBoss?.(user));
    if (deps.executeTool) return deps.executeTool({ userId: user.id, name, args, confirmed, isBoss, lang });
    return executeVoiceServerTool(name, args, {
      uid: user.id,
      authUserId: user.id,
      memberNumber: user.memberNumber || user.earthId || undefined,
      lang,
      urlProfileKey: 'mcp',
      sessionId: `mcp_${String(requestId ?? 'request').slice(0, 72)}`,
      confirmed,
      isBoss,
      unifiedTaskTracking: false,
    });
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
    const requestToolArgs = body?.params?.arguments && typeof body.params.arguments === 'object' && !Array.isArray(body.params.arguments)
      ? body.params.arguments as Record<string, unknown>
      : body?.params?.args && typeof body.params.args === 'object' && !Array.isArray(body.params.args)
        ? body.params.args as Record<string, unknown>
        : {};
    // MCP clients cannot self-authorize high-risk actions by sending { confirmed: true }.
    // Approval is performed only by the owner-scoped, one-time confirmation endpoint below.
    const confirmed = false;
    const isBoss = Boolean(deps.isBoss?.(user));
    const isToolCall =
      body.jsonrpc === '2.0' &&
      body.id !== undefined &&
      body.id !== null &&
      body.method === 'tools/call' &&
      typeof body?.params?.name === 'string';
    let unifiedTaskId: string | undefined;
    let toolExecution: { name: string; ok: boolean; code?: string; args?: Record<string, unknown> } | undefined;

    if (isToolCall) {
      const suppliedIdempotencyKey = typeof req.headers['idempotency-key'] === 'string'
        ? req.headers['idempotency-key'].trim().slice(0, 180)
        : '';
      const suppliedBodyKey = typeof body?.params?.idempotencyKey === 'string'
        ? body.params.idempotencyKey.trim().slice(0, 180)
        : '';
      const protocolRequestId = String(body.id).slice(0, 180);
      const idempotencyKey = suppliedIdempotencyKey
        ? 'mcp:' + suppliedIdempotencyKey
        : suppliedBodyKey
          ? 'mcp:' + suppliedBodyKey
          : 'mcp:jsonrpc:' + protocolRequestId;
      const envelope = createOrReuseUnifiedTask({
        userId: user.id,
        goal: 'MCP tool: ' + String(body.params.name).slice(0, 100),
        title: 'MCP · ' + String(body.params.name).slice(0, 80),
        channel: 'mcp',
        idempotencyKey,
        maxSteps: 2,
      });
      if (envelope.deduplicated) {
        // A retried HTTP request must not replay an external side effect. The caller
        // can inspect the original durable task using /api/runtime/unified-tasks/:id.
        res.status(409).json({
          jsonrpc: '2.0',
          id: body.id ?? null,
          error: {
            code: -32007,
            message: 'Duplicate MCP request blocked; the original execution record is retained.',
            data: { taskId: envelope.task.id, executionStarted: false },
          },
        });
        return;
      }
      unifiedTaskId = envelope.task.id;
      resumeUnifiedTask({ userId: user.id, taskId: unifiedTaskId });
      recordUnifiedTaskCheckpoint({
        userId: user.id,
        taskId: unifiedTaskId,
        phase: 'mcp:tool_start',
        notes: 'MCP 工具调用已进入 ONE 执行器。',
        data: { tool: String(body.params.name).slice(0, 80) },
        nextStatus: 'running',
        incrementStep: false,
      });
    }

    const rpcRes = await handleMcpJsonRpc(body, {
      userId: user.id,
      isBoss,
      confirmed,
      executeTool: async (name, args) => {
        const result = await executeMcpTool(user, name, args, confirmed, body?.id, body?.params?.lang === 'en' ? 'en' : 'zh');
        if (result === null) {
          toolExecution = { name, ok: false, code: 'mcp_executor_unavailable', args };
          return {
            ok: false,
            error: 'This tool has no server-side executor and cannot be run through the MCP server.',
            code: 'mcp_executor_unavailable',
          };
        }
        toolExecution = {
          name,
          ok: result.ok === true,
          code: typeof result.code === 'string' ? result.code.slice(0, 80) : undefined,
          args,
        };
        return result;
      },
    });

    if (unifiedTaskId) {
      try {
        const rpcError = rpcRes.error;
        const structured = rpcRes.result && typeof rpcRes.result === 'object'
          ? rpcRes.result as Record<string, unknown>
          : {};
        const confirmationRequired = rpcError?.data?.confirmRequired === true;
        const failed = Boolean(rpcError) || structured.isError === true || toolExecution?.ok === false;
        if (confirmationRequired) {
          const confirmToken = randomBytes(24).toString('hex');
          const confirmSummary = String(rpcError.message || '需要用户确认').slice(0, 180);
          const confirmTool = String(rpcError?.data?.tool || body.params.name).slice(0, 80);
          const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
          try {
            confirmationStore.createPendingConfirmation({
              confirmToken,
              sessionId: 'mcp-unified:' + unifiedTaskId,
              userId: user.id,
              actionType: 'mcp_tool',
              targetId: confirmTool,
              summary: confirmSummary,
              preview: {
                args: toolExecution?.args || requestToolArgs,
                lang: body?.params?.lang === 'en' ? 'en' : 'zh',
              },
              ttlMs: 15 * 60_000,
            });
            recordUnifiedTaskCheckpoint({
              userId: user.id,
              taskId: unifiedTaskId,
              phase: 'mcp:waiting_confirm',
              notes: 'MCP 工具需要用户明确确认；未执行任何副作用。',
              data: { tool: confirmTool },
              nextStatus: 'waiting_confirm',
              pendingConfirm: {
                action: confirmTool,
                reason: confirmSummary,
                riskLevel: 'high',
                requestedAt: Date.now(),
              },
              incrementStep: false,
            });
            const responseBody = rpcRes as any;
            responseBody.error.data = {
              ...(responseBody.error.data || {}),
              taskId: unifiedTaskId,
              confirmToken,
              expiresAt,
              confirmationEndpoint: '/api/runtime/unified-tasks/' + unifiedTaskId + '/confirm',
            };
          } catch {
            completeOrCancelUnifiedTask({
              userId: user.id,
              taskId: unifiedTaskId,
              status: 'failed',
              error: 'mcp_confirmation_persistence_failed',
            });
            const responseBody = rpcRes as any;
            responseBody.error.data = {
              ...(responseBody.error.data || {}),
              taskId: unifiedTaskId,
              confirmationAvailable: false,
            };
          }
        } else if (failed) {
          completeOrCancelUnifiedTask({
            userId: user.id,
            taskId: unifiedTaskId,
            status: 'failed',
            error: String(rpcError?.message || toolExecution?.code || 'mcp_tool_execution_failed').slice(0, 300),
          });
        } else {
          completeOrCancelUnifiedTask({
            userId: user.id,
            taskId: unifiedTaskId,
            status: 'completed',
            result: { tool: toolExecution?.name || String(body.params.name), executed: true },
          });
        }
      } catch {
        // MCP JSON-RPC result is primary; failure to mirror the task ledger cannot change it.
      }
    }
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

  app.post('/api/runtime/unified-tasks/:id/confirm', async (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const taskId = String(req.params.id || '');
    const task = getUnifiedTaskForUser(user.id, taskId);
    if (!task) return res.status(404).json({ error: 'task_not_found' });
    if (task.channel !== 'mcp' || task.status !== 'waiting_confirm') {
      return res.status(409).json({ error: 'task_not_waiting_for_mcp_confirmation', taskStatus: task.status });
    }

    const confirmToken = typeof req.body?.confirmToken === 'string' ? req.body.confirmToken.trim() : '';
    if (!confirmToken) return res.status(400).json({ error: 'confirm_token_required' });
    const pending = confirmationStore.getPendingConfirmation(confirmToken);
    const expectedSession = 'mcp-unified:' + taskId;
    if (
      !pending ||
      pending.actionType !== 'mcp_tool' ||
      pending.sessionId !== expectedSession ||
      pending.userId !== user.id ||
      pending.targetId.length === 0
    ) {
      return res.status(404).json({ error: 'confirmation_not_found_or_not_owned' });
    }

    const decision = req.body?.decision === 'cancel' ? 'cancel' : 'confirm';
    const args = pending.preview && typeof pending.preview === 'object' &&
      pending.preview.args && typeof pending.preview.args === 'object' && !Array.isArray(pending.preview.args)
      ? pending.preview.args as Record<string, unknown>
      : null;
    if (!args) return res.status(400).json({ error: 'confirmation_payload_invalid' });

    if (decision === 'cancel') {
      const claimed = confirmationStore.claimPendingConfirmation(confirmToken, user.id, expectedSession, 'cancelled');
      if (!claimed) return res.status(409).json({ error: 'confirmation_already_processed_or_expired' });
      completeOrCancelUnifiedTask({
        userId: user.id,
        taskId,
        status: 'cancelled',
        error: 'user_cancelled_mcp_action',
      });
      return res.json({ success: true, taskId, taskStatus: 'cancelled', executed: false });
    }

    if (Date.now() > new Date(pending.expiresAt).getTime()) {
      const claimedExpired = confirmationStore.claimPendingConfirmation(confirmToken, user.id, expectedSession, 'expired');
      if (claimedExpired) {
        recordUnifiedTaskCheckpoint({
          userId: user.id,
          taskId,
          phase: 'mcp:confirm_expired',
          notes: '确认已过期，动作没有执行。',
          nextStatus: 'paused',
          incrementStep: false,
        });
      }
      return res.status(410).json({ error: 'confirmation_expired', taskStatus: 'paused' });
    }

    const claimed = confirmationStore.claimPendingConfirmation(confirmToken, user.id, expectedSession, 'confirmed');
    if (!claimed) return res.status(409).json({ error: 'confirmation_already_processed_or_expired' });

    const lang = pending.preview?.lang === 'en' ? 'en' : 'zh';
    const callBody = {
      jsonrpc: '2.0',
      id: 'confirmed-' + confirmToken.slice(0, 16),
      method: 'tools/call',
      params: { name: pending.targetId, arguments: args, lang },
    };
    const isBoss = Boolean(deps.isBoss?.(user));
    let toolExecution: { ok: boolean; code?: string } | undefined;
    const rpcRes = await handleMcpJsonRpc(callBody, {
      userId: user.id,
      isBoss,
      confirmed: true,
      executeTool: async (name, toolArgs) => {
        const result = await executeMcpTool(user, name, toolArgs, true, callBody.id, lang);
        toolExecution = {
          ok: result?.ok === true,
          code: typeof result?.code === 'string' ? result.code.slice(0, 80) : undefined,
        };
        return result || { ok: false, error: 'mcp_executor_unavailable' };
      },
    });

    const structured = rpcRes.result && typeof rpcRes.result === 'object'
      ? rpcRes.result as Record<string, unknown>
      : {};
    const failed = Boolean(rpcRes.error) || structured.isError === true || toolExecution?.ok === false;
    if (failed) {
      completeOrCancelUnifiedTask({
        userId: user.id,
        taskId,
        status: 'failed',
        error: String(rpcRes.error?.message || toolExecution?.code || 'confirmed_mcp_tool_failed').slice(0, 300),
      });
      return res.status(422).json({ success: false, taskId, taskStatus: 'failed', result: rpcRes });
    }

    completeOrCancelUnifiedTask({
      userId: user.id,
      taskId,
      status: 'completed',
      result: { tool: pending.targetId, executed: true, confirmed: true },
    });
    return res.json({ success: true, taskId, taskStatus: 'completed', result: rpcRes.result });
  });

  app.post('/api/runtime/unified-tasks/:id/resume', (req: Request, res: Response) => {
    if (!guardSwitch(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'unauthorized' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const current = getUnifiedTaskForUser(user.id, String(req.params.id || ''));
    if (!current) return res.status(404).json({ error: 'task_not_found' });
    // MCP confirmation is intentionally not resumed by a generic state-only endpoint.
    // It remains waiting until an actual server-issued confirmation executor exists.
    if (current.channel === 'mcp' && current.status === 'waiting_confirm') {
      return res.status(409).json({ error: 'mcp_confirmation_requires_approval_endpoint', task: current });
    }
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

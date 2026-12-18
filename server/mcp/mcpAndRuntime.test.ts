import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { callExternalMcpTool, handleMcpJsonRpc, listMcpTools } from './index.ts';
import {
  createOrReuseUnifiedTask,
  getUnifiedTaskForUser,
  listUnifiedTasksForUser,
  recordUnifiedTaskCheckpoint,
  resumeUnifiedTask,
} from '../agentRuntime/unifiedTaskStore.ts';
import { closeRuntimeDb } from '../agentRuntime/runtimeDb.ts';
import { registerMcpAndUnifiedRuntimeRoutes } from './routes.ts';
import { OneAiDatabase } from '../oneAi/db.ts';

test('MCP JSON-RPC lists ONE ToolRegistry tools and enforces confirmation gates on high-risk tools', async () => {
  const initRes = await handleMcpJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'initialize' },
    { userId: 'u_test' },
  );
  assert.equal((initRes.result as any)?.serverInfo?.name, 'one-autonomous-mcp');

  const tools = listMcpTools({ includeBossOnly: false });
  assert.ok(tools.length >= 10, `expected >= 10 MCP tools, got ${tools.length}`);

  const confirmTool = tools.find((t) => t.annotations.requiresConfirm);
  if (confirmTool) {
    const blocked = await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: confirmTool.name, arguments: {} },
      },
      { userId: 'u_test', confirmed: false },
    );
    // Either missing required arg (-32602) or confirmation required (-32004), never silently executed
    assert.ok(blocked.error && [-32602, -32004].includes(blocked.error.code));
  }

  const ssrf = await callExternalMcpTool({
    serverUrl: 'http://127.0.0.1:8080/mcp',
    toolName: 'ping',
  });
  assert.equal(ssrf.ok, false);
  assert.match(ssrf.error || '', /SSRF/i);
});

test('MCP tools/call invokes its supplied executor and returns the real tool result', async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const called = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 'exec_1',
      method: 'tools/call',
      params: { name: 'tool_catalog', arguments: {} },
    },
    {
      userId: 'u_test',
      executeTool: async (name, args) => {
        calls.push({ name, args });
        return { ok: true, executed: true, tool: name, marker: 'real-executor-result' };
      },
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'tool_catalog');
  assert.deepEqual(calls[0].args, {});
  assert.equal((called.result as any)?.isError, false);
  assert.equal((called.result as any)?.structuredContent?.executed, true);
  assert.equal((called.result as any)?.structuredContent?.marker, 'real-executor-result');
});

test('MCP never labels schema validation alone as successful execution', async () => {
  const noExecutor = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 'no_exec',
      method: 'tools/call',
      params: { name: 'tool_catalog', arguments: {} },
    },
    { userId: 'u_test' },
  );
  assert.equal(noExecutor.error?.code, -32005);
  assert.equal(noExecutor.error?.data?.executionStarted, false);
});

test('MCP HTTP route records high-risk confirmation state and rejects fake client approval', async () => {
  const tmpFile = path.join(os.tmpdir(), `one_mcp_confirm_${Date.now()}.db`);
  process.env.EARTH_ONE_AI_DB_FILE = tmpFile;
  closeRuntimeDb();
  const handlers = new Map<string, (req: any, res: any) => unknown>();
  const fakeApp = {
    get: (path: string, handler: (req: any, res: any) => unknown) => handlers.set(`GET ${path}`, handler),
    post: (path: string, handler: (req: any, res: any) => unknown) => handlers.set(`POST ${path}`, handler),
  };
  const confirmationDb = new OneAiDatabase(tmpFile + '.confirm.db');
  let confirmedExecutions = 0;
  registerMcpAndUnifiedRuntimeRoutes(fakeApp as any, {
    getSessionUser: () => ({ id: 'mcp_route_user' }),
    isBoss: () => false,
    confirmationStore: confirmationDb,
    executeTool: async input => {
      assert.equal(input.name, 'browser_session');
      assert.equal(input.confirmed, true);
      assert.deepEqual(input.args, { actions: [{ type: 'click', selector: '#pay' }] });
      confirmedExecutions++;
      return { ok: true, summary: 'Approved test action executed' };
    },
  });
  const handler = handlers.get('POST /api/mcp/rpc');
  assert.ok(handler);
  const response: { statusCode: number; body?: any } = { statusCode: 200 };
  const res = {
    status(code: number) { response.statusCode = code; return this; },
    json(body: unknown) { response.body = body; return this; },
  };

  await handler!(
    {
      body: {
        jsonrpc: '2.0',
        id: 'route_untrusted_confirm',
        method: 'tools/call',
        params: {
          name: 'browser_session',
          arguments: { actions: [{ type: 'click', selector: '#pay' }] },
          confirmed: true,
        },
      },
      query: {},
      headers: {},
    },
    res,
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body?.error?.code, -32004);
  assert.equal(response.body?.error?.data?.confirmRequired, true);
  assert.equal(typeof response.body?.error?.data?.confirmToken, 'string');
  assert.equal(response.body?.error?.data?.taskId, listUnifiedTasksForUser('mcp_route_user')[0]?.id);
  assert.equal(confirmedExecutions, 0);

  const tasks = listUnifiedTasksForUser('mcp_route_user');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].channel, 'mcp');
  assert.equal(tasks[0].status, 'waiting_confirm');
  assert.ok(tasks[0].pendingConfirm);

  const resumeHandler = handlers.get('POST /api/runtime/unified-tasks/:id/resume');
  assert.ok(resumeHandler);
  const resumeResponse: { statusCode: number; body?: any } = { statusCode: 200 };
  const resumeRes = {
    status(code: number) { resumeResponse.statusCode = code; return this; },
    json(body: unknown) { resumeResponse.body = body; return this; },
  };
  await resumeHandler!(
    { params: { id: tasks[0].id }, body: { approved: true }, query: {}, headers: {} },
    resumeRes,
  );
  assert.equal(resumeResponse.statusCode, 409);
  assert.equal(resumeResponse.body?.error, 'mcp_confirmation_requires_approval_endpoint');

  const confirmHandler = handlers.get('POST /api/runtime/unified-tasks/:id/confirm');
  assert.ok(confirmHandler);
  const confirmResponse: { statusCode: number; body?: any } = { statusCode: 200 };
  const confirmRes = {
    status(code: number) { confirmResponse.statusCode = code; return this; },
    json(body: unknown) { confirmResponse.body = body; return this; },
  };
  await confirmHandler!(
    {
      params: { id: tasks[0].id },
      body: { confirmToken: response.body.error.data.confirmToken, decision: 'confirm' },
      query: {},
      headers: {},
    },
    confirmRes,
  );
  assert.equal(confirmResponse.statusCode, 200);
  assert.equal(confirmResponse.body?.taskStatus, 'completed');
  assert.equal(confirmedExecutions, 1);
  assert.equal(listUnifiedTasksForUser('mcp_route_user')[0]?.status, 'completed');

  const replayResponse: { statusCode: number; body?: any } = { statusCode: 200 };
  const replayRes = {
    status(code: number) { replayResponse.statusCode = code; return this; },
    json(body: unknown) { replayResponse.body = body; return this; },
  };
  await confirmHandler!(
    {
      params: { id: tasks[0].id },
      body: { confirmToken: response.body.error.data.confirmToken, decision: 'confirm' },
      query: {},
      headers: {},
    },
    replayRes,
  );
  assert.equal(replayResponse.statusCode, 409);
  assert.equal(confirmedExecutions, 1);

  confirmationDb.close();
  closeRuntimeDb();
  try { fs.unlinkSync(tmpFile); } catch {}
  try { fs.unlinkSync(tmpFile + '.confirm.db'); } catch {}
  try { fs.unlinkSync(tmpFile + '.confirm.db-wal'); } catch {}
  try { fs.unlinkSync(tmpFile + '.confirm.db-shm'); } catch {}
  delete process.env.EARTH_ONE_AI_DB_FILE;
});

test('MCP HTTP route dispatches server tools through ONE ToolExecutor and records unified execution', async () => {
  const tmpFile = path.join(os.tmpdir(), `one_mcp_route_${Date.now()}.db`);
  process.env.EARTH_ONE_AI_DB_FILE = tmpFile;
  closeRuntimeDb();
  const handlers = new Map<string, (req: any, res: any) => unknown>();
  const fakeApp = {
    get: (path: string, handler: (req: any, res: any) => unknown) => handlers.set(`GET ${path}`, handler),
    post: (path: string, handler: (req: any, res: any) => unknown) => handlers.set(`POST ${path}`, handler),
  };
  registerMcpAndUnifiedRuntimeRoutes(fakeApp as any, {
    getSessionUser: () => ({ id: 'mcp_route_user' }),
    isBoss: () => false,
  });
  const handler = handlers.get('POST /api/mcp/rpc');
  assert.ok(handler, 'MCP RPC route should be registered');

  const response: { statusCode: number; body?: any } = { statusCode: 200 };
  const res = {
    status(code: number) { response.statusCode = code; return this; },
    json(body: unknown) { response.body = body; return this; },
  };
  await handler!(
    {
      body: {
        jsonrpc: '2.0',
        id: 'route_exec_1',
        method: 'tools/call',
        params: { name: 'tool_catalog', arguments: {} },
      },
      query: {},
      headers: { 'idempotency-key': 'mcp-http-route-once' },
    },
    res,
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.body?.error, undefined);
  const executed = response.body?.result?.structuredContent;
  assert.equal(executed?.ok, true);
  assert.ok(Array.isArray(executed?.tools), 'tool_catalog must return the real registered tool catalogue');
  assert.ok(executed.tools.length > 0);

  const unified = listUnifiedTasksForUser('mcp_route_user');
  assert.equal(unified.length, 1);
  assert.equal(unified[0].channel, 'mcp');
  assert.equal(unified[0].status, 'completed');
  assert.deepEqual(unified[0].result, { tool: 'tool_catalog', executed: true });

  const duplicateResponse: { statusCode: number; body?: any } = { statusCode: 200 };
  const duplicateRes = {
    status(code: number) { duplicateResponse.statusCode = code; return this; },
    json(body: unknown) { duplicateResponse.body = body; return this; },
  };
  await handler!(
    {
      body: {
        jsonrpc: '2.0',
        id: 'route_exec_1_retry',
        method: 'tools/call',
        params: { name: 'tool_catalog', arguments: {} },
      },
      query: {},
      headers: { 'idempotency-key': 'mcp-http-route-once' },
    },
    duplicateRes,
  );
  assert.equal(duplicateResponse.statusCode, 409);
  assert.equal(duplicateResponse.body?.error?.code, -32007);
  assert.equal(listUnifiedTasksForUser('mcp_route_user').length, 1);
  closeRuntimeDb();
  try { fs.unlinkSync(tmpFile); } catch {}
  delete process.env.EARTH_ONE_AI_DB_FILE;
});

test('Unified Task State Machine enforces idempotency, checkpoint pause/resume, and user isolation', () => {
  const tmpFile = path.join(os.tmpdir(), `one_unified_task_${Date.now()}.db`);
  process.env.EARTH_ONE_AI_DB_FILE = tmpFile;
  closeRuntimeDb();

  try {
    const first = createOrReuseUnifiedTask({
      userId: 'user_a',
      goal: 'Check quarterly figures',
      channel: 'browser',
      idempotencyKey: 'idem_001',
      maxSteps: 3,
    });
    assert.equal(first.deduplicated, false);

    const dup = createOrReuseUnifiedTask({
      userId: 'user_a',
      goal: 'Check quarterly figures',
      channel: 'browser',
      idempotencyKey: 'idem_001',
    });
    assert.equal(dup.deduplicated, true);
    assert.equal(dup.task.id, first.task.id);

    // Cross-user isolation
    assert.equal(getUnifiedTaskForUser('user_b', first.task.id), null);

    // Checkpoint into waiting_confirm
    const cp = recordUnifiedTaskCheckpoint({
      userId: 'user_a',
      taskId: first.task.id,
      phase: 'waiting_confirm',
      nextStatus: 'waiting_confirm',
      pendingConfirm: {
        action: 'submit_form',
        reason: 'Requires explicit click approval',
        riskLevel: 'high',
        requestedAt: Date.now(),
      },
    });
    assert.equal(cp.ok, true);
    assert.equal(cp.task?.status, 'waiting_confirm');
    assert.equal(cp.task?.stepsExecuted, 1);

    // Resume after approval
    const resumed = resumeUnifiedTask({
      userId: 'user_a',
      taskId: first.task.id,
      approved: true,
    });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.task?.status, 'running');
    assert.equal(resumed.task?.pendingConfirm, null);
  } finally {
    closeRuntimeDb();
    try { fs.unlinkSync(tmpFile); } catch {}
    delete process.env.EARTH_ONE_AI_DB_FILE;
  }
});

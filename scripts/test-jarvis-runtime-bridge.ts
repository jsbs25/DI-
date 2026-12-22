import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Point the Runtime DB at an isolated temporary file before importing any Runtime module.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-jarvis-runtime-'));
process.env.EARTH_ONE_AI_DB_FILE = path.join(tempDir, 'one_ai.db');

try {
  const { matchJarvisBackgroundTaskIntent } = await import('../server/ai/jarvisBackgroundTaskIntent.ts');
  const { enqueue, getTask, listTasks, cancel } = await import('../server/agentRuntime/taskQueue.ts');
  const { executeJarvisTool, getJarvisToolDeclarations } = await import('../server/ai/jarvisTools.ts');

  assert.equal(
    JSON.stringify(getJarvisToolDeclarations()).includes('"background_task"'),
    true,
    'Jarvis must advertise the shared background_task tool',
  );

  const jarvisEvents: Array<Record<string, unknown>> = [];
  const jarvisStore = { books: [] } as any;
  const bridged = await executeJarvisTool(
    'background_task',
    { action: 'enqueue', goal: '贾维斯工具集成测试', kind: 'orchestrated' },
    {
      store: jarvisStore,
      authUserId: 'jarvis-owner-a',
      memberNumber: '00001',
      subjectKey: 'jarvis-owner-a',
      explicitBackgroundIntent: true,
      isZh: true,
      sendToClient: (event) => jarvisEvents.push(event),
    },
  );
  assert.equal(bridged.ok, true);
  const unconfirmedModelCall = await executeJarvisTool(
    'background_task',
    { action: 'enqueue', goal: '模型不应静默创建任务' },
    {
      store: jarvisStore,
      authUserId: 'jarvis-owner-a',
      subjectKey: 'jarvis-owner-a',
      isZh: true,
      // No explicitBackgroundIntent: an inferred/model-generated call must keep Sentinel confirmation.
      sendToClient: () => {},
    },
  );
  assert.equal(unconfirmedModelCall.ok, false);
  assert.equal(unconfirmedModelCall.needsConfirm, true);

  const bridgedTask = bridged.task as { id: string; user_id: string; payload_json: string };
  assert.equal(bridgedTask.user_id, 'jarvis-owner-a');
  const bridgedPayload = JSON.parse(bridgedTask.payload_json) as Record<string, unknown>;
  assert.equal(bridgedPayload.memberNumber, '00001');
  assert.equal(bridgedPayload.lang, 'zh');
  assert.equal(bridgedPayload.userTier, 'free');
  assert.equal(jarvisEvents.some((event) => event.type === 'jarvis_tool_event'), true);

  const guestBridge = await executeJarvisTool(
    'background_task',
    { action: 'enqueue', goal: '不应入队' },
    {
      store: jarvisStore,
      subjectKey: 'guest',
      isZh: true,
      sendToClient: () => {},
    },
  );
  assert.equal(guestBridge.ok, false, 'background task creation requires an authenticated owner');

  const crossUserStatus = await executeJarvisTool(
    'background_task',
    { action: 'status', taskId: bridgedTask.id },
    {
      store: jarvisStore,
      authUserId: 'jarvis-owner-b',
      subjectKey: 'jarvis-owner-b',
      isZh: true,
      sendToClient: () => {},
    },
  );
  assert.equal(crossUserStatus.ok, false, 'a different owner must not inspect the task');
  assert.equal(cancel(bridgedTask.id)?.status, 'cancelled');

  const enqueueIntent = matchJarvisBackgroundTaskIntent('贾维斯，后台帮我研究一下阿拉伯语实时翻译技术');
  assert.equal(enqueueIntent?.toolName, 'background_task');
  assert.equal(enqueueIntent?.args.action, 'enqueue');
  assert.match(String(enqueueIntent?.args.goal || ''), /研究一下阿拉伯语实时翻译技术/);
  assert.equal(enqueueIntent?.args.kind, 'orchestrated');

  const listIntent = matchJarvisBackgroundTaskIntent('贾维斯，查看我的后台任务');
  assert.equal(listIntent?.args.action, 'list');

  const taskId = 'rt_testtask123';
  const statusIntent = matchJarvisBackgroundTaskIntent(`贾维斯，查一下 ${taskId} 的进度状态`);
  assert.equal(statusIntent?.args.action, 'status');
  assert.equal(statusIntent?.args.taskId, taskId);

  const cancelIntent = matchJarvisBackgroundTaskIntent(`贾维斯，取消后台任务 ${taskId}`);
  assert.equal(cancelIntent?.args.action, 'cancel');
  assert.equal(cancelIntent?.args.taskId, taskId);

  assert.equal(matchJarvisBackgroundTaskIntent('贾维斯，帮我研究一下阿拉伯语翻译技术'), null);

  const queued = enqueue({
    userId: 'jarvis-owner-a',
    title: '贾维斯后台研究任务',
    prompt: '研究阿拉伯语实时翻译技术并整理可验证的改进建议',
    kind: 'orchestrated',
  });
  assert.equal(queued.status, 'queued');
  assert.equal(getTask(queued.id)?.user_id, 'jarvis-owner-a');
  assert.equal(listTasks({ userId: 'jarvis-owner-a' }).total, 1);
  assert.equal(listTasks({ userId: 'jarvis-owner-b' }).total, 0);

  const cancelled = cancel(queued.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.equal(getTask(queued.id)?.status, 'cancelled');

  // Cancelling a running task must abort the active worker's AbortSignal, not only update SQLite.
  const { createRuntimeWorker } = await import('../server/agentRuntime/worker.ts');
  const activeTask = enqueue({ userId: 'jarvis-owner-a', title: '可中止任务', prompt: '等待取消' });
  let abortObserved = false;
  const worker = createRuntimeWorker({
    workerId: 'jarvis-cancel-test',
    concurrency: 1,
    executor: async (_task, ctx) => new Promise<{ result: unknown }>((resolve) => {
      ctx.signal.addEventListener('abort', () => {
        abortObserved = true;
        resolve({ result: { stopped: true } });
      }, { once: true });
    }),
  });
  const activeRun = worker.runOnce();
  assert.equal(worker.cancelTask(activeTask.id), true);
  await activeRun;
  assert.equal(abortObserved, true);
  assert.equal(getTask(activeTask.id)?.status, 'cancelled');

  const { closeRuntimeDb } = await import('../server/agentRuntime/runtimeDb.ts');
  closeRuntimeDb();
  console.log('Jarvis Runtime bridge checks: PASS');
} finally {
  try {
    const { closeRuntimeDb } = await import('../server/agentRuntime/runtimeDb.ts');
    closeRuntimeDb();
  } catch {}
  fs.rmSync(tempDir, { recursive: true, force: true });
}

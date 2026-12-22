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
  const { buildJarvisSystemInstruction, executeJarvisTool, getJarvisToolDeclarations } = await import('../server/ai/jarvisTools.ts');
  const queueOwner = `jarvis-queue-test-${process.pid}-${Date.now()}`;
  const queueOtherOwner = queueOwner + '-other';
  const queueWorkerOwner = queueOwner + '-worker';

  const jarvisPrompt = buildJarvisSystemInstruction({
    lang: 'zh',
    recentConversation: [
      { role: 'user', content: '公众号文章要克制、自然，使用清晰的小标题。secret:do-not-leak-this' },
      { role: 'assistant', content: '收到，后续排版沿用这个风格。' },
    ],
  });
  assert.match(jarvisPrompt, /原创智能体/);
  assert.match(jarvisPrompt, /清晰的小标题/);
  assert.doesNotMatch(jarvisPrompt, /do-not-leak-this/);
  assert.doesNotMatch(jarvisPrompt, /Tony Stark/i);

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
      authUserId: queueOwner,
      memberNumber: '00001',
      subjectKey: queueOwner,
      isZh: true,
      sendToClient: (event) => jarvisEvents.push(event),
    },
  );
  assert.equal(bridged.ok, true, `Jarvis background_task enqueue failed: ${JSON.stringify(bridged)}`);
  const bridgedTask = bridged.task as { id: string; user_id: string; payload_json: string };
  assert.equal(bridgedTask.user_id, queueOwner);
  const bridgedPayload = JSON.parse(bridgedTask.payload_json) as Record<string, unknown>;
  assert.equal(bridgedPayload.memberNumber, '00001');
  assert.equal(bridgedPayload.lang, 'zh');
  assert.equal(bridgedPayload.userTier, 'free');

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
      authUserId: queueOtherOwner,
      subjectKey: queueOtherOwner,
      isZh: true,
      sendToClient: () => {},
    },
  );
  assert.equal(crossUserStatus.ok, false, 'a different owner must not inspect the task');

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
  const persistentIntent = matchJarvisBackgroundTaskIntent('贾维斯，持续研究阿拉伯语同声传译技术，完成后通知我');
  assert.equal(persistentIntent?.toolName, 'background_task');
  assert.equal(persistentIntent?.args.action, 'enqueue');

  const queued = enqueue({
    userId: queueWorkerOwner,
    title: '贾维斯后台研究任务',
    prompt: '研究阿拉伯语实时翻译技术并整理可验证的改进建议',
    kind: 'orchestrated',
  });
  assert.equal(queued.status, 'queued');
  assert.equal(getTask(queued.id)?.user_id, queueWorkerOwner);
  assert.equal(listTasks({ userId: queueWorkerOwner }).total, 1);
  assert.equal(listTasks({ userId: queueOtherOwner }).total, 0);

  const cancelled = cancel(queued.id);
  assert.equal(cancelled?.status, 'cancelled');
  assert.equal(getTask(queued.id)?.status, 'cancelled');

  // Clean up the task created through the real Jarvis tool before testing worker claims.
  cancel(bridgedTask.id);

  // Cancelling a running task must abort the active worker's AbortSignal, not only update SQLite.
  const { createRuntimeWorker } = await import('../server/agentRuntime/worker.ts');
  const activeTask = enqueue({ userId: queueWorkerOwner, title: '可中止任务', prompt: '等待取消' });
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

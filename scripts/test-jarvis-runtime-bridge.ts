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

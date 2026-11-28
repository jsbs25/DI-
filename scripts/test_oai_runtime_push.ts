/**
 * ONE AUTONOMOUS INTELLIGENCE · Runtime 通知接 Web Push 验收。
 * 运行：npx tsx scripts/test_oai_runtime_push.ts
 *
 * 验证 worker 完成/失败通知同时走推送（注入 stub 推送函数）：
 * 1) 任务成功 → 站内通知落库 + 推送被调用（标题「任务已完成」）；
 * 2) 任务最终失败 → 站内通知落库 + 推送被调用（标题「任务没能完成」）；
 * 3) 推送抛错 → 任务状态不受影响（仍 completed）。
 * 临时 DB，stub 执行器，绝不真调模型、付费 0。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(os.tmpdir(), `oai-runtime-push-test-${Date.now()}.db`);
process.env.EARTH_ONE_AI_DB_FILE = tmpDb;
process.env.ONE_AGENT_RUNTIME = '1';

let failures = 0;
let total = 0;
function check(label: string, ok: boolean, detail = '') {
  total += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const queue = await import('../server/agentRuntime/taskQueue.ts');
const workerMod = await import('../server/agentRuntime/worker.ts');

// 1) 成功 → 通知 + 推送
{
  const pushes: Array<{ userId: string; title: string }> = [];
  const worker = workerMod.createRuntimeWorker({
    executor: async () => ({ result: { reply: 'ok' } }),
    pushNotify: async (userId, payload) => {
      pushes.push({ userId, title: payload.title });
    },
  });
  const t = queue.enqueue({ userId: 'push-u1', title: '推送成功任务', prompt: '做点事' });
  await worker.runOnce();
  await sleep(50);
  const done = queue.getTask(t.id);
  check('成功任务状态 completed', done?.status === 'succeeded', done?.status);
  const notifs = queue.listNotifications('push-u1');
  check('成功通知落库', notifs.some((n) => n.title === '任务已完成'), JSON.stringify(notifs.map((n) => n.title)));
  check(
    '成功推送被调用',
    pushes.length === 1 && pushes[0].userId === 'push-u1' && pushes[0].title === '任务已完成',
    JSON.stringify(pushes)
  );
  await worker.stop();
}

// 2) 最终失败 → 通知 + 推送
{
  const pushes: Array<{ userId: string; title: string }> = [];
  const worker = workerMod.createRuntimeWorker({
    executor: async () => {
      throw new Error('stub boom');
    },
    pushNotify: async (userId, payload) => {
      pushes.push({ userId, title: payload.title });
    },
  });
  const t = queue.enqueue({ userId: 'push-u2', title: '推送失败任务', prompt: '会失败', maxAttempts: 1 });
  await worker.runOnce();
  await sleep(50);
  const done = queue.getTask(t.id);
  check('失败任务状态 failed', done?.status === 'failed', done?.status);
  const notifs = queue.listNotifications('push-u2');
  check('失败通知落库', notifs.some((n) => n.title === '任务没能完成'), JSON.stringify(notifs.map((n) => n.title)));
  check(
    '失败推送被调用',
    pushes.length === 1 && pushes[0].title === '任务没能完成',
    JSON.stringify(pushes)
  );
  await worker.stop();
}

// 3) 推送抛错 → 任务不受影响
{
  const worker = workerMod.createRuntimeWorker({
    executor: async () => ({ result: { reply: 'ok' } }),
    pushNotify: async () => {
      throw new Error('push down');
    },
  });
  const t = queue.enqueue({ userId: 'push-u3', title: '推送抛错任务', prompt: '做点事' });
  await worker.runOnce();
  await sleep(50);
  const done = queue.getTask(t.id);
  check('推送抛错不影响任务完成', done?.status === 'succeeded', done?.status);
  await worker.stop();
}

console.log(`\n结果：${total - failures}/${total} 通过`);
if (failures > 0) process.exit(1);

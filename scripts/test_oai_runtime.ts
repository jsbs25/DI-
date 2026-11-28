/**
 * ONE AUTONOMOUS INTELLIGENCE 子任务 A 自测：One Runtime + One Scheduler。
 * 临时 DB（EARTH_ONE_AI_DB_FILE 指向 /tmp），stub 执行器，绝不真调模型、付费 0。
 * 运行：npx tsx scripts/test_oai_runtime.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(os.tmpdir(), `oai-runtime-test-${Date.now()}.db`);
process.env.EARTH_ONE_AI_DB_FILE = tmpDb;
process.env.ONE_AGENT_RUNTIME = '1';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function main(): Promise<void> {
  const runtimeDb = await import('../server/agentRuntime/runtimeDb.ts');
  const queue = await import('../server/agentRuntime/taskQueue.ts');
  const scheduler = await import('../server/agentRuntime/scheduler.ts');
  const workerMod = await import('../server/agentRuntime/worker.ts');
  const routes = await import('../server/agentRuntime/routes.ts');

  console.log('== 队列基础：enqueue → claim → complete ==');
  const t1 = queue.enqueue({ userId: 'u1', title: '测试任务', prompt: '做点事' });
  check('enqueue 返回 queued', t1.status === 'queued');
  check('enqueue 有 id', typeof t1.id === 'string' && t1.id.length > 3);
  const claimed = queue.claimNext('w-test');
  check('claim 领到任务', claimed?.id === t1.id);
  check('claim 后 running', claimed?.status === 'running');
  check('claim 后 attempts=1', claimed?.attempts === 1);
  check('claim 后有租约', !!claimed?.lease_owner && (claimed?.lease_expires_at ?? 0) > Date.now());
  check('队列空时 claim 返回 null', queue.claimNext('w-test') === null);
  check('heartbeat 续租成功', queue.heartbeat(t1.id, 'w-test') === true);
  check('heartbeat 错 worker 失败', queue.heartbeat(t1.id, 'w-other') === false);
  const done = queue.complete(t1.id, { reply: '好了' }, { workerId: 'w-test' });
  check('complete 后 succeeded', done?.status === 'succeeded');
  check('complete 写入 result', (done?.result_json || '').includes('好了'));
  check('complete 清租约', done?.lease_owner === null);
  const logs1 = queue.listLogs(t1.id);
  check('日志有入队/领取/完成', logs1.length >= 3, `logs=${logs1.length}`);

  console.log('== fail 退避重试 ==');
  const t2 = queue.enqueue({ userId: 'u1', prompt: '会失败的任务', maxAttempts: 3 });
  queue.claimNext('w-test');
  const beforeFail = Date.now();
  const fail1 = queue.fail(t2.id, '第一次失败', { workerId: 'w-test', backoffMs: 60_000 });
  check('fail 后 willRetry=true', fail1.willRetry === true);
  check('fail 后回 queued', fail1.task?.status === 'queued');
  check('fail 后 run_after 被推迟', (fail1.task?.run_after ?? 0) >= beforeFail + 59_000);
  check('fail 后清租约', fail1.task?.lease_owner === null);
  check('退避未到期 claim 不到', queue.claimNext('w-test') === null);
  // 手动把 run_after 拉回过去，继续重试直到耗尽
  runtimeDb.getRuntimeDb().prepare('UPDATE agent_runtime_tasks SET run_after = 0 WHERE id = ?').run(t2.id);
  queue.claimNext('w-test');
  const fail2 = queue.fail(t2.id, '第二次失败', { workerId: 'w-test', backoffMs: 1 });
  check('第二次 fail 仍重试', fail2.willRetry === true && fail2.task?.attempts === 2);
  runtimeDb.getRuntimeDb().prepare('UPDATE agent_runtime_tasks SET run_after = 0 WHERE id = ?').run(t2.id);
  queue.claimNext('w-test');
  const fail3 = queue.fail(t2.id, '第三次失败', { workerId: 'w-test', backoffMs: 1 });
  check('耗尽后 willRetry=false', fail3.willRetry === false);
  check('耗尽后 failed 终态', fail3.task?.status === 'failed' && fail3.task?.finished_at !== null);
  check('退避曲线 1s/2s/4s', queue.backoffMsForAttempt(1) === 1000 && queue.backoffMsForAttempt(2) === 2000 && queue.backoffMsForAttempt(3) === 4000);

  console.log('== pause / resume / cancel / retryNow ==');
  const t3 = queue.enqueue({ userId: 'u1', prompt: '暂停测试' });
  check('pause queued 成功', queue.pause(t3.id)?.status === 'paused');
  check('paused 时 claim 不到', queue.claimNext('w-test') === null);
  check('resume 成功回 queued', queue.resume(t3.id)?.status === 'queued');
  check('cancel 成功', queue.cancel(t3.id)?.status === 'cancelled');
  check('cancel 终态再 cancel 返回 null', queue.cancel(t3.id) === null);
  check('retryNow cancelled 回 queued 且 attempts 归零', (() => {
    const r = queue.retryNow(t3.id);
    return r?.status === 'queued' && r?.attempts === 0;
  })());
  check('retryNow queued 返回 null', queue.retryNow(t3.id) === null);
  queue.cancel(t3.id);

  console.log('== 租约过期 recover ==');
  const t4 = queue.enqueue({ userId: 'u1', prompt: '崩溃恢复测试' });
  const c4 = queue.claimNext('w-dead', { leaseMs: 1000 });
  check('claim 成功（短租约）', c4?.id === t4.id);
  const recovered = queue.recoverExpiredLeases(Date.now() + 5000);
  check('recover 回收 1 个', recovered === 1, `recovered=${recovered}`);
  const t4After = queue.getTask(t4.id);
  check('recover 后回 queued 且清租约', t4After?.status === 'queued' && t4After?.lease_owner === null);
  check('recover 不回收未过期', queue.recoverExpiredLeases(Date.now()) === 0);
  queue.cancel(t4.id);

  console.log('== 优先级顺序 ==');
  const low = queue.enqueue({ userId: 'u1', prompt: '低优先级', priority: 1 });
  const high = queue.enqueue({ userId: 'u1', prompt: '高优先级', priority: 10 });
  const mid = queue.enqueue({ userId: 'u1', prompt: '中优先级', priority: 5 });
  const order: string[] = [];
  for (let i = 0; i < 3; i++) {
    const c = queue.claimNext('w-prio');
    if (c) {
      order.push(c.id);
      queue.complete(c.id, { ok: true }, { workerId: 'w-prio' });
    }
  }
  check('按优先级从高到低领取', order[0] === high.id && order[1] === mid.id && order[2] === low.id, order.join(','));

  console.log('== listTasks 过滤与分页 ==');
  const listU1 = queue.listTasks({ userId: 'u1' });
  check('按用户过滤有数据', listU1.total >= 5);
  const listU2 = queue.listTasks({ userId: 'u2' });
  check('其他用户为空', listU2.total === 0);
  const listSucc = queue.listTasks({ userId: 'u1', status: 'succeeded' });
  check('按状态过滤', listSucc.tasks.every((t) => t.status === 'succeeded') && listSucc.total >= 3);
  const page1 = queue.listTasks({ userId: 'u1', limit: 2, offset: 0 });
  check('分页 limit 生效', page1.tasks.length === 2 && page1.total >= 5);

  console.log('== Worker（stub 执行器） ==');
  const okTask = queue.enqueue({ userId: 'u1', title: 'worker 成功', prompt: '成功任务' });
  const okWorker = workerMod.createRuntimeWorker({
    workerId: 'w-ok',
    concurrency: 1,
    executor: async (task, ctx) => {
      ctx.log('info', 'stub 执行中');
      ctx.heartbeat();
      return { result: { reply: `做完了：${task.prompt}` } };
    },
  });
  const ran = await okWorker.runOnce();
  check('runOnce 跑了 1 个', ran === 1, `ran=${ran}`);
  const okAfter = queue.getTask(okTask.id);
  check('worker 成功后 succeeded', okAfter?.status === 'succeeded');
  check('worker 结果已落库', (okAfter?.result_json || '').includes('做完了'));
  const notifs = queue.listNotifications('u1');
  check('完成写了通知', notifs.some((n) => n.task_id === okTask.id && n.title.includes('完成')));

  const failTask = queue.enqueue({ userId: 'u1', title: 'worker 失败', prompt: '失败任务', maxAttempts: 1 });
  const failWorker = workerMod.createRuntimeWorker({
    workerId: 'w-fail',
    concurrency: 1,
    executor: async () => {
      throw new Error('stub 故意失败');
    },
  });
  await failWorker.runOnce();
  check('worker 失败后 failed（maxAttempts=1）', queue.getTask(failTask.id)?.status === 'failed');
  check('失败写了通知', queue.listNotifications('u1').some((n) => n.task_id === failTask.id && n.title.includes('没能完成')));

  const confirmTask = queue.enqueue({ userId: 'u1', title: 'worker 确认', prompt: '要确认的任务' });
  const confirmWorker = workerMod.createRuntimeWorker({
    workerId: 'w-confirm',
    concurrency: 1,
    executor: async () => ({ result: { __waitingConfirm: true, reply: '需要确认' } }),
  });
  await confirmWorker.runOnce();
  check('confirm_required → waiting_confirm', queue.getTask(confirmTask.id)?.status === 'waiting_confirm');
  check('waiting_confirm 可 resume', queue.resume(confirmTask.id)?.status === 'queued');
  queue.cancel(confirmTask.id);

  console.log('== Scheduler：next 计算 ==');
  const now = Date.now();
  check('once 返回 at', scheduler.computeNextRun({ type: 'once', at: now + 5000 }, now) === now + 5000);
  check('interval 返回 from+everyMs', scheduler.computeNextRun({ type: 'interval', everyMs: 60_000 }, now) === now + 60_000);
  check('interval 太小返回 null', scheduler.computeNextRun({ type: 'interval', everyMs: 10 }, now) === null);
  const everyMinute = scheduler.computeNextRun({ type: 'cron', expr: '* * * * *' }, now);
  check('cron 每分钟：下一个整分钟', everyMinute !== null && everyMinute > now && everyMinute - now <= 60_000);
  // 固定时刻验证：2026-11-28 是周六；用本地时间构造
  const base = new Date(2026, 10, 28, 10, 30, 0).getTime(); // 2026-11-28 10:30 本地
  const daily9 = scheduler.computeNextRun({ type: 'cron', expr: '0 9 * * *' }, base);
  const daily9Date = daily9 ? new Date(daily9) : null;
  check('cron 每天9点：次日 09:00', !!daily9Date && daily9Date.getHours() === 9 && daily9Date.getMinutes() === 0 && daily9Date.getDate() === 29, daily9Date?.toString());
  const step15 = scheduler.computeNextRun({ type: 'cron', expr: '*/15 * * * *' }, base);
  const step15Date = step15 ? new Date(step15) : null;
  check('cron */15：10:45', !!step15Date && step15Date.getHours() === 10 && step15Date.getMinutes() === 45, step15Date?.toString());
  const range = scheduler.computeNextRun({ type: 'cron', expr: '0 9-17 * * *' }, base);
  const rangeDate = range ? new Date(range) : null;
  check('cron 范围 9-17：11:00', !!rangeDate && rangeDate.getHours() === 11 && rangeDate.getMinutes() === 0, rangeDate?.toString());
  const listCron = scheduler.computeNextRun({ type: 'cron', expr: '0,30 12 * * *' }, base);
  const listDate = listCron ? new Date(listCron) : null;
  check('cron 列表：12:00', !!listDate && listDate.getHours() === 12 && listDate.getMinutes() === 0, listDate?.toString());
  const badCron = scheduler.computeNextRun({ type: 'cron', expr: '不是 cron' }, base);
  check('cron 非法返回 null', badCron === null);

  console.log('== Scheduler：tick 建任务 ==');
  const schOnce = scheduler.createSchedule({
    userId: 'u1',
    name: '一次性测试',
    kind: 'once',
    spec: { at: now - 1000 },
    taskTemplate: { title: '定时一次性', prompt: '到点做的事' },
  });
  const schInterval = scheduler.createSchedule({
    userId: 'u1',
    name: '间隔测试',
    kind: 'interval',
    spec: { everyMs: 60_000 },
    taskTemplate: { prompt: '每分钟做的事' },
    now: now - 120_000, // 让 next_run_at 落在过去
  });
  const tickRes = scheduler.schedulerTick(now);
  check('tick 触发 2 个计划', tickRes.firedScheduleIds.length === 2, JSON.stringify(tickRes));
  check('tick 建了 2 个任务', tickRes.enqueuedTaskIds.length === 2);
  const onceAfter = scheduler.getSchedule(schOnce.id);
  check('once 触发后停用', onceAfter?.enabled === 0 && onceAfter?.next_run_at === null && onceAfter?.last_run_at !== null);
  const intervalAfter = scheduler.getSchedule(schInterval.id);
  check('interval 触发后推进 next', (intervalAfter?.next_run_at ?? 0) > now && intervalAfter?.last_run_at === now);
  const tickTask = queue.getTask(tickRes.enqueuedTaskIds[0]);
  check('tick 任务带 scheduleId', (tickTask?.payload_json || '').includes('scheduleId'));
  const tickAgain = scheduler.schedulerTick(now);
  check('未到期 tick 不重复建', tickAgain.enqueuedTaskIds.length === 0);
  for (const id of tickRes.enqueuedTaskIds) queue.cancel(id);
  scheduler.deleteSchedule(schInterval.id);
  scheduler.deleteSchedule(schOnce.id);

  console.log('== 路由：隔离与开关（express + fetch） ==');
  const express = (await import('express')).default;
  const app = express();
  app.use(express.json());
  routes.registerAgentRuntimeRoutes(app, {
    getSessionUser: (req) => {
      const uid = req.header('x-test-user');
      return uid ? { id: uid } : null;
    },
    isBoss: (req) => req.header('x-test-user') === 'boss',
  });
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const call = async (method: string, p: string, user?: string, body?: unknown) => {
    const resp = await fetch(`${baseUrl}${p}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(user ? { 'x-test-user': user } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: resp.status, json };
  };

  const unauth = await call('GET', '/api/agent-runtime/tasks');
  check('未登录 401', unauth.status === 401, `status=${unauth.status}`);

  const created = await call('POST', '/api/agent-runtime/tasks', 'alice', { title: '路由任务', prompt: '通过路由建的任务' });
  check('POST 建任务 201', created.status === 201, `status=${created.status}`);
  const aliceTaskId = (created.json.task as { id: string }).id;

  const bobGet = await call('GET', `/api/agent-runtime/tasks/${aliceTaskId}`, 'bob');
  check('跨用户 GET 404', bobGet.status === 404, `status=${bobGet.status}`);
  const bobPause = await call('POST', `/api/agent-runtime/tasks/${aliceTaskId}/pause`, 'bob', {});
  check('跨用户 pause 404', bobPause.status === 404);
  const bossGet = await call('GET', `/api/agent-runtime/tasks/${aliceTaskId}`, 'boss');
  check('Boss 可看全部', bossGet.status === 200);
  const aliceGet = await call('GET', `/api/agent-runtime/tasks/${aliceTaskId}`, 'alice');
  check('本人 GET 200 且带 logs', aliceGet.status === 200 && Array.isArray(aliceGet.json.logs));

  const aliceList = await call('GET', '/api/agent-runtime/tasks', 'alice');
  check('列表只见自己的', (aliceList.json.tasks as Array<{ userId: string }>).every((t) => t.userId === 'alice'));
  const paused = await call('POST', `/api/agent-runtime/tasks/${aliceTaskId}/pause`, 'alice', {});
  check('pause 200', paused.status === 200 && (paused.json.task as { status: string }).status === 'paused');
  const resumed = await call('POST', `/api/agent-runtime/tasks/${aliceTaskId}/resume`, 'alice', {});
  check('resume 200', resumed.status === 200 && (resumed.json.task as { status: string }).status === 'queued');
  const cancelled = await call('POST', `/api/agent-runtime/tasks/${aliceTaskId}/cancel`, 'alice', {});
  check('cancel 200', cancelled.status === 200 && (cancelled.json.task as { status: string }).status === 'cancelled');
  const retry = await call('POST', `/api/agent-runtime/tasks/${aliceTaskId}/retry`, 'alice', {});
  check('retry 200', retry.status === 200 && (retry.json.task as { status: string }).status === 'queued');
  const badCreate = await call('POST', '/api/agent-runtime/tasks', 'alice', { prompt: '' });
  check('空 prompt 400', badCreate.status === 400);

  const schCreated = await call('POST', '/api/agent-runtime/schedules', 'alice', {
    name: '路由计划',
    kind: 'cron',
    spec: { expr: '0 9 * * *' },
    taskTemplate: { prompt: '每天九点做的事' },
  });
  check('POST 建计划 201', schCreated.status === 201, `status=${schCreated.status} ${JSON.stringify(schCreated.json)}`);
  const schId = (schCreated.json.schedule as { id: string }).id;
  const bobDel = await call('DELETE', `/api/agent-runtime/schedules/${schId}`, 'bob');
  check('跨用户删计划 404', bobDel.status === 404);
  const aliceDel = await call('DELETE', `/api/agent-runtime/schedules/${schId}`, 'alice');
  check('本人删计划 200', aliceDel.status === 200);
  const badSch = await call('POST', '/api/agent-runtime/schedules', 'alice', {
    kind: 'cron',
    spec: { expr: '乱写' },
    taskTemplate: { prompt: 'x' },
  });
  check('非法 cron 400', badSch.status === 400);

  const health = await call('GET', '/api/agent-runtime/health', 'alice');
  check('health 200 且有队列深度', health.status === 200 && typeof (health.json.queue as Record<string, unknown>)?.queued === 'number');

  // 通知接口
  queue.createNotification({ userId: 'alice', taskId: aliceTaskId, title: '测试通知', body: '内容' });
  const notifList = await call('GET', '/api/agent-runtime/notifications', 'alice');
  const firstNotif = (notifList.json.notifications as Array<{ id: string }>)[0];
  check('通知列表有数据', !!firstNotif);
  const markRead = await call('POST', `/api/agent-runtime/notifications/${firstNotif.id}/read`, 'alice', {});
  check('标记已读 200', markRead.status === 200);
  const bobRead = await call('POST', `/api/agent-runtime/notifications/${firstNotif.id}/read`, 'bob', {});
  check('跨用户标已读 404', bobRead.status === 404);

  // 开关关：全部 404 disabled
  process.env.ONE_AGENT_RUNTIME = '0';
  const disabled = await call('GET', '/api/agent-runtime/tasks', 'alice');
  check('开关关返回 404 disabled', disabled.status === 404 && disabled.json.error === 'disabled', JSON.stringify(disabled));
  const disabledPost = await call('POST', '/api/agent-runtime/tasks', 'alice', { prompt: 'x' });
  check('开关关 POST 也 404', disabledPost.status === 404 && disabledPost.json.error === 'disabled');
  process.env.ONE_AGENT_RUNTIME = '1';

  await new Promise<void>((resolve) => server.close(() => resolve()));

  console.log('== startAgentRuntime 开关行为 ==');
  const indexMod = await import('../server/agentRuntime/index.ts');
  process.env.ONE_AGENT_RUNTIME = '0';
  const stopOff = indexMod.startAgentRuntime({ executor: async () => ({ result: {} }) });
  check('开关关 start 不建句柄', indexMod.getActiveRuntimeHandles() === null);
  await stopOff();
  process.env.ONE_AGENT_RUNTIME = '1';
  const stopOn = indexMod.startAgentRuntime({
    executor: async () => ({ result: { ok: true } }),
    pollMs: 60_000,
    schedulerMs: 60_000,
  });
  check('开关开 start 建句柄', indexMod.getActiveRuntimeHandles() !== null);
  await stopOn();
  check('stop 后句柄清空', indexMod.getActiveRuntimeHandles() === null);

  runtimeDb.closeRuntimeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(tmpDb + suffix);
    } catch {}
  }

  console.log(`\nPASS 汇总：通过 ${passed}，失败 ${failed}`);
  if (failures.length) {
    console.log('失败明细：');
    for (const f of failures) console.log(`  - ${f}`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('测试运行异常：', err);
  process.exit(2);
});

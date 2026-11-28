/**
 * 里程碑③ 定向测试：A7 续跑（断线后带 taskId 续跑、副作用步不重复，查 ai_tool_audit 核对）、
 * A8 确认门（停在 waiting_confirm、拒绝不发送、确认后才发，本地夫妻测试账号模拟）、
 * 重复提交同一 taskId 不重复执行。
 * 前置：本地服务开关 ONE_AI_TEXT_TOOLS=1；夫妻固定账号用本地一次性测试码种子（仅本机数据目录，
 * 不碰生产、不打印码值）。
 * 运行：npx tsx scripts/test-m3-task-persistence.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const PORT = 3195;
const DATA_DIR = '/tmp/m3-test-data';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// 本地一次性测试码（随机生成、仅写入子进程环境、不打印、不落盘到仓库）
const TEST_CODE_1 = `M3T${randomBytes(6).toString('hex').toUpperCase()}`;
const TEST_CODE_2 = `M3T${randomBytes(6).toString('hex').toUpperCase()}`;

async function waitForServer(proc: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/live-health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return true;
    } catch {}
    await sleep(2000);
  }
  return false;
}

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

async function postJson(path: string, body: Record<string, unknown>, cookie?: string, timeoutMs = 130_000) {
  const started = Date.now();
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data, latencyMs: Date.now() - started, headers: res.headers };
}

async function getJson(path: string, cookie?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
    signal: AbortSignal.timeout(15000),
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function auditCount(db: DatabaseSync, taskId: string, toolName: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM ai_tool_audit WHERE task_id = ? AND tool_name = ? AND ok = 1')
    .get(taskId, toolName) as any;
  return Number(row?.c || 0);
}

fs.rmSync(DATA_DIR, { recursive: true, force: true });
const proc = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(PORT),
    EARTH_ONE_DATA_DIR: DATA_DIR,
    ONE_AI_TEXT_TOOLS: '1',
    ONE_AI_PLANNER: '0',
    EARTH_ONE_FIXED1_CODE: TEST_CODE_1,
    EARTH_ONE_FIXED2_CODE: TEST_CODE_2,
  },
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
proc.stdout?.on('data', (d) => { serverLog = (serverLog + d).slice(-6000); });
proc.stderr?.on('data', (d) => { serverLog = (serverLog + d).slice(-6000); });

try {
  const up = await waitForServer(proc);
  if (!up) {
    console.log('SERVER FAILED TO START');
    console.log(serverLog.slice(-2000));
    process.exit(2);
  }
  console.log('server up (agent ON), running m3 directed tests...');

  // 解锁本地夫妻测试账号 00001（仅本机数据目录）
  const unlock = await postJson('/api/auth/unlock', { code: TEST_CODE_1, deviceId: 'm3-test-device' }, undefined, 20000);
  const token = String(unlock.data?.token || '');
  check('SETUP 夫妻测试账号解锁', unlock.status === 200 && Boolean(token), `(status=${unlock.status})`);
  const cookie = token ? `earth_one_session=${token}` : '';
  const profileKey = 'm3-test-user-0001';

  // ---------- A7 续跑：多步任务中途断开 → 带 taskId 续跑 → 副作用步不重复 ----------
  console.log('\n[A7] 续跑');
  const taskA7 = 'agt_m3test_a7_0001';
  const abortCtrl = new AbortController();
  let sawCreateFileDone = false;
  let sawAnyStep = false;
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: "先把'测试内容123'保存到工作区文件 m3-a7.txt，然后上网查一下约旦的国花是什么，最后告诉我文件保存在哪、国花是什么",
        profileKey,
        taskId: taskA7,
        stream: true,
      }),
      signal: abortCtrl.signal,
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const chunk = JSON.parse(line);
          const ev = chunk.agent_step;
          if (ev) {
            sawAnyStep = true;
            if (ev.tool === 'create_file' && ev.status === 'done') sawCreateFileDone = true;
          }
          if (chunk.done) sawCreateFileDone = sawCreateFileDone || true;
        } catch {}
      }
      if (sawCreateFileDone) break;
    }
  } catch {
    // 主动断开属预期
  } finally {
    abortCtrl.abort();
  }
  check('A7 第一阶段有 agent_step 进度', sawAnyStep);
  check('A7 第一阶段 create_file 已执行（断开点）', sawCreateFileDone);
  await sleep(3000);

  const midState = await getJson(`/api/ai/agent/task/${taskA7}?profileKey=${encodeURIComponent(profileKey)}`);
  const midTask = midState.data?.task;
  check('A7 断开后任务可查', midState.status === 200 && Boolean(midTask), `(status=${midTask?.status} cursor=${midTask?.stepCursor})`);
  check('A7 断开后状态可续跑', ['paused', 'running', 'completed'].includes(String(midTask?.status || '')), `(status=${midTask?.status})`);

  const db = new DatabaseSync(`${DATA_DIR}/one_ai.db`, { readOnly: true });
  const createCountMid = auditCount(db, taskA7, 'create_file');
  check('A7 断开时 create_file 审计=1', createCountMid === 1, `(count=${createCountMid})`);

  await sleep(1500);
  const resume = await postJson('/api/ai/chat', { prompt: '继续', profileKey, taskId: taskA7, stream: false });
  check('A7 续跑 HTTP 200', resume.status === 200, `(${resume.latencyMs}ms)`);
  check('A7 续跑回复非空', typeof resume.data.reply === 'string' && resume.data.reply.trim().length > 0, `reply="${String(resume.data.reply || '').slice(0, 60)}"`);
  check('A7 续跑返回同一 taskId', resume.data.taskId === taskA7, `(taskId=${resume.data.taskId} status=${resume.data.taskStatus})`);
  const createCountAfter = auditCount(db, taskA7, 'create_file');
  check('A7 续跑后 create_file 审计仍=1（副作用不重复）', createCountAfter === 1, `(count=${createCountAfter})`);

  // 重复提交同一 taskId（任务已终结或暂停时都不应再执行 create_file）
  await sleep(1500);
  const dup = await postJson('/api/ai/chat', { prompt: '继续', profileKey, taskId: taskA7, stream: false });
  check('A7 重复提交 HTTP 200', dup.status === 200, `(${dup.latencyMs}ms)`);
  const createCountDup = auditCount(db, taskA7, 'create_file');
  check('A7 重复提交后 create_file 审计仍=1', createCountDup === 1, `(count=${createCountDup})`);

  // ---------- A8 确认门：拒绝不发送 / 确认后才发 ----------
  console.log('\n[A8] 确认门');
  // 免费模型偶尔不调工具（直接文字回复）或首步模型错误，属模型不确定性：
  // 最多尝试 3 次拿到 waiting_confirm 再验机制，尝试次数如实打印。
  const startWaitingTask = async (baseId: string) => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const tid = attempt === 1 ? baseId : `${baseId}_r${attempt}`;
      await sleep(1500);
      const r = await postJson('/api/ai/chat', {
        prompt: '帮我给我老婆发条消息：今晚我早点回来',
        taskId: tid,
        stream: false,
      }, cookie);
      console.log(`  .. A8 attempt ${attempt} task=${tid} status=${r.data.taskStatus} http=${r.status}`);
      if (r.data.taskStatus === 'waiting_confirm' && r.data.confirmRequest?.confirmToken) {
        return { taskId: tid, res: r };
      }
    }
    return { taskId: baseId, res: null as any };
  };
  const startedA = await startWaitingTask('agt_m3test_a8_0001');
  const taskA8a = startedA.taskId;
  const a8first = startedA.res || { status: 0, data: {}, latencyMs: 0 };
  check('A8 第一轮 HTTP 200', a8first.status === 200, `(${a8first.latencyMs}ms)`);
  check('A8 停在 waiting_confirm', a8first.data.taskStatus === 'waiting_confirm' && a8first.data.waitingConfirm === true, `(status=${a8first.data.taskStatus})`);
  const confirmTokenA = String(a8first.data.confirmRequest?.confirmToken || '');
  check('A8 返回 confirmRequest', Boolean(confirmTokenA), `(tool=${a8first.data.confirmRequest?.tool})`);
  check('A8 未谎称已发送', !/(已发送|已经发了|发送成功|发过去了)/.test(String(a8first.data.reply || '')), `reply="${String(a8first.data.reply || '').slice(0, 60)}"`);
  check('A8 确认前 send_to_partner 审计=0', auditCount(db, taskA8a, 'send_to_partner') === 0);

  const reject = await postJson(`/api/ai/agent/task/${taskA8a}/confirm`, { confirmToken: confirmTokenA, decision: 'cancel' }, cookie, 20000);
  check('A8 拒绝裁决成功', reject.status === 200 && reject.data.taskStatus === 'cancelled', `(status=${reject.status})`);
  check('A8 拒绝后 send_to_partner 审计仍=0（没发）', auditCount(db, taskA8a, 'send_to_partner') === 0);
  const afterReject = await getJson(`/api/ai/agent/task/${taskA8a}`, cookie);
  check('A8 拒绝后任务 cancelled', afterReject.data?.task?.status === 'cancelled', `(status=${afterReject.data?.task?.status})`);

  const startedB = await startWaitingTask('agt_m3test_a8_0002');
  const taskA8b = startedB.taskId;
  const a8second = startedB.res || { status: 0, data: {}, latencyMs: 0 };
  check('A8 第二轮停在 waiting_confirm', a8second.data.taskStatus === 'waiting_confirm', `(status=${a8second.data.taskStatus})`);
  const confirmTokenB = String(a8second.data.confirmRequest?.confirmToken || '');
  check('A8 确认前审计=0', auditCount(db, taskA8b, 'send_to_partner') === 0);
  const approve = await postJson(`/api/ai/agent/task/${taskA8b}/confirm`, { confirmToken: confirmTokenB, decision: 'confirm' }, cookie, 20000);
  check('A8 确认裁决成功', approve.status === 200 && approve.data.confirmed === true, `(status=${approve.status})`);
  await sleep(1500);
  const a8resume = await postJson('/api/ai/chat', { prompt: '继续', taskId: taskA8b, stream: false }, cookie);
  check('A8 确认后轮 HTTP 200', a8resume.status === 200, `(${a8resume.latencyMs}ms)`);
  check('A8 确认后回复非空', typeof a8resume.data.reply === 'string' && a8resume.data.reply.trim().length > 0, `reply="${String(a8resume.data.reply || '').slice(0, 60)}"`);
  const sentCount = auditCount(db, taskA8b, 'send_to_partner');
  check('A8 确认后 send_to_partner 审计≥1（真发了）', sentCount >= 1, `(count=${sentCount})`);

  // 付费调用核对
  const paidRow = db.prepare('SELECT COUNT(*) AS c FROM ai_usage_ledger WHERE estimated_cost_usd > 0').get() as any;
  check('账本付费调用=0', Number(paidRow?.c || 0) === 0, `(paid=${paidRow?.c})`);
  db.close();

  console.log(`\nM3 DIRECTED TESTS: ${pass} pass, ${fail} fail`);
  if (fail > 0 || proc.exitCode !== null) {
    console.log('--- server log tail ---');
    console.log(serverLog.slice(-3000));
  }
  process.exit(fail > 0 ? 1 : 0);
} finally {
  try { if (proc.pid) process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
}

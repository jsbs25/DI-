/**
 * 里程碑④ 回滚演练：
 * 阶段1 开关全关（TEXT_TOOLS/PLANNER/ERROR_RECOVERY/VERIFIER=0）抽 3 场景验证旧链路不变；
 * 阶段2 引擎开但纠错/验证关（TEXT_TOOLS=1, ERROR_RECOVERY=0, VERIFIER=0）：
 *       工具任务照常完成且审计里没有 recovery: 记录（失败即现状收尾）。
 * 运行：npx tsx scripts/rollback-drill-m4.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const QUOTA_ENV = {
  ONE_AI_GUEST_DAILY_REQUESTS: '100000',
  ONE_AI_GUEST_DAILY_TOKENS: '100000000',
  ONE_AI_GUEST_RPM: '1000',
};

function startServer(port: number, dataDir: string, env: Record<string, string>) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const proc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: { ...process.env, ...QUOTA_ENV, PORT: String(port), EARTH_ONE_DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout?.on('data', (d) => { log = (log + d).slice(-4000); });
  proc.stderr?.on('data', (d) => { log = (log + d).slice(-4000); });
  return { proc, getLog: () => log };
}

async function waitForServer(port: number, proc: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/ai/live-health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return true;
    } catch {}
    await sleep(2000);
  }
  return false;
}

function killServer(proc: ChildProcess) {
  try { if (proc.pid) process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
}

async function post(port: number, path: string, body: Record<string, unknown>, timeoutMs = 120_000) {
  const started = Date.now();
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data, latencyMs: Date.now() - started };
}

// ---------- 阶段1：全关 ----------
const PORT1 = 3199;
const DIR1 = '/tmp/m4-drill-data-off';
const s1 = startServer(PORT1, DIR1, {
  ONE_AI_TEXT_TOOLS: '0',
  ONE_AI_PLANNER: '0',
  ONE_AI_ERROR_RECOVERY: '0',
  ONE_AI_VERIFIER: '0',
});
try {
  if (!(await waitForServer(PORT1, s1.proc))) { console.log('SERVER OFF FAILED'); console.log(s1.getLog().slice(-1500)); process.exit(2); }
  console.log('phase1 server up (ALL OFF)...');
  const c1 = await post(PORT1, '/api/ai/chat', { prompt: '你好，今天心情不错', profileKey: 'drill-m4-user-01', taskId: 'agt_drillm4_0001', stream: false });
  check('S1 闲聊 HTTP 200', c1.status === 200, `(${c1.latencyMs}ms)`);
  check('S1 回复非空', typeof c1.data.reply === 'string' && c1.data.reply.trim().length > 0);
  check('S1 未走新引擎', !('agentSteps' in c1.data) && !('taskStatus' in c1.data));
  const c2 = await post(PORT1, '/api/ai/chat', { prompt: '帮我查一下约旦的国花是什么，并给出来源', profileKey: 'drill-m4-user-01', stream: false });
  check('S2 查资料 HTTP 200', c2.status === 200, `(${c2.latencyMs}ms)`);
  check('S2 回复非空', typeof c2.data.reply === 'string' && c2.data.reply.trim().length > 0);
  check('S2 未走新引擎', !('agentSteps' in c2.data) && !('taskStatus' in c2.data));
  check('S2 旧链路字段在位', 'researchSources' in c2.data && 'sessionId' in c2.data);
  const c3 = await post(PORT1, '/api/ai/companion-turn', { prompt: '放一首歌', profileKey: 'drill-m4-user-01', lang: 'zh' });
  check('S3 放歌 HTTP 200', c3.status === 200, `(${c3.latencyMs}ms)`);
  const toolNames = Array.isArray(c3.data.toolCalls) ? c3.data.toolCalls.map((t: any) => t.name) : [];
  check('S3 确定性工具在位', toolNames.includes('control_music_player'), `tools=${toolNames.join(',') || '(none)'}`);
} finally {
  killServer(s1.proc);
}

// ---------- 阶段2：引擎开、纠错/验证关 ----------
const PORT2 = 3200;
const DIR2 = '/tmp/m4-drill-data-eng';
const s2 = startServer(PORT2, DIR2, {
  ONE_AI_TEXT_TOOLS: '1',
  ONE_AI_PLANNER: '0',
  ONE_AI_ERROR_RECOVERY: '0',
  ONE_AI_VERIFIER: '0',
});
try {
  if (!(await waitForServer(PORT2, s2.proc))) { console.log('SERVER ENG FAILED'); console.log(s2.getLog().slice(-1500)); process.exit(2); }
  console.log('\nphase2 server up (engine ON, recovery/verifier OFF)...');
  const tid = 'agt_drillm4_eng1';
  const r = await post(PORT2, '/api/ai/chat', { prompt: '帮我查一下约旦的国花是什么，并给出来源', profileKey: 'drill-m4-user-02', taskId: tid, stream: false }, 150_000);
  check('E1 工具任务 HTTP 200', r.status === 200, `(${r.latencyMs}ms)`);
  check('E1 回复非空', typeof r.data.reply === 'string' && r.data.reply.trim().length > 0, `reply="${String(r.data.reply || '').slice(0, 50)}"`);
  const db = new DatabaseSync(`${DIR2}/one_ai.db`, { readOnly: true });
  const rec = db.prepare("SELECT COUNT(*) AS c FROM ai_tool_audit WHERE task_id = ? AND error_code LIKE 'recovery:%'").get(tid) as any;
  check('E1 无纠错审计（关=现状行为）', Number(rec?.c || 0) === 0, `(recoveryRows=${rec?.c})`);
  const row = db.prepare('SELECT result_json FROM agent_task_sessions WHERE session_id = ?').get(tid) as any;
  let verification: any = null;
  try { verification = JSON.parse(String(row?.result_json || '{}'))?.verification; } catch {}
  check('E1 确定性验证结论仍落盘（随引擎走）', Boolean(verification && Array.isArray(verification.checks)), `(checks=${verification?.checks?.length ?? 'none'})`);
  check('E1 无模型自检（VERIFIER 关）', !verification?.modelCheck);
  db.close();
} finally {
  killServer(s2.proc);
}

console.log(`\nROLLBACK DRILL M4: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);

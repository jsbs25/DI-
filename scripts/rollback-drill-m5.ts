/**
 * 里程碑⑤ 回滚演练：
 * 阶段1 开关全关（TEXT_TOOLS/PLANNER/ERROR_RECOVERY/VERIFIER/TEACHER_DISTILL=0）抽 3 场景验证旧链路不变；
 * 阶段2 引擎开但 TEACHER_DISTILL 关：深度题无双答、知识表无写入、注入停止（回复不含知识段标记由纯测覆盖，
 *        这里查 DB 无 dualAnswer + 知识表为空）。
 * 运行：npx tsx scripts/rollback-drill-m5.ts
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
const PORT1 = 3214;
const DIR1 = '/tmp/m5-drill-data-off';
const s1 = startServer(PORT1, DIR1, {
  ONE_AI_TEXT_TOOLS: '0',
  ONE_AI_PLANNER: '0',
  ONE_AI_ERROR_RECOVERY: '0',
  ONE_AI_VERIFIER: '0',
  ONE_AI_TEACHER_DISTILL: '0',
});
try {
  if (!(await waitForServer(PORT1, s1.proc))) { console.log('SERVER OFF FAILED'); console.log(s1.getLog().slice(-1500)); process.exit(2); }
  console.log('phase1 server up (ALL OFF)...');
  const c1 = await post(PORT1, '/api/ai/chat', { prompt: '你好，今天心情不错', profileKey: 'drill-m5-user-01', taskId: 'agt_drillm5_0001', stream: false });
  check('S1 闲聊 HTTP 200', c1.status === 200, `(${c1.latencyMs}ms)`);
  check('S1 回复非空', typeof c1.data.reply === 'string' && c1.data.reply.trim().length > 0);
  check('S1 未走新引擎', !('agentSteps' in c1.data) && !('taskStatus' in c1.data) && !('dualAnswer' in c1.data));
  const c2 = await post(PORT1, '/api/ai/chat', { prompt: '帮我查一下约旦的国花是什么，并给出来源', profileKey: 'drill-m5-user-01', stream: false });
  check('S2 查资料 HTTP 200', c2.status === 200, `(${c2.latencyMs}ms)`);
  check('S2 回复非空', typeof c2.data.reply === 'string' && c2.data.reply.trim().length > 0);
  check('S2 未走新引擎', !('agentSteps' in c2.data) && !('taskStatus' in c2.data) && !('dualAnswer' in c2.data));
  check('S2 旧链路字段在位', 'researchSources' in c2.data && 'sessionId' in c2.data);
  const c3 = await post(PORT1, '/api/ai/companion-turn', { prompt: '放一首歌', profileKey: 'drill-m5-user-01', lang: 'zh' });
  check('S3 放歌 HTTP 200', c3.status === 200, `(${c3.latencyMs}ms)`);
  const toolNames = Array.isArray(c3.data.toolCalls) ? c3.data.toolCalls.map((t: any) => t.name) : [];
  check('S3 确定性工具在位', toolNames.includes('control_music_player'), `tools=${toolNames.join(',') || '(none)'}`);
  check('S3 新工具不出现', !toolNames.includes('github_read') && !toolNames.includes('workspace_files'));
} finally {
  killServer(s1.proc);
}

// ---------- 阶段2：引擎开、TEACHER_DISTILL 关 ----------
const PORT2 = 3215;
const DIR2 = '/tmp/m5-drill-data-eng';
const s2 = startServer(PORT2, DIR2, {
  ONE_AI_TEXT_TOOLS: '1',
  ONE_AI_PLANNER: '0',
  ONE_AI_ERROR_RECOVERY: '1',
  ONE_AI_VERIFIER: '1',
  ONE_AI_TEACHER_DISTILL: '0',
});
try {
  if (!(await waitForServer(PORT2, s2.proc))) { console.log('SERVER ENG FAILED'); console.log(s2.getLog().slice(-1500)); process.exit(2); }
  console.log('\nphase2 server up (engine ON, TEACHER_DISTILL OFF)...');
  const tid = 'agt_drillm5_eng1';
  const r = await post(PORT2, '/api/ai/chat', { prompt: '深度分析一下：学习阿拉伯语对在约旦生活有什么帮助？请分点说明', profileKey: 'drill-m5-user-02', taskId: tid, stream: false }, 180_000);
  check('E1 深度题 HTTP 200', r.status === 200, `(${r.latencyMs}ms)`);
  check('E1 回复非空', typeof r.data.reply === 'string' && r.data.reply.trim().length > 0, `reply="${String(r.data.reply || '').slice(0, 50)}"`);
  check('E1 响应无双答字段', !('dualAnswer' in r.data));
  const db = new DatabaseSync(`${DIR2}/one_ai.db`, { readOnly: true });
  const row = db.prepare('SELECT result_json FROM agent_task_sessions WHERE session_id = ?').get(tid) as any;
  let dual: any = 'missing-row';
  try { dual = JSON.parse(String(row?.result_json || '{}'))?.dualAnswer; } catch {}
  check('E1 任务记录无双答', !dual, `(dual=${JSON.stringify(dual || null)})`);
  const know = db.prepare('SELECT COUNT(*) AS c FROM ai_knowledge_entries').get() as any;
  check('E1 知识表无写入（只读不写）', Number(know?.c || 0) === 0, `rows=${know?.c}`);
  const ghAudit = db.prepare("SELECT COUNT(*) AS c FROM ai_tool_audit WHERE tool_name IN ('github_read','workspace_files','memory_search')").get() as any;
  check('E1 新工具未被调用（清单已过滤）', Number(ghAudit?.c || 0) === 0, `rows=${ghAudit?.c}`);
  db.close();
} finally {
  killServer(s2.proc);
}

console.log(`\nROLLBACK DRILL M5: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);

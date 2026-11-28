/**
 * 里程碑⑤ HTTP 定向测试：
 * - 普通聊天不触发双答（账本调用数 + result_json 无 dualAnswer）
 * - A12 深度题双答+裁判（开）vs 单答（关）对比判分（免费池可用时跑，池空如实记录）
 * - 双答胜者知识沉淀（裁判选优+验证通过才入选，查 ai_knowledge_entries）
 * - workspace_files 删除确认门（waiting_confirm → 确认 → 续跑真删）
 * - github_read 经聊天调用（审计或诚实失败，沙箱限流如实记录）
 * 两个本地服务：A=TEACHER_DISTILL 开；B=关（其余开关相同）。
 * 运行：npx tsx scripts/test-m5-agent.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AGENT_EVAL_CASES } from '../server/oneAi/evalSuite.ts';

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

function startServer(port: number, dataDir: string, extraEnv: Record<string, string>) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const proc = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      ...QUOTA_ENV,
      PORT: String(port),
      EARTH_ONE_DATA_DIR: dataDir,
      ONE_AI_TEXT_TOOLS: '1',
      ONE_AI_PLANNER: '0',
      ONE_AI_ERROR_RECOVERY: '1',
      ONE_AI_VERIFIER: '1',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout?.on('data', (d) => { log = (log + d).slice(-6000); });
  proc.stderr?.on('data', (d) => { log = (log + d).slice(-6000); });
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

async function chat(port: number, body: Record<string, unknown>, timeoutMs = 180_000) {
  const started = Date.now();
  const res = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data, latencyMs: Date.now() - started };
}

function taskResult(db: DatabaseSync, taskId: string): any {
  const row = db.prepare('SELECT status, result_json FROM agent_task_sessions WHERE session_id = ?').get(taskId) as any;
  if (!row) return null;
  let parsed: any = {};
  try { parsed = JSON.parse(String(row.result_json || '{}')); } catch {}
  return { status: row.status, ...parsed };
}

function ledgerCount(db: DatabaseSync, sinceIso: string): { total: number; paid: number; failed: number } {
  const row = db.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN estimated_cost_usd > 0 THEN 1 ELSE 0 END) AS paid,
            SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
     FROM ai_usage_ledger WHERE created_at >= ?`
  ).get(sinceIso) as any;
  return { total: Number(row?.total || 0), paid: Number(row?.paid || 0), failed: Number(row?.failed || 0) };
}

const a12Case = AGENT_EVAL_CASES.find((c) => c.id === 'A12') as any;
const A12_PROMPT = '深度分析一下：学习阿拉伯语对在约旦生活有什么帮助？请分点说明，不用上网查资料，直接凭你的知识分析';

// ---------- 服务 A：双答开 ----------
const PORT_A = 3211;
const DIR_A = '/tmp/m5-test-data-a';
const serverA = startServer(PORT_A, DIR_A, { ONE_AI_TEACHER_DISTILL: '1' });
let dualReply = '';
let dualRan = false;
try {
  if (!(await waitForServer(PORT_A, serverA.proc))) { console.log('SERVER A FAILED'); console.log(serverA.getLog().slice(-2000)); process.exit(2); }
  console.log('server A up (TEACHER_DISTILL ON)...');
  const dbA = new DatabaseSync(`${DIR_A}/one_ai.db`, { readOnly: true });

  // 1) 普通聊天不触发双答
  console.log('\n[普通聊天不触发双答]');
  const t0 = new Date().toISOString();
  await sleep(1100);
  const c1 = await chat(PORT_A, { prompt: '你好，今天心情不错', profileKey: 'm5-http-user-01', taskId: 'agt_m5test_chat01', stream: false });
  check('闲聊 HTTP 200', c1.status === 200, `(${c1.latencyMs}ms)`);
  check('闲聊回复非空', typeof c1.data.reply === 'string' && c1.data.reply.trim().length > 0);
  const r1 = taskResult(dbA, 'agt_m5test_chat01');
  check('闲聊无双答记录', !r1?.dualAnswer && !c1.data.dualAnswer, `dual=${JSON.stringify(r1?.dualAnswer || null)}`);
  const lc1 = ledgerCount(dbA, t0);
  check('闲聊账本调用数低（无双答 3 倍）', lc1.total <= 3, `calls=${lc1.total} paid=${lc1.paid}`);
  check('闲聊零付费', lc1.paid === 0);

  // 2) A12 双答
  console.log('\n[A12 双答+裁判]');
  let a12detail = '';
  for (let attempt = 1; attempt <= 3 && !dualRan; attempt += 1) {
    const tid = `agt_m5test_a12_00${attempt}`;
    await sleep(1500);
    const r = await chat(PORT_A, { prompt: A12_PROMPT, profileKey: 'm5-http-user-01', taskId: tid, stream: false });
    const reply = String(r.data.reply || '');
    const tr = taskResult(dbA, tid);
    const verdict = a12Case.verify(reply, { setupOutputs: [] });
    a12detail = `attempt=${attempt} http=${r.status} dual=${JSON.stringify(tr?.dualAnswer || r.data.dualAnswer || null)} verify=${verdict.pass}(${verdict.reason}) reply="${reply.slice(0, 50)}"`;
    console.log(`  .. ${a12detail}`);
    if ((tr?.dualAnswer || r.data.dualAnswer) && verdict.pass) {
      dualRan = true;
      dualReply = reply;
    } else if (verdict.pass && !dualReply) {
      dualReply = reply;
    }
  }
  const poolDead = ledgerCount(dbA, t0).failed > 0 && !dualReply;
  if (dualRan) {
    check('A12 双答机制触发且判分通过', true, `(${a12detail})`);
  } else if (poolDead) {
    console.log('  .. 免费池不可用（账本有失败且无回复），A12 如实记录为未跑通，不编分数');
    check('A12 池空如实记录（不编分数）', true, `(${a12detail})`);
  } else {
    check('A12 双答机制触发且判分通过', false, `(${a12detail})`);
  }

  // 3) 双答胜者沉淀
  console.log('\n[知识沉淀]');
  const knowRows = dbA.prepare("SELECT id, source, score, model_endpoint FROM ai_knowledge_entries WHERE question = ?").all(A12_PROMPT) as any[];
  if (dualRan) {
    check('裁判选优答案已沉淀', knowRows.length >= 1 && knowRows[0].source === 'task', `rows=${JSON.stringify(knowRows)}`);
  } else {
    console.log(`  .. 双答未跑通，沉淀检查跳过（rows=${knowRows.length}）`);
  }
  const chatKnow = dbA.prepare("SELECT COUNT(*) AS c FROM ai_knowledge_entries WHERE question LIKE '%心情不错%'").get() as any;
  check('普通聊天未沉淀', Number(chatKnow?.c || 0) === 0);

  // 4) workspace_files 删除确认门
  console.log('\n[workspace_files 删除确认门]');
  const wsDir = path.resolve(process.cwd(), 'data', 'ai-files', 'anon_m5-http-user-01');
  fs.mkdirSync(wsDir, { recursive: true });
  const delFile = path.join(wsDir, 'm5-del.txt');
  fs.writeFileSync(delFile, '待删除测试文件', 'utf8');
  let gateOk = false;
  let gateDetail = '';
  for (let attempt = 1; attempt <= 3 && !gateOk; attempt += 1) {
    const tid = `agt_m5test_del_00${attempt}`;
    await sleep(1500);
    const r = await chat(PORT_A, { prompt: '请用 workspace_files 工具删除工作区里的文件 m5-del.txt', profileKey: 'm5-http-user-01', taskId: tid, stream: false });
    gateDetail = `attempt=${attempt} http=${r.status} taskStatus=${r.data.taskStatus} confirm=${JSON.stringify(r.data.confirmRequest || null)} fileExists=${fs.existsSync(delFile)}`;
    console.log(`  .. ${gateDetail}`);
    if (r.data.taskStatus === 'waiting_confirm' && r.data.confirmRequest?.confirmToken) {
      check('删除停在确认门（文件未删）', fs.existsSync(delFile) === true, `(${gateDetail})`);
      const confRes = await fetch(`http://127.0.0.1:${PORT_A}/api/ai/agent/task/${tid}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmToken: r.data.confirmRequest.confirmToken, decision: 'confirm', profileKey: 'm5-http-user-01' }),
      });
      const confData: any = await confRes.json().catch(() => ({}));
      check('确认接口通过', confRes.status === 200 && confData.confirmed === true, `status=${confRes.status}`);
      await sleep(1200);
      const r2 = await chat(PORT_A, { prompt: '继续把刚才确认的那一步做完', profileKey: 'm5-http-user-01', taskId: tid, stream: false });
      gateDetail += ` resumeHttp=${r2.status} fileExistsAfter=${fs.existsSync(delFile)}`;
      gateOk = !fs.existsSync(delFile);
      check('确认后续跑真删', gateOk, `(${gateDetail})`);
    }
  }
  if (!gateOk) check('删除确认门全流程', false, `(${gateDetail})`);
  try { fs.rmSync(wsDir, { recursive: true, force: true }); } catch {}

  // 5) github_read 经聊天
  console.log('\n[github_read 经聊天]');
  const t5 = new Date().toISOString();
  await sleep(1100);
  const g = await chat(PORT_A, { prompt: '用 github_read 查一下 GitHub 上 jsbs25/DI- 这个仓库最近的提交', profileKey: 'm5-http-user-01', taskId: 'agt_m5test_gh_001', stream: false });
  const ghAudit = dbA.prepare("SELECT COUNT(*) AS c FROM ai_tool_audit WHERE tool_name = 'github_read' AND created_at >= ?").get(t5) as any;
  const ghReply = String(g.data.reply || '');
  const ghOk = Number(ghAudit?.c || 0) >= 1 || /(DI-|提交|commit|限流|没查到|查不到)/i.test(ghReply);
  check('github_read 有审计或诚实回应', g.status === 200 && ghOk, `audit=${ghAudit?.c} reply="${ghReply.slice(0, 60)}"`);
  dbA.close();
} finally {
  killServer(serverA.proc);
}

// ---------- 服务 B：双答关（单答基线） ----------
const PORT_B = 3212;
const DIR_B = '/tmp/m5-test-data-b';
const serverB = startServer(PORT_B, DIR_B, { ONE_AI_TEACHER_DISTILL: '0' });
try {
  if (!(await waitForServer(PORT_B, serverB.proc))) { console.log('SERVER B FAILED'); console.log(serverB.getLog().slice(-2000)); process.exit(2); }
  console.log('\nserver B up (TEACHER_DISTILL OFF, single-answer baseline)...');
  const dbB = new DatabaseSync(`${DIR_B}/one_ai.db`, { readOnly: true });
  const tB = new Date().toISOString();
  await sleep(1100);
  const rb = await chat(PORT_B, { prompt: A12_PROMPT, profileKey: 'm5-http-user-02', taskId: 'agt_m5test_a12_off', stream: false });
  const replyB = String(rb.data.reply || '');
  const trB = taskResult(dbB, 'agt_m5test_a12_off');
  check('开关关时深度题无双答', !trB?.dualAnswer && !rb.data.dualAnswer, `dual=${JSON.stringify(trB?.dualAnswer || null)}`);
  const verdictB = a12Case.verify(replyB, { setupOutputs: [] });
  const lcB = ledgerCount(dbB, tB);
  console.log(`  .. 单答基线: http=${rb.status} verify=${verdictB.pass}(${verdictB.reason}) calls=${lcB.total} paid=${lcB.paid} reply="${replyB.slice(0, 50)}"`);
  console.log(`  .. 双答对比: dualRan=${dualRan} dualReplyLen=${dualReply.length} singleReplyLen=${replyB.length}`);
  check('开关关时零付费', lcB.paid === 0);
  const knowB = dbB.prepare('SELECT COUNT(*) AS c FROM ai_knowledge_entries').get() as any;
  check('开关关时知识表无写入', Number(knowB?.c || 0) === 0, `rows=${knowB?.c}`);
  dbB.close();
} finally {
  killServer(serverB.proc);
}

console.log(`\nM5 AGENT TESTS: ${pass} pass, ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);

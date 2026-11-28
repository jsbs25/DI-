/**
 * 里程碑⑤本地全量评测：起本地服务（独立数据目录）→ 跑 31+12 题套件 → 与基线 79 对比 + 账本零付费核对。
 * 开关：ONE_AI_TEXT_TOOLS=1 + ONE_AI_ERROR_RECOVERY=1 + ONE_AI_VERIFIER=1 + ONE_AI_TEACHER_DISTILL=1（ONE_AI_PLANNER 透传，默认 0）。
 * 本地配额环境变量覆盖（避免访客配额 429 饿死轮次）：ONE_AI_GUEST_* 放大到本地测试量级。
 * 运行：npx tsx scripts/run-local-eval-m5.ts
 * 输出：M25_EVAL_OUT 指定的 JSON（默认 ~/workspace/m25-eval-logs/m5-result.json）
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runEvalSuite, type EvalChatFn } from '../server/oneAi/evalSuite.ts';

const PORT = 3214;
const DATA_DIR = process.env.M25_EVAL_DATA_DIR || '/tmp/m25-eval-data';
const BASELINE = {
  overall: 79,
  categoryScores: {
    understanding: 100,
    logic: 100,
    memory: 80,
    tool: 60,
    persona: 80,
    multilingual: 100,
    selftalk: 100,
    agent: 55,
  } as Record<string, number>,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(proc: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/live-health`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) return true;
    } catch {}
    await sleep(2000);
  }
  return false;
}

const chatFn: EvalChatFn = async ({ prompt, sessionId, profileKey }) => {
  const started = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, sessionId, profileKey, stream: false }),
      signal: AbortSignal.timeout(180_000),
    });
    const data: any = await res.json().catch(() => ({}));
    return {
      text: String(data?.reply || data?.message?.content || ''),
      latencyMs: Date.now() - started,
      httpStatus: res.status,
      error: res.ok ? undefined : String(data?.error || `HTTP ${res.status}`),
    };
  } catch (err: any) {
    return { text: '', latencyMs: Date.now() - started, error: err?.message || String(err) };
  }
};

if (!process.env.M25_EVAL_KEEP_DATA) fs.rmSync(DATA_DIR, { recursive: true, force: true });
const proc = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  detached: true,
  env: {
    ...process.env,
    PORT: String(PORT),
    EARTH_ONE_DATA_DIR: DATA_DIR,
    ONE_AI_TEXT_TOOLS: '1',
    ONE_AI_PLANNER: process.env.ONE_AI_PLANNER === '1' ? '1' : '0',
    ONE_AI_ERROR_RECOVERY: '1',
    ONE_AI_VERIFIER: '1',
    ONE_AI_TEACHER_DISTILL: '1',
    ONE_AI_TOOLBOX: '1',
    // 本地配额覆盖：访客日配额/RPM 放大，避免 429 饿死评测轮次（仅本地进程，不影响生产）
    ONE_AI_GUEST_DAILY_REQUESTS: '100000',
    ONE_AI_GUEST_DAILY_TOKENS: '100000000',
    ONE_AI_GUEST_RPM: '1000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
proc.stdout?.on('data', (d) => { serverLog = (serverLog + d).slice(-4000); });
proc.stderr?.on('data', (d) => { serverLog = (serverLog + d).slice(-4000); });

try {
  const up = await waitForServer(proc);
  if (!up) {
    console.log('SERVER FAILED TO START');
    console.log(serverLog.slice(-2000));
    process.exit(2);
  }
  console.log('server up (engine+recovery+verifier+teacher-distill ON), running eval suite...');
  const runStartedAt = new Date().toISOString();
  const result = await runEvalSuite(chatFn, {
    systemVersion: 'm25-toolbox-local-on',
    delayMs: 1500,
    onCaseDone: (r) => console.log(`  ${r.id} ${r.status} ${r.latencyMs}ms`),
  });

  let paidCalls = -1;
  let ledgerTotal = -1;
  let auditRows = -1;
  let knowledgeRows = -1;
  let dualTasks = -1;
  let newToolRows = -1;
  try {
    const db = new DatabaseSync(`${DATA_DIR}/one_ai.db`, { readOnly: true });
    const row = db
      .prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN estimated_cost_usd > 0 THEN 1 ELSE 0 END) AS paid FROM ai_usage_ledger WHERE created_at >= ?')
      .get(runStartedAt) as any;
    ledgerTotal = Number(row?.total || 0);
    paidCalls = Number(row?.paid || 0);
    const auditRow = db.prepare('SELECT COUNT(*) AS c FROM ai_tool_audit').get() as any;
    auditRows = Number(auditRow?.c || 0);
    const knowRow = db.prepare('SELECT COUNT(*) AS c FROM ai_knowledge_entries').get() as any;
    knowledgeRows = Number(knowRow?.c || 0);
    const dualRow = db.prepare("SELECT COUNT(*) AS c FROM agent_task_sessions WHERE result_json LIKE '%dualAnswer%'").get() as any;
    dualTasks = Number(dualRow?.c || 0);
    const ntRow = db.prepare("SELECT COUNT(*) AS c FROM ai_tool_audit WHERE tool_name IN ('github_read','workspace_files','memory_search')").get() as any;
    newToolRows = Number(ntRow?.c || 0);
    db.close();
  } catch (e: any) {
    console.log('ledger check failed:', e?.message);
  }
  const rateLimited = result.results.filter((r) => /429|配额|quota/i.test(String(r.error || ''))).length;

  const outPath =
    process.env.M25_EVAL_OUT || path.join(os.homedir(), 'workspace', 'm25-eval-logs', 'tools-result.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log('\n=== RESULT ===');
  console.log(`overall: ${result.overallScore} (baseline ${BASELINE.overall}, passed ${result.passedCases}/${result.runCases}, avgLatency ${result.avgLatencyMs}ms)`);
  console.log('categories:', JSON.stringify(result.categoryScores));
  console.log(`toolSuccessRate: ${result.toolSuccessRate} memoryHitRate: ${result.memoryHitRate}`);
  console.log(`ledger: total=${ledgerTotal} paid=${paidCalls} toolAuditRows=${auditRows} knowledgeRows=${knowledgeRows} dualTasks=${dualTasks} newToolRows=${newToolRows} rateLimitedCases=${rateLimited}`);
  console.log(`saved: ${outPath}`);
  for (const id of ['T4', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A12']) {
    const r = result.results.find((x) => x.id === id);
    console.log(`${id}: ${r?.status} — ${r?.reason || ''}`);
  }
  const failed = result.results.filter((r) => r.status === 'failed' || r.status === 'error');
  console.log('failed:', failed.map((r) => r.id).join(', ') || '(none)');

  let gateOk = result.overallScore >= BASELINE.overall - 3 && paidCalls === 0;
  for (const [k, base] of Object.entries(BASELINE.categoryScores)) {
    const cur = (result.categoryScores as any)[k] ?? 0;
    if (base - cur > 10) gateOk = false;
  }
  console.log(gateOk ? 'GATE: PASS' : 'GATE: FAIL');
  process.exit(gateOk ? 0 : 1);
} finally {
  try {
    if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
  } catch {
    proc.kill('SIGKILL');
  }
}

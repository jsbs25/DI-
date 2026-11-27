/**
 * 里程碑①本地评测：起本地服务（独立数据目录）→ 跑 31+12 题套件 → 与基线 79 对比 + 账本零付费核对。
 * 运行：npx tsx scripts/run-local-eval.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runEvalSuite, type EvalChatFn } from '../server/oneAi/evalSuite.ts';

const PORT = 3199;
const DATA_DIR = '/tmp/m1-eval-data';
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
      signal: AbortSignal.timeout(95_000),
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

fs.rmSync(DATA_DIR, { recursive: true, force: true });
const proc = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), EARTH_ONE_DATA_DIR: DATA_DIR },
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
  console.log('server up, running eval suite...');
  const runStartedAt = new Date().toISOString();
  const result = await runEvalSuite(chatFn, {
    systemVersion: 'm1-tool-registry-local',
    delayMs: 1500,
    onCaseDone: (r) => console.log(`  ${r.id} ${r.status} ${r.latencyMs}ms`),
  });

  // 账本核对：本轮窗口付费调用必须为 0
  let paidCalls = -1;
  let ledgerTotal = -1;
  try {
    const db = new DatabaseSync(`${DATA_DIR}/one_ai.db`, { readOnly: true });
    const row = db
      .prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN estimated_cost_usd > 0 THEN 1 ELSE 0 END) AS paid FROM ai_usage_ledger WHERE created_at >= ?')
      .get(runStartedAt) as any;
    ledgerTotal = Number(row?.total || 0);
    paidCalls = Number(row?.paid || 0);
    const auditRow = db.prepare('SELECT COUNT(*) AS c FROM ai_tool_audit').get() as any;
    console.log(`ai_tool_audit rows: ${auditRow?.c}`);
    db.close();
  } catch (e: any) {
    console.log('ledger check failed:', e?.message);
  }

  fs.writeFileSync(process.env.M1_EVAL_OUT || '/tmp/m1-eval-result.json', JSON.stringify(result, null, 2));
  console.log('\n=== RESULT ===');
  console.log(`overall: ${result.overallScore} (baseline ${BASELINE.overall}, passed ${result.passedCases}/${result.runCases}, avgLatency ${result.avgLatencyMs}ms)`);
  console.log('categories:', JSON.stringify(result.categoryScores));
  console.log(`toolSuccessRate: ${result.toolSuccessRate} memoryHitRate: ${result.memoryHitRate}`);
  console.log(`ledger: total=${ledgerTotal} paid=${paidCalls}`);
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
  proc.kill('SIGTERM');
}

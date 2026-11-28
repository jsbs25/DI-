/**
 * 人格状态机（第二阶段）本地全量评测：起本地服务（独立数据目录）→ 跑 31+12 题套件 → 与基线 79 对比 + 账本零付费核对。
 * 开关：ONE_AI_PERSONA_STATE=1 + 里程碑①–⑤/语义记忆开关（与 semantic 评测口径一致）。
 * 说明：评测客人无伙伴人设（非 001/002、无伙伴名），状态机不介入其链路——与生产行为一致；
 * 人格分项仍按原题核对（静态人设口径），状态机行为由 scripts/test-persona-state.ts 定向证明。
 * 运行：npx tsx scripts/run-local-eval-persona.ts
 * 输出：~/workspace/m25-eval-logs/persona-result.json
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runEvalSuite, type EvalChatFn } from '../server/oneAi/evalSuite.ts';

const PORT = 3215;
const DATA_DIR = process.env.PERSONA_EVAL_DATA_DIR || '/tmp/persona-eval-data';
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

const tokenCache = new Map<string, string>();
async function tokenFor(profileKey: string): Promise<string> {
  if (tokenCache.has(profileKey)) return tokenCache.get(profileKey)!;
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/memory-identity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(10000),
    });
    const data: any = await res.json().catch(() => ({}));
    const token = String(data?.memoryToken || '');
    if (token) tokenCache.set(profileKey, token);
    return token;
  } catch {
    return '';
  }
}

const chatFn: EvalChatFn = async ({ prompt, sessionId, profileKey }) => {
  const started = Date.now();
  try {
    const memoryToken = await tokenFor(profileKey);
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, sessionId, profileKey, memoryToken, stream: false }),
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

if (!process.env.PERSONA_EVAL_KEEP_DATA) fs.rmSync(DATA_DIR, { recursive: true, force: true });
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
    ONE_AI_SEMANTIC_MEMORY: '1',
    ONE_AI_PERSONA_STATE: '1',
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
  console.log('server up (persona state ON), running eval suite...');
  const runStartedAt = new Date().toISOString();
  const result = await runEvalSuite(chatFn, {
    systemVersion: 'persona-state-local-on',
    delayMs: 1500,
    onCaseDone: (r) => console.log(`  ${r.id} ${r.status} ${r.latencyMs}ms`),
  });

  let paidCalls = -1;
  let ledgerTotal = -1;
  try {
    const db = new DatabaseSync(`${DATA_DIR}/one_ai.db`, { readOnly: true });
    const row = db
      .prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN estimated_cost_usd > 0 THEN 1 ELSE 0 END) AS paid FROM ai_usage_ledger WHERE created_at >= ?')
      .get(runStartedAt) as any;
    ledgerTotal = Number(row?.total || 0);
    paidCalls = Number(row?.paid || 0);
    db.close();
  } catch (e: any) {
    console.log('ledger check failed:', e?.message);
  }
  const rateLimited = result.results.filter((r) => /429|配额|quota/i.test(String(r.error || ''))).length;

  const outPath =
    process.env.PERSONA_EVAL_OUT || path.join(os.homedir(), 'workspace', 'm25-eval-logs', 'persona-result.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log('\n=== RESULT ===');
  console.log(`overall: ${result.overallScore} (baseline ${BASELINE.overall}, passed ${result.passedCases}/${result.runCases}, avgLatency ${result.avgLatencyMs}ms)`);
  console.log('categories:', JSON.stringify(result.categoryScores));
  console.log(`toolSuccessRate: ${result.toolSuccessRate} memoryHitRate: ${result.memoryHitRate}`);
  console.log(`ledger: total=${ledgerTotal} paid=${paidCalls} rateLimitedCases=${rateLimited}`);
  console.log(`saved: ${outPath}`);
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

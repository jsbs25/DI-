/**
 * 里程碑③ 回滚演练：开关 ONE_AI_TEXT_TOOLS 关时抽 3 个场景验证旧链路行为与改动前一致，
 * 并确认带 taskId 的请求在关开关时也走旧链路（不产生 agent 字段）、任务接口对未知任务 404。
 * 场景：①普通闲聊 ②查资料（正则预取链路）③确定性工具（companion 放歌）。
 * 运行：npx tsx scripts/rollback-drill-m3.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

const PORT = 3196;
const DATA_DIR = '/tmp/m3-drill-data';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

async function post(path: string, body: Record<string, unknown>) {
  const started = Date.now();
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(95_000),
  });
  const data: any = await res.json().catch(() => ({}));
  return { status: res.status, data, latencyMs: Date.now() - started };
}

fs.rmSync(DATA_DIR, { recursive: true, force: true });
const proc = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), EARTH_ONE_DATA_DIR: DATA_DIR, ONE_AI_TEXT_TOOLS: '0', ONE_AI_PLANNER: '0' },
  detached: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
proc.stdout?.on('data', (d) => { serverLog = (serverLog + d).slice(-4000); });
proc.stderr?.on('data', (d) => { serverLog = (serverLog + d).slice(-4000); });

let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

try {
  const up = await waitForServer(proc);
  if (!up) {
    console.log('SERVER FAILED TO START');
    console.log(serverLog.slice(-2000));
    process.exit(2);
  }
  console.log('server up (switches OFF), running rollback drill m3...');

  // 场景① 普通闲聊（带 taskId 也应走旧链路）
  const s1 = await post('/api/ai/chat', { prompt: '你好，今天心情不错', profileKey: 'drill-m3-user-01', taskId: 'agt_drillm3_0001', stream: false });
  check('S1 闲聊 HTTP 200', s1.status === 200, `(${s1.latencyMs}ms)`);
  check('S1 闲聊回复非空', typeof s1.data.reply === 'string' && s1.data.reply.trim().length > 0, `reply="${String(s1.data.reply || '').slice(0, 40)}"`);
  check('S1 未走新引擎', !('agentSteps' in s1.data) && !('clientToolCalls' in s1.data) && !('taskStatus' in s1.data));

  // 场景② 查资料（旧链路正则预取 + 直答）
  const s2 = await post('/api/ai/chat', { prompt: '帮我查一下约旦的国花是什么，并给出来源', profileKey: 'drill-m3-user-01', stream: false });
  check('S2 查资料 HTTP 200', s2.status === 200, `(${s2.latencyMs}ms)`);
  check('S2 查资料回复非空', typeof s2.data.reply === 'string' && s2.data.reply.trim().length > 0, `reply="${String(s2.data.reply || '').slice(0, 60)}"`);
  check('S2 未走新引擎', !('agentSteps' in s2.data) && !('clientToolCalls' in s2.data) && !('taskStatus' in s2.data));
  check('S2 旧链路字段在位', 'researchSources' in s2.data && 'sessionId' in s2.data);

  // 场景③ 确定性工具（companion 放歌 → control_music_player）
  const s3 = await post('/api/ai/companion-turn', { prompt: '放一首歌', profileKey: 'drill-m3-user-01', lang: 'zh' });
  check('S3 放歌 HTTP 200', s3.status === 200, `(${s3.latencyMs}ms)`);
  check('S3 回复非空', typeof s3.data.reply === 'string' && s3.data.reply.trim().length > 0, `reply="${String(s3.data.reply || '').slice(0, 40)}"`);
  const toolNames = Array.isArray(s3.data.toolCalls) ? s3.data.toolCalls.map((t: any) => t.name) : [];
  check('S3 确定性工具在位', toolNames.includes('control_music_player'), `tools=${toolNames.join(',') || '(none)'}`);

  // 任务接口：未知任务 404（不泄露、不报错挂死）
  const t1 = await fetch(`http://127.0.0.1:${PORT}/api/ai/agent/task/agt_notexist_0001?profileKey=drill-m3-user-01`, { signal: AbortSignal.timeout(10000) });
  check('T1 未知任务 GET 404', t1.status === 404, `(status=${t1.status})`);
  const t2 = await post('/api/ai/agent/task/agt_notexist_0001/confirm', { confirmToken: 'cfm_x', decision: 'confirm', profileKey: 'drill-m3-user-01' });
  check('T2 未知任务 confirm 404', t2.status === 404, `(status=${t2.status})`);

  console.log(`\nROLLBACK DRILL M3: ${pass} pass, ${fail} fail`);
  process.exit(fail > 0 ? 1 : 0);
} finally {
  try { if (proc.pid) process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); }
}

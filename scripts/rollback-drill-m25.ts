/**
 * 工具中心补齐 · 回滚演练：
 * 开关全关（TEXT_TOOLS/PLANNER/ERROR_RECOVERY/VERIFIER/TEACHER_DISTILL/TOOLBOX/TOOL_REGISTRY=0）
 * 起本地服务，验证旧链路不变：普通聊天能回、图片池状态接口正常、Boss 新接口未登录不放行。
 * 运行：npx tsx scripts/rollback-drill-m25.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
  if (cond) { pass += 1; console.log(`  ok ${name} ${detail}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

const PORT = 3215;
const DATA_DIR = '/tmp/m25-rollback-data';
fs.rmSync(DATA_DIR, { recursive: true, force: true });

const proc: ChildProcess = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(),
  detached: true,
  env: {
    ...process.env,
    PORT: String(PORT),
    EARTH_ONE_DATA_DIR: DATA_DIR,
    ONE_AI_TEXT_TOOLS: '0',
    ONE_AI_PLANNER: '0',
    ONE_AI_ERROR_RECOVERY: '0',
    ONE_AI_VERIFIER: '0',
    ONE_AI_TEACHER_DISTILL: '0',
    ONE_AI_TOOLBOX: '0',
    ONE_AI_TOOL_REGISTRY: '0',
    ONE_AI_GUEST_DAILY_REQUESTS: '100000',
    ONE_AI_GUEST_DAILY_TOKENS: '100000000',
    ONE_AI_GUEST_RPM: '1000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
proc.stdout?.on('data', (d) => { log = (log + d).slice(-4000); });
proc.stderr?.on('data', (d) => { log = (log + d).slice(-4000); });

async function waitForServer(): Promise<boolean> {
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

try {
  const up = await waitForServer();
  check('开关全关服务能起', up, up ? '' : log.slice(-500));
  if (up) {
    const chatRes = await fetch(`http://127.0.0.1:${PORT}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '你好，请用一句话介绍你自己', sessionId: 'm25-rollback-1', profileKey: 'm25rollback01', stream: false }),
      signal: AbortSignal.timeout(120_000),
    });
    const chatData: any = await chatRes.json().catch(() => ({}));
    const reply = String(chatData?.reply || chatData?.message?.content || '');
    check('旧链路聊天能回', chatRes.ok && reply.length > 0, `status=${chatRes.status} replyLen=${reply.length}`);
    check('回复不出现其他 AI/模型名（定版不变）', !/ChatGPT|Gemini|DeepSeek|Claude|GPT|文心|通义/i.test(reply), reply.slice(0, 80));

    const poolRes = await fetch(`http://127.0.0.1:${PORT}/api/ai/image-pool/status`, { signal: AbortSignal.timeout(10000) });
    const poolData: any = await poolRes.json().catch(() => ({}));
    check('图片池状态接口正常', poolRes.ok && Array.isArray(poolData?.nodes) && poolData.nodes.length >= 4, `nodes=${poolData?.nodes?.length}`);
    check('图片池含 Pollinations 节点', (poolData?.nodes || []).some((n: any) => n.id === 'pollinations_free'));

    const bossRes = await fetch(`http://127.0.0.1:${PORT}/api/boss/cloudflare-image-settings`, { signal: AbortSignal.timeout(10000) });
    const bossText = await bossRes.text().catch(() => '');
    check('Boss 新接口未登录不放行', bossRes.status === 401 || bossRes.status === 403, `status=${bossRes.status}`);
    check('Boss 接口不泄露凭据', !/apiToken|Bearer/.test(bossText) || bossRes.status !== 200);
  }
} finally {
  try { process.kill(-proc.pid!, 'SIGTERM'); } catch { try { proc.kill('SIGTERM'); } catch {} }
  await sleep(1500);
  try { process.kill(-proc.pid!, 'SIGKILL'); } catch {}
}

console.log(`\n=== rollback-drill-m25: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);

/**
 * 人格状态机（第二阶段）回滚演练：
 * ① 开关关（ONE_AI_PERSONA_STATE=0，其余里程碑开关全关）起本地服务：旧链路聊天能回、
 *    回复不泄露状态机段落、Boss 新接口 /persona-states 未登录不放行；
 * ② 开关开（=1）再起：聊天仍能回、Boss 接口仍需管理员（不裸奔）。
 * 函数级「开关关输出与改动前逐字一致」由 scripts/test-persona-state.ts ③ 覆盖。
 * 运行：npx tsx scripts/rollback-drill-persona.ts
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

async function bootAndCheck(label: string, personaOn: boolean, port: number): Promise<void> {
  const dataDir = `/tmp/persona-rollback-${personaOn ? 'on' : 'off'}-data`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  const proc: ChildProcess = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(port),
      EARTH_ONE_DATA_DIR: dataDir,
      ONE_AI_PERSONA_STATE: personaOn ? '1' : '0',
      ONE_AI_TEXT_TOOLS: '0',
      ONE_AI_PLANNER: '0',
      ONE_AI_ERROR_RECOVERY: '0',
      ONE_AI_VERIFIER: '0',
      ONE_AI_TEACHER_DISTILL: '0',
      ONE_AI_TOOLBOX: '0',
      ONE_AI_TOOL_REGISTRY: '0',
      ONE_AI_SEMANTIC_MEMORY: '0',
      ONE_AI_GUEST_DAILY_REQUESTS: '100000',
      ONE_AI_GUEST_DAILY_TOKENS: '100000000',
      ONE_AI_GUEST_RPM: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout?.on('data', (d) => { log = (log + d).slice(-4000); });
  proc.stderr?.on('data', (d) => { log = (log + d).slice(-4000); });
  try {
    let up = false;
    for (let i = 0; i < 60; i += 1) {
      if (proc.exitCode !== null) break;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/ai/live-health`, { signal: AbortSignal.timeout(3000) });
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(2000);
    }
    check(`${label}：服务能起`, up, up ? '' : log.slice(-500));
    if (!up) return;

    const chatRes = await fetch(`http://127.0.0.1:${port}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '你好，请用一句话介绍你自己', sessionId: 'persona-rollback-1', profileKey: 'personarollback01', stream: false }),
      signal: AbortSignal.timeout(120_000),
    });
    const chatData: any = await chatRes.json().catch(() => ({}));
    const reply = String(chatData?.reply || chatData?.message?.content || '');
    check(`${label}：旧链路聊天能回`, chatRes.ok && reply.length > 0, `status=${chatRes.status} replyLen=${reply.length}`);
    check(`${label}：回复不出现其他 AI/模型名（定版不变）`, !/ChatGPT|Gemini|DeepSeek|Claude|GPT|文心|通义/i.test(reply), reply.slice(0, 80));
    check(`${label}：回复不泄露状态机段落原文`, !reply.includes('当前情绪状态（由状态机'));

    // Boss 新接口：未登录不放行（adminRoutes 挂在 /api/admin/ai，与 user-profiles 同模式）
    const bossRes = await fetch(`http://127.0.0.1:${port}/api/admin/ai/persona-states`, { signal: AbortSignal.timeout(10000) });
    check(`${label}：Boss persona-states 未登录不放行`, bossRes.status === 401 || bossRes.status === 403, `status=${bossRes.status}`);
  } finally {
    try { process.kill(-proc.pid!, 'SIGTERM'); } catch { try { proc.kill('SIGTERM'); } catch {} }
    await sleep(1500);
    try { process.kill(-proc.pid!, 'SIGKILL'); } catch {}
  }
}

await bootAndCheck('开关关（回滚形态）', false, 3216);
await bootAndCheck('开关开', true, 3217);

console.log(`\n=== rollback-drill-persona: ${pass} pass / ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);

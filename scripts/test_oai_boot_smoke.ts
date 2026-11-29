/**
 * ONE AUTONOMOUS INTELLIGENCE · 服务器启动冒烟验收脚本（接续轮次）
 * 运行：npx tsx scripts/test_oai_boot_smoke.ts
 *
 * 两轮真实启动 server.ts（临时数据目录 + 独立端口，绝不碰生产数据）：
 * A) 全部新开关关：首页 200、新模块路由 404（disabled）、现有接口照常；
 * B) 新开关开：新模块路由已注册（未登录 401 而非 404）、首页仍 200。
 * 只打本地回环接口，不调模型，付费调用 0。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForPort(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
      if (res.status > 0) return true;
    } catch {
      // 未起来，继续等
    }
    await sleep(1000);
  }
  return false;
}

async function statusOf(port: number, p: string, init?: RequestInit): Promise<number> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, {
      ...init,
      signal: AbortSignal.timeout(8000),
    });
    return res.status;
  } catch {
    return 0;
  }
}

async function bootRound(
  label: string,
  port: number,
  extraEnv: Record<string, string>,
  expectations: Array<{ path: string; want: number[]; note: string }>
) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), `oai-boot-${label}-`));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    EARTH_ONE_TEST_PORT: String(port),
    EARTH_ONE_DATA_DIR: path.join(tmpRoot, 'server_data'),
    EARTH_ONE_DATA_FILE: path.join(tmpRoot, 'server_data.json'),
    EARTH_ONE_AI_DB_FILE: path.join(tmpRoot, 'one_ai.db'),
    // 冒烟不连真实外部服务：无密钥即走降级路径
    GEMINI_API_KEY: '',
    ...extraEnv,
  };
  let child: ChildProcess | null = null;
  let bootLog = '';
  try {
    child = spawn('npx', ['tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    child.stdout?.on('data', (d: Buffer) => { bootLog += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { bootLog += d.toString(); });
    const up = await waitForPort(port, 90_000);
    check(`[${label}] 服务器在 90s 内起来`, up, up ? '' : bootLog.slice(-400));
    if (!up) return;
    for (const e of expectations) {
      const got = await statusOf(port, e.path);
      check(`[${label}] ${e.note}`, e.want.includes(got), `${e.path} → ${got}（期望 ${e.want.join('/')}）`);
    }
  } finally {
    if (child?.pid) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
      await sleep(1500);
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
  }
}

async function main() {
  // A) 开关全关：现有行为不变，新路由 404
  // 开关默认已开（2026-11-28 Boss 下令），关状态用显式 env=0 模拟
  await bootRound('off', 18931, {
    ONE_AGENT_RUNTIME: '0',
    ONE_AGENT_ORCHESTRATOR: '0',
    ONE_AGENT_WORKSPACE: '0',
    ONE_AGENT_WORKSPACE_EXEC: '0',
    ONE_AGENT_BROWSER: '0',
    ONE_AGENT_BROWSER_HEADLESS: '0',
    ONE_AGENT_BROWSER_PLAYWRIGHT: '0',
    ONE_AGENT_SENTINEL: '0',
    ONE_AGENT_MEMORY_ADMIN: '0',
    ONE_AGENT_DEVELOPER_GITHUB_WRITE: '0',
  }, [
    { path: '/', want: [200], note: '首页 200' },
    { path: '/api/agent-runtime/health', want: [404], note: 'Runtime 关时健康接口 404' },
    { path: '/api/agent-tools/health', want: [200, 401, 404, 503], note: '工具健康接口有响应（关时 404/503 或需登录）' },
    { path: '/api/ai/live-health', want: [200, 500, 503], note: '现有实时语音健康接口有响应（无密钥降级不算失败）' },
  ]);

  // B) 开关开：新路由注册（未登录 401），首页仍 200
  await bootRound('on', 18932, {
    ONE_AGENT_RUNTIME: '1',
    ONE_AGENT_ORCHESTRATOR: '1',
    ONE_AGENT_WORKSPACE: '1',
    ONE_AGENT_BROWSER: '1',
    ONE_AGENT_SENTINEL: '1',
    ONE_AGENT_MEMORY_ADMIN: '1',
  }, [
    { path: '/', want: [200], note: '首页 200' },
    { path: '/api/agent-runtime/health', want: [401], note: 'Runtime 开时健康接口需登录（401=已注册）' },
    { path: '/api/agent-orchestrator/roles', want: [401, 200], note: '编排器角色接口已注册' },
    { path: '/api/agent-security/status', want: [401, 200], note: 'Sentinel 状态接口已注册' },
    { path: '/api/agent-memory/status', want: [401, 200], note: '记忆管理接口已注册' },
    { path: '/api/agent-browser/capabilities', want: [401, 200], note: '浏览器能力接口已注册' },
    { path: '/api/agent-workspace/files', want: [401, 200], note: '工作空间接口已注册' },
  ]);

  // C) 无 env 默认：开关默认开（2026-11-28 Boss 下令），新路由应已注册
  await bootRound('default', 18933, {}, [
    { path: '/', want: [200], note: '首页 200' },
    { path: '/api/agent-runtime/health', want: [401], note: '默认开：Runtime 健康接口已注册（401）' },
    { path: '/api/agent-workspace/files', want: [401, 200], note: '默认开：工作空间接口已注册' },
    { path: '/api/agent-browser/capabilities', want: [401, 200], note: '默认开：浏览器能力接口已注册' },
  ]);

  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('TEST CRASH', err);
  process.exit(1);
});

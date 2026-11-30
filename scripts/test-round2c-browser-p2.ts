/**
 * Round 2C 真浏览器 P2 专项测试（主动重启 / CDP 探活 / 屏蔽分级 / 内存埋点）
 *
 * 沙箱无 Docker / 无 Chromium，能真测的：
 * - 从 vps-agent.mjs 源码提取 shouldRestartWarm 纯函数实跑：按量 100 次触发、
 *   按时 60 分钟且空闲 ≥30 秒才触发、未达阈值不触发
 * - 屏蔽分级名单解析：text=image+font+media、visual=media+广告域名小名单（≤12）、
 *   两级均不含 stylesheet
 * - /health 字段存在：真起 vps-agent（假密钥、随机端口），签名请求 /health，
 *   断言 agentVersion='7'、browserAlive 为布尔、lastPingAt 存在、
 *   memory.available=false（暖机未运行，如实不编数字）、warmBrowser.state 存在
 * - 网站侧 remoteContainerRunner 增量字段映射存在（browserAlive/lastPingAt/memory/blockMode）
 *
 * 运行：npx tsx scripts/test-round2c-browser-p2.ts
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let passed = 0;
function check(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

const repoRoot = process.cwd();
const agentSrc = fs.readFileSync(path.join(repoRoot, 'deploy/agent-workspace/vps-agent.mjs'), 'utf8');

function extractSet(name: string): string[] {
  const m = agentSrc.match(new RegExp(`${name} = new Set\\(\\[([^\\]]+)\\]\\)`));
  assert.ok(m, `找到 ${name}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

function extractList(name: string): string[] {
  const m = agentSrc.match(new RegExp(`${name} = \\[([\\s\\S]*?)\\];`));
  assert.ok(m, `找到 ${name}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

async function main(): Promise<void> {
  console.log('— 主动重启判定（提取纯函数实跑）—');
  const fnMatch = agentSrc.match(/function shouldRestartWarm\(slot, now\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, '找到 shouldRestartWarm');
  const factory = new Function(
    'WARM_MAX_OPS',
    'WARM_MAX_AGE_MS',
    'WARM_RESTART_IDLE_MS',
    `${fnMatch[0]}; return shouldRestartWarm;`,
  ) as (a: number, b: number, c: number) => (slot: unknown, now: number) => boolean;
  const shouldRestartWarm = factory(100, 3_600_000, 30_000);
  const now = 10_000_000;
  check(shouldRestartWarm({ opCount: 100, startedAt: now, lastUsed: now }, now) === true,
    '按量：opCount=100 触发重启');
  check(shouldRestartWarm({ opCount: 99, startedAt: now, lastUsed: now }, now) === false,
    '按量：opCount=99 不触发');
  check(shouldRestartWarm({ opCount: 0, startedAt: now - 3_600_000, lastUsed: now - 30_000 }, now) === true,
    '按时：存活 60 分钟且空闲 30 秒触发重启');
  check(shouldRestartWarm({ opCount: 0, startedAt: now - 3_600_000, lastUsed: now - 10_000 }, now) === false,
    '按时：存活 60 分钟但空闲仅 10 秒不触发（不打断任务）');
  check(shouldRestartWarm(null, now) === false, '无暖机槽不触发');

  console.log('— 屏蔽分级名单 —');
  const textTypes = extractSet('TEXT_BLOCK_TYPES');
  const visualTypes = extractSet('VISUAL_BLOCK_TYPES');
  const adDomains = extractList('AD_BLOCK_DOMAINS');
  check(JSON.stringify([...textTypes].sort()) === JSON.stringify(['font', 'image', 'media']),
    'text 级屏蔽 image+font+media');
  check(JSON.stringify(visualTypes) === JSON.stringify(['media']), 'visual 级类型只屏蔽 media');
  check(!textTypes.includes('stylesheet') && !visualTypes.includes('stylesheet'),
    '两级均不屏蔽 stylesheet');
  check(adDomains.length >= 5 && adDomains.length <= 12, `广告域名小名单（${adDomains.length} 个，≤12）`);
  check(adDomains.includes('doubleclick.net') && adDomains.includes('googlesyndication.com'),
    '广告名单含主流广告域名');
  check((agentSrc.match(/applyResourceBlocking\(page, blockMode\)/g) || []).length >= 3,
    '三处脚本（shot/act/warm）均按分级屏蔽');

  console.log('— 网站侧增量字段映射 —');
  const runner = fs.readFileSync(
    path.join(repoRoot, 'server/agentWorkspace/remoteContainerRunner.ts'), 'utf8');
  check(runner.includes('browserAlive') && runner.includes('lastPingAt'),
    'remoteContainerRunner 透传 browserAlive/lastPingAt');
  check(runner.includes('warmBrowser') && runner.includes('浏览器热身中'),
    'remoteContainerRunner 透传 warmBrowser 且热身期话术如实');
  check(runner.includes('peakBytes') && runner.includes('oomKill'),
    'remoteContainerRunner 透传 cgroup 内存字段');
  check(runner.includes('blockMode'), 'remoteContainerRunner 透传 blockMode');

  console.log('— /health 字段存在（真起 agent 冒烟）—');
  const port = 18791 + Math.floor(Math.random() * 500);
  const secret = 'round2c-test-secret';
  const child: ChildProcess = spawn('node', ['deploy/agent-workspace/vps-agent.mjs'], {
    cwd: repoRoot,
    env: { ...process.env, ONE_VPS_AGENT_SECRET: secret, ONE_VPS_AGENT_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    // 等服务起来（无鉴权存活探针）
    let up = false;
    for (let i = 0; i < 30 && !up; i += 1) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/`);
        up = r.ok;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    check(up, 'vps-agent 可启动（存活探针 200）');
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', secret).update(`${ts}.`).digest('hex');
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { 'X-One-Timestamp': ts, 'X-One-Signature': sig },
    });
    check(res.status === 200, '签名 /health 返回 200');
    const json = (await res.json()) as Record<string, any>;
    check(json.agentVersion === '7', "agentVersion='7'");
    check(typeof json.browserAlive === 'boolean' && json.browserAlive === false,
      'browserAlive 为布尔（暖机未运行=false，如实）');
    check('lastPingAt' in json && json.lastPingAt === null, 'lastPingAt 存在（从未探活=null）');
    check(json.memory && json.memory.available === false, 'memory.available=false（暖机未运行，不编数字）');
    check(json.warmBrowser && json.warmBrowser.active === false && typeof json.warmBrowser.state === 'string',
      'warmBrowser 带 state 字段');
    check('lastBrowserAct' in json && 'browserVariant' in json, '既有字段未改（lastBrowserAct/browserVariant 仍在）');
  } finally {
    child.kill('SIGKILL');
  }

  console.log(`\n全部通过：${passed} 项断言`);
}

main().catch((err) => {
  console.error('测试失败：', err);
  process.exit(1);
});

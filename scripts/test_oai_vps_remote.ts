/**
 * ONE VPS 远程容器对接 测试（Boss 2026-11-29 02:09 授权：网站服务端 ↔ VPS 容器对接）
 *
 * 沙箱无 Docker / 无 VPS，能真测的：
 * - HMAC 签名：signVpsRequest 与独立重算一致；时间戳参与签名
 * - 配置解析：Boss 表单 override 优先于环境变量；未配置时诚实报未配置
 * - vps-agent.mjs 真启动（子进程）：GET / 存活探针；无签名/坏签名 → 401；
 *   好签名 /health → 200 且 docker/image 为布尔（沙箱无 Docker 时诚实 false）
 * - /exec 白名单：rm 等非白名单命令 → 400 拒绝（在碰 Docker 之前）
 * - detectRemoteContainerBackend 对真 agent 探测：configured=true，
 *   available 与 health 的 docker&&image 一致（不假装可用）
 * - runRemoteContainerCommand：沙箱无 Docker 时抛中文诚实错误（不崩、不假成功）
 *
 * 有 Docker + 镜像的机器上（VPS 本人）另有真实容器冒烟：见
 * ~/workspace/one-vps-hookup/boss-steps.md 的验收命令。
 * 运行：npx tsx scripts/test_oai_vps_remote.ts
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import {
  detectRemoteContainerBackend,
  remoteContainerConfig,
  runRemoteContainerCommand,
  setRemoteContainerConfigOverride,
  signVpsRequest,
} from '../server/agentWorkspace/remoteContainerRunner.ts';

let passed = 0;
function check(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

const TEST_PORT = 18791;
const TEST_SECRET = 'test-secret-for-vps-remote-0001';
const AGENT_PATH = path.resolve(process.cwd(), 'deploy/agent-workspace/vps-agent.mjs');

async function waitForAgent(timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/`);
      if (res.ok) return true;
    } catch {
      // 还没起来，继续等
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function main(): Promise<void> {
  console.log('— 签名与配置 —');
  const body = JSON.stringify({ userId: '00001', argv: ['node', '--version'] });
  const { timestamp, signature } = signVpsRequest(TEST_SECRET, body, 1_700_000_000);
  const expected = createHmac('sha256', TEST_SECRET).update(`1700000000.${body}`).digest('hex');
  check(timestamp === '1700000000', '签名时间戳原样使用');
  check(signature === expected, 'HMAC 签名与独立重算一致');
  const other = signVpsRequest(TEST_SECRET, body, 1_700_000_001);
  check(other.signature !== signature, '时间戳变化签名随之变化');

  setRemoteContainerConfigOverride(null);
  delete process.env.ONE_AGENT_VPS_AGENT_URL;
  delete process.env.ONE_AGENT_VPS_AGENT_SECRET;
  check(remoteContainerConfig().configured === false, '无表单无 env 时诚实报未配置');
  process.env.ONE_AGENT_VPS_AGENT_URL = 'http://env.example:8791/';
  process.env.ONE_AGENT_VPS_AGENT_SECRET = 'env-secret';
  const envCfg = remoteContainerConfig();
  check(envCfg.url === 'http://env.example:8791' && envCfg.secret === 'env-secret', 'env 兜底生效且 URL 去尾斜杠');
  setRemoteContainerConfigOverride({ url: 'http://form.example:8791', secret: 'form-secret' });
  const formCfg = remoteContainerConfig();
  check(formCfg.url === 'http://form.example:8791' && formCfg.secret === 'form-secret', 'Boss 表单优先于 env');
  setRemoteContainerConfigOverride(null);
  delete process.env.ONE_AGENT_VPS_AGENT_URL;
  delete process.env.ONE_AGENT_VPS_AGENT_SECRET;

  console.log('— vps-agent 真启动 —');
  const child: ChildProcess = spawn('node', [AGENT_PATH], {
    env: {
      ...process.env,
      ONE_VPS_AGENT_SECRET: TEST_SECRET,
      ONE_VPS_AGENT_PORT: String(TEST_PORT),
      ONE_VPS_AGENT_REPO: process.cwd(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let agentLog = '';
  child.stdout?.on('data', (d: Buffer) => { agentLog += d.toString('utf8'); });
  child.stderr?.on('data', (d: Buffer) => { agentLog += d.toString('utf8'); });

  try {
    check(await waitForAgent(), 'agent 起来了（GET / 有响应）');
    const root = await fetch(`http://127.0.0.1:${TEST_PORT}/`);
    const rootText = await root.text();
    check(root.status === 200 && rootText.includes('ONE VPS Agent'), 'GET / 回固定存活文字');

    const noAuth = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
    check(noAuth.status === 401, '无签名 /health → 401');

    const badSig = signVpsRequest('wrong-secret', '');
    const badAuth = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
      headers: { 'X-One-Timestamp': badSig.timestamp, 'X-One-Signature': badSig.signature },
    });
    check(badAuth.status === 401, '坏签名 /health → 401');

    const goodSig = signVpsRequest(TEST_SECRET, '');
    const health = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
      headers: { 'X-One-Timestamp': goodSig.timestamp, 'X-One-Signature': goodSig.signature },
    });
    const healthJson: any = await health.json().catch(() => ({}));
    check(health.status === 200 && healthJson.ok === true, '好签名 /health → 200 ok');
    check(typeof healthJson.docker === 'boolean' && typeof healthJson.image === 'boolean', '/health 诚实回报 docker/image 布尔');

    const execBody = JSON.stringify({ userId: '00001', argv: ['rm', '-rf', '/'], timeoutMs: 5_000 });
    const execSig = signVpsRequest(TEST_SECRET, execBody);
    const execBad = await fetch(`http://127.0.0.1:${TEST_PORT}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-One-Timestamp': execSig.timestamp, 'X-One-Signature': execSig.signature },
      body: execBody,
    });
    check(execBad.status === 400, '非白名单命令 rm → 400 拒绝');

    console.log('— 网站侧客户端对真 agent —');
    setRemoteContainerConfigOverride({ url: `http://127.0.0.1:${TEST_PORT}`, secret: TEST_SECRET });
    const status = await detectRemoteContainerBackend(true);
    check(status.configured === true, '客户端探测：已配置');
    check(status.available === (healthJson.docker === true && healthJson.image === true), '客户端探测：available 与 agent 实况一致（不假装）');

    let remoteThrew = false;
    let remoteOutcome: any = null;
    try {
      remoteOutcome = await runRemoteContainerCommand('00001', ['node', '--version'], 10_000);
    } catch (err) {
      remoteThrew = true;
      check(err instanceof Error && /[一-鿿]/.test(err.message), '无 Docker 时远程执行抛中文诚实错误');
    }
    if (!remoteThrew) {
      check(typeof remoteOutcome.stdout === 'string' && typeof remoteOutcome.exitCode !== 'undefined', '有 Docker 时远程执行返回完整结果');
    }
    setRemoteContainerConfigOverride(null);
  } finally {
    child.kill('SIGKILL');
    if (process.env.ONE_TEST_VERBOSE) console.log('agent log:\n', agentLog.slice(0, 2000));
  }

  console.log(`\n全部通过：${passed} 项断言。`);
}

main().catch((err) => {
  console.error('测试失败：', err instanceof Error ? err.message : err);
  process.exit(1);
});

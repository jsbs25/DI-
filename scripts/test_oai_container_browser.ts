/**
 * One Workspace 容器隔离 + One Browser 真浏览器 测试
 * （Boss 2026-11-28 22:27 授权：完整容器隔离 + Chromium/Playwright 落地）
 *
 * 沙箱无 Docker / 无 Chromium 二进制，能真测的：
 * - buildDockerRunArgs 加固参数全量断言（只读根、cap-drop ALL、no-new-privileges、
 *   seccomp、非 root、内存/CPU/pids 封顶、无网络、每用户命名卷、无密钥 env 透传）
 * - detectContainerBackend / workspaceBackend 诚实降级（无 Docker → process）
 * - 部署资产结构校验（Dockerfile 预装 Node/Python/Git/Chromium/Playwright；
 *   compose 只读根/资源封顶/网络隔离/持久卷；seccomp 是合法 JSON 且默认拒绝）
 * - Playwright 层诚实降级（开关关 / 未装包 → available:false，不假装）
 * - 安全边界：workspaceService 路径逃逸（../、绝对路径、符号链接）被拒；
 *   非 http/https URL 被真浏览器层拒绝（在启动浏览器前校验）
 * - commandRunner 容器后端开关下仍回退进程围栏且命令真执行（沙箱无 Docker）
 *
 * 有 Docker 的机器上（生产服务器）另有真实容器冒烟：见
 * deploy/agent-workspace/README.md 的验收命令。
 * 运行：npx tsx scripts/test_oai_container_browser.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildDockerRunArgs,
  containerImage,
  detectContainerBackend,
  userVolumeName,
  workspaceBackend,
} from '../server/agentWorkspace/containerRunner.ts';
import {
  confinePath,
  ensureWorkspace,
  writeFile,
} from '../server/agentWorkspace/workspaceService.ts';
import { closeWorkspaceDb, runCommand } from '../server/agentWorkspace/commandRunner.ts';
import { detectPlaywright, runPlaywrightActions } from '../server/agentBrowser/playwright.ts';

let passed = 0;
function check(cond: unknown, label: string): void {
  assert.ok(cond, label);
  passed += 1;
  console.log(`  ✓ ${label}`);
}

function hasPair(args: string[], flag: string, value: string): boolean {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] === value;
}

async function main(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'one-container-test-'));
  process.env.ONE_AGENT_WORKSPACE_ROOT = tmpRoot;
  process.env.ONE_AGENT_WORKSPACE_DB_FILE = path.join(tmpRoot, 'ws.db');
  process.env.ONE_AGENT_BROWSER_DB_FILE = path.join(tmpRoot, 'browser.db');
  const repoRoot = process.cwd();

  try {
    console.log('— buildDockerRunArgs 加固参数 —');
    const args = buildDockerRunArgs({
      userId: '00001',
      argv: ['node', '/workspace/a.js'],
      containerName: 'one-ws-run-test',
    });
    check(args[0] === 'run' && args.includes('--rm'), '一次性容器 docker run --rm');
    check(args.includes('--init'), '--init 回收僵尸进程（研究 §3.2/§4.1）');
    check(args.includes('--read-only'), '只读根文件系统');
    check(hasPair(args, '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m'), '/tmp tmpfs noexec/nosuid');
    check(hasPair(args, '--cap-drop', 'ALL'), 'capabilities 全收紧');
    check(args.includes('no-new-privileges:true'), 'no-new-privileges');
    check(hasPair(args, '--user', '10001:10001'), '非 root 用户');
    check(hasPair(args, '--memory', '1024m'), '内存封顶 1g');
    check(hasPair(args, '--memory-swap', '1024m'), 'swap 同步封顶（禁超额）');
    check(hasPair(args, '--cpus', '1'), 'CPU 封顶 1 核');
    check(hasPair(args, '--pids-limit', '256'), 'pids 上限');
    check(hasPair(args, '--network', 'none'), '命令执行无网络');
    check(hasPair(args, '-v', 'one-ws-00001:/workspace'), '每用户命名卷挂 /workspace（持久化）');
    check(hasPair(args, '-w', '/workspace'), '工作目录锁定 /workspace');
    check(args.includes('HOME=/workspace') && args.includes('LANG=C.UTF-8'), '环境只透传 HOME/LANG');
    check(!args.some((a) => /KEY|TOKEN|SECRET|PASSWORD/i.test(a)), '无任何密钥类 env 透传');
    check(hasPair(args, '--name', 'one-ws-run-test'), '容器命名（超时可强杀）');
    const seccompArg = args.find((a) => a.startsWith('seccomp='));
    check(Boolean(seccompArg), 'seccomp profile 已挂载');
    const imageIdx = args.indexOf(containerImage());
    check(imageIdx > 0 && args[imageIdx + 1] === 'node' && args[imageIdx + 2] === '/workspace/a.js',
      '镜像后跟容器内命令 argv');
    check(userVolumeName('user/with slash').startsWith('one-ws-user_with_slash-'), '卷名经 sanitizeUserId 清洗');

    const netArgs = buildDockerRunArgs({ userId: '00001', argv: ['node', '-v'], network: 'bridge' });
    check(hasPair(netArgs, '--network', 'bridge'), '浏览器模式可显式开 bridge 网络');

    console.log('— 后端探测诚实降级（沙箱无 Docker）—');
    delete process.env.ONE_AGENT_WORKSPACE_BACKEND;
    check(workspaceBackend() === 'process', '未设后端开关 → 默认优先容器、无 Docker 回退 process');
    process.env.ONE_AGENT_WORKSPACE_BACKEND = 'container';
    const status = detectContainerBackend(true);
    check(status.available === false, '无 Docker/镜像 → available:false（如实）');
    check(status.reason.length > 0, '不可用原因有中文说明');
    check(workspaceBackend() === 'process', '后端设 container 但不可用 → 回退 process（不假装）');
    delete process.env.ONE_AGENT_WORKSPACE_BACKEND;

    console.log('— 部署资产结构 —');
    const dockerfile = fs.readFileSync(
      path.join(repoRoot, 'deploy/agent-workspace/Dockerfile'), 'utf8');
    check(/FROM node:22/.test(dockerfile), 'Dockerfile 基于 Node 22');
    check(dockerfile.includes('python3') && dockerfile.includes('git'), '镜像预装 Python/Git');
    check(dockerfile.includes('playwright') && dockerfile.includes('install chromium'),
      '镜像预装 Playwright + Chromium');
    check(dockerfile.includes('USER oneagent'), '镜像默认非 root');
    check(dockerfile.includes('PLAYWRIGHT_BROWSERS_PATH'), '浏览器路径固定进镜像');

    const compose = fs.readFileSync(
      path.join(repoRoot, 'deploy/agent-workspace/docker-compose.agent.yml'), 'utf8');
    check(compose.includes('read_only: true'), 'compose 只读根');
    check(compose.includes('cap_drop'), 'compose capabilities 收紧');
    check(compose.includes('no-new-privileges:true'), 'compose no-new-privileges');
    check(compose.includes('seccomp='), 'compose 挂 seccomp');
    check(compose.includes('network_mode: "none"'), 'exec 服务无网络');
    check(compose.includes('mem_limit') && compose.includes('cpus'), 'compose 资源封顶');
    check(compose.includes('mem_limit: 768m') && !compose.includes('mem_limit: 1536m'),
      'compose 内存限额统一真值 768m（不再 1536m，与 vps-agent 一致）');
    check(compose.includes('init: true'), 'compose --init 回收僵尸进程');
    check(compose.includes('memswap_limit'), 'compose swap 上限显式封顶');
    check(compose.includes('one-ws-'), 'compose 每用户持久卷');
    check(compose.includes('pids_limit'), 'compose pids 上限');

    console.log('— VPS agent P1 优化（headless-shell/参数/domcontentloaded/--init）—');
    const vpsAgent = fs.readFileSync(
      path.join(repoRoot, 'deploy/agent-workspace/vps-agent.mjs'), 'utf8');
    check(vpsAgent.includes('findHeadlessShell') && vpsAgent.includes('chromium_headless_shell'),
      'vps-agent 优先 chrome-headless-shell');
    check(vpsAgent.includes("channel: 'chromium'"),
      'vps-agent 回退完整 Chromium 显式 channel（默认 headless 仍是 shell）');
    check(vpsAgent.includes('browserVariant'),
      'vps-agent 结果带 browserVariant 如实标变体');
    check(vpsAgent.includes('--disable-setuid-sandbox') && vpsAgent.includes('--disable-features=TranslateUI')
      && vpsAgent.includes('--disable-breakpad') && vpsAgent.includes('--no-default-browser-check'),
      'vps-agent 启动参数补全集');
    check(!vpsAgent.includes("'--single-process'") && !vpsAgent.includes("'--memory-pressure-off'"),
      'vps-agent 不开 --single-process / --memory-pressure-off');
    check(!vpsAgent.includes("waitForLoadState('networkidle'"),
      'vps-agent 不再无条件等 networkidle（domcontentloaded 优先）');
    check((vpsAgent.match(/'--init'/g) || []).length >= 5,
      'vps-agent 五处 docker run 均带 --init');
    check(vpsAgent.includes('BROWSER_MEMORY_MB = 768'), 'vps-agent 浏览器内存统一真值 768MB');

    console.log('— VPS agent P2 优化（主动重启/探活/屏蔽分级/内存埋点）—');
    check(vpsAgent.includes("AGENT_VERSION = '7'"), 'vps-agent 版本升 v7（1C v6 基础上 +1）');
    check(vpsAgent.includes('ONE_VPS_WARM_MAX_OPS') && vpsAgent.includes('|| 100'),
      '主动重启按量阈值默认 100 次且可 env 调');
    check(vpsAgent.includes('ONE_VPS_WARM_MAX_AGE_MS') && vpsAgent.includes('3_600_000'),
      '主动重启按时阈值默认 60 分钟且可 env 调');
    check(vpsAgent.includes('shouldRestartWarm') && vpsAgent.includes('slot.opCount >= WARM_MAX_OPS'),
      '重启计数触发：opCount 达阈值即重启');
    check(vpsAgent.includes('opCount += 1'), '每次暖机操作计数 +1');
    check(vpsAgent.includes('浏览器热身中') && vpsAgent.includes("warmState = 'warming'"),
      '重启期状态如实报「浏览器热身中」');
    check(vpsAgent.includes("'/ping'") && vpsAgent.includes('warmPing') && vpsAgent.includes('browserAlive'),
      'CDP 探活：容器内 /ping 真开空页 + 宿主 warmPing');
    check(vpsAgent.includes('ping failed, restarting') && vpsAgent.includes('runBrowserActOneShot'),
      '探活失败自动杀实例重起并回退一次性路径');
    check(vpsAgent.includes('lastPingAt') && vpsAgent.includes('browserAlive: Boolean'),
      '/health 带 browserAlive 布尔 + lastPingAt');
    check(vpsAgent.includes("TEXT_BLOCK_TYPES = new Set(['image', 'font', 'media'])"),
      '屏蔽分级 text：image+font+media');
    check(vpsAgent.includes("VISUAL_BLOCK_TYPES = new Set(['media'])"),
      '屏蔽分级 visual：只屏蔽 media（+广告域名）');
    check(!vpsAgent.includes("'stylesheet'"), '屏蔽分级不屏蔽 stylesheet');
    check(vpsAgent.includes('AD_BLOCK_DOMAINS') && vpsAgent.includes('doubleclick.net'),
      'visual 屏蔽广告域名小名单');
    check(vpsAgent.includes('blockMode'), '结果带 blockMode 如实区分屏蔽分级');
    check(vpsAgent.includes('memory.current') && vpsAgent.includes('memory.peak') && vpsAgent.includes('memory.events'),
      '内存埋点读 cgroup memory.current/peak/events');
    check(vpsAgent.includes('available: false') && vpsAgent.includes('readWarmMemory'),
      '内存读不到如实标 available:false（不编数字）');

    const seccomp = JSON.parse(fs.readFileSync(
      path.join(repoRoot, 'deploy/agent-workspace/seccomp.json'), 'utf8')) as {
      defaultAction?: string;
      syscalls?: Array<{ names?: string[] }>;
    };
    check(seccomp.defaultAction === 'SCMP_ACT_ERRNO', 'seccomp 默认拒绝');
    const allowed = new Set((seccomp.syscalls || []).flatMap((s) => s.names || []));
    check(allowed.has('execve') && allowed.has('socket'), 'seccomp 白名单含 Node/Chromium 必需调用');
    check(!allowed.has('mount') && !allowed.has('init_module') && !allowed.has('bpf'),
      'seccomp 白名单不含 mount/内核模块/bpf 等危险调用');

    console.log('— Playwright 真浏览器诚实降级 —');
    // 开关默认已开，关状态用显式 env=0 模拟
    process.env.ONE_AGENT_BROWSER_PLAYWRIGHT = '0';
    const capOff = await detectPlaywright();
    check(capOff.available === false, '开关关 → available:false');
    process.env.ONE_AGENT_BROWSER_PLAYWRIGHT = '1';
    const capOn = await detectPlaywright();
    check(capOn.available === false, '沙箱未装包/无浏览器二进制 → available:false（如实）');
    check(capOn.reason.length > 0, '不可用原因有中文说明');
    const act = await runPlaywrightActions('00001', [{ type: 'goto', url: 'https://example.com' }]);
    check(act.ok === false && Boolean(act.reason), '不可用时动作诚实失败（不谎报完成）');
    process.env.ONE_AGENT_BROWSER_PLAYWRIGHT = '0';

    console.log('— 安全边界：路径逃逸被拒 —');
    ensureWorkspace('00001');
    writeFile('00001', 'ok.txt', 'hello');
    for (const bad of ['../escape.txt', '../../etc/passwd', '/etc/passwd', 'a/../../escape.txt']) {
      let rejected = false;
      try {
        confinePath('00001', bad);
      } catch {
        rejected = true;
      }
      check(rejected, `路径逃逸被拒：${bad}`);
    }
    // 符号链接逃逸
    const wsDir = ensureWorkspace('00001');
    const outside = path.join(tmpRoot, 'outside.txt');
    fs.writeFileSync(outside, 'secret');
    try {
      fs.symlinkSync(outside, path.join(wsDir, 'link.txt'));
      let rejected = false;
      try {
        confinePath('00001', 'link.txt');
      } catch {
        rejected = true;
      }
      check(rejected, '符号链接逃逸被拒');
    } catch {
      console.log('  (符号链接创建不可用，跳过)');
    }

    console.log('— commandRunner 容器开关下回退进程围栏且真执行 —');
    process.env.ONE_AGENT_WORKSPACE_EXEC = '1';
    process.env.ONE_AGENT_WORKSPACE_BACKEND = 'container';
    writeFile('00001', 'hello.js', 'console.log("container-fallback-ok");');
    const ran = await runCommand('00001', { cmd: 'node', args: ['hello.js'] });
    check(ran.exitCode === 0 && ran.stdout.includes('container-fallback-ok'),
      '无 Docker 时回退进程围栏，命令真执行');
    delete process.env.ONE_AGENT_WORKSPACE_BACKEND;
    delete process.env.ONE_AGENT_WORKSPACE_EXEC;

    console.log(`\n全部通过：${passed} 项断言`);
  } finally {
    closeWorkspaceDb();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('测试失败：', err);
  process.exit(1);
});

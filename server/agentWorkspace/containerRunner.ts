/**
 * One Workspace · 容器隔离执行层（完整容器隔离，Boss 2026-11-28 22:27 授权）
 *
 * 把「进程 + 目录围栏」升级为操作系统级容器隔离：每条命令在一次性
 * `docker run --rm` 容器里执行，加固参数固定为：
 * - 只读根文件系统（--read-only），仅每用户命名卷挂 /workspace 可写，
 *   /tmp 为 tmpfs（noexec/nosuid/256m）
 * - --cap-drop ALL、no-new-privileges、seccomp 白名单 profile
 * - 非 root 用户 10001:10001
 * - 资源封顶：内存（默认 1g）、CPU（默认 1 核）、pids-limit 256
 * - 网络：命令执行默认 --network none（浏览器走 agentBrowser/playwright 层，
 *   其容器/上下文单独出网，见 deploy/agent-workspace/docker-compose.agent.yml）
 * - 环境只透传 HOME/LANG，绝不透传任何密钥类 env
 * - 每用户命名卷 one-ws-<sanitizedUserId>：容器删掉文件不丢（持久化）
 *
 * 开关：ONE_AGENT_WORKSPACE_BACKEND === 'container' 时 commandRunner 走本层；
 * 本机无 Docker / 镜像不存在时 detectContainerBackend() 诚实报不可用，
 * commandRunner 回退进程围栏（不假装容器隔离）。镜像构建与服务器安装步骤见
 * deploy/agent-workspace/README.md。
 *
 * 可调环境变量：
 * - ONE_AGENT_WORKSPACE_IMAGE（默认 one-agent-workspace:latest）
 * - ONE_AGENT_WORKSPACE_CONTAINER_MEMORY_MB（默认 1024，范围 256–8192）
 * - ONE_AGENT_WORKSPACE_CONTAINER_CPUS（默认 1，范围 0.25–8）
 * - ONE_AGENT_WORKSPACE_SECCOMP（默认 deploy/agent-workspace/seccomp.json）
 * - ONE_AGENT_WORKSPACE_DOCKER_BIN（默认 docker）
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeUserId } from './workspaceService.ts';
import { remoteContainerStatusCached } from './remoteContainerRunner.ts';

const MAX_OUTPUT_BYTES = 256 * 1024;
const TRUNCATION_NOTE = '\n[ONE AI 提示：输出过长，已截断]';

export interface ContainerBackendStatus {
  available: boolean;
  reason: string;
  version?: string;
  image: string;
}

export interface ContainerRunOutcome {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
  stdoutBytes: number;
  stderrBytes: number;
}

export function containerImage(): string {
  return (process.env.ONE_AGENT_WORKSPACE_IMAGE || 'one-agent-workspace:latest').trim();
}

function dockerBin(): string {
  return (process.env.ONE_AGENT_WORKSPACE_DOCKER_BIN || 'docker').trim() || 'docker';
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function clampFloat(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function containerMemoryMb(): number {
  return clampInt(process.env.ONE_AGENT_WORKSPACE_CONTAINER_MEMORY_MB, 1024, 256, 8192);
}

export function containerCpus(): number {
  return clampFloat(process.env.ONE_AGENT_WORKSPACE_CONTAINER_CPUS, 1, 0.25, 8);
}

export function seccompProfilePath(): string {
  const fromEnv = (process.env.ONE_AGENT_WORKSPACE_SECCOMP || '').trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.resolve(process.cwd(), 'deploy/agent-workspace/seccomp.json');
}

/** 每用户持久化命名卷（容器删掉文件不丢） */
export function userVolumeName(userId: string): string {
  return `one-ws-${sanitizeUserId(userId)}`;
}

let cachedStatus: ContainerBackendStatus | null = null;
let cachedAt = 0;
const STATUS_TTL_MS = 30_000;

/** 探测本机 Docker 与工作空间镜像是否可用（30 秒缓存；测试可用 force 绕过） */
export function detectContainerBackend(force = false): ContainerBackendStatus {
  const now = Date.now();
  if (!force && cachedStatus && now - cachedAt < STATUS_TTL_MS) return cachedStatus;
  const image = containerImage();
  let status: ContainerBackendStatus;
  const ver = spawnSync(dockerBin(), ['--version'], { encoding: 'utf8', timeout: 5_000 });
  if (ver.error || ver.status !== 0) {
    status = {
      available: false,
      reason: '本机没有可用的 Docker，容器隔离未启用（回退进程围栏）。',
      image,
    };
  } else {
    const version = String(ver.stdout || '').trim().split('\n')[0];
    const img = spawnSync(dockerBin(), ['image', 'inspect', image], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    if (img.error || img.status !== 0) {
      status = {
        available: false,
        reason: `Docker 可用但工作空间镜像 ${image} 还没构建（见 deploy/agent-workspace/README.md）。`,
        version,
        image,
      };
    } else {
      status = { available: true, reason: '容器隔离可用。', version, image };
    }
  }
  cachedStatus = status;
  cachedAt = now;
  return status;
}

/** 当前生效后端：VPS 远程容器健康时优先远程（Boss 2026-11-29 02:09 授权对接），
 *  其次本机 Docker 容器，未就绪时诚实回退进程围栏；
 *  env ONE_AGENT_WORKSPACE_BACKEND=process 可强制进程回滚。 */
export function workspaceBackend(): 'remote' | 'container' | 'process' {
  if (process.env.ONE_AGENT_WORKSPACE_BACKEND === 'process') return 'process';
  if (remoteContainerStatusCached()?.available) return 'remote';
  return detectContainerBackend().available ? 'container' : 'process';
}

/**
 * 构建加固版 `docker run` 参数（纯函数，测试直接断言）。
 * argv 为容器内要执行的命令（已过 commandRunner 白名单校验）。
 */
export function buildDockerRunArgs(opts: {
  userId: string;
  argv: string[];
  containerName?: string;
  image?: string;
  memoryMb?: number;
  cpus?: number;
  seccompPath?: string;
  network?: 'none' | 'bridge';
}): string[] {
  const image = opts.image || containerImage();
  const memoryMb = opts.memoryMb ?? containerMemoryMb();
  const cpus = opts.cpus ?? containerCpus();
  const seccomp = opts.seccompPath ?? seccompProfilePath();
  const network = opts.network ?? 'none';
  const args: string[] = [
    'run',
    '--rm',
    '--init', // tini 作 PID 1 回收僵尸进程（2026-11-30 研究 §3.2/§4.1，与 VPS agent 对齐）
    '--read-only',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=256m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--user',
    '10001:10001',
    '--memory',
    `${memoryMb}m`,
    '--memory-swap',
    `${memoryMb}m`,
    '--cpus',
    String(cpus),
    '--pids-limit',
    '256',
    '--network',
    network,
    '-v',
    `${userVolumeName(opts.userId)}:/workspace`,
    '-w',
    '/workspace',
    '-e',
    'HOME=/workspace',
    '-e',
    'LANG=C.UTF-8',
  ];
  if (fs.existsSync(seccomp)) {
    args.push('--security-opt', `seccomp=${seccomp}`);
  }
  if (opts.containerName) {
    args.push('--name', opts.containerName);
  }
  args.push(image, ...opts.argv);
  return args;
}

/**
 * 在一次性加固容器里执行命令。调用方（commandRunner）已做白名单与围栏校验；
 * 本层只负责容器生命周期、超时强杀、输出封顶。容器不可用时抛错由调用方回退。
 */
export async function runContainerCommand(
  userId: string,
  argv: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ContainerRunOutcome> {
  const status = detectContainerBackend();
  if (!status.available) {
    throw new Error(status.reason);
  }
  const containerName = `one-ws-run-${randomUUID().slice(0, 8)}`;
  const dockerArgs = buildDockerRunArgs({ userId, argv, containerName });

  return new Promise<ContainerRunOutcome>((resolve) => {
    let stdoutBuf = Buffer.alloc(0);
    let stderrBuf = Buffer.alloc(0);
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let settled = false;

    const child = spawn(dockerBin(), dockerArgs, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killContainer = () => {
      spawnSync(dockerBin(), ['kill', containerName], { timeout: 5_000 });
      try {
        child.kill('SIGKILL');
      } catch {}
    };

    const onAbort = () => {
      killContainer();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (exitCode: number | null, signalName: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      let stdout = stdoutBuf.toString('utf8');
      let stderr = stderrBuf.toString('utf8');
      if (truncated) {
        if (stdoutBytes > MAX_OUTPUT_BYTES) stdout += TRUNCATION_NOTE;
        if (stderrBytes > MAX_OUTPUT_BYTES) stderr += TRUNCATION_NOTE;
      }
      resolve({
        exitCode,
        signal: signalName,
        stdout,
        stderr,
        truncated,
        timedOut,
        stdoutBytes,
        stderrBytes,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killContainer();
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBuf.length < MAX_OUTPUT_BYTES) {
        const room = MAX_OUTPUT_BYTES - stdoutBuf.length;
        stdoutBuf = Buffer.concat([stdoutBuf, chunk.subarray(0, room)]);
      }
      if (stdoutBytes > MAX_OUTPUT_BYTES) truncated = true;
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBuf.length < MAX_OUTPUT_BYTES) {
        const room = MAX_OUTPUT_BYTES - stderrBuf.length;
        stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, room)]);
      }
      if (stderrBytes > MAX_OUTPUT_BYTES) truncated = true;
    });
    child.on('error', (err) => {
      stderrBuf = Buffer.concat([
        stderrBuf,
        Buffer.from(`ONE AI 无法启动容器：${err.message}`, 'utf8'),
      ]);
      finish(null, null);
    });
    child.on('close', (code, signal) => {
      finish(code, signal);
    });
  });
}

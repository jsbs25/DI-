/**
 * One Workspace · 受控命令执行层
 *
 * ONE AUTONOMOUS INTELLIGENCE 子任务 C：构建/测试环境所需的命令执行。
 * 安全约束（规格铁律）：
 * - 只允许白名单命令，spawn 数组参数，绝不走 shell 字符串（shell: false）
 * - 白名单：node（仅运行工作区内 .js/.mjs 文件）、npm（仅 run test|build|lint
 *   与 --version）、npx tsc --noEmit、git（仅 status|log|diff|branch
 *   --show-current 只读子命令）、python3 --version、只读信息命令
 *   date/uname/whoami/hostname/pwd/ls/cat（严格参数形态，见 isAllowedCommand）
 * - 环境变量只透传 PATH / HOME（指向工作区）/ LANG，绝不透传任何密钥类 env
 * - 超时默认 60s、上限 300s；输出上限 256KB（截断并注明）；cwd 锁定工作区；
 *   进程组 kill（detached + kill(-pid)）；node 进程 V8 老生代内存封顶
 *   （默认 256MB，ONE_AGENT_WORKSPACE_NODE_MEMORY_MB 可调 64–2048，
 *   npm/npx 经 NODE_OPTIONS 下传）
 * - 并发上限每用户 2；每次执行写审计（agent_workspace_jobs 表：用户、命令、
 *   退出码、耗时、输出摘要哈希）
 *
 * 开关：执行要求 ONE_AGENT_WORKSPACE_EXEC === '1'（本层强制校验，路由层与
 * 工具层另有门控）。DB：node:sqlite 自开连接，路径与其它模块一致
 * （EARTH_ONE_AI_DB_FILE || server_data/one_ai.db），只建 agent_workspace_jobs
 * 表；测试可用 ONE_AGENT_WORKSPACE_DB_FILE 指向临时 DB。
 *
 * 诚实边界：默认后端仍是「进程 + 目录围栏」；设 ONE_AGENT_WORKSPACE_BACKEND=
 * container 且服务器装好 Docker + 工作空间镜像后，命令改走一次性加固容器
 * （见 containerRunner.ts：只读根、cap-drop ALL、seccomp、非 root、资源封顶、
 * 无网络、每用户命名卷持久化），这才是操作系统级隔离。Docker 不可用时
 * workspaceBackend() 诚实回退进程围栏，不假装容器隔离。生产
 * 服务器资源有限（小规格 VPS），并发与超时上限即为资源保护。
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  WorkspaceError,
  confinePath,
  ensureWorkspace,
  sanitizeUserId,
} from './workspaceService.ts';
import { runContainerCommand, workspaceBackend } from './containerRunner.ts';
import { runRemoteContainerCommand } from './remoteContainerRunner.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { redactSecrets } from '../ai/executionTrace.ts';

export interface RunCommandInput {
  cmd: string;
  args: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface RunCommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  jobId: string;
  timedOut?: boolean;
  cancelled?: boolean;
  signal?: string | null;
  /** 实际执行后端（remote=VPS 远程容器，container=本机容器，process=进程围栏）；回退时如实标 process */
  backend?: 'remote' | 'container' | 'process';
}

const cmdPerfSamples: number[] = [];
let cmdTotalRuns = 0;
let cmdFailedRuns = 0;
let cmdCancelledRuns = 0;

export function getCommandRunnerMetrics(): {
  backend: 'remote' | 'container' | 'process';
  totalRuns: number;
  failedRuns: number;
  cancelledRuns: number;
  activeUsers: number;
  p50Ms: number;
  p95Ms: number;
} {
  const sorted = [...cmdPerfSamples].sort((a, b) => a - b);
  const pct = (q: number) =>
    sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))].toFixed(2)) : 0;
  return {
    backend: workspaceBackend(),
    totalRuns: cmdTotalRuns,
    failedRuns: cmdFailedRuns,
    cancelledRuns: cmdCancelledRuns,
    activeUsers: runningByUser.size,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
  };
}

export interface WorkspaceJobRecord {
  id: string;
  userId: string;
  cmd: string;
  args: string[];
  exitCode: number | null;
  durationMs: number;
  outputHash: string;
  stdoutBytes: number;
  stderrBytes: number;
  truncated: boolean;
  timedOut: boolean;
  createdAt: string;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 300_000;
const MIN_TIMEOUT_MS = 1_000;
const DEFAULT_NODE_MEMORY_MB = 256;
const MIN_NODE_MEMORY_MB = 64;
const MAX_NODE_MEMORY_MB = 2048;

/** 工作区 node 进程的 V8 老生代上限（MB）：环境变量可调，钳制在 64–2048。 */
export function resolveNodeMemoryMb(): number {
  const raw = Number(process.env.ONE_AGENT_WORKSPACE_NODE_MEMORY_MB);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_NODE_MEMORY_MB;
  return Math.min(MAX_NODE_MEMORY_MB, Math.max(MIN_NODE_MEMORY_MB, Math.floor(raw)));
}
const MAX_OUTPUT_BYTES = 256 * 1024;
const MAX_CONCURRENT_PER_USER = 2;
const TRUNCATION_NOTE = '\n…（ONE AI 提示：输出已截断，超过 256KB 上限）';

const NPM_RUN_SCRIPTS = new Set(['test', 'build', 'lint']);
const GIT_STATUS_FLAGS = new Set(['--short', '-s', '--porcelain', '--branch', '-b']);
const GIT_DIFF_FLAGS = new Set([
  '--stat',
  '--shortstat',
  '--name-only',
  '--name-status',
  '--cached',
  '--staged',
]);

function isSafeGitLogArgs(rest: string[]): boolean {
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--oneline' || a === '--stat' || a === '--name-only' || a === '--decorate') continue;
    if (/^--max-count=\d+$/.test(a)) continue;
    if (/^-\d+$/.test(a)) continue;
    if (a === '-n') {
      const next = rest[i + 1];
      if (next === undefined || !/^\d+$/.test(next)) return false;
      i += 1;
      continue;
    }
    return false;
  }
  return true;
}

/**
 * 白名单校验（纯函数，导出供测试）：只判断命令形态，不碰文件系统。
 * node 的脚本路径是否真在工作区内，由 runCommand 经 confinePath 再校验。
 */
export function isAllowedCommand(cmd: string, args: string[]): boolean {
  if (typeof cmd !== 'string' || !cmd) return false;
  if (cmd.includes('/') || cmd.includes('\\') || cmd.includes('\0')) return false;
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string' || a.includes('\0'))) {
    return false;
  }
  switch (cmd) {
    case 'node': {
      // 仅运行工作区内 .js/.mjs 文件：恰好一个相对路径参数，禁止 -e/--eval 等开关
      if (args.length !== 1) return false;
      const target = args[0];
      if (!target || target.startsWith('-')) return false;
      if (path.isAbsolute(target) || /^[a-zA-Z]:[\\/]/.test(target)) return false;
      return /\.(js|mjs)$/.test(target);
    }
    case 'npm': {
      if (args.length === 1 && args[0] === '--version') return true;
      if (args.length === 2 && args[0] === 'run' && NPM_RUN_SCRIPTS.has(args[1])) return true;
      return false;
    }
    case 'npx': {
      return args.length === 2 && args[0] === 'tsc' && args[1] === '--noEmit';
    }
    case 'git': {
      if (args.length === 0) return false;
      // 任何参数出现 .. 一律拒（防路径穿越式 pathspec）
      if (args.some((a) => a.includes('..'))) return false;
      const [sub, ...rest] = args;
      if (sub === 'status') return rest.every((a) => GIT_STATUS_FLAGS.has(a));
      if (sub === 'log') return isSafeGitLogArgs(rest);
      if (sub === 'diff') return rest.every((a) => GIT_DIFF_FLAGS.has(a));
      if (sub === 'branch') return rest.length === 1 && rest[0] === '--show-current';
      return false;
    }
    case 'python3': {
      if (args.length === 1 && args[0] === '--version') return true;
      if (args.length !== 1) return false;
      const target = args[0];
      if (!target || target.startsWith('-')) return false;
      if (path.isAbsolute(target) || /^[a-zA-Z]:[\\/]/.test(target)) return false;
      return /\.py$/.test(target);
    }
    case 'date': {
      // 只读时间显示：允许 -u/--utc/-R/--rfc-email 与 +格式串（格式串只允许字母数字与 %:_./-）
      return args.every(
        (a) => a === '-u' || a === '--utc' || a === '-R' || a === '--rfc-email' || /^\+[A-Za-z0-9%:_.\/-]+$/.test(a)
      );
    }
    case 'uname': {
      // 只读系统信息：短开关组合或长开关，禁止其它参数
      return args.every(
        (a) =>
          /^-[asnrvmpio]+$/.test(a) ||
          ['--all', '--sysname', '--nodename', '--release', '--version', '--machine', '--processor', '--hardware-platform', '--operating-system'].includes(a)
      );
    }
    case 'whoami':
    case 'hostname':
    case 'pwd': {
      return args.length === 0;
    }
    case 'ls': {
      // 只读列目录：只允许 -l/-a/-h/-1 组合开关与裸文件名（无路径分隔符、无 ..）
      return args.every(
        (a) => /^-[lah1]+$/.test(a) || (!a.startsWith('-') && !a.includes('/') && !a.includes('\\') && !a.includes('..'))
      );
    }
    case 'cat': {
      // 只读看文件：恰好一个裸文件名（无路径分隔符、无 ..，不以 - 开头）
      if (args.length !== 1) return false;
      const target = args[0];
      return Boolean(target) && !target.startsWith('-') && !target.includes('/') && !target.includes('\\') && !target.includes('..');
    }
    default:
      return false;
  }
}

/** 白名单清单（供汇报/工具说明引用） */
export const ALLOWED_COMMANDS_SUMMARY: string[] = [
  'node <工作区内相对路径 .js/.mjs 文件>（恰好一个参数，禁止 -e 等开关）',
  'npm --version',
  'npm run test | npm run build | npm run lint',
  'npx tsc --noEmit',
  'git status [--short|-s|--porcelain|--branch|-b]',
  'git log [--oneline|--stat|--name-only|--decorate|-n <数字>|--max-count=<数字>|-<数字>]',
  'git diff [--stat|--shortstat|--name-only|--name-status|--cached|--staged]',
  'git branch --show-current',
  'python3 --version | python3 <工作区内相对路径 .py 文件>（恰好一个参数，禁止 -c 等开关）',
  'date [-u|--utc|-R|--rfc-email|+格式（如 +%s)]',
  'uname [-a|-s|-n|-r|-v|-m|-p|-i|-o 组合或长开关]',
  'whoami | hostname | pwd',
  'ls [-l|-a|-h|-1] [裸文件名]',
  'cat <裸文件名>',
];

/* ---------------- 审计 DB（node:sqlite 自开连接，只建一张表） ---------------- */

let cachedDb: DatabaseSync | null = null;
let cachedDbPath = '';

function resolveDbPath(): string {
  const override = String(process.env.ONE_AGENT_WORKSPACE_DB_FILE || '').trim();
  if (override) return path.resolve(override);
  const fromAi = String(process.env.EARTH_ONE_AI_DB_FILE || '').trim();
  if (fromAi) return path.resolve(fromAi);
  const dataDir = process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data');
  return path.join(dataDir, 'one_ai.db');
}

function getDb(): DatabaseSync {
  const dbPath = resolveDbPath();
  if (cachedDb && cachedDbPath === dbPath) return cachedDb;
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // 忽略关闭失败
    }
    cachedDb = null;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_workspace_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      cmd TEXT NOT NULL,
      args_json TEXT NOT NULL DEFAULT '[]',
      exit_code INTEGER,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      output_hash TEXT NOT NULL DEFAULT '',
      stdout_bytes INTEGER NOT NULL DEFAULT 0,
      stderr_bytes INTEGER NOT NULL DEFAULT 0,
      truncated INTEGER NOT NULL DEFAULT 0,
      timed_out INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_ws_jobs_user_time
      ON agent_workspace_jobs(user_id, created_at);
  `);
  cachedDb = db;
  cachedDbPath = dbPath;
  return db;
}

/** 关闭审计 DB 连接（测试清理用；生产可不调用） */
export function closeWorkspaceDb(): void {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // 忽略关闭失败
    }
    cachedDb = null;
    cachedDbPath = '';
  }
}

function recordJob(rec: WorkspaceJobRecord): void {
  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO agent_workspace_jobs
        (id, user_id, cmd, args_json, exit_code, duration_ms, output_hash,
         stdout_bytes, stderr_bytes, truncated, timed_out, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rec.id,
      rec.userId,
      rec.cmd,
      JSON.stringify(rec.args),
      rec.exitCode,
      rec.durationMs,
      rec.outputHash,
      rec.stdoutBytes,
      rec.stderrBytes,
      rec.truncated ? 1 : 0,
      rec.timedOut ? 1 : 0,
      rec.createdAt
    );
  } catch {
    // 审计写入失败不阻断命令结果返回（但正常情况下不应发生）
  }
}

/** 查询某用户的执行记录（新到旧） */
export function listWorkspaceJobs(userId: string, limit = 20): WorkspaceJobRecord[] {
  const safeLimit = Math.min(Math.max(Math.floor(Number(limit) || 20), 1), 100);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM agent_workspace_jobs WHERE user_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`
    )
    .all(sanitizeUserId(userId), safeLimit) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let args: string[] = [];
    try {
      const parsed = JSON.parse(String(r.args_json || '[]'));
      if (Array.isArray(parsed)) args = parsed.map((x) => String(x));
    } catch {
      args = [];
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      cmd: String(r.cmd),
      args,
      exitCode: r.exit_code === null || r.exit_code === undefined ? null : Number(r.exit_code),
      durationMs: Number(r.duration_ms || 0),
      outputHash: String(r.output_hash || ''),
      stdoutBytes: Number(r.stdout_bytes || 0),
      stderrBytes: Number(r.stderr_bytes || 0),
      truncated: Number(r.truncated || 0) === 1,
      timedOut: Number(r.timed_out || 0) === 1,
      createdAt: String(r.created_at),
    };
  });
}

/* ---------------- 命令执行 ---------------- */

const runningByUser = new Map<string, number>();

function killProcessGroup(child: ChildProcess): void {
  if (!child.pid) {
    try {
      child.kill('SIGKILL');
    } catch {
      // 已退出
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // 已退出
    }
  }
  setTimeout(() => {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // 已退出
      }
    }
  }, 2_000).unref?.();
}

/**
 * 执行白名单命令。要求 ONE_AGENT_WORKSPACE_EXEC === '1'（本层强制）。
 * cwd 锁定用户工作区；环境只透传 PATH/HOME(工作区)/LANG。
 */
export async function runCommand(
  userId: string,
  input: RunCommandInput
): Promise<RunCommandResult> {
  if (!isOneAiSwitchOn('ONE_AGENT_WORKSPACE_EXEC')) {
    throw new WorkspaceError('EXEC_DISABLED', 'ONE AI 提示：命令执行未启用。');
  }
  const cmd = String(input?.cmd ?? '');
  const args = Array.isArray(input?.args) ? input.args.map((a) => String(a)) : [];
  if (!isAllowedCommand(cmd, args)) {
    throw new WorkspaceError(
      'COMMAND_FORBIDDEN',
      'ONE AI 拒绝执行：该命令不在允许清单内。'
    );
  }
  const safeUser = sanitizeUserId(userId);
  const wsDir = ensureWorkspace(userId);

  // node：脚本路径必须经围栏校验且为工作区内真实文件，spawn 用绝对路径
  // 内存上限：V8 老生代封顶，防止工作区脚本吃光宿主内存拖垮服务进程
  const nodeMemoryMb = resolveNodeMemoryMb();
  let spawnArgs = args;
  if (cmd === 'node') {
    const scriptAbs = confinePath(userId, args[0]);
    let st: fs.Stats;
    try {
      st = fs.statSync(scriptAbs);
    } catch {
      throw new WorkspaceError('NOT_FOUND', 'ONE AI 没找到要运行的脚本文件。');
    }
    if (!st.isFile()) {
      throw new WorkspaceError('INVALID', 'ONE AI 提示：要运行的不是文件。');
    }
    spawnArgs = [`--max-old-space-size=${nodeMemoryMb}`, scriptAbs];
  } else if (cmd === 'python3' && args[0] !== '--version') {
    const pyAbs = confinePath(userId, args[0]);
    let st: fs.Stats;
    try {
      st = fs.statSync(pyAbs);
    } catch {
      throw new WorkspaceError('NOT_FOUND', 'ONE AI 没找到要运行的 Python 脚本文件。');
    }
    if (!st.isFile()) {
      throw new WorkspaceError('INVALID', 'ONE AI 提示：要运行的不是文件。');
    }
    spawnArgs = ['-I', pyAbs];
  }

  const running = runningByUser.get(safeUser) || 0;
  if (running >= MAX_CONCURRENT_PER_USER) {
    throw new WorkspaceError(
      'CONCURRENCY',
      'ONE AI 提示：同时运行的命令已达上限，请等当前命令结束后再试。'
    );
  }

  const requestedTimeout = Number(input?.timeoutMs);
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? Math.min(Math.max(Math.floor(requestedTimeout), MIN_TIMEOUT_MS), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;

  const jobId = randomUUID();
  const startedAt = Date.now();
  runningByUser.set(safeUser, running + 1);

  const childEnv: Record<string, string> = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: wsDir,
    LANG: process.env.LANG || 'C.UTF-8',
  };
  if (cmd === 'npm' || cmd === 'npx') {
    childEnv.NODE_OPTIONS = `--max-old-space-size=${nodeMemoryMb}`;
  }

  const backend = workspaceBackend();
  let actualBackend: 'remote' | 'container' | 'process' = 'process';
  if (backend === 'remote') actualBackend = 'remote';
  else if (backend === 'container') actualBackend = 'container';
  const containerArgv: string[] =
    cmd === 'node'
      ? [
          'node',
          `--max-old-space-size=${nodeMemoryMb}`,
          `/workspace/${path.relative(wsDir, confinePath(userId, args[0])).split(path.sep).join('/')}`,
        ]
      : cmd === 'python3' && args[0] !== '--version'
        ? [
            'python3',
            '-I',
            `/workspace/${path.relative(wsDir, confinePath(userId, args[0])).split(path.sep).join('/')}`,
          ]
        : [cmd, ...args];

  const runProcess = () => new Promise<{
      exitCode: number | null;
      signal: string | null;
      stdout: string;
      stderr: string;
      truncated: boolean;
      timedOut: boolean;
      cancelled: boolean;
      stdoutBytes: number;
      stderrBytes: number;
    }>((resolve) => {
      if (input.signal?.aborted) {
        resolve({
          exitCode: null,
          signal: 'SIGTERM',
          stdout: '',
          stderr: 'ONE AI 提示：命令已取消。',
          truncated: false,
          timedOut: false,
          cancelled: true,
          stdoutBytes: 0,
          stderrBytes: 0,
        });
        return;
      }
      let stdoutBuf = Buffer.alloc(0);
      let stderrBuf = Buffer.alloc(0);
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let truncated = false;
      let timedOut = false;
      let cancelled = false;
      let settled = false;

      const child = spawn(cmd, spawnArgs, {
        cwd: wsDir,
        env: childEnv,
        shell: false,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const onAbort = () => {
        cancelled = true;
        killProcessGroup(child);
      };
      input.signal?.addEventListener('abort', onAbort, { once: true });

      const finish = (exitCode: number | null, signal: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', onAbort);
        let stdout = redactSecrets(stdoutBuf.toString('utf8'));
        let stderr = redactSecrets(stderrBuf.toString('utf8'));
        if (truncated) {
          if (stdoutBytes > MAX_OUTPUT_BYTES) stdout += TRUNCATION_NOTE;
          if (stderrBytes > MAX_OUTPUT_BYTES) stderr += TRUNCATION_NOTE;
        }
        resolve({
          exitCode,
          signal,
          stdout,
          stderr,
          truncated,
          timedOut,
          cancelled,
          stdoutBytes,
          stderrBytes,
        });
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child);
      }, timeoutMs);
      timer.unref?.();

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        if (stdoutBuf.length < MAX_OUTPUT_BYTES) {
          const room = MAX_OUTPUT_BYTES - stdoutBuf.length;
          stdoutBuf = Buffer.concat([stdoutBuf, chunk.subarray(0, room)]);
        }
        if (stdoutBytes > MAX_OUTPUT_BYTES) truncated = true;
        if (input.onStdout) {
          try {
            input.onStdout(redactSecrets(chunk.toString('utf8')));
          } catch {}
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.length;
        if (stderrBuf.length < MAX_OUTPUT_BYTES) {
          const room = MAX_OUTPUT_BYTES - stderrBuf.length;
          stderrBuf = Buffer.concat([stderrBuf, chunk.subarray(0, room)]);
        }
        if (stderrBytes > MAX_OUTPUT_BYTES) truncated = true;
        if (input.onStderr) {
          try {
            input.onStderr(redactSecrets(chunk.toString('utf8')));
          } catch {}
        }
      });
      child.on('error', (err) => {
        stderrBuf = Buffer.concat([
          stderrBuf,
          Buffer.from(`ONE AI 无法启动命令：${err.message}`, 'utf8'),
        ]);
        finish(null, null);
      });
      child.on('close', (code, signal) => {
        finish(code, signal);
      });
    });

  try {
    let outcome: {
      exitCode: number | null;
      signal: string | null;
      stdout: string;
      stderr: string;
      truncated: boolean;
      timedOut: boolean;
      cancelled?: boolean;
      stdoutBytes: number;
      stderrBytes: number;
    };
    if (backend === 'remote') {
      try {
        outcome = await runRemoteContainerCommand(userId, containerArgv, timeoutMs);
      } catch {
        actualBackend = 'process';
        outcome = await runProcess();
      }
    } else if (backend === 'container') {
      outcome = await runContainerCommand(userId, containerArgv, timeoutMs, input.signal);
    } else {
      outcome = await runProcess();
    }

    const durationMs = Date.now() - startedAt;
    cmdTotalRuns += 1;
    if (outcome.cancelled) cmdCancelledRuns += 1;
    else if (outcome.exitCode !== 0 || outcome.timedOut) cmdFailedRuns += 1;
    cmdPerfSamples.push(durationMs);
    if (cmdPerfSamples.length > 200) cmdPerfSamples.shift();

    const safeStdout = redactSecrets(outcome.stdout);
    const safeStderr = redactSecrets(outcome.stderr);
    const outputHash = createHash('sha256')
      .update(safeStdout)
      .update('\0')
      .update(safeStderr)
      .digest('hex');
    recordJob({
      id: jobId,
      userId: safeUser,
      cmd,
      args,
      exitCode: outcome.exitCode,
      durationMs,
      outputHash,
      stdoutBytes: outcome.stdoutBytes,
      stderrBytes: outcome.stderrBytes,
      truncated: outcome.truncated,
      timedOut: outcome.timedOut,
      createdAt: new Date().toISOString(),
    });
    return {
      exitCode: outcome.exitCode,
      stdout: safeStdout,
      stderr: safeStderr,
      truncated: outcome.truncated,
      durationMs,
      jobId,
      timedOut: outcome.timedOut,
      cancelled: outcome.cancelled === true,
      signal: outcome.signal,
      backend: actualBackend,
    };
  } finally {
    const left = (runningByUser.get(safeUser) || 1) - 1;
    if (left <= 0) runningByUser.delete(safeUser);
    else runningByUser.set(safeUser, left);
  }
}

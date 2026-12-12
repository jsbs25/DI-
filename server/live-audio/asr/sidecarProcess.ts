/**
 * ONE LIVE INTELLIGENCE — Milestone 3: sidecar 进程助手。
 *
 * Sherpa-ONNX / faster-whisper 都是 Python 运行时，Node 侧不直接链它们，
 * 而是以子进程 + stdio JSON-Lines 驱动（协议见各 sidecar 文件头）。
 * 好处：模型崩溃只死 sidecar、不死 Node 服务；内存隔离；以后换
 * Go/C++ sidecar 不用改 Provider 接口。
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as readline from 'node:readline';

export interface SidecarHandle {
  send(message: Record<string, unknown>): void;
  onMessage(handler: (message: Record<string, unknown>) => void): () => void;
  onExit(handler: (code: number | null, signal: string | null) => void): () => void;
  kill(): void;
  readonly pid: number | undefined;
  /** 最近的 stderr 行（诊断用，默认保留最后 20 行）。 */
  readonly recentStderr: string[];
}

export class SidecarSpawnError extends Error {}

/**
 * 启动一个 JSON-Lines sidecar。stdout 每行一个 JSON；stderr 只记日志。
 * 进程异常退出时通知 onExit 监听器（Provider 决定是否重启——
 * 本助手不做静默无限重启，避免崩溃循环烧 CPU）。
 */
export function spawnSidecar(
  pythonBin: string,
  scriptPath: string,
  args: string[],
  opts: { startupTimeoutMs?: number } = {},
): Promise<SidecarHandle> {
  const startupTimeoutMs = opts.startupTimeoutMs ?? 30000;
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(pythonBin, [scriptPath, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      reject(new SidecarSpawnError(`spawn failed: ${(error as Error).message}`));
      return;
    }
    const recentStderr: string[] = [];
    const messageHandlers = new Set<(message: Record<string, unknown>) => void>();
    const exitHandlers = new Set<(code: number | null, signal: string | null) => void>();
    let settled = false;

    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (!line.trim()) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return; // 非 JSON 行忽略（sidecar 只应发 JSON；日志走 stderr）。
      }
      if (parsed && typeof parsed === 'object') {
        for (const handler of messageHandlers) {
          try {
            handler(parsed as Record<string, unknown>);
          } catch {
            // 监听器异常不杀 sidecar。
          }
        }
        // 第一行任何消息即视为启动成功（ready/error 都算“进程活着”）。
        if (!settled) {
          settled = true;
          resolve(handle);
        }
      }
    });
    const stderrLines = readline.createInterface({ input: child.stderr });
    stderrLines.on('line', (line) => {
      recentStderr.push(line);
      if (recentStderr.length > 20) recentStderr.shift();
    });
    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(new SidecarSpawnError(`sidecar error: ${error.message}`));
      }
      for (const handler of exitHandlers) handler(null, null);
    });
    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        reject(
          new SidecarSpawnError(
            `sidecar exited during startup (code=${code}): ${recentStderr.slice(-3).join(' | ')}`,
          ),
        );
      }
      for (const handler of exitHandlers) handler(code, signal);
    });
    setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new SidecarSpawnError(`sidecar startup timed out after ${startupTimeoutMs}ms`));
      }
    }, startupTimeoutMs).unref?.();

    const handle: SidecarHandle = {
      send(message) {
        if (child.exitCode !== null) throw new SidecarSpawnError('sidecar already exited');
        child.stdin.write(`${JSON.stringify(message)}\n`);
      },
      onMessage(handler) {
        messageHandlers.add(handler);
        return () => {
          messageHandlers.delete(handler);
        };
      },
      onExit(handler) {
        exitHandlers.add(handler);
        return () => {
          exitHandlers.delete(handler);
        };
      },
      kill() {
        try {
          child.stdin.end();
        } catch {
          // ignore
        }
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            if (child.exitCode === null) child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 2000).unref?.();
      },
      get pid() {
        return child.pid;
      },
      recentStderr,
    };
  });
}

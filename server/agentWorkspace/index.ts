/**
 * One Workspace · 模块入口
 *
 * ONE AUTONOMOUS INTELLIGENCE 子任务 C：云端 Linux 工作空间
 * （持久化文件 + 受控命令执行 + 构建测试环境）。
 *
 * 接线说明（供协调人）：
 * 1. HTTP 路由：在 server.ts 中调用
 *      registerAgentWorkspaceRoutes(app, { getSessionUser });
 *    开关 ONE_AGENT_WORKSPACE==='1' 才启用文件服务；
 *    命令执行额外要求 ONE_AGENT_WORKSPACE_EXEC==='1'（关时 /run 返回 403；
 *    工作区开关关时全部路由 404）。
 * 2. 工具层：把下方 workspaceList / workspaceRead / workspaceWrite /
 *    workspaceRun 登记为 ONE AI 工具即可（纯函数，不依赖 express）。
 *    工具函数内部同样校验开关，未启用时返回 { ok:false, ... }。
 *
 * 诚实边界：进程 + 目录围栏，不是容器隔离；生产服务器资源有限，
 * 并发（每用户 2）与超时（默认 60s、上限 300s）即资源保护。
 */

import {
  WorkspaceError,
  listFiles,
  readFile,
  writeFile,
  type WorkspaceEntry,
} from './workspaceService.ts';
import { runCommand, type RunCommandResult } from './commandRunner.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

export {
  WorkspaceError,
  confinePath,
  deleteFile,
  ensureWorkspace,
  getWorkspaceLimits,
  getWorkspaceRoot,
  listFiles,
  mkdir,
  readFile,
  sanitizeUserId,
  stat,
  usage,
  writeFile,
} from './workspaceService.ts';
export type { WorkspaceEntry, WorkspaceLimits, WorkspaceUsage } from './workspaceService.ts';

export {
  ALLOWED_COMMANDS_SUMMARY,
  closeWorkspaceDb,
  isAllowedCommand,
  listWorkspaceJobs,
  runCommand,
} from './commandRunner.ts';
export type { RunCommandInput, RunCommandResult, WorkspaceJobRecord } from './commandRunner.ts';

export {
  buildDockerRunArgs,
  containerCpus,
  containerImage,
  containerMemoryMb,
  detectContainerBackend,
  runContainerCommand,
  seccompProfilePath,
  userVolumeName,
  workspaceBackend,
} from './containerRunner.ts';
export type { ContainerBackendStatus, ContainerRunOutcome } from './containerRunner.ts';

export {
  detectRemoteContainerBackend,
  remoteBrowserAct,
  remoteBrowserRenderHtml,
  remoteBrowserScreenshot,
  remoteContainerConfig,
  remoteContainerStatusCached,
  remoteNetDiag,
  runRemoteContainerCommand,
  setRemoteContainerConfigOverride,
  signVpsRequest,
  warmRemoteBrowser,
} from './remoteContainerRunner.ts';
export type { RemoteBackendStatus, RemoteBrowserActResult, RemoteBrowserAction, RemoteBrowserResult, RemoteContainerConfig, RemoteNetDiagResult } from './remoteContainerRunner.ts';

export { registerAgentWorkspaceRoutes } from './routes.ts';
export type { AgentWorkspaceRouteDeps } from './routes.ts';

/** 工作区文件服务开关（走集中开关表，默认开） */
export function isWorkspaceEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_WORKSPACE');
}

/** 命令执行开关（需与工作区开关同时打开） */
export function isWorkspaceExecEnabled(): boolean {
  return isWorkspaceEnabled() && isOneAiSwitchOn('ONE_AGENT_WORKSPACE_EXEC');
}

export type WorkspaceToolResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code: string };

function toToolError(err: unknown): { ok: false; error: string; code: string } {
  if (err instanceof WorkspaceError) {
    return { ok: false, error: err.message, code: err.code };
  }
  return { ok: false, error: 'ONE AI 工作区操作失败，请稍后再试。', code: 'INTERNAL' };
}

const DISABLED_ERROR = {
  ok: false as const,
  error: 'ONE AI 工作区功能未启用。',
  code: 'DISABLED',
};

/** 工具：列出工作区文件（供协调人登记为 ONE AI 工具） */
export function workspaceList(
  userId: string,
  relPath = '',
  opts?: { recursive?: boolean }
): WorkspaceToolResult<WorkspaceEntry[]> {
  if (!isWorkspaceEnabled()) return DISABLED_ERROR;
  try {
    return { ok: true, data: listFiles(userId, relPath, opts) };
  } catch (err) {
    return toToolError(err);
  }
}

/** 工具：读取工作区文件（供协调人登记为 ONE AI 工具） */
export function workspaceRead(
  userId: string,
  relPath: string
): WorkspaceToolResult<{ path: string; content: string; size: number }> {
  if (!isWorkspaceEnabled()) return DISABLED_ERROR;
  try {
    return { ok: true, data: readFile(userId, relPath) };
  } catch (err) {
    return toToolError(err);
  }
}

/** 工具：写入工作区文件（供协调人登记为 ONE AI 工具） */
export function workspaceWrite(
  userId: string,
  relPath: string,
  content: string
): WorkspaceToolResult<{ path: string; size: number }> {
  if (!isWorkspaceEnabled()) return DISABLED_ERROR;
  try {
    return { ok: true, data: writeFile(userId, relPath, content) };
  } catch (err) {
    return toToolError(err);
  }
}

/** 工具：在工作区运行白名单命令（供协调人登记为 ONE AI 工具） */
export async function workspaceRun(
  userId: string,
  cmd: string,
  args: string[],
  timeoutMs?: number,
  actorIsBoss = false
): Promise<WorkspaceToolResult<RunCommandResult>> {
  if (!isWorkspaceExecEnabled()) {
    return { ok: false, error: 'ONE AI 提示：命令执行未启用。', code: 'EXEC_DISABLED' };
  }
  try {
    return { ok: true, data: await runCommand(userId, { cmd, args, timeoutMs, actorIsBoss }) };
  } catch (err) {
    return toToolError(err);
  }
}

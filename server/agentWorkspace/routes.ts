/**
 * One Workspace · HTTP 路由层
 *
 * ONE AUTONOMOUS INTELLIGENCE 子任务 C：把 workspaceService / commandRunner
 * 暴露为 /api/agent-workspace/* 接口。
 *
 * 开关语义（规格铁律）：
 * - ONE_AGENT_WORKSPACE !== '1' → 全部路由 404（功能未启用）
 * - ONE_AGENT_WORKSPACE_EXEC !== '1' → POST /run 返回 403
 * - 未登录 → 401
 * - 写文件/删文件/建目录/运行命令 Boss-only（2026-12-12 安全修复 C-SEC1）：
 *   普通成员 403、游客 401；只读自己的文件列表/内容/用量不受影响。
 *   isBoss 依赖缺失时 fail-closed 一律拒绝写与执行。
 *
 * 接线：协调人在 server.ts 中调用
 *   registerAgentWorkspaceRoutes(app, { getSessionUser });
 * 即可（本模块不改 server.ts）。每个用户只能访问自己的工作区，
 * 不开放跨用户访问（isBoss 仅为预留依赖，当前版本不用于跨用户读取）。
 */

import express, { type Express, type Request, type Response } from 'express';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import {
  WorkspaceError,
  deleteFile,
  listFiles,
  mkdir,
  readFile,
  usage,
  writeFile,
} from './workspaceService.ts';
import { listWorkspaceJobs, runCommand } from './commandRunner.ts';

export interface AgentWorkspaceRouteDeps {
  getSessionUser: (req: Request) => { id: string | number } | null | undefined;
  /** Boss 身份判定：写文件与运行命令 Boss-only；缺失时 fail-closed 拒绝 */
  isBoss?: (user: { id: string | number }) => boolean;
}

function isWorkspaceEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_WORKSPACE');
}

function isExecEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_WORKSPACE_EXEC');
}

function statusForError(err: WorkspaceError): number {
  switch (err.code) {
    case 'PATH_FORBIDDEN':
    case 'COMMAND_FORBIDDEN':
    case 'EXEC_DISABLED':
      return 403;
    case 'EXEC_UNAVAILABLE':
      return 503;
    case 'NOT_FOUND':
      return 404;
    case 'TOO_LARGE':
    case 'QUOTA':
      return 413;
    case 'CONCURRENCY':
      return 429;
    case 'INVALID':
    case 'INVALID_USER':
      return 400;
    default:
      return 400;
  }
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof WorkspaceError) {
    res.status(statusForError(err)).json({ success: false, error: err.message, code: err.code });
    return;
  }
  res.status(500).json({ success: false, error: 'ONE AI 工作区操作失败，请稍后再试。' });
}

export function registerAgentWorkspaceRoutes(app: Express, deps: AgentWorkspaceRouteDeps): void {
  const jsonBody = express.json({ limit: '6mb' });

  // 开关门：工作区未启用时全部 404
  const gate = (req: Request, res: Response, next: express.NextFunction): void => {
    if (!isWorkspaceEnabled()) {
      res.status(404).json({ success: false, error: 'ONE AI 工作区功能未启用。' });
      return;
    }
    next();
  };

  const requireUser = (
    req: Request,
    res: Response
  ): { id: string | number } | null => {
    const user = deps.getSessionUser(req);
    if (!user || user.id === undefined || user.id === null || String(user.id) === '') {
      res.status(401).json({ success: false, error: '请先登录后再使用 ONE AI 工作区。' });
      return null;
    }
    return user;
  };

  // 写与执行 Boss-only：普通成员 403；isBoss 未注入时 fail-closed
  const requireBoss = (
    req: Request,
    res: Response
  ): { id: string | number } | null => {
    const user = requireUser(req, res);
    if (!user) return null;
    let boss = false;
    try {
      boss = deps.isBoss ? deps.isBoss(user) === true : false;
    } catch {
      boss = false;
    }
    if (!boss) {
      res.status(403).json({
        success: false,
        error: 'ONE AI 工作区写文件与运行命令仅限 Boss 使用。',
        code: 'BOSS_ONLY',
      });
      return null;
    }
    return user;
  };

  app.get('/api/agent-workspace/files', gate, (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const relPath = String(req.query.path || '');
      const recursive = String(req.query.recursive || '') === '1';
      const files = listFiles(String(user.id), relPath, { recursive });
      res.json({ success: true, files });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/agent-workspace/file', gate, (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ success: false, error: 'ONE AI 提示：缺少文件路径。' });
        return;
      }
      const result = readFile(String(user.id), relPath);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/agent-workspace/file', gate, jsonBody, (req, res) => {
    const user = requireBoss(req, res);
    if (!user) return;
    try {
      const relPath = String(req.query.path || (req.body?.path as string) || '');
      if (!relPath) {
        res.status(400).json({ success: false, error: 'ONE AI 提示：缺少文件路径。' });
        return;
      }
      let content: string | Buffer;
      if (typeof req.body?.contentBase64 === 'string') {
        content = Buffer.from(req.body.contentBase64, 'base64');
      } else if (typeof req.body?.content === 'string') {
        content = req.body.content;
      } else {
        res.status(400).json({ success: false, error: 'ONE AI 提示：缺少文件内容。' });
        return;
      }
      const result = writeFile(String(user.id), relPath, content);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/agent-workspace/file', gate, (req, res) => {
    const user = requireBoss(req, res);
    if (!user) return;
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ success: false, error: 'ONE AI 提示：缺少文件路径。' });
        return;
      }
      const result = deleteFile(String(user.id), relPath);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/agent-workspace/mkdir', gate, jsonBody, (req, res) => {
    const user = requireBoss(req, res);
    if (!user) return;
    try {
      const relPath = String(req.body?.path || '');
      if (!relPath) {
        res.status(400).json({ success: false, error: 'ONE AI 提示：缺少目录路径。' });
        return;
      }
      const result = mkdir(String(user.id), relPath);
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/agent-workspace/run', gate, jsonBody, async (req, res) => {
    const user = requireBoss(req, res);
    if (!user) return;
    if (!isExecEnabled()) {
      res.status(403).json({ success: false, error: 'ONE AI 提示：命令执行未启用。' });
      return;
    }
    try {
      const cmd = String(req.body?.cmd || '');
      const args = Array.isArray(req.body?.args)
        ? (req.body.args as unknown[]).map((a) => String(a))
        : [];
      const timeoutMs =
        req.body?.timeoutMs === undefined ? undefined : Number(req.body.timeoutMs);
      const result = await runCommand(String(user.id), { cmd, args, timeoutMs, actorIsBoss: true });
      res.json({ success: true, ...result });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/agent-workspace/jobs', gate, (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      const jobs = listWorkspaceJobs(String(user.id), limit);
      res.json({ success: true, jobs });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/agent-workspace/usage', gate, (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const result = usage(String(user.id));
      res.json({ success: true, usage: result });
    } catch (err) {
      sendError(res, err);
    }
  });
}

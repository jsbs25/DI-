/**
 * One Browser · API 路由（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * 开关 ONE_AGENT_BROWSER==='1' 才启用；未开启时统一回 503 中文提示，
 * 不影响现有小浏览器（server/browserProxy.ts 零改动）。
 *
 * 快照抓取说明：browserProxy 未导出可复用的抓取函数（只有整请求处理器），
 * 这里用 fetch 带浏览器 UA 直接抓取并注明——不走代理重写、不带登录 Cookie，
 * 适合「AI 看一眼公开页面结构」；需要登录态/页内操控仍走现有小浏览器通道。
 * 登录类页面只做尝试 + 诚实提示（blockedHint），不绕风控/验证码。
 */

import type { Express, Request, Response } from 'express';
import { getAgentBrowserTaskStore, type AgentBrowserTaskStore } from './browserTasks.ts';
import { detectHeadless, headlessScreenshot } from './headless.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { isEmergencyStopped } from '../agentSecurity/sentinel.ts';
import { computerUseLoopManager, classifyActionRisk } from './actionLoop.ts';

export interface AgentBrowserRouteDeps {
  getSessionUser: (req: Request) => unknown;
  isBoss?: (req: Request) => boolean;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  /** 测试可注入临时库；默认进程单例 */
  taskStore?: AgentBrowserTaskStore;
}

export function agentBrowserEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_BROWSER');
}

function userIdOf(deps: AgentBrowserRouteDeps, req: Request): string | undefined {
  const user = deps.getSessionUser(req) as Record<string, unknown> | undefined | null;
  if (!user) return undefined;
  return String(user.id || user.memberNumber || user.earthId || 'member');
}

function requireEnabled(res: Response): boolean {
  if (agentBrowserEnabled()) return true;
  res.status(503).json({ ok: false, error: 'ONE AI 浏览器快照能力未开启' });
  return false;
}

function requireUser(deps: AgentBrowserRouteDeps, req: Request, res: Response): string | undefined {
  const uid = userIdOf(deps, req);
  if (!uid) {
    res.status(401).json({ ok: false, error: '请先登录后再使用 ONE AI 浏览器能力' });
    return undefined;
  }
  return uid;
}

function validHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

export function registerAgentBrowserRoutes(app: Express, deps: AgentBrowserRouteDeps): void {
  const store = deps.taskStore || getAgentBrowserTaskStore();

  // 能力清单（供 AI 中心展示边界）
  app.get('/api/agent-browser/capabilities', (req, res) => {
    if (!requireEnabled(res)) return;
    if (!requireUser(deps, req, res)) return;
    const headless = detectHeadless();
    res.json({
      ok: true,
      capabilities: [
        { name: 'tasks', zh: '浏览器任务记录：AI 干过的每一步都有回执可查', available: true },
        { name: 'screenshot', zh: '云端真浏览器截图（VPS Chromium）', available: headless.available, reason: headless.available ? undefined : headless.reason },
        { name: 'renderSnapshot', zh: '真渲染快照（云端真浏览器执行页面 JS 后提取）', available: headless.available, reason: headless.available ? undefined : headless.reason },
      ],
      boundaries: [
        'AI 干活只走 VPS 云端真浏览器；抓取冒充浏览的旧快照接口已删（Boss 2026-11-30 定版）',
        '验证码/人机验证/风控拦截过不了，会如实提示，不绕过',
        '密码字段只报存在、不读值；提交/下载等动作仍走现有确认门',
        '站内小浏览器仍是 iframe+代理，不是真 Chrome 内核（只给用户看，不干活）',
      ],
    });
  });

  // 任务记录列表（普通用户只看自己的，Boss 看全部）
  app.get('/api/agent-browser/tasks', (req, res) => {
    if (!requireEnabled(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const limitRaw = Number((req.query as Record<string, unknown>).limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 50;
    const boss = deps.isBoss ? Boolean(deps.isBoss(req)) : false;
    const tasks = store.listTasks({ userId: boss ? undefined : uid, limit });
    res.json({ ok: true, tasks });
  });

  app.get('/api/agent-browser/tasks/:id', (req, res) => {
    if (!requireEnabled(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const task = store.getTask(String(req.params.id || ''));
    if (!task) {
      res.status(404).json({ ok: false, error: '没找到这条浏览器任务记录' });
      return;
    }
    const boss = deps.isBoss ? Boolean(deps.isBoss(req)) : false;
    if (!boss && task.userId && task.userId !== uid) {
      res.status(404).json({ ok: false, error: '没找到这条浏览器任务记录' });
      return;
    }
    res.json({ ok: true, task });
  });

  // 无头截图（不可用时诚实降级，已补 Origin 校验与急停门）
  app.post('/api/agent-browser/screenshot', async (req, res) => {
    if (!requireEnabled(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    if (isEmergencyStopped()) {
      res.status(403).json({ ok: false, error: '全局紧急停止已开启，浏览器操作已暂停。' });
      return;
    }
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const url = validHttpUrl((req.body as Record<string, unknown> | undefined)?.url);
    if (!url) {
      res.status(400).json({ ok: false, error: '请提供有效的 http/https 网址' });
      return;
    }
    const started = Date.now();
    const task = store.createTask({ userId: uid, action: 'screenshot', url });
    const result = await headlessScreenshot(url);
    store.finishTask(task.id, {
      ok: result.available,
      detail: result.available ? '已截图' : (result.reason || '截图不可用'),
      durationMs: Date.now() - started,
    });
    if (!result.available) {
      res.json({ ok: true, taskId: task.id, available: false, reason: result.reason });
      return;
    }
    res.json({ ok: true, taskId: task.id, available: true, imageBase64: result.imageBase64, url: result.url });
  });

  // === M1: One Computer Use (Visible Perceive -> Decide -> Act -> Verify Loop) ===
  const requireComputerUseOn = (res: Response): boolean => {
    if (agentBrowserEnabled() && isOneAiSwitchOn('ONE_COMPUTER_USE_LOOP')) return true;
    res.status(503).json({ ok: false, error: 'ONE Computer Use 浏览器可见循环未开启' });
    return false;
  };

  app.post('/api/agent-browser/computer-use/start', async (req, res) => {
    if (!requireComputerUseOn(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    if (isEmergencyStopped()) {
      res.status(403).json({ ok: false, error: '全局紧急停止已开启，浏览器可见循环已暂停。' });
      return;
    }
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const startUrl = validHttpUrl(body.url);
    if (!startUrl) {
      res.status(400).json({ ok: false, error: '请提供有效的 http/https 目标网址' });
      return;
    }
    const goal = String(body.goal || '核查并提取页面核心信息').trim();
    const maxSteps = Number(body.maxSteps || 6);
    try {
      const explicitAction =
        body.actionKind && typeof body.actionKind === 'string'
          ? {
              kind: body.actionKind as any,
              targetLabel: String(body.targetLabel || ''),
              ...classifyActionRisk({
                kind: body.actionKind as any,
                targetLabel: String(body.targetLabel || ''),
              }),
            }
          : undefined;
      const run = await computerUseLoopManager.startRun({
        userId: uid,
        goal,
        startUrl,
        maxSteps,
        requireConfirmAction: explicitAction,
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '启动浏览器循环失败' });
    }
  });

  app.get('/api/agent-browser/computer-use/runs', (req, res) => {
    if (!requireComputerUseOn(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    res.json({ ok: true, runs: computerUseLoopManager.listRuns(uid, 20) });
  });

  app.get('/api/agent-browser/computer-use/runs/:runId', (req, res) => {
    if (!requireComputerUseOn(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const run = computerUseLoopManager.getRun(String(req.params.runId || ''), uid);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该执行记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/agent-browser/computer-use/runs/:runId/confirm', (req, res) => {
    if (!requireComputerUseOn(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const approved = Boolean((req.body as Record<string, unknown> | undefined)?.approved);
    const run = computerUseLoopManager.confirmPendingStep(String(req.params.runId || ''), uid, approved);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该执行记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/agent-browser/computer-use/runs/:runId/stop', (req, res) => {
    if (!requireComputerUseOn(res)) return;
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const run = computerUseLoopManager.stopRun(String(req.params.runId || ''), uid);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该执行记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.get('/api/agent-browser/computer-use/runs/:runId/stream', (req, res) => {
    if (!requireComputerUseOn(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const runId = String(req.params.runId || '');
    const current = computerUseLoopManager.getRun(runId, uid);
    if (!current) {
      res.status(404).json({ ok: false, error: '未找到该执行记录' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    const push = (payload: unknown) => {
      try {
        res.write(`data: ${JSON.stringify(payload)}

`);
      } catch {}
    };
    push(current);
    const unsub = computerUseLoopManager.onRunUpdate(runId, (updated) => {
      if (updated.userId !== uid) return;
      push(updated);
      if (updated.status === 'completed' || updated.status === 'failed' || updated.status === 'stopped') {
        unsub();
        try { res.end(); } catch {}
      }
    });
    req.on('close', () => unsub());
  });
}

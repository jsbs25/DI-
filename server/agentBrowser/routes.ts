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
import { extractPageSnapshot } from './snapshot.ts';
import { getAgentBrowserTaskStore, type AgentBrowserTaskStore } from './browserTasks.ts';
import { detectHeadless, headlessScreenshot } from './headless.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

export interface AgentBrowserRouteDeps {
  getSessionUser: (req: Request) => unknown;
  isBoss?: (req: Request) => boolean;
  /** 测试可注入临时库；默认进程单例 */
  taskStore?: AgentBrowserTaskStore;
  /** 测试可注入假抓取；默认真 fetch */
  fetchImpl?: typeof fetch;
}

const FETCH_TIMEOUT_MS = 15_000;
const MAX_HTML_BYTES = 2_000_000;
const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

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

async function fetchHtml(
  url: string,
  fetchImpl: typeof fetch,
): Promise<{ html: string; status: number; finalUrl: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetchImpl(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      redirect: 'follow',
      signal: controller.signal,
    });
    const buf = await resp.arrayBuffer();
    const sliced = buf.byteLength > MAX_HTML_BYTES ? buf.slice(0, MAX_HTML_BYTES) : buf;
    const html = new TextDecoder('utf-8', { fatal: false }).decode(sliced);
    return { html, status: resp.status, finalUrl: resp.url || url };
  } finally {
    clearTimeout(timer);
  }
}

export function registerAgentBrowserRoutes(app: Express, deps: AgentBrowserRouteDeps): void {
  const store = deps.taskStore || getAgentBrowserTaskStore();
  const fetchImpl = deps.fetchImpl || fetch;

  // 能力清单（供 AI 中心展示边界）
  app.get('/api/agent-browser/capabilities', (req, res) => {
    if (!requireEnabled(res)) return;
    if (!requireUser(deps, req, res)) return;
    const headless = detectHeadless();
    res.json({
      ok: true,
      capabilities: [
        { name: 'snapshot', zh: '页面快照：抓取公开页面并提炼标题/正文/链接/表单/按钮（带编号引用）', available: true },
        { name: 'tasks', zh: '浏览器任务记录：AI 干过的每一步都有回执可查', available: true },
        { name: 'screenshot', zh: '无头浏览器截图', available: headless.available, reason: headless.available ? undefined : headless.reason },
        { name: 'renderSnapshot', zh: '真渲染快照（执行页面 JS 后提取）', available: headless.available, reason: headless.available ? undefined : headless.reason },
      ],
      boundaries: [
        '快照抓取不带登录 Cookie，登录后才能看的页面只能看到登录页或提示',
        '验证码/人机验证/风控拦截过不了，会如实提示，不绕过',
        '快照不执行页面 JS，动态加载的内容可能看不到（无头层可用时可真渲染）',
        '密码字段只报存在、不读值；提交/下载等动作仍走现有确认门',
        '站内小浏览器仍是 iframe+代理，不是真 Chrome 内核',
      ],
    });
  });

  // 页面快照
  app.post('/api/agent-browser/snapshot', async (req, res) => {
    if (!requireEnabled(res)) return;
    const uid = requireUser(deps, req, res);
    if (!uid) return;
    const url = validHttpUrl((req.body as Record<string, unknown> | undefined)?.url);
    if (!url) {
      res.status(400).json({ ok: false, error: '请提供有效的 http/https 网址' });
      return;
    }
    const started = Date.now();
    const task = store.createTask({ userId: uid, action: 'snapshot', url });
    try {
      const { html, status, finalUrl } = await fetchHtml(url, fetchImpl);
      const snapshot = extractPageSnapshot(html, finalUrl, { status });
      const blocked = snapshot.meta.blockedHint;
      store.appendStep(task.id, {
        action: 'fetch',
        ok: true,
        detail: `状态 ${status}${blocked ? `；${blocked}` : ''}`,
        durationMs: Date.now() - started,
      });
      store.finishTask(task.id, {
        ok: !blocked,
        detail: blocked || `已提取快照：${snapshot.title || finalUrl}`,
        durationMs: Date.now() - started,
      });
      res.json({ ok: true, taskId: task.id, snapshot });
    } catch (err) {
      const message = err instanceof Error ? err.message : '抓取失败';
      const friendly = /abort/i.test(message) ? '抓取超时（15 秒），对方站点响应太慢' : `抓取失败：${message}`;
      store.finishTask(task.id, { ok: false, detail: friendly, durationMs: Date.now() - started });
      res.status(502).json({ ok: false, taskId: task.id, error: friendly });
    }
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

  // 无头截图（不可用时诚实降级）
  app.post('/api/agent-browser/screenshot', async (req, res) => {
    if (!requireEnabled(res)) return;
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
}

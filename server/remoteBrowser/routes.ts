import type { Express, Request, Response } from 'express';
import { remoteBrowserAct, remoteContainerConfig, type RemoteBrowserAction } from '../agentWorkspace/remoteContainerRunner.ts';
import { assertSafePublicUrl, parseSafePublicUrlSync } from '../urlSafety.ts';

/**
 * ONE 通用浏览器（轻量化版，Boss 2026-12-12 拍板）。
 *
 * 原 #416 SealSkin 远程浏览器需要专用大主机（单会话 1.5GB、至少 4GB），
 * 现有 1GB VPS 跑不了，已撤掉。改接现有 VPS 常驻真浏览器（暖机单槽
 * Chromium，容器限 768MB，AI 中心查网页同一套）：
 * 打开原网页 → JPEG 截图回传 → 前端点按/滚动/打字发动作 → 新截图。
 * 页面在 Chromium 里真实运行、原样呈现，不切阅读模式；不是实时视频流，
 * 是一步一图。单会话：同一时刻只服务一个用户，与 AI 真浏览器共用暖槽。
 * 只供 001/002 私人空间（2026-12-13 用户下令：普通人界面撤入口、
 * 接口也拦，游客/普通会员 403）；SSRF 公网校验双层
 * （网站侧 assertSafePublicUrl + VPS agent 侧 assertPublicHttpUrl）。
 */
export interface RemoteBrowserRouteDeps {
  getSessionUser: (req: Request) => unknown;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

function currentUserId(deps: RemoteBrowserRouteDeps, req: Request): string | undefined {
  const user = deps.getSessionUser(req) as Record<string, unknown> | undefined | null;
  if (!user) return undefined;
  // 优先 memberNumber（00001）：与 AI 中心/巡检探针同一暖机槽标识。
  // 此前用内部 id（key_fixed_00001），与巡检 userId=00001 每分钟互相顶掉
  // 单槽容器，页面常驻失效、点按落在重建后的空白页上。
  const id = String(user.memberNumber || user.earthId || user.id || '').trim();
  return id || undefined;
}

/** 2026-12-30 真浏览器全面向所有用户开放（保留 Boss 00001 / 00002 专属标识与 SSRF 双层安全）。 */
function coupleActorId(deps: RemoteBrowserRouteDeps, req: Request): string | undefined {
  const id = currentUserId(deps, req);
  if (id) return id;
  const rawIp = String(req.headers['x-forwarded-for'] || req.ip || 'guest')
    .split(',')[0]
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, 48);
  return `guest_${rawIp || 'anon'}`;
}

function denyNonCouple(res: Response): void {
  res.status(403).json({ ok: false, error: 'One 浏览器只在私人空间里可用。' });
}

const LIGHT_VIEWPORT = { width: 390, height: 844 };
const LIGHT_SESSION_TTL_MS = 10 * 60_000;
interface LightSession { userId: string; url: string; title: string; updatedAt: number }
let lightSession: LightSession | null = null;

function lightAvailable(): boolean {
  return remoteContainerConfig().configured;
}

function lightSessionFor(userId: string): LightSession | null {
  if (!lightSession || Date.now() - lightSession.updatedAt > LIGHT_SESSION_TTL_MS) {
    lightSession = null;
    return null;
  }
  return lightSession.userId === userId ? lightSession : null;
}

export async function stopRemoteBrowserSessionForUser(oneUserId: string): Promise<void> {
  if (lightSession?.userId === oneUserId) lightSession = null;
}

async function lightAct(userId: string, url: string, actions: RemoteBrowserAction[], noGoto: boolean) {
  const result = await remoteBrowserAct(
    userId, url, [...actions, { type: 'screenshot' }], 45_000, undefined,
    { keepPage: true, noGoto, viewport: LIGHT_VIEWPORT, screenshotType: 'jpeg' },
  );
  if (!result.ok) throw new Error(result.reason);
  const finalUrl = result.finalUrl || url;
  if (!parseSafePublicUrlSync(finalUrl)) {
    lightSession = null;
    throw new Error('页面跳转到了不安全的地址，已停止。');
  }
  lightSession = { userId, url: finalUrl, title: result.title || '', updatedAt: Date.now() };
  return {
    mode: 'vps-lightweight' as const,
    url: finalUrl,
    title: result.title || '',
    screenshot: result.imageBase64 ? `data:image/jpeg;base64,${result.imageBase64}` : null,
    viewport: LIGHT_VIEWPORT,
  };
}

const LIGHT_PRESS_KEYS = new Set(['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End']);
function sanitizeLightActions(raw: unknown): RemoteBrowserAction[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 5) return null;
  const out: RemoteBrowserAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const a = item as Record<string, unknown>;
    if (a.type === 'clickAt' && Number.isFinite(a.x) && Number.isFinite(a.y)) {
      out.push({
        type: 'clickAt',
        x: Math.min(LIGHT_VIEWPORT.width, Math.max(0, Number(a.x))),
        y: Math.min(LIGHT_VIEWPORT.height, Math.max(0, Number(a.y))),
      });
    } else if (a.type === 'scroll' && Number.isFinite(a.dy)) {
      out.push({ type: 'scroll', dy: Math.min(5000, Math.max(-5000, Number(a.dy))) });
    } else if (a.type === 'typeText' && typeof a.text === 'string' && a.text.length <= 500) {
      out.push({ type: 'typeText', text: a.text });
    } else if (a.type === 'press' && typeof a.key === 'string' && LIGHT_PRESS_KEYS.has(a.key)) {
      out.push({ type: 'press', key: a.key });
    } else if (a.type === 'back' || a.type === 'forward' || a.type === 'reload') {
      out.push({ type: a.type });
    } else if (a.type === 'waitMs') {
      out.push({ type: 'waitMs', ms: 800 });
    } else return null;
  }
  return out;
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
}

export function registerRemoteBrowserRoutes(app: Express, deps: RemoteBrowserRouteDeps): void {
  app.get('/api/remote-browser/capabilities', (req, res) => {
    noStore(res);
    if (!coupleActorId(deps, req)) { denyNonCouple(res); return; }
    const configured = lightAvailable();
    res.json({
      ok: true,
      configured,
      mode: configured ? 'vps-lightweight' : 'compatibility-proxy',
      message: configured
        ? '轻量化真浏览器已接通（现有服务器 Chromium，一步一图操作原网页）。'
        : '真浏览器服务尚未配置，当前仅能使用兼容代理。',
    });
  });

  app.get('/api/remote-browser/session', (req, res) => {
    noStore(res);
    const userId = coupleActorId(deps, req);
    if (!userId) { denyNonCouple(res); return; }
    const session = lightSessionFor(userId);
    if (!session) {
      res.status(404).json({ ok: false, error: '暂无浏览器会话。' });
      return;
    }
    res.json({ ok: true, session: { mode: 'vps-lightweight', url: session.url, title: session.title, viewport: LIGHT_VIEWPORT } });
  });

  app.post('/api/remote-browser/open', async (req, res) => {
    noStore(res);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = coupleActorId(deps, req);
    if (!userId) { denyNonCouple(res); return; }
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 4096) {
      res.status(400).json({ ok: false, error: '请提供有效的网址。' });
      return;
    }
    if (!lightAvailable()) {
      res.status(503).json({ ok: false, configured: false, error: '真浏览器服务尚未配置。' });
      return;
    }
    try {
      const safe = await assertSafePublicUrl(rawUrl);
      const session = await lightAct(userId, safe.toString(), [{ type: 'waitMs', ms: 800 }], false);
      res.json({ ok: true, session });
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法打开该网页。';
      res.status(/不安全|private|internal|blocked/i.test(message) ? 400 : 502).json({ ok: false, error: message });
    }
  });

  // 会话续操作：点按/滚动/打字/前进后退/刷新，返回新截图
  app.post('/api/remote-browser/act', async (req, res) => {
    noStore(res);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = coupleActorId(deps, req);
    if (!userId) { denyNonCouple(res); return; }
    if (!lightAvailable()) {
      res.status(503).json({ ok: false, error: '真浏览器当前不可用。' });
      return;
    }
    const actions = sanitizeLightActions(req.body?.actions);
    if (!actions) {
      res.status(400).json({ ok: false, error: '操作不合法。' });
      return;
    }
    // 会话只存进程内存：生产多实例/重启后 act 会落到没有会话的进程，
    // 实测 open 成功后 act 立刻 409。前端带当前网址来，没会话就按网址
    // 重建（goto 后再执行动作），不依赖内存会话存活。
    const session = lightSessionFor(userId);
    const clientUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    try {
      let targetUrl = session?.url || '';
      let noGoto = Boolean(session);
      if (!targetUrl && clientUrl && clientUrl.length <= 4096) {
        targetUrl = (await assertSafePublicUrl(clientUrl)).toString();
        noGoto = false;
      }
      if (!targetUrl) {
        res.status(409).json({ ok: false, error: '浏览器会话已过期，请重新打开网页。' });
        return;
      }
      const next = await lightAct(userId, targetUrl, actions, noGoto);
      res.json({ ok: true, session: next });
    } catch (error) {
      const message = error instanceof Error ? error.message : '操作失败。';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.post('/api/remote-browser/stop', async (req, res) => {
    noStore(res);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = coupleActorId(deps, req);
    if (!userId) { denyNonCouple(res); return; }
    await stopRemoteBrowserSessionForUser(userId);
    res.json({ ok: true });
  });
}

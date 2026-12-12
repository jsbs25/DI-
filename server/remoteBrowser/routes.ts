import type { Express, Request, Response } from 'express';
import { readSealSkinConfig, SealSkinClient } from './sealskinClient.ts';

export interface RemoteBrowserRouteDeps {
  getSessionUser: (req: Request) => unknown;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  clientFactory?: () => SealSkinClient | null;
}

function currentUserId(deps: RemoteBrowserRouteDeps, req: Request): string | undefined {
  const user = deps.getSessionUser(req) as Record<string, unknown> | undefined | null;
  if (!user) return undefined;
  const id = String(user.id || user.memberNumber || user.earthId || '').trim();
  return id || undefined;
}

let cachedClient: SealSkinClient | null = null;
let cachedClientConfig = '';

function clientFromEnvironment(): SealSkinClient | null {
  const config = readSealSkinConfig();
  if (!config) {
    cachedClient = null;
    cachedClientConfig = '';
    return null;
  }
  const signature = JSON.stringify([
    config.baseUrl,
    config.applicationKey,
    config.browserAppId || '',
    config.sessionDomain || '',
    config.sessionIsolation !== false,
  ]);
  if (cachedClient && cachedClientConfig === signature) return cachedClient;
  cachedClient = new SealSkinClient(config);
  cachedClientConfig = signature;
  return cachedClient;
}

export async function stopRemoteBrowserSessionForUser(oneUserId: string): Promise<void> {
  const client = clientFromEnvironment();
  if (!client) return;
  const session = await client.getUserSession(oneUserId);
  if (session) await client.stopForUser(oneUserId, session.sessionId);
}

function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');
}

export function registerRemoteBrowserRoutes(app: Express, deps: RemoteBrowserRouteDeps): void {
  const getClient = deps.clientFactory || clientFromEnvironment;

  app.get('/api/remote-browser/capabilities', (req, res) => {
    noStore(res);
    if (!currentUserId(deps, req)) {
      res.status(401).json({ ok: false, error: '请先登录后使用 One 浏览器。' });
      return;
    }
    const configured = Boolean(getClient());
    res.json({
      ok: true,
      configured,
      mode: configured ? 'remote-chromium' : 'compatibility-proxy',
      message: configured
        ? '云端真实浏览器已配置。'
        : '云端浏览器服务尚未配置，当前仅能使用兼容代理。',
    });
  });

  app.get('/api/remote-browser/session', async (req, res) => {
    noStore(res);
    const userId = currentUserId(deps, req);
    if (!userId) {
      res.status(401).json({ ok: false, error: '请先登录后使用 One 浏览器。' });
      return;
    }
    const client = getClient();
    if (!client) {
      res.status(503).json({ ok: false, configured: false, error: '云端浏览器服务尚未配置。' });
      return;
    }
    try {
      const session = await client.getUserSession(userId);
      res.json({ ok: true, session });
    } catch (error) {
      res.status(502).json({
        ok: false,
        error: error instanceof Error ? error.message : '云端浏览器会话读取失败。',
      });
    }
  });

  app.post('/api/remote-browser/open', async (req, res) => {
    noStore(res);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = currentUserId(deps, req);
    if (!userId) {
      res.status(401).json({ ok: false, error: '请先登录后使用 One 浏览器。' });
      return;
    }
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || rawUrl.length > 4096) {
      res.status(400).json({ ok: false, error: '请提供有效的网址。' });
      return;
    }
    const client = getClient();
    if (!client) {
      res.status(503).json({ ok: false, configured: false, error: '云端浏览器服务尚未配置。' });
      return;
    }
    try {
      const session = await client.openForUser(userId, rawUrl);
      res.json({ ok: true, session });
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法打开该网页。';
      const status = /unsafe|public URL|private|internal network|resolve target hostname/i.test(message) ? 400 : 502;
      res.status(status).json({ ok: false, error: message });
    }
  });

  app.post('/api/remote-browser/stop', async (req, res) => {
    noStore(res);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = currentUserId(deps, req);
    if (!userId) {
      res.status(401).json({ ok: false, error: '请先登录后使用 One 浏览器。' });
      return;
    }
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ ok: false, error: '缺少浏览器会话编号。' });
      return;
    }
    const client = getClient();
    if (!client) {
      res.status(503).json({ ok: false, configured: false, error: '云端浏览器服务尚未配置。' });
      return;
    }
    try {
      await client.stopForUser(userId, sessionId);
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法关闭浏览器会话。';
      const status = /not found|invalid browser session/i.test(message) ? 404 : 502;
      res.status(status).json({ ok: false, error: message });
    }
  });
}

import type { Express, Request, Response } from 'express';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { asyncDelegationManager, pageStateEventBus } from './index.ts';

export interface PerceptionRouteDeps {
  getSessionUser: (req: Request) => unknown;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

function getUid(deps: PerceptionRouteDeps, req: Request, res: Response): string | null {
  const u = deps.getSessionUser(req) as Record<string, unknown> | null | undefined;
  if (!u) {
    res.status(401).json({ ok: false, error: '请先登录' });
    return null;
  }
  return String(u.id || u.memberNumber || u.earthId || 'member');
}

export function registerRealtimePerceptionRoutes(app: Express, deps: PerceptionRouteDeps): void {
  app.post('/api/perception/page-event', (req, res) => {
    if (!isOneAiSwitchOn('ONE_REALTIME_PERCEPTION')) {
      res.status(503).json({ ok: false, error: '实时感知通道未开启' });
      return;
    }
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = getUid(deps, req, res);
    if (!uid) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const ev = pageStateEventBus.publish({
      userId: uid,
      route: String(body.route || '/'),
      title: String(body.title || ''),
      activeModule: String(body.activeModule || 'home'),
      selectedText: typeof body.selectedText === 'string' ? body.selectedText : undefined,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
    });
    res.json({ ok: true, state: ev });
  });

  app.get('/api/perception/state', (req, res) => {
    if (!isOneAiSwitchOn('ONE_REALTIME_PERCEPTION')) {
      res.status(503).json({ ok: false, error: '实时感知通道未开启' });
      return;
    }
    const uid = getUid(deps, req, res);
    if (!uid) return;
    res.json({
      ok: true,
      pageState: pageStateEventBus.getLatest(uid),
      delegations: asyncDelegationManager.listJobs(uid, 10),
    });
  });
}

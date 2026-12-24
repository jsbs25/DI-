/**
 * Jarvis Desktop Control & Pinned Session API Routes
 *
 * All routes enforce server-side session authentication and user isolation.
 * Mutation endpoints verify origin/CSRF headers via `deps.verifyMutationOrigin`.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { desktopBridgeHub } from './desktopBridgeHub.ts';
import { pinnedSessionStore } from './pinnedSessionStore.ts';
import { contactAliasStore, type ContactPlatform } from './contactAliasStore.ts';
import { jarvisDesktopController } from './visionComputerUseAgent.ts';

export interface DesktopControlRouteDeps {
  getSessionUser: (req: Request) => unknown;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

function resolveUserId(deps: DesktopControlRouteDeps, req: Request, res: Response): string | null {
  const user = deps.getSessionUser(req) as Record<string, unknown> | undefined | null;
  if (!user) {
    res.status(401).json({ ok: false, error: '请先登录后再使用贾维斯电脑操控功能' });
    return null;
  }
  return String(user.id || user.memberNumber || user.earthId || 'member');
}

function getWsOrigin(req: Request): string {
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const wsProto = protoHeader === 'https' ? 'wss' : 'ws';
  return `${wsProto}://${host}`;
}

function getHttpOrigin(req: Request): string {
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${protoHeader}://${host}`;
}

export function registerDesktopControlRoutes(app: Express, deps: DesktopControlRouteDeps): void {
  // Downloadable zero-dependency macOS companion daemon script
  app.get('/api/desktop-control/macos-agent.mjs', (_req, res) => {
    const scriptPath = path.resolve(process.cwd(), 'scripts/jarvis-macos-daemon.mjs');
    if (!fs.existsSync(scriptPath)) {
      res.status(404).type('text/plain').send('macOS companion agent not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(scriptPath);
  });

  // Live overview status (Mac node + latest frame + pinned sessions + aliases + recent runs)
  app.get('/api/desktop-control/status', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const node = desktopBridgeHub.getNodeStatus(uid);
    const frame = desktopBridgeHub.getLatestFrame(uid);
    const pinnedSessions = pinnedSessionStore.listPinnedSessions(uid);
    const aliases = contactAliasStore.list(uid);
    const runs = jarvisDesktopController.listRuns(uid, 12);
    res.json({
      ok: true,
      macNode: node,
      latestFrame: frame,
      pinnedSessions,
      aliases,
      runs,
    });
  });

  // Generate 15-minute pairing token + one-line macOS Terminal command
  app.post('/api/desktop-control/pairing-token', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const { token, expiresAt } = desktopBridgeHub.createPairingToken(uid);
    const wsUrl = `${getWsOrigin(req)}/ws/desktop-bridge`;
    const scriptUrl = `${getHttpOrigin(req)}/api/desktop-control/macos-agent.mjs`;
    const oneLineCommand = `curl -fsSL "${scriptUrl}" -o /tmp/jarvis-mac.mjs && node /tmp/jarvis-mac.mjs --url "${wsUrl}" --token "${token}"`;
    res.json({
      ok: true,
      token,
      expiresAt,
      wsUrl,
      scriptUrl,
      oneLineCommand,
    });
  });

  app.post('/api/desktop-control/disconnect', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const disconnected = desktopBridgeHub.disconnectUserMac(uid);
    res.json({ ok: true, disconnected });
  });

  // Live Mac screenshot refresh
  app.post('/api/desktop-control/screenshot', async (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const result = await desktopBridgeHub.sendCommand(uid, 'screenshot', {}, 12_000);
    res.json({ ok: result.ok, screenshot: result.screenshot, error: result.error, durationMs: result.durationMs });
  });

  // === Pinned Single-Instance Window Sessions ===
  app.get('/api/desktop-control/pinned', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    res.json({ ok: true, pinnedSessions: pinnedSessionStore.listPinnedSessions(uid) });
  });

  app.post('/api/desktop-control/pinned/focus', async (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const appKey = String((req.body as Record<string, unknown> | undefined)?.appKey || '').trim();
    if (!appKey) {
      res.status(400).json({ ok: false, error: '缺少目标应用标识' });
      return;
    }
    const existing = pinnedSessionStore.getPinnedSession(uid, appKey);
    if (!existing) {
      res.status(404).json({ ok: false, error: '未找到该固定窗口' });
      return;
    }
    if (existing.channel === 'macos_local' && desktopBridgeHub.isMacConnected(uid)) {
      if (existing.appKey === 'youtube') {
        const r = await desktopBridgeHub.sendCommand(uid, 'open_url_pinned', {
          url: existing.currentUrl || 'https://www.youtube.com',
          hostMatch: 'youtube.com',
          forceNew: false,
        });
        res.json({ ok: r.ok, session: existing, screenshot: r.screenshot, error: r.error });
        return;
      }
      const r = await desktopBridgeHub.sendCommand(uid, 'focus_app', {
        appName: existing.targetHandle || existing.displayName,
      });
      res.json({ ok: r.ok, session: existing, screenshot: r.screenshot, error: r.error });
      return;
    }
    res.json({ ok: true, session: existing });
  });

  app.delete('/api/desktop-control/pinned/:key', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const removed = pinnedSessionStore.unpin(uid, String(req.params.key || ''));
    res.json({ ok: true, removed, pinnedSessions: pinnedSessionStore.listPinnedSessions(uid) });
  });

  // === Contact Alias Book (e.g., 老婆 -> WeChat remark name) ===
  app.get('/api/desktop-control/aliases', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    res.json({ ok: true, aliases: contactAliasStore.list(uid) });
  });

  app.post('/api/desktop-control/aliases', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const alias = String(body.alias || '').trim();
    const targetName = String(body.targetName || '').trim();
    const rawPlatform = String(body.platform || 'wechat').trim().toLowerCase();
    const platform: ContactPlatform =
      rawPlatform === 'sms' || rawPlatform === 'email' || rawPlatform === 'other' ? rawPlatform : 'wechat';
    if (!alias || !targetName) {
      res.status(400).json({ ok: false, error: '称呼和微信备注名都不能为空' });
      return;
    }
    const record = contactAliasStore.upsert({
      userId: uid,
      alias,
      targetName,
      platform,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
    });
    res.json({ ok: true, record, aliases: contactAliasStore.list(uid) });
  });

  app.delete('/api/desktop-control/aliases/:id', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const removed = contactAliasStore.remove(uid, String(req.params.id || ''));
    res.json({ ok: true, removed, aliases: contactAliasStore.list(uid) });
  });

  // === Vision Computer-Use Multi-Step Runs ===
  app.post('/api/desktop-control/runs/start', async (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const goal = String(body.goal || '').trim();
    if (!goal) {
      res.status(400).json({ ok: false, error: '请输入要让贾维斯执行的指令' });
      return;
    }
    const channelRaw = String(body.channel || 'auto');
    const channel =
      channelRaw === 'macos_local' || channelRaw === 'cloud_browser' ? channelRaw : 'auto';
    const startUrl = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : undefined;
    const maxSteps = Number(body.maxSteps || 12);
    try {
      const run = await jarvisDesktopController.startRun({
        userId: uid,
        goal,
        channel,
        startUrl,
        maxSteps,
      });
      res.json({ ok: true, run });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : '启动电脑操控失败' });
    }
  });

  app.get('/api/desktop-control/runs', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    res.json({ ok: true, runs: jarvisDesktopController.listRuns(uid, 20) });
  });

  app.get('/api/desktop-control/runs/:runId', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const run = jarvisDesktopController.getRun(String(req.params.runId || ''), uid);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该操控记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/desktop-control/runs/:runId/confirm', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const approved = Boolean((req.body as Record<string, unknown> | undefined)?.approved);
    const run = jarvisDesktopController.confirmPendingStep(String(req.params.runId || ''), uid, approved);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该操控记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/desktop-control/runs/:runId/pick-contact', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const cancel = Boolean(body.cancel);
    const name = String(body.name || '').trim().slice(0, 60);
    if (!cancel && !name) {
      res.status(400).json({ ok: false, error: '请选择或输入微信联系人名称' });
      return;
    }
    const x = body.x !== undefined && Number.isFinite(Number(body.x)) ? Number(body.x) : undefined;
    const y = body.y !== undefined && Number.isFinite(Number(body.y)) ? Number(body.y) : undefined;
    const run = jarvisDesktopController.pickContact(String(req.params.runId || ''), uid, {
      name,
      x,
      y,
      cancel,
    });
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该操控记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/desktop-control/runs/:runId/stop', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const run = jarvisDesktopController.stopRun(String(req.params.runId || ''), uid);
    if (!run) {
      res.status(404).json({ ok: false, error: '未找到该操控记录' });
      return;
    }
    res.json({ ok: true, run });
  });

  app.post('/api/desktop-control/emergency-stop', (req, res) => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const stoppedRuns = jarvisDesktopController.stopAllForUser(uid);
    res.json({ ok: true, stoppedRuns });
  });

  app.get('/api/desktop-control/runs/:runId/stream', (req, res) => {
    const uid = resolveUserId(deps, req, res);
    if (!uid) return;
    const runId = String(req.params.runId || '');
    const current = jarvisDesktopController.getRun(runId, uid);
    if (!current) {
      res.status(404).json({ ok: false, error: '未找到该操控记录' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    const push = (payload: unknown) => {
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {}
    };
    push(current);
    const unsub = jarvisDesktopController.onRunUpdate(runId, (updated) => {
      if (updated.userId !== uid) return;
      push(updated);
      if (['completed', 'failed', 'stopped'].includes(updated.status)) {
        unsub();
        try { res.end(); } catch {}
      }
    });
    req.on('close', () => unsub());
  });
}

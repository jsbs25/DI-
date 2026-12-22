/**
 * NEXUS TERMINAL REST API (`/api/nexus/*`)
 *
 * Exposes the unified "One Terminal, One Button" control plane:
 *   - GET  /api/nexus/status          — live autonomy dial, kill switch, refinery metrics & belief state
 *   - POST /api/nexus/submit          — submit any command/signal through the 6-stage factory & Sovereign Brain
 *   - POST /api/nexus/autonomy        — adjust L0–L4 autonomy dial (Boss only)
 *   - POST /api/nexus/emergency-stop  — "One Button" global kill switch (Boss only)
 *   - GET  /api/nexus/trace           — inspect full Envelope -> Refinery -> Brain -> Receipt trace history
 */
import type { Express, Request, Response } from 'express';
import { AUTONOMY_LEVELS, type AutonomyLevel, type NexusOriginKind } from './nexusEnvelope.ts';
import {
  getNexusStatus,
  listNexusTraces,
  setNexusAutonomyLevel,
  submitToNexus,
  toggleNexusEmergencyStop,
} from './nexusTerminal.ts';

export interface NexusRouteDeps {
  getAuthUser: (req: Request) => { id: string; isBoss?: boolean } | null | undefined;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

export function registerNexusRoutes(app: Express, deps: NexusRouteDeps): void {
  app.get('/api/nexus/status', (req, res) => {
    const user = deps.getAuthUser(req);
    if (!user?.id) {
      return res.status(401).json({ success: false, error: '请先登录后查看中枢终端状态。' });
    }
    return res.json({ success: true, ...getNexusStatus(user.id) });
  });

  app.post('/api/nexus/submit', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getAuthUser(req);
    if (!user?.id) {
      return res.status(401).json({ success: false, error: '请先登录后再通过 Nexus 终端提交指令。' });
    }
    const content = String(req.body?.content || '').trim();
    if (!content) {
      return res.status(400).json({ success: false, error: 'content is required' });
    }
    const originKind = (String(req.body?.originKind || 'owner_text').trim() as NexusOriginKind) || 'owner_text';
    const result = await submitToNexus({
      userId: user.id,
      isBoss: Boolean(user.isBoss),
      originKind,
      moduleSource: typeof req.body?.moduleSource === 'string' ? req.body.moduleSource : 'nexus_api',
      content,
      confirmed: req.body?.confirmed === true,
      taintTags: Array.isArray(req.body?.taintTags) ? req.body.taintTags.map(String) : undefined,
      authProof: { authenticated: true, method: 'session' },
    });
    return res.json({
      success: true,
      traceId: result.envelope.traceId,
      grade: result.artifact.grade,
      qualityScore: result.artifact.qualityScore,
      injectionDetected: result.artifact.injectionDetected,
      riskScore: result.artifact.riskScore,
      stageReports: result.artifact.stageReports,
      decisionMode: result.plan.decisionMode,
      allowedToExecute: result.plan.allowedToExecute,
      requiresConfirm: result.plan.requiresConfirm,
      cognitiveSpeed: result.plan.cognitiveSpeed,
      contract: result.artifact.contract,
      receipt: result.receipt,
    });
  });

  app.post('/api/nexus/autonomy', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getAuthUser(req);
    if (!user?.id) return res.status(401).json({ success: false, error: '请先登录。' });
    if (!user.isBoss) return res.status(403).json({ success: false, error: '只有 Boss 可以调整全局自治等级旋钮。' });
    const level = String(req.body?.level || '').toUpperCase() as AutonomyLevel;
    if (!(level in AUTONOMY_LEVELS)) {
      return res.status(400).json({ success: false, error: 'level 必须是 L0 / L1 / L2 / L3 / L4 之一。' });
    }
    const active = setNexusAutonomyLevel(level, user.id);
    return res.json({ success: true, autonomyLevel: active, meta: AUTONOMY_LEVELS[active] });
  });

  app.post('/api/nexus/emergency-stop', (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const user = deps.getAuthUser(req);
    if (!user?.id) return res.status(401).json({ success: false, error: '请先登录。' });
    if (!user.isBoss) return res.status(403).json({ success: false, error: '只有 Boss 可以触发一键急停总纽扣。' });
    const on = Boolean(req.body?.on);
    const active = toggleNexusEmergencyStop(on, user.id);
    return res.json({ success: true, emergencyStopped: active });
  });

  app.get('/api/nexus/trace', (req, res) => {
    const user = deps.getAuthUser(req);
    if (!user?.id) return res.status(401).json({ success: false, error: '请先登录。' });
    const limit = Number(req.query.limit) || 30;
    const traces = listNexusTraces({ userId: user.id, isBoss: Boolean(user.isBoss), limit });
    return res.json({ success: true, traces });
  });
}

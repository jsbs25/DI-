/**
 * One Sentinel 安全管理 · HTTP 路由。
 *
 * 开关 ONE_AGENT_SENTINEL==='1' 才注册；关时不注册任何路由（线上行为不变）。
 * 鉴权口径与现有体系对齐：getSessionUser 由 server.ts 注入；
 * Boss 判定默认走 isOneAiAdmin（quotaAndSecurity.ts，与 requireAdminMiddleware
 * 同口径），deps.isBoss 可覆盖。
 *
 * 接口：
 * - GET  /api/agent-security/matrix        权限矩阵（需登录）
 * - GET  /api/agent-security/status        哨兵状态（需登录）
 * - GET  /api/agent-security/audit         审计日志（Boss 看全部；本人只看自己的）
 * - POST /api/agent-security/emergency-stop 开/关紧急停止（仅 Boss）
 * - GET  /api/agent-tools/health           工具健康报告（需登录）
 * - GET  /api/agent-tools/catalog          工具目录（需登录）
 */
import type express from 'express';
import type { User } from '../../src/types/index.ts';
import { isOneAiAdmin } from '../oneAi/quotaAndSecurity.ts';
import { checkToolHealth, getToolCatalog } from '../ai/toolHealth.ts';
import { PERMISSION_MATRIX, PERMISSION_TIERS } from './permissions.ts';
import { isEmergencyStopped, isSentinelEnabled, setEmergencyStop } from './sentinel.ts';
import { queryAudit, recordAudit } from './audit.ts';

export interface AgentSecurityDeps {
  getSessionUser: (req: express.Request) => User | undefined;
  isBoss?: (user: User | undefined | null) => boolean;
}

export function registerAgentSecurityRoutes(app: express.Express, deps: AgentSecurityDeps): boolean {
  if (!isSentinelEnabled()) return false;

  const bossOf = deps.isBoss ?? ((user: User | undefined | null) => isOneAiAdmin(user));

  const requireLogin = (req: express.Request, res: express.Response): User | null => {
    const user = deps.getSessionUser(req);
    if (!user) {
      res.status(401).json({ success: false, error: '需要登录后才能查看安全管理信息。' });
      return null;
    }
    return user;
  };

  app.get('/api/agent-security/matrix', (req, res) => {
    if (!requireLogin(req, res)) return;
    res.json({ success: true, tiers: PERMISSION_TIERS, matrix: PERMISSION_MATRIX });
  });

  app.get('/api/agent-security/status', (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    const health = checkToolHealth();
    res.json({
      success: true,
      sentinelEnabled: true,
      emergencyStopped: isEmergencyStopped(),
      isBoss: bossOf(user),
      tools: { total: health.total, healthy: health.healthy, issueCount: health.issues.length },
    });
  });

  app.get('/api/agent-security/audit', (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    const boss = bossOf(user);
    const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId.slice(0, 96) : undefined;
    // 非 Boss 只能看自己的审计（请求参数里写别人也强制改回本人）
    const userId = boss ? requestedUserId : String(user.id);
    const result = queryAudit(
      {
        userId,
        action: typeof req.query.action === 'string' ? req.query.action.slice(0, 128) : undefined,
        result: typeof req.query.result === 'string' ? req.query.result.slice(0, 64) : undefined,
      },
      {
        page: Number(req.query.page) || 1,
        pageSize: Number(req.query.pageSize) || 50,
      }
    );
    res.json({ success: true, ...result });
  });

  app.post('/api/agent-security/emergency-stop', (req, res) => {
    const user = requireLogin(req, res);
    if (!user) return;
    if (!bossOf(user)) {
      recordAudit({
        userId: String(user.id),
        action: 'emergency_stop_denied',
        target: 'emergency_stop',
        detail: { on: req.body?.on === true },
        result: 'denied',
      });
      return res.status(403).json({ success: false, error: '只有 Boss 本人能开/关紧急停止。' });
    }
    const on = req.body?.on === true;
    const stopped = setEmergencyStop(on, String(user.id));
    res.json({
      success: true,
      emergencyStopped: stopped,
      message: on ? '紧急停止已开启，所有工具执行都暂停了。' : '紧急停止已关闭，工具执行恢复正常。',
    });
  });

  app.get('/api/agent-tools/health', (req, res) => {
    if (!requireLogin(req, res)) return;
    res.json({ success: true, ...checkToolHealth() });
  });

  app.get('/api/agent-tools/catalog', (req, res) => {
    if (!requireLogin(req, res)) return;
    const catalog = getToolCatalog();
    res.json({ success: true, total: catalog.length, tools: catalog });
  });

  return true;
}

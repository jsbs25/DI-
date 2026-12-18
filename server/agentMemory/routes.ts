/**
 * ONE AUTONOMOUS INTELLIGENCE · One Memory 管理接口（子任务 F）
 *
 * 开关：ONE_AGENT_MEMORY_ADMIN（默认关，环境变量 =1 开）。关时数据接口回 503，
 * /status 仍可读（只回开关状态与前端接线结论，不回记忆数据）。
 * 身份：deps.resolveMemoryUserId(req) 由接线方注入，须复用 server.ts 的
 * resolveAiMemoryOwnerId 逻辑（登录 userId 优先；语义开关开时匿名只认签名
 * memoryToken；关时走旧 profileKey 逻辑）。未注入时兜底为登录 userId 或 guest。
 * 语义记忆开关 ONE_AI_SEMANTIC_MEMORY 本文件不改默认值（待 Boss 拍板）。
 */
import type { Express, Request } from 'express';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { isSemanticMemoryEnabled } from '../ai/semanticMemory.ts';
import type { MemoryCategory, MemoryStatus } from '../ai/memoryStore.ts';
import { memoryAdmin, type MemoryAdmin } from './memoryAdmin.ts';
import { memoryService } from './memoryService.ts';
import { isEligiblePersistentUserId } from './persistentMemory.ts';
import { deleteAgentPlaybook, listAgentPlaybooks, setAgentPlaybookEnabled } from './playbooks.ts';

export interface AgentMemoryRouteDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  /** 复用 server.ts resolveAiMemoryOwnerId 的请求级解析；未注入时兜底登录 id / guest */
  resolveMemoryUserId?: (req: Request) => string;
  isBoss?: (req: Request) => boolean;
  /** Same-origin mutation guard reused from server.ts. */
  verifyMutationOrigin?: (req: Request, res: any) => boolean;
  /** 测试注入用；缺省走默认单例 */
  admin?: MemoryAdmin;
}

export function isAgentMemoryAdminEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_MEMORY_ADMIN');
}

/**
 * 前端身份令牌接线核实结论（2026-11-28 子任务 F 以代码 grep 实证）：
 * - 已接线（语音 WS 路径）：src/utils/aiProfile.ts 的 ensureAiMemoryToken()
 *   向 POST /api/ai/memory-identity 领取服务端签名令牌并存 localStorage；
 *   appendAiMemoryTokenParam() 给 WS 地址带 memoryToken；AIHub.tsx 与
 *   HolographicAICompanion.tsx 均已调用。服务端 aiLiveWs 解析 url/msg 令牌。
 * - HTTP 文字路径（2026-11-28 接续轮次已补齐）：aiProfile.ts 新增
 *   aiMemoryTokenHeaders()，AIHub 的文字聊天/语音回合/记忆 CRUD/会话/任务确认
 *   与悬浮伙伴 companion-turn-stream 请求均带 x-memory-token 头（服务端
 *   extractMemoryToken 优先读头）；语义开关关时服务端忽略该头，行为不变。
 * - oneAiSwitches.ts 中「前端从不调用签发接口」的注释已过时；语义开关仍
 *   默认关，是否开启待 Boss 拍板，本任务不改默认值。
 */
export const FRONTEND_MEMORY_TOKEN_WIRING = {
  verifiedAt: '2026-11-28',
  wsVoicePathWired: true,
  httpChatPathWired: true,
  evidence: [
    'src/utils/aiProfile.ts: ensureAiMemoryToken() POST /api/ai/memory-identity + localStorage 缓存',
    'src/utils/aiProfile.ts: appendAiMemoryTokenParam() 给 WS URL 追加 memoryToken',
    'src/components/ai/AIHub.tsx 与 HolographicAICompanion.tsx 均已调用 appendAiMemoryTokenParam',
    'src/utils/aiProfile.ts: aiMemoryTokenHeaders() 给 HTTP 请求带 x-memory-token 头，AIHub 文字聊天/记忆/会话/任务确认与悬浮伙伴 companion-turn-stream 均已接入',
  ],
  conclusion:
    '前端身份令牌已接线（语音 WS + HTTP 文字两条路径）；登录用户仍靠会话 userId 优先。语义记忆开关仍默认关，待 Boss 拍板。',
} as const;

const CATEGORIES: MemoryCategory[] = ['goal', 'project', 'habit', 'preference', 'decision', 'fact', 'relationship'];
const STATUSES: Array<MemoryStatus | 'all'> = ['active', 'superseded', 'archived', 'all'];

export function registerAgentMemoryRoutes(app: Express, deps: AgentMemoryRouteDeps): void {
  const admin = deps.admin || memoryAdmin;

  function resolveUserId(req: Request): string {
    if (deps.resolveMemoryUserId) {
      const resolved = String(deps.resolveMemoryUserId(req) || '').trim();
      if (resolved) return resolved.slice(0, 96);
    }
    const user = deps.getSessionUser(req);
    return user?.id ? String(user.id).slice(0, 96) : 'guest';
  }

  function gate(req: Request, res: any): boolean {
    if (isAgentMemoryAdminEnabled()) return true;
    res.status(503).json({
      success: false,
      error: '记忆管理接口未开启（开关 ONE_AGENT_MEMORY_ADMIN 关闭）。ONE AI 已记录该请求，开启后可重试。',
    });
    return false;
  }

  app.get('/api/agent-memory/status', (req, res) => {
    const enabled = isAgentMemoryAdminEnabled();
    const base: Record<string, unknown> = {
      success: true,
      memoryAdminEnabled: enabled,
      semanticMemoryEnabled: isSemanticMemoryEnabled(),
      frontendWiring: FRONTEND_MEMORY_TOKEN_WIRING,
    };
    if (!enabled) {
      return res.json(base);
    }
    const userId = resolveUserId(req);
    return res.json({ ...base, userId, stats: admin.getStats(userId) });
  });

  app.get('/api/agent-memory/list', async (req, res) => {
    if (!gate(req, res)) return;
    const userId = resolveUserId(req);
    if (isEligiblePersistentUserId(userId)) {
      const limit = Math.max(1, Math.min(200, Number(req.query.pageSize || 50)));
      const page = Math.max(1, Number(req.query.page || 1));
      let items = await memoryService.list(userId, 200);
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLocaleLowerCase() : '';
      const category = typeof req.query.category === 'string' ? req.query.category : '';
      if (q) items = items.filter((item) => item.content.toLocaleLowerCase().includes(q));
      if (category) items = items.filter((item) => item.category === category);
      const total = items.length;
      const start = (page - 1) * limit;
      const paged = items.slice(start, start + limit).map((item) => ({
        id: item.id, userId: item.userId, summary: item.content, category: item.category,
        canonicalKey: item.canonicalKey, keywords: item.keywords, confidence: item.confidence,
        importance: item.importance, source: item.source, status: item.status,
        createdAt: item.createdAt, updatedAt: item.updatedAt, expiresAt: item.expiresAt,
      }));
      return res.json({ success: true, userId, items: paged, memories: paged, total, page, pageSize: limit, backend: 'memory-service-v2' });
    }
    const categoryRaw = typeof req.query.category === 'string' ? req.query.category : '';
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : '';
    const result = admin.listMemories(userId, {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      category: CATEGORIES.includes(categoryRaw as MemoryCategory) ? (categoryRaw as MemoryCategory) : undefined,
      status: STATUSES.includes(statusRaw as MemoryStatus | 'all') ? (statusRaw as MemoryStatus | 'all') : undefined,
      page: Number(req.query.page || 1),
      pageSize: Number(req.query.pageSize || 50),
    });
    return res.json({ success: true, userId, ...result });
  });

  app.patch('/api/agent-memory/:id', async (req, res) => {
    if (!gate(req, res)) return;
    const userId = resolveUserId(req);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    if (isEligiblePersistentUserId(userId)) {
      const patch: {
        summary?: string;
        category?: MemoryCategory;
        importance?: number;
        confidence?: number;
        status?: 'active' | 'superseded' | 'archived' | 'deleted';
      } = {};
      if (typeof body.summary === 'string') patch.summary = body.summary;
      if (typeof body.category === 'string' && CATEGORIES.includes(body.category as MemoryCategory)) patch.category = body.category as MemoryCategory;
      if (typeof body.importance === 'number') patch.importance = body.importance;
      if (typeof body.confidence === 'number') patch.confidence = body.confidence;
      if (typeof body.status === 'string' && ['active', 'superseded', 'archived', 'deleted'].includes(body.status)) {
        patch.status = body.status as 'active' | 'superseded' | 'archived' | 'deleted';
      }
      if (Object.keys(patch).length === 0) return res.status(400).json({ success: false, error: 'no_supported_memory_changes' });
      const updated = await memoryService.update(userId, req.params.id, patch);
      if (!updated.ok) return res.status(404).json({ success: false, error: updated.error });
      return res.json({ success: true, memory: updated.memory, status: updated.action === 'deleted' ? 'deleted' : 'updated' });
    }
    const patch: Record<string, unknown> = {};
    if (typeof body.summary === 'string') patch.summary = body.summary;
    if (typeof body.category === 'string' && CATEGORIES.includes(body.category as MemoryCategory)) {
      patch.category = body.category;
    }
    if (typeof body.importance === 'number') patch.importance = body.importance;
    if (typeof body.confidence === 'number') patch.confidence = body.confidence;
    if (typeof body.status === 'string' && ['active', 'superseded', 'archived'].includes(body.status)) {
      patch.status = body.status;
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ success: false, error: '没有可更新的字段（summary/category/importance/confidence/status）。' });
    }
    const updated = admin.updateMemory(userId, req.params.id, patch as any);
    if (!updated) {
      return res.status(404).json({ success: false, error: '未找到该记忆，或新内容不合规（过短/闲聊类会被记忆卫生规则拒绝）。' });
    }
    return res.json({ success: true, memory: updated });
  });

  app.delete('/api/agent-memory/:id', async (req, res) => {
    if (!gate(req, res)) return;
    const userId = resolveUserId(req);
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    if (isEligiblePersistentUserId(userId)) {
      const out = await memoryService.delete(userId, req.params.id);
      if (!out.ok) return res.status(404).json({ success: false, error: out.error });
      return res.json({ success: true, softDeleted: true, status: 'deleted' });
    }
    const ok = admin.deleteMemory(userId, req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, error: '未找到该记忆。' });
    }
    return res.json({ success: true, softDeleted: true, status: 'archived' });
  });

  app.get('/api/agent-memory/export', async (req, res) => {
    if (!gate(req, res)) return;
    const userId = resolveUserId(req);
    if (memoryService.isEnabled() && isEligiblePersistentUserId(userId)) {
      const memories = await memoryService.list(userId, 200);
      return res.json({ success: true, export: { userId, exportedAt: new Date().toISOString(), count: memories.length, memories } });
    }
    return res.json({ success: true, export: admin.exportMemories(userId) });
  });

  app.get('/api/agent-playbooks', (req, res) => {
    if (!isOneAiSwitchOn('ONE_AI_PLAYBOOKS')) return res.status(404).json({ success: false, error: 'playbooks_disabled' });
    const userId = resolveUserId(req);
    if (!isEligiblePersistentUserId(userId)) return res.status(403).json({ success: false, error: 'persistent_memory_requires_authenticated_user' });
    return res.json({ success: true, playbooks: listAgentPlaybooks(userId, true) });
  });

  app.patch('/api/agent-playbooks/:id', (req, res) => {
    if (!isOneAiSwitchOn('ONE_AI_PLAYBOOKS')) return res.status(404).json({ success: false, error: 'playbooks_disabled' });
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = resolveUserId(req);
    if (!isEligiblePersistentUserId(userId)) return res.status(403).json({ success: false, error: 'persistent_memory_requires_authenticated_user' });
    if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ success: false, error: 'enabled_boolean_required' });
    const ok = setAgentPlaybookEnabled(userId, req.params.id, req.body.enabled);
    if (!ok) return res.status(404).json({ success: false, error: 'playbook_not_found' });
    return res.json({ success: true, enabled: req.body.enabled });
  });

  app.delete('/api/agent-playbooks/:id', (req, res) => {
    if (!isOneAiSwitchOn('ONE_AI_PLAYBOOKS')) return res.status(404).json({ success: false, error: 'playbooks_disabled' });
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) return;
    const userId = resolveUserId(req);
    if (!isEligiblePersistentUserId(userId)) return res.status(403).json({ success: false, error: 'persistent_memory_requires_authenticated_user' });
    const ok = deleteAgentPlaybook(userId, req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: 'playbook_not_found' });
    return res.json({ success: true, deleted: true });
  });

  app.post('/api/agent-memory/dedup', async (req, res) => {
    if (!gate(req, res)) return;
    const userId = resolveUserId(req);
    const dryRun = req.body?.dryRun !== false;
    const threshold = typeof req.body?.threshold === 'number' ? req.body.threshold : undefined;
    // 真语义去重优先（mem0 向量余弦）；向量不可用时内部降级词面并在报告里标注 method
    const report = await admin.dedupMemoriesSemantic(userId, { dryRun, threshold });
    return res.json({ success: true, report });
  });
}

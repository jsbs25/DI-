/**
 * ONE AI CENTER · Muse Spaces & Multi-Thread 服务端路由层 (/api/muse/*)
 *
 * - GET    /api/muse/spaces          — 获取当前用户的全部服务端 Spaces
 * - POST   /api/muse/spaces          — 创建/保存一个 Space
 * - PUT    /api/muse/spaces/:id      — 更新单个 Space（标题、HTML、置顶等）
 * - DELETE /api/muse/spaces/:id      — 删除单个 Space
 * - POST   /api/muse/spaces/generate — 服务端直连 ONE AI 生成或迭代改造可交互 HTML 微应用并直接持久化落库
 * - GET    /api/muse/threads         — 获取当前用户的全部多线程对话
 * - PUT    /api/muse/threads/:id     — 同步/更新单条对话（含改名、置顶、消息记录）
 * - DELETE /api/muse/threads/:id     — 删除单条对话
 */
import type { Express, Request, Response } from 'express';
import { runUnifiedAiTurn } from '../ai/unifiedAiCore.ts';
import {
  deleteUserMuseSpace,
  deleteUserMuseThread,
  getMuseStateDb,
  getUserMuseSpace,
  listUserMuseSpaces,
  listUserMuseThreads,
  newMuseId,
  upsertUserMuseSpace,
  upsertUserMuseThread,
  type MuseMode,
} from './db.ts';

export interface MountMuseStateDeps {
  getSessionUser: (req: Request) => { id: string; username?: string; role?: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
}

function extractHtmlDocument(raw: string): string | null {
  const text = String(raw || '');
  const fenced = text.match(/```(?:html|htm|svg)?\s*\n([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    const body = fenced[1].trim();
    if (body.length > 32) {
      if (/<!doctype|<html/i.test(body)) return body;
      if (body.startsWith('<svg')) {
        return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:24px;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#faf9f7;}</style></head><body>${body}</body></html>`;
      }
      return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:20px;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;background:#faf9f7;color:#171717;}</style></head><body>${body}</body></html>`;
    }
  }
  const rawHtml = text.match(/(<!doctype html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i);
  if (rawHtml && rawHtml[1]) return rawHtml[1].trim();
  return null;
}

export function mountMuseState(app: Express, deps: MountMuseStateDeps): void {
  getMuseStateDb();

  const requireUser = (req: Request, res: Response): { id: string; username?: string } | null => {
    const u = deps.getSessionUser(req);
    if (!u || !u.id) {
      res.status(401).json({ success: false, error: '请先登录后同步云端专属空间与多轮会话。' });
      return null;
    }
    return u;
  };

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin && !deps.verifyMutationOrigin(req, res)) {
      if (!res.headersSent) {
        res.status(403).json({ success: false, error: '请求来源校验失败。' });
      }
      return false;
    }
    return true;
  };

  // ── Spaces CRUD ──────────────────────────────────────────────────────────

  app.get('/api/muse/spaces', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const spaces = listUserMuseSpaces(user.id);
      res.json({ success: true, spaces });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '读取专属空间失败',
      });
    }
  });

  app.post('/api/muse/spaces', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const title = String(b.title || '').trim();
    if (!title) {
      res.status(400).json({ success: false, error: '空间名称不能为空。' });
      return;
    }
    try {
      const space = upsertUserMuseSpace({
        userId: user.id,
        id: b.id ? String(b.id) : undefined,
        title,
        subtitle: typeof b.subtitle === 'string' ? b.subtitle : undefined,
        prompt: typeof b.prompt === 'string' ? b.prompt : undefined,
        mode: b.mode as MuseMode | undefined,
        kind: b.kind === 'routine' ? 'routine' : 'app',
        html: typeof b.html === 'string' ? b.html : undefined,
        pinned: typeof b.pinned === 'boolean' ? b.pinned : undefined,
        builtIn: typeof b.builtIn === 'boolean' ? b.builtIn : false,
      });
      res.status(201).json({ success: true, space });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '保存专属空间失败',
      });
    }
  });

  app.put('/api/muse/spaces/:id', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const spaceId = String(req.params.id || '').trim().slice(0, 80);
    if (!spaceId) {
      res.status(400).json({ success: false, error: '缺少空间 ID。' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    try {
      const existing = getUserMuseSpace(user.id, spaceId);
      const space = upsertUserMuseSpace({
        userId: user.id,
        id: spaceId,
        title: typeof b.title === 'string' && b.title.trim() ? b.title.trim() : existing?.title || '我的专属空间',
        subtitle: typeof b.subtitle === 'string' ? b.subtitle : undefined,
        prompt: typeof b.prompt === 'string' ? b.prompt : undefined,
        mode: b.mode as MuseMode | undefined,
        kind: b.kind === 'routine' ? 'routine' : b.kind === 'app' ? 'app' : undefined,
        html: typeof b.html === 'string' ? b.html : undefined,
        pinned: typeof b.pinned === 'boolean' ? b.pinned : undefined,
        builtIn: typeof b.builtIn === 'boolean' ? b.builtIn : undefined,
      });
      res.json({ success: true, space });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '更新专属空间失败',
      });
    }
  });

  app.delete('/api/muse/spaces/:id', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const spaceId = String(req.params.id || '').trim().slice(0, 80);
    if (!spaceId) {
      res.status(400).json({ success: false, error: '缺少空间 ID。' });
      return;
    }
    const deleted = deleteUserMuseSpace(user.id, spaceId);
    res.json({ success: true, deleted, id: spaceId });
  });

  // ── Server-Side Generative UI Space Builder & Refiner ────────────────────
  app.post('/api/muse/spaces/generate', async (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const instruction = String(b.prompt || b.instruction || '').trim().slice(0, 4000);
    if (!instruction) {
      res.status(400).json({ success: false, error: '请描述你想生成的微应用需求。' });
      return;
    }
    const isZh = b.lang !== 'en';
    const existingSpaceId = typeof b.spaceId === 'string' ? b.spaceId.trim().slice(0, 80) : '';
    const existingSpace = existingSpaceId ? getUserMuseSpace(user.id, existingSpaceId) : null;
    const previousHtml =
      typeof b.previousHtml === 'string' && b.previousHtml.trim()
        ? b.previousHtml.slice(0, 18000)
        : existingSpace?.html?.slice(0, 18000) || '';

    const prompt = previousHtml
      ? isZh
        ? `请根据以下修改要求，直接改造这份单文件可交互 HTML 微应用，并返回完整的单个 \`\`\`html 代码块（不要省略任何代码，保留已有有效功能，所有样式与脚本内联，数据用 localStorage 持久化，视觉风格保持干净克制的现代暖白质感）：\n\n修改要求：${instruction}\n\n当前 HTML：\n\`\`\`html\n${previousHtml}\n\`\`\``
        : `Update this self-contained interactive HTML mini-app according to the request and return a complete single \`\`\`html code block with all CSS/JS inline and localStorage persistence:\n\nChange request: ${instruction}\n\nCurrent HTML:\n\`\`\`html\n${previousHtml}\n\`\`\``
      : isZh
        ? `请为我现场制作一个完整、精致、可直接交互使用的单文件 HTML 微应用（ONE AI Space）。要求：\n1. 只输出一个完整的 \`\`\`html 代码块（<!doctype html>...</html>），全部 CSS 与 JS 内联，不依赖外部 CDN。\n2. 视觉风格保持极简高级的暖白纸面与深墨对比（#faf9f7 背景、#ffffff 卡片、#171717 主墨色、圆角 16–20px、清晰的留白与数字等宽字体）。\n3. 所有交互功能真实可用，并自动用 localStorage 持久化用户数据。\n\n用户需求：${instruction}`
        : `Build a complete, polished, self-contained single-file interactive HTML mini-app (ONE AI Space). Output one complete \`\`\`html code block (<!doctype html>...</html>) with all CSS/JS inline, zero external CDN dependencies, serene warm-white & deep-ink visual polish, and localStorage persistence.\n\nUser request: ${instruction}`;

    try {
      const turn = await runUnifiedAiTurn({
        prompt,
        systemInstruction:
          '你是 ONE AI 生成式微应用架构师。只输出完整可直接运行的单个 ```html 代码块，不依赖外部 CDN，不透露任何内部模型或厂商信息。',
        mode: 'code',
        speed: 'fast',
        maxTokens: 4800,
        temperature: 0.3,
      });

      const html = turn.success && turn.content ? extractHtmlDocument(turn.content) : null;
      if (!html) {
        res.status(502).json({
          success: false,
          error: isZh
            ? '服务端未能生成完整的 HTML 微应用，请换一种更具体的描述重试。'
            : 'Could not generate a complete HTML mini-app — please refine your prompt and retry.',
        });
        return;
      }

      const rawTitle = typeof b.title === 'string' ? b.title.trim() : '';
      const derivedTitle =
        rawTitle ||
        existingSpace?.title ||
        instruction.replace(/^(帮我|请|为我|做|做一个|制作一个|生成一个)\s*/i, '').slice(0, 18) ||
        (isZh ? '我的专属空间' : 'Custom Space');

      const saved = upsertUserMuseSpace({
        userId: user.id,
        id: existingSpace?.id || existingSpaceId || newMuseId('space'),
        title: derivedTitle,
        subtitle: existingSpace?.subtitle || (instruction.slice(0, 36) + (instruction.length > 36 ? '…' : '')),
        prompt: existingSpace?.prompt || instruction,
        mode: 'code',
        kind: 'app',
        html,
        pinned: existingSpace?.pinned ?? true,
        builtIn: existingSpace?.builtIn ?? false,
      });

      res.status(201).json({ success: true, space: saved });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '生成微应用失败',
      });
    }
  });

  // ── Threads CRUD ─────────────────────────────────────────────────────────

  app.get('/api/muse/threads', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    try {
      const threads = listUserMuseThreads(user.id);
      res.json({ success: true, threads });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '读取会话列表失败',
      });
    }
  });

  app.put('/api/muse/threads/:id', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const threadId = String(req.params.id || '').trim().slice(0, 100);
    if (!threadId) {
      res.status(400).json({ success: false, error: '缺少会话 ID。' });
      return;
    }
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    try {
      const thread = upsertUserMuseThread({
        userId: user.id,
        id: threadId,
        title: typeof b.title === 'string' ? b.title : undefined,
        preview: typeof b.preview === 'string' ? b.preview : undefined,
        mode: b.mode as MuseMode | undefined,
        pinned: typeof b.pinned === 'boolean' ? b.pinned : undefined,
        messages: Array.isArray(b.messages) ? b.messages : undefined,
        createdAt: typeof b.createdAt === 'number' ? b.createdAt : undefined,
        updatedAt: typeof b.updatedAt === 'number' ? b.updatedAt : undefined,
      });
      res.json({ success: true, thread });
    } catch (err) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : '保存会话失败',
      });
    }
  });

  app.delete('/api/muse/threads/:id', (req, res) => {
    const user = requireUser(req, res);
    if (!user || !checkOrigin(req, res)) return;
    const threadId = String(req.params.id || '').trim().slice(0, 100);
    if (!threadId) {
      res.status(400).json({ success: false, error: '缺少会话 ID。' });
      return;
    }
    const deleted = deleteUserMuseThread(user.id, threadId);
    res.json({ success: true, deleted, id: threadId });
  });
}

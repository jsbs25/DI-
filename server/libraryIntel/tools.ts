/**
 * ONE LIBRARY INTELLIGENCE · AI 中心工具登记（子任务 B）
 *
 * 向 toolRegistry 登记 6 个服务端工具（补齐审计差距③「AI 中心对图书馆只有开书动作」）：
 *   search_library（read）/ ask_book（read）/ read_section（read）/
 *   make_study_cards（write）/ start_research（write）/ library_progress（read）
 *
 * 登记方式与现有规矩对齐（server/ai/toolRegistry.ts 的 ToolDef）：
 * - sideEffect 分级：只读=read；写自己数据的=write；
 * - 确认门：现有 CONFIRM_TOOLS 只含对外/高风险动作（send_to_partner、web_submit 等），
 *   写自己数据的工具（create_file、recall_or_save_memory）不走确认门；
 *   本组 6 个工具均为本人书库内读写，照此规矩不设 requiresConfirm。
 *   若 Boss 要求 start_research 也走确认，把对应 def 的 requiresConfirm 改 true 即可。
 * - 开关 ONE_LIBRARY_INTEL 默认关（db.ts isLibraryIntelEnabled，env=1 才开）：
 *   关时 execute 直接回 disabled，工具清单侧由协调人在 listTextAgentTools 里过滤。
 *
 * 协调人接线（最小侵入，共 3 处）：
 * 1) server/ai/toolRegistry.ts：import { LIBRARY_INTEL_TOOL_DEFS } from '../libraryIntel/tools.ts';
 *    并把 ...LIBRARY_INTEL_TOOL_DEFS 展开进 TEXT_ONLY_TOOL_DEFS 数组（必须在 textOnlyToolMap 构建前）。
 * 2) server/ai/toolExecutor.ts：handlers 里加 6 个条目，统一转发 executeLibraryIntelTool(name, args, ctx)
 *    （ctx.userId 取 ctx.authUserId；无登录用户一律拒绝，不走 guest 共享——修审计 E 项）。
 * 3) server/ai/reasoningEngine.ts：TEXT_AGENT_TOOL_NAMES 追加 LIBRARY_INTEL_TOOL_NAMES，
 *    并在 listTextAgentTools 里按 isLibraryIntelEnabled() 过滤（关时清单与改动前一致）。
 *
 * 隔离：每个工具都要求 ctx.userId（登录用户 id），内部全部走 readingAi/learning/research
 * 的 owner 校验；越权返回「不存在」语义，不泄露他人书目。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { ToolDef } from '../ai/toolRegistry.ts';
import { isLibraryIntelEnabled, type LibChunk } from './db.ts';
import {
  loadReadableDocument,
  type HybridSearchFn,
  type ReadingAi,
} from './readingAi.ts';
import type { Learning } from './learning.ts';
import type { Research } from './research.ts';

export interface LibraryIntelToolsDeps {
  db: DatabaseSync;
  search: HybridSearchFn;
  readingAi: ReadingAi;
  learning: Learning;
  research: Research;
}

export interface LibraryToolContext {
  /** 登录用户 id（store user.id）；缺失即拒绝，不提供 guest 兜底 */
  userId?: string;
  lang?: string;
}

export const LIBRARY_INTEL_TOOL_NAMES = [
  'search_library',
  'ask_book',
  'read_section',
  'make_study_cards',
  'start_research',
  'library_progress',
] as const;

export type LibraryIntelToolName = (typeof LIBRARY_INTEL_TOOL_NAMES)[number];

export function isLibraryIntelToolName(name: string): name is LibraryIntelToolName {
  return (LIBRARY_INTEL_TOOL_NAMES as readonly string[]).includes(name);
}

export const LIBRARY_INTEL_TOOL_DEFS: ToolDef[] = [
  {
    name: 'search_library',
    description:
      '在用户自己的图书馆里全文检索（已入库的书）：按关键词/问题找原文段落，返回带出处（书名/章节/页码/原文摘录）的结果。只读。想先找到哪本书哪一段再细读时用这个；想直接要答案用 ask_book。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索词或一句话问题' },
        docId: { type: 'string', description: '可选：只在一本书里搜（文档 id）' },
        limit: { type: 'number', description: '返回条数，默认 6，最多 10' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'ask_book',
    description:
      '向用户图书馆里的一本书（或整个书库）提问：只依据书中检索到的原文段落回答，并附引用出处；书里没依据会明说，不编造。docId 不填则问整个书库。只读。',
    paramsSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: '要问的问题' },
        docId: { type: 'string', description: '可选：指定一本书（文档 id）；不填问整个书库' },
      },
      required: ['question'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'read_section',
    description:
      '读用户图书馆里某本书的指定章节/段落原文：给 docId + chapterId 读一章，或给 chunkId 读某段及邻近段落。返回原文与出处。只读。需要逐字核对原文时用这个。',
    paramsSchema: {
      type: 'object',
      properties: {
        docId: { type: 'string', description: '文档 id' },
        chapterId: { type: 'string', description: '可选：章节 id（与 chunkId 二选一）' },
        chunkId: { type: 'string', description: '可选：段落 id（读该段及前后邻段）' },
        limit: { type: 'number', description: '最多返回段数，默认 6，最多 12' },
      },
      required: ['docId'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'make_study_cards',
    description:
      '把用户图书馆里一本书（或一章）做成学习卡片（正面提问、背面答案，带原文出处），存进他的复习队列，到期自动提醒复习。会往他的书库里写卡片。',
    paramsSchema: {
      type: 'object',
      properties: {
        docId: { type: 'string', description: '文档 id' },
        chapterId: { type: 'string', description: '可选：只针对这一章做卡片' },
        count: { type: 'number', description: '卡片张数，默认 8，最多 20' },
        focus: { type: 'string', description: '可选：聚焦主题（如「核心概念」）' },
      },
      required: ['docId'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 45000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'start_research',
    description:
      '发起跨书研究：选 1-8 本用户书库里的书，围绕一个主题在后台拆子问题、跨书取证、对照，生成四栏报告（事实/观点/分析/推断，带引用）。关掉页面也会继续跑，完成后通知。会创建研究任务。',
    paramsSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: '研究主题' },
        docIds: {
          type: 'array',
          items: { type: 'string' },
          description: '参与研究的文档 id 数组（1-8 本）',
        },
      },
      required: ['topic', 'docIds'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 20000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'library_progress',
    description:
      '查用户的阅读与学习进度：各书读到百分之几、卡片到期/掌握情况、测验平均分、进行中的研究。只读。用户问「我读到哪了/复习情况怎么样」时用这个。',
    paramsSchema: {
      type: 'object',
      properties: {
        docId: { type: 'string', description: '可选：只看一本书的进度' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

function disabledResult(): Record<string, unknown> {
  return { ok: false, error: '图书馆智能功能还没开启（ONE_LIBRARY_INTEL 开关未打开）。' };
}

function noUserResult(): Record<string, unknown> {
  return { ok: false, error: '需要先登录才能用图书馆工具。' };
}

export function createLibraryIntelTools(deps: LibraryIntelToolsDeps) {
  const { db, search, readingAi, learning, research } = deps;

  async function searchLibrary(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Promise<Record<string, unknown>> {
    const query = String(args.query || '').trim();
    if (!query) return { ok: false, error: '检索词不能为空。' };
    const docId = String(args.docId || '').trim();
    let docIds: string[] | undefined;
    if (docId) {
      const r = loadReadableDocument(db, ctx.userId!, docId);
      if (!r.ok) return { ok: false, error: '这本书不存在或你无权查看。' };
      docIds = [r.value.id];
    }
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 6));
    const hits = await search(ctx.userId!, query, { docIds, limit });
    return {
      ok: true,
      results: hits.map((h) => ({
        docId: h.citation.docId,
        docTitle: h.citation.docTitle,
        chapterTitle: h.citation.chapterTitle,
        page: h.citation.page,
        chunkId: h.chunk.id,
        quote: h.citation.quote,
        score: h.score,
      })),
      summary:
        hits.length === 0
          ? '书库里没搜到相关段落。'
          : `找到 ${hits.length} 段原文（来自《${hits[0].citation.docTitle}》等）。`,
    };
  }

  async function askBook(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Promise<Record<string, unknown>> {
    const question = String(args.question || '').trim();
    if (!question) return { ok: false, error: '问题不能为空。' };
    const docId = String(args.docId || '').trim();
    const r = docId
      ? await readingAi.askBook(ctx.userId!, docId, question, { lang: ctx.lang })
      : await readingAi.askLibrary(ctx.userId!, question, { lang: ctx.lang });
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      answer: r.value.answer,
      grounded: r.value.grounded,
      citations: r.value.citations,
      summary: r.value.notice,
    };
  }

  function readSection(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Record<string, unknown> {
    const docId = String(args.docId || '').trim();
    if (!docId) return { ok: false, error: '缺少文档 id。' };
    const docRes = loadReadableDocument(db, ctx.userId!, docId);
    if (!docRes.ok) return { ok: false, error: '这本书不存在或你无权查看。' };
    const doc = docRes.value;
    const limit = Math.max(1, Math.min(12, Number(args.limit) || 6));
    const chunkId = String(args.chunkId || '').trim();
    const chapterId = String(args.chapterId || '').trim();
    let chunks: LibChunk[] = [];
    if (chunkId) {
      const center = db
        .prepare('SELECT * FROM lib_chunks WHERE id = ? AND doc_id = ?')
        .get(chunkId, doc.id) as LibChunk | undefined;
      if (!center) return { ok: false, error: '这段原文不存在。' };
      chunks = db
        .prepare(
          'SELECT * FROM lib_chunks WHERE doc_id = ? AND idx BETWEEN ? AND ? ORDER BY idx ASC LIMIT ?',
        )
        .all(doc.id, center.idx - 2, center.idx + 2, limit) as unknown as LibChunk[];
    } else if (chapterId) {
      chunks = db
        .prepare(
          'SELECT * FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC LIMIT ?',
        )
        .all(doc.id, chapterId, limit) as unknown as LibChunk[];
      if (chunks.length === 0) return { ok: false, error: '这一章不存在或还没有正文。' };
    } else {
      chunks = db
        .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? ORDER BY idx ASC LIMIT ?')
        .all(doc.id, limit) as unknown as LibChunk[];
    }
    if (chunks.length === 0) {
      return { ok: false, error: '这本书还没有可读的正文段落（可能还没入库完成）。' };
    }
    const chapterTitleOf = (cid: string | null): string => {
      if (!cid) return '';
      const ch = db
        .prepare('SELECT title FROM lib_chapters WHERE id = ?')
        .get(cid) as { title: string } | undefined;
      return ch?.title || '';
    };
    return {
      ok: true,
      docTitle: doc.title,
      sections: chunks.map((c) => ({
        chunkId: c.id,
        chapterTitle: chapterTitleOf(c.chapter_id),
        page: c.page,
        text: c.text,
      })),
      summary: `已读出《${doc.title}》${chunks.length} 段原文。`,
    };
  }

  async function makeStudyCards(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Promise<Record<string, unknown>> {
    const docId = String(args.docId || '').trim();
    if (!docId) return { ok: false, error: '缺少文档 id。' };
    const r = await learning.generateCards(ctx.userId!, docId, {
      chapterId: String(args.chapterId || '').trim() || undefined,
      count: Number(args.count) || undefined,
      focus: String(args.focus || '').trim() || undefined,
    });
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      cardCount: r.value.cards.length,
      cards: r.value.cards.map((c) => ({ id: c.id, front: c.front, back: c.back })),
      summary: r.value.notice,
    };
  }

  function startResearch(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Record<string, unknown> {
    const topic = String(args.topic || '').trim();
    const docIds = Array.isArray(args.docIds)
      ? args.docIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const r = research.createResearch(ctx.userId!, { topic, docIds });
    if (!r.ok) return { ok: false, error: r.error };
    return {
      ok: true,
      researchId: r.value.research.id,
      enqueued: r.value.enqueued,
      summary: r.value.notice,
    };
  }

  function libraryProgress(
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Record<string, unknown> {
    const docId = String(args.docId || '').trim() || undefined;
    if (docId) {
      const r = loadReadableDocument(db, ctx.userId!, docId);
      if (!r.ok) return { ok: false, error: '这本书不存在或你无权查看。' };
    }
    const stats = learning.mastery(ctx.userId!, { docId });
    const activeResearch = research
      .listResearch(ctx.userId!, { limit: 5 })
      .filter((x) => x.status === 'pending' || x.status === 'running' || x.status === 'paused')
      .map((x) => ({ id: x.id, topic: x.topic, status: x.status }));
    return {
      ok: true,
      ...stats,
      activeResearch,
      summary:
        `到期卡片 ${stats.cards.due} 张，已掌握 ${stats.cards.mature}/${stats.cards.total} 张` +
        (stats.quizzes.avgScore != null ? `，测验平均 ${stats.quizzes.avgScore} 分` : '') +
        `，进行中研究 ${activeResearch.length} 个。`,
    };
  }

  /** 统一执行入口（toolExecutor 转发到这里；返回形状与现有工具一致：{ok, ...}）。 */
  async function executeLibraryIntelTool(
    name: string,
    args: Record<string, unknown>,
    ctx: LibraryToolContext,
  ): Promise<Record<string, unknown> | null> {
    if (!isLibraryIntelToolName(name)) return null;
    if (!isLibraryIntelEnabled()) return disabledResult();
    if (!ctx.userId) return noUserResult();
    try {
      switch (name) {
        case 'search_library':
          return await searchLibrary(args, ctx);
        case 'ask_book':
          return await askBook(args, ctx);
        case 'read_section':
          return readSection(args, ctx);
        case 'make_study_cards':
          return await makeStudyCards(args, ctx);
        case 'start_research':
          return startResearch(args, ctx);
        case 'library_progress':
          return libraryProgress(args, ctx);
        default:
          return null;
      }
    } catch (err) {
      return {
        ok: false,
        error: `图书馆工具执行失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
      };
    }
  }

  return { defs: LIBRARY_INTEL_TOOL_DEFS, executeLibraryIntelTool };
}

export type LibraryIntelTools = ReturnType<typeof createLibraryIntelTools>;

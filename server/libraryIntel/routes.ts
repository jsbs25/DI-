/**
 * ONE LIBRARY INTELLIGENCE · REST 路由（子任务 B）
 *
 * 前缀 /api/library-intel/*，模式与 server/agentRuntime/routes.ts 一致：
 * - 开关 ONE_LIBRARY_INTEL 关时全部 404 { error: 'disabled' }（零行为变化）；
 * - 2026-12-13 AI 完全开放：公开/共享书的只读与 AI 问答/摘要/解释/检索对游客
 *   开放（guest:<ip> 每日 1000 次桶，私书仍 404）；上传/进度/批注/知识/卡片/
 *   测验/计划/研究等个人档案仍须登录。写操作走 deps.verifyMutationOrigin；
 * - 所有资源强制 owner/user 校验，越权一律 404（不泄露存在性）；
 * - 私人文档（visibility=private）只有 owner 可见可改，修审计差距①⑤；
 * - 批注只本人可见可删（修审计 E 项「遗留批注全员可见可删」）；
 * - 进度只写 lib_progress 本人行，不再污染全局字段（修审计 E 项）。
 *
 * 上传边界（诚实标注）：文档行由 A 的 ingestDocument 自建（去重+解析+切分），
 * 本路由不预建行。两种入法：
 * - contentText（txt/md 粘贴）：直接转 Buffer 调 ingest；
 * - fileRef（现有上传通道已落盘）：经 deps.resolveFilePath 定位服务端文件后调 ingest；
 *   未注入 resolver 或定位不到 → 501，不假装已入库。
 * ingest 未接线（deps.ingest 缺省）时 POST /documents 返回 501，不建孤儿行。
 */
import fs from 'node:fs';
import { guestTempUserId } from '../guestTemp.ts';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  canReadDocument,
  deleteDocumentCascade,
  getDocument,
  isLibraryIntelEnabled,
  newLibId,
  nowIso,
  setDocumentStatus,
  type DocFormat,
  type DocVisibility,
  type LibAnnotation,
  type LibDocument,
  type LibProgress,
} from './db.ts';
import { recordReadingEvent } from '../learningLoop/db.ts';
import { checkUserQuota } from '../oneAi/quotaAndSecurity.ts';
/** 入库契约（与 A 的 ingest.ts IngestInput/IngestResult 对齐，index.ts 做适配） */
export interface LibraryIngestInput {
  userId: string;
  buffer?: Buffer;
  filePath?: string;
  fileName?: string;
  fileRef?: string;
  title?: string;
  author?: string;
  source?: string;
  visibility?: 'private' | 'shared' | 'public';
}

export interface LibraryIngestResult {
  docId: string;
  deduped: boolean;
  status: string;
}
import {
  loadOwnedDocument,
  loadReadableDocument,
  type HybridSearchFn,
  type LibResult,
  type ReadingAi,
} from './readingAi.ts';
import type { Knowledge } from './knowledge.ts';
import type { Learning } from './learning.ts';
import type { Research } from './research.ts';
import { parsePdf } from './ingest.ts';
import { renderPdfPages } from './pdfRender.ts';
import { ocrDocumentPages, OCR_LANGUAGES, MAX_OCR_PAGES_PER_DOC, type OcrLanguage } from './ocr.ts';

export interface LibraryIntelServices {
  readingAi: ReadingAi;
  knowledge: Knowledge;
  learning: Learning;
  research: Research;
}

export interface LibraryIntelRoutesDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin?: (req: Request, res: Response) => boolean;
  db: DatabaseSync;
  search: HybridSearchFn;
  services: LibraryIntelServices;
  /** 入库（index.ts 接 A 的 ingestDocument；缺省时 POST /documents 返回 501） */
  ingest?: (input: LibraryIngestInput) => Promise<LibraryIngestResult>;
  /** fileRef → 服务端文件路径（现有上传通道落盘约定；未注入时 fileRef 上传返回 501）。
   *  第二参 userId 供注入方校验归属（只允许用户自己的文件区）。 */
  resolveFilePath?: (fileRef: string, userId?: string) => string | null;
}

const FORMATS: DocFormat[] = ['epub', 'pdf', 'docx', 'md', 'txt', 'html', 'xlsx', 'xls', 'pptx', 'csv', 'json', 'xml', 'unknown'];
const VISIBILITIES: DocVisibility[] = ['private', 'shared', 'public'];
const MAX_CONTENT_TEXT = 5_000_000;

export function registerLibraryIntelRoutes(app: Express, deps: LibraryIntelRoutesDeps): void {
  const { db, search, services } = deps;
  const { readingAi, knowledge, learning, research } = services;

  const guardEnabled = (_req: Request, res: Response): boolean => {
    if (!isLibraryIntelEnabled()) {
      res.status(404).json({ error: 'disabled' });
      return false;
    }
    return true;
  };

  const requireUser = (req: Request, _res: Response): { id: string } | null => {
    // 2026-12-18 功能全开放：游客用临时科目隔离个人档案，不再要求登录；
    // 无合法游客 ID 时用 IP 科目兜底（只影响本人临时数据，不串正式账号）。
    const user = deps.getSessionUser(req);
    if (user) return user;
    return { id: guestTempUserId(req) || `guest:${req.ip || 'unknown'}` };
  };

  // 游客或登录用户：AI 生成/公开只读接口免登录，游客走每日 1000 次桶防刷。
  const requireGuestOrUser = (req: Request, res: Response): { id: string } | null => {
    const user = deps.getSessionUser(req);
    if (user) return user;
    const ip = req.ip || 'unknown';
    const quota = checkUserQuota(null, ip);
    if (!quota.allowed) {
      res.status(429).json({ success: false, error: quota.reason || '今天 AI 使用次数已用完，明天再来。' });
      return null;
    }
    return { id: `guest:${ip}` };
  };

  const checkOrigin = (req: Request, res: Response): boolean => {
    if (deps.verifyMutationOrigin) return deps.verifyMutationOrigin(req, res);
    return true;
  };

  const sendResult = <T>(res: Response, r: LibResult<T>, okStatus = 200): void => {
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error, code: r.code });
      return;
    }
    res.status(okStatus).json({ success: true, ...(r.value as Record<string, unknown>) });
  };

  const body = (req: Request): Record<string, unknown> =>
    (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

  const str = (v: unknown, max = 2000): string => String(v ?? '').trim().slice(0, max);

  /* ---------------- 文档 ---------------- */

  app.get('/api/library-intel/documents', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const where: string[] = ["(owner_id = ? OR visibility IN ('shared','public'))"];
    const params: Array<string | number> = [user.id];
    const status = str(req.query.status, 40);
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    const format = str(req.query.format, 20);
    if (format && (FORMATS as string[]).includes(format)) {
      where.push('format = ?');
      params.push(format);
    }
    const q = str(req.query.q, 200);
    if (q) {
      where.push('(title LIKE ? OR author LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS c FROM lib_documents ${whereSql}`)
      .get(...params) as { c: number };
    const documents = db
      .prepare(
        `SELECT * FROM lib_documents ${whereSql} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as LibDocument[];
    res.json({ success: true, documents, total: Number(totalRow.c) });
  });

  app.post('/api/library-intel/documents', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const title = str(b.title, 500);
    if (!title) {
      res.status(400).json({ success: false, error: '书名不能为空。' });
      return;
    }
    const formatRaw = str(b.format, 20).toLowerCase();
    const format: DocFormat = (FORMATS as string[]).includes(formatRaw)
      ? (formatRaw as DocFormat)
      : 'unknown';
    const visRaw = str(b.visibility, 20);
    const visibility: DocVisibility = (VISIBILITIES as string[]).includes(visRaw)
      ? (visRaw as DocVisibility)
      : 'private';

    if (!deps.ingest) {
      res.status(501).json({
        success: false,
        error: '入库管线还没接通（ingest 未注入），暂时不能上传新书。',
      });
      return;
    }

    const fileRef = str(b.fileRef, 1000);
    const contentText = typeof b.contentText === 'string' ? b.contentText : '';
    const ingestInput: LibraryIngestInput = {
      userId: user.id,
      title,
      author: str(b.author, 300) || undefined,
      source: str(b.source, 100) || 'upload',
      visibility,
      fileRef: fileRef || undefined,
    };
    if (contentText) {
      if (contentText.length > MAX_CONTENT_TEXT) {
        res.status(413).json({ success: false, error: '文本内容过大。' });
        return;
      }
      const ext = format === 'md' ? 'md' : format === 'html' ? 'html' : 'txt';
      ingestInput.buffer = Buffer.from(contentText, 'utf-8');
      ingestInput.fileName = `${title}.${ext}`;
    } else if (fileRef) {
      const filePath = deps.resolveFilePath ? deps.resolveFilePath(fileRef, user.id) : null;
      if (!filePath) {
        res.status(501).json({
          success: false,
          error: '文件引用无法定位到服务端文件（resolveFilePath 未注入或文件不在约定目录）。',
        });
        return;
      }
      ingestInput.filePath = filePath;
      ingestInput.fileName = str(b.fileName, 300) || undefined;
    } else {
      res.status(400).json({
        success: false,
        error: '缺少文件内容：请提供 contentText（纯文本）或已上传文件的 fileRef。',
      });
      return;
    }

    try {
      const result = await deps.ingest(ingestInput);
      const doc = getDocument(db, result.docId);
      res.status(result.deduped ? 200 : 201).json({
        success: true,
        document: doc,
        deduplicated: result.deduped,
        notice: result.deduped
          ? '这本书你已经传过了，直接用之前入库的那本。'
          : result.status === 'ready'
            ? '已入库完成，可以检索提问了。'
            : `已登记，当前状态：${result.status}。`,
      });
    } catch (err) {
      res.status(422).json({
        success: false,
        error: `入库失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
      });
    }
  });

  app.get('/api/library-intel/documents/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    res.json({ success: true, document: r.value });
  });

  app.patch('/api/library-intel/documents/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadOwnedDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const b = body(req);
    const cur = r.value;
    const next: LibDocument = {
      ...cur,
      title: b.title !== undefined ? str(b.title, 500) || cur.title : cur.title,
      author: b.author !== undefined ? str(b.author, 300) : cur.author,
      visibility:
        b.visibility !== undefined && (VISIBILITIES as string[]).includes(str(b.visibility, 20))
          ? (str(b.visibility, 20) as DocVisibility)
          : cur.visibility,
      updated_at: nowIso(),
    };
    db.prepare(
      'UPDATE lib_documents SET title = ?, author = ?, visibility = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
    ).run(next.title, next.author, next.visibility, next.updated_at, next.id, user.id);
    res.json({ success: true, document: next });
  });

  app.delete('/api/library-intel/documents/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadOwnedDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    // 章节/chunk/进度/批注靠外键 CASCADE；知识条目保留但断来源（不删用户知识）
    db.prepare(
      'UPDATE lib_knowledge SET source_doc_id = NULL, source_chunk_id = NULL WHERE source_doc_id = ? AND user_id = ?',
    ).run(r.value.id, user.id);
    deleteDocumentCascade(db, r.value.id);
    res.json({ success: true, deleted: true });
  });

  app.post('/api/library-intel/documents/:id/ingest', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadOwnedDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const doc = r.value;
    if (doc.status !== 'failed') {
      // 非 failed 文档 ingestDocument 会按 sha 去重直接返回，不会重解析——如实说明
      res.json({
        success: true,
        document: doc,
        notice: `当前状态 ${doc.status}，无需重新入库（同内容会去重）。只有 failed 的书可以重跑。`,
      });
      return;
    }
    if (!deps.ingest || !deps.resolveFilePath) {
      res.status(501).json({ success: false, error: '入库管线或文件定位未接通，暂时不能重跑。' });
      return;
    }
    const filePath = deps.resolveFilePath(doc.file_ref, user.id);
    if (!filePath) {
      res.status(501).json({ success: false, error: '原文件不在约定目录，找不到文件重跑入库。' });
      return;
    }
    try {
      // 先删 failed 旧行（级联清章节/chunk），再走 ingest 建新行
      deleteDocumentCascade(db, doc.id);
      const result = await deps.ingest({
        userId: user.id,
        filePath,
        fileRef: doc.file_ref,
        title: doc.title,
        author: doc.author || undefined,
        source: doc.source,
        visibility: doc.visibility,
      });
      res.json({
        success: true,
        document: getDocument(db, result.docId),
        notice: '已重新入库。',
      });
    } catch (err) {
      res.status(422).json({
        success: false,
        error: `重新入库失败：${err instanceof Error ? err.message.slice(0, 300) : '未知错误'}`,
      });
    }
  });

  app.get('/api/library-intel/documents/:id/chapters', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const chapters = db
      .prepare('SELECT * FROM lib_chapters WHERE doc_id = ? ORDER BY idx ASC')
      .all(r.value.id);
    res.json({ success: true, chapters });
  });

  /**
   * 阅读器直读（第 4 批，审查 #10）：章节 + chunk 原文一次返回，
   * 前端据此组装 Book 打开现有阅读器，不再靠书名猜旧书库编号。
   */
  app.get('/api/library-intel/documents/:id/reader-content', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const chapters = db
      .prepare('SELECT * FROM lib_chapters WHERE doc_id = ? ORDER BY idx ASC')
      .all(r.value.id) as Array<{ id: string; idx: number; title: string; page_start: number | null; page_end: number | null; char_start: number; char_end: number }>;
    // 分页模式（2026-11-30 提速轮）：?meta=1 只回章节目录（无正文）；?chapter=<idx> 只回单章正文。
    // 缺省行为不变（全书一次返回），兼容旧调用方。
    const metaOnly = String(req.query.meta || '') === '1';
    const chapterParam = req.query.chapter !== undefined ? Number(req.query.chapter) : NaN;
    const singleChapter = Number.isFinite(chapterParam)
      ? chapters.find((ch) => ch.idx === Math.trunc(chapterParam))
      : undefined;
    if (metaOnly) {
      res.json({
        success: true,
        document: r.value,
        chapters: chapters.map((ch) => ({
          id: ch.id,
          idx: ch.idx,
          title: ch.title,
          pageStart: ch.page_start,
          pageEnd: ch.page_end,
          charCount: Math.max(0, Number(ch.char_end || 0) - Number(ch.char_start || 0)),
          text: '',
        })),
        metaOnly: true,
      });
      return;
    }
    const chunkRows = (singleChapter
      ? db
          .prepare('SELECT chapter_id, text FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC')
          .all(r.value.id, singleChapter.id)
      : db
          .prepare('SELECT chapter_id, text FROM lib_chunks WHERE doc_id = ? ORDER BY idx ASC')
          .all(r.value.id)) as Array<{ chapter_id: string | null; text: string }>;
    const byChapter = new Map<string, string[]>();
    const orphan: string[] = [];
    for (const c of chunkRows) {
      if (c.chapter_id) {
        const arr = byChapter.get(c.chapter_id) || [];
        arr.push(c.text);
        byChapter.set(c.chapter_id, arr);
      } else {
        orphan.push(c.text);
      }
    }
    const sourceChapters = singleChapter ? [singleChapter] : chapters;
    const out = sourceChapters.map((ch) => ({
      id: ch.id,
      idx: ch.idx,
      title: ch.title,
      pageStart: ch.page_start,
      pageEnd: ch.page_end,
      text: (byChapter.get(ch.id) || []).join('\n\n'),
    }));
    if (orphan.length > 0 && out.length === 0) {
      out.push({ id: 'all', idx: 0, title: '正文', pageStart: null, pageEnd: null, text: orphan.join('\n\n') });
    }
    res.json({ success: true, document: r.value, chapters: out, ...(singleChapter ? { singleChapter: true } : {}) });
  });

  /**
   * OCR 触发（第 4 批接线，审查 #10）：扫描 PDF 无文本层页 → 页图渲染 → Tesseract 识别回填。
   * 只限 owner、只限 PDF；原文件经 resolveFilePath 从用户自己的文件区定位。
   * 后台串行跑（ocr.ts 全局单 worker 队列），接口立即返回 202，前端轮询文档状态：
   * ocr_running → ready（识别完成）/ needs_ocr（引擎不可用，可重试）/ failed（留痕）。
   */
  app.post('/api/library-intel/documents/:id/ocr', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadOwnedDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const doc = r.value;
    if (doc.format !== 'pdf') {
      res.status(422).json({ success: false, error: '只有 PDF 扫描件需要识别文字，这本书不是 PDF。' });
      return;
    }
    if (doc.status === 'ocr_running') {
      res.status(409).json({ success: false, error: '这本书正在识别文字，等它跑完再看。' });
      return;
    }
    if (doc.status !== 'needs_ocr' && doc.status !== 'ready') {
      res.status(409).json({ success: false, error: `当前状态（${doc.status}）不能识别文字。` });
      return;
    }
    if (!deps.resolveFilePath) {
      res.status(501).json({ success: false, error: '文件定位未接通，暂时不能识别。' });
      return;
    }
    const filePath = deps.resolveFilePath(doc.file_ref, user.id);
    if (!filePath) {
      res.status(422).json({
        success: false,
        error: '原文件不在服务器上（可能只存了粘贴文本），无法识别扫描页；请重新上传这本 PDF。',
      });
      return;
    }
    const b = body(req);
    const requested = Array.isArray(b.languages) ? b.languages.map((x) => String(x)) : [];
    let languages = requested.filter((l): l is OcrLanguage => (OCR_LANGUAGES as string[]).includes(l));
    if (languages.length === 0) {
      // 按书名粗判语言：阿拉伯书名 → ara+eng；中文书名 → chi_sim+eng；其余 eng+chi_sim
      languages = /[\u0600-\u06FF]/.test(doc.title)
        ? ['ara', 'eng']
        : /[\u4E00-\u9FFF]/.test(doc.title)
          ? ['chi_sim', 'eng']
          : ['eng', 'chi_sim'];
    }
    const docId = doc.id;
    const userId = user.id;
    setDocumentStatus(db, docId, 'ocr_running');
    void (async () => {
      try {
        const buffer = fs.readFileSync(filePath);
        const parsed = await parsePdf(buffer);
        const emptyPages = parsed.emptyPages.slice(0, MAX_OCR_PAGES_PER_DOC);
        if (emptyPages.length === 0) {
          setDocumentStatus(db, docId, 'ready');
          return;
        }
        // 流水线（2026-11-30 提速轮）：分批渲染→逐页识别→增量落库，
        // 不再先把整本渲染进内存；前几页几秒内可读，内存峰值只占一批。
        const RENDER_BATCH = 8;
        async function* pageSource(): AsyncIterable<[number, Buffer]> {
          for (let s = 0; s < emptyPages.length; s += RENDER_BATCH) {
            const batch = emptyPages.slice(s, s + RENDER_BATCH);
            const { pageImages } = await renderPdfPages(buffer, batch);
            for (const p of batch) {
              const img = pageImages.get(p);
              if (img) yield [p, img];
            }
          }
        }
        await ocrDocumentPages(db, {
          userId,
          docId,
          pageSource: pageSource(),
          totalPagesHint: emptyPages.length,
          languages,
        });
      } catch (err) {
        // 引擎/渲染不可用：保持 needs_ocr 可重试，不假装处理中；其余失败留痕 failed
        const message = err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500);
        const cur = getDocument(db, docId);
        if (cur && cur.status === 'ocr_running') {
          // 渲染/解析阶段失败（含 PdfRenderUnavailableError）：回 needs_ocr 可重试，错误留痕
          setDocumentStatus(db, docId, 'needs_ocr', message);
        }
      }
    })();
    res.status(202).json({ success: true, status: 'ocr_running', docId, languages });
  });

  /* ---------------- 搜索与问答 ---------------- */

  app.get('/api/library-intel/search', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    const q = str(req.query.q, 500);
    if (!q) {
      res.status(400).json({ success: false, error: '检索词不能为空。' });
      return;
    }
    const docIdsRaw = str(req.query.docIds, 2000);
    let docIds = docIdsRaw ? docIdsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    if (docIds) {
      docIds = docIds.filter((id) => {
        const d = getDocument(db, id);
        return d && canReadDocument(d, user.id);
      });
    }
    const limit = Math.max(1, Math.min(20, Number(req.query.limit) || 8));
    const hits = await search(user.id, q, { docIds, limit });
    res.json({
      success: true,
      results: hits.map((h) => ({
        chunkId: h.chunk.id,
        docId: h.citation.docId,
        docTitle: h.citation.docTitle,
        chapterTitle: h.citation.chapterTitle,
        page: h.citation.page,
        quote: h.citation.quote,
        text: h.chunk.text,
        score: h.score,
      })),
    });
  });

  app.post('/api/library-intel/ask', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const question = str(b.question, 2000);
    const docId = str(b.docId, 100);
    const lang = str(b.lang, 10) || undefined;
    const r = docId
      ? await readingAi.askBook(user.id, docId, question, { lang })
      : await readingAi.askLibrary(user.id, question, {
          lang,
          docIds: Array.isArray(b.docIds) ? b.docIds.map((x) => String(x)) : undefined,
        });
    sendResult(res, r);
  });

  app.post('/api/library-intel/documents/:id/summary', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const docId = String(req.params.id || '');
    const chapterId = str(b.chapterId, 100);
    const lang = str(b.lang, 10) || undefined;
    const r = chapterId
      ? await readingAi.summarizeChapter(user.id, docId, chapterId, { lang })
      : await readingAi.summarizeBook(user.id, docId, { lang });
    sendResult(res, r);
  });

  /* ---------------- 进度与批注 ---------------- */

  app.get('/api/library-intel/documents/:id/progress', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const row = db
      .prepare('SELECT * FROM lib_progress WHERE user_id = ? AND doc_id = ?')
      .get(user.id, r.value.id) as LibProgress | undefined;
    res.json({ success: true, progress: row ?? null });
  });

  app.put('/api/library-intel/documents/:id/progress', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const b = body(req);
    const percentRaw = Number(b.percent);
    const percent = Number.isFinite(percentRaw)
      ? Math.max(0, Math.min(1, percentRaw > 1 ? percentRaw / 100 : percentRaw))
      : 0;
    const locatorJson = JSON.stringify(
      b.locator && typeof b.locator === 'object' ? b.locator : {},
    ).slice(0, 4000);
    const now = nowIso();
    db.prepare(
      `INSERT INTO lib_progress (user_id, doc_id, locator_json, percent, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, doc_id) DO UPDATE SET locator_json = excluded.locator_json,
         percent = excluded.percent, updated_at = excluded.updated_at`,
    ).run(user.id, r.value.id, locatorJson, percent, now);
    try {
      recordReadingEvent({
        userId: user.id,
        bookId: r.value.id,
        bookTitle: r.value.title || '文档',
        author: r.value.author || '',
        percent: Math.round(percent * 100),
        eventKind: 'read',
      });
    } catch {}
    res.json({
      success: true,
      progress: { user_id: user.id, doc_id: r.value.id, locator_json: locatorJson, percent, updated_at: now },
    });
  });

  app.get('/api/library-intel/documents/:id/annotations', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const annotations = db
      .prepare(
        'SELECT * FROM lib_annotations WHERE user_id = ? AND doc_id = ? ORDER BY created_at DESC',
      )
      .all(user.id, r.value.id) as unknown as LibAnnotation[];
    res.json({ success: true, annotations });
  });

  app.post('/api/library-intel/documents/:id/annotations', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = loadReadableDocument(db, user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    const b = body(req);
    const quote = str(b.quote, 4000);
    const note = str(b.note, 4000);
    if (!quote && !note) {
      res.status(400).json({ success: false, error: '划线原文和笔记不能都为空。' });
      return;
    }
    const row: LibAnnotation = {
      id: newLibId('anno'),
      user_id: user.id,
      doc_id: r.value.id,
      chapter_id: str(b.chapterId, 100) || null,
      locator_json: JSON.stringify(
        b.locator && typeof b.locator === 'object' ? b.locator : {},
      ).slice(0, 4000),
      quote,
      note,
      color: str(b.color, 20) || 'yellow',
      created_at: nowIso(),
    };
    db.prepare(
      `INSERT INTO lib_annotations (id, user_id, doc_id, chapter_id, locator_json, quote, note, color, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.id, row.user_id, row.doc_id, row.chapter_id, row.locator_json, row.quote, row.note, row.color, row.created_at);
    try {
      recordReadingEvent({
        userId: user.id,
        bookId: r.value.id,
        bookTitle: r.value.title || '文档',
        author: r.value.author || '',
        excerpt: quote,
        note,
        eventKind: note ? 'note' : 'highlight',
      });
    } catch {}
    res.status(201).json({ success: true, annotation: row });
  });

  app.delete('/api/library-intel/annotations/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const row = db
      .prepare('SELECT id FROM lib_annotations WHERE id = ? AND user_id = ?')
      .get(String(req.params.id || ''), user.id) as { id: string } | undefined;
    if (!row) {
      res.status(404).json({ success: false, error: '批注不存在。' });
      return;
    }
    db.prepare('DELETE FROM lib_annotations WHERE id = ? AND user_id = ?').run(row.id, user.id);
    res.json({ success: true, deleted: true });
  });

  /* ---------------- 知识与图谱 ---------------- */

  app.get('/api/library-intel/knowledge', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const { items, total } = knowledge.listKnowledge(user.id, {
      kind: str(req.query.kind, 20) || undefined,
      sourceDocId: str(req.query.sourceDocId, 100) || undefined,
      limit: Number(req.query.limit) || undefined,
      offset: Number(req.query.offset) || undefined,
    });
    res.json({ success: true, items, total });
  });

  app.post('/api/library-intel/knowledge', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = knowledge.createKnowledgeItem(user.id, {
      kind: str(b.kind, 20) || undefined,
      title: str(b.title, 300),
      body: str(b.body, 8000),
      sourceDocId: str(b.sourceDocId, 100) || null,
      sourceChunkId: str(b.sourceChunkId, 100) || null,
    });
    sendResult(res, r.ok ? { ok: true, value: { item: r.value } } : r, 201);
  });

  app.patch('/api/library-intel/knowledge/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = knowledge.updateKnowledgeItem(user.id, String(req.params.id || ''), {
      kind: b.kind !== undefined ? str(b.kind, 20) : undefined,
      title: b.title !== undefined ? str(b.title, 300) : undefined,
      body: b.body !== undefined ? str(b.body, 8000) : undefined,
      verified: typeof b.verified === 'boolean' ? b.verified : undefined,
    });
    sendResult(res, r.ok ? { ok: true, value: { item: r.value } } : r);
  });

  app.delete('/api/library-intel/knowledge/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, knowledge.deleteKnowledgeItem(user.id, String(req.params.id || '')));
  });

  app.post('/api/library-intel/documents/:id/extract-knowledge', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await knowledge.extractFromBook(user.id, String(req.params.id || ''), {
      focus: str(b.focus, 300) || undefined,
    });
    sendResult(res, r);
  });

  app.get('/api/library-intel/edges', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const edges = knowledge.listEdges(user.id, {
      knowledgeId: str(req.query.knowledgeId, 100) || undefined,
    });
    res.json({ success: true, edges });
  });

  app.post('/api/library-intel/edges', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = knowledge.createEdge(user.id, {
      fromId: str(b.fromId, 100),
      toId: str(b.toId, 100),
      rel: str(b.rel, 120),
      source: 'user',
    });
    sendResult(res, r.ok ? { ok: true, value: { edge: r.value } } : r, 201);
  });

  app.patch('/api/library-intel/edges/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = knowledge.updateEdge(user.id, String(req.params.id || ''), {
      rel: b.rel !== undefined ? str(b.rel, 120) : undefined,
      verified: typeof b.verified === 'boolean' ? b.verified : undefined,
    });
    sendResult(res, r.ok ? { ok: true, value: { edge: r.value } } : r);
  });

  app.delete('/api/library-intel/edges/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, knowledge.deleteEdge(user.id, String(req.params.id || '')));
  });

  app.get('/api/library-intel/knowledge/export', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const format = str(req.query.format, 10) === 'md' ? 'markdown' : 'json';
    const out = knowledge.exportKnowledge(user.id, format);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.send(out.content);
  });

  /* ---------------- 学习：卡片 / 测验 / 掌握度 / 计划 ---------------- */

  app.post('/api/library-intel/documents/:id/cards/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await learning.generateCards(user.id, String(req.params.id || ''), {
      chapterId: str(b.chapterId, 100) || undefined,
      count: Number(b.count) || undefined,
      focus: str(b.focus, 300) || undefined,
    });
    sendResult(res, r, 201);
  });

  app.get('/api/library-intel/cards/due', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const cards = learning.listDueCards(user.id, {
      docId: str(req.query.docId, 100) || undefined,
      limit: Number(req.query.limit) || undefined,
    });
    res.json({ success: true, cards });
  });

  app.get('/api/library-intel/cards', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const { cards, total } = learning.listCards(user.id, {
      docId: str(req.query.docId, 100) || undefined,
      limit: Number(req.query.limit) || undefined,
      offset: Number(req.query.offset) || undefined,
    });
    res.json({ success: true, cards, total });
  });

  app.post('/api/library-intel/cards/:id/review', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = learning.reviewCard(user.id, String(req.params.id || ''), Number(b.quality));
    sendResult(res, r.ok ? { ok: true, value: { card: r.value } } : r);
  });

  app.delete('/api/library-intel/cards/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, learning.deleteCard(user.id, String(req.params.id || '')));
  });

  app.post('/api/library-intel/documents/:id/quiz/generate', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await learning.generateQuiz(user.id, String(req.params.id || ''), {
      chapterId: str(b.chapterId, 100) || undefined,
      count: Number(b.count) || undefined,
      focus: str(b.focus, 300) || undefined,
    });
    // 出题接口不下发标准答案（防作弊）；判分时服务端核对
    if (r.ok) {
      res.status(201).json({
        success: true,
        quiz: { ...r.value.quiz, questions_json: undefined },
        questions: r.value.questions.map(({ answer: _a, keywords: _k, ...rest }) => rest),
        notice: r.value.notice,
      });
      return;
    }
    sendResult(res, r);
  });

  app.post('/api/library-intel/quizzes/:id/submit', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const answers = Array.isArray(b.answers) ? b.answers.map((a) => String(a ?? '')) : [];
    sendResult(res, learning.gradeQuiz(user.id, String(req.params.id || ''), answers));
  });

  app.get('/api/library-intel/mastery', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    res.json({
      success: true,
      ...learning.mastery(user.id, { docId: str(req.query.docId, 100) || undefined }),
    });
  });

  app.post('/api/library-intel/plans', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = learning.createReadingPlan(user.id, str(b.docId, 100), {
      days: Number(b.days) || undefined,
      minutesPerDay: Number(b.minutesPerDay) || undefined,
    });
    sendResult(res, r, 201);
  });

  app.get('/api/library-intel/plans', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    res.json({
      success: true,
      plans: learning.listPlans(user.id, { docId: str(req.query.docId, 100) || undefined }),
    });
  });

  app.get('/api/library-intel/plans/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    sendResult(res, learning.getPlan(user.id, String(req.params.id || '')));
  });

  app.delete('/api/library-intel/plans/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(res, learning.deletePlan(user.id, String(req.params.id || '')));
  });

  /* ---------------- 研究 ---------------- */

  app.post('/api/library-intel/research', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = research.createResearch(user.id, {
      topic: str(b.topic, 500),
      docIds: Array.isArray(b.docIds) ? b.docIds.map((x) => String(x)) : [],
    });
    sendResult(res, r, 201);
  });

  app.get('/api/library-intel/research', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    res.json({
      success: true,
      research: research.listResearch(user.id, { limit: Number(req.query.limit) || undefined }),
    });
  });

  app.get('/api/library-intel/research/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const r = research.getResearch(user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    res.json({
      success: true,
      research: r.value,
      plan: research.readPlan(r.value),
      report: research.parseReport(r.value),
    });
  });

  app.post('/api/library-intel/research/:id/run', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = research.getResearch(user.id, String(req.params.id || ''));
    if (!r.ok) {
      res.status(r.status).json({ success: false, error: r.error });
      return;
    }
    if (r.value.status === 'done' || r.value.status === 'cancelled') {
      res.status(409).json({ success: false, error: `当前状态（${r.value.status}）不能再运行。` });
      return;
    }
    // 后台跑（不阻塞请求）；失败状态落库，前端轮询 GET /research/:id 看结果
    void research.runResearch(r.value.id).catch(() => {});
    res.status(202).json({ success: true, status: 'running', researchId: r.value.id });
  });

  app.post('/api/library-intel/research/:id/pause', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    sendResult(
      res,
      (() => {
        const r = research.pauseResearch(user.id, String(req.params.id || ''));
        return r.ok ? { ok: true as const, value: { research: r.value } } : r;
      })(),
    );
  });

  app.post('/api/library-intel/research/:id/resume', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = research.resumeResearch(user.id, String(req.params.id || ''));
    sendResult(res, r.ok ? { ok: true, value: { research: r.value } } : r);
  });

  app.post('/api/library-intel/research/:id/cancel', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const r = research.cancelResearch(user.id, String(req.params.id || ''));
    sendResult(res, r.ok ? { ok: true, value: { research: r.value } } : r);
  });

  /* ---------------- 后台任务镜像 ---------------- */

  /* ---------------- 协调对齐补充端点（与前端 api.ts 契约对齐） ---------------- */

  app.get('/api/library-intel/home', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const continueReading = db
      .prepare(
        `SELECT d.* FROM lib_documents d JOIN lib_progress p ON p.doc_id = d.id
         WHERE p.user_id = ? AND (d.owner_id = ? OR d.visibility IN ('shared','public'))
         ORDER BY p.updated_at DESC LIMIT 12`,
      )
      .all(user.id, user.id);
    const recentReading = db
      .prepare(
        `SELECT * FROM lib_documents WHERE (owner_id = ? OR visibility IN ('shared','public'))
         ORDER BY updated_at DESC LIMIT 12`,
      )
      .all(user.id);
    res.json({
      success: true,
      continueReading,
      recentReading,
      plans: learning.listPlans(user.id, {}),
      mastery: learning.mastery(user.id, {}),
      recentResearch: research.listResearch(user.id, { limit: 6 }),
      // 下一步推荐由真实数据派生（到期卡片优先）；无数据时为空数组，不编造
      nextSteps: learning.listDueCards(user.id, { limit: 1 }).length
        ? [{ text: '有到期卡片待复习', reason: '间隔复习到期' }]
        : [],
    });
  });

  app.post('/api/library-intel/documents/batch', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const action = str(b.action, 40);
    const docIds = Array.isArray(b.docIds) ? b.docIds.map((x) => String(x)).slice(0, 100) : [];
    const payload = (b.payload && typeof b.payload === 'object' ? b.payload : {}) as Record<string, unknown>;
    let affected = 0;
    for (const id of docIds) {
      const doc = getDocument(db, id);
      if (!doc || doc.owner_id !== user.id) continue; // 只动自己的书
      if (action === 'delete') {
        deleteDocumentCascade(db, id);
        affected += 1;
      } else if (action === 'categorize') {
        db.prepare('UPDATE lib_documents SET category = ?, updated_at = ? WHERE id = ?')
          .run(str(payload.category, 100), nowIso(), id);
        affected += 1;
      } else if (action === 'tag') {
        const tag = str(payload.tag, 60);
        if (!tag) continue;
        let tags: string[] = [];
        try { tags = JSON.parse(doc.tags_json || '[]') as string[]; } catch { tags = []; }
        if (!tags.includes(tag)) tags.push(tag);
        db.prepare('UPDATE lib_documents SET tags_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(tags), nowIso(), id);
        affected += 1;
      } else if (action === 'set_status') {
        const status = str(payload.status, 40);
        if (!['want_to_read', 'reading', 'finished', 'favorite'].includes(status)) continue;
        // 阅读状态存 lib_progress.locator_json.readingStatus（不污染全局字段）
        const existing = db.prepare('SELECT locator_json FROM lib_progress WHERE user_id = ? AND doc_id = ?').get(user.id, id) as { locator_json?: string } | undefined;
        let locator: Record<string, unknown> = {};
        try { locator = JSON.parse(existing?.locator_json || '{}') as Record<string, unknown>; } catch { locator = {}; }
        locator.readingStatus = status;
        db.prepare(
          `INSERT INTO lib_progress (user_id, doc_id, locator_json, percent, updated_at) VALUES (?, ?, ?, 0, ?)
           ON CONFLICT(user_id, doc_id) DO UPDATE SET locator_json = excluded.locator_json, updated_at = excluded.updated_at`,
        ).run(user.id, id, JSON.stringify(locator), nowIso());
        affected += 1;
      }
    }
    res.json({ success: true, affected });
  });

  app.get('/api/library-intel/knowledge/graph', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    res.json({
      success: true,
      nodes: knowledge.listKnowledge(user.id, {}).items,
      edges: knowledge.listEdges(user.id),
    });
  });

  app.post('/api/library-intel/documents/:id/ask', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const r = await readingAi.askBook(user.id, String(req.params.id || ''), str(b.question, 2000), {
      lang: str(b.lang, 10) || undefined,
    });
    sendResult(res, r);
  });

  app.post('/api/library-intel/documents/:id/explain', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireGuestOrUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const selection = str(b.selection, 4000);
    if (!selection) {
      res.status(400).json({ success: false, error: '所选文字不能为空。' });
      return;
    }
    // 选段解释走整书问答管线：以选段为检索种子，回答仍只基于检索到的原文并带引用
    const r = await readingAi.askBook(
      user.id,
      String(req.params.id || ''),
      `请解释这段话的意思与语境：「${selection.slice(0, 1200)}」`,
      { lang: str(b.lang, 10) || undefined },
    );
    sendResult(res, r);
  });

  app.post('/api/library-intel/research/:id/follow-up', async (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const got = research.getResearch(user.id, String(req.params.id || ''));
    if (!got.ok) {
      sendResult(res, got);
      return;
    }
    let researchDocIds: string[] = [];
    try { researchDocIds = JSON.parse(got.value.doc_ids_json || '[]') as string[]; } catch { researchDocIds = []; }
    const r = await readingAi.askLibrary(user.id, str(b.question, 2000), {
      docIds: researchDocIds,
      lang: str(b.lang, 10) || undefined,
    });
    if (!r.ok) {
      sendResult(res, r);
      return;
    }
    res.json({
      success: true,
      answer: r.value.answer,
      citations: r.value.citations,
      noEvidence: !r.value.grounded,
    });
  });

  app.patch('/api/library-intel/plans/:id', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    if (!checkOrigin(req, res)) return;
    const b = body(req);
    const id = String(req.params.id || '');
    const row = db.prepare('SELECT * FROM lib_plans WHERE id = ? AND user_id = ?').get(id, user.id) as
      | { plan_json?: string }
      | undefined;
    if (!row) {
      res.status(404).json({ success: false, error: '未找到该阅读计划。' });
      return;
    }
    let plan: Record<string, unknown> = {};
    try { plan = JSON.parse(row.plan_json || '{}') as Record<string, unknown>; } catch { plan = {}; }
    if (typeof b.dailyMinutes === 'number') plan.dailyMinutes = b.dailyMinutes;
    if (typeof b.targetDate === 'string') plan.targetDate = b.targetDate;
    if (typeof b.status === 'string') plan.status = b.status;
    db.prepare('UPDATE lib_plans SET plan_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(JSON.stringify(plan), nowIso(), id, user.id);
    res.json({ success: true, id, ...plan });
  });

  for (const action of ['pause', 'resume', 'cancel'] as const) {
    app.post(`/api/library-intel/jobs/:id/${action}`, (req, res) => {
      if (!guardEnabled(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      if (!checkOrigin(req, res)) return;
      const id = String(req.params.id || '');
      const job = db.prepare('SELECT * FROM lib_jobs WHERE id = ? AND user_id = ?').get(id, user.id) as
        | { kind?: string; ref_id?: string }
        | undefined;
      if (!job) {
        res.status(404).json({ success: false, error: '未找到该任务。' });
        return;
      }
      // 研究类任务委托研究服务（状态机一致）；其余只改 lib_jobs 状态
      if (job.kind === 'research' && job.ref_id) {
        const r = action === 'pause'
          ? research.pauseResearch(user.id, job.ref_id)
          : action === 'resume'
            ? research.resumeResearch(user.id, job.ref_id)
            : research.cancelResearch(user.id, job.ref_id);
        if (!r.ok) {
          sendResult(res, r);
          return;
        }
      }
      const nextStatus = action === 'pause' ? 'paused' : action === 'resume' ? 'queued' : 'cancelled';
      db.prepare('UPDATE lib_jobs SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?')
        .run(nextStatus, nowIso(), id, user.id);
      res.json({ success: true, id, status: nextStatus });
    });
  }

  app.get('/api/library-intel/jobs', (req, res) => {
    if (!guardEnabled(req, res)) return;
    const user = requireUser(req, res);
    if (!user) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
    const jobs = db
      .prepare('SELECT * FROM lib_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(user.id, limit);
    res.json({ success: true, jobs });
  });
}

// ONE LIBRARY INTELLIGENCE —— 前端 API 客户端（/api/library-intel/*）
// 接入说明：与现有 DigitalLibrary/AppleBookReader 共用同一同源会话（Cookie earth_one_session），
// 不带 Authorization 头（与 libraryAuthHeaders() 现状一致）。服务端全部接口要求登录并按 owner 隔离；
// 未登录返回 401，越权返回 404 语义，前端一律以 ApiError 抛出，由组件以诚实文案呈现，不假装有数据。
// 声音：本目录不做 TTS；如需朗读，走现有 expressiveSpeech（谷歌声音链路），见 SelectionAiBar 的 onSpeak 回调。

export const LIBRARY_INTEL_BASE = '/api/library-intel';

export class LibraryIntelApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'LibraryIntelApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${LIBRARY_INTEL_BASE}${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; message?: string; code?: string };
    throw new LibraryIntelApiError(body.error || body.message || `请求失败（${res.status}）`, res.status, body.code);
  }
  return data as T;
}

const get = <T,>(path: string) => request<T>(path, { method: 'GET' });
const post = <T,>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T,>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
const del = <T,>(path: string) => request<T>(path, { method: 'DELETE' });
const patch = <T,>(path: string, body: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });

// 服务端返回 snake_case 原始行；前端类型为 camelCase。此处统一映射（含 *_json 字段解析、verified 0/1→bool）。
function camelizeRow<T>(row: unknown): T {
  if (!row || typeof row !== 'object') return row as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    if (k.endsWith('_json') && typeof v === 'string') {
      const base = k.slice(0, -5).replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      try { out[base] = JSON.parse(v); } catch { out[base] = v; }
      continue;
    }
    const camel = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    out[camel] = k === 'verified' ? Boolean(v) : v;
  }
  return out as T;
}
const camelizeList = <T,>(rows: unknown): T[] => (Array.isArray(rows) ? rows.map((r) => camelizeRow<T>(r)) : []);

// ---------------------------------------------------------------------------
// 类型定义（与 architecture.md 数据表一一对应）
// ---------------------------------------------------------------------------

export type DocFormat = 'epub' | 'pdf' | 'docx' | 'md' | 'txt' | 'html' | 'xlsx' | 'xls' | 'pptx' | 'csv' | 'json' | 'xml' | 'unknown';
export type DocVisibility = 'private' | 'shared' | 'public';
export type DocStatus = 'pending' | 'parsing' | 'chunking' | 'indexing' | 'embedding' | 'needs_ocr' | 'ocr_running' | 'ready' | 'failed';
export type ReadingStatus = 'want_to_read' | 'reading' | 'finished' | 'favorite' | 'none';

export interface LibDocument {
  id: string;
  ownerId: string;
  title: string;
  author: string;
  format: DocFormat;
  source: string;
  visibility: DocVisibility;
  fileRef?: string;
  sha256?: string;
  status: DocStatus;
  language?: string;
  category?: string;
  tags?: string[];
  coverUrl?: string;
  totalChapters?: number;
  totalPages?: number;
  createdAt: string;
  updatedAt: string;
  /** 服务端回填的当前用户阅读状态与进度（可空） */
  readingStatus?: ReadingStatus;
  progressPercent?: number;
  lastReadAt?: string;
}

export interface LibChapter {
  id: string;
  docId: string;
  idx: number;
  title: string;
  pageStart?: number;
  pageEnd?: number;
  charStart: number;
  charEnd: number;
}

/** 统一引用：书名 / 章节 / 页码 / 原文摘录。禁止前端编造，全部来自服务端检索结果。 */
export interface Citation {
  docId: string;
  docTitle: string;
  chapterId?: string;
  chapterTitle?: string;
  page?: number;
  chunkId?: string;
  quote: string;
  charStart?: number;
  charEnd?: number;
}

export interface SearchHit {
  chunkId: string;
  docId: string;
  docTitle: string;
  chapterTitle?: string;
  page?: number;
  text: string;
  snippet?: string;
  score: number;
  citation: Citation;
}

export interface AskAnswer {
  answer: string;
  citations: Citation[];
  /** 服务端诚实标记：无检索依据时为 true，answer 为「书中未找到依据」类提示 */
  noEvidence?: boolean;
  grounded: boolean;
  notice?: string;
  /** Round 1B 引用守卫：带有效引用的事实句占比 0-1 */
  citationCoverage?: number;
  /** Round 1B 引用守卫：已逐字核验的引文处数 */
  verifiedQuotes?: number;
  /** Round 1B 引用守卫：已剔除的编造引文处数 */
  droppedQuotes?: number;
}

export interface LibProgress {
  docId: string;
  locator?: Record<string, unknown>;
  percent: number;
  updatedAt: string;
}

export interface LibAnnotation {
  id: string;
  docId: string;
  chapterId?: string;
  locator?: Record<string, unknown>;
  quote: string;
  note: string;
  color: string;
  createdAt: string;
}

export type KnowledgeKind = 'concept' | 'person' | 'claim' | 'note' | 'card';
export interface LibKnowledge {
  id: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  sourceDocId?: string;
  sourceChunkId?: string;
  source?: Citation;
  verified: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface LibEdge {
  id: string;
  fromId: string;
  toId: string;
  rel: string;
  source: 'ai' | 'user';
  verified: boolean;
}

export interface KnowledgeGraph {
  nodes: LibKnowledge[];
  edges: LibEdge[];
}

export interface LibCard {
  id: string;
  docId?: string;
  front: string;
  back: string;
  dueAt: string;
  intervalDays: number;
  ease: number;
  reps: number;
  lapses: number;
}

export type CardGrade = 'again' | 'hard' | 'good' | 'easy';

export interface QuizQuestion {
  id: string;
  type: 'single' | 'multi' | 'true_false' | 'short';
  stem: string;
  options?: string[];
  correctAnswer?: string | string[];
  explanation?: string;
  citation?: Citation;
}

export interface LibQuiz {
  id: string;
  docId?: string;
  questions: QuizQuestion[];
  answers?: Record<string, string | string[]>;
  score?: number;
  createdAt: string;
}

export interface MasterySummary {
  docId?: string;
  totalCards: number;
  dueCards: number;
  masteredCards: number;
  quizCount: number;
  averageScore: number;
  readingMinutes?: number;
  streakDays?: number;
}

export interface ReadingPlan {
  id: string;
  docId: string;
  docTitle?: string;
  dailyMinutes: number;
  targetDate?: string;
  currentPercent: number;
  status: 'active' | 'paused' | 'done';
  createdAt: string;
}

export type ResearchStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export interface ResearchReportSection {
  title: string;
  body: string;
  citations: Citation[];
}

export interface ResearchReport {
  /** 原文事实 */
  facts: ResearchReportSection[];
  /** 作者观点 */
  opinions: ResearchReportSection[];
  /** AI 分析 */
  analysis: ResearchReportSection[];
  /** 未证实推论 */
  inferences: ResearchReportSection[];
}

export interface LibResearch {
  id: string;
  topic: string;
  docIds: string[];
  status: ResearchStatus;
  progress?: number;
  plan?: string[];
  report?: ResearchReport;
  followUps?: { question: string; answer: string; citations: Citation[] }[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LibJob {
  id: string;
  kind: 'ingest' | 'ocr' | 'embed' | 'research';
  refId: string;
  status: 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
  progress: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HomeOverview {
  continueReading: LibDocument[];
  recentReading: LibDocument[];
  plans: ReadingPlan[];
  mastery: MasterySummary;
  recentResearch: LibResearch[];
  /** AI 下一步推荐（服务端生成，带理由；无数据时为空数组，不编造） */
  nextSteps: { text: string; docId?: string; reason?: string }[];
}

export interface ListDocsQuery {
  q?: string;
  category?: string;
  tag?: string;
  readingStatus?: ReadingStatus | 'all';
  format?: DocFormat | 'all';
  sort?: 'recent' | 'title' | 'author' | 'progress' | 'created';
  page?: number;
  pageSize?: number;
}

// ---------------------------------------------------------------------------
// 接口
// ---------------------------------------------------------------------------

export const libraryIntelApi = {
  // 首页总览
  home: async (): Promise<HomeOverview> => {
    const r = await get<Record<string, unknown>>('/home');
    return {
      continueReading: camelizeList<LibDocument>(r.continueReading),
      recentReading: camelizeList<LibDocument>(r.recentReading),
      plans: camelizeList<ReadingPlan>(r.plans),
      mastery: (r.mastery ?? {}) as MasterySummary,
      recentResearch: camelizeList<LibResearch>(r.recentResearch),
      nextSteps: Array.isArray(r.nextSteps) ? (r.nextSteps as HomeOverview['nextSteps']) : [],
    };
  },

  // 文档 / 书架（服务端路径 /documents，返回 {documents,total}）
  listDocs: async (query: ListDocsQuery = {}): Promise<{ items: LibDocument[]; total: number }> => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') params.set(k, String(v));
    });
    const qs = params.toString();
    const r = await get<{ documents?: unknown[]; total?: number }>(`/documents${qs ? `?${qs}` : ''}`);
    return { items: camelizeList<LibDocument>(r.documents), total: r.total ?? 0 };
  },
  getDoc: async (docId: string): Promise<LibDocument> => {
    const r = await get<{ document?: unknown }>(`/documents/${encodeURIComponent(docId)}`);
    return camelizeRow<LibDocument>(r.document);
  },
  /** 将当前用户书架里已有正文建立为私有检索索引；原书、原文件与原书架不变。 */
  syncExistingShelfBook: async (bookId: string): Promise<{ docId: string; status: string; deduplicated: boolean; notice?: string }> => {
    const r = await post<{
      docId?: string;
      status?: string;
      deduplicated?: boolean;
      notice?: string;
    }>(`/sync-existing-book/${encodeURIComponent(bookId)}`, {});
    return {
      docId: String(r.docId || ''),
      status: String(r.status || 'pending'),
      deduplicated: Boolean(r.deduplicated),
      notice: r.notice,
    };
  },
  listChapters: async (docId: string): Promise<{ items: LibChapter[] }> => {
    const r = await get<{ chapters?: unknown[] }>(`/documents/${encodeURIComponent(docId)}/chapters`);
    return { items: camelizeList<LibChapter>(r.chapters) };
  },
  /** 传一本书入库：contentText 直传，或 fileRef 引用已上传文件（/api/messenger/upload 的附件 id） */
  createDoc: async (input: {
    title: string;
    author?: string;
    format?: string;
    contentText?: string;
    fileRef?: string;
    fileName?: string;
  }): Promise<{ document: LibDocument; notice?: string }> => {
    const r = await post<{ document?: unknown; notice?: string }>('/documents', input);
    return { document: camelizeRow<LibDocument>(r.document), notice: r.notice };
  },
  /** 阅读器直读：章节 + chunk 原文（智能书库新书打开原文用，不再靠书名猜旧编号）。
   *  opts.meta 只拉目录；opts.chapter 只拉单章正文（大书首开用 meta+首章，避免整书载荷）。 */
  getReaderContent: async (
    docId: string,
    opts?: { meta?: boolean; chapter?: number },
  ): Promise<{ document: LibDocument; chapters: Array<{ id: string; idx: number; title: string; text: string }> }> => {
    const qs = new URLSearchParams();
    if (opts?.meta) qs.set('meta', '1');
    if (typeof opts?.chapter === 'number') qs.set('chapter', String(opts.chapter));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const r = await get<{ document?: unknown; chapters?: Array<Record<string, unknown>> }>(
      `/documents/${encodeURIComponent(docId)}/reader-content${suffix}`,
    );
    return {
      document: camelizeRow<LibDocument>(r.document),
      chapters: (r.chapters ?? []).map((c) => ({
        id: String(c.id ?? ''),
        idx: Number(c.idx ?? 0),
        title: String(c.title ?? ''),
        text: String(c.text ?? ''),
      })),
    };
  },
  /** 扫描 PDF 识别文字（后台跑，202 返回；前端轮询文档状态） */
  triggerOcr: (docId: string, languages?: string[]) =>
    post<{ status: string }>(`/documents/${encodeURIComponent(docId)}/ocr`, { languages }),
  updateDocMeta: async (docId: string, p: Partial<Pick<LibDocument, 'title' | 'author' | 'category' | 'tags' | 'visibility'>>): Promise<LibDocument> => {
    const r = await patch<{ document?: unknown }>(`/documents/${encodeURIComponent(docId)}`, p);
    return camelizeRow<LibDocument>(r.document);
  },
  deleteDoc: (docId: string) => del<{ ok: true }>(`/documents/${encodeURIComponent(docId)}`),
  batchDocs: (action: 'tag' | 'categorize' | 'set_status' | 'delete', docIds: string[], payload?: Record<string, unknown>) =>
    post<{ ok: true; affected: number }>('/documents/batch', { action, docIds, payload }),

  // 搜索 / 问答（服务端 GET /search?q=&docIds=&limit=，返回 {results:[{...citation 字段平铺}]})
  search: async (query: string, opts?: { docIds?: string[]; chapterId?: string; limit?: number }): Promise<{ hits: SearchHit[] }> => {
    const params = new URLSearchParams({ q: query });
    if (opts?.docIds?.length) params.set('docIds', opts.docIds.join(','));
    if (opts?.limit) params.set('limit', String(opts.limit));
    const r = await get<{ results?: Array<Record<string, unknown>> }>(`/search?${params.toString()}`);
    const hits: SearchHit[] = (r.results ?? []).map((h) => ({
      chunkId: String(h.chunkId ?? ''),
      docId: String(h.docId ?? ''),
      docTitle: String(h.docTitle ?? ''),
      chapterTitle: String(h.chapterTitle ?? ''),
      page: typeof h.page === 'number' ? h.page : undefined,
      text: String(h.text ?? ''),
      snippet: String(h.snippet ?? h.quote ?? ''),
      score: Number(h.score ?? 0),
      citation: {
        docId: String(h.docId ?? ''),
        docTitle: String(h.docTitle ?? ''),
        chapterTitle: String(h.chapterTitle ?? ''),
        page: typeof h.page === 'number' ? h.page : undefined,
        quote: String(h.quote ?? ''),
      },
    }));
    return { hits };
  },
  askBook: (docId: string, question: string, opts?: { selection?: string; chapterId?: string }) =>
    post<AskAnswer>(`/documents/${encodeURIComponent(docId)}/ask`, { question, ...opts }),
  askLibrary: (question: string, opts?: { docIds?: string[] }) => post<AskAnswer>('/ask', { question, ...opts }),
  explainSelection: (docId: string, selection: string, opts?: { chapterId?: string; locator?: Record<string, unknown> }) =>
    post<AskAnswer>(`/documents/${encodeURIComponent(docId)}/explain`, { selection, ...opts }),

  // 进度（服务端返回 {progress}）
  getProgress: async (docId: string): Promise<LibProgress | null> => {
    const r = await get<{ progress?: unknown }>(`/documents/${encodeURIComponent(docId)}/progress`);
    return r.progress ? camelizeRow<LibProgress>(r.progress) : null;
  },
  saveProgress: async (docId: string, percent: number, locator?: Record<string, unknown>): Promise<LibProgress> => {
    const r = await put<{ progress?: unknown }>(`/documents/${encodeURIComponent(docId)}/progress`, { percent, locator });
    return camelizeRow<LibProgress>(r.progress);
  },

  // 批注（服务端返回 {annotations}）
  listAnnotations: async (docId: string): Promise<{ items: LibAnnotation[] }> => {
    const r = await get<{ annotations?: unknown[] }>(`/documents/${encodeURIComponent(docId)}/annotations`);
    return { items: camelizeList<LibAnnotation>(r.annotations) };
  },
  createAnnotation: async (docId: string, input: { quote: string; note?: string; color?: string; chapterId?: string; locator?: Record<string, unknown> }): Promise<LibAnnotation> => {
    const r = await post<{ annotation?: unknown }>(`/documents/${encodeURIComponent(docId)}/annotations`, input);
    return camelizeRow<LibAnnotation>(r.annotation ?? r);
  },
  deleteAnnotation: (annotationId: string) => del<{ ok: true }>(`/annotations/${encodeURIComponent(annotationId)}`),

  // 知识 / 图谱
  listKnowledge: async (opts?: { kind?: KnowledgeKind | 'all'; q?: string; docId?: string }): Promise<{ items: LibKnowledge[] }> => {
    const params = new URLSearchParams();
    if (opts?.kind && opts.kind !== 'all') params.set('kind', opts.kind);
    if (opts?.q) params.set('q', opts.q);
    if (opts?.docId) params.set('sourceDocId', opts.docId);
    const qs = params.toString();
    const r = await get<{ items?: unknown[] }>(`/knowledge${qs ? `?${qs}` : ''}`);
    return { items: camelizeList<LibKnowledge>(r.items) };
  },
  getGraph: async (): Promise<KnowledgeGraph> => {
    const r = await get<{ nodes?: unknown[]; edges?: unknown[] }>('/knowledge/graph');
    return { nodes: camelizeList<LibKnowledge>(r.nodes), edges: camelizeList<LibEdge>(r.edges) };
  },
  updateKnowledge: async (id: string, p: Partial<Pick<LibKnowledge, 'title' | 'body' | 'kind' | 'verified'>>): Promise<LibKnowledge> => {
    const r = await patch<Record<string, unknown>>(`/knowledge/${encodeURIComponent(id)}`, p);
    return camelizeRow<LibKnowledge>((r as { item?: unknown }).item ?? r);
  },
  deleteKnowledge: (id: string) => del<{ ok: true }>(`/knowledge/${encodeURIComponent(id)}`),
  // 服务端 /knowledge/export 返回文件下载（JSON/Markdown），此处触发浏览器下载
  exportKnowledge: async (format: 'json' | 'md' = 'json'): Promise<void> => {
    const res = await fetch(`${LIBRARY_INTEL_BASE}/knowledge/export?format=${format}`, { credentials: 'same-origin' });
    if (!res.ok) throw new LibraryIntelApiError(`导出失败（${res.status}）`, res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `one-knowledge-export.${format === 'md' ? 'md' : 'json'}`;
    a.click();
    URL.revokeObjectURL(url);
  },
  extractKnowledge: async (docId: string): Promise<{ items: LibKnowledge[] }> => {
    const r = await post<{ items?: unknown[] }>(`/documents/${encodeURIComponent(docId)}/extract-knowledge`, {});
    return { items: camelizeList<LibKnowledge>(r.items) };
  },

  // 卡片 / 测验 / 掌握度 / 计划（服务端返回 {cards}/{plans} 等命名键）
  listCards: async (opts?: { docId?: string; dueOnly?: boolean }): Promise<{ items: LibCard[] }> => {
    const params = new URLSearchParams();
    if (opts?.docId) params.set('docId', opts.docId);
    const qs = params.toString();
    // 到期卡片走服务端专用端点 /cards/due
    const path = opts?.dueOnly ? `/cards/due${qs ? `?${qs}` : ''}` : `/cards${qs ? `?${qs}` : ''}`;
    const r = await get<{ cards?: unknown[] }>(path);
    return { items: camelizeList<LibCard>(r.cards) };
  },
  makeCards: async (docId: string, opts?: { selection?: string; count?: number }): Promise<{ items: LibCard[] }> => {
    const r = await post<{ cards?: unknown[] }>(`/documents/${encodeURIComponent(docId)}/cards/generate`, opts ?? {});
    return { items: camelizeList<LibCard>(r.cards) };
  },
  reviewCard: async (cardId: string, grade: CardGrade): Promise<LibCard> => {
    const r = await post<Record<string, unknown>>(`/cards/${encodeURIComponent(cardId)}/review`, { grade });
    return camelizeRow<LibCard>((r as { card?: unknown }).card ?? r);
  },
  createQuiz: async (docId: string, opts?: { count?: number; chapterId?: string }): Promise<LibQuiz> => {
    const r = await post<Record<string, unknown>>(`/documents/${encodeURIComponent(docId)}/quiz/generate`, opts ?? {});
    return camelizeRow<LibQuiz>((r as { quiz?: unknown }).quiz ?? r);
  },
  submitQuiz: async (quizId: string, answers: Record<string, string | string[]>): Promise<LibQuiz> => {
    const r = await post<Record<string, unknown>>(`/quizzes/${encodeURIComponent(quizId)}/submit`, { answers });
    return camelizeRow<LibQuiz>((r as { quiz?: unknown }).quiz ?? r);
  },
  mastery: (docId?: string) => get<MasterySummary>(`/mastery${docId ? `?docId=${encodeURIComponent(docId)}` : ''}`),
  listPlans: async (): Promise<{ items: ReadingPlan[] }> => {
    const r = await get<{ plans?: unknown[] }>('/plans');
    return { items: camelizeList<ReadingPlan>(r.plans) };
  },
  createPlan: async (input: { docId: string; dailyMinutes: number; targetDate?: string }): Promise<ReadingPlan> => {
    const r = await post<Record<string, unknown>>('/plans', input);
    return camelizeRow<ReadingPlan>((r as { plan?: unknown }).plan ?? r);
  },
  updatePlan: async (planId: string, p: Partial<Pick<ReadingPlan, 'dailyMinutes' | 'targetDate' | 'status'>>): Promise<ReadingPlan> => {
    const r = await patch<Record<string, unknown>>(`/plans/${encodeURIComponent(planId)}`, p);
    return camelizeRow<ReadingPlan>((r as { plan?: unknown }).plan ?? r);
  },

  // 研究（服务端返回 {research}/{items} 等命名键，行内 doc_ids_json/plan_json/report_json 由 camelize 解析）
  listResearch: async (): Promise<{ items: LibResearch[] }> => {
    const r = await get<{ items?: unknown[]; research?: unknown[] }>('/research');
    return { items: camelizeList<LibResearch>(r.items ?? r.research) };
  },
  createResearch: async (topic: string, docIds: string[]): Promise<LibResearch> => {
    const r = await post<Record<string, unknown>>('/research', { topic, docIds });
    return camelizeRow<LibResearch>((r as { research?: unknown }).research ?? r);
  },
  getResearch: async (id: string): Promise<LibResearch> => {
    const r = await get<Record<string, unknown>>(`/research/${encodeURIComponent(id)}`);
    return camelizeRow<LibResearch>((r as { research?: unknown }).research ?? r);
  },
  pauseResearch: async (id: string): Promise<LibResearch> => {
    const r = await post<Record<string, unknown>>(`/research/${encodeURIComponent(id)}/pause`, {});
    return camelizeRow<LibResearch>((r as { research?: unknown }).research ?? r);
  },
  resumeResearch: async (id: string): Promise<LibResearch> => {
    const r = await post<Record<string, unknown>>(`/research/${encodeURIComponent(id)}/resume`, {});
    return camelizeRow<LibResearch>((r as { research?: unknown }).research ?? r);
  },
  cancelResearch: async (id: string): Promise<LibResearch> => {
    const r = await post<Record<string, unknown>>(`/research/${encodeURIComponent(id)}/cancel`, {});
    return camelizeRow<LibResearch>((r as { research?: unknown }).research ?? r);
  },
  followUpResearch: (id: string, question: string) =>
    post<{ answer: string; citations: Citation[]; noEvidence?: boolean }>(`/research/${encodeURIComponent(id)}/follow-up`, { question }),

  // 任务（服务端返回 {jobs}）
  listJobs: async (): Promise<{ items: LibJob[] }> => {
    const r = await get<{ jobs?: unknown[] }>('/jobs');
    return { items: camelizeList<LibJob>(r.jobs) };
  },
  pauseJob: (id: string) => post<LibJob>(`/jobs/${encodeURIComponent(id)}/pause`, {}),
  resumeJob: (id: string) => post<LibJob>(`/jobs/${encodeURIComponent(id)}/resume`, {}),
  cancelJob: (id: string) => post<LibJob>(`/jobs/${encodeURIComponent(id)}/cancel`, {}),
};

// ---------------------------------------------------------------------------
// RTL / 阿拉伯语工具（与现有 arabicTextNormalize、bookEmbedUrl 的判定口径一致，轻量复刻）
// ---------------------------------------------------------------------------

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const HEBREW_RE = /[\u0590-\u05FF]/;

export function isRtlText(text: string): boolean {
  if (!text) return false;
  const sample = text.slice(0, 400);
  const rtlCount = (sample.match(new RegExp(`${ARABIC_RE.source}|${HEBREW_RE.source}`, 'g')) ?? []).length;
  const ltrCount = (sample.match(/[A-Za-z\u4E00-\u9FFF]/g) ?? []).length;
  return rtlCount > 0 && rtlCount >= ltrCount;
}

export function isRtlLanguageCode(code?: string | null): boolean {
  if (!code) return false;
  const base = code.toLowerCase().split('-')[0];
  return base === 'ar' || base === 'he' || base === 'fa' || base === 'ur';
}

/** 阿拉伯语正文的排版类名：Naskh 字体 + 行高 1.9 + 字距归零（与阅读器定版一致）。 */
export const ARABIC_TEXT_CLASS = 'font-[\'Noto_Naskh_Arabic\',\'Amiri\',serif] leading-[1.9] tracking-normal';

export function formatCitationLine(c: Citation): string {
  const parts = [c.docTitle];
  if (c.chapterTitle) parts.push(c.chapterTitle);
  if (typeof c.page === 'number') parts.push(`第 ${c.page} 页`);
  return parts.filter(Boolean).join(' · ');
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function errorMessage(err: unknown): string {
  if (err instanceof LibraryIntelApiError) {
    if (err.status === 401) return '这项要保存到你的档案，登录后才能用；讲解、问答、摘要不用登录。';
    if (err.status === 404) return '未找到该内容，或你无权查看。';
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return '请求失败，请稍后再试。';
}

/* ---------------- ONE READING ENGINE（/api/reading-engine/*，开关 ONE_READING_ENGINE） ----------------
 * 开关关时服务端 404 { error: 'disabled' }；status 接口恒可查，前端据此决定是否启用新菜单，
 * 关时保持现行 SelectionAiBar 行为（零变化）。 */

export const READING_ENGINE_BASE = '/api/reading-engine';

async function reRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${READING_ENGINE_BASE}${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; message?: string; code?: string };
    throw new LibraryIntelApiError(body.error || body.message || `请求失败（${res.status}）`, res.status, body.code);
  }
  return data as T;
}

const reGet = <T,>(path: string) => reRequest<T>(path, { method: 'GET' });
const rePost = <T,>(path: string, body?: unknown) =>
  reRequest<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const reDel = <T,>(path: string) => reRequest<T>(path, { method: 'DELETE' });

export type ExplainMode = 'simple' | 'detailed' | 'concept' | 'historical' | 'cultural' | 'academic' | 'examples' | 'summary';

export interface ReadingPositionPayload {
  chapterId?: string;
  chapterIndex?: number;
  page?: number;
  percent?: number;
  locator?: Record<string, unknown>;
}

export interface ExplainResult extends AskAnswer {
  mode: ExplainMode;
  selectionVerified: boolean;
}

export interface TranslateResult {
  original: string;
  translation: string;
  alternative: string | null;
  idioms: Array<{ phrase: string; explanation: string }>;
  level: string;
  targetLang: string;
  notice: string;
}

export interface ArabicAnalysis {
  original: string;
  register: string;
  words: Array<{ word: string; root: string; morphology: string; conjugation: string; nounForm: string; meaning: string }>;
  irab: string;
  sentenceStructure: string;
  vocab: Array<{ word: string; meaning: string }>;
  examples: Array<{ ar: string; translation: string }>;
  notice: string;
}

export interface ReadingKnowledgeItem {
  id: string;
  sourceType: string;
  title: string;
  body: string;
  docId?: string;
  chapterId?: string;
  chunkId?: string;
  quote: string;
  lang: string;
  createdAt: string;
  updatedAt: string;
}

let readingEngineStatusCache: Promise<boolean> | null = null;

/** 开关状态（模块级缓存一次；失败按关处理，保持现行行为）。 */
export function readingEngineEnabled(): Promise<boolean> {
  if (!readingEngineStatusCache) {
    readingEngineStatusCache = reGet<{ enabled?: boolean }>('/status')
      .then((r) => Boolean(r.enabled))
      .catch(() => false);
  }
  return readingEngineStatusCache;
}

export const readingEngineApi = {
  status: () => reGet<{ enabled: boolean }>('/status'),
  explain: (
    docId: string,
    selection: string,
    opts?: { mode?: ExplainMode; position?: ReadingPositionPayload; lang?: string },
  ) => rePost<ExplainResult>(`/documents/${encodeURIComponent(docId)}/explain`, { selection, ...opts }),
  translate: (text: string, opts?: { level?: string; targetLang?: string; compare?: boolean; docId?: string; lang?: string }) =>
    rePost<TranslateResult>('/translate', { text, ...opts }),
  arabicAnalyze: (text: string, opts?: { docId?: string; lang?: string }) =>
    rePost<ArabicAnalysis>('/arabic-analyze', { text, ...opts }),
  ask: (
    docId: string,
    question: string,
    opts?: { selection?: string; position?: ReadingPositionPayload; lang?: string },
  ) => rePost<AskAnswer>(`/documents/${encodeURIComponent(docId)}/ask`, { question, ...opts }),
  summarize: (
    docId: string,
    opts: {
      scope: 'paragraph' | 'page' | 'chapter' | 'book' | 'arguments' | 'compare';
      selection?: string;
      chapterId?: string;
      otherChapterId?: string;
      page?: number;
      lang?: string;
    },
  ) => rePost<AskAnswer & { scope: string }>(`/documents/${encodeURIComponent(docId)}/summarize`, opts),
  vocab: (docId: string, opts?: { selection?: string; chapterId?: string; lang?: string }) =>
    rePost<{ items: Array<{ word: string; meaning: string; example: string }>; notice: string }>(
      `/documents/${encodeURIComponent(docId)}/vocab`,
      opts ?? {},
    ),
  learnQuestions: (docId: string, opts?: { chapterId?: string; difficulty?: string; lang?: string }) =>
    rePost<{
      questions: Array<{ q: string; type: string; choices: string[]; answer: string; explanation: string; chunkId: string }>;
      citations: Citation[];
      notice: string;
    }>(`/documents/${encodeURIComponent(docId)}/learn/questions`, opts ?? {}),
  gaps: (docId?: string) =>
    reGet<{
      dueCards: number;
      totalCards: number;
      weakCards: number;
      quizzesTaken: number;
      recentQuizAvg: number | null;
      gaps: string[];
      notice: string;
    }>(`/learn/gaps${docId ? `?docId=${encodeURIComponent(docId)}` : ''}`),
  nextSteps: (docId: string, lang?: string) =>
    reGet<{ advice: string; stats: Record<string, unknown>; notice: string }>(
      `/documents/${encodeURIComponent(docId)}/next-steps${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`,
    ),
  saveKnowledge: async (input: {
    sourceType?: string;
    title: string;
    body?: string;
    docId?: string;
    chapterId?: string;
    chunkId?: string;
    quote?: string;
    lang?: string;
  }): Promise<ReadingKnowledgeItem> => {
    const r = await rePost<Record<string, unknown>>('/knowledge', input);
    return camelizeRow<ReadingKnowledgeItem>(r);
  },
  listKnowledge: async (opts?: { sourceType?: string; docId?: string; limit?: number }): Promise<{ items: ReadingKnowledgeItem[]; total: number }> => {
    const params = new URLSearchParams();
    if (opts?.sourceType) params.set('sourceType', opts.sourceType);
    if (opts?.docId) params.set('docId', opts.docId);
    if (opts?.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    const r = await reGet<{ items?: unknown[]; total?: number }>(`/knowledge${qs ? `?${qs}` : ''}`);
    return { items: camelizeList<ReadingKnowledgeItem>(r.items), total: Number(r.total ?? 0) };
  },
  confirmKnowledge: async (id: string): Promise<ReadingKnowledgeItem> => {
    const r = await rePost<Record<string, unknown>>(`/knowledge/${encodeURIComponent(id)}/confirm`, {});
    return camelizeRow<ReadingKnowledgeItem>(r);
  },
  deleteKnowledge: (id: string) => reDel<{ deleted: boolean }>(`/knowledge/${encodeURIComponent(id)}`),
  crossBook: (concept: string) =>
    reGet<{
      concept: string;
      byBook: Array<{ docId: string; docTitle: string; hits: SearchHit[] }>;
      knowledge: ReadingKnowledgeItem[];
      notice: string;
    }>(`/cross-book?concept=${encodeURIComponent(concept)}`),
};

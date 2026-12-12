/**
 * ONE LIBRARY INTELLIGENCE · 服务端 AI 阅读（子任务 B）
 *
 * 职责：askBook / askLibrary（只基于 hybridSearch 检索到的 chunks 回答，
 * 强制引用、无依据明说）、整书摘要 / 章节摘要 / 概念与论点提取。
 *
 * 引用纪律（复用 server/libraryReadingAi.ts 的防伪造引用做法）：
 * - 证据只来自服务端检索到的 chunk 原文，逐条编号 [1][2]… 喂给模型；
 * - 模型只能引用编号，返回的 citations[] 由服务端按编号从证据集组装，
 *   绝不采信模型自写的页码/引文/书名；
 * - 编号越界的引用一律丢弃并在 notice 里如实标注；
 * - 无检索命中时不调模型，直接诚实回答「书里没找到依据」（省额度、防编造）；
 * - 回答只基于本次检索证据，不声称读过全书（除摘要链路按章逐章取证外）。
 *
 * 模型路由：经 deps.runModel 注入，index.ts 默认接 server/ai/unifiedAiCore.ts
 * 的 runUnifiedAiTurn（免费模型优先、付费防线由既有链路保证，付费 0）。
 * 网站 AI 只自称 ONE AI；凭据不进代码。
 *
 * 隔离：所有入口先按 owner_id/visibility 校验文档可读性（db.ts canReadDocument），
 * 越权一律 404 语义（不泄露存在性）。hybridSearch 本身按 userId 强制隔离（A 实现）。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  canReadDocument,
  getDocument,
  type Citation,
  type LibChunk,
  type LibDocument,
} from './db.ts';
import {
  CITATION_REFUSAL_ANSWER,
  CITATION_RETRY_INSTRUCTION,
  isCitationGuardEnabled,
  verifyCitedAnswer,
} from './citationGuard.ts';

/* ---------------- 共享契约（B 模块内部共用，index.ts 负责接线） ---------------- */

/** 与 architecture.md 一致：hybridSearch(userId, query, {docIds, chapterId, limit}) */
export interface HybridHit {
  chunk: LibChunk;
  score: number;
  citation: Citation;
}

export type HybridSearchFn = (
  userId: string,
  query: string,
  opts?: { docIds?: string[]; chapterId?: string; limit?: number },
) => Promise<HybridHit[]> | HybridHit[];

/** 模型调用最小契约（index.ts 用 runUnifiedAiTurn 适配；测试用 stub 注入） */
export interface ModelRequest {
  prompt: string;
  systemInstruction?: string;
  maxTokens?: number;
  temperature?: number;
  responseMimeType?: 'application/json' | 'text/plain';
  mode?: string;
  speed?: 'fast' | 'deep' | 'autonomous';
}

export interface ModelResponse {
  success: boolean;
  content: string;
  errorMessage?: string;
}

export type ModelFn = (req: ModelRequest) => Promise<ModelResponse>;

/** 统一结果形状（与 server/libraryReadingAi.ts 的 ReadingEvidenceResult 同风格） */
export type LibResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; error: string };

export function libFail<T>(status: number, code: string, error: string): LibResult<T> {
  return { ok: false, status, code, error };
}

export interface ReadingAiDeps {
  db: DatabaseSync;
  search: HybridSearchFn;
  runModel: ModelFn;
}

/* ---------------- 回答结构 ---------------- */

export interface AskAnswer {
  answer: string;
  /** 服务端按证据编号组装的引用（quote 为 chunk 原文子串，禁止模型自写） */
  citations: Citation[];
  /** true=回答有检索依据；false=无依据（已明说，不编造） */
  grounded: boolean;
  /** 覆盖范围/降级说明（诚实标注，不冒充全书已读） */
  notice: string;
  /** Round 1B 引用守卫：带有效引用的事实句占比 0-1（守卫关时缺省） */
  citationCoverage?: number;
  /** Round 1B 引用守卫：已逐字核验通过的引文处数 */
  verifiedQuotes?: number;
  /** Round 1B 引用守卫：无法在原文核验、已剔除的引文处数 */
  droppedQuotes?: number;
}

export interface ExtractedItem {
  title: string;
  body: string;
  /** 必须能在证据集里找到的 chunk id；找不到的条目在校验时丢弃 */
  chunkId: string;
}

export interface ConceptClaimExtraction {
  concepts: ExtractedItem[];
  claims: ExtractedItem[];
  citations: Citation[];
  notice: string;
}

const MAX_EVIDENCE_CHUNKS = 8;
const MAX_CHUNK_CHARS_IN_PROMPT = 1600;
const MAX_QUESTION_CHARS = 2000;

const SUPPORTED_REPLY_LANGUAGES: Record<string, string> = {
  zh: 'Chinese', en: 'English', ar: 'Arabic', es: 'Spanish', fr: 'French',
  ru: 'Russian', de: 'German', it: 'Italian', pt: 'Portuguese', ja: 'Japanese',
};

function replyLanguageName(code?: string): string {
  return SUPPORTED_REPLY_LANGUAGES[String(code || 'zh')] || 'Chinese';
}

/** 取文档并校验可读性：不存在或无权读一律 404（不泄露存在性）。 */
export function loadReadableDocument(
  db: DatabaseSync,
  userId: string,
  docId: string,
): LibResult<LibDocument> {
  const doc = getDocument(db, String(docId || ''));
  if (!doc || !canReadDocument(doc, userId)) {
    return libFail(404, 'DOCUMENT_NOT_FOUND', '文档不存在。');
  }
  return { ok: true, value: doc };
}

/** 取文档并校验所有权（写操作专用）：非 owner 一律 404。 */
export function loadOwnedDocument(
  db: DatabaseSync,
  userId: string,
  docId: string,
): LibResult<LibDocument> {
  const doc = getDocument(db, String(docId || ''));
  if (!doc || doc.owner_id !== userId) {
    return libFail(404, 'DOCUMENT_NOT_FOUND', '文档不存在。');
  }
  return { ok: true, value: doc };
}

/* ---------------- 提示词（复用 libraryReadingAi 引用纪律） ---------------- */

export function buildGroundedPrompt(
  hits: HybridHit[],
  question: string,
  langCode = 'zh',
): { prompt: string; systemInstruction: string } {
  const replyLanguage = replyLanguageName(langCode);
  const evidenceBlock = hits
    .map((h, i) => {
      const page = h.citation.page != null ? `第 ${h.citation.page} 页` : '页码未标注';
      const text = h.chunk.text.slice(0, MAX_CHUNK_CHARS_IN_PROMPT);
      return `[${i + 1}] 《${h.citation.docTitle}》· ${h.citation.chapterTitle || '正文'} · ${page}\n${text}`;
    })
    .join('\n\n');
  const prompt = [
    `请用自然温暖的${replyLanguage}回答读者的问题，像坐在灯下一起共读的好友一样讲透、讲活。`,
    '铁律：只能依据下面编号的原文证据回答；每一句陈述事实的话句末都必须标注证据编号，如 [1]。',
    '引用原文时用「」标出，且必须逐字摘自对应编号的证据段落，不得改写、缩写或凭记忆引用。',
    '证据里没有的内容必须明说「书里没有找到依据」，不许用常识或记忆补齐，不许编造页码、引文、章节或作者观点。',
    '不许声称读过全书；本次只依据下列检索到的段落。',
    '',
    `读者的问题：${question}`,
    '',
    '原文证据（来自服务器保存的正文，编号即引用编号）：',
    evidenceBlock,
  ].join('\n');
  const systemInstruction = [
    'You are ONE AI, a deeply warm, insightful reading companion sitting beside the reader by lamplight.',
    'Speak with genuine human warmth and effortless clarity—never dry, mechanical, or robotic.',
    'Stay strictly faithful to the numbered source passages supplied as evidence.',
    'Cite evidence only by its bracket number like [1]. Never invent page numbers, quotations, chapters, or citations.',
    'If the evidence is insufficient, say so honestly instead of filling gaps from memory.',
    'Never claim to have read the whole book. Never mention any other AI or model name; you are ONE AI.',
    `Answer in ${replyLanguage}.`,
  ].join(' ');
  return { prompt, systemInstruction };
}

/**
 * 按模型回答里的 [n] 编号组装 citations（防伪造核心）：
 * 只认 1..hits.length 的编号；越界编号丢弃并计数，调用方在 notice 里标注。
 * 模型没标任何编号时回退为全部证据（仍是真证据，不编造）。
 */
export function assembleCitations(
  answerText: string,
  hits: HybridHit[],
): { citations: Citation[]; droppedRefs: number } {
  const seen = new Set<number>();
  let droppedRefs = 0;
  const re = /\[(\d{1,3})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answerText)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= hits.length) seen.add(n);
    else droppedRefs += 1;
  }
  const picked = seen.size > 0 ? [...seen].sort((a, b) => a - b) : hits.map((_, i) => i + 1);
  return { citations: picked.map((n) => hits[n - 1].citation), droppedRefs };
}

/* ---------------- 引用守卫生成（Round 1B） ---------------- */

export interface GuardedAnswerOutcome {
  answer: string;
  citations: Citation[];
  grounded: boolean;
  /** 守卫产生的附加说明（调用方拼到 notice 后面） */
  noticeParts: string[];
  citationCoverage?: number;
  verifiedQuotes?: number;
  droppedQuotes?: number;
}

/**
 * 调模型生成回答并过引用守卫（citationGuard）：
 * - 守卫关：旧行为（编号组装、越界丢弃）；
 * - 守卫开：逐句引用覆盖率 + 引文 verbatim 校验；fail 时带更严指令重试一次，
 *   仍 fail 换固定诚实拒答；编造引文句剔除并计数；partial 保留但标注。
 */
export async function generateGuardedAnswer(
  runModel: ModelFn,
  hits: HybridHit[],
  prompt: string,
  systemInstruction: string,
): Promise<LibResult<GuardedAnswerOutcome>> {
  const call = (p: string) =>
    runModel({ prompt: p, systemInstruction, mode: 'library', speed: 'fast', maxTokens: 2048, temperature: 0.4 });

  let res = await call(prompt);
  if (!res.success || !res.content.trim()) {
    return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成回答，你再点一次试试。');
  }

  if (!isCitationGuardEnabled()) {
    const { citations, droppedRefs } = assembleCitations(res.content, hits);
    return {
      ok: true,
      value: {
        answer: res.content.trim(),
        citations,
        grounded: true,
        noticeParts:
          droppedRefs > 0 ? [`回答中有 ${droppedRefs} 处引用编号不在证据范围内，已丢弃，不采信。`] : [],
      },
    };
  }

  let guard = verifyCitedAnswer(res.content, hits);
  if (guard.verdict === 'fail') {
    res = await call(`${prompt}\n\n${CITATION_RETRY_INSTRUCTION}`);
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成回答，你再点一次试试。');
    }
    guard = verifyCitedAnswer(res.content, hits);
  }

  if (guard.verdict === 'fail') {
    return {
      ok: true,
      value: {
        answer: CITATION_REFUSAL_ANSWER,
        citations: [],
        grounded: false,
        noticeParts: ['引用校验未通过（回答未逐句标注依据），已换诚实拒答，未采信无依据内容。'],
        citationCoverage: 0,
        verifiedQuotes: guard.verifiedQuotes,
        droppedQuotes: guard.droppedQuotes,
      },
    };
  }

  if (guard.verdict === 'refusal') {
    return {
      ok: true,
      value: {
        answer: guard.cleanedAnswer || res.content.trim(),
        citations: [],
        grounded: false,
        noticeParts: ['模型明示证据不足，未编造内容。'],
        citationCoverage: guard.coverage,
        verifiedQuotes: guard.verifiedQuotes,
        droppedQuotes: guard.droppedQuotes,
      },
    };
  }

  const { citations, droppedRefs } = assembleCitations(guard.cleanedAnswer, hits);
  const noticeParts: string[] = [];
  if (droppedRefs > 0) {
    noticeParts.push(`回答中有 ${droppedRefs} 处引用编号不在证据范围内，已丢弃，不采信。`);
  }
  if (guard.droppedSentences > 0) {
    noticeParts.push(`回答中有 ${guard.droppedSentences} 句含无法在原文逐字核验的引文，已剔除。`);
  }
  if (guard.verdict === 'partial') {
    noticeParts.push(`引用覆盖率 ${Math.round(guard.coverage * 100)}%，未标注依据的句子请谨慎采信。`);
  } else {
    noticeParts.push(
      `引用覆盖率 ${Math.round(guard.coverage * 100)}%` +
        (guard.verifiedQuotes > 0 ? `，引文已逐字核验 ${guard.verifiedQuotes} 处。` : '。'),
    );
  }
  return {
    ok: true,
    value: {
      answer: guard.cleanedAnswer,
      citations,
      grounded: true,
      noticeParts,
      citationCoverage: guard.coverage,
      verifiedQuotes: guard.verifiedQuotes,
      droppedQuotes: guard.droppedQuotes,
    },
  };
}

function noEvidenceAnswer(scopeLabel: string): AskAnswer {
  return {
    answer: `我在${scopeLabel}里没有找到能回答这个问题的原文依据，所以不凭空猜测。你可以换个问法，或确认这本书已经入库完成后再问我。`,
    citations: [],
    grounded: false,
    notice: '本次检索无命中，未调用模型，未编造任何引文或页码。',
  };
}

/* ---------------- 工厂 ---------------- */

export function createReadingAi(deps: ReadingAiDeps) {
  const { db, search, runModel } = deps;

  async function askWithHits(
    hits: HybridHit[],
    question: string,
    scopeLabel: string,
    langCode?: string,
  ): Promise<LibResult<AskAnswer>> {
    if (hits.length === 0) return { ok: true, value: noEvidenceAnswer(scopeLabel) };
    const { prompt, systemInstruction } = buildGroundedPrompt(hits, question, langCode);
    const r = await generateGuardedAnswer(runModel, hits, prompt, systemInstruction);
    if (!r.ok) return r;
    const noticeParts = [
      `依据${scopeLabel}中检索到的 ${hits.length} 段原文生成；本次模型输入限于这些段落，不代表已分析全书。`,
      ...r.value.noticeParts,
    ];
    return {
      ok: true,
      value: {
        answer: r.value.answer,
        citations: r.value.citations,
        grounded: r.value.grounded,
        notice: noticeParts.join(' '),
        citationCoverage: r.value.citationCoverage,
        verifiedQuotes: r.value.verifiedQuotes,
        droppedQuotes: r.value.droppedQuotes,
      },
    };
  }

  /** 问一本书：先校验可读，再 hybridSearch 限定 docId 取证回答。 */
  async function askBook(
    userId: string,
    docId: string,
    question: string,
    opts?: { lang?: string; limit?: number },
  ): Promise<LibResult<AskAnswer>> {
    const q = String(question || '').trim();
    if (!q || q.length > MAX_QUESTION_CHARS) {
      return libFail(400, 'QUESTION_INVALID', `问题不能为空，且最多 ${MAX_QUESTION_CHARS} 个字符。`);
    }
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    if (doc.status !== 'ready') {
      return {
        ok: true,
        value: {
          answer: `《${doc.title}》还没入库完成（当前状态：${doc.status}），正文还没法检索。等它变成「可检索」后我再认真回答你。`,
          citations: [],
          grounded: false,
          notice: '文档未就绪，未调用模型。',
        },
      };
    }
    const hits = await search(userId, q, {
      docIds: [doc.id],
      limit: Math.max(1, Math.min(MAX_EVIDENCE_CHUNKS, opts?.limit ?? MAX_EVIDENCE_CHUNKS)),
    });
    return askWithHits(hits, q, `《${doc.title}》`, opts?.lang);
  }

  /** 问整个书库：docIds 不传时由 hybridSearch 按 userId 隔离全库检索。 */
  async function askLibrary(
    userId: string,
    question: string,
    opts?: { docIds?: string[]; lang?: string; limit?: number },
  ): Promise<LibResult<AskAnswer>> {
    const q = String(question || '').trim();
    if (!q || q.length > MAX_QUESTION_CHARS) {
      return libFail(400, 'QUESTION_INVALID', `问题不能为空，且最多 ${MAX_QUESTION_CHARS} 个字符。`);
    }
    // 显式 docIds 时逐本校验可读性，越权的直接剔除（不报错泄露，剔除后按剩余检索）
    let docIds = opts?.docIds?.filter(Boolean);
    if (docIds && docIds.length > 0) {
      docIds = docIds.filter((id) => {
        const d = getDocument(db, id);
        return d && canReadDocument(d, userId);
      });
      if (docIds.length === 0) {
        return { ok: true, value: noEvidenceAnswer('你指定的书') };
      }
    }
    const hits = await search(userId, q, {
      docIds,
      limit: Math.max(1, Math.min(MAX_EVIDENCE_CHUNKS, opts?.limit ?? MAX_EVIDENCE_CHUNKS)),
    });
    return askWithHits(hits, q, '你的书库', opts?.lang);
  }

  /** 取某章 chunks（按 idx 顺序，截断总量防上下文爆炸）。 */
  function chapterChunks(docId: string, chapterId: string, maxChunks = 12): LibChunk[] {
    return db
      .prepare(
        'SELECT * FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC LIMIT ?',
      )
      .all(docId, chapterId, maxChunks) as unknown as LibChunk[];
  }

  function citationForChunk(doc: LibDocument, chunk: LibChunk, chapterTitle: string): Citation {
    return {
      docId: doc.id,
      docTitle: doc.title,
      chapterId: chunk.chapter_id,
      chapterTitle,
      page: chunk.page,
      chunkId: chunk.id,
      quote: chunk.text.slice(0, 240),
    };
  }

  /** 章节摘要：只基于本章 chunks，带本章引用。 */
  async function summarizeChapter(
    userId: string,
    docId: string,
    chapterId: string,
    opts?: { lang?: string },
  ): Promise<LibResult<AskAnswer>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    const chapter = db
      .prepare('SELECT * FROM lib_chapters WHERE id = ? AND doc_id = ?')
      .get(String(chapterId || ''), doc.id) as { id: string; title: string } | undefined;
    if (!chapter) return libFail(404, 'CHAPTER_NOT_FOUND', '章节不存在。');
    const chunks = chapterChunks(doc.id, chapter.id);
    if (chunks.length === 0) {
      return {
        ok: true,
        value: {
          answer: `「${chapter.title}」这一章在服务器上还没有可读的正文段落，我没法凭空总结。`,
          citations: [],
          grounded: false,
          notice: '本章无 chunks，未调用模型。',
        },
      };
    }
    const hits: HybridHit[] = chunks.map((c) => ({
      chunk: c,
      score: 1,
      citation: citationForChunk(doc, c, chapter.title),
    }));
    const result = await askWithHits(
      hits,
      `请总结「${chapter.title}」这一章讲了什么：核心内容、关键论点、值得记住的细节。`,
      `《${doc.title}》「${chapter.title}」`,
      opts?.lang,
    );
    return result;
  }

  /**
   * 整书摘要：逐章摘要再汇总（长书不一次性塞全文）。
   * 章节过多时只取前 N 章并在 notice 里如实标注覆盖范围。
   */
  async function summarizeBook(
    userId: string,
    docId: string,
    opts?: { lang?: string; maxChapters?: number },
  ): Promise<LibResult<AskAnswer>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    if (doc.status !== 'ready') {
      return {
        ok: true,
        value: {
          answer: `《${doc.title}》还没入库完成（当前状态：${doc.status}），等它可检索后我再帮你总结全书。`,
          citations: [],
          grounded: false,
          notice: '文档未就绪，未调用模型。',
        },
      };
    }
    const chapters = db
      .prepare('SELECT id, title FROM lib_chapters WHERE doc_id = ? ORDER BY idx ASC')
      .all(doc.id) as unknown as Array<{ id: string; title: string }>;
    if (chapters.length === 0) {
      return {
        ok: true,
        value: {
          answer: `《${doc.title}》还没有章节结构，我没法按章总结。`,
          citations: [],
          grounded: false,
          notice: '无章节，未调用模型。',
        },
      };
    }
    const maxChapters = Math.max(1, Math.min(30, opts?.maxChapters ?? 20));
    const picked = chapters.slice(0, maxChapters);
    const chapterSummaries: string[] = [];
    const allCitations: Citation[] = [];
    const orderedResults: Array<{ title: string; answer: string; citations: Citation[] } | null> = new Array(picked.length).fill(null);
    const CONCURRENCY = 5;
    let nextIdx = 0;
    const workers = Array.from({ length: Math.min(CONCURRENCY, picked.length) }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= picked.length) break;
        const ch = picked[idx];
        const r = await summarizeChapter(userId, doc.id, ch.id, opts);
        if (r.ok && r.value.grounded) {
          orderedResults[idx] = {
            title: ch.title,
            answer: r.value.answer,
            citations: r.value.citations.slice(0, 2),
          };
        }
      }
    });
    await Promise.all(workers);
    for (const item of orderedResults) {
      if (!item) continue;
      chapterSummaries.push(`「${item.title}」：${item.answer}`);
      allCitations.push(...item.citations);
    }
    if (chapterSummaries.length === 0) {
      return {
        ok: true,
        value: {
          answer: `《${doc.title}》各章都还没有可总结的正文，我没法凭空写全书摘要。`,
          citations: [],
          grounded: false,
          notice: '各章无可用正文，未生成摘要。',
        },
      };
    }
    const replyLanguage = replyLanguageName(opts?.lang);
    const res = await runModel({
      prompt: [
        `请用${replyLanguage}把下面各章摘要汇总成一篇整书摘要：这本书讲什么、主线如何推进、最值得记住的观点。`,
        '只能依据各章摘要汇总，不许补充摘要里没有的内容，不许编造页码或引文。',
        '',
        `《${doc.title}》各章摘要：`,
        chapterSummaries.join('\n\n').slice(0, 12000),
      ].join('\n'),
      systemInstruction:
        'You are ONE AI, a warm reading companion. Summarize only from the supplied chapter summaries. ' +
        'Never invent content, page numbers, or quotations. Never mention any other AI or model name.',
      mode: 'library',
      speed: 'deep',
      maxTokens: 3072,
      temperature: 0.4,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成全书摘要，你再点一次试试。');
    }
    const covered =
      picked.length < chapters.length
        ? `全书共 ${chapters.length} 章，本次摘要覆盖前 ${picked.length} 章，未覆盖部分不在结论内。`
        : `全书共 ${chapters.length} 章，本次摘要逐章覆盖。`;
    return {
      ok: true,
      value: {
        answer: res.content.trim(),
        citations: allCitations.slice(0, 20),
        grounded: true,
        notice: `${covered} 引用为各章代表性原文段落。`,
      },
    };
  }

  /**
   * 概念与论点提取：检索一批代表性 chunks → 模型 JSON 提取 →
   * 逐条校验 chunkId 必须在证据集内，校验不过的丢弃（防伪造来源）。
   */
  async function extractConceptsAndClaims(
    userId: string,
    docId: string,
    opts?: { focus?: string; limit?: number },
  ): Promise<LibResult<ConceptClaimExtraction>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    if (doc.status !== 'ready') {
      return libFail(409, 'DOCUMENT_NOT_READY', '文档还没入库完成，暂时不能提取知识。');
    }
    const focus = String(opts?.focus || '').trim();
    const query = focus || `${doc.title} 核心概念 主要论点`;
    const hits = await search(userId, query, {
      docIds: [doc.id],
      limit: Math.max(4, Math.min(12, opts?.limit ?? 10)),
    });
    if (hits.length === 0) {
      return {
        ok: true,
        value: {
          concepts: [],
          claims: [],
          citations: [],
          notice: '没有检索到可提取的原文段落，未调用模型。',
        },
      };
    }
    const evidenceBlock = hits
      .map((h) => `[chunk:${h.chunk.id}] ${h.chunk.text.slice(0, MAX_CHUNK_CHARS_IN_PROMPT)}`)
      .join('\n\n');
    const res = await runModel({
      prompt: [
        '从下面《' + doc.title + '》的原文段落中提取核心概念与主要论点。',
        '严格只依据这些段落；每条必须标注它出自哪个 chunk id（每段开头方括号里 chunk: 后面的编号）。',
        '只返回严格 JSON，不要任何解释文字：',
        '{"concepts":[{"title":"概念名","body":"一两句解释","chunkId":"xxx"}],',
        '"claims":[{"title":"论点","body":"论点内容与依据","chunkId":"xxx"}]}',
        '',
        evidenceBlock,
      ].join('\n'),
      systemInstruction:
        'You are ONE AI. Extract only from the supplied passages. Return strict JSON only. ' +
        'Never invent chunk ids. Never mention any other AI or model name.',
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 3072,
      temperature: 0.2,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能提取知识，你再点一次试试。');
    }
    const parsed = parseExtractionJson(res.content);
    if (!parsed) {
      return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的提取结果格式不对，这次不采信，请重试。');
    }
    const validChunkIds = new Set(hits.map((h) => h.chunk.id));
    const keep = (items: ExtractedItem[]) =>
      items.filter((it) => it.title && validChunkIds.has(it.chunkId)).slice(0, 20);
    const concepts = keep(parsed.concepts);
    const claims = keep(parsed.claims);
    const dropped = parsed.concepts.length + parsed.claims.length - concepts.length - claims.length;
    const usedChunkIds = new Set([...concepts, ...claims].map((i) => i.chunkId));
    return {
      ok: true,
      value: {
        concepts,
        claims,
        citations: hits.filter((h) => usedChunkIds.has(h.chunk.id)).map((h) => h.citation),
        notice:
          `依据检索到的 ${hits.length} 段原文提取；` +
          (dropped > 0 ? `${dropped} 条因来源 chunk 不在证据内已丢弃；` : '') +
          '提取结果为 AI 生成、未核验（verified=0），请在知识面板里核对修正。',
      },
    };
  }

  return { askBook, askLibrary, summarizeBook, summarizeChapter, extractConceptsAndClaims };
}

export type ReadingAi = ReturnType<typeof createReadingAi>;

/** 宽松解析模型 JSON（容忍代码围栏与前后杂字），解析失败返回 null 由调用方如实报错。 */
export function parseExtractionJson(raw: string): { concepts: ExtractedItem[]; claims: ExtractedItem[] } | null {
  const text = String(raw || '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const norm = (v: unknown): ExtractedItem[] => {
      if (!Array.isArray(v)) return [];
      return v
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
        .map((x) => ({
          title: String(x.title || '').trim().slice(0, 200),
          body: String(x.body || '').trim().slice(0, 2000),
          chunkId: String(x.chunkId || '').trim(),
        }))
        .filter((x) => x.title && x.chunkId);
    };
    return { concepts: norm(obj.concepts), claims: norm(obj.claims) };
  } catch {
    return null;
  }
}

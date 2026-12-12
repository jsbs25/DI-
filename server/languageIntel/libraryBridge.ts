/**
 * ONE LANGUAGE INTELLIGENCE · 图书馆 → 语言练习转化（C 路）
 *
 * 把用户图书馆里的一本书（或一章）转成语言练习包：
 * - 经图书馆智能现有接口取书与章节原文（loadReadableDocument / readSection /
 *   hybridSearch，只调用、不修改图书馆模块任何文件）；
 * - 提取生词 → vocabulary.saveWord 批量收藏（走服务端 SRS）；
 * - 提取语法点、生成听力材料（listening 落库）、口语练习题、阅读理解题、写作任务；
 * - 组装练习包返回，并写 lang_study_event 事件流水（profile.recordEvent）。
 *
 * 诚实边界：
 * - 文档不存在 / 无权查看 → 404「这本书不存在或你无权查看」，不泄露他人书目；
 * - 文档未入库完成（status !== 'ready'）或无正文 → 如实报错，不编造练习；
 * - AI 提取失败时降级为词频提取生词 + 模板题，并在结果里注明来源；
 * - 所有 AI 调用走免费模型（runModel 由 index.ts 接 runUnifiedAiTurn，付费 0）；
 * - 网站 AI 只自称 ONE AI。
 */
import type { DatabaseSync } from 'node:sqlite';
import { loadReadableDocument, type ModelFn } from '../libraryIntel/readingAi.ts';
import { readSection } from '../libraryIntel/search.ts';
import { isGuestSubject } from './profile.ts';

/* ------------------------------------------------------------------ */
/* 结构接口（与 A/B 路的工厂产物对齐；命名若有出入只改 index.ts 接线）   */
/* ------------------------------------------------------------------ */

export interface BridgeVocabulary {
  saveWord: (
    userId: string,
    lang: string,
    word: string,
    opts?: { source?: string; context?: string },
  ) => Promise<unknown> | unknown;
}

export interface BridgeListening {
  /** 把现成句子落成听力材料；B 路若未提供，练习包只回句子不落库并注明 */
  saveMaterial?: (input: {
    userId: string;
    lang: string;
    level?: string;
    kind?: string;
    title: string;
    sentences: string[];
    source?: string;
  }) => Promise<{ id: string } | unknown> | { id: string } | unknown;
}

export interface BridgeProfile {
  recordEvent?: (input: {
    userId: string;
    lang: string;
    kind: string;
    refId?: string | null;
    summary: string;
  }) => Promise<unknown> | unknown;
  savePracticePack?: (input: {
    userId: string;
    targetLang: string;
    sourceBookId: string;
    bookTitle: string;
    chapterId?: string | null;
    chapterTitle?: string;
    pack: BookPracticePack;
  }) => Promise<{ id: string } | unknown> | { id: string } | unknown;
}

export interface LibraryBridgeDeps {
  /** 图书馆 DB（library.db，只读使用） */
  libDb: DatabaseSync;
  runModel: ModelFn;
  vocabulary: BridgeVocabulary;
  listening?: BridgeListening;
  profile?: BridgeProfile;
}

/* ------------------------------------------------------------------ */
/* 结果类型（与图书馆 LibResult 同口径）                                */
/* ------------------------------------------------------------------ */

export type LangResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; code: string; error: string };

function fail<T>(status: number, code: string, error: string): LangResult<T> {
  return { ok: false, status, code, error };
}

export interface BookPracticePack {
  docId: string;
  docTitle: string;
  chapterId: string | null;
  chapterTitle: string;
  lang: string;
  /** 已收藏进词汇系统的生词 */
  savedWords: string[];
  /** 提取失败/重复未收藏的词（诚实列出，不假装全存了） */
  skippedWords: string[];
  grammarPoints: Array<{ title: string; explanation: string; example?: string }>;
  listening: { materialId: string | null; title: string; sentences: string[]; persisted: boolean };
  speakingPrompts: string[];
  readingQuestions: Array<{ question: string; answer?: string }>;
  writingTask: { title: string; instruction: string };
  /** 练习包生成方式：ai=模型提取；fallback=词频+模板降级 */
  source: 'ai' | 'fallback';
  /** 是否已写入当前用户的语言学习档案。 */
  savedToArchive?: boolean;
  archiveId?: string | null;
  notice: string;
}

const MAX_SAMPLE_CHARS = 9000;
const MAX_WORDS = 30;
const MAX_SENTENCES = 12;

/** 从原文里按句切分（阿拉伯语/中文/英文标点都认），取前 N 句做听力材料。 */
function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？.!?؟])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6)
    .slice(0, MAX_SENTENCES);
}

/** 模型不可用时的词频降级：按词频挑生词候选（过滤纯数字与过短词）。 */
function fallbackWords(text: string, limit: number): string[] {
  const freq = new Map<string, number>();
  for (const raw of text.split(/[\s،؛؟.!?。！？、·]+/)) {
    const w = raw.replace(/[^\p{L}\p{M}'-]/gu, '').trim();
    if (w.length < 3) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  try {
    const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const asStringArray = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, max)
    : [];

export function createLibraryBridge(deps: LibraryBridgeDeps) {
  const { libDb, runModel, vocabulary, listening, profile } = deps;

  /**
   * Shared personal-study pipeline. The caller must resolve the source book and
   * enforce read permissions before passing content here. Only bounded text is
   * processed; source text itself is never persisted by this helper.
   */
  async function generateFromText(
    userId: string,
    documentId: string,
    title: string,
    lang: string,
    content: string,
    chapterId?: string | null,
    chapterTitleOverride?: string,
  ): Promise<LangResult<BookPracticePack>> {
    const uid = String(userId || '').trim();
    const docId = String(documentId || '').trim();
    const docTitle = String(title || '').trim().slice(0, 240);
    const targetLang = String(lang || '').trim().toLowerCase();
    const chapterTitle = String(chapterTitleOverride || '').trim();
    const fullText = String(content || '').trim().slice(0, MAX_SAMPLE_CHARS * 8);
    if (!uid) return fail(401, 'UNAUTHORIZED', '请先登录。');
    if (!docId || !docTitle) return fail(400, 'BOOK_REQUIRED', '缺少书籍信息。');
    if (!targetLang) return fail(400, 'LANG_REQUIRED', '缺少目标语言。');
    if (fullText.replace(/\s+/g, '').length < 80) {
      return fail(422, 'BOOK_TEXT_UNAVAILABLE', '这本书目前没有足够的可提取正文；请先完成文字识别或导入可检索文本。');
    }
    const sample = fullText.slice(0, MAX_SAMPLE_CHARS);

    // 3) 模型提取生词/语法点/练习题（免费模型；失败降级词频+模板并注明）
    let words: string[] = [];
    let grammarPoints: BookPracticePack['grammarPoints'] = [];
    let speakingPrompts: string[] = [];
    let readingQuestions: BookPracticePack['readingQuestions'] = [];
    let writingTask: BookPracticePack['writingTask'] | null = null;
    let source: BookPracticePack['source'] = 'ai';

    const prompt = [
      '你是 ONE AI 的语言教师。只依据下面这段原文，为语言学习者提取练习素材，输出 JSON，不要输出任何其他文字。',
      `目标语言：${targetLang}。讲解语言：中文。`,
      'JSON 结构：{"words":["生词",...最多30个],"grammarPoints":[{"title":"语法点","explanation":"中文讲解","example":"原文例句"}],',
      '"speakingPrompts":["口语练习题",...3-5个],"readingQuestions":[{"question":"阅读理解题（中文）","answer":"参考答案"}],',
      '"writingTask":{"title":"写作任务标题","instruction":"写作要求（中文）"}}',
      '要求：生词必须是原文里真实出现的词；语法点必须能在原文找到例证；不要编造原文没有的内容。',
      '阿拉伯语须用现代标准阿拉伯语、词距规范，不得把词粘连在一起。',
      `原文：\n${sample}`,
    ].join('\n');

    try {
      const res = await runModel({
        prompt,
        systemInstruction: '你是 ONE AI。只输出 JSON。不要出现任何其他 AI 或模型的名字。',
        mode: 'language',
        speed: 'fast',
        maxTokens: 2048,
        temperature: 0.3,
        responseMimeType: 'application/json',
      });
      const parsed = res.success && res.content ? parseJsonLoose(res.content) : null;
      if (!parsed) throw new Error('model_empty');
      words = asStringArray(parsed.words, MAX_WORDS);
      grammarPoints = (Array.isArray(parsed.grammarPoints) ? parsed.grammarPoints : [])
        .slice(0, 6)
        .map((g) => {
          const o = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>;
          return {
            title: String(o.title || '').trim(),
            explanation: String(o.explanation || '').trim(),
            example: String(o.example || '').trim() || undefined,
          };
        })
        .filter((g) => g.title || g.explanation);
      speakingPrompts = asStringArray(parsed.speakingPrompts, 5);
      readingQuestions = (Array.isArray(parsed.readingQuestions) ? parsed.readingQuestions : [])
        .slice(0, 6)
        .map((q) => {
          const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
          return {
            question: String(o.question || '').trim(),
            answer: String(o.answer || '').trim() || undefined,
          };
        })
        .filter((q) => q.question);
      const wt = (parsed.writingTask && typeof parsed.writingTask === 'object'
        ? parsed.writingTask
        : {}) as Record<string, unknown>;
      if (String(wt.title || '').trim() || String(wt.instruction || '').trim()) {
        writingTask = {
          title: String(wt.title || '读后写作').trim(),
          instruction: String(wt.instruction || '').trim(),
        };
      }
    } catch {
      source = 'fallback';
    }

    if (source === 'fallback' || words.length === 0) {
      // 降级：词频生词 + 模板题（结果里如实注明，不冒充 AI 提取）
      source = 'fallback';
      if (words.length === 0) words = fallbackWords(sample, MAX_WORDS);
      if (speakingPrompts.length === 0) {
        speakingPrompts = [
          `用${targetLang}复述这段内容的大意。`,
          `挑原文里的一句话，用${targetLang}说说你对它的理解。`,
        ];
      }
      if (readingQuestions.length === 0) {
        readingQuestions = [{ question: '这段内容主要讲了什么？请用中文概括。' }];
      }
      if (!writingTask) {
        writingTask = {
          title: '读后写作',
          instruction: `读完《${docTitle}》这段内容后，用${targetLang}写 5-8 句你的感想或复述。`,
        };
      }
    }

    // 4) 生词批量收藏进词汇系统（逐个 try，失败的诚实列进 skippedWords）
    // 2026-12-11 AI 全开放：游客不写库，生词不收藏，全部列进 skippedWords（前端仍可直接学）。
    const savedWords: string[] = [];
    const skippedWords: string[] = [];
    const guest = isGuestSubject(uid);
    if (!guest) {
      for (const word of words) {
        try {
          await vocabulary.saveWord(uid, targetLang, word, {
            source: 'library',
            context: `《${docTitle}》${chapterTitle ? ` · ${chapterTitle}` : ''}`,
          });
          savedWords.push(word);
        } catch {
          skippedWords.push(word);
        }
      }
    } else {
      skippedWords.push(...words);
    }

    // 5) 听力材料：原文句子落库（listening.saveMaterial 未接线时只回句子并注明）
    // 2026-12-11 AI 全开放：游客不写库，句子只返回、不落库（persisted=false）。
    const sentences = splitSentences(fullText);
    let materialId: string | null = null;
    let persisted = false;
    if (!guest && listening?.saveMaterial && sentences.length > 0) {
      try {
        const saved = (await listening.saveMaterial({
          userId: uid,
          lang: targetLang,
          kind: 'book',
          title: `《${docTitle}》${chapterTitle ? ` · ${chapterTitle}` : ''}（听力）`,
          sentences,
          source: `library:${docId}`,
        })) as { id?: string } | undefined;
        materialId = saved && typeof saved.id === 'string' ? saved.id : null;
        persisted = materialId !== null;
      } catch {
        persisted = false;
      }
    }

    // 6) 事件流水（失败不影响练习包返回）
    // 2026-12-11 AI 全开放：游客不写档案，不记事件流水。
    if (!guest && profile?.recordEvent) {
      try {
        await profile.recordEvent({
          userId: uid,
          lang: targetLang,
          kind: 'library_bridge',
          refId: docId,
          summary: `把《${docTitle}》转成语言练习：生词 ${savedWords.length} 个、语法点 ${grammarPoints.length} 个、听力句 ${sentences.length} 句。`,
        });
      } catch {
        /* 流水写失败不阻塞主流程 */
      }
    }

    const pack: BookPracticePack = {
      docId,
      docTitle,
      chapterId: chapterId ?? null,
      chapterTitle,
      lang: targetLang,
      savedWords,
      skippedWords,
      grammarPoints,
      listening: {
        materialId,
        title: `《${docTitle}》${chapterTitle ? ` · ${chapterTitle}` : ''}（听力）`,
        sentences,
        persisted,
      },
      speakingPrompts,
      readingQuestions,
      writingTask: writingTask ?? { title: '读后写作', instruction: '' },
      source,
      savedToArchive: false,
      archiveId: null,
      notice:
        source === 'ai'
          ? `已依据《${docTitle}》原文生成练习包；生词已收藏 ${savedWords.length} 个${persisted ? '，听力材料已存入听力中心' : ''}。`
          : `AI 提取这会儿不可用，已用词频+模板降级生成练习包；生词已收藏 ${savedWords.length} 个。`,
    };

    // Save only the generated learning material, never the full source-book text.
    if (!guest && profile?.savePracticePack) {
      const originalNotice = pack.notice;
      pack.savedToArchive = true;
      pack.notice += ' 已加入你的语言学习档案。';
      try {
        const saved = await profile.savePracticePack({
          userId: uid,
          targetLang,
          sourceBookId: docId,
          bookTitle: docTitle,
          chapterId: chapterId ?? null,
          chapterTitle,
          pack,
        });
        if (saved && typeof saved === 'object' && 'id' in saved && typeof saved.id === 'string') {
          pack.archiveId = saved.id;
        } else {
          pack.savedToArchive = false;
          pack.notice = originalNotice;
        }
      } catch {
        pack.savedToArchive = false;
        pack.notice = originalNotice;
        // Archive failure must not discard the generated material.
      }
    }

    return { ok: true, value: pack };
  }

  /**
   * 把一本书（或指定一章）转成语言练习包。
   * @param userId 登录用户 id（所有取书与写库都带 user_id 隔离）
   * @param documentId 图书馆文档 id
   * @param lang 目标语言代码（如 ar / en）
   * @param opts.chapterId 可选：只针对这一章
   */
  async function generateFromBook(
    userId: string,
    documentId: string,
    lang: string,
    opts?: { chapterId?: string },
  ): Promise<LangResult<BookPracticePack>> {
    const uid = String(userId || '').trim();
    const docId = String(documentId || '').trim();
    const targetLang = String(lang || '').trim().toLowerCase();
    if (!uid) return fail(401, 'UNAUTHORIZED', '请先登录。');
    if (!docId) return fail(400, 'DOC_REQUIRED', '缺少文档 id。');
    if (!targetLang) return fail(400, 'LANG_REQUIRED', '缺少目标语言。');

    // 1) 取书：不存在/无权限一律 404（不泄露存在性，与图书馆口径一致）
    const docRes = loadReadableDocument(libDb, uid, docId);
    if (!docRes.ok) return fail(404, 'DOC_NOT_FOUND', '这本书不存在或你无权查看。');
    const doc = docRes.value;
    if (doc.status !== 'ready') {
      return fail(
        409,
        'DOC_NOT_READY',
        `《${doc.title}》还没入库完成（当前状态：${doc.status}），正文还取不到，等它变成「可检索」后再转练习。`,
      );
    }

    // 2) 取原文段落（指定章节则只取该章；仍走图书馆可见性过滤）
    const chapterId = String(opts?.chapterId || '').trim() || undefined;
    const sections = readSection(libDb, uid, doc.id, chapterId, 60);
    if (sections.length === 0) {
      return fail(422, 'DOC_EMPTY', '这本书还没有可读的正文段落，暂时转不了练习。');
    }

    const chapterTitle = sections[0]?.citation.chapterTitle || '';
    const fullText = sections.map((s) => s.chunk.text).join('\\n');
    return generateFromText(uid, doc.id, doc.title, targetLang, fullText, chapterId ?? null, chapterTitle);
  }

  return { generateFromBook, generateFromText };
}

export type LibraryBridge = ReturnType<typeof createLibraryBridge>;

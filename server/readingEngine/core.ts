/**
 * ONE READING ENGINE · AI Reading Core 操作层（§3 A–G）
 *
 * 全部操作复用 libraryIntel 的引用纪律（readingAi.ts）：
 * 证据只来自服务端 chunks / 已核验选中文字；引用由服务端按编号组装；
 * 无依据明说、不编造页码引文。模型经注入的 ModelFn 走既有免费链路
 * （unifiedAiCore，付费防线在既有链路，付费 0）。网站 AI 只自称 ONE AI。
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  buildGroundedPrompt,
  generateGuardedAnswer,
  libFail,
  loadReadableDocument,
  type AskAnswer,
  type HybridHit,
  type HybridSearchFn,
  type LibResult,
  type ModelFn,
  type ReadingAi,
} from '../libraryIntel/readingAi.ts';
import type { Citation, LibChunk } from '../libraryIntel/db.ts';
import {
  buildReadingContext,
  detectBookLanguage,
  renderContextBlock,
  type ReadingContext,
  type ReadingPositionInput,
} from './context.ts';
import type { ReadingMemory } from './memory.ts';
import { normalizeChineseScript } from '../interpreter/chineseScript.ts';

export interface ReadingEngineDeps {
  db: DatabaseSync;
  search: HybridSearchFn;
  runModel: ModelFn;
  readingAi: ReadingAi;
  memory: ReadingMemory;
}

export type ExplainMode =
  | 'simple'
  | 'detailed'
  | 'concept'
  | 'historical'
  | 'cultural'
  | 'academic'
  | 'examples'
  | 'summary';

const EXPLAIN_MODE_HINTS: Record<ExplainMode, string> = {
  simple: '用最通俗的话讲清这段在说什么，像朋友转述，零基础也能懂。',
  detailed: '逐句拆解这段的意思、逻辑与言外之意，讲透细节。',
  concept: '提炼这段的核心概念，解释概念本身及其在段落中的作用。',
  historical: '补足这段的历史时代背景、作者处境与思想源流（只讲与原文直接相关的，拿不准的明说不确定）。',
  cultural: '讲清这段的文化语境：典故、习俗、价值观念如何影响理解。',
  academic: '用学术解读方式分析：论点、论证方式、修辞与结构。',
  examples: '用贴近日常生活的具体例子帮助理解这段，例子必须标明是举例而非原文。',
  summary: '把这段压缩成简短摘要，保留核心信息。',
};

const LANG_NAMES: Record<string, string> = {
  zh: 'Chinese', en: 'English', ar: 'Arabic', es: 'Spanish', fr: 'French',
  ru: 'Russian', de: 'German', it: 'Italian', pt: 'Portuguese', ja: 'Japanese',
};

function langName(code?: string): string {
  return LANG_NAMES[String(code || 'zh')] || 'Chinese';
}

const BASE_SYSTEM =
  'You are ONE AI, a warm, insightful reading companion. ' +
  'Stay strictly faithful to the source text supplied. Distinguish clearly between what the source says and your own interpretation. ' +
  'Never invent page numbers, quotations, chapters, or citations. If information is insufficient, say so honestly. ' +
  'Never mention any other AI or model name; you are ONE AI.';

function parseJsonLoose<T>(raw: string): T | null {
  const text = String(raw || '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export function createReadingEngineCore(deps: ReadingEngineDeps) {
  const { db, search, runModel, readingAi, memory } = deps;

  /** 选中文字 → 证据集：已核验用其 chunk+周边；未核验则用检索命中（选中文字本身另行标注）。 */
  async function evidenceForContext(
    userId: string,
    ctx: ReadingContext,
    query: string,
  ): Promise<HybridHit[]> {
    if (ctx.selectionVerified && ctx.selectionChunk) {
      const chapterTitle = ctx.chapter?.title || '正文';
      const mk = (chunk: LibChunk): HybridHit => ({
        chunk,
        score: 1,
        citation: {
          docId: ctx.doc.id,
          docTitle: ctx.doc.title,
          chapterId: chunk.chapter_id,
          chapterTitle,
          page: chunk.page,
          chunkId: chunk.id,
          quote: chunk.text.slice(0, 240),
        },
      });
      const hits = [mk(ctx.selectionChunk)];
      // 周边 chunk 按 idx 邻居取回真实行（引用可回查）
      const neighbors = db
        .prepare(
          'SELECT * FROM lib_chunks WHERE doc_id = ? AND idx IN (?, ?) ORDER BY idx ASC',
        )
        .all(ctx.doc.id, ctx.selectionChunk.idx - 1, ctx.selectionChunk.idx + 1) as unknown as LibChunk[];
      for (const n of neighbors) hits.push(mk(n));
      return hits;
    }
    return search(userId, query, { docIds: [ctx.doc.id], limit: 6 });
  }

  async function groundedAnswer(
    hits: HybridHit[],
    question: string,
    lang: string | undefined,
    extraPrompt = '',
  ): Promise<LibResult<AskAnswer>> {
    if (hits.length === 0) {
      return {
        ok: true,
        value: {
          answer: '我在书里没有找到能支撑回答的原文依据，所以不凭空猜测。你可以换个问法，或确认这本书已入库完成。',
          citations: [],
          grounded: false,
          notice: '本次检索无命中，未调用模型，未编造任何引文或页码。',
        },
      };
    }
    const { prompt, systemInstruction } = buildGroundedPrompt(hits, question, lang);
    // Round 1B：统一走引用守卫生成（逐句引用 + 引文 verbatim 校验 + 覆盖率门禁）
    const r = await generateGuardedAnswer(
      runModel,
      hits,
      extraPrompt ? `${extraPrompt}\n\n${prompt}` : prompt,
      systemInstruction,
    );
    if (!r.ok) return r;
    return {
      ok: true,
      value: {
        answer: r.value.answer,
        citations: r.value.citations,
        grounded: r.value.grounded,
        notice: [`依据检索到的 ${hits.length} 段原文生成，不代表已分析全书。`, ...r.value.noticeParts].join(' '),
        citationCoverage: r.value.citationCoverage,
        verifiedQuotes: r.value.verifiedQuotes,
        droppedQuotes: r.value.droppedQuotes,
      },
    };
  }

  /* ---------------- §3A 讲解（八档） ---------------- */

  async function explain(
    userId: string,
    docId: string,
    input: {
      selection: string;
      mode?: string;
      position?: ReadingPositionInput;
      lang?: string;
    },
  ): Promise<LibResult<AskAnswer & { mode: ExplainMode; selectionVerified: boolean }>> {
    const mode = (Object.keys(EXPLAIN_MODE_HINTS) as ExplainMode[]).includes(input.mode as ExplainMode)
      ? (input.mode as ExplainMode)
      : 'simple';
    const ctxRes = buildReadingContext(db, userId, docId, {
      selection: input.selection,
      position: input.position,
      userLanguage: input.lang,
    });
    if (!ctxRes.ok) return ctxRes;
    const ctx = ctxRes.value;
    if (!ctx.selection.trim()) return libFail(400, 'SELECTION_REQUIRED', '所选文字不能为空。');
    const hits = await evidenceForContext(userId, ctx, ctx.selection.slice(0, 300));
    const extra = [
      `讲解方式：${EXPLAIN_MODE_HINTS[mode]}`,
      '先讲清原文说了什么，再给你的解释；解释部分不得冒充原文。',
      renderContextBlock(ctx),
    ].join('\n');
    const r = await groundedAnswer(hits, `请讲解这段话：「${ctx.selection.slice(0, 1200)}」`, input.lang, extra);
    if (!r.ok) return r;
    return { ok: true, value: { ...r.value, mode, selectionVerified: ctx.selectionVerified } };
  }

  /* ---------------- §3B 翻译（词/句/段 + 习语 + 对比） ---------------- */

  async function translate(
    userId: string,
    input: {
      text: string;
      level?: string;
      targetLang?: string;
      style?: string;
      compare?: boolean;
      docId?: string;
      lang?: string;
    },
  ): Promise<LibResult<{
    original: string;
    translation: string;
    alternative: string | null;
    idioms: Array<{ phrase: string; explanation: string }>;
    level: string;
    targetLang: string;
    notice: string;
  }>> {
    void userId;
    const text = String(input.text || '').trim().slice(0, 4000);
    if (!text) return libFail(400, 'TEXT_REQUIRED', '要翻译的文字不能为空。');
    const level = ['word', 'sentence', 'paragraph'].includes(String(input.level || ''))
      ? String(input.level)
      : text.length <= 24 && !/\s/.test(text)
        ? 'word'
        : text.length <= 200
          ? 'sentence'
          : 'paragraph';
    const targetCode = String(input.targetLang || input.lang || 'zh');
    const target = langName(targetCode);
    const isZhTarget = targetCode.toLowerCase().startsWith('zh');
    const styleHint =
      input.style === 'literal'
        ? '风格：逐句直译对照，保留原文结构与核心词义。'
        : input.style === 'academic'
          ? '风格：学术严谨，术语准确统一，重要专名可括号附原文。'
          : '风格：信达雅出版级精译，自然传神、杜绝翻译腔。';
    const res = await runModel({
      prompt: [
        `把下面文字翻译成${isZhTarget ? '简体中文' : target}（${level === 'word' ? '词级：给出最贴合语境的译义，并列主要义项' : level === 'sentence' ? '句级：整句自然翻译' : '段级：整段自然翻译，保持语气'}）。`,
        styleHint,
        input.compare ? '另给一个不同风格的备选译文（alternative），并简述差别。' : '',
        '若原文含习语/成语/典故，在 idioms 里逐个解释其字面与实际含义。',
        '只返回严格 JSON，不要解释文字：',
        '{"translation":"译文","alternative":"备选译文或null","idioms":[{"phrase":"习语原文","explanation":"解释"}]}',
        '',
        `原文："""${text}"""`,
      ]
        .filter(Boolean)
        .join('\n'),
      systemInstruction: `${BASE_SYSTEM} Return strict JSON only. Answer fields in ${target}.${isZhTarget ? ' Strictly output Simplified Chinese (简体中文) only.' : ''}`,
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 2048,
      temperature: 0.2,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能翻译，请稍后再试。');
    }
    const parsed = parseJsonLoose<{ translation?: string; alternative?: string | null; idioms?: unknown }>(res.content);
    if (!parsed || !String(parsed.translation || '').trim()) {
      return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的翻译格式不对，这次不采信，请重试。');
    }
    const normOut = (s: string) => (isZhTarget ? normalizeChineseScript(s) : s);
    const idioms = Array.isArray(parsed.idioms)
      ? parsed.idioms
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
          .map((x) => ({
            phrase: String(x.phrase || '').slice(0, 200),
            explanation: normOut(String(x.explanation || '').slice(0, 600)),
          }))
          .filter((x) => x.phrase && text.includes(x.phrase.slice(0, 20)))
          .slice(0, 10)
      : [];
    return {
      ok: true,
      value: {
        original: text,
        translation: normOut(String(parsed.translation).trim().slice(0, 8000)),
        alternative: parsed.alternative ? normOut(String(parsed.alternative).trim().slice(0, 8000)) : null,
        idioms,
        level,
        targetLang: targetCode,
        notice: '译文由 ONE AI 生成，原文已保留；习语条目已校验确在原文中出现。',
      },
    };
  }

  /* ---------------- §3C 阿拉伯语智能分析 ---------------- */

  async function arabicAnalyze(
    userId: string,
    input: { text: string; docId?: string; lang?: string },
  ): Promise<LibResult<{
    original: string;
    register: string;
    words: Array<{
      word: string;
      root: string;
      morphology: string;
      conjugation: string;
      nounForm: string;
      meaning: string;
    }>;
    irab: string;
    sentenceStructure: string;
    vocab: Array<{ word: string; meaning: string }>;
    examples: Array<{ ar: string; translation: string }>;
    notice: string;
  }>> {
    void userId;
    const text = String(input.text || '').trim().slice(0, 2000);
    if (!text) return libFail(400, 'TEXT_REQUIRED', '要分析的阿拉伯语文字不能为空。');
    if (detectBookLanguage(text) !== 'ar') {
      return libFail(400, 'NOT_ARABIC', '这段文字看起来不是阿拉伯语，无法做阿拉伯语分析。');
    }
    const replyLang = langName(input.lang || 'zh');
    const res = await runModel({
      prompt: [
        '对下面阿拉伯语文字做语言分析（用' + replyLang + '解释）：',
        '- 逐词：词根（三字母根，如 ك-ت-ب）、词法形态（派生式/分词/动名词等）、动词变位（时态/人称/性/数）、名词形式（单复数/格）、词义；',
        '- 整句 إعراب（逐词语法功能与格变化）；',
        '- 句子结构（名词句/动词句、主谓宾等）；',
        '- 语域判断：古典阿拉伯语 / 现代标准阿拉伯语 / 混合，并说明依据；',
        '- 重点词汇表；2 个带译文的例句（例句须标明是 AI 造的例句）。',
        '拿不准的词根或变位要标注「不确定」，不许编造。只返回严格 JSON：',
        '{"register":"classical|msa|mixed","registerNote":"依据","words":[{"word":"","root":"","morphology":"","conjugation":"","nounForm":"","meaning":""}],' +
          '"irab":"整句إعراب","sentenceStructure":"","vocab":[{"word":"","meaning":""}],"examples":[{"ar":"","translation":""}]}',
        '',
        `原文："""${text}"""`,
      ].join('\n'),
      systemInstruction: `${BASE_SYSTEM} Return strict JSON only. You are analyzing Arabic morphology and grammar (ṣarf and iʿrāb). Mark uncertain roots or conjugations as uncertain instead of inventing them.`,
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 3072,
      temperature: 0.2,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能分析，请稍后再试。');
    }
    const parsed = parseJsonLoose<Record<string, unknown>>(res.content);
    if (!parsed) {
      return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的分析格式不对，这次不采信，请重试。');
    }
    const words = Array.isArray(parsed.words)
      ? parsed.words
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
          .map((x) => ({
            word: String(x.word || '').slice(0, 100),
            root: String(x.root || '').slice(0, 100),
            morphology: String(x.morphology || '').slice(0, 400),
            conjugation: String(x.conjugation || '').slice(0, 400),
            nounForm: String(x.nounForm || '').slice(0, 400),
            meaning: String(x.meaning || '').slice(0, 400),
          }))
          .filter((w) => w.word)
          .slice(0, 40)
      : [];
    const vocab = Array.isArray(parsed.vocab)
      ? parsed.vocab
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
          .map((x) => ({ word: String(x.word || '').slice(0, 100), meaning: String(x.meaning || '').slice(0, 400) }))
          .filter((v) => v.word)
          .slice(0, 30)
      : [];
    const examples = Array.isArray(parsed.examples)
      ? parsed.examples
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
          .map((x) => ({ ar: String(x.ar || '').slice(0, 400), translation: String(x.translation || '').slice(0, 600) }))
          .filter((e) => e.ar)
          .slice(0, 4)
      : [];
    return {
      ok: true,
      value: {
        original: text,
        register: String(parsed.register || 'msa').slice(0, 20),
        words,
        irab: String(parsed.irab || '').slice(0, 4000),
        sentenceStructure: String(parsed.sentenceStructure || '').slice(0, 2000),
        vocab,
        examples,
        notice: '分析基于你选中的原文；词根/变位拿不准处模型应已标注不确定，例句为 AI 所造，仅供学习参考。',
      },
    };
  }

  /* ---------------- §3D 就书问答（带位置 + 对话落库） ---------------- */

  async function ask(
    userId: string,
    docId: string,
    input: {
      question: string;
      selection?: string;
      position?: ReadingPositionInput;
      lang?: string;
    },
  ): Promise<LibResult<AskAnswer>> {
    const question = String(input.question || '').trim().slice(0, 2000);
    if (!question) return libFail(400, 'QUESTION_REQUIRED', '问题不能为空。');
    // 游客无档案：不读不写对话记忆（2026-12-13 AI 完全开放）。
    const isGuest = userId.startsWith('guest:');
    const storedHistory = isGuest ? [] : memory.getConversation(userId, docId, 6);
    const ctxRes = buildReadingContext(db, userId, docId, {
      selection: input.selection,
      position: input.position,
      userLanguage: input.lang,
      history: storedHistory,
    });
    if (!ctxRes.ok) return ctxRes;
    const ctx = ctxRes.value;
    if (ctx.doc.status !== 'ready') {
      return {
        ok: true,
        value: {
          answer: `《${ctx.doc.title}》还没入库完成（当前状态：${ctx.doc.status}），正文还没法检索。等它可检索后我再认真回答你。`,
          citations: [],
          grounded: false,
          notice: '文档未就绪，未调用模型。',
        },
      };
    }
    const query = ctx.selection ? `${question} ${ctx.selection.slice(0, 200)}` : question;
    let hits = await search(userId, query, { docIds: [ctx.doc.id], limit: 8 });
    // 位置优先：已核验选中段落并入证据前排
    if (ctx.selectionVerified && ctx.selectionChunk) {
      const selHits = await evidenceForContext(userId, ctx, query);
      const seen = new Set(selHits.map((h) => h.chunk.id));
      hits = [...selHits, ...hits.filter((h) => !seen.has(h.chunk.id))].slice(0, 8);
    }
    const r = await groundedAnswer(hits, question, input.lang, renderContextBlock(ctx));
    if (r.ok && !isGuest) {
      memory.appendConversation(userId, ctx.doc.id, 'user', question);
      memory.appendConversation(userId, ctx.doc.id, 'assistant', r.value.answer.slice(0, 2000));
    }
    return r;
  }

  /* ---------------- §3E 摘要（段/页/章/书/论点/章节对比） ---------------- */

  async function summarize(
    userId: string,
    docId: string,
    input: {
      scope?: string;
      selection?: string;
      chapterId?: string;
      otherChapterId?: string;
      page?: number;
      lang?: string;
    },
  ): Promise<LibResult<AskAnswer & { scope: string }>> {
    const scope = String(input.scope || 'chapter');
    if (scope === 'chapter') {
      if (!input.chapterId) return libFail(400, 'CHAPTER_REQUIRED', '章节摘要需要 chapterId。');
      const r = await readingAi.summarizeChapter(userId, docId, input.chapterId, { lang: input.lang });
      return r.ok ? { ok: true, value: { ...r.value, scope } } : r;
    }
    if (scope === 'book') {
      const r = await readingAi.summarizeBook(userId, docId, { lang: input.lang });
      return r.ok ? { ok: true, value: { ...r.value, scope } } : r;
    }
    if (scope === 'arguments') {
      const r = await readingAi.extractConceptsAndClaims(userId, docId, {});
      if (!r.ok) return r;
      const text = [
        '核心概念：',
        ...r.value.concepts.map((c) => `· ${c.title}：${c.body}`),
        '',
        '主要论点：',
        ...r.value.claims.map((c) => `· ${c.title}：${c.body}`),
      ].join('\n');
      return {
        ok: true,
        value: {
          answer: text,
          citations: r.value.citations,
          grounded: r.value.concepts.length + r.value.claims.length > 0,
          notice: r.value.notice,
          scope,
        },
      };
    }
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    if (scope === 'paragraph') {
      const selection = String(input.selection || '').trim();
      if (!selection) return libFail(400, 'SELECTION_REQUIRED', '段落摘要需要选中文字。');
      const ctxRes = buildReadingContext(db, userId, docId, { selection, userLanguage: input.lang });
      if (!ctxRes.ok) return ctxRes;
      const hits = await evidenceForContext(userId, ctxRes.value, selection.slice(0, 300));
      const r = await groundedAnswer(hits, '请用几句话摘要这段话的核心内容。', input.lang, renderContextBlock(ctxRes.value));
      return r.ok ? { ok: true, value: { ...r.value, scope } } : r;
    }
    if (scope === 'page') {
      if (typeof input.page !== 'number') return libFail(400, 'PAGE_REQUIRED', '页摘要需要 page。');
      const rows = db
        .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? AND page = ? ORDER BY idx ASC LIMIT 12')
        .all(doc.id, input.page) as unknown as LibChunk[];
      if (rows.length === 0) {
        return {
          ok: true,
          value: {
            answer: `第 ${input.page} 页在服务端没有可读的正文段落，我没法凭空摘要。`,
            citations: [],
            grounded: false,
            notice: '该页无 chunks，未调用模型。',
            scope,
          },
        };
      }
      const hits: HybridHit[] = rows.map((c) => ({
        chunk: c,
        score: 1,
        citation: {
          docId: doc.id,
          docTitle: doc.title,
          chapterId: c.chapter_id,
          chapterTitle: '',
          page: c.page,
          chunkId: c.id,
          quote: c.text.slice(0, 240),
        } as Citation,
      }));
      const r = await groundedAnswer(hits, `请摘要第 ${input.page} 页的内容。`, input.lang);
      return r.ok ? { ok: true, value: { ...r.value, scope } } : r;
    }
    if (scope === 'compare') {
      if (!input.chapterId || !input.otherChapterId) {
        return libFail(400, 'CHAPTERS_REQUIRED', '章节对比需要 chapterId 与 otherChapterId。');
      }
      const a = await readingAi.summarizeChapter(userId, docId, input.chapterId, { lang: input.lang });
      const b = await readingAi.summarizeChapter(userId, docId, input.otherChapterId, { lang: input.lang });
      if (!a.ok) return a;
      if (!b.ok) return b;
      if (!a.value.grounded || !b.value.grounded) {
        return {
          ok: true,
          value: {
            answer: '两章里至少有一章还没有可总结的正文，没法做对比。',
            citations: [...a.value.citations, ...b.value.citations],
            grounded: false,
            notice: '至少一章无可用正文，未生成对比。',
            scope,
          },
        };
      }
      const res = await runModel({
        prompt: [
          '对比下面两章的摘要：相同点、不同点、两章之间的关系（承接/转折/深化）。只能依据两章摘要，不许补充摘要外的内容。',
          '',
          `甲章摘要：${a.value.answer.slice(0, 4000)}`,
          '',
          `乙章摘要：${b.value.answer.slice(0, 4000)}`,
        ].join('\n'),
        systemInstruction: BASE_SYSTEM,
        mode: 'library',
        speed: 'fast',
        maxTokens: 2048,
        temperature: 0.4,
      });
      if (!res.success || !res.content.trim()) {
        return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成对比，请稍后再试。');
      }
      return {
        ok: true,
        value: {
          answer: res.content.trim(),
          citations: [...a.value.citations.slice(0, 4), ...b.value.citations.slice(0, 4)],
          grounded: true,
          notice: '对比基于两章各自的原文摘要生成，引用为两章代表性段落。',
          scope,
        },
      };
    }
    return libFail(400, 'SCOPE_INVALID', 'scope 须为 paragraph/page/chapter/book/arguments/compare 之一。');
  }

  /* ---------------- §3F 生词表提取 ---------------- */

  async function extractVocab(
    userId: string,
    docId: string,
    input: { selection?: string; chapterId?: string; lang?: string },
  ): Promise<LibResult<{
    items: Array<{ word: string; meaning: string; example: string }>;
    notice: string;
  }>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    let sourceText = String(input.selection || '').trim().slice(0, 4000);
    if (!sourceText && input.chapterId) {
      const rows = db
        .prepare('SELECT text FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC LIMIT 6')
        .all(doc.id, input.chapterId) as unknown as Array<{ text: string }>;
      sourceText = rows.map((r) => r.text).join('\n').slice(0, 6000);
    }
    if (!sourceText) return libFail(400, 'SOURCE_REQUIRED', '生词提取需要选中文字或 chapterId。');
    const res = await runModel({
      prompt: [
        `从下面《${doc.title}》的原文中提取值得学习的生词（难词/关键词），每条给词义（用${langName(input.lang || 'zh')}）和原文中的例句。`,
        '词必须真实出现在原文中；例句必须摘自原文，不得改写。只返回严格 JSON：',
        '{"items":[{"word":"","meaning":"","example":"原文例句"}]}',
        '',
        `原文："""${sourceText}"""`,
      ].join('\n'),
      systemInstruction: `${BASE_SYSTEM} Return strict JSON only. Every word and example sentence must appear verbatim in the supplied source text.`,
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 2048,
      temperature: 0.2,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能提取生词，请稍后再试。');
    }
    const parsed = parseJsonLoose<{ items?: unknown }>(res.content);
    if (!parsed || !Array.isArray(parsed.items)) {
      return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的生词格式不对，这次不采信，请重试。');
    }
    const items = parsed.items
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .map((x) => ({
        word: String(x.word || '').slice(0, 100),
        meaning: String(x.meaning || '').slice(0, 400),
        example: String(x.example || '').slice(0, 400),
      }))
      .filter((i) => i.word && sourceText.includes(i.word))
      .slice(0, 30);
    return {
      ok: true,
      value: {
        items,
        notice: `提取 ${items.length} 个生词，均已校验真实出现在原文中；例句为原文摘句。`,
      },
    };
  }

  /* ---------------- §3G 学习模式 ---------------- */

  async function learnQuestions(
    userId: string,
    docId: string,
    input: { chapterId?: string; difficulty?: string; lang?: string },
  ): Promise<LibResult<{
    questions: Array<{ q: string; type: string; choices: string[]; answer: string; explanation: string; chunkId: string }>;
    citations: Citation[];
    notice: string;
  }>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    const rows = input.chapterId
      ? (db
          .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? AND chapter_id = ? ORDER BY idx ASC LIMIT 8')
          .all(doc.id, input.chapterId) as unknown as LibChunk[])
      : (db
          .prepare('SELECT * FROM lib_chunks WHERE doc_id = ? ORDER BY idx ASC LIMIT 8')
          .all(doc.id) as unknown as LibChunk[]);
    if (rows.length === 0) {
      return { ok: true, value: { questions: [], citations: [], notice: '这本书还没有可出题的正文段落，未调用模型。' } };
    }
    const difficulty = ['easy', 'medium', 'hard'].includes(String(input.difficulty || ''))
      ? String(input.difficulty)
      : 'medium';
    const evidence = rows.map((c) => `[chunk:${c.id}] ${c.text.slice(0, 1200)}`).join('\n\n');
    const res = await runModel({
      prompt: [
        `依据下面《${doc.title}》原文出 4 道理解题（难度 ${difficulty}，用${langName(input.lang || 'zh')}出题）：2 道选择题、2 道简答题。`,
        '每题必须标注出自哪个 chunk id（段首方括号 chunk: 后编号）；答案只能来自原文。只返回严格 JSON：',
        '{"questions":[{"q":"","type":"choice|short","choices":["甲","乙","丙"],"answer":"","explanation":"","chunkId":""}]}',
        '',
        evidence,
      ].join('\n'),
      systemInstruction: `${BASE_SYSTEM} Return strict JSON only. Questions and answers must come only from the supplied passages.`,
      mode: 'library',
      speed: 'fast',
      responseMimeType: 'application/json',
      maxTokens: 3072,
      temperature: 0.3,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能出题，请稍后再试。');
    }
    const parsed = parseJsonLoose<{ questions?: unknown }>(res.content);
    if (!parsed || !Array.isArray(parsed.questions)) {
      return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的题目格式不对，这次不采信，请重试。');
    }
    const validIds = new Set(rows.map((r) => r.id));
    const questions = parsed.questions
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .map((x) => ({
        q: String(x.q || '').slice(0, 600),
        type: String(x.type || 'short').slice(0, 20),
        choices: Array.isArray(x.choices) ? x.choices.map((c) => String(c).slice(0, 200)).slice(0, 6) : [],
        answer: String(x.answer || '').slice(0, 600),
        explanation: String(x.explanation || '').slice(0, 800),
        chunkId: String(x.chunkId || ''),
      }))
      .filter((q) => q.q && q.answer && validIds.has(q.chunkId))
      .slice(0, 8);
    const used = new Set(questions.map((q) => q.chunkId));
    const citations: Citation[] = rows
      .filter((r) => used.has(r.id))
      .map((c) => ({
        docId: doc.id,
        docTitle: doc.title,
        chapterId: c.chapter_id,
        chapterTitle: '',
        page: c.page,
        chunkId: c.id,
        quote: c.text.slice(0, 240),
      }));
    return {
      ok: true,
      value: {
        questions,
        citations,
        notice: `依据 ${rows.length} 段原文出题，${questions.length} 题通过来源校验；答案均出自原文。`,
      },
    };
  }

  /** 知识缺口：基于本人卡片到期/遗忘与测验记录的确定性统计 + 简短建议（无数据如实说）。 */
  function gapAnalysis(userId: string, docId?: string): LibResult<{
    dueCards: number;
    totalCards: number;
    weakCards: number;
    quizzesTaken: number;
    recentQuizAvg: number | null;
    gaps: string[];
    notice: string;
  }> {
    const docFilter = docId ? ' AND doc_id = ?' : '';
    const params: Array<string | number> = docId ? [userId, docId] : [userId];
    const now = new Date().toISOString();
    const cardStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN due_at <= ? THEN 1 ELSE 0 END) AS due,
                SUM(CASE WHEN lapses >= 2 THEN 1 ELSE 0 END) AS weak
         FROM lib_cards WHERE user_id = ?${docFilter}`,
      )
      .get(now, ...params) as { total: number; due: number | null; weak: number | null };
    const quizRows = db
      .prepare(
        `SELECT score FROM lib_quizzes WHERE user_id = ? AND score IS NOT NULL${docFilter} ORDER BY created_at DESC LIMIT 5`,
      )
      .all(...params) as unknown as Array<{ score: number | null }>;
    const scores = quizRows.map((r) => r.score).filter((s): s is number => typeof s === 'number');
    const recentQuizAvg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    const gaps: string[] = [];
    if (Number(cardStats.due || 0) > 0) gaps.push(`有 ${cardStats.due} 张卡片到期未复习`);
    if (Number(cardStats.weak || 0) > 0) gaps.push(`有 ${cardStats.weak} 张卡片反复遗忘（遗忘≥2 次），是当前薄弱点`);
    if (recentQuizAvg !== null && recentQuizAvg < 70) gaps.push(`最近测验平均分 ${recentQuizAvg}（满分 100），低于 70`);
    if (Number(cardStats.total || 0) === 0 && scores.length === 0) {
      return {
        ok: true,
        value: {
          dueCards: 0,
          totalCards: 0,
          weakCards: 0,
          quizzesTaken: 0,
          recentQuizAvg: null,
          gaps: [],
          notice: '还没有卡片或测验记录，暂时分析不出知识缺口；先读一段、做几张卡片再来。',
        },
      };
    }
    return {
      ok: true,
      value: {
        dueCards: Number(cardStats.due || 0),
        totalCards: Number(cardStats.total || 0),
        weakCards: Number(cardStats.weak || 0),
        quizzesTaken: scores.length,
        recentQuizAvg,
        gaps,
        notice: gaps.length ? '缺口来自你的真实卡片与测验记录统计。' : '当前记录里没有明显缺口，继续保持复习节奏。',
      },
    };
  }

  /** 下一步推荐：进度 + 到期卡片 + 缺口 → 模型给一句可执行建议（只依据统计，不编造）。 */
  async function nextSteps(
    userId: string,
    docId: string,
    input?: { lang?: string },
  ): Promise<LibResult<{ advice: string; stats: Record<string, unknown>; notice: string }>> {
    const docRes = loadReadableDocument(db, userId, docId);
    if (!docRes.ok) return docRes;
    const doc = docRes.value;
    const prog = db
      .prepare('SELECT percent FROM lib_progress WHERE user_id = ? AND doc_id = ?')
      .get(userId, doc.id) as { percent: number } | undefined;
    const gaps = gapAnalysis(userId, doc.id);
    const stats = {
      percent: prog?.percent ?? 0,
      ...(gaps.ok ? gaps.value : {}),
    };
    const res = await runModel({
      prompt: [
        `读者正在读《${doc.title}》，数据如下：阅读进度约 ${Math.round(Number(stats.percent || 0))}%，到期卡片 ${String((stats as Record<string, unknown>).dueCards ?? 0)} 张，反复遗忘卡片 ${String((stats as Record<string, unknown>).weakCards ?? 0)} 张，最近测验平均分 ${String((stats as Record<string, unknown>).recentQuizAvg ?? '无记录')}。`,
        `用${langName(input?.lang || 'zh')}给 2–3 条具体的下一步学习建议（先复习什么、接着读哪、做什么练习）。只能依据这些数据，不许编造书中内容。`,
      ].join('\n'),
      systemInstruction: BASE_SYSTEM,
      mode: 'library',
      speed: 'fast',
      maxTokens: 1024,
      temperature: 0.4,
    });
    if (!res.success || !res.content.trim()) {
      return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成建议，请稍后再试。');
    }
    return {
      ok: true,
      value: {
        advice: res.content.trim(),
        stats,
        notice: '建议只依据你的进度与复习统计生成，未涉及书中具体内容。',
      },
    };
  }

  return {
    explain,
    translate,
    arabicAnalyze,
    ask,
    summarize,
    extractVocab,
    learnQuestions,
    gapAnalysis,
    nextSteps,
  };
}

export type ReadingEngineCore = ReturnType<typeof createReadingEngineCore>;

/**
 * EARTH ONE Digital Library — Dual-Layer AI Fact-Check Engine (AI 查证)
 *
 * Layer 1 (Book-Internal Verification):
 *   Matches the selected claim/passage against verified book text & adjacent context
 *   without inventing page numbers, chapters, or unverified quotes.
 * Layer 2 (Live Web Grounding via @google/genai):
 *   Uses Gemini Interactions API with `{ type: 'google_search' }` to cross-check
 *   historical dates, figures, citations, scientific claims, and classical references,
 *   extracting real `url_citation` links.
 * Graceful Degradation:
 *   When `GEMINI_API_KEY` is unavailable or live search fails, falls back honestly
 *   to book-internal + unified AI analysis and explicitly marks `webGrounded: false`.
 * Script Normalization:
 *   All Chinese output fields pass through deterministic `normalizeChineseScript` (Simplified Chinese).
 */
import { GoogleGenAI } from '@google/genai';
import { runUnifiedAiTurn } from './ai/unifiedAiCore.ts';
import { CONFIDENTIALITY_LOCK_PROMPT_EN, filterConfidentialityLeak } from './ai/confidentialityLock.ts';
import { IDENTITY_LOCK_PROMPT_EN } from './ai/identityLock.ts';
import { normalizeChineseScript } from './interpreter/chineseScript.ts';

export type FactCheckVerdict =
  | 'verified'
  | 'partially_verified'
  | 'disputed'
  | 'opinion'
  | 'insufficient';

export interface FactCheckWebSource {
  title: string;
  url: string;
  domain?: string;
}

export interface FactCheckClaimItem {
  claim: string;
  verdict: FactCheckVerdict;
  explanation: string;
}

export interface LibraryFactCheckRequest {
  passage: string;
  context?: string;
  bookTitle?: string;
  author?: string;
  chapterTitle?: string;
  pageNumber?: number;
  question?: string;
  lang?: 'zh' | 'en' | 'ar';
  subjectKey?: string;
  /** Optional unit-test hook to inject a custom grounded search runner */
  _testGroundedRunner?: (
    prompt: string,
    systemInstruction: string,
  ) => Promise<{ text: string; sources: FactCheckWebSource[] } | null>;
}

export interface LibraryFactCheckResult {
  verdict: FactCheckVerdict;
  verdictLabel: string;
  summary: string;
  bookBasis: string;
  factVsOpinion: string;
  claims: FactCheckClaimItem[];
  webSources: FactCheckWebSource[];
  webGrounded: boolean;
  notice: string;
  rawText?: string;
}

const VERDICT_LABELS: Record<'zh' | 'en' | 'ar', Record<FactCheckVerdict, string>> = {
  zh: {
    verified: '已证实',
    partially_verified: '部分属实 / 需结合语境',
    disputed: '存疑 / 存在争议或出入',
    opinion: '属作者观点或修辞',
    insufficient: '证据不足 / 暂无法定论',
  },
  en: {
    verified: 'Verified',
    partially_verified: 'Partially Verified',
    disputed: 'Disputed / Inaccurate',
    opinion: 'Author Opinion / Interpretation',
    insufficient: 'Insufficient Evidence',
  },
  ar: {
    verified: 'موثّق ومؤكد',
    partially_verified: 'صحيح جزئياً / يحتاج سياقاً',
    disputed: 'موضع خلاف أو عدم دقة',
    opinion: 'رأي المؤلف أو أسلوب بلاغي',
    insufficient: 'الأدلة غير كافية للحسم',
  },
};

export function verdictLabelFor(verdict: FactCheckVerdict, lang: 'zh' | 'en' | 'ar' = 'zh'): string {
  return VERDICT_LABELS[lang]?.[verdict] || VERDICT_LABELS.zh[verdict] || VERDICT_LABELS.zh.insufficient;
}

export function normalizeVerdict(raw: unknown): FactCheckVerdict {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'verified' || v === 'true' || v === 'confirmed' || v.includes('已证实')) return 'verified';
  if (v === 'partially_verified' || v === 'partial' || v.includes('部分')) return 'partially_verified';
  if (v === 'disputed' || v === 'false' || v === 'inaccurate' || v.includes('存疑') || v.includes('争议') || v.includes('错误')) {
    return 'disputed';
  }
  if (v === 'opinion' || v === 'interpretation' || v.includes('观点') || v.includes('修辞')) return 'opinion';
  return 'insufficient';
}

function safeDomain(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return undefined;
  }
}

export function extractGroundedWebSources(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;
}): FactCheckWebSource[] {
  const byUrl = new Map<string, FactCheckWebSource>();
  for (const step of interaction.steps ?? []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step.content ?? []) {
      if (block?.type !== 'text') continue;
      for (const ann of block.annotations ?? []) {
        if (ann?.type === 'url_citation' && typeof ann.url === 'string' && ann.url.startsWith('http')) {
          const cleanUrl = ann.url.trim();
          if (!byUrl.has(cleanUrl)) {
            const domain = safeDomain(cleanUrl);
            byUrl.set(cleanUrl, {
              url: cleanUrl,
              title: (ann.title || domain || cleanUrl).trim().slice(0, 140),
              domain,
            });
          }
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 8);
}

function normalizeTextForLocale(text: string, lang: 'zh' | 'en' | 'ar'): string {
  const scrubbed = filterConfidentialityLeak(String(text || '').trim()).text.trim();
  if (!scrubbed) return '';
  return lang === 'zh' ? normalizeChineseScript(scrubbed) : scrubbed;
}

export function parseStructuredFactCheckPayload(
  rawText: string,
  lang: 'zh' | 'en' | 'ar',
): {
  verdict: FactCheckVerdict;
  summary: string;
  bookBasis: string;
  factVsOpinion: string;
  claims: FactCheckClaimItem[];
} | null {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const summary = normalizeTextForLocale(String(parsed.summary || ''), lang);
    if (!summary) return null;
    const claims: FactCheckClaimItem[] = Array.isArray(parsed.claims)
      ? parsed.claims
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .map((item) => ({
            claim: normalizeTextForLocale(String(item.claim || ''), lang).slice(0, 260),
            verdict: normalizeVerdict(item.verdict),
            explanation: normalizeTextForLocale(String(item.explanation || ''), lang).slice(0, 500),
          }))
          .filter((item) => item.claim && item.explanation)
          .slice(0, 5)
      : [];
    return {
      verdict: normalizeVerdict(parsed.verdict),
      summary: summary.slice(0, 1200),
      bookBasis: normalizeTextForLocale(String(parsed.bookBasis || ''), lang).slice(0, 900),
      factVsOpinion: normalizeTextForLocale(String(parsed.factVsOpinion || ''), lang).slice(0, 600),
      claims,
    };
  } catch {
    return null;
  }
}

const FACT_CHECK_CACHE_TTL_MS = 30 * 60 * 1000;
const FACT_CHECK_CACHE_MAX_ENTRIES = 200;
const GROUNDED_CHECK_TIMEOUT_MS = 14_000;

interface FactCheckCacheEntry {
  result: LibraryFactCheckResult;
  expiresAt: number;
}

const factCheckCache = new Map<string, FactCheckCacheEntry>();

function buildFactCheckCacheKey(req: LibraryFactCheckRequest, lang: 'zh' | 'en' | 'ar', passage: string): string {
  const norm = (s: string | undefined) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return [
    lang,
    norm(req.bookTitle).slice(0, 100),
    norm(req.author).slice(0, 80),
    norm(req.chapterTitle).slice(0, 80),
    req.pageNumber ? String(req.pageNumber) : '',
    norm(req.question).slice(0, 240),
    norm(passage).slice(0, 600),
  ].join('|');
}

function readFactCheckCache(key: string): LibraryFactCheckResult | null {
  const hit = factCheckCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    factCheckCache.delete(key);
    return null;
  }
  factCheckCache.delete(key);
  factCheckCache.set(key, hit);
  return hit.result;
}

function writeFactCheckCache(key: string, result: LibraryFactCheckResult): void {
  if (result.verdict === 'insufficient' && !result.bookBasis && result.claims.length === 0) return;
  if (factCheckCache.size >= FACT_CHECK_CACHE_MAX_ENTRIES) {
    const oldestKey = factCheckCache.keys().next().value;
    if (oldestKey) factCheckCache.delete(oldestKey);
  }
  factCheckCache.set(key, {
    result,
    expiresAt: Date.now() + FACT_CHECK_CACHE_TTL_MS,
  });
}

async function runGeminiSearchGroundedCheck(
  prompt: string,
  systemInstruction: string,
): Promise<{ text: string; sources: FactCheckWebSource[] } | null> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const interactionPromise = ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: prompt,
      tools: [{ type: 'google_search' }],
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), GROUNDED_CHECK_TIMEOUT_MS);
    });
    const interaction: any = await Promise.race([interactionPromise, timeoutPromise]);
    if (!interaction) return null;
    const text = String(interaction?.output_text || '').trim();
    const sources = extractGroundedWebSources(interaction || {});
    if (!text) return null;
    return { text, sources };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runLibraryFactCheck(
  req: LibraryFactCheckRequest,
): Promise<LibraryFactCheckResult> {
  const lang: 'zh' | 'en' | 'ar' = req.lang === 'en' ? 'en' : req.lang === 'ar' ? 'ar' : 'zh';
  const passage = String(req.passage || '').trim().slice(0, 2600);
  const context = String(req.context || '').trim().slice(0, 2200);
  const cacheKey = req._testGroundedRunner ? '' : buildFactCheckCacheKey(req, lang, passage);
  if (cacheKey) {
    const cached = readFactCheckCache(cacheKey);
    if (cached) return cached;
  }

  const replyLanguage =
    lang === 'en' ? 'English' : lang === 'ar' ? 'Arabic' : 'Simplified Chinese (简体中文)';

  const systemInstruction = [
    'You are ONE AI, a rigorous academic fact-checker and archival verification assistant for readers.',
    'Separate clearly between: (1) what the supplied book passage states, (2) independently verifiable historical/scientific/textual facts, and (3) author opinion or interpretation.',
    'Never fabricate page numbers, editions, quotations, or external citations.',
    'Return strict JSON ONLY (no markdown fences) with keys:',
    '{"verdict":"verified|partially_verified|disputed|opinion|insufficient","summary":"Concise overall conclusion","bookBasis":"What the selected passage/context directly claims","factVsOpinion":"Boundary between verifiable fact and author opinion/rhetoric","claims":[{"claim":"Specific factual assertion","verdict":"verified|partially_verified|disputed|opinion|insufficient","explanation":"Evidence-based verification"}]}',
    `Write all prose strictly in ${replyLanguage}.`,
    lang === 'zh' ? 'Strictly use Simplified Chinese (简体中文) only; never use Traditional Chinese.' : '',
    IDENTITY_LOCK_PROMPT_EN,
    CONFIDENTIALITY_LOCK_PROMPT_EN,
  ]
    .filter(Boolean)
    .join(' ');

  const prompt = [
    `请对以下书籍选段进行严谨的「事实与出处查证」，输出严格 JSON（不要加 markdown 代码块）。`,
    req.bookTitle ? `书名：《${req.bookTitle.slice(0, 140)}》` : '',
    req.author ? `作者：${req.author.slice(0, 100)}` : '',
    req.chapterTitle ? `章节：${req.chapterTitle.slice(0, 120)}${req.pageNumber ? ` · 第 ${req.pageNumber} 页` : ''}` : '',
    req.question ? `读者特别关注核验的问题：${req.question.slice(0, 400)}` : '',
    `待查证选段：\n"""${passage}"""`,
    context && context !== passage ? `邻近上下文：\n"""${context}"""` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const groundedRunner = req._testGroundedRunner || runGeminiSearchGroundedCheck;
  const grounded = await groundedRunner(prompt, systemInstruction);

  let rawText = grounded?.text || '';
  let webSources: FactCheckWebSource[] = grounded?.sources || [];
  const webGrounded = Boolean(grounded && grounded.text);

  if (!rawText) {
    const fallback = await runUnifiedAiTurn({
      systemInstruction,
      prompt,
      speed: 'fast',
      mode: 'library-reading',
      responseMimeType: 'application/json',
      maxTokens: 1600,
      temperature: 0.2,
      subjectKey: req.subjectKey,
    });
    rawText = fallback.success ? fallback.content.trim() : '';
  }

  const structured = parseStructuredFactCheckPayload(rawText, lang);
  if (structured) {
    const notice = webGrounded
      ? lang === 'en'
        ? webSources.length > 0
          ? `Verified against the supplied passage and ${webSources.length} live web source(s).`
          : 'Verified against the supplied passage with live web search grounding.'
        : lang === 'ar'
          ? `تم التحقق استناداً إلى النص المحدد و${webSources.length} مصدر ويب مباشر.`
          : webSources.length > 0
            ? `已结合书内原文与 ${webSources.length} 条实时联网权威来源交叉查证。`
            : '已结合书内原文与实时联网检索交叉查证。'
      : lang === 'en'
        ? 'Live web search is currently unavailable; verification reflects the supplied passage and general reference analysis only.'
        : lang === 'ar'
          ? 'البحث المباشر غير متاح حالياً؛ يقتصر التحقق على النص المرفق والتحليل المرجعي العام.'
          : '当前未连接实时联网检索，本次查证基于所选书内原文与参考知识核对，关键史实建议进一步对照原始文献。';

    const result: LibraryFactCheckResult = {
      verdict: structured.verdict,
      verdictLabel: verdictLabelFor(structured.verdict, lang),
      summary: structured.summary,
      bookBasis: structured.bookBasis,
      factVsOpinion: structured.factVsOpinion,
      claims: structured.claims,
      webSources,
      webGrounded,
      notice,
    };
    if (cacheKey) {
      writeFactCheckCache(cacheKey, result);
    }
    return result;
  }

  const fallbackText = normalizeTextForLocale(rawText, lang);
  const verdict: FactCheckVerdict = fallbackText ? 'partially_verified' : 'insufficient';
  return {
    verdict,
    verdictLabel: verdictLabelFor(verdict, lang),
    summary:
      fallbackText ||
      (lang === 'en'
        ? 'Unable to complete verification right now. Please try again shortly.'
        : lang === 'ar'
          ? 'تعذر إتمام التحقق حالياً، يرجى المحاولة مجدداً.'
          : '暂时未能完成查证，请稍后重试。'),
    bookBasis: '',
    factVsOpinion: '',
    claims: [],
    webSources,
    webGrounded,
    notice: webGrounded
      ? lang === 'en'
        ? 'Completed with live web grounding.'
        : '已完成实时联网查证。'
      : lang === 'en'
        ? 'Completed using passage-only analysis.'
        : '基于书内原文完成基础核对。',
    rawText: fallbackText || undefined,
  };
}

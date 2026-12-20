import { createHash } from 'node:crypto';
import { aiGateway } from './aiGateway.ts';
import { analyzeDialectAndBuildParallel, transliterateArabicBasic } from './dialectLexicon.ts';

export type RegisterMode = 'natural' | 'formal' | 'colloquial';
export type TranslationEngineName = 'llm' | 'google' | 'mymemory' | 'cache';

export interface GlossaryEntry {
  sourceTerm: string;
  targetTerm: string;
  note?: string;
}

export interface DialectOptionMeta {
  code: string;
  baseLang: string;
  labelZh: string;
  labelEn: string;
  speechLocale: string;
  instruction: string;
}

export const DIALECT_PROFILES: DialectOptionMeta[] = [
  {
    code: 'auto',
    baseLang: 'Auto',
    labelZh: '自动识别语言/方言',
    labelEn: 'Auto Detect',
    speechLocale: 'en-US',
    instruction: 'Automatically detect the exact source language and regional dialect (e.g. Levantine, Egyptian, Gulf, Maghrebi, Cantonese, Mandarin, Kansai, etc.).'
  },
  {
    code: 'ar-levant',
    baseLang: 'Arabic',
    labelZh: '阿拉伯语 · 黎凡特/约旦方言',
    labelEn: 'Arabic · Levantine / Jordanian',
    speechLocale: 'ar-JO',
    instruction: 'Levantine / Jordanian spoken Arabic (اللهجة الشامية / الأردنية, e.g., شو، هسا، بدي، يلا، كيفك). Preserve natural Amman / Beirut / Damascus cadence.'
  },
  {
    code: 'ar-msa',
    baseLang: 'Arabic',
    labelZh: '阿拉伯语 · 现代标准语 (فصحى)',
    labelEn: 'Arabic · Modern Standard (MSA)',
    speechLocale: 'ar-SA',
    instruction: 'Modern Standard Arabic (العربية الفصحى المعاصرة) with full diacritics (التشكيل الكامل) on tricky words for clear pronunciation.'
  },
  {
    code: 'ar-egypt',
    baseLang: 'Arabic',
    labelZh: '阿拉伯语 · 埃及方言 (مصري)',
    labelEn: 'Arabic · Egyptian',
    speechLocale: 'ar-EG',
    instruction: 'Egyptian colloquial Arabic (العامية المصرية, e.g., إزيك، عايز، دلوقتي، كده).'
  },
  {
    code: 'ar-gulf',
    baseLang: 'Arabic',
    labelZh: '阿拉伯语 · 海湾方言 (خليجي)',
    labelEn: 'Arabic · Gulf (Khaleeji)',
    speechLocale: 'ar-AE',
    instruction: 'Gulf Khaleeji Arabic (اللهجة الخليجية, e.g., شلونك، أبي، الحين، وايد).'
  },
  {
    code: 'ar-maghreb',
    baseLang: 'Arabic',
    labelZh: '阿拉伯语 · 马格里布/北非方言',
    labelEn: 'Arabic · Maghrebi (Darija)',
    speechLocale: 'ar-MA',
    instruction: 'Maghrebi / North African Arabic (الدارجة المغاربية, recognizing French/Amazigh loan expressions and Darija idioms).'
  },
  {
    code: 'zh-cn',
    baseLang: 'Chinese',
    labelZh: '中文 · 普通话',
    labelEn: 'Chinese · Mandarin',
    speechLocale: 'zh-CN',
    instruction: 'Natural Simplified Mandarin Chinese with clear contemporary phrasing.'
  },
  {
    code: 'zh-yue',
    baseLang: 'Chinese',
    labelZh: '中文 · 粤语口语',
    labelEn: 'Chinese · Cantonese',
    speechLocale: 'zh-HK',
    instruction: 'Authentic Hong Kong / Guangdong Cantonese phrasing (e.g., 唔该、系咪、点解、嘢) when targeting Cantonese.'
  },
  {
    code: 'en-us',
    baseLang: 'English',
    labelZh: '英语 · 自然通用',
    labelEn: 'English · Natural International',
    speechLocale: 'en-US',
    instruction: 'Clear, idiomatic modern English.'
  },
  {
    code: 'ja-polite',
    baseLang: 'Japanese',
    labelZh: '日语 · 礼貌敬语 (です/ます)',
    labelEn: 'Japanese · Polite (Desu/Masu)',
    speechLocale: 'ja-JP',
    instruction: 'Natural Japanese in polite です/ます form appropriate for daily polite conversation and travel.'
  },
  {
    code: 'ja-casual',
    baseLang: 'Japanese',
    labelZh: '日语 · 朋友口语 / 关西腔感知',
    labelEn: 'Japanese · Casual / Colloquial',
    speechLocale: 'ja-JP',
    instruction: 'Casual conversational Japanese (タメ口) suitable for friends, preserving any regional nuance.'
  },
  {
    code: 'es',
    baseLang: 'Spanish',
    labelZh: '西班牙语',
    labelEn: 'Spanish',
    speechLocale: 'es-ES',
    instruction: 'Natural conversational Spanish.'
  },
  {
    code: 'fr',
    baseLang: 'French',
    labelZh: '法语',
    labelEn: 'French',
    speechLocale: 'fr-FR',
    instruction: 'Natural conversational French (distinguishing tu/vous appropriately).'
  },
  {
    code: 'ru',
    baseLang: 'Russian',
    labelZh: '俄语',
    labelEn: 'Russian',
    speechLocale: 'ru-RU',
    instruction: 'Natural conversational Russian.'
  }
];

export interface TranslateInput {
  text: string;
  targetLang: string;
  sourceLang?: string;
  dialectProfile?: string;
  register?: RegisterMode;
  contextMessages?: Array<{ sender: string; text: string }>;
  explanationLang?: 'zh' | 'en' | 'ar';
  glossary?: GlossaryEntry[];
  signal?: AbortSignal;
}

export interface StructuredTranslationResult {
  success: boolean;
  translation: string;
  detectedSourceLang: string;
  detectedDialect?: string;
  standardEquivalent?: string;
  dialectVariant?: string;
  phonetic?: string;
  nuanceNote?: string;
  registerUsed: RegisterMode;
  engineUsed?: TranslationEngineName;
  latencyMs?: number;
  cached?: boolean;
  appliedGlossaryTerms?: string[];
  error?: string;
  code?: 'unconfigured' | 'upstream_error' | 'invalid_input';
}

export function normalizeRegister(raw: unknown): RegisterMode {
  return raw === 'formal' || raw === 'colloquial' ? raw : 'natural';
}

export interface StreamEventPayload {
  stage: 'partial' | 'final' | 'error';
  result: StructuredTranslationResult;
}

// ---------- Bounded LRU Cache + Circuit Breaker + In-Flight Deduplication ----------

const CACHE_MAX_ENTRIES = 500;
const CACHE_TTL_MS = 30 * 60 * 1000;
const translationCache = new Map<string, { expiresAt: number; value: StructuredTranslationResult }>();
const inFlightRequests = new Map<string, Promise<StructuredTranslationResult>>();

interface EngineHealth {
  failures: number;
  openUntil: number;
  avgLatencyMs: number;
}

const engineHealth: Record<'llm' | 'google' | 'mymemory', EngineHealth> = {
  llm: { failures: 0, openUntil: 0, avgLatencyMs: 900 },
  google: { failures: 0, openUntil: 0, avgLatencyMs: 260 },
  mymemory: { failures: 0, openUntil: 0, avgLatencyMs: 520 },
};

function isEngineOpen(name: 'llm' | 'google' | 'mymemory'): boolean {
  return engineHealth[name].openUntil > Date.now();
}

function recordEngineSuccess(name: 'llm' | 'google' | 'mymemory', ms: number): void {
  const h = engineHealth[name];
  h.failures = 0;
  h.openUntil = 0;
  h.avgLatencyMs = Math.round(h.avgLatencyMs * 0.7 + ms * 0.3);
}

function recordEngineFailure(name: 'llm' | 'google' | 'mymemory', tripImmediately = false): void {
  const h = engineHealth[name];
  h.failures += 1;
  if (tripImmediately || h.failures >= 2) {
    h.openUntil = Date.now() + 60_000; // 60s cooldown
  }
}

function cacheGet(key: string): StructuredTranslationResult | null {
  const hit = translationCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    translationCache.delete(key);
    return null;
  }
  // Refresh LRU order
  translationCache.delete(key);
  translationCache.set(key, hit);
  return hit.value;
}

function cacheSet(key: string, value: StructuredTranslationResult): void {
  if (!value.success || !value.translation) return;
  if (!translationCache.has(key) && translationCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest !== undefined) translationCache.delete(oldest);
  }
  translationCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
}

function sanitizeGlossary(entries?: GlossaryEntry[]): GlossaryEntry[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const out: GlossaryEntry[] = [];
  for (const raw of entries) {
    const sourceTerm = String(raw?.sourceTerm || '').trim().slice(0, 60);
    const targetTerm = String(raw?.targetTerm || '').trim().slice(0, 80);
    if (!sourceTerm || !targetTerm) continue;
    const dedupeKey = sourceTerm.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      sourceTerm,
      targetTerm,
      note: raw?.note ? String(raw.note).trim().slice(0, 80) : undefined,
    });
    if (out.length >= 50) break;
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lockGlossaryTerms(
  text: string,
  glossary: GlossaryEntry[]
): { maskedText: string; replacements: Array<{ token: string; sourceTerm: string; targetTerm: string }>; appliedTerms: string[] } {
  if (glossary.length === 0) {
    return { maskedText: text, replacements: [], appliedTerms: [] };
  }
  // Longest terms first to prevent partial substring shadowing
  const sorted = [...glossary].sort((a, b) => b.sourceTerm.length - a.sourceTerm.length);
  let maskedText = text;
  const replacements: Array<{ token: string; sourceTerm: string; targetTerm: string }> = [];
  const appliedTerms: string[] = [];

  for (const entry of sorted) {
    const isAscii = /^[\x20-\x7E]+$/.test(entry.sourceTerm);
    const pattern = new RegExp(
      isAscii ? `\\b${escapeRegExp(entry.sourceTerm)}\\b` : escapeRegExp(entry.sourceTerm),
      'gi'
    );
    if (pattern.test(maskedText)) {
      const token = `GLX${replacements.length}Z`;
      pattern.lastIndex = 0;
      maskedText = maskedText.replace(pattern, token);
      replacements.push({ token, sourceTerm: entry.sourceTerm, targetTerm: entry.targetTerm });
      appliedTerms.push(`${entry.sourceTerm} → ${entry.targetTerm}`);
    }
  }
  return { maskedText, replacements, appliedTerms };
}

function restoreGlossaryTerms(
  translated: string,
  replacements: Array<{ token: string; targetTerm: string }>
): string {
  let out = translated;
  for (const r of replacements) {
    const re = new RegExp(`\\s*${escapeRegExp(r.token)}\\s*`, 'gi');
    const needsSpace = /[\u0600-\u06FFa-zA-Z0-9]/.test(r.targetTerm);
    const padTarget = needsSpace ? ` ${r.targetTerm} ` : r.targetTerm;
    out = out.replace(re, padTarget);
  }
  return out
    .replace(/\s+([.,!?;:،؛؟])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildCacheKey(params: {
  text: string;
  sourceLang?: string;
  targetLang: string;
  dialectProfile?: string;
  register: RegisterMode;
  explanationLang: string;
  glossary: GlossaryEntry[];
}): string {
  const gHash = params.glossary.length
    ? createHash('sha1')
        .update(params.glossary.map(g => `${g.sourceTerm}=${g.targetTerm}`).join('|'))
        .digest('hex')
        .slice(0, 8)
    : 'none';
  return [
    params.text.trim().toLowerCase(),
    (params.sourceLang || 'auto').toLowerCase(),
    params.targetLang.toLowerCase(),
    (params.dialectProfile || '').toLowerCase(),
    params.register,
    params.explanationLang,
    gHash,
  ].join('::');
}

function getProfileMeta(code?: string): DialectOptionMeta | undefined {
  if (!code) return undefined;
  return DIALECT_PROFILES.find(p => p.code.toLowerCase() === code.toLowerCase());
}

function extractJsonObject(raw: string): Record<string, any> | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}

  const match = cleaned.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

const LANG_CODE_NAMES: Record<string, string> = {
  ar: 'Arabic',
  'zh-cn': 'Chinese (Simplified)',
  'zh-tw': 'Chinese (Traditional)',
  yue: 'Cantonese',
  en: 'English',
  ja: 'Japanese',
  es: 'Spanish',
  fr: 'French',
  ru: 'Russian',
  de: 'German',
  ko: 'Korean',
  pt: 'Portuguese',
  it: 'Italian',
  tr: 'Turkish',
};

function mapToTranslateCode(raw?: string, isSource = false): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'auto' || s.includes('auto detect') || s.includes('自动')) {
    return isSource ? 'auto' : 'en';
  }
  if (s === 'yue' || s.includes('cantonese') || s.includes('粤')) return 'yue';
  if (s.startsWith('zh-hk') || s.startsWith('zh-tw')) return 'zh-TW';
  if (s.startsWith('zh') || s.includes('chinese') || s.includes('mandarin') || s.includes('中文') || s.includes('普通话')) return 'zh-CN';
  if (s.startsWith('ar') || s.includes('arabic') || s.includes('阿拉伯') || s.includes('阿语') || s.includes('levant') || s.includes('jordan') || s.includes('egypt') || s.includes('gulf') || s.includes('maghreb') || s.includes('darija') || s.includes('msa')) return 'ar';
  if (s.startsWith('en') || s.includes('english') || s.includes('英语') || s.includes('英文')) return 'en';
  if (s.startsWith('ja') || s.includes('japanese') || s.includes('日语') || s.includes('日文')) return 'ja';
  if (s.startsWith('es') || s.includes('spanish') || s.includes('西语') || s.includes('西班牙')) return 'es';
  if (s.startsWith('fr') || s.includes('french') || s.includes('法语') || s.includes('法文')) return 'fr';
  if (s.startsWith('ru') || s.includes('russian') || s.includes('俄语') || s.includes('俄文')) return 'ru';
  if (s.startsWith('de') || s.includes('german') || s.includes('德语')) return 'de';
  if (s.startsWith('ko') || s.includes('korean') || s.includes('韩语')) return 'ko';
  if (s.startsWith('pt') || s.includes('portuguese') || s.includes('葡语') || s.includes('葡萄牙')) return 'pt';
  if (s.startsWith('it') || s.includes('italian') || s.includes('意语') || s.includes('意大利')) return 'it';
  if (s.startsWith('tr') || s.includes('turkish') || s.includes('土耳其')) return 'tr';
  return isSource ? 'auto' : 'en';
}

function guessScriptLang(text: string): string {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
  return 'en';
}

function formatDetectedLang(code?: string): string {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return '';
  return LANG_CODE_NAMES[c] || LANG_CODE_NAMES[c.split('-')[0]] || c.toUpperCase();
}

function combineAbortSignals(external?: AbortSignal, timeoutMs = 5000): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onAbort);
    },
  };
}

// ---------- Individual Provider Calls ----------

async function translateWithGooglePublic(
  text: string,
  sourceCode: string,
  targetCode: string,
  externalSignal?: AbortSignal
): Promise<{ translation: string; detectedSourceLang: string; phonetic: string } | null> {
  if (isEngineOpen('google')) return null;
  const started = Date.now();
  const { signal, cleanup } = combineAbortSignals(externalSignal, 4800);
  try {
    const sl = sourceCode || 'auto';
    const tl = targetCode === 'auto' ? 'en' : targetCode;
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&dt=rm&q=${encodeURIComponent(text.slice(0, 3000))}`;
    const resp = await fetch(url, {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
    });
    if (!resp.ok) {
      recordEngineFailure('google');
      return null;
    }
    const data = (await resp.json()) as any;
    if (!Array.isArray(data) || !Array.isArray(data[0])) {
      recordEngineFailure('google');
      return null;
    }

    const translatedParts: string[] = [];
    const phoneticParts: string[] = [];
    for (const seg of data[0]) {
      if (!Array.isArray(seg)) continue;
      if (typeof seg[0] === 'string' && seg[0]) {
        translatedParts.push(seg[0]);
      } else if (seg[0] === null && seg[1] === null && typeof seg[2] === 'string' && seg[2].trim()) {
        phoneticParts.push(seg[2].trim());
      }
    }
    const translation = translatedParts.join('').trim();
    if (!translation) {
      recordEngineFailure('google');
      return null;
    }

    recordEngineSuccess('google', Date.now() - started);
    const detectedRaw = typeof data[2] === 'string' ? data[2] : sl;
    return {
      translation,
      detectedSourceLang: formatDetectedLang(detectedRaw),
      phonetic: phoneticParts.join(' ').trim(),
    };
  } catch {
    if (!externalSignal?.aborted) recordEngineFailure('google');
    return null;
  } finally {
    cleanup();
  }
}

async function translateWithMyMemory(
  text: string,
  sourceCode: string,
  targetCode: string,
  externalSignal?: AbortSignal
): Promise<{ translation: string; detectedSourceLang: string } | null> {
  if (isEngineOpen('mymemory')) return null;
  const started = Date.now();
  const { signal, cleanup } = combineAbortSignals(externalSignal, 5500);
  try {
    const sl = sourceCode === 'auto' ? guessScriptLang(text) : sourceCode;
    const tl = targetCode === 'auto' ? 'en' : targetCode === 'yue' ? 'zh-TW' : targetCode;
    if (sl.toLowerCase() === tl.toLowerCase()) {
      return { translation: text, detectedSourceLang: formatDetectedLang(sl) };
    }
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 500))}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
    const resp = await fetch(url, {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) {
      recordEngineFailure('mymemory');
      return null;
    }
    const data = (await resp.json()) as any;
    const translated =
      typeof data?.responseData?.translatedText === 'string'
        ? data.responseData.translatedText.trim()
        : '';
    if (!translated || /MYMEMORY WARNING/i.test(translated)) {
      recordEngineFailure('mymemory');
      return null;
    }
    recordEngineSuccess('mymemory', Date.now() - started);
    return {
      translation: translated,
      detectedSourceLang: formatDetectedLang(sl),
    };
  } catch {
    if (!externalSignal?.aborted) recordEngineFailure('mymemory');
    return null;
  } finally {
    cleanup();
  }
}

async function translateWithLlm(params: {
  text: string;
  targetLang: string;
  sourceLang?: string;
  dialectProfile?: string;
  register: RegisterMode;
  contextMessages?: Array<{ sender: string; text: string }>;
  explanationLang: 'zh' | 'en' | 'ar';
  glossary: GlossaryEntry[];
}): Promise<StructuredTranslationResult | null> {
  if (isEngineOpen('llm')) return null;
  const started = Date.now();
  const targetProfile = getProfileMeta(params.dialectProfile) || getProfileMeta(params.targetLang);
  const sourceHint =
    params.sourceLang && params.sourceLang !== 'auto'
      ? `Source language hint: ${params.sourceLang}.`
      : 'Auto-detect source language and any regional dialect.';

  const registerGuide =
    params.register === 'formal'
      ? 'Use polite, respectful, formal/business register (for Arabic prefer MSA الفصحى with diacritics; for Japanese use です/ます/敬語; for French use vous).'
      : params.register === 'colloquial'
        ? 'Use warm, authentic spoken street/friend register (if target is Arabic and no regional dialect specified, include Jordanian/Levantine spoken phrasing).'
        : 'Use natural, warm conversational phrasing matching the speaker intent.';

  const targetGuide = targetProfile
    ? `${params.targetLang} (${targetProfile.instruction})`
    : params.targetLang;

  const contextBlock =
    Array.isArray(params.contextMessages) && params.contextMessages.length > 0
      ? `\nRecent conversation context for pronoun/idiom disambiguation (do NOT translate these lines, use only for context):\n${params.contextMessages
          .slice(-6)
          .map(c => `- ${c.sender}: ${String(c.text || '').slice(0, 160)}`)
          .join('\n')}`
      : '';

  const glossaryBlock =
    params.glossary.length > 0
      ? `\nPinned glossary (MUST use these exact target terms whenever the source term appears):\n${params.glossary
          .map(g => `- "${g.sourceTerm}" => "${g.targetTerm}"${g.note ? ` (${g.note})` : ''}`)
          .join('\n')}`
      : '';

  const noteLang =
    params.explanationLang === 'ar'
      ? 'Arabic'
      : params.explanationLang === 'en'
        ? 'English'
        : 'Simplified Chinese';

  const systemInstruction = [
    'You are a world-class simultaneous interpreter and comparative dialectologist (on par with Gemini Live, DeepL, and CAMeL Arabic dialect tools).',
    'NEVER invent facts or answer questions inside the text—ONLY translate and annotate.',
    'Return ONLY a single valid JSON object (no markdown fences, no commentary).'
  ].join(' ');

  const prompt = `Translate the source text into ${targetGuide}.
${sourceHint}
Register mode: ${params.register}. ${registerGuide}${contextBlock}${glossaryBlock}

Required JSON schema:
{
  "translation": "Direct natural translation in target language/dialect. For Arabic output include helpful Tashkeel diacritics on ambiguous words.",
  "detectedSourceLang": "Detected source language name (e.g. Arabic, Chinese, English, Japanese)",
  "detectedDialect": "Specific dialect/variety if noticeable (e.g. Levantine / Jordanian, Egyptian, Gulf, MSA, Cantonese, Mandarin, Kansai), or empty string if standard/unknown",
  "standardEquivalent": "IMPORTANT: If source OR target is a spoken dialect (Arabic Levantine/Egyptian/Gulf/Maghrebi, Cantonese, etc.), provide the Modern Standard Arabic (الفصحى بالتشكيل) or Standard Mandarin counterpart here. Empty string otherwise.",
  "dialectVariant": "If translating INTO Arabic, provide the complementary Levantine/Jordanian spoken version (when translation is MSA) OR MSA version (when translation is spoken dialect). Empty string otherwise.",
  "phonetic": "Pronunciation reading aid for the translation: Pinyin with tone marks for Chinese, Hiragana/Romaji for Japanese, or clear Latin phonetic transliteration for Arabic.",
  "nuanceNote": "At most 1 concise sentence in ${noteLang} explaining slang, dialect origin, or politeness choice if helpful; empty string if straightforward."
}

Source text to translate:
"""${params.text.slice(0, 3500)}"""`;

  try {
    const res = await Promise.race([
      aiGateway.generateContent(
        aiGateway.getChatModelId(),
        prompt,
        systemInstruction,
        undefined,
        undefined,
        760,
        {
          temperature: 0.2,
          mode: 'translate'
        }
      ),
      new Promise<{ success: false; errorMessage: string; unconfigured?: boolean }>((resolve) =>
        setTimeout(() => resolve({ success: false, errorMessage: 'LLM timeout' }), 6500)
      ),
    ]);

    if (!res.success || !res.content?.trim()) {
      const msg = String(res.errorMessage || '').toLowerCase();
      const unconfigured = msg.includes('unconfigured') || msg.includes('api key') || msg.includes('not configured') || msg.includes('503');
      recordEngineFailure('llm', unconfigured);
      return null;
    }

    const parsed = extractJsonObject(res.content);
    const ms = Date.now() - started;
    if (parsed && typeof parsed.translation === 'string' && parsed.translation.trim()) {
      recordEngineSuccess('llm', ms);
      const enrichment = analyzeDialectAndBuildParallel({
        sourceText: params.text,
        translatedText: parsed.translation.trim(),
        targetDialectCode: params.dialectProfile,
        register: params.register,
        explanationLang: params.explanationLang,
      });
      return {
        success: true,
        translation: parsed.translation.trim(),
        detectedSourceLang: typeof parsed.detectedSourceLang === 'string' ? parsed.detectedSourceLang.trim() : '',
        detectedDialect: (typeof parsed.detectedDialect === 'string' ? parsed.detectedDialect.trim() : '') || enrichment.detectedDialect || undefined,
        standardEquivalent: (typeof parsed.standardEquivalent === 'string' ? parsed.standardEquivalent.trim() : '') || enrichment.standardEquivalent || undefined,
        dialectVariant: (typeof parsed.dialectVariant === 'string' ? parsed.dialectVariant.trim() : '') || enrichment.dialectVariant || undefined,
        phonetic: (typeof parsed.phonetic === 'string' ? parsed.phonetic.trim() : '') || enrichment.phoneticFallback || undefined,
        nuanceNote: (typeof parsed.nuanceNote === 'string' ? parsed.nuanceNote.trim() : '') || enrichment.nuanceNote || undefined,
        registerUsed: params.register,
        engineUsed: 'llm',
        latencyMs: ms,
      };
    }

    const cleanedPlain = res.content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (cleanedPlain) {
      recordEngineSuccess('llm', ms);
      return {
        success: true,
        translation: cleanedPlain,
        detectedSourceLang: '',
        registerUsed: params.register,
        engineUsed: 'llm',
        latencyMs: ms,
      };
    }
    recordEngineFailure('llm');
    return null;
  } catch {
    recordEngineFailure('llm');
    return null;
  }
}

// Fast race between Google Public NMT and MyMemory fallback with deterministic glossary locking
async function raceFastPublicEngines(params: {
  text: string;
  srcCode: string;
  tgtCode: string;
  targetDialectCode?: string;
  register: RegisterMode;
  explanationLang: 'zh' | 'en' | 'ar';
  glossary: GlossaryEntry[];
  signal?: AbortSignal;
}): Promise<StructuredTranslationResult | null> {
  const started = Date.now();
  const { maskedText, replacements, appliedTerms } = lockGlossaryTerms(params.text, params.glossary);

  const googlePromise = translateWithGooglePublic(maskedText, params.srcCode, params.tgtCode, params.signal).then(
    r => (r ? { engine: 'google' as const, ...r } : null)
  );
  const myMemoryPromise = translateWithMyMemory(maskedText, params.srcCode, params.tgtCode, params.signal).then(
    r => (r ? { engine: 'mymemory' as const, phonetic: '', ...r } : null)
  );

  // Return first non-null result immediately (true multi-engine racing)
  const winner = await new Promise<{ engine: 'google' | 'mymemory'; translation: string; detectedSourceLang: string; phonetic: string } | null>((resolve) => {
    let settled = false;
    let remaining = 2;
    const handle = (res: { engine: 'google' | 'mymemory'; translation: string; detectedSourceLang: string; phonetic: string } | null) => {
      if (settled) return;
      if (res) {
        settled = true;
        resolve(res);
        return;
      }
      remaining -= 1;
      if (remaining === 0) resolve(null);
    };
    void googlePromise.then(handle);
    void myMemoryPromise.then(handle);
  });

  if (!winner) return null;

  const restored = restoreGlossaryTerms(winner.translation, replacements);
  const restoredPhonetic = winner.phonetic
    ? restoreGlossaryTerms(
        winner.phonetic,
        replacements.map(r => ({
          token: r.token,
          targetTerm: /[\u0600-\u06FF]/.test(r.targetTerm)
            ? transliterateArabicBasic(r.targetTerm) || r.targetTerm
            : r.targetTerm,
        }))
      )
    : '';
  const enrichment = analyzeDialectAndBuildParallel({
    sourceText: params.text,
    translatedText: restored,
    targetDialectCode: params.targetDialectCode,
    register: params.register,
    explanationLang: params.explanationLang,
  });

  return {
    success: true,
    translation: restored,
    detectedSourceLang: winner.detectedSourceLang,
    detectedDialect: enrichment.detectedDialect || undefined,
    standardEquivalent: enrichment.standardEquivalent || undefined,
    dialectVariant: enrichment.dialectVariant || undefined,
    phonetic: restoredPhonetic || enrichment.phoneticFallback || undefined,
    nuanceNote: enrichment.nuanceNote || undefined,
    registerUsed: params.register,
    engineUsed: winner.engine,
    latencyMs: Date.now() - started,
    appliedGlossaryTerms: appliedTerms.length > 0 ? appliedTerms : undefined,
  };
}

// ---------- Public API: Classic (Backward Compatible) & Two-Phase Streaming ----------

export async function translateStructured(input: TranslateInput): Promise<StructuredTranslationResult> {
  const text = String(input.text || '').trim();
  const targetLang = String(input.targetLang || 'English').trim() || 'English';
  const register: RegisterMode =
    input.register === 'formal' || input.register === 'colloquial' ? input.register : 'natural';
  const explanationLang: 'zh' | 'en' | 'ar' =
    input.explanationLang === 'en' || input.explanationLang === 'ar' ? input.explanationLang : 'zh';
  const glossary = sanitizeGlossary(input.glossary);

  if (!text) {
    return {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: 'Translation text is required.',
      code: 'invalid_input'
    };
  }

  const cacheKey = buildCacheKey({
    text,
    sourceLang: input.sourceLang,
    targetLang,
    dialectProfile: input.dialectProfile,
    register,
    explanationLang,
    glossary,
  });

  const cached = cacheGet(cacheKey);
  if (cached) {
    return { ...cached, cached: true, engineUsed: 'cache', latencyMs: 1 };
  }

  const existing = inFlightRequests.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<StructuredTranslationResult> => {
    const started = Date.now();
    const srcCode = mapToTranslateCode(input.sourceLang, true);
    const tgtCode = mapToTranslateCode(input.dialectProfile || targetLang, false);

    // If LLM circuit is healthy, race LLM and public engines; prefer LLM if it returns rich result within budget
    const llmPromise = !isEngineOpen('llm')
      ? translateWithLlm({
          text,
          targetLang,
          sourceLang: input.sourceLang,
          dialectProfile: input.dialectProfile,
          register,
          contextMessages: input.contextMessages,
          explanationLang,
          glossary,
        })
      : Promise.resolve(null);

    const fastPromise = raceFastPublicEngines({
      text,
      srcCode,
      tgtCode,
      targetDialectCode: input.dialectProfile,
      register,
      explanationLang,
      glossary,
      signal: input.signal,
    });

    const [llmRes, fastRes] = await Promise.all([llmPromise, fastPromise]);
    if (llmRes && llmRes.success && llmRes.translation) {
      const { appliedTerms } = lockGlossaryTerms(text, glossary);
      const enriched: StructuredTranslationResult = {
        ...llmRes,
        latencyMs: Date.now() - started,
        appliedGlossaryTerms: appliedTerms.length > 0 ? appliedTerms : undefined,
      };
      cacheSet(cacheKey, enriched);
      return enriched;
    }

    if (fastRes && fastRes.success && fastRes.translation) {
      const enriched: StructuredTranslationResult = {
        ...fastRes,
        latencyMs: Date.now() - started,
      };
      cacheSet(cacheKey, enriched);
      return enriched;
    }

    return {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: '实时翻译服务暂时无法连接，请检查网络后重试。',
      code: 'upstream_error'
    };
  })().finally(() => {
    inFlightRequests.delete(cacheKey);
  });

  inFlightRequests.set(cacheKey, task);
  return task;
}

// Progressive SSE streaming: emits immediate `partial` from cache/fast race, then `final` refinement if LLM enhances it.
export async function translateStructuredStream(
  input: TranslateInput,
  onEvent: (event: StreamEventPayload) => void
): Promise<void> {
  const started = Date.now();
  const text = String(input.text || '').trim();
  const targetLang = String(input.targetLang || 'English').trim() || 'English';
  const register: RegisterMode =
    input.register === 'formal' || input.register === 'colloquial' ? input.register : 'natural';
  const explanationLang: 'zh' | 'en' | 'ar' =
    input.explanationLang === 'en' || input.explanationLang === 'ar' ? input.explanationLang : 'zh';
  const glossary = sanitizeGlossary(input.glossary);

  if (!text) {
    onEvent({
      stage: 'error',
      result: {
        success: false,
        translation: '',
        detectedSourceLang: '',
        registerUsed: register,
        error: 'Translation text is required.',
        code: 'invalid_input',
      },
    });
    return;
  }

  const cacheKey = buildCacheKey({
    text,
    sourceLang: input.sourceLang,
    targetLang,
    dialectProfile: input.dialectProfile,
    register,
    explanationLang,
    glossary,
  });

  const cached = cacheGet(cacheKey);
  if (cached) {
    onEvent({
      stage: 'final',
      result: { ...cached, cached: true, engineUsed: 'cache', latencyMs: Math.max(1, Date.now() - started) },
    });
    return;
  }

  const srcCode = mapToTranslateCode(input.sourceLang, true);
  const tgtCode = mapToTranslateCode(input.dialectProfile || targetLang, false);
  const shouldTryLlm = !isEngineOpen('llm');

  const fastPromise = raceFastPublicEngines({
    text,
    srcCode,
    tgtCode,
    targetDialectCode: input.dialectProfile,
    register,
    explanationLang,
    glossary,
    signal: input.signal,
  });

  const llmPromise = shouldTryLlm
    ? translateWithLlm({
        text,
        targetLang,
        sourceLang: input.sourceLang,
        dialectProfile: input.dialectProfile,
        register,
        contextMessages: input.contextMessages,
        explanationLang,
        glossary,
      })
    : Promise.resolve(null);

  // Step 1: emit fastest zero-key result right away as `partial` (or `final` when LLM circuit is open)
  const fastRes = await fastPromise;
  if (input.signal?.aborted) return;

  if (fastRes && fastRes.success) {
    if (!shouldTryLlm) {
      const doneRes = { ...fastRes, latencyMs: Date.now() - started };
      cacheSet(cacheKey, doneRes);
      onEvent({ stage: 'final', result: doneRes });
      return;
    }
    onEvent({
      stage: 'partial',
      result: { ...fastRes, latencyMs: Date.now() - started },
    });
  }

  // Step 2: await LLM refinement (if healthy) and upgrade cleanly in place
  const llmRes = await llmPromise;
  if (input.signal?.aborted) return;

  if (llmRes && llmRes.success && llmRes.translation) {
    const { appliedTerms } = lockGlossaryTerms(text, glossary);
    const refined: StructuredTranslationResult = {
      ...llmRes,
      latencyMs: Date.now() - started,
      appliedGlossaryTerms: appliedTerms.length > 0 ? appliedTerms : undefined,
    };
    cacheSet(cacheKey, refined);
    onEvent({ stage: 'final', result: refined });
    return;
  }

  if (fastRes && fastRes.success) {
    const finalFallback = { ...fastRes, latencyMs: Date.now() - started };
    cacheSet(cacheKey, finalFallback);
    onEvent({ stage: 'final', result: finalFallback });
    return;
  }

  onEvent({
    stage: 'error',
    result: {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: '实时翻译服务暂时无法连接，请检查网络后重试。',
      code: 'upstream_error',
    },
  });
}

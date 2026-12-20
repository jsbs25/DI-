import { aiGateway } from './aiGateway.ts';

export type RegisterMode = 'natural' | 'formal' | 'colloquial';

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
    instruction: 'Modern Standard Arabic (العربية الفصحى المعاصرة) with helpful diacritics (التشكيل) on tricky words for clear pronunciation.'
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
  error?: string;
  code?: 'unconfigured' | 'upstream_error' | 'invalid_input';
}

export function normalizeRegister(raw: unknown): RegisterMode {
  return raw === 'formal' || raw === 'colloquial' ? raw : 'natural';
}

function getProfileMeta(code?: string): DialectOptionMeta | undefined {
  if (!code) return undefined;
  const lower = code.trim().toLowerCase();
  return (
    DIALECT_PROFILES.find(p => p.code.toLowerCase() === lower) ||
    DIALECT_PROFILES.find(p => p.baseLang.toLowerCase() === lower)
  );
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


const FALLBACK_LANG_NAMES: Record<string, string> = {
  ar: "Arabic", "zh-cn": "Chinese (Simplified)", "zh-tw": "Chinese (Traditional)",
  yue: "Cantonese", en: "English", ja: "Japanese", es: "Spanish", fr: "French",
  ru: "Russian", de: "German", ko: "Korean", pt: "Portuguese", it: "Italian", tr: "Turkish",
};
function mapFallbackLangCode(raw?: string, isSource = false): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s === "auto" || s.includes("auto detect") || s.includes("自动")) return isSource ? "auto" : "en";
  if (s === "yue" || s.includes("cantonese") || s.includes("粤")) return "yue";
  if (s.startsWith("zh-hk") || s.startsWith("zh-tw")) return "zh-TW";
  if (s.startsWith("zh") || s.includes("chinese") || s.includes("mandarin") || s.includes("中文") || s.includes("普通话")) return "zh-CN";
  if (s.startsWith("ar") || s.includes("arabic") || s.includes("阿拉伯") || s.includes("阿语") || s.includes("levant") || s.includes("jordan") || s.includes("egypt") || s.includes("gulf") || s.includes("maghreb") || s.includes("darija") || s.includes("msa")) return "ar";
  if (s.startsWith("en") || s.includes("english") || s.includes("英语") || s.includes("英文")) return "en";
  if (s.startsWith("ja") || s.includes("japanese") || s.includes("日语") || s.includes("日文")) return "ja";
  if (s.startsWith("es") || s.includes("spanish") || s.includes("西语") || s.includes("西班牙")) return "es";
  if (s.startsWith("fr") || s.includes("french") || s.includes("法语") || s.includes("法文")) return "fr";
  if (s.startsWith("ru") || s.includes("russian") || s.includes("俄语") || s.includes("俄文")) return "ru";
  if (s.startsWith("de") || s.includes("german") || s.includes("德语")) return "de";
  if (s.startsWith("ko") || s.includes("korean") || s.includes("韩语")) return "ko";
  if (s.startsWith("pt") || s.includes("portuguese") || s.includes("葡语")) return "pt";
  if (s.startsWith("it") || s.includes("italian") || s.includes("意语")) return "it";
  if (s.startsWith("tr") || s.includes("turkish") || s.includes("土耳其")) return "tr";
  return isSource ? "auto" : "en";
}
function guessScriptFallback(text: string): string {
  if (/[\u0600-\u06FF]/.test(text)) return "ar";
  if (/[\u3040-\u30FF]/.test(text)) return "ja";
  if (/[\uAC00-\uD7AF]/.test(text)) return "ko";
  if (/[\u0400-\u04FF]/.test(text)) return "ru";
  if (/[\u4E00-\u9FFF]/.test(text)) return "zh-CN";
  return "en";
}
function formatFallbackLang(code?: string): string {
  const c = String(code || "").trim().toLowerCase();
  if (!c) return "";
  return FALLBACK_LANG_NAMES[c] || FALLBACK_LANG_NAMES[c.split("-")[0]] || c.toUpperCase();
}
async function translateViaGooglePublic(text: string, sl: string, tl: string): Promise<{ translation: string; detectedSourceLang: string; phonetic: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" + encodeURIComponent(sl || "auto") + "&tl=" + encodeURIComponent(tl === "auto" ? "en" : tl) + "&dt=t&dt=rm&q=" + encodeURIComponent(text.slice(0, 3000));
    const resp = await fetch(url, { method: "GET", signal: controller.signal, headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } });
    if (!resp.ok) return null;
    const data: any = await resp.json();
    if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
    const parts: string[] = [];
    const ph: string[] = [];
    for (const seg of data[0]) {
      if (!Array.isArray(seg)) continue;
      if (typeof seg[0] === "string" && seg[0]) parts.push(seg[0]);
      else if (seg[0] === null && seg[1] === null && typeof seg[2] === "string" && seg[2].trim()) ph.push(seg[2].trim());
    }
    const translation = parts.join("").trim();
    if (!translation) return null;
    return { translation, detectedSourceLang: formatFallbackLang(typeof data[2] === "string" ? data[2] : sl), phonetic: ph.join(" ").trim() };
  } catch { return null; } finally { clearTimeout(timer); }
}
async function translateViaMyMemory(text: string, slRaw: string, tlRaw: string): Promise<{ translation: string; detectedSourceLang: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const sl = slRaw === "auto" ? guessScriptFallback(text) : slRaw;
    const tl = tlRaw === "auto" ? "en" : tlRaw === "yue" ? "zh-TW" : tlRaw;
    if (sl.toLowerCase() === tl.toLowerCase()) return { translation: text, detectedSourceLang: formatFallbackLang(sl) };
    const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(text.slice(0, 500)) + "&langpair=" + encodeURIComponent(sl + "|" + tl);
    const resp = await fetch(url, { method: "GET", signal: controller.signal, headers: { Accept: "application/json" } });
    if (!resp.ok) return null;
    const data: any = await resp.json();
    const translation = typeof data?.responseData?.translatedText === "string" ? data.responseData.translatedText.trim() : "";
    if (!translation || /MYMEMORY WARNING/i.test(translation)) return null;
    return { translation, detectedSourceLang: formatFallbackLang(sl) };
  } catch { return null; } finally { clearTimeout(timer); }
}

export async function translateStructured(input: TranslateInput): Promise<StructuredTranslationResult> {
  const text = String(input.text || '').trim();
  const targetLang = String(input.targetLang || 'English').trim() || 'English';
  const register = normalizeRegister(input.register);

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

  if (!aiGateway.hasLiveEngine()) {
    return {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: '未配置可用的翻译引擎密钥，请检查模型配置后重试。',
      code: 'unconfigured'
    };
  }

  const targetProfile = getProfileMeta(input.dialectProfile) || getProfileMeta(targetLang);
  const sourceHint = input.sourceLang && input.sourceLang !== 'auto'
    ? `Source language hint: ${input.sourceLang}.`
    : 'Auto-detect source language and any regional dialect.';

  const registerGuide =
    register === 'formal'
      ? 'Use polite, respectful, formal/business register (for Arabic prefer MSA الفصحى with diacritics; for Japanese use です/ます/敬語; for French use vous).'
      : register === 'colloquial'
        ? 'Use warm, authentic spoken street/friend register (if target is Arabic and no regional dialect specified, include Jordanian/Levantine spoken phrasing).'
        : 'Use natural, warm conversational phrasing matching the speaker intent.';

  const targetGuide = targetProfile
    ? `${targetProfile.labelEn} (${targetProfile.instruction})`
    : targetLang;

  const contextBlock =
    Array.isArray(input.contextMessages) && input.contextMessages.length > 0
      ? `\nRecent conversation context for pronoun/idiom disambiguation (do NOT translate these lines, use only for context):\n${input.contextMessages
          .slice(-4)
          .map(c => `- ${c.sender}: ${c.text.slice(0, 160)}`)
          .join('\n')}`
      : '';

  const noteLang =
    input.explanationLang === 'ar'
      ? 'Arabic'
      : input.explanationLang === 'en'
        ? 'English'
        : 'Simplified Chinese';

  const systemInstruction = [
    'You are a world-class simultaneous interpreter and comparative dialectologist (on par with Gemini Live, DeepL, and CAMeL Arabic dialect tools).',
    'NEVER invent facts or answer questions inside the text—ONLY translate and annotate.',
    'Return ONLY a single valid JSON object (no markdown fences, no commentary).'
  ].join(' ');

  const prompt = `Translate the source text into ${targetGuide}.
${sourceHint}
Register mode: ${register}. ${registerGuide}${contextBlock}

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
"""${text.slice(0, 3500)}"""`;

  const res = await aiGateway.generateContent(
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
  );

  if (!res.success || !res.content?.trim()) {
    const srcCode = mapFallbackLangCode(input.sourceLang, true);
    const tgtCode = mapFallbackLangCode(input.dialectProfile || targetLang, false);
    const g = await translateViaGooglePublic(text, srcCode, tgtCode);
    if (g) {
      return { success: true, translation: g.translation, detectedSourceLang: g.detectedSourceLang, phonetic: g.phonetic, registerUsed: register };
    }
    const mm = await translateViaMyMemory(text, srcCode, tgtCode);
    if (mm) {
      return { success: true, translation: mm.translation, detectedSourceLang: mm.detectedSourceLang, registerUsed: register };
    }
    const errMsg = res.errorMessage || '实时翻译暂时无法连接，请检查网络后重试。';
    return {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: errMsg,
      code: 'upstream_error'
    };
  }

  const parsed = extractJsonObject(res.content);
  if (parsed && typeof parsed.translation === 'string' && parsed.translation.trim()) {
    return {
      success: true,
      translation: parsed.translation.trim(),
      detectedSourceLang: typeof parsed.detectedSourceLang === 'string' ? parsed.detectedSourceLang.trim() : '',
      detectedDialect: typeof parsed.detectedDialect === 'string' ? parsed.detectedDialect.trim() : '',
      standardEquivalent: typeof parsed.standardEquivalent === 'string' ? parsed.standardEquivalent.trim() : '',
      dialectVariant: typeof parsed.dialectVariant === 'string' ? parsed.dialectVariant.trim() : '',
      phonetic: typeof parsed.phonetic === 'string' ? parsed.phonetic.trim() : '',
      nuanceNote: typeof parsed.nuanceNote === 'string' ? parsed.nuanceNote.trim() : '',
      registerUsed: register
    };
  }

  const cleanedPlain = res.content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return {
    success: true,
    translation: cleanedPlain,
    detectedSourceLang: '',
    registerUsed: register
  };
}

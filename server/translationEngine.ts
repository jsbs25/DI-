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
    const errMsg = res.errorMessage || '翻译服务暂不可用，请稍后重试。';
    const isUnconfigured = /未配置|DEEPSEEK_API_KEY|GEMINI_API_KEY|Ollama/i.test(errMsg);
    return {
      success: false,
      translation: '',
      detectedSourceLang: '',
      registerUsed: register,
      error: errMsg,
      code: isUnconfigured ? 'unconfigured' : 'upstream_error'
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

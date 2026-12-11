/**
 * ONE INTERPRETER — Universal Language Capability Registry (Part 2)
 *
 * Strictly distinguishes:
 *  1) 74 officially documented input recognition languages (Part 2.2)
 *  2) 13 officially documented OpenAI gpt-realtime-translate direct output languages (Part 2.3)
 *  3) Gemini 4 Live Translate real-time speech-to-speech output languages
 *  4) Universal fallback pipeline (Streaming ASR -> Text Translation -> TTS) for all languages
 *
 * NEVER misadvertises input recognition coverage as primary realtime output coverage.
 */

export interface InterpreterLanguageSpec {
  code: string;
  nameEn: string;
  nameNative: string;
  nameZh: string;
  rtl: boolean;
  /** Documented recognition baseline (Part 2.2) */
  inputRecognition: boolean;
  /** Strictly the 13 officially documented gpt-realtime-translate output languages (Part 2.3) */
  openaiRealtimeOutput: boolean;
  /** Supported natively by Gemini 4 Live Translate speech-to-speech */
  geminiLiveTranslateOutput: boolean;
  /** Supported by universal fallback pipeline (ASR -> Streaming Translation -> TTS) */
  fallbackOutput: boolean;
  /** Optional regional hint label (e.g. Mandarin / Levantine / MSA) */
  regionHint?: string;
}

export const OPENAI_REALTIME_OUTPUT_CODES = new Set<string>([
  'es', // 1. Spanish
  'pt', // 2. Portuguese
  'fr', // 3. French
  'ja', // 4. Japanese
  'ru', // 5. Russian
  'zh', // 6. Chinese
  'de', // 7. German
  'ko', // 8. Korean
  'hi', // 9. Hindi
  'id', // 10. Indonesian
  'vi', // 11. Vietnamese
  'it', // 12. Italian
  'en', // 13. English
]);

export const GEMINI_LIVE_TRANSLATE_OUTPUT_CODES = new Set<string>([
  'ar', 'af', 'az', 'be', 'bn', 'bs', 'bg', 'ca', 'zh', 'hr', 'cs', 'da', 'nl',
  'en', 'et', 'eu', 'fa', 'fi', 'fil', 'fr', 'gl', 'de', 'el', 'gu', 'he', 'hi',
  'hu', 'hy', 'id', 'it', 'ja', 'jv', 'ka', 'kk', 'ko', 'lv', 'lt', 'mk', 'ms',
  'ml', 'mn', 'my', 'ne', 'no', 'pl', 'pt', 'pa', 'ro', 'ru', 'sr', 'sk', 'sl',
  'sq', 'es', 'sw', 'sv', 'tl', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'cy',
]);

const RAW_LANGUAGES: Array<[string, string, string, string, boolean, string?]> = [
  ['ar', 'Arabic', 'العربية', '阿拉伯语', true, 'MSA / Levantine / Gulf'],
  ['af', 'Afrikaans', 'Afrikaans', '南非荷兰语', false],
  ['az', 'Azerbaijani', 'Azərbaycan dili', '阿塞拜疆语', false],
  ['be', 'Belarusian', 'Беларуская', '白俄罗斯语', false],
  ['bn', 'Bengali', 'বাংলা', '孟加拉语', false],
  ['bs', 'Bosnian', 'Bosanski', '波斯尼亚语', false],
  ['bg', 'Bulgarian', 'Български', '保加利亚语', false],
  ['ca', 'Catalan', 'Català', '加泰罗尼亚语', false],
  ['zh', 'Chinese', '中文', '中文（普通话）', false, 'Mandarin / 简体'],
  ['hr', 'Croatian', 'Hrvatski', '克罗地亚语', false],
  ['cs', 'Czech', 'Čeština', '捷克语', false],
  ['da', 'Danish', 'Dansk', '丹麦语', false],
  ['nl', 'Dutch', 'Nederlands', '荷兰语', false],
  ['dz', 'Dzongkha', 'རྫོང་ཁ', '宗喀语', false],
  ['en', 'English', 'English', '英语', false, 'US / UK / Global'],
  ['eo', 'Esperanto', 'Esperanto', '世界语', false],
  ['et', 'Estonian', 'Eesti', '爱沙尼亚语', false],
  ['eu', 'Basque', 'Euskara', '巴斯克语', false],
  ['fa', 'Persian / Farsi', 'فارسی', '波斯语', true],
  ['fi', 'Finnish', 'Suomi', '芬兰语', false],
  ['fil', 'Filipino', 'Filipino', '菲律宾语', false],
  ['fr', 'French', 'Français', '法语', false],
  ['gl', 'Galician', 'Galego', '加利西亚语', false],
  ['de', 'German', 'Deutsch', '德语', false],
  ['el', 'Greek', 'Ελληνικά', '希腊语', false],
  ['gu', 'Gujarati', 'ગુજરાતી', '古吉拉特语', false],
  ['ht', 'Haitian Creole', 'Kreyòl Ayisyen', '海地克里奥尔语', false],
  ['haw', 'Hawaiian', 'ʻŌlelo Hawaiʻi', '夏威夷语', false],
  ['he', 'Hebrew', 'עברית', '希伯来语', true],
  ['hi', 'Hindi', 'हिन्दी', '印地语', false],
  ['hu', 'Hungarian', 'Magyar', '匈牙利语', false],
  ['hy', 'Armenian', 'Հայերեն', '亚美尼亚语', false],
  ['id', 'Indonesian', 'Bahasa Indonesia', '印尼语', false],
  ['it', 'Italian', 'Italiano', '意大利语', false],
  ['ja', 'Japanese', '日本語', '日语', false],
  ['jv', 'Javanese', 'Basa Jawa', '爪哇语', false],
  ['ka', 'Georgian', 'ქართული', '格鲁吉亚语', false],
  ['kk', 'Kazakh', 'Қазақ тілі', '哈萨克语', false],
  ['ko', 'Korean', '한국어', '韩语', false],
  ['ku', 'Kurdish', 'کوردی / Kurdî', '库尔德语', true],
  ['la', 'Latin', 'Latina', '拉丁语', false],
  ['lv', 'Latvian', 'Latviešu', '拉脱维亚语', false],
  ['lt', 'Lithuanian', 'Lietuvių', '立陶宛语', false],
  ['mk', 'Macedonian', 'Македонски', '马其顿语', false],
  ['ms', 'Malay', 'Bahasa Melayu', '马来语', false],
  ['ml', 'Malayalam', 'മലയാളം', '马拉雅拉姆语', false],
  ['mi', 'Maori', 'Te Reo Māori', '毛利语', false],
  ['mn', 'Mongolian', 'Монгол', '蒙古语', false],
  ['my', 'Burmese / Myanmar', 'မြန်မာဘာသာ', '缅甸语', false],
  ['ne', 'Nepali', 'नेपाली', '尼泊尔语', false],
  ['no', 'Norwegian', 'Norsk', '挪威语', false],
  ['nn', 'Nynorsk', 'Nynorsk', '新挪威语', false],
  ['pl', 'Polish', 'Polski', '波兰语', false],
  ['pt', 'Portuguese', 'Português', '葡萄牙语', false, 'BR / PT'],
  ['pa', 'Punjabi', 'ਪੰਜਾਬੀ', '旁遮普语', false],
  ['ro', 'Romanian', 'Română', '罗马尼亚语', false],
  ['ru', 'Russian', 'Русский', '俄语', false],
  ['sr', 'Serbian', 'Српски', '塞尔维亚语', false],
  ['sn', 'Shona', 'ChiShona', '绍纳语', false],
  ['sk', 'Slovak', 'Slovenčina', '斯洛伐克语', false],
  ['sl', 'Slovenian', 'Slovenščina', '斯洛文尼亚语', false],
  ['sq', 'Albanian', 'Shqip', '阿尔巴尼亚语', false],
  ['es', 'Spanish', 'Español', '西班牙语', false, 'ES / LATAM'],
  ['sw', 'Swahili', 'Kiswahili', '斯瓦希里语', false],
  ['sv', 'Swedish', 'Svenska', '瑞典语', false],
  ['tl', 'Tagalog', 'Tagalog', '他加禄语', false],
  ['te', 'Telugu', 'తెలుగు', '泰卢固语', false],
  ['th', 'Thai', 'ไทย', '泰语', false],
  ['tr', 'Turkish', 'Türkçe', '土耳其语', false],
  ['uk', 'Ukrainian', 'Українська', '乌克兰语', false],
  ['ur', 'Urdu', 'اردو', '乌尔都语', true],
  ['uz', 'Uzbek', 'Oʻzbekcha', '乌兹别克语', false],
  ['vi', 'Vietnamese', 'Tiếng Việt', '越南语', false],
  ['cy', 'Welsh', 'Cymraeg', '威尔士语', false],
  ['yo', 'Yoruba', 'Yorùbá', '约鲁巴语', false],
];

export const INTERPRETER_LANGUAGES: InterpreterLanguageSpec[] = RAW_LANGUAGES.map(
  ([code, nameEn, nameNative, nameZh, rtl, regionHint]) => ({
    code,
    nameEn,
    nameNative,
    nameZh,
    rtl,
    inputRecognition: true,
    openaiRealtimeOutput: OPENAI_REALTIME_OUTPUT_CODES.has(code),
    geminiLiveTranslateOutput: GEMINI_LIVE_TRANSLATE_OUTPUT_CODES.has(code),
    fallbackOutput: true,
    regionHint,
  }),
);

const LANG_BY_CODE = new Map<string, InterpreterLanguageSpec>(
  INTERPRETER_LANGUAGES.map((l) => [l.code.toLowerCase(), l]),
);

export function normalizeLangCode(raw: string | undefined | null): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean || clean === 'auto' || clean === 'detect') return 'auto';
  if (LANG_BY_CODE.has(clean)) return clean;
  const base = clean.split(/[-_]/)[0];
  if (LANG_BY_CODE.has(base)) return base;
  return clean.slice(0, 12);
}

export function getLanguageSpec(code: string | undefined | null): InterpreterLanguageSpec | null {
  const norm = normalizeLangCode(code);
  if (norm === 'auto') return null;
  return LANG_BY_CODE.get(norm) || null;
}

export function isRtlLanguage(code: string | undefined | null): boolean {
  const spec = getLanguageSpec(code);
  return Boolean(spec?.rtl);
}

export type TranslationEngineTransport =
  | 'openai_realtime_webrtc'
  | 'gemini_live_translate_ws'
  | 'universal_fallback_ws';

export interface ProviderAvailability {
  openaiConfigured: boolean;
  geminiConfigured: boolean;
  deeplConfigured: boolean;
  libreTranslateConfigured: boolean;
  livekitConfigured: boolean;
}

export interface ResolvedTranslationRoute {
  transport: TranslationEngineTransport;
  providerLabel: string;
  modelId: string;
  isFallback: boolean;
  fallbackReason?: string;
  estimatedUsdPerMin: number;
  supportsDirectSpeechOutput: boolean;
}

/**
 * Provider-independent route resolver (Part 2.1, 2.3, 2.4).
 * Never silently hides fallback usage — always returns explicit providerLabel & isFallback flag.
 */
export function resolveTranslationRoute(opts: {
  targetLang: string;
  availability: ProviderAvailability;
  preferProvider?: 'auto' | 'openai' | 'gemini' | 'fallback';
}): ResolvedTranslationRoute {
  const normTarget = normalizeLangCode(opts.targetLang);
  const spec = getLanguageSpec(normTarget);
  const prefer = opts.preferProvider || 'auto';

  // 1. OpenAI gpt-realtime-translate (Primary when OPENAI_API_KEY is configured AND target is in the 13 documented languages)
  if (
    (prefer === 'auto' || prefer === 'openai') &&
    opts.availability.openaiConfigured &&
    spec?.openaiRealtimeOutput
  ) {
    return {
      transport: 'openai_realtime_webrtc',
      providerLabel: 'OpenAI Realtime Translate (WebRTC)',
      modelId: 'gpt-realtime-translate',
      isFallback: false,
      estimatedUsdPerMin: 0.034,
      supportsDirectSpeechOutput: true,
    };
  }

  // 2. Gemini 4 Live Translate (Real-time Speech-to-Speech across 65+ output languages including Arabic, Persian, Urdu, Turkish)
  if (
    (prefer === 'auto' || prefer === 'gemini' || prefer === 'openai') &&
    opts.availability.geminiConfigured &&
    (spec?.geminiLiveTranslateOutput ?? true)
  ) {
    const isFallbackFromOpenAi =
      opts.availability.openaiConfigured && Boolean(spec && !spec.openaiRealtimeOutput);
    return {
      transport: 'gemini_live_translate_ws',
      providerLabel: isFallbackFromOpenAi
        ? 'Gemini Live Translate (Extended Output Fallback)'
        : 'Gemini 4 Live Translate (Real-Time Audio)',
      modelId: 'gemini-4-live-translate',
      isFallback: isFallbackFromOpenAi,
      fallbackReason: isFallbackFromOpenAi
        ? `${spec?.nameEn || normTarget} is outside gpt-realtime-translate's 13 output languages; routed to Gemini 4 Live Translate.`
        : !opts.availability.openaiConfigured
          ? 'OPENAI_API_KEY is not configured; using Gemini 4 Live Translate streaming speech-to-speech engine.'
          : undefined,
      estimatedUsdPerMin: 0.012,
      supportsDirectSpeechOutput: true,
    };
  }

  // 3. Universal Fallback Pipeline (Streaming ASR -> Streaming Text Translation -> TTS)
  const textProvider = opts.availability.deeplConfigured
    ? 'DeepL + Gemini TTS'
    : opts.availability.libreTranslateConfigured
      ? 'LibreTranslate + TTS'
      : opts.availability.geminiConfigured
        ? 'Gemini Live Transcribe + Gemini 4 Hydrogen + TTS'
        : 'Universal Streaming Translation Pipeline';

  return {
    transport: 'universal_fallback_ws',
    providerLabel: `Fallback Pipeline (${textProvider})`,
    modelId: opts.availability.geminiConfigured
      ? 'gemini-3.5-transcribe-live + gemini-4-hydrogen + gemini-3.8-flash-lite-tts'
      : 'universal-fallback-pipeline',
    isFallback: true,
    fallbackReason: spec && !spec.openaiRealtimeOutput
      ? `${spec.nameEn} uses the universal streaming ASR → Translation → TTS fallback pipeline.`
      : 'Primary realtime speech-to-speech provider unavailable; using explicit streaming fallback pipeline.',
    estimatedUsdPerMin: 0.006,
    supportsDirectSpeechOutput: true,
  };
}

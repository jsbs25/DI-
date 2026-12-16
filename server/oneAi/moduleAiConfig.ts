import fs from 'node:fs';
import path from 'node:path';

export type BossAiModuleId = 'library' | 'language' | 'floating' | 'voice';
// Aoede 入列（第 3 批）：伙伴「念念」配置声音此前不在白名单，TTS/Live 均被静默替换
export type ExpressiveVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Aoede';
export type ExpressiveEmotionStyle = 'heartfelt' | 'warm_tutor' | 'storyteller' | 'lively' | 'gentle';
export type FloatingEmotionMirroring = 'high' | 'balanced' | 'calm';

export interface ModuleRuntimeStats {
  totalCalls: number;
  successCalls: number;
  fallbackCalls: number;
  errorCalls: number;
  lastProvider: string;
  lastModel: string;
  lastVoice?: string;
  lastLatencyMs: number;
  avgLatencyMs: number;
  lastStatus: 'idle' | 'ok' | 'fallback' | 'error';
  lastError?: string;
  lastUsedAt?: string;
}

export interface LibraryAiModuleConfig {
  provider: 'auto' | 'gemini' | 'one-ai-router';
  primaryModel: string;
  deepModel: string;
  fallbackModel: string;
  readingVoice: ExpressiveVoiceName;
  readingEmotion: ExpressiveEmotionStyle;
  allBooksEnabled: boolean;
}

export interface LanguageAiModuleConfig {
  provider: 'auto' | 'gemini' | 'one-ai-router';
  primaryModel: string;
  fallbackModel: string;
  expressiveVoiceEnabled: boolean;
  voiceName: ExpressiveVoiceName;
  emotionStyle: ExpressiveEmotionStyle;
}

export interface FloatingAiModuleConfig {
  liveVoiceModel: string;
  textProvider: 'auto' | 'gemini' | 'one-ai-router';
  textModel: string;
  fallbackModel: string;
  voiceName: ExpressiveVoiceName;
  emotionMirroring: FloatingEmotionMirroring;
}

export interface VoiceEngineModuleConfig {
  primaryTtsModel: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
  fallbackTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  defaultVoice: ExpressiveVoiceName;
  defaultEmotion: ExpressiveEmotionStyle;
  applyToLanguageCenter: boolean;
  applyToLibrary: boolean;
  applyToFloating: boolean;
}

export interface BossAiModulesConfig {
  library: LibraryAiModuleConfig;
  language: LanguageAiModuleConfig;
  floating: FloatingAiModuleConfig;
  voice: VoiceEngineModuleConfig;
  updatedAt: string;
}

export interface BossAiModuleSnapshot {
  config: BossAiModulesConfig;
  stats: Record<BossAiModuleId, ModuleRuntimeStats>;
  availableOptions: {
    textModels: Array<{ id: string; label: string; provider: string; desc: string }>;
    liveModels: Array<{ id: string; label: string; provider: string; desc: string }>;
    ttsModels: Array<{ id: string; label: string; desc: string }>;
    voices: Array<{ id: ExpressiveVoiceName; labelZh: string; labelEn: string; tone: string }>;
    emotions: Array<{ id: ExpressiveEmotionStyle; labelZh: string; labelEn: string; desc: string }>;
  };
}

const CONFIG_PATH = path.resolve(process.cwd(), 'data', 'boss_ai_modules.json');

export const ALLOWED_EXPRESSIVE_VOICES = new Set<ExpressiveVoiceName>([
  'Zephyr',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Aoede',
]);

export const ALLOWED_EMOTION_STYLES = new Set<ExpressiveEmotionStyle>([
  'heartfelt',
  'warm_tutor',
  'storyteller',
  'lively',
  'gentle',
]);

const DEFAULT_CONFIG: BossAiModulesConfig = {
  library: {
    provider: 'auto',
    primaryModel: 'gemini-3.5-flash-lite',
    deepModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-4-hydrogen',
    readingVoice: 'Charon',
    readingEmotion: 'storyteller',
    allBooksEnabled: true,
  },
  language: {
    provider: 'auto',
    primaryModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-4-hydrogen',
    expressiveVoiceEnabled: true,
    // 语言中心陪练默认低沉男声 Charon（用户 2026-11-27 定版，与前端默认一致）
    voiceName: 'Charon',
    emotionStyle: 'warm_tutor',
  },
  floating: {
    liveVoiceModel: 'gemini-3.8-live',
    textProvider: 'auto',
    textModel: 'gemini-3.5-flash-lite',
    fallbackModel: 'gemini-4-hydrogen',
    voiceName: 'Charon',
    emotionMirroring: 'high',
  },
  voice: {
    primaryTtsModel: 'gemini-3.8-flash-lite-tts',
    fallbackTtsModel: 'gemini-3.8-flash-tts',
    defaultVoice: 'Charon',
    defaultEmotion: 'heartfelt',
    applyToLanguageCenter: true,
    applyToLibrary: true,
    applyToFloating: true,
  },
  updatedAt: new Date().toISOString(),
};

function createEmptyStats(defaultProvider: string, defaultModel: string, defaultVoice?: string): ModuleRuntimeStats {
  return {
    totalCalls: 0,
    successCalls: 0,
    fallbackCalls: 0,
    errorCalls: 0,
    lastProvider: defaultProvider,
    lastModel: defaultModel,
    lastVoice: defaultVoice,
    lastLatencyMs: 0,
    avgLatencyMs: 0,
    lastStatus: 'idle',
  };
}

let cachedConfig: BossAiModulesConfig | null = null;

const runtimeStats: Record<BossAiModuleId, ModuleRuntimeStats> = {
  library: createEmptyStats('Gemini / ONE AI', DEFAULT_CONFIG.library.primaryModel, DEFAULT_CONFIG.library.readingVoice),
  language: createEmptyStats('Gemini / ONE AI', DEFAULT_CONFIG.language.primaryModel, DEFAULT_CONFIG.language.voiceName),
  floating: createEmptyStats('Gemini Live + ONE AI', DEFAULT_CONFIG.floating.liveVoiceModel, DEFAULT_CONFIG.floating.voiceName),
  voice: createEmptyStats('Gemini 3.8 Expressive TTS', DEFAULT_CONFIG.voice.primaryTtsModel, DEFAULT_CONFIG.voice.defaultVoice),
};

function sanitizeVoice(val: unknown, fallback: ExpressiveVoiceName): ExpressiveVoiceName {
  const s = String(val || '') as ExpressiveVoiceName;
  return ALLOWED_EXPRESSIVE_VOICES.has(s) ? s : fallback;
}

function sanitizeEmotion(val: unknown, fallback: ExpressiveEmotionStyle): ExpressiveEmotionStyle {
  const s = String(val || '') as ExpressiveEmotionStyle;
  return ALLOWED_EMOTION_STYLES.has(s) ? s : fallback;
}

function sanitizeProvider(val: unknown, fallback: 'auto' | 'gemini' | 'one-ai-router'): 'auto' | 'gemini' | 'one-ai-router' {
  if (val === 'auto' || val === 'gemini' || val === 'one-ai-router') return val;
  return fallback;
}

function sanitizeModel(val: unknown, fallback: string): string {
  const s = String(val || '').trim();
  if (!s || s.length > 80 || s === 'gemini-3-flash-preview') return fallback;
  if (s === 'gemini-3.1-flash-lite') return 'gemini-3.5-flash-lite';
  return s;
}

function loadConfig(): BossAiModulesConfig {
  if (cachedConfig) return cachedConfig;
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      cachedConfig = {
        library: {
          ...DEFAULT_CONFIG.library,
          ...(raw?.library || {}),
          provider: sanitizeProvider(raw?.library?.provider, DEFAULT_CONFIG.library.provider),
          primaryModel: sanitizeModel(raw?.library?.primaryModel, DEFAULT_CONFIG.library.primaryModel),
          deepModel: sanitizeModel(raw?.library?.deepModel, DEFAULT_CONFIG.library.deepModel),
          fallbackModel: sanitizeModel(raw?.library?.fallbackModel, DEFAULT_CONFIG.library.fallbackModel),
          readingVoice: sanitizeVoice(raw?.library?.readingVoice, DEFAULT_CONFIG.library.readingVoice),
          readingEmotion: sanitizeEmotion(raw?.library?.readingEmotion, DEFAULT_CONFIG.library.readingEmotion),
          allBooksEnabled: raw?.library?.allBooksEnabled !== false,
        },
        language: {
          ...DEFAULT_CONFIG.language,
          ...(raw?.language || {}),
          provider: sanitizeProvider(raw?.language?.provider, DEFAULT_CONFIG.language.provider),
          primaryModel: sanitizeModel(raw?.language?.primaryModel, DEFAULT_CONFIG.language.primaryModel),
          fallbackModel: sanitizeModel(raw?.language?.fallbackModel, DEFAULT_CONFIG.language.fallbackModel),
          expressiveVoiceEnabled: raw?.language?.expressiveVoiceEnabled !== false,
          voiceName: sanitizeVoice(raw?.language?.voiceName, DEFAULT_CONFIG.language.voiceName),
          emotionStyle: sanitizeEmotion(raw?.language?.emotionStyle, DEFAULT_CONFIG.language.emotionStyle),
        },
        floating: {
          ...DEFAULT_CONFIG.floating,
          ...(raw?.floating || {}),
          liveVoiceModel: sanitizeModel(raw?.floating?.liveVoiceModel, DEFAULT_CONFIG.floating.liveVoiceModel),
          textProvider: sanitizeProvider(raw?.floating?.textProvider, DEFAULT_CONFIG.floating.textProvider),
          textModel: sanitizeModel(raw?.floating?.textModel, DEFAULT_CONFIG.floating.textModel),
          fallbackModel: sanitizeModel(raw?.floating?.fallbackModel, DEFAULT_CONFIG.floating.fallbackModel),
          voiceName: sanitizeVoice(raw?.floating?.voiceName, DEFAULT_CONFIG.floating.voiceName),
          emotionMirroring:
            raw?.floating?.emotionMirroring === 'calm' || raw?.floating?.emotionMirroring === 'balanced'
              ? raw.floating.emotionMirroring
              : 'high',
        },
        voice: {
          ...DEFAULT_CONFIG.voice,
          ...(raw?.voice || {}),
          primaryTtsModel:
            raw?.voice?.primaryTtsModel === 'gemini-3.8-flash-lite-tts'
              ? 'gemini-3.8-flash-lite-tts'
              : 'gemini-3.8-flash-tts',
          fallbackTtsModel:
            raw?.voice?.fallbackTtsModel === 'gemini-3.8-flash-tts'
              ? 'gemini-3.8-flash-tts'
              : 'gemini-3.8-flash-lite-tts',
          defaultVoice: sanitizeVoice(raw?.voice?.defaultVoice, DEFAULT_CONFIG.voice.defaultVoice),
          defaultEmotion: sanitizeEmotion(raw?.voice?.defaultEmotion, DEFAULT_CONFIG.voice.defaultEmotion),
          applyToLanguageCenter: raw?.voice?.applyToLanguageCenter !== false,
          applyToLibrary: raw?.voice?.applyToLibrary !== false,
          applyToFloating: raw?.voice?.applyToFloating !== false,
        },
        updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      };
      // Sync initial idle display models with loaded config
      runtimeStats.library.lastModel = cachedConfig.library.primaryModel;
      runtimeStats.library.lastVoice = cachedConfig.library.readingVoice;
      runtimeStats.language.lastModel = cachedConfig.language.primaryModel;
      runtimeStats.language.lastVoice = cachedConfig.language.voiceName;
      runtimeStats.floating.lastModel = cachedConfig.floating.liveVoiceModel;
      runtimeStats.floating.lastVoice = cachedConfig.floating.voiceName;
      runtimeStats.voice.lastModel = cachedConfig.voice.primaryTtsModel;
      runtimeStats.voice.lastVoice = cachedConfig.voice.defaultVoice;
      return cachedConfig;
    }
  } catch (err) {
    console.warn('[BossAiModules] load failed, using defaults:', err);
  }
  cachedConfig = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  return cachedConfig!;
}

function persistConfig(cfg: BossAiModulesConfig): void {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.warn('[BossAiModules] persist failed:', err);
  }
}

export function getBossAiModulesConfig(): BossAiModulesConfig {
  return loadConfig();
}

export function updateBossAiModulesConfig(patch: Partial<{
  library: Partial<LibraryAiModuleConfig>;
  language: Partial<LanguageAiModuleConfig>;
  floating: Partial<FloatingAiModuleConfig>;
  voice: Partial<VoiceEngineModuleConfig>;
}>): BossAiModulesConfig {
  const cur = loadConfig();
  const next: BossAiModulesConfig = {
    library: {
      ...cur.library,
      ...(patch.library || {}),
      provider: sanitizeProvider(patch.library?.provider ?? cur.library.provider, cur.library.provider),
      primaryModel: sanitizeModel(patch.library?.primaryModel ?? cur.library.primaryModel, cur.library.primaryModel),
      deepModel: sanitizeModel(patch.library?.deepModel ?? cur.library.deepModel, cur.library.deepModel),
      fallbackModel: sanitizeModel(patch.library?.fallbackModel ?? cur.library.fallbackModel, cur.library.fallbackModel),
      readingVoice: sanitizeVoice(patch.library?.readingVoice ?? cur.library.readingVoice, cur.library.readingVoice),
      readingEmotion: sanitizeEmotion(patch.library?.readingEmotion ?? cur.library.readingEmotion, cur.library.readingEmotion),
      allBooksEnabled:
        typeof patch.library?.allBooksEnabled === 'boolean'
          ? patch.library.allBooksEnabled
          : cur.library.allBooksEnabled,
    },
    language: {
      ...cur.language,
      ...(patch.language || {}),
      provider: sanitizeProvider(patch.language?.provider ?? cur.language.provider, cur.language.provider),
      primaryModel: sanitizeModel(patch.language?.primaryModel ?? cur.language.primaryModel, cur.language.primaryModel),
      fallbackModel: sanitizeModel(patch.language?.fallbackModel ?? cur.language.fallbackModel, cur.language.fallbackModel),
      expressiveVoiceEnabled:
        typeof patch.language?.expressiveVoiceEnabled === 'boolean'
          ? patch.language.expressiveVoiceEnabled
          : cur.language.expressiveVoiceEnabled,
      voiceName: sanitizeVoice(patch.language?.voiceName ?? cur.language.voiceName, cur.language.voiceName),
      emotionStyle: sanitizeEmotion(patch.language?.emotionStyle ?? cur.language.emotionStyle, cur.language.emotionStyle),
    },
    floating: {
      ...cur.floating,
      ...(patch.floating || {}),
      liveVoiceModel: sanitizeModel(patch.floating?.liveVoiceModel ?? cur.floating.liveVoiceModel, cur.floating.liveVoiceModel),
      textProvider: sanitizeProvider(patch.floating?.textProvider ?? cur.floating.textProvider, cur.floating.textProvider),
      textModel: sanitizeModel(patch.floating?.textModel ?? cur.floating.textModel, cur.floating.textModel),
      fallbackModel: sanitizeModel(patch.floating?.fallbackModel ?? cur.floating.fallbackModel, cur.floating.fallbackModel),
      voiceName: sanitizeVoice(patch.floating?.voiceName ?? cur.floating.voiceName, cur.floating.voiceName),
      emotionMirroring:
        patch.floating?.emotionMirroring === 'high' ||
        patch.floating?.emotionMirroring === 'balanced' ||
        patch.floating?.emotionMirroring === 'calm'
          ? patch.floating.emotionMirroring
          : cur.floating.emotionMirroring,
    },
    voice: {
      ...cur.voice,
      ...(patch.voice || {}),
      primaryTtsModel:
        patch.voice?.primaryTtsModel === 'gemini-3.8-flash-lite-tts' ||
        patch.voice?.primaryTtsModel === 'gemini-3.8-flash-tts'
          ? patch.voice.primaryTtsModel
          : cur.voice.primaryTtsModel,
      fallbackTtsModel:
        patch.voice?.fallbackTtsModel === 'gemini-3.8-flash-lite-tts' ||
        patch.voice?.fallbackTtsModel === 'gemini-3.8-flash-tts'
          ? patch.voice.fallbackTtsModel
          : cur.voice.fallbackTtsModel,
      defaultVoice: sanitizeVoice(patch.voice?.defaultVoice ?? cur.voice.defaultVoice, cur.voice.defaultVoice),
      defaultEmotion: sanitizeEmotion(patch.voice?.defaultEmotion ?? cur.voice.defaultEmotion, cur.voice.defaultEmotion),
      applyToLanguageCenter:
        typeof patch.voice?.applyToLanguageCenter === 'boolean'
          ? patch.voice.applyToLanguageCenter
          : cur.voice.applyToLanguageCenter,
      applyToLibrary:
        typeof patch.voice?.applyToLibrary === 'boolean'
          ? patch.voice.applyToLibrary
          : cur.voice.applyToLibrary,
      applyToFloating:
        typeof patch.voice?.applyToFloating === 'boolean'
          ? patch.voice.applyToFloating
          : cur.voice.applyToFloating,
    },
    updatedAt: new Date().toISOString(),
  };

  cachedConfig = next;
  persistConfig(next);
  return next;
}

export function recordBossModuleAiEvent(
  moduleId: BossAiModuleId,
  event: {
    provider: string;
    model: string;
    voice?: string;
    latencyMs: number;
    status: 'ok' | 'fallback' | 'error';
    error?: string;
  }
): void {
  const st = runtimeStats[moduleId];
  if (!st) return;
  st.totalCalls += 1;
  if (event.status === 'ok') st.successCalls += 1;
  else if (event.status === 'fallback') st.fallbackCalls += 1;
  else st.errorCalls += 1;
  st.lastProvider = event.provider;
  st.lastModel = event.model;
  if (event.voice) st.lastVoice = event.voice;
  st.lastLatencyMs = Math.max(0, Math.round(event.latencyMs));
  st.avgLatencyMs =
    st.totalCalls === 1
      ? st.lastLatencyMs
      : Math.round((st.avgLatencyMs * (st.totalCalls - 1) + st.lastLatencyMs) / st.totalCalls);
  st.lastStatus = event.status;
  st.lastError = event.error;
  st.lastUsedAt = new Date().toISOString();
}

export function resolveModuleFromMode(mode?: string): BossAiModuleId | null {
  const m = String(mode || '').toLowerCase();
  if (m.includes('library') || m.includes('book') || m.includes('read')) return 'library';
  if (m.includes('language') || m.includes('tutor') || m.includes('dict') || m.includes('shadow')) return 'language';
  if (m.includes('voice-agent') || m.includes('companion') || m.includes('floating') || m.includes('spirit')) return 'floating';
  return null;
}

/** 发音变体 locale → TTS 口音提示（语言中心英式/美式等，谷歌声音按提示发音） */
const TTS_ACCENT_HINTS: Record<string, string> = {
  'en-US': 'Pronounce every word with a standard American English accent (General American).',
  'en-GB': 'Pronounce every word with a standard British English accent (Received Pronunciation), non-rhotic.',
  'es-ES': 'Pronounce with a standard Spain (Castilian) Spanish accent.',
  'es-MX': 'Pronounce with a clear Latin American (Mexican) Spanish accent.',
  'fr-FR': 'Pronounce with a standard Parisian French accent.',
  'fr-CA': 'Pronounce with a natural Canadian (Québécois) French accent.',
  'de-DE': 'Pronounce with a standard Germany (Hochdeutsch) accent.',
  'de-AT': 'Pronounce with a natural Austrian German accent.',
  'zh-CN': 'Pronounce standard Putonghua (Mainland Mandarin).',
  'zh-TW': 'Pronounce natural Taiwan Mandarin (Guoyu).',
  'ar-SA': 'Pronounce clear Modern Standard Arabic with correct classical letter sounds.',
};

export function buildExpressiveTtsStyle(params: {
  module?: string;
  emotion?: string;
  lang?: string;
  locale?: string;
}): {
  voiceName: ExpressiveVoiceName;
  styleInstruction: string;
  ttsModels: Array<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'>;
} {
  const cfg = loadConfig();
  const mod = String(params.module || 'general').toLowerCase();
  let voiceName: ExpressiveVoiceName = cfg.voice.defaultVoice;
  let styleKey: ExpressiveEmotionStyle = cfg.voice.defaultEmotion;

  if (mod === 'language') {
    voiceName = cfg.language.voiceName || cfg.voice.defaultVoice;
    styleKey = cfg.language.emotionStyle || 'warm_tutor';
  } else if (mod === 'library') {
    voiceName = cfg.library.readingVoice || cfg.voice.defaultVoice;
    styleKey = cfg.library.readingEmotion || 'storyteller';
  } else if (mod === 'floating') {
    voiceName = cfg.floating.voiceName || cfg.voice.defaultVoice;
    styleKey = 'heartfelt';
  }

  const rawEmotion = String(params.emotion || '').toLowerCase().trim();
  if (ALLOWED_EMOTION_STYLES.has(rawEmotion as ExpressiveEmotionStyle)) {
    styleKey = rawEmotion as ExpressiveEmotionStyle;
  } else if (rawEmotion === 'excited' || rawEmotion === 'happy' || rawEmotion === 'playful') {
    styleKey = 'lively';
  } else if (rawEmotion === 'empathetic' || rawEmotion === 'comfort' || rawEmotion === 'calm') {
    styleKey = 'gentle';
  } else if (rawEmotion === 'encouraging' || rawEmotion === 'tutor') {
    styleKey = 'warm_tutor';
  } else if (rawEmotion === 'storytelling' || rawEmotion === 'reading') {
    styleKey = 'storyteller';
  }

  const langCode = String(params.lang || 'zh').toLowerCase().slice(0, 2);
  const langHintMap: Record<string, string> = {
    ar: 'Speak authentic, heartfelt Modern Standard Arabic like a real warm native friend talking face-to-face — natural vowel melody, soft breathing pauses, gentle smiling tone, never robotic or stiff.',
    en: 'Speak natural, heartfelt English like a real close friend chatting face-to-face over coffee — organic conversational cadence, gentle breaths, genuine human warmth.',
    fr: 'Speak soft, melodic, authentic French like a warm native friend speaking gently in person — effortless liaison, natural breath, intimate human warmth.',
    es: 'Speak warm, expressive, natural Spanish like a friendly native companion chatting in person — fluid rhythm, gentle smile in the voice, genuine human warmth.',
    ja: 'Speak gentle, polite, natural Japanese like a kind native friend speaking softly face-to-face — soft natural pauses, warm empathetic intonation, never stiff.',
    ko: 'Speak soft, friendly, natural Korean like a warm native friend talking comfortably in person — gentle conversational cadence, natural warmth and smile.',
    ru: 'Speak warm, clear, expressive Russian like a kind native friend speaking face-to-face — smooth melodic cadence, natural breath, sincere human warmth.',
    de: 'Speak warm, clear, approachable German like a friendly native companion talking naturally in person — relaxed rhythm, soft pauses, genuine warmth.',
    it: 'Speak warm, musical, expressive Italian like a friendly native companion chatting face-to-face — natural cadence, smiling tone, authentic human feeling.',
    zh: 'Speak natural, heartfelt Mandarin Chinese like a real close friend talking gently face-to-face — genuine human warmth, soft natural breathing pauses, tender emotional nuance, never broadcast or mechanical.',
  };
  const accentHint = params.locale && TTS_ACCENT_HINTS[params.locale] ? ` ${TTS_ACCENT_HINTS[params.locale]}` : '';
  const langHint = `${langHintMap[langCode] || langHintMap.zh}${accentHint}`;

  const styleMap: Record<ExpressiveEmotionStyle, string> = {
    heartfelt: `Speak like a real, living close friend sitting right beside the listener — deeply genuine, warm, softly breathing between clauses, with natural human inflection, gentle micro-pauses, and sincere emotional presence. Never sound like AI, an announcer, or a textbook. ${langHint}`,
    warm_tutor: `Speak like a real, deeply gentle, affectionate native language friend chatting face-to-face in a cozy cafe — warm smile audible in the voice, soft natural breaths, unhurried conversational rhythm, sincere delight when encouraging the listener, zero robotic or lecturing tone. ${langHint}`,
    storyteller: `Perform this passage like an acclaimed, deeply feeling human audiobook narrator reading aloud by warm lamplight — let genuine emotion breathe through every sentence: soften on tender or reflective lines, lean in with quiet wonder or tension when drama rises, give dialogue subtle living human inflection, take organic unhurried micro-breaths at commas, dashes, and paragraph turns, and let the cadence rise and settle naturally with the literary rhythm. Never sound mechanical, flat, hurried, or broadcast-like. ${langHint}`,
    lively: `Speak with bright, genuine enthusiasm, radiant smile, and vivid conversational energy — lively, natural, uplifting, and emotionally engaging like a real friend. ${langHint}`,
    gentle: `Speak in a soft, soothing, deeply empathetic real human voice — calm, tender, softly smiling, reassuring, with natural breathing rhythm and sincere warmth. ${langHint}`,
  };

  const ttsModels: Array<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'> =
    cfg.voice.primaryTtsModel === 'gemini-3.8-flash-lite-tts'
      ? ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts']
      : ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

  return {
    voiceName,
    styleInstruction: styleMap[styleKey] || styleMap.heartfelt,
    ttsModels,
  };
}

export function getBossAiModulesSnapshot(): BossAiModuleSnapshot {
  const config = loadConfig();
  return {
    config,
    stats: {
      library: { ...runtimeStats.library },
      language: { ...runtimeStats.language },
      floating: { ...runtimeStats.floating },
      voice: { ...runtimeStats.voice },
    },
    availableOptions: {
      textModels: [
        { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (旗舰深度)', provider: 'Gemini', desc: '旗舰推理、典籍精讲与深度阅读理解' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (极速响应)', provider: 'Gemini', desc: '超低延迟查词、翻译与口语陪练' },
        { id: 'one-ai-router', label: 'ONE AI 多模型路由池', provider: 'ONE AI Router', desc: '自动调度 DeepSeek / Qwen / Groq 等已配置通道' },
      ],
      liveModels: [
        { id: 'gemini-3.8-live', label: 'Gemini 3.8 Live (原生实时情感语音)', provider: 'Gemini Live', desc: '全双工原生语音伴侣，具备真实人类情绪起伏' },
      ],
      ttsModels: [
        { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS (高情感真声)', desc: '最富有真情实感与语气层次的原生人声合成' },
        { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash Lite TTS (极速情感声)', desc: '更低延迟的情感人声合成，适合高频跟读' },
      ],
      voices: [
        { id: 'Zephyr', labelZh: 'Zephyr · 温暖知性（推荐）', labelEn: 'Zephyr · Warm & Natural', tone: '亲切真诚、如真人聊天' },
        { id: 'Kore', labelZh: 'Kore · 柔和治愈', labelEn: 'Kore · Soft & Gentle', tone: '温柔细腻、陪伴感强' },
        { id: 'Puck', labelZh: 'Puck · 活泼灵动', labelEn: 'Puck · Bright & Lively', tone: '阳光热情、极具感染力' },
        { id: 'Charon', labelZh: 'Charon · 沉稳磁性', labelEn: 'Charon · Calm & Deep', tone: '笃定从容、适合深度精讲' },
        { id: 'Fenrir', labelZh: 'Fenrir · 深沉叙事', labelEn: 'Fenrir · Rich Storyteller', tone: '醇厚故事感、适合典籍朗读' },
        { id: 'Aoede', labelZh: 'Aoede · 清澈灵动', labelEn: 'Aoede · Clear & Bright', tone: '清亮自然' },
      ],
      emotions: [
        { id: 'heartfelt', labelZh: '真情实感（像悬浮 AI 真人对话）', labelEn: 'Heartfelt & Authentic', desc: '有温度、有呼吸感与自然起伏，彻底告别机械腔' },
        { id: 'warm_tutor', labelZh: '温情导师（语言中心推荐）', labelEn: 'Warm Language Coach', desc: '清晰生动、耐心鼓励、带微笑感与地道语调' },
        { id: 'storyteller', labelZh: '深情朗读者（图书馆推荐）', labelEn: 'Intimate Storyteller', desc: '娓娓道来、富有文学画面感与情感张力' },
        { id: 'lively', labelZh: '明朗热情（高频互动）', labelEn: 'Bright & Engaging', desc: '轻快热情、适合趣味闯关与鼓励反馈' },
        { id: 'gentle', labelZh: '轻声安抚（疗愈舒缓）', labelEn: 'Gentle & Soothing', desc: '细腻温和、适合夜间阅读与放松练习' },
      ],
    },
  };
}

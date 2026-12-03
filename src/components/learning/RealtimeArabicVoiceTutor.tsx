import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Globe,
  Hand,
  Heart,
  Loader2,
  MessageSquareQuote,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { AudioLiveClient } from '../ai/audioLiveClient.ts';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  accentVariantsFor,
  getAdaptiveTutorParams,
  isTutorLevelManual,
  isTutorSpeedManual,
  loadTutorAccent,
  loadTutorLevel,
  loadTutorSpeed,
  recordTutorResult,
  saveTutorAccent,
  saveTutorLevel,
  saveTutorSpeed,
  SPEED_OPTIONS,
  SPEED_RATES,
  type TutorSpeed,
} from './tutorPrefs.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { createCompanionLipSyncSource, createCompanionVisemeSource } from '../ai/visemeSource.ts';
import { useConsistentCompanionEdition } from '../ai/companionEditions.ts';
import { FixedCompanionPicker } from '../ai/FixedCompanionPicker.tsx';
import { WaveBars, HeartbeatLine } from '../ui/interactions.tsx';
import { useCompanionLife } from '../ai/companionLife.ts';
import { useAgentUiState } from '../../agent/uiStateManager.ts';
import { analyzeDialogueEmotion } from '../../utils/emotionEngine.ts';
import { stripInternalMarkersOnly } from '../../utils/aiPlainText.ts';

interface LiveCorrectionCard {
  hasError: boolean;
  userSaid: string;
  correctedAr: string;
  correctedWithHarakat: string;
  romanization?: string;
  meaningZh: string;
  gentleTipZh: string;
  praiseZh: string;
  nextReplySuggestions?: NextReplySuggestion[];
}

interface NextReplySuggestion {
  targetText: string;
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  toneTagZh: string;
}

interface TutorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  vocalizedText?: string;
  romanization?: string;
  translationZh?: string;
  nextReplySuggestions?: NextReplySuggestion[];
  coachingLoading?: boolean;
  correction?: LiveCorrectionCard | null;
  analyzing?: boolean;
  timestamp: string;
}

type TutorLevel = 'beginner' | 'intermediate' | 'advanced';
type SessionStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'thinking' | 'fallback_ready';

interface WorldLanguagePreset {
  code: string;
  nameZh: string;
  nativeName: string;
  speechLocale: string;
  isRtl?: boolean;
  greetingText: string;
  greetingVocalized: string;
  greetingRomanization: string;
  greetingZh: string;
  initialSuggestions: NextReplySuggestion[];
}

const WORLD_LANGUAGES: WorldLanguagePreset[] = [
  {
    code: 'ar',
    nameZh: '阿拉伯语',
    nativeName: 'العربية',
    speechLocale: 'ar-SA',
    isRtl: true,
    greetingText: 'السلام عليكم، أهلاً بك يا صديقي! كيف حالك اليوم؟',
    greetingVocalized: 'السَّلَامُ عَلَيْكُمْ، أَهْلاً بِكَ يَا صَدِيقِي! كَيْفَ حَالُكَ الْيَوْمَ؟',
    greetingRomanization: 'as-salāmu ʿalaykum, ahlan bika yā ṣadīqī! kayfa ḥāluka al-yawm?',
    greetingZh: '你好呀（愿你平安），欢迎你朋友！你今天过得怎么样？',
    initialSuggestions: [
      {
        targetText: 'وعليكم السلام، أنا بخير والحمد لله، وأنت؟',
        vocalizedText: 'وَعَلَيْكُمُ السَّلَامُ، أَنَا بِخَيْرٍ وَالْحَمْدُ لِلَّهِ، وَأَنْتَ؟',
        romanization: 'wa ʿalaykum as-salām, anā bi-khayr wa-l-ḥamdu lillāh, wa anta?',
        translationZh: '你也好，我很好，谢谢，你呢？',
        toneTagZh: '最自然接话',
      },
      {
        targetText: 'وعليكم السلام، أنا سعيد جداً بالتحدث معك اليوم',
        vocalizedText: 'وَعَلَيْكُمُ السَّلَامُ، أَنَا سَعِيدٌ جِدّاً بِالتَّحَدُّثِ مَعَكَ الْيَوْمَ',
        romanization: 'wa ʿalaykum as-salām, anā saʿīdun jiddan bi-t-taḥadduthi maʿaka al-yawm',
        translationZh: '你也好，今天能和你聊天我特别开心。',
        toneTagZh: '温柔回应',
      },
      {
        targetText: 'أهلاً بك، أريد أن أتدرب على اللغة العربية معك',
        vocalizedText: 'أَهْلاً بِكَ، أُرِيدُ أَنْ أَتَدَرَّبَ عَلَى اللُّغَةِ الْعَرَبِيَّةِ مَعَكَ',
        romanization: 'ahlan bika, urīdu an atadarraba ʿalā al-lughati al-ʿarabiyyati maʿak',
        translationZh: '你好呀，我想和你一起练习阿拉伯语。',
        toneTagZh: '开启练习',
      },
    ],
  },
  {
    code: 'en',
    nameZh: '英语',
    nativeName: 'English',
    speechLocale: 'en-US',
    greetingText: 'Hey there! It is so lovely to talk with you today. How are you feeling?',
    greetingVocalized: 'Hey there! It is so lovely to talk with you today. How are you feeling?',
    greetingRomanization: 'Hey there · so lovely to talk with you today',
    greetingZh: '嗨，今天能和你聊天真开心！你现在感觉怎么样？',
    initialSuggestions: [
      {
        targetText: 'I am doing great, thank you! How has your day been?',
        vocalizedText: 'I am doing great, thank you! How has your day been?',
        romanization: 'I’m doing great, thank you! How’s your day been?',
        translationZh: '我挺好的，谢谢你！你今天过得怎么样？',
        toneTagZh: '最自然接话',
      },
      {
        targetText: 'I feel relaxed today and I want to practice speaking with you.',
        vocalizedText: 'I feel relaxed today and I want to practice speaking with you.',
        romanization: 'I feel relaxed today / practice speaking with you',
        translationZh: '我今天很放松，想和你一起练练口语。',
        toneTagZh: '温柔回应',
      },
    ],
  },
  {
    code: 'fr',
    nameZh: '法语',
    nativeName: 'Français',
    speechLocale: 'fr-FR',
    greetingText: 'Bonjour ! Je suis ravi de discuter avec toi aujourd’hui. Comment ça va ?',
    greetingVocalized: 'Bonjour ! Je suis ravi de discuter avec toi aujourd’hui. Comment ça va ?',
    greetingRomanization: 'Bon-zhoor! Zhe swee ra-vee de dis-ku-tay a-vek twa. Ko-man sa va?',
    greetingZh: '你好呀！今天能和你聊天我好开心，你过得怎么样？',
    initialSuggestions: [
      {
        targetText: 'Bonjour ! Ça va très bien, merci, et toi ?',
        vocalizedText: 'Bonjour ! Ça va très bien, merci, et toi ?',
        romanization: 'Bon-zhoor! Sa va tray byan, mer-see, ay twa?',
        translationZh: '你好！我非常好，谢谢，你呢？',
        toneTagZh: '最自然接话',
      },
      {
        targetText: 'Je suis très content de pratiquer le français avec toi.',
        vocalizedText: 'Je suis très content de pratiquer le français avec toi.',
        romanization: 'Zhe swee tray kon-tan de pra-tee-kay le fran-say a-vek twa',
        translationZh: '我很高兴能和你一起练习法语。',
        toneTagZh: '温柔回应',
      },
    ],
  },
  {
    code: 'es',
    nameZh: '西班牙语',
    nativeName: 'Español',
    speechLocale: 'es-ES',
    greetingText: '¡Hola! Qué alegría hablar contigo hoy. ¿Cómo estás?',
    greetingVocalized: '¡Hola! Qué alegría hablar contigo hoy. ¿Cómo estás?',
    greetingRomanization: 'O-la! Kay a-le-gree-a a-blar kon-tee-go oy. Ko-mo es-tas?',
    greetingZh: '你好呀！今天能和你聊天真开心，你怎么样？',
    initialSuggestions: [
      {
        targetText: '¡Hola! Estoy muy bien, gracias. ¿Y tú cómo estás?',
        vocalizedText: '¡Hola! Estoy muy bien, gracias. ¿Y tú cómo estás?',
        romanization: 'O-la! Es-toy mwee byen, gra-syas. Ee too ko-mo es-tas?',
        translationZh: '你好！我很好，谢谢。你怎么样？',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'ja',
    nameZh: '日语',
    nativeName: '日本語',
    speechLocale: 'ja-JP',
    greetingText: 'こんにちは！今日もお話しできて嬉しいです。お元気ですか？',
    greetingVocalized: 'こんにちは！今日（きょう）もお話（はな）しできて嬉（うれ）しいです。お元気（げんき）ですか？',
    greetingRomanization: 'Konnichiwa! Kyou mo ohanashi dekite ureshii desu. Ogenki desu ka?',
    greetingZh: '你好呀！今天也能和你聊天真开心，你最近好吗？',
    initialSuggestions: [
      {
        targetText: 'こんにちは、元気ですよ。ありがとうございます。',
        vocalizedText: 'こんにちは、元気（げんき）ですよ。ありがとうございます。',
        romanization: 'Konnichiwa, genki desu yo. Arigatou gozaimasu.',
        translationZh: '你好，我很好哦，谢谢你。',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'ko',
    nameZh: '韩语',
    nativeName: '한국어',
    speechLocale: 'ko-KR',
    greetingText: '안녕하세요! 오늘 같이 이야기해서 정말 반가워요. 잘 지내셨어요?',
    greetingVocalized: '안녕하세요! 오늘 같이 이야기해서 정말 반가워요. 잘 지내셨어요?',
    greetingRomanization: 'Annyeonghaseyo! Oneul gachi iyagihaeseo jeongmal bangawoyo. Jal jinaesyeosseoyo?',
    greetingZh: '你好呀！今天能一起聊天真的好开心，你最近过得好吗？',
    initialSuggestions: [
      {
        targetText: '안녕하세요! 네, 잘 지내고 있어요. 오늘 기분이 좋아요.',
        vocalizedText: '안녕하세요! 네, 잘 지내고 있어요. 오늘 기분이 좋아요.',
        romanization: 'Annyeonghaseyo! Ne, jal jinaego isseoyo. Oneul gibuni joayo.',
        translationZh: '你好！嗯，我过得很好，今天心情很不错。',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'ru',
    nameZh: '俄语',
    nativeName: 'Русский',
    speechLocale: 'ru-RU',
    greetingText: 'Привет! Очень приятно поговорить с тобой сегодня. Как твои дела?',
    greetingVocalized: 'Привет! Очень приятно поговорить с тобой сегодня. Как твои дела?',
    greetingRomanization: 'Privet! Ochen priyatno pogovorit s toboy segodnya. Kak tvoi dela?',
    greetingZh: '你好呀！今天和你聊天真开心，你近来怎么样？',
    initialSuggestions: [
      {
        targetText: 'Привет! У меня всё хорошо, спасибо. А как у тебя?',
        vocalizedText: 'Привет! У меня всё хорошо, спасибо. А как у тебя?',
        romanization: 'Privet! U menya vsyo khorosho, spasibo. A kak u tebya?',
        translationZh: '你好！我一切都很好，谢谢。你呢？',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'de',
    nameZh: '德语',
    nativeName: 'Deutsch',
    speechLocale: 'de-DE',
    greetingText: 'Hallo! Schön, heute mit dir zu sprechen. Wie geht es dir?',
    greetingVocalized: 'Hallo! Schön, heute mit dir zu sprechen. Wie geht es dir?',
    greetingRomanization: 'Ha-lo! Shoen, hoy-te mit deer tsu shpre-khen. Vee gayt es deer?',
    greetingZh: '你好呀！今天能和你聊天真好，你过得怎么样？',
    initialSuggestions: [
      {
        targetText: 'Hallo! Mir geht es gut, danke. Und wie geht es dir?',
        vocalizedText: 'Hallo! Mir geht es gut, danke. Und wie geht es dir?',
        romanization: 'Ha-lo! Meer gayt es goot, dan-ke. Unt vee gayt es deer?',
        translationZh: '你好！我很好，谢谢。你呢？',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'it',
    nameZh: '意大利语',
    nativeName: 'Italiano',
    speechLocale: 'it-IT',
    greetingText: 'Ciao! Che piacere parlare con te oggi. Come stai?',
    greetingVocalized: 'Ciao! Che piacere parlare con te oggi. Come stai?',
    greetingRomanization: 'Chao! Ke pya-che-re par-la-re kon te o-jee. Ko-me sta-ee?',
    greetingZh: '你好呀！今天能和你聊天太开心了，你怎么样？',
    initialSuggestions: [
      {
        targetText: 'Ciao! Sto molto bene, grazie. E tu come stai?',
        vocalizedText: 'Ciao! Sto molto bene, grazie. E tu come stai?',
        romanization: 'Chao! Sto mol-to be-ne, gra-tsye. E too ko-me sta-ee?',
        translationZh: '你好！我非常好，谢谢。你怎么样？',
        toneTagZh: '最自然接话',
      },
    ],
  },
  {
    code: 'zh',
    nameZh: '中文',
    nativeName: '普通话',
    speechLocale: 'zh-CN',
    greetingText: '你好呀，今天过得轻松吗？想和我聊聊什么呢？',
    greetingVocalized: '你好呀，今天过得轻松吗？想和我聊聊什么呢？',
    greetingRomanization: 'Nǐ hǎo ya, jīntiān guò de qīngsōng ma?',
    greetingZh: '温柔中文自由聊天与表达润色',
    initialSuggestions: [
      {
        targetText: '今天心情挺不错的，刚忙完想轻松聊聊天。',
        vocalizedText: '今天心情挺不错的，刚忙完想轻松聊聊天。',
        romanization: 'Jīntiān xīnqíng tǐng bùcuò de',
        translationZh: '自然放松开场',
        toneTagZh: '温柔回应',
      },
    ],
  },
];

const SCENARIOS = [
  { id: 'daily', labelZh: '日常温柔聊天', labelEn: 'Warm Daily Chat' },
  { id: 'cafe', labelZh: '咖啡馆邂逅', labelEn: 'At the Cafe' },
  { id: 'travel', labelZh: '旅行问路点餐', labelEn: 'Travel & Dining' },
  { id: 'books', labelZh: '聊小说与生活', labelEn: 'Books & Life' },
  { id: 'intro', labelZh: '交友自我介绍', labelEn: 'Making Friends' },
];

const LEVELS: Array<{ id: TutorLevel; labelZh: string; labelEn: string }> = [
  { id: 'beginner', labelZh: '入门慢速', labelEn: 'Gentle Slow' },
  { id: 'intermediate', labelZh: '日常自然', labelEn: 'Natural Daily' },
  { id: 'advanced', labelZh: '母语流利', labelEn: 'Fluent' },
];

// 2026-12-01 Boss 定版：用户侧永不出现额度墙。服务端错误文案若带额度/配额/
// 密钥/限流等内部状态，一律换成本地自然兜底文案（服务端已净化，此为双保险）。
function cleanCoachErrorText(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  if (!s || s.length > 60) return fallback;
  if (/额度|配额|quota|RESOURCE_EXHAUSTED|rate[- ]?limit|DEEPSEEK_API_KEY|API Key|429|gemini|deepseek|openrouter|ollama/i.test(s)) return fallback;
  return s;
}

function formatClock(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function appendTranscriptChunk(prev: string, incoming: string): string {
  const chunk = String(incoming || '');
  if (!chunk) return prev;
  if (!prev) return chunk.trimStart();
  const prevEnd = prev[prev.length - 1];
  const nextStart = chunk[0];
  // Gemini Live streams sub-word fragments (especially Arabic/CJK); avoid splitting words with stray spaces
  if (/\s/.test(prevEnd) || /\s/.test(nextStart)) {
    return `${prev}${chunk}`.replace(/\s{2,}/g, ' ');
  }
  const bothAsciiWord = /[A-Za-z0-9]/.test(prevEnd) && /[A-Za-z0-9]/.test(nextStart);
  const punctBeforeWord = /[.!?,;:،؟]/.test(prevEnd) && !/[.!?,;:،؟]/.test(nextStart);
  // Arabic word-boundary repair (2026-12-03): Live deltas often arrive without
  // the leading space. A chunk after a non-connecting letter (ا د ذ ر ز و ة ى ء…)
  // or starting with the definite article ال is a new word — separate it.
  const prevIsArabicNonConnector = /[اأإآدذرزوؤةىء]/.test(prevEnd);
  const chunkStartsArabicWord = /^ال/.test(chunk) || /^[وفبلك]ال/.test(chunk);
  const arabicNeedsSpace =
    (prevIsArabicNonConnector || chunkStartsArabicWord) && /[؀-ۿ]/.test(nextStart);
  return punctBeforeWord || arabicNeedsSpace ? `${prev} ${chunk}` : bothAsciiWord ? `${prev}${chunk}` : `${prev}${chunk}`;
}

export const RealtimeArabicVoiceTutor: React.FC<{ lang: Language; memberNumber?: string }> = ({ lang, memberNumber }) => {
  // 固定 5 位伴侣全局实时同步（女 2 位 + 男 3 位）
  const [tutorCompanionEdition, setTutorCompanionId] = useConsistentCompanionEdition(memberNumber);
  // 十套衣服自动轮换（用户定版 2026-11-26）：陪练头像与悬浮/AI 中心同一套生活系统
  const tutorAgentSnap = useAgentUiState();
  const tutorLife = useCompanionLife(tutorCompanionEdition, tutorAgentSnap.liveWeather ?? null);
  const isZh = lang === 'zh';
  const [targetLangCode, setTargetLangCode] = useState<string>('ar');
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[0].id);
  // 熟练度/语速/发音变体（用户定版 2026-11-28）：选择记住，下次打开自动沿用
  const [level, setLevel] = useState<TutorLevel>(() => loadTutorLevel());
  const [tutorSpeed, setTutorSpeed] = useState<TutorSpeed>(() => loadTutorSpeed());
  const [tutorAccent, setTutorAccent] = useState<string>(() => loadTutorAccent('ar'));
  const tutorSpeedRef = useRef<TutorSpeed>(tutorSpeed);
  useEffect(() => { tutorSpeedRef.current = tutorSpeed; }, [tutorSpeed]);
  const tutorAccentRef = useRef<string>(tutorAccent);
  useEffect(() => { tutorAccentRef.current = tutorAccent; }, [tutorAccent]);
  // 等待时长按熟练度分级（第 3 批）：兜底识别静默判定用 ref 读最新水平
  const levelRef = useRef<TutorLevel>(level);
  useEffect(() => { levelRef.current = level; }, [level]);
  // 切换语言时，发音变体跟随该语言上次保存的选择
  useEffect(() => {
    setTutorAccent(loadTutorAccent(targetLangCode));
  }, [targetLangCode]);
  // 陪练自适应（Round 2B）：学员没手动锁定时，按近 20 题正确率同步语速/熟练度档
  //（等待时长随熟练度走既有分级）；手动选过则锁定，自适应不覆盖。
  const applyAdaptiveTutor = useCallback(() => {
    const params = getAdaptiveTutorParams(targetLangCode);
    if (!isTutorLevelManual()) setLevel(params.level);
    if (!isTutorSpeedManual()) setTutorSpeed(params.speed);
  }, [targetLangCode]);
  useEffect(() => {
    applyAdaptiveTutor();
  }, [applyAdaptiveTutor]);
  // 陪练声音默认低沉男声 Charon（用户定版：像真人一样低沉自然），用户在下拉里改过才用改过的
  const [tutorVoice, setTutorVoice] = useState<string>(() => { try { return localStorage.getItem('eo-tutor-voice-v3') || 'Charon'; } catch { return 'Charon'; } });
  const lastTutorEditionIdRef = useRef<string | null>(tutorCompanionEdition.id);
  useEffect(() => {
    if (tutorCompanionEdition.id !== lastTutorEditionIdRef.current) {
      lastTutorEditionIdRef.current = tutorCompanionEdition.id;
      try {
        if (!localStorage.getItem('eo-tutor-voice-v3')) setTutorVoice('Charon');
      } catch { setTutorVoice('Charon'); }
    }
  }, [tutorCompanionEdition]);
  // 始终持有最新选中的声音，避免各 useCallback 闭包捕获到初始值（曾导致选了低沉男声仍是女声）
  const tutorVoiceRef = useRef<string>(tutorVoice);
  useEffect(() => { tutorVoiceRef.current = tutorVoice; }, [tutorVoice]);
  const [status, setStatus] = useState<SessionStatus>('idle');
  // 会话进行中伙伴必须醒着：被叫醒时穿当日轮换套，不用睡觉图（与悬浮伙伴同规则）
  const tutorEffectiveActivity = tutorLife.activity === 'sleep' && status !== 'idle' ? 'study' : tutorLife.activity;
  const tutorEffectiveOutfitKey = tutorEffectiveActivity !== tutorLife.activity
    ? (tutorLife.isBaseOutfit ? 'base' : 'daily')
    : tutorLife.outfitKey;
  const tutorEffectiveAvatarSrc = tutorEffectiveActivity !== tutorLife.activity
    ? tutorLife.dailyAvatarSrc
    : tutorLife.avatarSrc;
  const [liveMode, setLiveMode] = useState<'gemini_live' | 'fallback_voice'>('gemini_live');
  const [notice, setNotice] = useState<string>('');
  const [turns, setTurns] = useState<TutorTurn[]>([]);
  const [liveUserDraft, setLiveUserDraft] = useState<string>('');
  const [liveTutorDraft, setLiveTutorDraft] = useState<string>('');
  const [textInput, setTextInput] = useState<string>('');
  const [fallbackListening, setFallbackListening] = useState<boolean>(false);
  const [sendingText, setSendingText] = useState<boolean>(false);
  const [waveBars, setWaveBars] = useState<number[]>([0.14, 0.22, 0.3, 0.18, 0.26, 0.2, 0.14]);
  const [tutorOutputLevel, setTutorOutputLevel] = useState(0);
  const [encouragementCount, setEncouragementCount] = useState<number>(0);

  // Dynamic per-turn teaching suggestions (NEVER frozen on opening greeting once conversation begins!)
  const [dynamicSuggestions, setDynamicSuggestions] = useState<NextReplySuggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState<boolean>(false);
  const [suggestionsError, setSuggestionsError] = useState<string>('');
  const [suggestionsContextZh, setSuggestionsContextZh] = useState<string>('');
  const [liveTutorPartialZh, setLiveTutorPartialZh] = useState<string>('');
  // 2026-11-30 删繁就简：情境/熟练度/发音/语速/声音收进极简设置，默认不出现；
  // 功能保留后台自动适配（手动改过才锁定，自适应逻辑不变）。
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  // 纠错卡详情（转写/意思/小建议）默认收起，点开才展开，不往对话流里塞讲解
  const [expandedCorrectionIds, setExpandedCorrectionIds] = useState<Set<string>>(new Set());

  const wsRef = useRef<WebSocket | null>(null);
  const audioClientRef = useRef<AudioLiveClient | null>(null);
  // Web Audio API 实时音频流口型分析器
  const tutorLipSyncSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionLipSyncSource>>) | null>(null);
  if (!tutorLipSyncSourceRef.current) {
    tutorLipSyncSourceRef.current = createCompanionLipSyncSource(() => audioClientRef.current?.getLipSyncFrame() ?? null);
  }
  // 逐音口型（用户定版 2026-11-28）：实时语音按频谱逐音判口型
  const tutorVisemeSourceRef = useRef<(() => ReturnType<ReturnType<typeof createCompanionVisemeSource>>) | null>(null);
  if (!tutorVisemeSourceRef.current) {
    tutorVisemeSourceRef.current = createCompanionVisemeSource(() => audioClientRef.current?.getOutputFreqData() ?? null);
  }
  const recognitionRef = useRef<any>(null);
  // Fallback 语音识别「等用户说完」状态机：连续聆听，停顿满 1.2 秒才提交，绝不抢话
  const fallbackWantListeningRef = useRef<boolean>(false);
  const fallbackSubmittedRef = useRef<boolean>(false);
  const fallbackSilenceTimerRef = useRef<number | null>(null);
  const fallbackTranscriptRef = useRef<string>('');
  const finishFallbackUtteranceRef = useRef<() => void>(() => {});
  const liveUserTextRef = useRef<string>('');
  const liveTutorTextRef = useRef<string>('');
  const dropAudioUntilRef = useRef<number>(0);
  const waveTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeSessionRef = useRef<boolean>(false);
  const liveReadyHandledRef = useRef<boolean>(false);
  const turnsRef = useRef<TutorTurn[]>([]);
  const dynamicSuggestionsRef = useRef<NextReplySuggestion[]>([]);
  const suggestionSeqRef = useRef<number>(0);

  // Instant-parallel mid-speech coaching refs: prepare "下一句你可以这样说" WHILE AI is still speaking!
  const earlyCoachTriggeredRef = useRef<boolean>(false);
  const earlyCoachSentTextRef = useRef<string>('');
  const earlyCoachAppliedTurnRef = useRef<boolean>(false);
  const earlyCoachTimerRef = useRef<number | null>(null);
  const earlyCoachAbortRef = useRef<AbortController | null>(null);
  const lastFastNextPromptKeyRef = useRef<string>('');
  const liveTutorPartialZhRef = useRef<string>('');
  // 2026-11-30 加速：追踪 fast-next 是否还在飞（陪练说完时若还在飞，coach 不再
  // 重复生成建议句、只补翻译，避免双调用竞速与卡片闪烁）；coach 已应用建议句后，
  // 迟到的 fast-next 不再覆盖。
  const earlyCoachInFlightRef = useRef<boolean>(false);
  const coachAppliedTurnRef = useRef<boolean>(false);
  // 延迟账实测：陪练说完（turn_complete）→建议句上屏的毫秒数，存 window 供真机查看
  const tutorSpeechEndAtRef = useRef<number>(0);
  // 2026-12-03 对齐修复：当前上屏建议句是否只是即时通道的内置占位句；
  // 是则 coach 的贴合句回来时必须无条件替换，不再被「草稿没长多少」挡住。
  const suggestionsFromInstantRef = useRef<boolean>(false);

  // Predictive WebSocket Streaming PCM state (sub-second emotional voice replies in ALL modes)
  const speculateTimerRef = useRef<number | null>(null);
  const lastSpeculatedDraftRef = useRef<string>('');
  const liveModeRef = useRef<'gemini_live' | 'fallback_voice'>('gemini_live');
  const activePredictiveTurnRef = useRef<{
    turnId: string;
    userTurnId: string;
    assistantTurnId: string | null;
    userText: string;
    accumulatedText: string;
    speculativeHit: boolean;
    receivedAudio: boolean;
    autoSpeak: boolean;
    reqSeq: number;
  } | null>(null);
  const handlePredictiveWsMessageRef = useRef<(msg: any) => boolean>(() => false);

  useEffect(() => {
    liveModeRef.current = liveMode;
  }, [liveMode]);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    dynamicSuggestionsRef.current = dynamicSuggestions;
    // 延迟账实测：陪练说完 → 建议句上屏（负数 = 陪练还没说完就已上屏，即达标）
    if (tutorSpeechEndAtRef.current > 0 && dynamicSuggestions.length > 0) {
      const ms = Math.round(performance.now() - tutorSpeechEndAtRef.current);
      tutorSpeechEndAtRef.current = 0;
      const w = window as unknown as { __oneLangLatency?: Array<{ kind: string; ms: number; at: string }> };
      w.__oneLangLatency = [...(w.__oneLangLatency || []), { kind: 'tutor_end_to_suggestions', ms, at: new Date().toISOString() }].slice(-50);
      console.info(`[LangLatency] 陪练说完→建议句上屏 ${ms}ms`);
    }
  }, [dynamicSuggestions]);

  const langPreset = useMemo(
    () => WORLD_LANGUAGES.find((item) => item.code === targetLangCode) || WORLD_LANGUAGES[0],
    [targetLangCode]
  );

  const scenario = useMemo(
    () => SCENARIOS.find((s) => s.id === scenarioId) || SCENARIOS[0],
    [scenarioId]
  );

  // Only show starter greeting prompts BEFORE the user has started chatting.
  // Once any turn exists, strictly display the freshly generated per-turn dynamicSuggestions!
  const hasConversationStarted = turns.length > 0;
  const displayedSuggestions = useMemo<NextReplySuggestion[]>(() => {
    if (!hasConversationStarted && dynamicSuggestions.length === 0) {
      return langPreset.initialSuggestions;
    }
    return dynamicSuggestions;
  }, [dynamicSuggestions, hasConversationStarted, langPreset.initialSuggestions]);

  // 2026-12-03：记住本会话展示过的全部建议句（此前只报当前一批+开场句，
  // 多轮后旧句掉出名单被服务端当新句再发，导致同一句重复出现）
  const shownSuggestionTextsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const s of dynamicSuggestions) {
      if (s.targetText) shownSuggestionTextsRef.current.add(s.targetText);
    }
  }, [dynamicSuggestions]);

  // 2026-12-03：「备好中」兜底超时——任何路径漏清状态时 15 秒后强制结束，绝不长期挂着
  useEffect(() => {
    if (!suggestionsLoading) return;
    const timer = window.setTimeout(() => setSuggestionsLoading(false), 15_000);
    return () => window.clearTimeout(timer);
  }, [suggestionsLoading]);

  const getPreviousSuggestionTexts = useCallback((): string[] => {
    const current = dynamicSuggestionsRef.current.map((s) => s.targetText);
    const starter = langPreset.initialSuggestions.map((s) => s.targetText);
    const shown = Array.from(shownSuggestionTextsRef.current);
    // 取最近展示的 12 条（2026-12-03：旧写法取最旧 12 条，近期句反而漏掉导致重复）
    return Array.from(new Set([...shown, ...current, ...starter])).slice(-12);
  }, [langPreset.initialSuggestions]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [turns, liveUserDraft, liveTutorDraft]);

  const speakHumanVoice = useCallback(
    (text: string, overrideLang?: string) => {
      const clean = text.trim();
      if (!clean) return;
      void speakExpressively({
        text: clean,
        lang: overrideLang || targetLangCode,
        module: 'language',
        emotion: 'warm_tutor',
        voiceName: tutorVoiceRef.current,
        locale: tutorAccentRef.current || undefined,
        rate: SPEED_RATES[tutorSpeedRef.current],
      });
    },
    [targetLangCode]
  );

  // 口音/语速中途切换真生效（第 3 批）：实时会话进行中改发音变体或语速时，
  // 重新 init 让服务端用新口音/语速重连 Gemini Live（与换声同一套做法）；
  // 兜底预测通道则靠每轮 tutor_speculate/commit 带的新值即时生效。
  const resendTutorInitIfLive = (accent: string, speed: TutorSpeed) => {
    const liveWs = wsRef.current;
    if (liveWs && liveWs.readyState === WebSocket.OPEN && activeSessionRef.current && liveModeRef.current === 'gemini_live') {
      try {
        liveWs.send(JSON.stringify({
          type: 'init',
          sessionMode: 'world-tutor',
          tutorLang: langPreset.code,
          voiceName: tutorVoiceRef.current,
          tutorScenario: scenario.labelZh,
          tutorLevel: level,
          tutorAccent: accent,
          tutorSpeed: speed,
          lang: langPreset.code,
        }));
      } catch {}
    }
  };

  const resetEarlyCoachState = useCallback((options?: { keepInFlight?: boolean }) => {
    if (earlyCoachTimerRef.current) {
      window.clearTimeout(earlyCoachTimerRef.current);
      earlyCoachTimerRef.current = null;
    }
    // keepInFlight：陪练刚说完时 fast-next 还在飞的，让它飞完上屏（比 coach 重发更快），
    // 不中止；其余场景（停会话/换语言）照常中止。
    if (earlyCoachAbortRef.current && !options?.keepInFlight) {
      try {
        earlyCoachAbortRef.current.abort();
      } catch {}
      earlyCoachAbortRef.current = null;
    }
    earlyCoachTriggeredRef.current = false;
    earlyCoachSentTextRef.current = '';
    earlyCoachAppliedTurnRef.current = false;
    coachAppliedTurnRef.current = false;
    suggestionsFromInstantRef.current = false;
    liveTutorPartialZhRef.current = '';
    setLiveTutorPartialZh('');
  }, []);

  // ULTRA-FAST PARALLEL PREDICTIVE COACHING: fires WHILE the AI tutor is STILL SPEAKING
  // so "下一句你可以这样说" appears BEFORE the AI finishes its sentence — ZERO post-reply wait!
  const triggerEarlyFastNextSuggestions = useCallback(
    async (opts: { tutorDraftText?: string; lastUserText?: string; labelMode: 'while_ai_speaking' | 'user_just_spoke' }) => {
      const draft = String(opts.tutorDraftText || '').trim();
      const userLine = String(opts.lastUserText || '').trim();
      if (!draft && !userLine) return;

      // 长度分桶：草稿每长 16 字允许补发一轮（2026-12-03 语音贴合修复：原 40 字桶
      // 让短回复的后半句永远等不到刷新，半句建议一直挂屏），同桶内仍去重
      const dedupeKey = `${opts.labelMode}:${draft.slice(0, 40)}:${userLine.slice(0, 60)}:${Math.floor(draft.length / 16)}`;
      if (dedupeKey === lastFastNextPromptKeyRef.current) return;
      lastFastNextPromptKeyRef.current = dedupeKey;

      if (earlyCoachAbortRef.current) {
        try {
          earlyCoachAbortRef.current.abort();
        } catch {}
      }
      const controller = new AbortController();
      earlyCoachAbortRef.current = controller;

      const reqSeq = ++suggestionSeqRef.current;
      earlyCoachInFlightRef.current = true;
      // Only show spinner if we don't already have cards rendered; never blank out live cards
      setSuggestionsLoading(true);
      setSuggestionsError('');

      const recentHistory = turnsRef.current.slice(-8).map((item) => ({
        role: item.role,
        text: item.text,
      }));
      const lastUserTurn = userLine || [...turnsRef.current].reverse().find((t) => t.role === 'user')?.text || '';
      const previousSuggestions = getPreviousSuggestionTexts();

      // 即时句先行（2026-12-02 定版：AI 回答之前，下一句一定要先出来）：
      // 零 LLM 的即时通道毫秒级返回缓存/内置精选句先上屏，下面的 AI fast-next
      // 并行生成贴合句，回来后无感替换（同 seq 守卫，不闪烁、不清空已有卡片）。
      void (async () => {
        try {
          const instantRes = await fetch('/api/learning/world-live/fast-next-instant', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              tutorDraftText: draft,
              lastUserText: lastUserTurn,
              history: recentHistory,
              previousSuggestions,
              targetLang: targetLangCode,
              level,
            }),
          });
          const instantData = await instantRes.json();
          if (controller.signal.aborted) return;
          const instantSuggestions: NextReplySuggestion[] = Array.isArray(instantData?.nextReplySuggestions)
            ? instantData.nextReplySuggestions
            : [];
          if (
            instantData?.success &&
            instantSuggestions.length > 0 &&
            reqSeq === suggestionSeqRef.current &&
            !coachAppliedTurnRef.current
          ) {
            setDynamicSuggestions(instantSuggestions);
            suggestionsFromInstantRef.current = true;
            setSuggestionsError('');
            if (opts.labelMode === 'while_ai_speaking') {
              earlyCoachAppliedTurnRef.current = true;
            }
            setSuggestionsContextZh(
              isZh ? '下一句已先为你备好，贴合句马上跟上' : 'Your next sentence is ready'
            );
          }
        } catch {
          // 即时通道失败不打扰：下面的 AI fast-next 仍会兜底上屏
        }
      })();

      try {
        const res = await fetch('/api/learning/world-live/fast-next', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            tutorDraftText: draft,
            lastUserText: lastUserTurn,
            history: recentHistory,
            previousSuggestions,
            targetLang: targetLangCode,
            scenario: scenario.labelZh,
            level,
          }),
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (data?.success) {
          if (typeof data.partialTranslationZh === 'string' && data.partialTranslationZh.trim() && draft) {
            const pZh = data.partialTranslationZh.trim();
            liveTutorPartialZhRef.current = pZh;
            setLiveTutorPartialZh(pZh);
          }
          const freshSuggestions: NextReplySuggestion[] = Array.isArray(data.nextReplySuggestions)
            ? data.nextReplySuggestions
            : [];
          if (reqSeq === suggestionSeqRef.current) {
            if (freshSuggestions.length > 0 && !coachAppliedTurnRef.current) {
              setDynamicSuggestions(freshSuggestions);
              // 服务端软截止返回的内置占位句带 instant 标记：coach 贴合句回来必须替换
              suggestionsFromInstantRef.current = Boolean(data.instant);
              if (opts.labelMode === 'while_ai_speaking') {
                earlyCoachAppliedTurnRef.current = true;
              }
              const preview = (data.partialTranslationZh || draft || userLine).slice(0, 20);
              setSuggestionsContextZh(
                isZh
                  ? opts.labelMode === 'while_ai_speaking'
                    ? `对方回答中已提前为你备好下一句（紧扣“${preview}${preview.length >= 20 ? '…' : ''}”）`
                    : `已第一时间根据你说的话提前备好下一句接话`
                  : opts.labelMode === 'while_ai_speaking'
                  ? 'Ready while your partner is still speaking'
                  : 'Prepared instantly for your next turn'
              );
              setSuggestionsError('');
            }
            setSuggestionsLoading(false);
          }
        } else if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsLoading(false);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsLoading(false);
        }
      } finally {
        if (earlyCoachAbortRef.current === controller) {
          earlyCoachInFlightRef.current = false;
        }
      }
    },
    [getPreviousSuggestionTexts, isZh, level, scenario.labelZh, targetLangCode]
  );

  // Enrich any live-streamed AI turn with full Chinese translation, romanization, vocalization, AND seamless suggestion refinement (never blanking already-ready mid-speech prompts!)
  const coachTutorUtteranceInBackground = useCallback(
    async (turnId: string, tutorText: string, options?: { keepReadySuggestions?: boolean; earlySentLen?: number }) => {
      const clean = tutorText.trim();
      if (!clean) return;
      const keepReady = Boolean(options?.keepReadySuggestions && dynamicSuggestionsRef.current.length > 0);
      const reqSeq = keepReady ? suggestionSeqRef.current : ++suggestionSeqRef.current;
      if (!keepReady) {
        setSuggestionsLoading(true);
        setSuggestionsError('');
      }

      const recentHistory = turnsRef.current.slice(-10).map((item) => ({
        role: item.role,
        text: item.text,
      }));
      const lastUserTurn = [...turnsRef.current].reverse().find((t) => t.role === 'user');
      const previousSuggestions = getPreviousSuggestionTexts();

      try {
        const res = await fetch('/api/learning/world-live/coach', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tutorText: clean,
            lastUserText: lastUserTurn?.text || '',
            history: recentHistory,
            previousSuggestions,
            targetLang: targetLangCode,
            scenario: scenario.labelZh,
            level,
          }),
        });
        const data = await res.json();
        if (data?.success && data.coach) {
          const freshSuggestions: NextReplySuggestion[] = Array.isArray(data.coach.nextReplySuggestions)
            ? data.coach.nextReplySuggestions
            : [];
          const patchTurn = (item: TutorTurn): TutorTurn =>
            item.id === turnId
              ? {
                  ...item,
                  coachingLoading: false,
                  vocalizedText: data.coach.vocalizedText || item.text,
                  romanization: data.coach.romanization || '',
                  translationZh: data.coach.translationZh || '',
                  nextReplySuggestions: freshSuggestions,
                }
              : item;
          turnsRef.current = turnsRef.current.map(patchTurn);
          setTurns((prev) => prev.map(patchTurn));
          // Only overwrite suggestions if we didn't already serve them mid-speech OR if the tutor's full reply meaningfully extended beyond the mid-speech draft
          // 2026-12-03 语音贴合修复：半句 fast-next 只看见陪练说到一半的草稿，
          // 生成句答的可能是前半句（问候/铺垫），不是完整问题。coach 是唯一
          // 看见全句的生成，必须无条件替换半句建议——原门槛「全句比草稿长
          // 20 字才替换」让短回复（全句 24–28 字）永远换不掉半句句。
          // 仅当半句触发时草稿已是全句（earlySentLen >= 全句长）才保留先到句防闪烁。
          const draftWasFull =
            typeof options?.earlySentLen === 'number' && options.earlySentLen >= clean.length;
          const meaningfullyExtended =
            suggestionsFromInstantRef.current || !keepReady || !draftWasFull;
          if (reqSeq === suggestionSeqRef.current && meaningfullyExtended) {
            if (freshSuggestions.length > 0) {
              setDynamicSuggestions(freshSuggestions);
              suggestionsFromInstantRef.current = false;
              coachAppliedTurnRef.current = true;
              setSuggestionsContextZh(
                isZh
                  ? `已紧扣对方刚才说的“${(data.coach.translationZh || clean).slice(0, 22)}${(data.coach.translationZh || clean).length > 22 ? '…' : ''}”备好下一句`
                  : 'Updated for what your partner just said'
              );
              setSuggestionsError('');
            }
            setSuggestionsLoading(false);
          } else if (reqSeq === suggestionSeqRef.current) {
            // 2026-12-03：最新一轮请求已落定就必须结束「备好中」，keepReady 分支此前漏清导致长期挂着
            setSuggestionsLoading(false);
          }
          return;
        }
        if (reqSeq === suggestionSeqRef.current) {
          if (!keepReady) {
            setSuggestionsError(cleanCoachErrorText(data?.error, isZh ? '下一句教案生成暂时繁忙，点击右侧重试即可。' : 'Failed to refresh prompts.'));
          }
          setSuggestionsLoading(false);
        }
      } catch {
        if (reqSeq === suggestionSeqRef.current) {
          if (!keepReady) {
            setSuggestionsError(isZh ? '网络波动导致下一句提示未刷新，点击重试即可。' : 'Network issue refreshing next prompts.');
          }
          setSuggestionsLoading(false);
        }
      }
      setTurns((prev) =>
        prev.map((item) => (item.id === turnId ? { ...item, coachingLoading: false } : item))
      );
    },
    [getPreviousSuggestionTexts, isZh, level, scenario.labelZh, targetLangCode]
  );

  // Review any user utterance to celebrate with warm encouragement + gentle refinement card AND immediately teach fresh next sentences!
  const analyzeUtteranceInBackground = useCallback(
    async (turnId: string, userText: string) => {
      const clean = userText.trim();
      if (!clean) return;
      const reqSeq = ++suggestionSeqRef.current;
      setSuggestionsLoading(true);
      setSuggestionsError('');

      const recentHistory = turnsRef.current.slice(-10).map((item) => ({
        role: item.role,
        text: item.text,
      }));
      const previousSuggestions = getPreviousSuggestionTexts();

      try {
        const res = await fetch('/api/learning/world-live/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userText: clean,
            history: recentHistory,
            previousSuggestions,
            targetLang: targetLangCode,
            scenario: scenario.labelZh,
            level,
          }),
        });
        const data = await res.json();
        if (data?.success && data.correction) {
          const correction = data.correction as LiveCorrectionCard;
          // 自适应记账：没出错记对、出错记错；随后按近 20 题正确率调整档位（手动锁定除外）
          recordTutorResult(targetLangCode, !correction.hasError);
          applyAdaptiveTutor();
          setEncouragementCount((c) => c + 1);
          const patchUserTurn = (item: TutorTurn): TutorTurn =>
            item.id === turnId ? { ...item, analyzing: false, correction } : item;
          turnsRef.current = turnsRef.current.map(patchUserTurn);
          setTurns((prev) => prev.map(patchUserTurn));
          const freshSuggestions = Array.isArray(correction.nextReplySuggestions)
            ? correction.nextReplySuggestions
            : [];
          if (reqSeq === suggestionSeqRef.current) {
            if (freshSuggestions.length > 0) {
              setDynamicSuggestions(freshSuggestions);
              suggestionsFromInstantRef.current = false;
              setSuggestionsContextZh(
                isZh
                  ? `已根据你刚才说的“${(correction.meaningZh || clean).slice(0, 20)}${(correction.meaningZh || clean).length > 20 ? '…' : ''}”为你更新下一句教案`
                  : 'Updated based on what you just said'
              );
              setSuggestionsError('');
            }
            setSuggestionsLoading(false);
          }
          return;
        }
        if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsError(cleanCoachErrorText(data?.error, isZh ? '教案更新暂时繁忙，点击重试即可刷新。' : 'Could not refresh next suggestions.'));
          setSuggestionsLoading(false);
        }
      } catch {
        if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsError(isZh ? '网络波动，点击重试即可为你生成新的下一句教案。' : 'Temporary network error.');
          setSuggestionsLoading(false);
        }
      }
      setTurns((prev) =>
        prev.map((item) => (item.id === turnId ? { ...item, analyzing: false } : item))
      );
    },
    [getPreviousSuggestionTexts, isZh, level, scenario.labelZh, targetLangCode, applyAdaptiveTutor]
  );

  // One-tap manual refresh ("换一批教我" / "重试") anchored to the latest dialogue turn
  const handleRefreshSuggestions = useCallback(async () => {
    if (suggestionsLoading) return;
    const latestAssistant = [...turnsRef.current].reverse().find((t) => t.role === 'assistant');
    const latestUser = [...turnsRef.current].reverse().find((t) => t.role === 'user');
    if (latestAssistant) {
      await coachTutorUtteranceInBackground(latestAssistant.id, latestAssistant.text);
      return;
    }
    if (latestUser) {
      await analyzeUtteranceInBackground(latestUser.id, latestUser.text);
      return;
    }
    await coachTutorUtteranceInBackground(`starter_${Date.now()}`, langPreset.greetingText);
  }, [analyzeUtteranceInBackground, coachTutorUtteranceInBackground, langPreset.greetingText, suggestionsLoading]);

  const flushUserDraftToTurns = useCallback(() => {
    const finalized = liveUserTextRef.current.trim();
    if (!finalized) return;
    liveUserTextRef.current = '';
    setLiveUserDraft('');
    const id = `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextTurn: TutorTurn = {
      id,
      role: 'user',
      text: finalized,
      analyzing: true,
      timestamp: formatClock(),
    };
    turnsRef.current = [...turnsRef.current, nextTurn];
    setTurns((prev) => [...prev, nextTurn]);
    void analyzeUtteranceInBackground(id, finalized);
    // 用户一说完就先备下一句（2026-12-02 定版：下一句先于 AI 回答出现）
    void triggerEarlyFastNextSuggestions({ lastUserText: finalized, labelMode: 'user_just_spoke' });
  }, [analyzeUtteranceInBackground, triggerEarlyFastNextSuggestions]);

  const flushTutorDraftToTurns = useCallback(() => {
    const finalized = liveTutorTextRef.current.trim();
    const hadEarlyReady = earlyCoachAppliedTurnRef.current;
    const earlySentLen = earlyCoachSentTextRef.current.length;
    const partialZh = liveTutorPartialZhRef.current;
    // 2026-11-30 加速：fast-next 还在飞时不要中止它（结果马上到，比 coach 重发快），
    // coach 只补翻译/注音，建议句以先到的为准（coachAppliedTurnRef 防覆盖）。
    const earlyInFlight = earlyCoachInFlightRef.current;
    tutorSpeechEndAtRef.current = performance.now();
    resetEarlyCoachState({ keepInFlight: earlyInFlight });
    if (!finalized) return;
    liveTutorTextRef.current = '';
    setLiveTutorDraft('');
    const id = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextTurn: TutorTurn = {
      id,
      role: 'assistant',
      text: finalized,
      translationZh: partialZh || undefined,
      coachingLoading: !partialZh,
      timestamp: formatClock(),
    };
    turnsRef.current = [...turnsRef.current, nextTurn];
    setTurns((prev) => [...prev, nextTurn]);
    void coachTutorUtteranceInBackground(id, finalized, {
      keepReadySuggestions: hadEarlyReady || earlyInFlight,
      earlySentLen,
    });
  }, [coachTutorUtteranceInBackground, resetEarlyCoachState]);

  const clearSpeculateTimer = useCallback(() => {
    if (speculateTimerRef.current) {
      window.clearTimeout(speculateTimerRef.current);
      speculateTimerRef.current = null;
    }
  }, []);

  const startWaveLoopForOutput = useCallback(() => {
    if (waveTimerRef.current) return;
    waveTimerRef.current = window.setInterval(() => {
      const c = audioClientRef.current;
      if (!c) return;
      const { input, output } = c.getEnergies();
      const playing = c.isPlayingOutput();
      if (activeSessionRef.current && liveModeRef.current === 'gemini_live') {
        setStatus((prev) =>
          prev === 'speaking' || prev === 'listening' ? (playing ? 'speaking' : 'listening') : prev
        );
      }
      setTutorOutputLevel(output);
      const energy = Math.max(input, output);
      const base = Math.min(1, 0.14 + energy * 1.45);
      setWaveBars([
        Math.max(0.12, base * 0.55),
        Math.max(0.16, base * 0.82),
        Math.max(0.2, base * 1.0),
        Math.max(0.18, base * 0.76),
        Math.max(0.22, base * 0.94),
        Math.max(0.15, base * 0.68),
        Math.max(0.12, base * 0.48),
      ]);
    }, 90);
  }, []);

  const ensureAudioOutputReady = useCallback(async () => {
    if (!audioClientRef.current) {
      const client = new AudioLiveClient();
      client.setOnOutputIdle(() => {
        if (liveModeRef.current !== 'gemini_live') {
          setStatus((prev) =>
            prev === 'speaking' ? (activeSessionRef.current ? 'fallback_ready' : 'idle') : prev
          );
        }
      });
      audioClientRef.current = client;
    }
    try {
      await audioClientRef.current.ensureOutputReady();
      startWaveLoopForOutput();
    } catch {
      // Browser may defer AudioContext resume until gesture
    }
    return audioClientRef.current;
  }, [startWaveLoopForOutput]);

  const stopAll = useCallback(() => {
    activeSessionRef.current = false;
    liveReadyHandledRef.current = false;
    dropAudioUntilRef.current = 0;
    activePredictiveTurnRef.current = null;
    lastSpeculatedDraftRef.current = '';
    clearSpeculateTimer();
    resetEarlyCoachState();
    if (waveTimerRef.current) {
      window.clearInterval(waveTimerRef.current);
      waveTimerRef.current = null;
    }
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'tutor_cancel' }));
      }
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;

    if (audioClientRef.current) {
      try {
        audioClientRef.current.dispose();
      } catch {}
      audioClientRef.current = null;
    }

    fallbackWantListeningRef.current = false;
    fallbackSubmittedRef.current = true;
    if (fallbackSilenceTimerRef.current) {
      window.clearTimeout(fallbackSilenceTimerRef.current);
      fallbackSilenceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }

    stopExpressiveSpeech();
    flushUserDraftToTurns();
    flushTutorDraftToTurns();
    setFallbackListening(false);
    setSendingText(false);
    setWaveBars([0.14, 0.22, 0.3, 0.18, 0.26, 0.2, 0.14]);
    setStatus('idle');
  }, [clearSpeculateTimer, flushTutorDraftToTurns, flushUserDraftToTurns, resetEarlyCoachState]);

  const stopAllRef = useRef(stopAll);
  useEffect(() => {
    stopAllRef.current = stopAll;
  }, [stopAll]);

  useEffect(() => {
    return () => {
      stopAllRef.current();
    };
  }, []);

  const handleLanguageChange = useCallback(
    (code: string) => {
      if (code === targetLangCode) return;
      stopAll();
      setTargetLangCode(code);
      turnsRef.current = [];
      setTurns([]);
      setDynamicSuggestions([]);
      setSuggestionsLoading(false);
      setSuggestionsError('');
      setSuggestionsContextZh('');
      setNotice('');
    },
    [stopAll, targetLangCode]
  );

  const handleInterruptNow = useCallback(() => {
    dropAudioUntilRef.current = Date.now() + 950;
    activePredictiveTurnRef.current = null;
    clearSpeculateTimer();
    audioClientRef.current?.flushOutput();
    stopExpressiveSpeech();
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'interrupt' }));
      } catch {}
    }
    flushTutorDraftToTurns();
    setSendingText(false);
    setStatus(liveMode === 'gemini_live' ? 'listening' : activeSessionRef.current ? 'fallback_ready' : 'idle');
    setNotice(isZh ? '已停下，听你说。' : 'Paused — listening.');
  }, [clearSpeculateTimer, flushTutorDraftToTurns, isZh, liveMode]);

  // Last-resort unary HTTP fallback (only used if WebSocket itself cannot connect)
  const sendHttpFallbackTurn = useCallback(
    async (
      spokenText: string,
      autoSpeak = true,
      existingUserTurnId?: string,
      existingReqSeq?: number
    ) => {
      const clean = spokenText.trim();
      if (!clean) return;
      stopExpressiveSpeech();
      setSendingText(true);
      setStatus('thinking');
      setNotice('');
      const reqSeq = existingReqSeq ?? ++suggestionSeqRef.current;
      setSuggestionsLoading(true);
      setSuggestionsError('');

      const userTurnId = existingUserTurnId || `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const recentHistory = turnsRef.current
        .filter((item) => item.id !== userTurnId)
        .slice(-10)
        .map((item) => ({
          role: item.role,
          text: item.text,
        }));
      const previousSuggestions = getPreviousSuggestionTexts();

      if (!existingUserTurnId) {
        const userTurn: TutorTurn = {
          id: userTurnId,
          role: 'user',
          text: clean,
          analyzing: true,
          timestamp: formatClock(),
        };
        turnsRef.current = [...turnsRef.current, userTurn];
        setTurns((prev) => [...prev, userTurn]);
      }

      try {
        const res = await fetch('/api/learning/world-live/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userText: clean,
            targetLang: targetLangCode,
            history: recentHistory,
            previousSuggestions,
            scenario: scenario.labelZh,
            level,
          }),
        });
        const data = await res.json();
        if (!data?.success || !data.turn) {
          throw new Error(data?.error || '真人语伴暂时繁忙，请再试一次。');
        }
        const turn = data.turn;
        const correction = turn.correction as LiveCorrectionCard | undefined;
        const freshSuggestions: NextReplySuggestion[] = Array.isArray(turn.nextReplySuggestions)
          ? turn.nextReplySuggestions
          : [];
        setEncouragementCount((c) => c + 1);

        const aiTurn: TutorTurn = {
          id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: stripInternalMarkersOnly(String(turn.replyAr || '')),
          vocalizedText: stripInternalMarkersOnly(String(turn.replyWithHarakat || '')),
          romanization: turn.replyRomanization,
          translationZh: stripInternalMarkersOnly(String(turn.replyZh || '')),
          nextReplySuggestions: freshSuggestions,
          timestamp: formatClock(),
        };

        turnsRef.current = [
          ...turnsRef.current.map((item) =>
            item.id === userTurnId ? { ...item, analyzing: false, correction: correction || null } : item
          ),
          aiTurn,
        ];
        setTurns((prev) => [
          ...prev.map((item) =>
            item.id === userTurnId ? { ...item, analyzing: false, correction: correction || null } : item
          ),
          aiTurn,
        ]);

        if (earlyCoachAbortRef.current) {
          try {
            earlyCoachAbortRef.current.abort();
          } catch {}
          earlyCoachAbortRef.current = null;
        }
        if (freshSuggestions.length > 0) {
          suggestionSeqRef.current += 1;
          setDynamicSuggestions(freshSuggestions);
          setSuggestionsContextZh(
            isZh
              ? `对方回答中已为你备好下一句（紧扣“${(turn.replyZh || turn.replyAr || '').slice(0, 22)}${(turn.replyZh || turn.replyAr || '').length > 22 ? '…' : ''}”）`
              : 'Ready while your partner replies'
          );
          setSuggestionsError('');
        } else if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsError(isZh ? '本次未能生成新的下一句提示，点击“换一批教我”即可重试。' : 'No new prompts generated — tap refresh.');
        }
        setSuggestionsLoading(false);
        setSendingText(false);

        if (autoSpeak && turn.replyAr) {
          setStatus('speaking');
          void speakExpressively({
            text: stripInternalMarkersOnly(String(turn.replyAr || '')),
            lang: targetLangCode,
            module: 'language',
            emotion: 'warm_tutor',
            voiceName: tutorVoiceRef.current,
            onEnd: () => {
              setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
            },
            onError: () => {
              setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
            },
          });
        } else {
          setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
        }
      } catch (err: any) {
        setTurns((prev) =>
          prev.map((item) => (item.id === userTurnId ? { ...item, analyzing: false } : item))
        );
        const errMsg = cleanCoachErrorText(err?.message, isZh ? '网络稍微波动，再试一次就好。' : 'Temporary connection issue.');
        setNotice(errMsg);
        if (reqSeq === suggestionSeqRef.current) {
          setSuggestionsError(errMsg);
          setSuggestionsLoading(false);
        }
        setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
      } finally {
        setSendingText(false);
      }
    },
    [getPreviousSuggestionTexts, isZh, level, scenario.labelZh, targetLangCode]
  );

  // Keep predictive WS message handler always fresh (zero stale closures)
  useEffect(() => {
    handlePredictiveWsMessageRef.current = (msg: any): boolean => {
      if (!msg || typeof msg !== 'object') return false;
      const active = activePredictiveTurnRef.current;

      if (msg.type === 'tutor_stream_start') {
        if (!active || msg.turnId !== active.turnId) return true;
        active.speculativeHit = Boolean(msg.speculativeHit);
        liveTutorTextRef.current = '';
        setLiveTutorDraft('');
        audioClientRef.current?.setAssistantOutputting(true);
        return true;
      }

      if (msg.type === 'tutor_text_delta') {
        if (!active || msg.turnId !== active.turnId) return true;
        const delta = String(msg.delta || '');
        if (delta) {
          active.accumulatedText += delta;
          liveTutorTextRef.current = active.accumulatedText;
          setLiveTutorDraft(active.accumulatedText.trim());
        }
        return true;
      }

      if (msg.type === 'audio' && msg.source === 'predictive_tts' && msg.data) {
        if (!active || (msg.turnId && msg.turnId !== active.turnId)) return true;
        if (Date.now() < dropAudioUntilRef.current) return true;
        active.receivedAudio = true;
        audioClientRef.current?.setAssistantOutputting(true);
        audioClientRef.current?.enqueuePcm24k(msg.data);
        setStatus('speaking');
        return true;
      }

      if (msg.type === 'tutor_text_done') {
        if (!active || msg.turnId !== active.turnId) return true;
        const finalReply = String(msg.text || active.accumulatedText || '').trim();
        liveTutorTextRef.current = '';
        setLiveTutorDraft('');
        if (finalReply) {
          active.accumulatedText = finalReply;
          const aiId = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          active.assistantTurnId = aiId;
          const aiTurn: TutorTurn = {
            id: aiId,
            role: 'assistant',
            text: finalReply,
            coachingLoading: true,
            timestamp: formatClock(),
          };
          turnsRef.current = [...turnsRef.current, aiTurn];
          setTurns((prev) => [...prev, aiTurn]);
        }
        // Unlock user input immediately as soon as spoken reply text streams in
        setSendingText(false);
        return true;
      }

      if (msg.type === 'tutor_turn_meta') {
        if (!active || msg.turnId !== active.turnId) return true;
        const correction = msg.correction as LiveCorrectionCard | undefined;
        const freshSuggestions: NextReplySuggestion[] = Array.isArray(msg.nextReplySuggestions)
          ? msg.nextReplySuggestions
          : [];
        setEncouragementCount((c) => c + 1);

        const patchList = (list: TutorTurn[]) =>
          list.map((item) => {
            if (item.id === active.userTurnId) {
              return { ...item, analyzing: false, correction: correction || null };
            }
            if (active.assistantTurnId && item.id === active.assistantTurnId) {
              return {
                ...item,
                coachingLoading: false,
                vocalizedText: msg.vocalizedText || item.text,
                romanization: msg.romanization || '',
                translationZh: msg.translationZh || '',
                nextReplySuggestions: freshSuggestions,
              };
            }
            return item;
          });

        turnsRef.current = patchList(turnsRef.current);
        setTurns(patchList);

        if (freshSuggestions.length > 0 && active.reqSeq === suggestionSeqRef.current) {
          setDynamicSuggestions(freshSuggestions);
          const preview = String(msg.translationZh || active.accumulatedText || '').slice(0, 22);
          setSuggestionsContextZh(
            isZh
              ? `对方回应同时已同步备好下一句（紧扣“${preview}${preview.length >= 22 ? '…' : ''}”）`
              : 'Synced while your partner replies'
          );
          setSuggestionsError('');
        }
        if (active.reqSeq === suggestionSeqRef.current) {
          setSuggestionsLoading(false);
        }
        return true;
      }

      if (msg.type === 'tutor_audio_end') {
        if (!active || msg.turnId !== active.turnId) return true;
        audioClientRef.current?.setAssistantOutputting(false);
        const hasAudio = Boolean(msg.hasAudio || active.receivedAudio);
        if (!hasAudio && active.autoSpeak && active.accumulatedText.trim()) {
          setStatus('speaking');
          void speakExpressively({
            text: active.accumulatedText.trim(),
            lang: targetLangCode,
            module: 'language',
            emotion: 'warm_tutor',
            voiceName: tutorVoiceRef.current,
            onEnd: () => {
              setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
            },
            onError: () => {
              setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
            },
          });
        } else if (!audioClientRef.current?.isPlayingOutput()) {
          setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
        }
        return true;
      }

      if (msg.type === 'tutor_stream_error') {
        if (!active || msg.turnId !== active.turnId) return true;
        audioClientRef.current?.setAssistantOutputting(false);
        const userText = active.userText;
        const userTurnId = active.userTurnId;
        const autoSpeak = active.autoSpeak;
        const reqSeq = active.reqSeq;
        const alreadyHasAssistant = Boolean(active.assistantTurnId);
        activePredictiveTurnRef.current = null;
        if (!alreadyHasAssistant) {
          // Transparently recover via HTTP endpoint if streaming pipe failed before emitting text
          void sendHttpFallbackTurn(userText, autoSpeak, userTurnId, reqSeq);
        } else {
          setSendingText(false);
          setSuggestionsLoading(false);
          setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
        }
        return true;
      }

      return false;
    };
  }, [isZh, sendHttpFallbackTurn, targetLangCode]);

  // Lazily open/reuse `/ws/ai-live` as a persistent low-latency predictive streaming voice socket
  const ensurePredictiveWs = useCallback(async (): Promise<WebSocket | null> => {
    const existing = wsRef.current;
    if (existing && existing.readyState === WebSocket.OPEN) {
      return existing;
    }
    if (existing && existing.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve) => {
        const deadline = window.setTimeout(() => resolve(null), 1500);
        const onOpen = () => {
          window.clearTimeout(deadline);
          existing.removeEventListener('open', onOpen);
          resolve(existing);
        };
        existing.addEventListener('open', onOpen);
      });
    }

    try {
      const { wsUrl } = await import('../../apiBase.ts');
      const ws = new WebSocket(wsUrl('/ws/ai-live'));
      wsRef.current = ws;

      ws.onmessage = (event) => {
        let msg: any;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        handlePredictiveWsMessageRef.current(msg);
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
      };

      return await new Promise((resolve) => {
        const deadline = window.setTimeout(() => resolve(null), 1500);
        ws.addEventListener(
          'open',
          () => {
            window.clearTimeout(deadline);
            resolve(ws);
          },
          { once: true }
        );
        ws.addEventListener(
          'error',
          () => {
            window.clearTimeout(deadline);
            resolve(null);
          },
          { once: true }
        );
      });
    } catch {
      return null;
    }
  }, []);

  // Speculative pre-generation trigger ("预测性回答"): warms AI reply + opening 24kHz PCM chunks
  // WHILE the learner is still speaking, typing, or hovering a reply card!
  const schedulePredictiveSpeculation = useCallback(
    (rawDraft: string, delayMs = 200) => {
      if (liveModeRef.current === 'gemini_live' && activeSessionRef.current) return;
      const draft = rawDraft.trim();
      // 投机门槛 8 字：太短的半句投机命中率低、白烧免费额度
      if (draft.length < 8) return;
      if (draft === lastSpeculatedDraftRef.current) return;

      clearSpeculateTimer();
      speculateTimerRef.current = window.setTimeout(() => {
        speculateTimerRef.current = null;
        const latest = draft.trim();
        if (latest.length < 8 || latest === lastSpeculatedDraftRef.current) return;
        lastSpeculatedDraftRef.current = latest;

        void ensurePredictiveWs().then((ws) => {
          if (!ws || ws.readyState !== WebSocket.OPEN) return;
          const recentHistory = turnsRef.current.slice(-10).map((item) => ({
            role: item.role,
            text: item.text,
          }));
          try {
            ws.send(
              JSON.stringify({
                type: 'tutor_speculate',
                draftText: latest,
                targetLang: targetLangCode,
                scenario: scenario.labelZh,
                level,
                history: recentHistory,
                voiceName: tutorVoiceRef.current,
                // 第 3 批：口音/语速进预测通道（提示词+TTS locale）
                tutorAccent: tutorAccentRef.current,
                tutorSpeed: tutorSpeedRef.current,
              })
            );
          } catch {}
        });
      }, delayMs);
    },
    [clearSpeculateTimer, ensurePredictiveWs, level, scenario.labelZh, targetLangCode]
  );

  // Primary WebSocket Streaming Predictive Voice Turn: flushes pre-synthesized opening 24kHz PCM
  // within milliseconds of end-of-speech (falls back seamlessly to HTTP only if WS is unavailable).
  const sendFallbackTurn = useCallback(
    async (spokenText: string, autoSpeak = true) => {
      const clean = spokenText.trim();
      if (!clean || sendingText) return;
      clearSpeculateTimer();
      lastSpeculatedDraftRef.current = '';
      dropAudioUntilRef.current = 0;
      stopExpressiveSpeech();
      audioClientRef.current?.flushOutput();

      setSendingText(true);
      setStatus('thinking');
      setNotice('');
      const reqSeq = ++suggestionSeqRef.current;
      setSuggestionsLoading(true);
      setSuggestionsError('');

      const userTurnId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const recentHistory = turnsRef.current.slice(-10).map((item) => ({
        role: item.role,
        text: item.text,
      }));
      const previousSuggestions = getPreviousSuggestionTexts();

      const userTurn: TutorTurn = {
        id: userTurnId,
        role: 'user',
        text: clean,
        analyzing: true,
        timestamp: formatClock(),
      };
      turnsRef.current = [...turnsRef.current, userTurn];
      setTurns((prev) => [...prev, userTurn]);

      if (autoSpeak) {
        await ensureAudioOutputReady();
      }

      const ws = await ensurePredictiveWs();
      if (ws && ws.readyState === WebSocket.OPEN) {
        const turnId = `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        activePredictiveTurnRef.current = {
          turnId,
          userTurnId,
          assistantTurnId: null,
          userText: clean,
          accumulatedText: '',
          speculativeHit: false,
          receivedAudio: false,
          autoSpeak,
          reqSeq,
        };
        try {
          ws.send(
            JSON.stringify({
              type: 'tutor_commit',
              turnId,
              text: clean,
              targetLang: targetLangCode,
              scenario: scenario.labelZh,
              level,
              history: recentHistory,
              previousSuggestions,
              voiceName: tutorVoiceRef.current,
              tutorAccent: tutorAccentRef.current,
              tutorSpeed: tutorSpeedRef.current,
            })
          );
          return;
        } catch {
          activePredictiveTurnRef.current = null;
        }
      }

      await sendHttpFallbackTurn(clean, autoSpeak, userTurnId, reqSeq);
    },
    [
      clearSpeculateTimer,
      ensureAudioOutputReady,
      ensurePredictiveWs,
      getPreviousSuggestionTexts,
      level,
      scenario.labelZh,
      sendHttpFallbackTurn,
      sendingText,
      targetLangCode,
    ]
  );

  // 用户说完一句话（停顿满 1.2 秒或手动点「说完了」）后才提交，绝不抢话
  const finishFallbackUtterance = useCallback(() => {
    if (fallbackSubmittedRef.current) return;
    fallbackSubmittedRef.current = true;
    fallbackWantListeningRef.current = false;
    if (fallbackSilenceTimerRef.current) {
      window.clearTimeout(fallbackSilenceTimerRef.current);
      fallbackSilenceTimerRef.current = null;
    }
    clearSpeculateTimer();
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.onend = null;
        rec.onerror = null;
        rec.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setFallbackListening(false);
    const text = fallbackTranscriptRef.current.trim();
    fallbackTranscriptRef.current = '';
    setLiveUserDraft('');
    if (text) {
      void sendFallbackTurn(text, true);
    } else {
      setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
    }
  }, [clearSpeculateTimer, sendFallbackTurn]);

  useEffect(() => {
    finishFallbackUtteranceRef.current = finishFallbackUtterance;
  }, [finishFallbackUtterance]);

  const startBrowserSpeechRecognition = useCallback(() => {
    // 正在聆听时再点一次 = 「说完了」，立刻发送当前这句
    if (fallbackWantListeningRef.current) {
      finishFallbackUtteranceRef.current();
      return;
    }

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setNotice(
        isZh
          ? '当前浏览器不支持语音识别，可以点下方句子或打字练习。'
          : 'Browser speech recognition unavailable; tap a reply or type below.'
      );
      setStatus('fallback_ready');
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }

    // Unlock WebAudio 24kHz PCM playback + pre-warm WebSocket inside user gesture!
    void ensureAudioOutputReady();
    void ensurePredictiveWs();

    stopExpressiveSpeech();
    audioClientRef.current?.flushOutput();
    clearSpeculateTimer();
    lastSpeculatedDraftRef.current = '';

    const rec = new SpeechRec();
    rec.lang = langPreset.speechLocale;
    // 连续聆听：用户中途停顿思考不会被切断，等停顿满 1.2 秒才判定说完
    rec.continuous = true;
    rec.interimResults = true;
    recognitionRef.current = rec;

    fallbackWantListeningRef.current = true;
    fallbackSubmittedRef.current = false;
    fallbackTranscriptRef.current = '';
    let finalTranscript = '';
    setFallbackListening(true);
    setStatus('listening');
    setNotice(isZh ? '正在听你说…' : 'Listening...');

    const armSilenceTimer = () => {
      if (fallbackSilenceTimerRef.current) {
        window.clearTimeout(fallbackSilenceTimerRef.current);
      }
      // 等待时长按熟练度分级（第 3 批，此前写死 1200ms）：初学者想词慢等 2 秒，
      // 中级 1.4 秒，高级 0.9 秒跟上节奏——与服务端 Live 路径 silenceDurationMs 同口径
      const silenceMs =
        levelRef.current === 'beginner' ? 2000 : levelRef.current === 'advanced' ? 900 : 1400;
      fallbackSilenceTimerRef.current = window.setTimeout(() => {
        fallbackSilenceTimerRef.current = null;
        finishFallbackUtteranceRef.current();
      }, silenceMs);
    };

    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalTranscript += piece;
        } else {
          interim += piece;
        }
      }
      const combined = (finalTranscript + interim).trim();
      fallbackTranscriptRef.current = combined;
      setLiveUserDraft(combined);
      // 每次有新识别结果就重置静默计时：停顿满分级等待时长（初学 2s/中级 1.4s/高级 0.9s）才提交
      if (combined) armSilenceTimer();
      // PREDICTIVE PRE-GENERATION: Start preparing the AI friend's opening response & 24kHz PCM voice
      // WHILE the learner is still finishing their sentence!
      if (combined.length >= 8) {
        schedulePredictiveSpeculation(combined, combined.length >= 14 ? 400 : 520);
      }
    };

    rec.onerror = (event: any) => {
      const err = String(event?.error || '');
      // no-speech / aborted 是连续模式下的常态，交给 onend 自动续听，不算失败
      if (err === 'no-speech' || err === 'aborted') return;
      fallbackWantListeningRef.current = false;
      if (fallbackSilenceTimerRef.current) {
        window.clearTimeout(fallbackSilenceTimerRef.current);
        fallbackSilenceTimerRef.current = null;
      }
      clearSpeculateTimer();
      setFallbackListening(false);
      setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
    };

    rec.onend = () => {
      // 浏览器会自动结束一轮识别；用户还没说完就自动续听，直到停顿判定或手动发送
      if (fallbackWantListeningRef.current && !fallbackSubmittedRef.current) {
        try {
          rec.start();
          return;
        } catch {}
      }
      if (!fallbackSubmittedRef.current) {
        finishFallbackUtteranceRef.current();
      }
    };

    try {
      rec.start();
    } catch {
      fallbackWantListeningRef.current = false;
      setFallbackListening(false);
      setStatus(activeSessionRef.current ? 'fallback_ready' : 'idle');
    }
  }, [
    clearSpeculateTimer,
    ensureAudioOutputReady,
    ensurePredictiveWs,
    isZh,
    langPreset.nameZh,
    langPreset.nativeName,
    langPreset.speechLocale,
    schedulePredictiveSpeculation,
  ]);

  const startLiveSession = useCallback(async () => {
    stopAll();
    activeSessionRef.current = true;
    liveModeRef.current = 'gemini_live';
    setStatus('connecting');
    setLiveMode('gemini_live');
    setNotice(isZh ? '连接中…' : 'Connecting...');

    const { wsUrl } = await import('../../apiBase.ts');
    const ws = new WebSocket(wsUrl('/ws/ai-live'));
    wsRef.current = ws;

    const activateFallback = (reasonZh: string, keepWsOpen = true) => {
      if (!keepWsOpen) {
        try {
          ws.close();
        } catch {}
        if (wsRef.current === ws) wsRef.current = null;
      }
      if (audioClientRef.current) {
        audioClientRef.current.stopMic();
      }
      void ensureAudioOutputReady();
      liveModeRef.current = 'fallback_voice';
      setLiveMode('fallback_voice');
      setStatus('fallback_ready');
      setNotice(reasonZh);
      if (turnsRef.current.length === 0) {
        const welcomeTurn: TutorTurn = {
          id: `welcome_${Date.now()}`,
          role: 'assistant',
          text: langPreset.greetingText,
          vocalizedText: langPreset.greetingVocalized,
          romanization: langPreset.greetingRomanization,
          translationZh: langPreset.greetingZh,
          nextReplySuggestions: langPreset.initialSuggestions,
          timestamp: formatClock(),
        };
        turnsRef.current = [welcomeTurn];
        setTurns([welcomeTurn]);
        setDynamicSuggestions(langPreset.initialSuggestions);
        setSuggestionsContextZh(
          isZh ? '开场问候 · 挑一句接话，说完我立刻为你更新下一句教案' : 'Opening greeting — reply to unlock fresh prompts'
        );
      }
      speakHumanVoice(langPreset.greetingText, langPreset.code);
    };

    const connectTimeout = window.setTimeout(() => {
      if (activeSessionRef.current && !liveReadyHandledRef.current) {
        activateFallback(
          isZh
            ? `语音对练已开始：你说完，我马上接话，并给出中文翻译和下一句提示。`
            : 'Switched to predictive streaming voice mode.',
          ws.readyState === WebSocket.OPEN
        );
      }
    }, 6500);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'init',
          sessionMode: 'world-tutor',
          tutorLang: langPreset.code,
          voiceName: tutorVoiceRef.current,
          tutorScenario: scenario.labelZh,
          tutorLevel: level,
          tutorAccent: tutorAccentRef.current,
          tutorSpeed: tutorSpeedRef.current,
          lang: langPreset.code,
        })
      );
    };

    ws.onmessage = async (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (handlePredictiveWsMessageRef.current(msg)) {
        return;
      }

      if (msg.type === 'live_unavailable') {
        window.clearTimeout(connectTimeout);
        activateFallback(
          isZh
            ? `已自动切换到 WebSocket 极速预测语音对练：边说边预生成回应，每句都配中文翻译、下一句提示和温柔鼓励。`
            : 'Switched seamlessly to predictive streaming voice mode.',
          true
        );
        return;
      }

      if (msg.type === 'ready') {
        // Ignore the premature pre-init 'hybrid-live' handshake sent immediately on socket open;
        // wait until Gemini Live has actually initialized 'world-tutor' session mode!
        if (msg.engine === 'hybrid-live' || msg.engine === 'deepseek') {
          if (msg.engine === 'deepseek') {
            window.clearTimeout(connectTimeout);
            activateFallback(
              isZh
                ? `已自动切换到真人级${langPreset.nameZh}语音对练模式，每句都会附中文翻译、动态下一句提示和温柔鼓励。`
                : 'Switched seamlessly to lifelike voice mode.'
            );
          }
          return;
        }
        if (liveReadyHandledRef.current) return;
        liveReadyHandledRef.current = true;
        window.clearTimeout(connectTimeout);
        setNotice(isZh ? '已接通，直接开口说。' : 'Connected — speak anytime.');
        try {
          const client = new AudioLiveClient();
          await client.startMic({
            onMicPcmBase64: (pcmBase64: string) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'audio', data: pcmBase64 }));
              }
            },
            onLocalBargeIn: () => {
              dropAudioUntilRef.current = Date.now() + 950;
              client.flushOutput();
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'interrupt' }));
              }
              flushTutorDraftToTurns();
              setStatus('listening');
              setNotice(isZh ? '正在听你说…' : 'Listening...');
            },
          });
          audioClientRef.current = client;
          setStatus('listening');

          // 阶段 5 性能：赋值前先清旧定时器，避免 startWaveLoopForOutput 已启动时双开泄漏
          if (waveTimerRef.current) {
            window.clearInterval(waveTimerRef.current);
            waveTimerRef.current = null;
          }
          waveTimerRef.current = window.setInterval(() => {
            const c = audioClientRef.current;
            if (!c) return;
            const { input, output } = c.getEnergies();
            const playing = c.isPlayingOutput();
            if (activeSessionRef.current) {
              setStatus((prev) =>
                prev === 'speaking' || prev === 'listening' ? (playing ? 'speaking' : 'listening') : prev
              );
            }
            setTutorOutputLevel(output);
            const energy = Math.max(input, output);
            const base = Math.min(1, 0.14 + energy * 1.4);
            setWaveBars([
              Math.max(0.12, base * 0.55),
              Math.max(0.16, base * 0.82),
              Math.max(0.2, base * 1.0),
              Math.max(0.18, base * 0.76),
              Math.max(0.22, base * 0.94),
              Math.max(0.15, base * 0.68),
              Math.max(0.12, base * 0.48),
            ]);
          }, 90);

          ws.send(
            JSON.stringify({
              type: 'text',
              text: `请现在就像一个真实温暖的好朋友坐在我身边聊天一样，用特别温柔、自然、带微笑感的真人语气，先用${langPreset.nameZh}（${langPreset.nativeName}，例如「${langPreset.greetingText}」）跟我亲切打招呼并开启「${scenario.labelZh}」对话（1到2句简短地道口语即可）。`,
            })
          );
        } catch {
          activateFallback(
            isZh
              ? `麦克风没开，先这样练：点下方「下一句提示」听示范，跟着说。`
              : 'Microphone unavailable — switched to lifelike voice & guided reply mode.'
          );
        }
        return;
      }

      if (msg.type === 'audio' && msg.data) {
        if (Date.now() < dropAudioUntilRef.current) return;
        audioClientRef.current?.setAssistantOutputting(true);
        audioClientRef.current?.enqueuePcm24k(msg.data);
        setStatus('speaking');
        return;
      }

      if (msg.type === 'self_echo_dropped') {
        // 服务器判定刚才是 AI 自己的回声：清掉误识别的用户草稿
        liveUserTextRef.current = '';
        setLiveUserDraft('');
        return;
      }

      if (msg.type === 'input_transcript' && msg.text) {
        dropAudioUntilRef.current = 0;
        liveUserTextRef.current = appendTranscriptChunk(liveUserTextRef.current, String(msg.text));
        setLiveUserDraft(liveUserTextRef.current.trim());
        return;
      }

      if (msg.type === 'output_transcript' && msg.text) {
        if (Date.now() < dropAudioUntilRef.current) return;
        if (liveUserTextRef.current.trim()) {
          flushUserDraftToTurns();
        }
        // 内部标记绝不进学员可见转写（2026-11-30 标记泄漏修复，只剥标记不动阿语正文）
        liveTutorTextRef.current = appendTranscriptChunk(liveTutorTextRef.current, stripInternalMarkersOnly(String(msg.text)));
        const currentDraft = liveTutorTextRef.current.trim();
        setLiveTutorDraft(currentDraft);

        // INSTANT MID-SPEECH PREDICTION: Do NOT wait for turn_complete!
        // 2026-12-03 语音贴合修复：逗号（،,）不再算分句符——陪练常以「问候，
        // 问题？」开场，逗号处触发只能生成问候回复、答不了后面的问题。
        // 改为句末符（≥12 字）或攒够 20 字再触发，草稿再长 16 字补发刷新
        // （coach 已定稿后不再补发）。
        {
          const hitClauseBreak = /[.?!؟。！？]/.test(currentDraft) && currentDraft.length >= 12;
          const shouldFireFirst =
            !earlyCoachTriggeredRef.current && (currentDraft.length >= 20 || hitClauseBreak);
          const shouldRefine =
            earlyCoachTriggeredRef.current &&
            !coachAppliedTurnRef.current &&
            currentDraft.length >= earlyCoachSentTextRef.current.length + 16;
          if (shouldFireFirst || shouldRefine) {
            if (earlyCoachTimerRef.current) {
              window.clearTimeout(earlyCoachTimerRef.current);
              earlyCoachTimerRef.current = null;
            }
            earlyCoachTriggeredRef.current = true;
            earlyCoachSentTextRef.current = currentDraft;
            void triggerEarlyFastNextSuggestions({
              tutorDraftText: currentDraft,
              labelMode: 'while_ai_speaking',
            });
          } else if (!earlyCoachTriggeredRef.current && !earlyCoachTimerRef.current) {
            earlyCoachTimerRef.current = window.setTimeout(() => {
              earlyCoachTimerRef.current = null;
              const latestDraft = liveTutorTextRef.current.trim();
              if (!earlyCoachTriggeredRef.current && latestDraft.length >= 10) {
                earlyCoachTriggeredRef.current = true;
                earlyCoachSentTextRef.current = latestDraft;
                void triggerEarlyFastNextSuggestions({
                  tutorDraftText: latestDraft,
                  labelMode: 'while_ai_speaking',
                });
              }
            }, 150);
          }
        }
        return;
      }

      if (msg.type === 'interrupted') {
        dropAudioUntilRef.current = 0;
        audioClientRef.current?.flushOutput();
        flushTutorDraftToTurns();
        setStatus('listening');
        return;
      }

      if (msg.type === 'turn_complete') {
        dropAudioUntilRef.current = 0;
        audioClientRef.current?.setAssistantOutputting(false);
        if (liveUserTextRef.current.trim()) {
          flushUserDraftToTurns();
        }
        flushTutorDraftToTurns();
        setStatus('listening');
        return;
      }
    };

    ws.onerror = () => {
      window.clearTimeout(connectTimeout);
      if (activeSessionRef.current && liveModeRef.current === 'gemini_live') {
        activateFallback(
          isZh
            ? `已自动切换为真人级${langPreset.nameZh}温柔对话模式，继续语音说话即可获得中文翻译、下一句提示和鼓励。`
            : 'Switched to lifelike voice mode.',
          false
        );
      }
    };

    ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (activeSessionRef.current && liveModeRef.current === 'gemini_live' && !liveReadyHandledRef.current) {
        activateFallback(
          isZh
            ? `已为你准备好真人级${langPreset.nameZh}对话模式，点击麦克风或下方提示句即可开始。`
            : 'Switched to lifelike voice mode.',
          false
        );
      }
    };
  }, [
    ensureAudioOutputReady,
    flushTutorDraftToTurns,
    flushUserDraftToTurns,
    isZh,
    langPreset,
    level,
    scenario.labelZh,
    speakHumanVoice,
    stopAll,
    triggerEarlyFastNextSuggestions,
  ]);

  const handleSendTextMessage = useCallback(
    async (overrideText?: string) => {
      const value = (overrideText ?? textInput).trim();
      if (!value) return;
      if (!overrideText) setTextInput('');

      if (
        activeSessionRef.current &&
        liveReadyHandledRef.current &&
        wsRef.current &&
        wsRef.current.readyState === WebSocket.OPEN &&
        liveModeRef.current === 'gemini_live'
      ) {
        dropAudioUntilRef.current = 0;
        // Flush any in-progress tutor transcript BEFORE appending the learner's new reply
        // so turn chronology in turnsRef stays 100% logically ordered!
        if (liveTutorTextRef.current.trim()) {
          flushTutorDraftToTurns();
        } else {
          resetEarlyCoachState();
        }
        const turnId = `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const userTurn: TutorTurn = {
          id: turnId,
          role: 'user',
          text: value,
          analyzing: true,
          timestamp: formatClock(),
        };
        turnsRef.current = [...turnsRef.current, userTurn];
        setTurns((prev) => [...prev, userTurn]);
        wsRef.current.send(JSON.stringify({ type: 'text', text: value }));
        void analyzeUtteranceInBackground(turnId, value);
        // 用户一发送就先备下一句（2026-12-02 定版：下一句先于 AI 回答出现）
        void triggerEarlyFastNextSuggestions({ lastUserText: value, labelMode: 'user_just_spoke' });
        return;
      }

      await sendFallbackTurn(value, true);
    },
    [analyzeUtteranceInBackground, flushTutorDraftToTurns, resetEarlyCoachState, sendFallbackTurn, textInput, triggerEarlyFastNextSuggestions]
  );

  const isConnected = status !== 'idle';

  const statusLabel = useMemo(() => {
    if (status === 'connecting') return isZh ? '连接中…' : 'Connecting...';
    if (status === 'speaking') return isZh ? '对方正在说' : 'Speaking';
    if (status === 'listening') return isZh ? '正在听你说' : 'Listening';
    if (status === 'thinking') return isZh ? '回应中…' : 'Replying...';
    if (status === 'fallback_ready') return isZh ? '就绪' : 'Ready';
    return isZh ? '点头像开始' : 'Tap to start';
  }, [isZh, status]);

  // 语言中心实时对话微表情：夸奖/高兴/答对时眉眼带笑、嘴角上扬，纠错时温柔共情，提问时带好奇歪头
  const tutorLiveEmotion = useMemo(() => {
    if (status === 'thinking' || status === 'connecting') {
      return { emotion: 'thinking', intensity: 0.65 };
    }
    let lastUser = liveUserDraft;
    let lastTutor = liveTutorDraft || liveTutorPartialZh;
    let latestCorrection: LiveCorrectionCard | null = null;
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (!lastTutor && t.role === 'assistant') {
        lastTutor = `${t.text || ''} ${t.translationZh || ''}`.trim();
      }
      if (!lastUser && t.role === 'user') {
        lastUser = t.text || '';
      }
      if (!latestCorrection && t.correction) {
        latestCorrection = t.correction;
      }
      if (lastTutor && lastUser) break;
    }
    const combined = `${lastUser} ${lastTutor} ${latestCorrection?.praiseZh || ''}`;
    if (/人家|讨厌|哼|嘛|好不好|陪我|抱抱|撒娇|拜托|求你|不要嘛|理我|想你|亲亲|么么|哄我|可爱|娇|羞/i.test(combined)) {
      return { emotion: 'coquettish', intensity: 0.92 };
    }
    if (
      /ممتاز|رائع|أحسنت|جيد جداً|مذهل|bravo|great|awesome|excellent|wonderful|perfect|super|parfait|gut gemacht|すごい|素晴らしい|훌륭|잘했|太棒|真棒|很好|厉害|不错|棒极了|开心|高兴|哈哈|恭喜|完美|😊|😄|🎉|👏/i.test(combined) ||
      (latestCorrection && !latestCorrection.hasError && Boolean(latestCorrection.praiseZh))
    ) {
      return { emotion: 'excited', intensity: 0.92 };
    }
    if (latestCorrection?.hasError && status !== 'speaking') {
      return { emotion: 'empathetic', intensity: 0.72 };
    }
    if (!lastTutor && !lastUser) {
      return { emotion: status === 'listening' ? 'cheerful' : 'calm', intensity: status === 'listening' ? 0.56 : 0.48 };
    }
    const analysis = analyzeDialogueEmotion(lastUser, lastTutor);
    if (analysis.emotion === 'calm' && /[?？؟]/.test(lastTutor)) {
      return { emotion: 'curious', intensity: 0.72 };
    }
    return { emotion: analysis.emotion, intensity: analysis.intensity };
  }, [liveTutorDraft, liveTutorPartialZh, liveUserDraft, status, turns, encouragementCount]);

  return (
    <div className="flex flex-col gap-5">
      {/* WORLD LANGUAGES BAR — Arabic first by default, instant switch across 10 world languages */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] pb-3.5">
        <div className="flex items-center gap-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
          <Globe className="h-4 w-4 text-[var(--i2-brand)]" />
          <span>{isZh ? '世界语言实时对话' : 'World Languages Live'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {WORLD_LANGUAGES.map((item) => {
            const active = item.code === targetLangCode;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => handleLanguageChange(item.code)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                    : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:border-[var(--color-one-border-strong)] hover:text-[color:var(--color-one-text)]'
                }`}
              >
                <span>{item.nameZh}</span>
                <span className="opacity-70">{item.nativeName}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 合并一屏（2026-12-03 定版）：ONE AI 语音区与聊天框合一，
          上方紧凑语音条、下方直接聊天记录+建议句+输入框，不再上下两大段分开 */}
      <div className="i2-card flex flex-col">
        <div className="flex items-center justify-between border-b border-[var(--color-one-border)] px-4 py-3">
          <h2 className="text-base font-semibold tracking-tight text-[color:var(--color-one-text)]">
            {isZh ? `${langPreset.nameZh}实时对话` : `${langPreset.nativeName} Live Voice Chat`}
          </h2>
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                turnsRef.current = [];
                setTurns([]);
                setDynamicSuggestions([]);
                setSuggestionsLoading(false);
                setSuggestionsError('');
                setSuggestionsContextZh('');
                setEncouragementCount(0);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-one-border)] px-2.5 py-1.5 text-xs text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{isZh ? '清空对话' : 'Clear'}</span>
            </button>
          )}
        </div>

        {/* Voice bar: ONE AI avatar + status on one compact row */}
        <div className="flex items-center gap-3 px-4 pt-3">
              <div className="relative inline-flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => {
                    if (status === 'idle' || status === 'fallback_ready') void startLiveSession();
                    else stopAll();
                  }}
                  aria-label={status === 'idle' || status === 'fallback_ready' ? '点我开始说话' : '点我结束'}
                  title={status === 'idle' || status === 'fallback_ready' ? '点我开始说话' : '点我结束'}
                  className="relative flex h-20 w-20 cursor-pointer items-center justify-center rounded-full border border-[var(--i2-separator)] bg-[var(--i2-bg-secondary)] shadow-[var(--i2-shadow-sm)]"
                >
                  <CompanionAvatar
                    edition={tutorCompanionEdition}
                    size={64}
                    srcOverride={tutorEffectiveAvatarSrc}
                    outfitKey={tutorEffectiveOutfitKey}
                    activity={tutorEffectiveActivity}
                    phase={status === 'speaking' ? 'speaking' : status === 'thinking' ? 'thinking' : status === 'listening' ? 'listening' : 'idle'}
                    behavior="normal"
                    working={false}
                    mouthLevel={status === 'speaking' ? tutorOutputLevel : undefined}
                    mouthLevelSource={() => (audioClientRef.current ? audioClientRef.current.getEnergies().output : NaN)}
                    visemeSource={tutorVisemeSourceRef.current}
                    lipSyncSource={tutorLipSyncSourceRef.current}
                    inputLevelSource={() => (audioClientRef.current ? audioClientRef.current.getEnergies().input : 0)}
                    prosodyEmotionSource={() => (audioClientRef.current ? audioClientRef.current.getDetectedUserProsody() : null)}
                    emotion={tutorLiveEmotion.emotion}
                    emotionIntensity={tutorLiveEmotion.intensity}
                    livePortrait
                  />
                  <div className="absolute bottom-2 flex h-5 items-center gap-1">
                    {waveBars.map((val, idx) => (
                      <span
                        key={idx}
                        className={`w-1.5 rounded-full transition-[height,background-color] duration-150 ${
                          status === 'speaking'
                            ? 'bg-[var(--i2-danger)]'
                            : status === 'listening'
                            ? 'bg-[var(--i2-brand)]'
                            : 'bg-[var(--color-one-text-dim)]/45'
                        }`}
                        style={{
                          height: `${Math.round(Math.max(18, Math.min(100, val * 100)))}%`,
                        }}
                      />
                    ))}
                  </div>
                </button>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex">
                  <FixedCompanionPicker
                    selectedId={tutorCompanionEdition.id}
                    onSelect={setTutorCompanionId}
                    statusText={statusLabel}
                    isZh={isZh}
                    variant="pill"
                    align="center"
                  />
                </div>
                {/* Interactions 36 · 06 Wave Bars + 18 Heartbeat：会话状态律动指示 */}
                <div className="mt-1.5 flex text-[var(--i2-brand)]" aria-hidden="true">
                  {status === 'listening' || status === 'speaking'
                    ? <WaveBars live bars={7} />
                    : status === 'connecting' || status === 'thinking'
                      ? <HeartbeatLine />
                      : <WaveBars bars={7} />}
                </div>
                <div
                  dir={langPreset.isRtl ? 'rtl' : 'ltr'}
                  className="mt-1 text-base font-medium text-[color:var(--color-one-text-muted)]"
                  style={langPreset.isRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                >
                  {langPreset.nativeName}
                </div>
                {notice && (
                  <p className="mt-1 text-xs leading-[1.7] text-[color:var(--color-one-text-muted)]">
                    {notice}
                  </p>
                )}
              </div>
            </div>

            {/* Primary Controls */}
            <div className="mt-3 flex flex-wrap items-center gap-2 px-4">
                {!isConnected ? (
                  <button
                    type="button"
                    onClick={() => void startLiveSession()}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--i2-brand)] px-5 text-sm font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] cursor-pointer whitespace-nowrap"
                  >
                    <PhoneCall className="h-4 w-4" />
                    <span>{isZh ? `开始${langPreset.nameZh}真人对话` : `Start ${langPreset.nativeName} Live`}</span>
                  </button>
                ) : (
                  <>
                    {liveMode === 'fallback_voice' && (
                      <button
                        type="button"
                        onClick={startBrowserSpeechRecognition}
                        disabled={sendingText}
                        className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-sm font-medium text-[var(--i2-on-brand)] transition cursor-pointer whitespace-nowrap ${
                          fallbackListening ? 'bg-[var(--i2-danger)] hover:opacity-90' : 'bg-[var(--i2-brand)] hover:bg-[var(--i2-brand-hover)]'
                        }`}
                      >
                        {fallbackListening ? <Send className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                        <span>
                          {fallbackListening
                            ? isZh
                              ? '说完了，发送'
                              : 'Done — Send'
                            : isZh
                            ? `开口说${langPreset.nameZh}`
                            : 'Speak Now'}
                        </span>
                      </button>
                    )}

                    {status === 'speaking' && (
                      <button
                        type="button"
                        onClick={handleInterruptNow}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--i2-warning)]/40 bg-[var(--i2-warning)]/10 px-4 text-sm font-medium text-[var(--i2-warning)] transition hover:bg-[var(--i2-warning)]/20 cursor-pointer whitespace-nowrap"
                      >
                        <Hand className="h-4 w-4" />
                        <span>{isZh ? '轻声打断' : 'Interrupt'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={stopAll}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-4 text-sm font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--i2-danger)]/10 hover:text-[var(--i2-danger)] cursor-pointer whitespace-nowrap"
                    >
                      <PhoneOff className="h-4 w-4" />
                      <span>{isZh ? '结束对话' : 'End Call'}</span>
                    </button>
                  </>
                )}
            </div>

            {/* 设置（2026-11-30 删繁就简）：声音/情境/熟练度/发音/语速收进这里，
                默认收起；不手动改时后台按学员水平自动适配 */}
            <div className="mt-3 border-t border-[var(--color-one-border)] px-4 pt-3 pb-3">
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                aria-expanded={settingsOpen}
                className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[color:var(--color-one-text-dim)] transition hover:text-[color:var(--color-one-text)] cursor-pointer"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>{isZh ? '设置' : 'Settings'}</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${settingsOpen ? 'rotate-180' : ''}`} />
              </button>
              {settingsOpen && (
            <div className="mt-3 space-y-4">
              <div>
                <div className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
                  {isZh ? '声音' : 'Voice'}
                </div>
                <select
                  value={tutorVoice}
                  onChange={(e) => {
                    const nextVoice = e.target.value;
                    setTutorVoice(nextVoice);
                    tutorVoiceRef.current = nextVoice;
                    try { localStorage.setItem('eo-tutor-voice-v3', nextVoice); } catch {}
                    // 实时会话进行中换声：重新 init，让服务端用新声音重连 Gemini Live
                    const liveWs = wsRef.current;
                    if (liveWs && liveWs.readyState === WebSocket.OPEN && activeSessionRef.current && liveModeRef.current === 'gemini_live') {
                      try {
                        liveWs.send(JSON.stringify({
                          type: 'init',
                          sessionMode: 'world-tutor',
                          tutorLang: langPreset.code,
                          voiceName: nextVoice,
                          tutorScenario: scenario.labelZh,
                          tutorLevel: level,
                          tutorAccent: tutorAccentRef.current,
                          tutorSpeed: tutorSpeedRef.current,
                          lang: langPreset.code,
                        }));
                      } catch {}
                    }
                  }}
                  className="rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)] px-3 py-1.5 text-sm"
                >
                  <option value="Charon">低沉男声</option>
                  <option value="Zephyr">清亮声</option>
                  <option value="Puck">活泼声</option>
                  <option value="Fenrir">沉稳声</option>
                </select>
              </div>
              <div>
                <div className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
                  {isZh ? '聊天情境' : 'Conversation Scenario'}
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {SCENARIOS.map((item) => {
                    const active = item.id === scenarioId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setScenarioId(item.id)}
                        className={`rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                            : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                        }`}
                      >
                        {isZh ? item.labelZh : item.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
                  {isZh ? '熟练度' : 'Proficiency'}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {LEVELS.map((lv) => {
                    const active = lv.id === level;
                    return (
                      <button
                        key={lv.id}
                        type="button"
                        onClick={() => { setLevel(lv.id); saveTutorLevel(lv.id); }}
                        className={`rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                            : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                        }`}
                      >
                        {isZh ? lv.labelZh : lv.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
                  {isZh ? '发音' : 'Pronunciation'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {accentVariantsFor(targetLangCode).map((v) => {
                    const active = v.locale === tutorAccent;
                    return (
                      <button
                        key={v.locale}
                        type="button"
                        onClick={() => { setTutorAccent(v.locale); saveTutorAccent(targetLangCode, v.locale); tutorAccentRef.current = v.locale; resendTutorInitIfLive(v.locale, tutorSpeedRef.current); }}
                        className={`rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                            : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                        }`}
                      >
                        {isZh ? v.labelZh : v.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">
                  {isZh ? '语速' : 'Speed'}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {SPEED_OPTIONS.map((sp) => {
                    const active = sp.id === tutorSpeed;
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => { setTutorSpeed(sp.id); saveTutorSpeed(sp.id); tutorSpeedRef.current = sp.id; resendTutorInitIfLive(tutorAccentRef.current, sp.id); }}
                        className={`rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition cursor-pointer ${
                          active
                            ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)] text-[color:var(--color-one-text)]'
                            : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                        }`}
                      >
                        {isZh ? sp.labelZh : sp.labelEn}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
              )}
            </div>

          {/* Conversation Scroll Stream */}
          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-3 max-h-[38dvh] min-h-[160px]">
            {turns.length === 0 && !liveUserDraft && !liveTutorDraft && (
              <div className="flex h-full min-h-[120px] flex-col items-center justify-center text-center">
                <div
                  dir={langPreset.isRtl ? 'rtl' : 'ltr'}
                  className="text-2xl font-medium text-[color:var(--color-one-text)]"
                  style={langPreset.isRtl ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" } : undefined}
                >
                  {langPreset.greetingVocalized}
                </div>
                <div className="mt-1.5 text-xs text-[var(--i2-brand)]">
                  {langPreset.greetingRomanization}
                </div>
                <div className="mt-1 text-xs text-[color:var(--color-one-text-muted)]">
                  {langPreset.greetingZh}
                </div>
              </div>
            )}

            {turns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col gap-2 ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-3 ${
                    turn.role === 'user'
                      ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                      : 'border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)]/85 text-[color:var(--color-one-text)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 text-[11px] opacity-75">
                    <span>
                      {turn.role === 'user'
                        ? isZh
                          ? '你说'
                          : 'You'
                        : isZh
                        ? `真人级${langPreset.nameZh}语伴`
                        : `${langPreset.nativeName} Friend`}
                    </span>
                    <span className="tabular-nums">{turn.timestamp}</span>
                  </div>

                  <div
                    dir="auto"
                    className="mt-1.5 text-base leading-[1.9]"
                    style={
                      /[\u0600-\u06FF]/.test(turn.vocalizedText || turn.text)
                        ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" }
                        : undefined
                    }
                  >
                    {turn.vocalizedText || turn.text}
                  </div>

                  {/* Romanization / Pronunciation directly below AI speech */}
                  {turn.role === 'assistant' && turn.romanization && (
                    <div className="mt-1 text-xs text-[var(--i2-brand)]">{turn.romanization}</div>
                  )}

                  {/* Chinese Translation directly below AI speech */}
                  {turn.role === 'assistant' && turn.coachingLoading && (
                    <div className="mt-2 flex items-center gap-1.5 border-t border-[var(--color-one-border)] pt-2 text-xs text-[color:var(--color-one-text-dim)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>{isZh ? '翻译中…' : 'Translating...'}</span>
                    </div>
                  )}

                  {turn.role === 'assistant' && turn.translationZh && (
                    <div className="mt-2 border-t border-[var(--color-one-border)] pt-2 text-sm leading-[1.9] text-[color:var(--color-one-text)]">
                      <span className="mr-1.5 font-medium text-[color:var(--color-one-text-dim)]">
                        {isZh ? '中文翻译' : 'Chinese'}
                      </span>
                      <span>{turn.translationZh}</span>
                    </div>
                  )}

                  {turn.role === 'assistant' && (
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => speakHumanVoice(turn.text)}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-1 text-[11px] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>{isZh ? '再听真人发音' : 'Replay'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Warm Encouragement + Gentle Correction Card right beneath user's utterance */}
                {turn.role === 'user' && turn.analyzing && (
                  <div className="flex items-center gap-1.5 text-xs text-[color:var(--color-one-text-dim)]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{isZh ? '看一下…' : 'Reviewing...'}</span>
                  </div>
                )}

                {turn.role === 'user' && turn.correction && (
                  <div
                    className={`w-full max-w-[92%] rounded-xl border border-[var(--color-one-border)] border-l-2 px-4 py-3 text-xs ${
                      turn.correction.hasError
                        ? 'border-l-[var(--i2-warning)] bg-[var(--i2-warning)]/[0.06]'
                        : 'border-l-[var(--i2-success)] bg-[var(--i2-success)]/[0.07]'
                    }`}
                  >
                    {/* Always lead with heartfelt encouragement! */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5 font-medium text-[color:var(--color-one-text)]">
                        {turn.correction.hasError ? (
                          <Heart className="mt-0.5 h-3.5 w-3.5 shrink-0 fill-[var(--i2-danger)] text-[var(--i2-danger)]" />
                        ) : (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--i2-success)]" />
                        )}
                        <span className="leading-[1.9]">
                          {turn.correction.praiseZh || (isZh ? '说得太棒啦！接话特别自然温柔，给你大大的赞！' : 'Wonderful job!')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => speakHumanVoice(turn.correction!.correctedAr)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-0.5 text-[11px] text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-elevated)] cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>{isZh ? '听示范' : 'Hear'}</span>
                      </button>
                    </div>

                    {/* Show vocalized/polished form; 讲解（转写/意思/小建议）默认收起，
                        点「展开」才看，不往对话流里塞长段（2026-11-30 删繁就简） */}
                    <div
                      dir="auto"
                      className="mt-2 text-base leading-[1.9] text-[color:var(--color-one-text)]"
                      style={
                        /[\u0600-\u06FF]/.test(turn.correction.correctedWithHarakat || turn.correction.correctedAr)
                          ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" }
                          : undefined
                      }
                    >
                      {turn.correction.correctedWithHarakat || turn.correction.correctedAr}
                    </div>

                    {(turn.correction.romanization || turn.correction.meaningZh || turn.correction.gentleTipZh) && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCorrectionIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(turn.id)) next.delete(turn.id);
                              else next.add(turn.id);
                              return next;
                            })
                          }
                          aria-expanded={expandedCorrectionIds.has(turn.id)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[color:var(--color-one-text-dim)] transition hover:text-[color:var(--color-one-text)] cursor-pointer"
                        >
                          <span>{expandedCorrectionIds.has(turn.id) ? (isZh ? '收起' : 'Less') : isZh ? '展开' : 'More'}</span>
                          <ChevronDown className={`h-3 w-3 transition-transform ${expandedCorrectionIds.has(turn.id) ? 'rotate-180' : ''}`} />
                        </button>
                        {expandedCorrectionIds.has(turn.id) && (
                          <>
                            {turn.correction.romanization && (
                              <div className="mt-0.5 text-[11px] text-[var(--i2-brand)]">
                                {turn.correction.romanization}
                              </div>
                            )}

                            {turn.correction.meaningZh && (
                              <div className="mt-1 text-[color:var(--color-one-text-muted)]">
                                {isZh ? '中文意思：' : 'Meaning: '}
                                {turn.correction.meaningZh}
                              </div>
                            )}

                            {turn.correction.gentleTipZh && (
                              <div className="mt-1 leading-[1.9] text-[color:var(--color-one-text)]">
                                {turn.correction.hasError ? (isZh ? '温柔小建议：' : 'Gentle tip: ') : ''}
                                {turn.correction.gentleTipZh}
                              </div>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* Live streaming transcripts */}
            {liveUserDraft && (
              <div className="flex justify-end">
                <div className="max-w-[85%] md:max-w-[72%] lg:max-w-[64%] rounded-2xl bg-[var(--i2-brand)]/75 px-4 py-2.5 text-sm text-[var(--i2-on-brand)]">
                  <div className="text-[11px] opacity-80">{isZh ? '正在听你说…' : 'Hearing you...'}</div>
                  <div dir="auto" className="mt-1">
                    {liveUserDraft}
                  </div>
                </div>
              </div>
            )}

            {liveTutorDraft && (
              <div className="flex justify-start">
                <div className="max-w-[85%] md:max-w-[72%] lg:max-w-[64%] rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)]/70 px-4 py-2.5 text-sm text-[color:var(--color-one-text)]">
                  <div className="text-[11px] text-[var(--i2-danger)]">
                    {isZh ? `真人级${langPreset.nameZh}语伴回应中…` : 'Friend replying...'}
                  </div>
                  <div
                    dir="auto"
                    className="mt-1 text-base leading-[1.9]"
                    style={
                      /[\u0600-\u06FF]/.test(liveTutorDraft)
                        ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" }
                        : undefined
                    }
                  >
                    {liveTutorDraft}
                  </div>
                  {liveTutorPartialZh && (
                    <div className="mt-1.5 border-t border-[var(--color-one-border)] pt-1.5 text-xs text-[color:var(--color-one-text-muted)]">
                      <span className="mr-1.5 font-medium text-[color:var(--color-one-text-dim)]">
                        {isZh ? '实时中文' : 'Live meaning'}
                      </span>
                      <span>{liveTutorPartialZh}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* GUIDED NEXT-SENTENCE COACH STRIP ("下一句你可以这样说") — UPDATES IN PARALLEL WHILE AI IS STILL SPEAKING! */}
          <div className="border-t border-[var(--color-one-border)] bg-[var(--color-one-surface-elevated)]/45 px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--color-one-text)]">
                <MessageSquareQuote className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                <span>{isZh ? '下一句你可以这样说' : 'What you can say next'}</span>
              </div>
              <div className="flex items-center gap-2">
                {suggestionsLoading && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--i2-brand)]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{isZh ? '备好中…' : 'Preparing...'}</span>
                  </span>
                )}
                <button
                  type="button"
                  disabled={suggestionsLoading}
                  onClick={() => void handleRefreshSuggestions()}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-0.5 text-[11px] text-[color:var(--color-one-text-muted)] transition hover:border-[var(--i2-brand)] hover:text-[color:var(--color-one-text)] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${suggestionsLoading ? 'animate-spin' : ''}`} />
                  <span>{isZh ? '换一批教我' : 'Refresh'}</span>
                </button>
              </div>
            </div>

            {suggestionsError && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--i2-warning)]/35 bg-[var(--i2-warning)]/10 px-3 py-2 text-xs text-[var(--i2-warning)]">
                <span>{suggestionsError}</span>
                <button
                  type="button"
                  onClick={() => void handleRefreshSuggestions()}
                  className="shrink-0 rounded-md border border-[var(--i2-warning)]/40 px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--i2-warning)]/15 cursor-pointer"
                >
                  {isZh ? '重试' : 'Retry'}
                </button>
              </div>
            )}

            {displayedSuggestions.length === 0 && suggestionsLoading ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="h-24 animate-pulse rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/70 p-3"
                  />
                ))}
              </div>
            ) : displayedSuggestions.length > 0 ? (
              <div
                className={`grid grid-cols-1 gap-2 sm:grid-cols-2 transition-opacity ${
                  suggestionsLoading ? 'opacity-60' : 'opacity-100'
                }`}
              >
                {displayedSuggestions.slice(0, 3).map((sug, idx) => (
                  <div
                    key={`${sug.targetText}_${idx}`}
                    className="flex flex-col justify-between rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/80 p-3 transition hover:border-[var(--i2-brand)]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--i2-brand)]">
                          {sug.toneTagZh}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => speakHumanVoice(sug.targetText)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 py-0.5 text-[11px] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                          >
                            <Volume2 className="h-3 w-3" />
                            <span>{isZh ? '听真人读' : 'Hear'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={sendingText}
                            onMouseEnter={() => schedulePredictiveSpeculation(sug.targetText, 160)}
                            onFocus={() => schedulePredictiveSpeculation(sug.targetText, 160)}
                            onClick={() => void handleSendTextMessage(sug.targetText)}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--i2-brand)] px-2 py-0.5 text-[11px] font-medium text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] disabled:opacity-50 cursor-pointer"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>{isZh ? '我就说这句' : 'Say this'}</span>
                          </button>
                        </div>
                      </div>
                      <div
                        dir="auto"
                        className="mt-1.5 text-sm font-medium leading-[1.9] text-[color:var(--color-one-text)]"
                        style={
                          /[\u0600-\u06FF]/.test(sug.vocalizedText || sug.targetText)
                            ? { fontFamily: "'Noto Naskh Arabic', 'Amiri', serif" }
                            : undefined
                        }
                      >
                        {sug.vocalizedText || sug.targetText}
                      </div>
                      {sug.romanization && (
                        <div className="mt-0.5 text-[11px] text-[color:var(--color-one-text-dim)]">
                          {sug.romanization}
                        </div>
                      )}
                      {sug.translationZh && (
                        <div className="mt-0.5 text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
                          {sug.translationZh}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[var(--color-one-border)] px-3 py-3 text-xs text-[color:var(--color-one-text-muted)]">
                {isZh ? '说一句，这里会出现下一句提示。' : 'Say a line to get next-reply prompts here.'}
              </div>
            )}
          </div>

          {/* Bottom Voice + Text Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendTextMessage();
            }}
            className="flex items-center gap-2 border-t border-[var(--color-one-border)] px-4 py-3"
          >
            <button
              type="button"
              onClick={
                isConnected && liveMode === 'gemini_live' ? handleInterruptNow : startBrowserSpeechRecognition
              }
              title={isZh ? `点击说一句${langPreset.nameZh}` : 'Speak'}
              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
                fallbackListening
                  ? 'border-[var(--i2-danger)] bg-[var(--i2-danger)] text-[var(--i2-on-brand)]'
                  : 'border-[var(--color-one-border)] text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)]'
              }`}
            >
              <Mic className="h-4 w-4" />
            </button>
            <input
              type="text"
              dir="auto"
              value={textInput}
              onChange={(e) => {
                const nextVal = e.target.value;
                setTextInput(nextVal);
                if (nextVal.trim().length >= 8) {
                  schedulePredictiveSpeculation(nextVal, 360);
                }
              }}
              placeholder={isZh ? `用${langPreset.nameZh}或中文回复…` : `Reply in ${langPreset.nativeName} or Chinese...`}
              className="h-10 flex-1 rounded-xl border border-[var(--color-one-border)] bg-transparent px-3.5 text-sm text-[color:var(--color-one-text)] placeholder:text-[color:var(--color-one-text-dim)] focus:border-[var(--i2-brand)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!textInput.trim() || sendingText}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-4 text-sm font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              {sendingText ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span>{isZh ? '发送' : 'Send'}</span>
            </button>
          </form>
      </div>
    </div>
  );
};

export const WorldRealtimeVoiceTutor = RealtimeArabicVoiceTutor;

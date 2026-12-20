import React, { useEffect, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  ArrowRight,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Languages,
  Layers,
  Sparkles,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  EMPTY_ARABIC_STUDY_STATE,
  localDayKey,
  parseArabicStudyState,
  type ArabicStudyState,
} from './arabicLearning.ts';
import { AuthoritativeDictionaryStudio } from './AuthoritativeDictionaryStudio.tsx';
import { EnglishLearningSection } from './EnglishLearningSection.tsx';
import { DuolingoImmersionPlatform } from './DuolingoImmersionPlatform.tsx';
import { SmartSrsFlashcards, getTodaySrsStats } from './SmartSrsFlashcards.tsx';
import { RealtimeArabicVoiceTutor } from './RealtimeArabicVoiceTutor.tsx';
import { LanguageExamCenter } from './LanguageExamCenter.tsx';
import { LanguageBasics } from './LanguageBasics.tsx';
import { ShadowingImmersionLab } from './ShadowingImmersionLab.tsx';
import { AuthenticReaderStudio } from './AuthenticReaderStudio.tsx';
import { RootMorphologyStudio } from './RootMorphologyStudio.tsx';
import { DualWaveformShadowStudio, getSpeakingSecondsToday } from './DualWaveformShadowStudio.tsx';
import { accentVariantsFor, loadTutorAccent, saveTutorAccent } from './tutorPrefs.ts';
// ONE LANGUAGE INTELLIGENCE：学习智能（开关 ONE_LANGUAGE_INTEL 控制显隐；关时入口不渲染）
import { languageIntelApi } from './intel/api.ts';
import { LanguageIntelHome, type IntelView } from './intel/LanguageIntelHome.tsx';
import { PlacementTest } from './intel/PlacementTest.tsx';
import { LearningPathView } from './intel/LearningPathView.tsx';
import { ListeningCenter } from './intel/ListeningCenter.tsx';
import { WritingTutor } from './intel/WritingTutor.tsx';
import { GrammarStudio } from './intel/GrammarStudio.tsx';
import { VocabularyStudio } from './intel/VocabularyStudio.tsx';
import { PronunciationLab } from './intel/PronunciationLab.tsx';
import { ReadingTrainer } from './intel/ReadingTrainer.tsx';
import { TodayReviewQueue } from './intel/TodayReviewQueue.tsx';
import { LearningArchive } from './intel/LearningArchive.tsx';
import type { LearningAgentAction } from '../../agent/agentClient.ts';
import { oneToast } from '../ui/interactions.tsx';
import {
  BRIDGE_UPDATED_EVENT,
  LANG_CONTEXT_EVENT,
  carryPhraseToAi,
  consumePendingLanguageBridgeContext,
  listSavedBridgePhrases,
  removeSavedBridgePhrase,
  requestWorkspaceNavigate,
  saveBridgePhraseToSrsAndRecord,
  type LanguageBridgeContext,
  type SavedInterpreterPhrase,
} from '../../services/oneStudyBridge.ts';

const STORAGE_KEY = 'earth_one_arabic_learning_v1';

type Copy = {
  title: string;
  subtitle: string;
  practice: string;
  alphabet: string;
  letters: string;
  due: string;
  streak: string;
  today: string;
  mastered: string;
  dailyGoal: string;
  startPractice: string;
  dailyLimit: string;
  localOnly: string;
  caughtUp: string;
  caughtUpHint: string;
  returnHome: string;
  question: string;
  reveal: string;
  answer: string;
  forms: string;
  example: string;
  listen: string;
  voiceUnavailable: string;
  again: string;
  hard: string;
  good: string;
  easy: string;
  sessionDone: string;
  sessionDoneHint: string;
  nextSession: string;
  back: string;
  selectLetter: string;
  isolated: string;
  initial: string;
  medial: string;
  final: string;
};

const COPY: Record<Language, Copy> = {
  zh: {
    title: '语言学习中心',
    subtitle: '世界语言实时语音对话（默认阿拉伯语实时对话）：真人级温柔声线、实时中文翻译、下一句引导提示与鼓励纠错，内置权威词典与多语课程。',
    practice: '今日复习',
    alphabet: '字母表',
    letters: '字母',
    due: '待复习',
    streak: '连续学习',
    today: '今日练习',
    mastered: '已掌握字母',
    dailyGoal: '每日目标',
    startPractice: '开始今日练习',
    dailyLimit: '每日最多加入 5 个新字母；到期卡片优先。',
    localOnly: '所有学习进度与间隔记忆曲线保存在本地设备。',
    caughtUp: '今天已完成',
    caughtUpHint: '目前没有到期卡片，可以前往字母表巩固连写字形或切换权威词典查词。',
    returnHome: '返回阿语复习首页',
    question: '这是什么字母？',
    reveal: '显示答案',
    answer: '字母名称与发音提示',
    forms: '字形变化',
    example: '例词',
    listen: '听设备发音',
    voiceUnavailable: '此设备未检测到阿拉伯语语音引擎。',
    again: '再练一次',
    hard: '有点难',
    good: '记住了',
    easy: '很轻松',
    sessionDone: '本轮完成',
    sessionDoneHint: '复习结果已保存到此设备。',
    nextSession: '再检查一次',
    back: '返回',
    selectLetter: '选择一个字母查看连写字形和例词。',
    isolated: '单独',
    initial: '词首',
    medial: '词中',
    final: '词尾',
  },
  en: {
    title: 'Language Learning Center',
    subtitle:
      'Pure language mastery: Cambridge/Oxford-standard bilingual dictionary API, live AI spoken roleplay, English engine, multi-language immersion, and Arabic script.',
    practice: "Today's review",
    alphabet: 'Alphabet',
    letters: 'Letters',
    due: 'Due',
    streak: 'Day streak',
    today: 'Practiced today',
    mastered: 'Mastered letters',
    dailyGoal: 'Daily goal',
    startPractice: "Start today's practice",
    dailyLimit: 'Up to 5 new letters per day; due cards come first.',
    localOnly: 'Study progress and spaced repetition schedules stay on this device.',
    caughtUp: 'You are caught up',
    caughtUpHint: 'No cards are due right now. Review letter forms or explore the dictionary.',
    returnHome: 'Back to Arabic home',
    question: 'Which letter is this?',
    reveal: 'Reveal answer',
    answer: 'Letter name and sound hint',
    forms: 'Letter forms',
    example: 'Example',
    listen: 'Hear device pronunciation',
    voiceUnavailable: 'No Arabic speech voice is available in this browser.',
    again: 'Again',
    hard: 'Hard',
    good: 'Good',
    easy: 'Easy',
    sessionDone: 'Session complete',
    sessionDoneHint: 'Your review has been saved on this device.',
    nextSession: 'Check again',
    back: 'Back',
    selectLetter: 'Choose a letter to see its joining forms and an example.',
    isolated: 'Isolated',
    initial: 'Initial',
    medial: 'Medial',
    final: 'Final',
  },
  ar: {
    title: 'مركز تعلّم اللغات',
    subtitle: 'مركز مخصّص لإتقان اللغات: قاموس كامبريدج وأكسفورد ثنائي اللغة، محادثة ذكية، محرك الإنجليزية، دورات متعددة اللغات، وأساسيات العربية.',
    practice: 'مراجعة اليوم',
    alphabet: 'الأبجدية',
    letters: 'الحروف',
    due: 'للمراجعة',
    streak: 'أيام متتالية',
    today: 'تدرّبت اليوم',
    mastered: 'حروف متقنة',
    dailyGoal: 'الهدف اليومي',
    startPractice: 'ابدأ تدريب اليوم',
    dailyLimit: 'تُضاف خمسة حروف جديدة كحد أقصى يوميًا؛ وتظهر البطاقات المستحقة أولًا.',
    localOnly: 'يبقى التقدّم محفوظًا على هذا الجهاز.',
    caughtUp: 'أنهيت تدريب اليوم',
    caughtUpHint: 'لا توجد بطاقات مستحقة حاليًا.',
    returnHome: 'العودة إلى صفحة العربية',
    question: 'ما هذا الحرف؟',
    reveal: 'أظهر الإجابة',
    answer: 'اسم الحرف ودليل النطق',
    forms: 'أشكال الحرف',
    example: 'مثال',
    listen: 'استمع إلى النطق',
    voiceUnavailable: 'لا يتوفر صوت عربي في هذا المتصفح.',
    again: 'أعد',
    hard: 'صعب',
    good: 'جيد',
    easy: 'سهل',
    sessionDone: 'اكتملت الجولة',
    sessionDoneHint: 'حُفظت المراجعة على هذا الجهاز.',
    nextSession: 'تحقّق مرة أخرى',
    back: 'رجوع',
    selectLetter: 'اختر حرفًا لرؤية أشكاله ومثال عليه.',
    isolated: 'منفصل',
    initial: 'أول الكلمة',
    medial: 'وسط الكلمة',
    final: 'آخر الكلمة',
  },
  es: {
    title: 'Centro de Aprendizaje de Idiomas',
    subtitle: 'Enfoque 100% idiomas: diccionario bilingüe estándar Cambridge, práctica oral con IA, motor de inglés, inmersión multilingüe y alfabeto árabe.',
    practice: 'Repaso de hoy',
    alphabet: 'Alfabeto',
    letters: 'Letras',
    due: 'Pendientes',
    streak: 'Días seguidos',
    today: 'Practicadas hoy',
    mastered: 'Letras dominadas',
    dailyGoal: 'Meta diaria',
    startPractice: 'Empezar la práctica de hoy',
    dailyLimit: 'Hasta 5 letras nuevas al día; primero aparecen las tarjetas pendientes.',
    localOnly: 'El progreso queda guardado en este navegador.',
    caughtUp: 'Has terminado por hoy',
    caughtUpHint: 'No hay tarjetas pendientes.',
    returnHome: 'Volver al inicio',
    question: '¿Qué letra es?',
    reveal: 'Mostrar respuesta',
    answer: 'Nombre y pista de pronunciación',
    forms: 'Formas de la letra',
    example: 'Ejemplo',
    listen: 'Escuchar pronunciación',
    voiceUnavailable: 'Este navegador no tiene una voz árabe disponible.',
    again: 'Otra vez',
    hard: 'Difícil',
    good: 'Bien',
    easy: 'Fácil',
    sessionDone: 'Sesión completada',
    sessionDoneHint: 'El repaso se guardó en este dispositivo.',
    nextSession: 'Comprobar de nuevo',
    back: 'Volver',
    selectLetter: 'Elige una letra para ver sus formas y un ejemplo.',
    isolated: 'Aislada',
    initial: 'Inicial',
    medial: 'Medial',
    final: 'Final',
  },
  fr: {
    title: 'Centre d’apprentissage des langues',
    subtitle: '100% dédié aux langues : dictionnaire bilingue standard Cambridge, pratique orale IA, moteur d’anglais, immersion multilingue et alphabet arabe.',
    practice: 'Révision du jour',
    alphabet: 'Alphabet',
    letters: 'Lettres',
    due: 'À réviser',
    streak: 'Jours consécutifs',
    today: 'Pratiquées aujourd’hui',
    mastered: 'Lettres maîtrisées',
    dailyGoal: 'Objectif quotidien',
    startPractice: 'Commencer la séance du jour',
    dailyLimit: 'Jusqu’à 5 nouvelles lettres par jour ; les cartes dues passent en premier.',
    localOnly: 'La progression reste dans ce navigateur.',
    caughtUp: 'C’est terminé pour aujourd’hui',
    caughtUpHint: 'Aucune carte n’est due.',
    returnHome: 'Retour à l’accueil',
    question: 'Quelle est cette lettre ?',
    reveal: 'Afficher la réponse',
    answer: 'Nom et indication de prononciation',
    forms: 'Formes de la lettre',
    example: 'Exemple',
    listen: 'Écouter la prononciation',
    voiceUnavailable: 'Aucune voix arabe n’est disponible dans ce navigateur.',
    again: 'Encore',
    hard: 'Difficile',
    good: 'Bien',
    easy: 'Facile',
    sessionDone: 'Séance terminée',
    sessionDoneHint: 'La révision a été enregistrée sur cet appareil.',
    nextSession: 'Vérifier à nouveau',
    back: 'Retour',
    selectLetter: 'Choisissez une lettre pour voir ses formes et un exemple.',
    isolated: 'Isolée',
    initial: 'Initiale',
    medial: 'Médiane',
    final: 'Finale',
  },
  ru: {
    title: 'Центр изучения языков',
    subtitle: 'Только языки: двуязычный словарь стандарта Cambridge, разговорная практика с ИИ, движок английского, мультиязычное погружение и арабский алфавит.',
    practice: 'Повторение на сегодня',
    alphabet: 'Алфавит',
    letters: 'Буквы',
    due: 'К повторению',
    streak: 'Дней подряд',
    today: 'Практика сегодня',
    mastered: 'Освоено букв',
    dailyGoal: 'Цель на день',
    startPractice: 'Начать сегодняшнее занятие',
    dailyLimit: 'До 5 новых букв в день; сначала карточки к повторению.',
    localOnly: 'Прогресс хранится только в этом браузере.',
    caughtUp: 'На сегодня всё',
    caughtUpHint: 'Нет карточек к повторению.',
    returnHome: 'На главную обучения',
    question: 'Что это за буква?',
    reveal: 'Показать ответ',
    answer: 'Название буквы и подсказка по звуку',
    forms: 'Формы буквы',
    example: 'Пример',
    listen: 'Прослушать произношение',
    voiceUnavailable: 'В этом браузере нет доступного арабского голоса.',
    again: 'Ещё раз',
    hard: 'Сложно',
    good: 'Хорошо',
    easy: 'Легко',
    sessionDone: 'Занятие завершено',
    sessionDoneHint: 'Повторение сохранено на этом устройстве.',
    nextSession: 'Проверить снова',
    back: 'Назад',
    selectLetter: 'Выберите букву, чтобы увидеть её формы и пример.',
    isolated: 'Изолированная',
    initial: 'Начальная',
    medial: 'Средняя',
    final: 'Конечная',
  },
};

interface ArabicLearningHubProps {
  lang: Language;
  onOpenLibrary?: () => void;
  quickAction?: LearningAgentAction | null;
  memberNumber?: string;
}

type TargetLangCode = 'ar' | 'en' | 'es' | 'fr';
type CoreWorkspace = 'input' | 'memory' | 'shadow' | 'speak';
type InputSubTab = 'authentic' | 'english_engine' | 'courses' | 'ai_reading' | 'listening';
type MemorySubTab = 'srs' | 'roots' | 'dictionary' | 'basics' | 'server_vocab';
type ShadowSubTab = 'dual_wave' | 'classic_shadow' | 'pronunciation';
type SpeakSubTab = 'live_tutor' | 'exam' | 'writing' | 'grammar' | 'archive';

const TARGET_LANG_STORAGE_KEY = 'earth_one_active_target_lang_v1';

const TARGET_LANG_OPTIONS: Array<{ code: TargetLangCode; zh: string; en: string; short: string }> = [
  { code: 'ar', zh: '阿拉伯语', en: 'Arabic', short: 'AR' },
  { code: 'en', zh: '英语', en: 'English', short: 'EN' },
  { code: 'es', zh: '西语', en: 'Spanish', short: 'ES' },
  { code: 'fr', zh: '法语', en: 'French', short: 'FR' },
];

function readSavedTargetLang(): TargetLangCode {
  if (typeof window === 'undefined') return 'ar';
  try {
    const v = window.localStorage.getItem(TARGET_LANG_STORAGE_KEY);
    if (v === 'ar' || v === 'en' || v === 'es' || v === 'fr') return v;
  } catch {}
  return 'ar';
}

function formatSpeakingDuration(seconds: number, isZh: boolean): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return isZh ? `${s}秒` : `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (r === 0) return isZh ? `${m}分` : `${m}m`;
  return isZh ? `${m}分${r}秒` : `${m}m ${r}s`;
}

function readSavedProgress(): ArabicStudyState {
  if (typeof window === 'undefined') return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  try {
    return parseArabicStudyState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  }
}

export const ArabicLearningHub: React.FC<ArabicLearningHubProps> = ({ lang, quickAction, memberNumber }) => {
  const t = COPY[lang] || COPY.en;
  const isZh = lang === 'zh';
  const isRtl = lang === 'ar';

  const [targetLang, setTargetLang] = useState<TargetLangCode>(readSavedTargetLang);
  const [dialectLocale, setDialectLocale] = useState<string>(() => loadTutorAccent(readSavedTargetLang()));
  const [workspace, setWorkspace] = useState<CoreWorkspace>('input');
  const [inputSub, setInputSub] = useState<InputSubTab>('authentic');
  const [memorySub, setMemorySub] = useState<MemorySubTab>('srs');
  const [shadowSub, setShadowSub] = useState<ShadowSubTab>('dual_wave');
  const [speakSub, setSpeakSub] = useState<SpeakSubTab>('live_tutor');
  const [intelEnabled, setIntelEnabled] = useState(false);
  const [intelView, setIntelView] = useState<IntelView>('home');
  const [companionRailOpen, setCompanionRailOpen] = useState(false);
  const [savedPhrases, setSavedPhrases] = useState<SavedInterpreterPhrase[]>(() => listSavedBridgePhrases());
  const [speakingSeconds, setSpeakingSeconds] = useState<number>(() => getSpeakingSecondsToday());

  const dialectOptions = accentVariantsFor(targetLang);
  const bilingualTarget: 'ar' | 'en' = targetLang === 'ar' ? 'ar' : 'en';

  const handleSelectTargetLang = (next: TargetLangCode) => {
    setTargetLang(next);
    setDialectLocale(loadTutorAccent(next));
    try {
      window.localStorage.setItem(TARGET_LANG_STORAGE_KEY, next);
    } catch {}
  };

  const handleSelectDialect = (locale: string) => {
    setDialectLocale(locale);
    saveTutorAccent(targetLang, locale);
  };

  const openLegacyTab = (tab: 'flashcards' | 'dictionary' | 'arabic_live' | 'basics') => {
    if (tab === 'flashcards') {
      setWorkspace('memory');
      setMemorySub('srs');
      return;
    }
    if (tab === 'dictionary') {
      setWorkspace('memory');
      setMemorySub('dictionary');
      return;
    }
    if (tab === 'basics') {
      setWorkspace('memory');
      setMemorySub('basics');
      return;
    }
    setWorkspace('speak');
    setSpeakSub('live_tutor');
  };

  const handleIntelNavigate = (v: IntelView) => {
    if (v === 'reading') {
      setWorkspace('input');
      setInputSub('ai_reading');
      return;
    }
    if (v === 'listening') {
      setWorkspace('input');
      setInputSub('listening');
      return;
    }
    if (v === 'vocabulary') {
      setWorkspace('memory');
      setMemorySub('server_vocab');
      return;
    }
    if (v === 'pronunciation') {
      setWorkspace('shadow');
      setShadowSub('pronunciation');
      return;
    }
    if (v === 'writing') {
      setWorkspace('speak');
      setSpeakSub('writing');
      return;
    }
    if (v === 'grammar') {
      setWorkspace('speak');
      setSpeakSub('grammar');
      return;
    }
    setWorkspace('speak');
    setSpeakSub('archive');
    setIntelView(v);
  };

  useEffect(() => {
    let alive = true;
    languageIntelApi
      .status()
      .then((s) => {
        if (alive) setIntelEnabled(Boolean(s?.enabled));
      })
      .catch(() => {
        if (alive) setIntelEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const [study] = useState<ArabicStudyState>(readSavedProgress);
  const [srsStats, setSrsStats] = useState(() => getTodaySrsStats());

  useEffect(() => {
    const syncAll = () => {
      setSrsStats(getTodaySrsStats());
      setSavedPhrases(listSavedBridgePhrases());
      setSpeakingSeconds(getSpeakingSecondsToday());
    };
    window.addEventListener('earthone-srs-updated', syncAll);
    window.addEventListener(BRIDGE_UPDATED_EVENT, syncAll);
    return () => {
      window.removeEventListener('earthone-srs-updated', syncAll);
      window.removeEventListener(BRIDGE_UPDATED_EVENT, syncAll);
    };
  }, []);

  useEffect(() => {
    const applyBridgeContext = (ctx: LanguageBridgeContext | null) => {
      if (!ctx) return;
      if (ctx.targetTab) openLegacyTab(ctx.targetTab);
    };
    applyBridgeContext(consumePendingLanguageBridgeContext());

    const onLangBridge = (e: Event) => {
      const ctx = (e as CustomEvent<LanguageBridgeContext>).detail || consumePendingLanguageBridgeContext();
      applyBridgeContext(ctx);
    };
    window.addEventListener(LANG_CONTEXT_EVENT, onLangBridge as EventListener);
    return () => window.removeEventListener(LANG_CONTEXT_EVENT, onLangBridge as EventListener);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(study));
    } catch {}
  }, [study]);

  useEffect(
    () => () => {
      stopExpressiveSpeech();
    },
    []
  );

  useEffect(() => {
    if (!quickAction) return;
    if (quickAction.language === 'en' || quickAction.tab === 'english') {
      handleSelectTargetLang('en');
      setWorkspace('input');
      setInputSub('english_engine');
      return;
    }
    if (quickAction.tab === 'duolingo_platform') {
      setWorkspace('input');
      setInputSub('courses');
      return;
    }
    if (quickAction.tab === 'practice' || quickAction.tab === 'alphabet') {
      setWorkspace('memory');
      setMemorySub('basics');
      return;
    }
    setWorkspace('memory');
    setMemorySub('dictionary');
  }, [quickAction?.seq]);

  const now = new Date();
  const today = localDayKey(now);
  const practicedToday = Object.values(study.cards).filter(
    (card) => card.lastReviewedAt?.slice(0, 10) === today
  ).length;
  const masteredCount = Object.values(study.cards).filter((card) => card.repetitions >= 2).length;

  const railContent = (
    <div className="pa-surface rounded-xl divide-y divide-[var(--color-one-border)]">
      {/* Live Translated / Cross-Module Phrases */}
      <div className="p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="pa-mono text-[10.5px] uppercase tracking-[0.06em] text-[color:var(--color-one-text-dim)]">
              {isZh ? 'CROSS-MODULE VOCAB' : 'BRIDGE VOCABULARY'}
            </div>
            <h2 className="mt-0.5 text-[13.5px] font-semibold text-[color:var(--color-one-text)]">
              {isZh ? '跨区收藏生词' : 'Saved Study Phrases'}
            </h2>
          </div>
          <span className="pa-mono text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
            {savedPhrases.length}
          </span>
        </div>

        {savedPhrases.length === 0 ? (
          <p className="mt-2.5 text-xs leading-relaxed text-[color:var(--color-one-text-dim)]">
            {isZh
              ? '在「实时翻译」或「ONE AI」点击存词 / 存卡，生词会直接同步到这里加入今日复习。'
              : 'Save any phrase in Live Translate or ONE AI to review it right here.'}
          </p>
        ) : (
          <div className="mt-3 divide-y divide-[var(--color-one-border)]">
            {savedPhrases.slice(0, 6).map((item) => (
              <div key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="pa-mono text-[10.5px] uppercase text-[color:var(--color-one-text-dim)]">
                      {item.sourceLanguage} → {item.targetLanguage}
                    </div>
                    <p className="mt-0.5 text-[13px] font-medium text-[color:var(--color-one-text)] break-words">
                      {item.sourceText}
                    </p>
                    <p className="mt-0.5 text-xs text-[color:var(--color-one-text-muted)] break-words">
                      {item.translatedText}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSavedBridgePhrase(item.id)}
                    aria-label={isZh ? '移除词条' : 'Remove phrase'}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[color:var(--color-one-text-dim)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      saveBridgePhraseToSrsAndRecord({
                        sourceText: item.sourceText,
                        translatedText: item.translatedText,
                        sourceLanguage: item.sourceLanguage,
                        targetLanguage: item.targetLanguage,
                        mode: 'language_rail',
                      });
                      setWorkspace('memory');
                      setMemorySub('srs');
                      oneToast(isZh ? '已同步至记忆卡片并开启复习' : 'Added to flashcard deck');
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 text-[11px] font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer whitespace-nowrap"
                  >
                    <BookmarkPlus className="h-3 w-3" />
                    <span>{isZh ? '去复习' : 'Review'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      carryPhraseToAi({
                        origin: 'language',
                        sourceText: item.sourceText,
                        translatedText: item.translatedText,
                        sourceLanguage: item.sourceLanguage,
                        targetLanguage: item.targetLanguage,
                        isZh,
                      })
                    }
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--color-one-border)] px-2 text-[11px] font-medium text-[color:var(--color-one-text)] hover:border-[var(--i2-brand)] cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="h-3 w-3 text-[var(--i2-brand)]" />
                    <span>{isZh ? '请 ONE AI 精讲' : 'Ask ONE AI'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Direct Cross-Module Coaching Actions */}
      <div className="p-4 space-y-2">
        <div className="pa-mono text-[10.5px] uppercase tracking-[0.06em] text-[color:var(--color-one-text-dim)]">
          {isZh ? 'WORKFLOW CONTINUITY' : 'LINKED WORKFLOWS'}
        </div>
        <button
          type="button"
          onClick={() =>
            carryPhraseToAi({
              origin: 'language',
              sourceText: isZh ? '阿拉伯语与英语每日情景实战陪练' : 'Arabic & English daily spoken drill',
              prompt: isZh
                ? '请担任我的双语外教伙伴：给我设计一组 4 轮生活化实战口语对话（含音标/发音拆解与地道改写），一次出一句等我接。'
                : 'Be my bilingual tutor: run a 4-turn realistic spoken roleplay with phonetic tips and natural phrasing, one turn at a time.',
              isZh,
            })
          }
          className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg border border-[var(--color-one-border)] px-3 py-2 text-left text-xs font-medium text-[color:var(--color-one-text)] transition-colors hover:border-[var(--i2-brand)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
            <span>{isZh ? '请 ONE AI 开启口语情景陪练' : 'AI Spoken Roleplay'}</span>
          </span>
          <ArrowRight className="h-3.5 w-3.5 opacity-60" />
        </button>

        <button
          type="button"
          onClick={() => requestWorkspaceNavigate('interpreter')}
          className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg border border-[var(--color-one-border)] px-3 py-2 text-left text-xs font-medium text-[color:var(--color-one-text)] transition-colors hover:border-[var(--color-one-border)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Languages className="h-3.5 w-3.5 text-[color:var(--color-one-text-muted)]" />
            <span>{isZh ? '打开实时翻译抓取地道表达' : 'Open Live Translate'}</span>
          </span>
          <ArrowRight className="h-3.5 w-3.5 opacity-60" />
        </button>
      </div>
    </div>
  );

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="i2-page i2-mod i2-vars-original min-h-[calc(100vh-4rem)] w-full px-4 pb-16 pt-5 text-[color:var(--color-one-text)] sm:px-6 lg:px-10"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
        {/* Precision Acoustic Instrument Masthead */}
        <header className="flex flex-col gap-4 border-b border-[var(--color-one-border)] pb-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="pa-mono flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.06em] text-[color:var(--color-one-text-dim)]">
                <span>{isZh ? 'LANGUAGE STUDIO' : 'LANGUAGE STUDIO'}</span>
                <span aria-hidden="true">·</span>
                <span>{isZh ? '阿语 · 英语双主线' : 'ARABIC & ENGLISH CORE'}</span>
              </div>
              <h1 className="qh-serif i2-text-title1 mt-1 text-2xl font-semibold tracking-tight text-[color:var(--color-one-text)] text-balance sm:text-[30px]">
                {t.title}
              </h1>

              {/* Global Language & Dialect Switcher */}
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <div
                  role="group"
                  aria-label={isZh ? '目标学习语言' : 'Target learning language'}
                  className="inline-flex items-center divide-x divide-[var(--color-one-border)] rounded-lg border border-[var(--color-one-border)] overflow-hidden"
                >
                  {TARGET_LANG_OPTIONS.map((opt) => {
                    const active = targetLang === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => handleSelectTargetLang(opt.code)}
                        className={`min-h-[36px] px-3 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[var(--i2-brand)] font-semibold text-[var(--i2-on-brand)]'
                            : 'text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                        }`}
                      >
                        <span>{isZh ? opt.zh : opt.en}</span>
                      </button>
                    );
                  })}
                </div>

                {dialectOptions.length > 0 && (
                  <label className="inline-flex items-center gap-2 text-xs text-[color:var(--color-one-text-muted)]">
                    <span className="sr-only">{isZh ? '口音与方言变体' : 'Accent or dialect'}</span>
                    <select
                      value={dialectLocale}
                      onChange={(e) => handleSelectDialect(e.target.value)}
                      aria-label={isZh ? '选择口音或方言' : 'Select accent or dialect'}
                      className="min-h-[36px] rounded-lg border border-[var(--color-one-border)] bg-transparent px-2.5 text-xs text-[color:var(--color-one-text)] focus:border-[var(--i2-brand)] focus:outline-none cursor-pointer"
                    >
                      {dialectOptions.map((v) => (
                        <option
                          key={v.locale}
                          value={v.locale}
                          className="bg-[var(--color-one-surface)] text-[color:var(--color-one-text)]"
                        >
                          {isZh ? v.labelZh : v.labelEn}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>

            {/* Unified Study Progress Strip (Zero-pill, hairline dividers, tabular-nums) */}
            <div className="flex flex-wrap items-center gap-4 border-t border-[var(--color-one-border)] pt-3 lg:border-t-0 lg:pt-0">
              <div className="flex items-center gap-4 sm:gap-5 text-xs">
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{isZh ? '待复习词卡' : 'Due Cards'}</div>
                  <div className="pa-mono mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.dueCount}
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{isZh ? '今日完成' : 'Today'}</div>
                  <div className="pa-mono mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.reviewedToday + practicedToday}
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{isZh ? '今日开口' : 'Spoken'}</div>
                  <div className="pa-mono mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {formatSpeakingDuration(speakingSeconds, isZh)}
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{isZh ? '已掌握' : 'Mastered'}</div>
                  <div className="pa-mono mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.masteredCount + masteredCount}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setWorkspace('memory');
                  setMemorySub('srs');
                }}
                className="i2-btn i2-pressable inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-4 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] cursor-pointer whitespace-nowrap"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{isZh ? '开始今日复习' : 'Start Review'}</span>
              </button>
            </div>
          </div>

          {/* 4 Unified Core Workspaces — Pure Editorial Typographic Tabs */}
          <nav
            aria-label={t.title}
            className="-mb-5 flex items-center gap-6 sm:gap-8 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {(
              [
                {
                  id: 'input',
                  step: '01',
                  label: isZh ? '今日精读输入' : 'Input & Reading',
                },
                {
                  id: 'memory',
                  step: '02',
                  label: isZh ? '词根与记忆' : 'Roots & SRS',
                },
                {
                  id: 'shadow',
                  step: '03',
                  label: isZh ? '跟读与正音' : 'Shadow & Prosody',
                },
                {
                  id: 'speak',
                  step: '04',
                  label: isZh ? '实战开口与测评' : 'Speak & Assess',
                },
              ] as const
            ).map((item) => {
              const active = workspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setWorkspace(item.id)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 border-b-2 pb-3 pt-1 text-[13.5px] tracking-[0.01em] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[var(--i2-brand)] font-semibold text-[color:var(--color-one-text)]'
                      : 'border-transparent font-normal text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  <span className="pa-mono text-[11px] tabular-nums opacity-60">{item.step}.</span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </header>

        {/* Sub-view Bar for Active Core Workspace */}
        <div
          className="flex flex-wrap items-center gap-2 border-b border-[var(--color-one-border)] pb-3"
          role="tablist"
          aria-label={isZh ? '当前工作区子模块' : 'Workspace modules'}
        >
          {workspace === 'input' &&
            (
              [
                { id: 'authentic', label: isZh ? '真实精读导入' : 'Authentic Reader' },
                { id: 'english_engine', label: isZh ? '英语精研引擎' : 'English Engine' },
                { id: 'courses', label: isZh ? '多语沉浸课程' : 'Immersion Courses' },
                ...(intelEnabled
                  ? [
                      { id: 'ai_reading' as const, label: isZh ? 'AI 阅读训练' : 'AI Reading' },
                      { id: 'listening' as const, label: isZh ? '精听训练' : 'Listening' },
                    ]
                  : []),
              ] as Array<{ id: InputSubTab; label: string }>
            ).map((sub) => {
              const active = inputSub === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setInputSub(sub.id)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] font-medium text-[var(--i2-on-brand)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}

          {workspace === 'memory' &&
            (
              [
                { id: 'srs', label: isZh ? 'FSRS 记忆卡片' : 'SRS Flashcards' },
                { id: 'roots', label: isZh ? '词根变位与方言' : 'Roots & Dialects' },
                { id: 'dictionary', label: isZh ? '权威双语词典' : 'Dictionary' },
                { id: 'basics', label: isZh ? '字母与发音基础' : 'Script Basics' },
                ...(intelEnabled
                  ? [{ id: 'server_vocab' as const, label: isZh ? '云端词汇工坊' : 'Vocab Studio' }]
                  : []),
              ] as Array<{ id: MemorySubTab; label: string }>
            ).map((sub) => {
              const active = memorySub === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMemorySub(sub.id)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] font-medium text-[var(--i2-on-brand)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}

          {workspace === 'shadow' &&
            (
              [
                { id: 'dual_wave', label: isZh ? '双波形跟读与对立音' : 'Dual Waveform & Pairs' },
                { id: 'classic_shadow', label: isZh ? '沉浸影子跟读' : 'Shadowing Lab' },
                ...(intelEnabled
                  ? [{ id: 'pronunciation' as const, label: isZh ? '语音评估实验室' : 'Pronunciation Lab' }]
                  : []),
              ] as Array<{ id: ShadowSubTab; label: string }>
            ).map((sub) => {
              const active = shadowSub === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setShadowSub(sub.id)}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] font-medium text-[var(--i2-on-brand)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}

          {workspace === 'speak' &&
            (
              [
                { id: 'live_tutor', label: isZh ? '实时语音外教' : 'Live Voice Tutor' },
                { id: 'exam', label: isZh ? '真实水平考试' : 'Exam Center' },
                ...(intelEnabled
                  ? [
                      { id: 'writing' as const, label: isZh ? 'AI 写作批改' : 'Writing Tutor' },
                      { id: 'grammar' as const, label: isZh ? '语法精讲工坊' : 'Grammar Studio' },
                      { id: 'archive' as const, label: isZh ? '学习智能与档案' : 'Study Intelligence' },
                    ]
                  : []),
              ] as Array<{ id: SpeakSubTab; label: string }>
            ).map((sub) => {
              const active = speakSub === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSpeakSub(sub.id);
                    if (sub.id === 'archive') setIntelView('home');
                  }}
                  className={`min-h-[36px] rounded-lg border px-3 text-xs transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--i2-brand)] bg-[var(--i2-brand)] font-medium text-[var(--i2-on-brand)]'
                      : 'border-[var(--color-one-border)] text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}
        </div>

        {/* Mobile / Tablet Compact Collapsible Companion Study Toggle */}
        <div className="lg:hidden">
          <button
            type="button"
            onClick={() => setCompanionRailOpen((v) => !v)}
            className="pa-surface flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs font-medium text-[color:var(--color-one-text)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span>{isZh ? '伴学关联栏 · 跨区收藏生词与 AI 陪练' : 'Companion Study Rail · Saved Phrases'}</span>
              <span className="pa-mono tabular-nums text-[color:var(--color-one-text-dim)]">
                ({savedPhrases.length})
              </span>
            </span>
            {companionRailOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {companionRailOpen && <div className="mt-2.5">{railContent}</div>}
        </div>

        {/* 70/30 Split Acoustic Study Workbench */}
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8 xl:col-span-9">
            {/* 01. INPUT & READING */}
            {workspace === 'input' && inputSub === 'authentic' && (
              <div className="space-y-3">
                {targetLang !== 'ar' && targetLang !== 'en' && (
                  <p className="text-xs text-[color:var(--color-one-text-dim)]">
                    {isZh
                      ? '真实精读工作台当前优先强化阿拉伯语与英语双语主线；西班牙语 / 法语可切换至「多语沉浸课程」或「权威双语词典」。'
                      : 'The authentic reader currently prioritizes Arabic and English tracks; switch to Immersion Courses or Dictionary for Spanish/French.'}
                  </p>
                )}
                <AuthenticReaderStudio
                  lang={lang}
                  targetLang={bilingualTarget}
                  onSavedToSrs={() => setSrsStats(getTodaySrsStats())}
                />
              </div>
            )}
            {workspace === 'input' && inputSub === 'english_engine' && <EnglishLearningSection lang={lang} />}
            {workspace === 'input' && inputSub === 'courses' && (
              <DuolingoImmersionPlatform
                lang={lang}
                onOpenEnglishEngine={() => {
                  handleSelectTargetLang('en');
                  setWorkspace('input');
                  setInputSub('english_engine');
                }}
              />
            )}
            {workspace === 'input' && inputSub === 'ai_reading' && intelEnabled && (
              <ReadingTrainer lang={lang} targetLang={targetLang} />
            )}
            {workspace === 'input' && inputSub === 'listening' && intelEnabled && (
              <ListeningCenter lang={lang} targetLang={targetLang} />
            )}

            {/* 02. ROOTS & SRS MEMORY */}
            {workspace === 'memory' && memorySub === 'srs' && <SmartSrsFlashcards lang={lang} />}
            {workspace === 'memory' && memorySub === 'roots' && (
              <div className="space-y-3">
                {targetLang !== 'ar' && targetLang !== 'en' && (
                  <p className="text-xs text-[color:var(--color-one-text-dim)]">
                    {isZh
                      ? '词根变位与方言对照工坊当前聚焦阿拉伯语三字母词根与英语词源家族；点击上方「阿拉伯语」或「英语」即可切换。'
                      : 'Root & dialect morphology currently focuses on Arabic triliteral roots and English etymology families.'}
                  </p>
                )}
                <RootMorphologyStudio
                  lang={lang}
                  targetLang={bilingualTarget}
                  onSavedToSrs={() => setSrsStats(getTodaySrsStats())}
                />
              </div>
            )}
            {workspace === 'memory' && memorySub === 'dictionary' && <AuthoritativeDictionaryStudio lang={lang} />}
            {workspace === 'memory' && memorySub === 'basics' && <LanguageBasics lang={lang} />}
            {workspace === 'memory' && memorySub === 'server_vocab' && intelEnabled && (
              <VocabularyStudio lang={lang} targetLang={targetLang} />
            )}

            {/* 03. SHADOW & PROSODY */}
            {workspace === 'shadow' && shadowSub === 'dual_wave' && (
              <DualWaveformShadowStudio
                lang={lang}
                targetLang={bilingualTarget}
                dialectLocale={dialectLocale || (bilingualTarget === 'ar' ? 'ar-SA' : 'en-US')}
                onSpeakingUpdated={() => setSpeakingSeconds(getSpeakingSecondsToday())}
              />
            )}
            {workspace === 'shadow' && shadowSub === 'classic_shadow' && <ShadowingImmersionLab lang={lang} />}
            {workspace === 'shadow' && shadowSub === 'pronunciation' && intelEnabled && (
              <PronunciationLab lang={lang} targetLang={targetLang} />
            )}

            {/* 04. SPEAK & ASSESS */}
            {workspace === 'speak' && speakSub === 'live_tutor' && (
              <RealtimeArabicVoiceTutor lang={lang} memberNumber={memberNumber} />
            )}
            {workspace === 'speak' && speakSub === 'exam' && (
              <LanguageExamCenter lang={lang} memberNumber={memberNumber} />
            )}
            {workspace === 'speak' && speakSub === 'writing' && intelEnabled && (
              <WritingTutor lang={lang} targetLang={targetLang} />
            )}
            {workspace === 'speak' && speakSub === 'grammar' && intelEnabled && (
              <GrammarStudio lang={lang} targetLang={targetLang} />
            )}
            {workspace === 'speak' && speakSub === 'archive' && intelEnabled && (
              <div className="space-y-4">
                {intelView !== 'home' && (
                  <button
                    type="button"
                    onClick={() => setIntelView('home')}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface)] cursor-pointer"
                  >
                    ← {isZh ? '返回学习智能首页' : 'Back to Study Intelligence'}
                  </button>
                )}
                {intelView === 'home' && (
                  <LanguageIntelHome lang={lang} targetLang={targetLang} onNavigate={handleIntelNavigate} />
                )}
                {intelView === 'placement' && (
                  <PlacementTest lang={lang} targetLang={targetLang} onDone={() => setIntelView('home')} />
                )}
                {intelView === 'path' && <LearningPathView lang={lang} targetLang={targetLang} />}
                {intelView === 'review' && (
                  <TodayReviewQueue
                    lang={lang}
                    targetLang={targetLang}
                    onOpenFlashcards={() => {
                      setWorkspace('memory');
                      setMemorySub('srs');
                    }}
                  />
                )}
                {intelView === 'archive' && <LearningArchive lang={lang} targetLang={targetLang} />}
              </div>
            )}
          </div>

          <aside className="hidden lg:block lg:col-span-4 xl:col-span-3 lg:sticky lg:top-20">
            {railContent}
          </aside>
        </div>
      </div>
    </section>
  );
};

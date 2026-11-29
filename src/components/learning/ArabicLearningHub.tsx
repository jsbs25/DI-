import React, { useEffect, useMemo, useState } from 'react';
import { speakExpressively, stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  ArrowLeft,
  BookOpen,
  BookMarked,
  Check,
  Flame,
  GraduationCap,
  Headphones,
  Layers,
  Mic,
  RotateCcw,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import {
  ARABIC_LETTERS,
  EMPTY_ARABIC_STUDY_STATE,
  createDailyReviewQueue,
  getStudyStreak,
  localDayKey,
  parseArabicStudyState,
  scheduleLetterReview,
  type ArabicLetter,
  type ArabicStudyState,
  type ReviewRating,
} from './arabicLearning.ts';
import { AuthoritativeDictionaryStudio } from './AuthoritativeDictionaryStudio.tsx';
import { EnglishLearningSection } from './EnglishLearningSection.tsx';
import { DuolingoImmersionPlatform } from './DuolingoImmersionPlatform.tsx';
import { LiveLanguageStudio } from './LiveLanguageStudio.tsx';
import { SmartSrsFlashcards, getTodaySrsStats } from './SmartSrsFlashcards.tsx';
import { ShadowingImmersionLab } from './ShadowingImmersionLab.tsx';
import { RealtimeArabicVoiceTutor } from './RealtimeArabicVoiceTutor.tsx';
import { LanguageExamCenter } from './LanguageExamCenter.tsx';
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
import { LearningArchive } from './intel/LearningArchive.tsx';
import type { LearningAgentAction } from '../../agent/agentClient.ts';

const STORAGE_KEY = 'earth_one_arabic_learning_v1';
const DAILY_NEW_LIMIT = 5;
const DAILY_GOAL = 5;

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

type MainTab =
  | 'arabic_live'
  | 'exam'
  | 'dictionary'
  | 'flashcards'
  | 'shadowing'
  | 'live_studio'
  | 'english_engine'
  | 'duolingo_platform'
  | 'letters'
  | 'intel';
type View = 'home' | 'alphabet' | 'practice';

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
  const isRtl = lang === 'ar';

  const [mainTab, setMainTab] = useState<MainTab>('arabic_live');
  // ONE LANGUAGE INTELLIGENCE：查开关状态（404/失败 = 未开启，界面与现状完全一致）
  const [intelEnabled, setIntelEnabled] = useState(false);
  const [intelView, setIntelView] = useState<IntelView>('home');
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
  const [study, setStudy] = useState<ArabicStudyState>(readSavedProgress);
  const [srsStats, setSrsStats] = useState(() => getTodaySrsStats());
  const [view, setView] = useState<View>('home');
  const [selectedLetterId, setSelectedLetterId] = useState<string>(ARABIC_LETTERS[0].id);
  const [queue, setQueue] = useState<string[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [sessionDone, setSessionDone] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState('');

  useEffect(() => {
    const syncSrs = () => setSrsStats(getTodaySrsStats());
    window.addEventListener('earthone-srs-updated', syncSrs);
    return () => window.removeEventListener('earthone-srs-updated', syncSrs);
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
      setMainTab('english_engine');
      return;
    }
    if (quickAction.tab === 'duolingo_platform') {
      setMainTab('duolingo_platform');
      return;
    }
    if (quickAction.tab === 'practice' || quickAction.tab === 'alphabet') {
      setMainTab('letters');
      if (quickAction.tab === 'practice') {
        const nextQueue = createDailyReviewQueue(study, Date.now(), DAILY_NEW_LIMIT);
        setQueue(nextQueue);
        setQueueIndex(0);
        setRevealed(false);
        setSessionDone(nextQueue.length === 0);
        setView('practice');
      } else {
        setView('alphabet');
      }
      return;
    }
    setMainTab('dictionary');
  }, [quickAction?.seq]);

  const now = new Date();
  const today = localDayKey(now);
  const practicedToday = Object.values(study.cards).filter(
    (card) => card.lastReviewedAt?.slice(0, 10) === today
  ).length;
  const introducedCount = Object.values(study.cards).filter((card) => Boolean(card.introducedAt)).length;
  const masteredCount = Object.values(study.cards).filter((card) => card.repetitions >= 2).length;
  const dueCount = Object.values(study.cards).filter(
    (card) => Boolean(card.introducedAt) && card.dueAt <= Date.now()
  ).length;
  const streak = getStudyStreak(study.studyDays, now);
  const goalProgress = Math.min(100, Math.round((practicedToday / DAILY_GOAL) * 100));

  const selectedLetter = useMemo(
    () => ARABIC_LETTERS.find((letter) => letter.id === selectedLetterId) || ARABIC_LETTERS[0],
    [selectedLetterId]
  );
  const activeLetter = useMemo(
    () => ARABIC_LETTERS.find((letter) => letter.id === queue[queueIndex]),
    [queue, queueIndex]
  );

  const startPractice = () => {
    const nextQueue = createDailyReviewQueue(study, Date.now(), DAILY_NEW_LIMIT);
    setQueue(nextQueue);
    setQueueIndex(0);
    setRevealed(false);
    setSessionDone(nextQueue.length === 0);
    setView('practice');
  };

  const speak = (text: string) => {
    setVoiceMessage('');
    void speakExpressively({
      text,
      lang: 'ar',
      module: 'language',
      emotion: 'warm_tutor',
      onError: () => setVoiceMessage(t.voiceUnavailable),
    });
  };

  const rateCurrentCard = (rating: ReviewRating) => {
    if (!activeLetter) return;
    const timestamp = Date.now();
    setStudy((previous) => {
      const nextProgress = scheduleLetterReview(previous.cards[activeLetter.id], rating, timestamp);
      const nextDays = new Set([...previous.studyDays, localDayKey(new Date(timestamp))]);
      return {
        version: 1,
        cards: { ...previous.cards, [activeLetter.id]: nextProgress },
        studyDays: [...nextDays].sort(),
      };
    });
    if (queueIndex + 1 < queue.length) {
      setQueueIndex((index) => index + 1);
      setRevealed(false);
    } else {
      setSessionDone(true);
    }
  };

  const openAlphabet = () => {
    setView('alphabet');
    setVoiceMessage('');
  };

  const returnHome = () => {
    setView('home');
    setVoiceMessage('');
  };

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="i2-page i2-mod i2-vars-original min-h-[calc(100vh-4rem)] w-full px-4 pb-16 pt-5 text-[color:var(--color-one-text)] sm:px-6 lg:px-10"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
        {/* Serene Editorial Masthead — Zero Box Clutter, Hairline Divider, Live Study Companion Metrics */}
        <header className="flex flex-col gap-4 border-b border-[var(--color-one-border)] pb-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
                <span>{lang === 'zh' ? (memberNumber === '00002' ? '晓晓的语言中心' : '语言中心') : 'Language Studio'}</span>
                <span aria-hidden="true">·</span>
                <span>EN / AR / 中文 / ES / FR</span>
              </div>
              <h1 className="i2-text-title1 mt-1 text-2xl font-semibold tracking-tight text-[color:var(--color-one-text)] text-balance sm:text-[30px]">
                {t.title}
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[color:var(--color-one-text-muted)]">
                {t.subtitle}
              </p>
            </div>

            {/* Unified Study Progress Strip (Zero-pill, hairline dividers, tabular-nums) */}
            <div className="flex flex-wrap items-center gap-4 border-t border-[var(--color-one-border)] pt-3 lg:border-t-0 lg:pt-0">
              <div className="flex items-center gap-5 text-xs">
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{lang === 'zh' ? '待复习词卡' : 'Due Cards'}</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.dueCount}
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{lang === 'zh' ? '今日完成' : 'Today'}</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.reviewedToday + practicedToday}
                  </div>
                </div>
                <div className="h-7 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
                <div>
                  <div className="text-[color:var(--color-one-text-dim)]">{lang === 'zh' ? '已掌握' : 'Mastered'}</div>
                  <div className="mt-0.5 text-base font-semibold tabular-nums text-[color:var(--color-one-text)]">
                    {srsStats.masteredCount + masteredCount}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMainTab('flashcards')}
                className="i2-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 text-xs font-medium text-white transition hover:bg-sky-500 cursor-pointer whitespace-nowrap"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{lang === 'zh' ? '开始今日复习' : 'Start Review'}</span>
              </button>
            </div>
          </div>

          {/* Clean Underline Navigation Tabs */}
          <nav
            aria-label={t.title}
            className="-mb-5 flex items-center gap-5 sm:gap-6 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {[
              {
                id: 'arabic_live' as const,
                label: lang === 'zh' ? '世界语言实时对话' : 'World Live Voice',
                icon: Mic,
              },
              {
                id: 'exam' as const,
                label: lang === 'zh' ? '真实考试' : 'Exam',
                icon: GraduationCap,
              },
              {
                id: 'dictionary' as const,
                label: lang === 'zh' ? '权威词典' : 'Dictionary',
                icon: BookMarked,
              },
              {
                id: 'flashcards' as const,
                label: lang === 'zh' ? '记忆卡片' : 'Flashcards',
                icon: Layers,
              },
              {
                id: 'shadowing' as const,
                label: lang === 'zh' ? '精听跟读' : 'Shadowing',
                icon: Headphones,
              },
              {
                id: 'live_studio' as const,
                label: lang === 'zh' ? '实景口语' : 'Spoken Studio',
                icon: Sparkles,
              },
              {
                id: 'english_engine' as const,
                label: lang === 'zh' ? '英语精研' : 'English',
                icon: Headphones,
              },
              {
                id: 'duolingo_platform' as const,
                label: lang === 'zh' ? '多语课程' : 'Courses',
                icon: GraduationCap,
              },
              {
                id: 'letters' as const,
                label: lang === 'zh' ? '阿语字母' : t.alphabet,
                icon: BookOpen,
              },
              // ONE LANGUAGE INTELLIGENCE：开关开时才出现「学习智能」入口
              ...(intelEnabled
                ? [
                    {
                      id: 'intel' as const,
                      label: lang === 'zh' ? '学习智能' : 'Study Intel',
                      icon: Sparkles,
                    },
                  ]
                : []),
            ].map((item) => {
              const Icon = item.icon;
              const active = mainTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMainTab(item.id);
                    if (item.id === 'letters') setView('home');
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-2 border-b-2 pb-3 pt-1 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-sky-500 text-[color:var(--color-one-text)] dark:border-cyan-300'
                      : 'border-transparent text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                  }`}
                >
                  <Icon className="h-4 w-4 opacity-75" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </header>

        {/* TAB 0: REAL-TIME GENTLE ARABIC VOICE CONVERSATION & INSTANT CORRECTION */}
        {mainTab === 'arabic_live' && <RealtimeArabicVoiceTutor lang={lang} memberNumber={memberNumber} />}

        {/* 真实考试：随机组卷 + 计时 + 成绩单/错题本 */}
        {mainTab === 'exam' && <LanguageExamCenter lang={lang} memberNumber={memberNumber} />}

        {/* ONE LANGUAGE INTELLIGENCE：学习智能（学习首页 + 九个功能子视图；开关关时不渲染） */}
        {mainTab === 'intel' && intelEnabled && (
          <div className="space-y-4">
            {intelView !== 'home' && (
              <button
                type="button"
                onClick={() => setIntelView('home')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3.5 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface)] cursor-pointer"
              >
                ← {lang === 'zh' ? '返回学习首页' : 'Back to Study Home'}
              </button>
            )}
            {intelView === 'home' && (
              <LanguageIntelHome lang={lang} onNavigate={(v) => setIntelView(v)} />
            )}
            {intelView === 'placement' && (
              <PlacementTest lang={lang} onDone={() => setIntelView('home')} />
            )}
            {intelView === 'path' && <LearningPathView lang={lang} />}
            {intelView === 'listening' && <ListeningCenter lang={lang} />}
            {intelView === 'writing' && <WritingTutor lang={lang} />}
            {intelView === 'grammar' && <GrammarStudio lang={lang} />}
            {intelView === 'vocabulary' && <VocabularyStudio lang={lang} />}
            {intelView === 'pronunciation' && <PronunciationLab lang={lang} />}
            {intelView === 'reading' && <ReadingTrainer lang={lang} />}
            {intelView === 'archive' && <LearningArchive lang={lang} />}
          </div>
        )}

        {/* TAB 1: AUTHORITATIVE CAMBRIDGE / OXFORD BILINGUAL DICTIONARY */}
        {mainTab === 'dictionary' && <AuthoritativeDictionaryStudio lang={lang} />}

        {/* TAB 1: SM-2 SPACED REPETITION FLASHCARDS + LIBRARY VOCABULARY SYNC */}
        {mainTab === 'flashcards' && <SmartSrsFlashcards lang={lang} />}

        {/* TAB 2: SHADOWING, VARIABLE-SPEED LISTENING & CLOZE DICTATION LAB */}
        {mainTab === 'shadowing' && <ShadowingImmersionLab lang={lang} />}

        {/* TAB 3: AI LIVE SPOKEN ROLEPLAY & QUIZ STUDIO */}
        {mainTab === 'live_studio' && (
          <LiveLanguageStudio lang={lang} variant="embedded" initialTargetLang="en" initialMode="roleplay" />
        )}

        {/* TAB 4: ENGLISH LEARNING ENGINE */}
        {mainTab === 'english_engine' && <EnglishLearningSection lang={lang} />}

        {/* TAB 5: MULTI-LANGUAGE IMMERSION PLATFORM */}
        {mainTab === 'duolingo_platform' && (
          <DuolingoImmersionPlatform
            lang={lang}
            onOpenEnglishEngine={() => setMainTab('english_engine')}
          />
        )}

        {/* TAB 4: ARABIC LETTERS & SPACED REPETITION */}
        {mainTab === 'letters' && (
          <div className="space-y-6">
            {view === 'home' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard icon={<GraduationCap className="h-4 w-4" />} label={t.letters} value={`${introducedCount} / ${ARABIC_LETTERS.length}`} />
                  <StatCard icon={<RotateCcw className="h-4 w-4" />} label={t.due} value={String(dueCount)} />
                  <StatCard icon={<Flame className="h-4 w-4" />} label={t.streak} value={String(streak)} />
                  <StatCard icon={<Check className="h-4 w-4" />} label={t.mastered} value={`${masteredCount} / ${ARABIC_LETTERS.length}`} />
                </div>

                <section className="i2-card rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] overflow-hidden">
                  <div className="border-b border-[var(--color-one-border)] px-5 py-5 sm:px-6">
                    <div className="flex flex-wrap items-baseline justify-between gap-3">
                      <div>
                        <p className="text-xs text-[color:var(--color-one-text-dim)]">{t.practice}</p>
                        <h2 className="mt-0.5 text-lg font-semibold text-[color:var(--color-one-text)]">{t.dailyGoal}</h2>
                      </div>
                      <span className="text-sm font-medium tabular-nums text-[color:var(--color-one-text-muted)]">
                        {practicedToday} / {DAILY_GOAL}
                      </span>
                    </div>
                    <div
                      className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--color-one-border)]"
                      role="progressbar"
                      aria-label={t.dailyGoal}
                      aria-valuenow={practicedToday}
                      aria-valuemin={0}
                      aria-valuemax={DAILY_GOAL}
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all"
                        style={{ width: `${goalProgress}%` }}
                      />
                    </div>
                    <p className="mt-3 text-xs leading-5 text-[color:var(--color-one-text-muted)]">{t.dailyLimit}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={startPractice}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-110 transition-all cursor-pointer shadow-[0_6px_18px_rgba(56,189,248,0.25)]"
                      >
                        <Headphones className="h-4 w-4" />
                        <span>{t.startPractice}</span>
                      </button>
                      <button
                        type="button"
                        onClick={openAlphabet}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--color-one-border)] bg-transparent px-4 py-2 text-xs font-medium text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] transition-colors cursor-pointer"
                      >
                        <span>{t.alphabet}</span>
                      </button>
                    </div>
                    <span className="text-xs text-[color:var(--color-one-text-dim)]">{t.localOnly}</span>
                  </div>
                </section>

                <section className="i2-card rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 sm:p-6">
                  <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-[color:var(--color-one-text)]">
                        {t.alphabet}
                        <span className="ml-2 text-xs font-normal tabular-nums text-[color:var(--color-one-text-dim)]">
                          {ARABIC_LETTERS.length}
                        </span>
                      </h2>
                    </div>
                    <button
                      type="button"
                      className="text-xs font-medium text-sky-600 dark:text-cyan-300 hover:underline cursor-pointer"
                      onClick={openAlphabet}
                    >
                      {t.selectLetter}
                    </button>
                  </div>
                  <LetterGrid
                    selectedId={selectedLetterId}
                    onSelect={(id) => {
                      setSelectedLetterId(id);
                      openAlphabet();
                    }}
                  />
                </section>
              </>
            )}

            {view === 'alphabet' && (
              <>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                  onClick={returnHome}
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>{t.back}</span>
                </button>
                <div className="grid gap-5 lg:grid-cols-[0.95fr_1.05fr]">
                  <section className="i2-card rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-5 sm:p-6">
                    <h2 className="mb-4 text-base font-semibold text-[color:var(--color-one-text)]">{t.alphabet}</h2>
                    <LetterGrid selectedId={selectedLetterId} onSelect={setSelectedLetterId} />
                  </section>
                  <LetterDetail letter={selectedLetter} t={t} lang={lang} onSpeak={speak} voiceMessage={voiceMessage} />
                </div>
              </>
            )}

            {view === 'practice' && (
              <>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                  onClick={returnHome}
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>{t.returnHome}</span>
                </button>
                {sessionDone ? (
                  <section className="mx-auto max-w-xl rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-7 text-center sm:p-10">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-sky-400/35 bg-sky-400/14 text-sky-600 dark:text-cyan-300">
                      <Check className="h-6 w-6" />
                    </div>
                    <h2 className="text-xl font-semibold text-[color:var(--color-one-text)]">
                      {queue.length ? t.sessionDone : t.caughtUp}
                    </h2>
                    <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[color:var(--color-one-text-muted)]">
                      {queue.length ? t.sessionDoneHint : t.caughtUpHint}
                    </p>
                    <div className="mt-6 flex flex-wrap justify-center gap-2.5">
                      {queue.length > 0 && (
                        <button
                          type="button"
                          onClick={startPractice}
                          className="rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:brightness-110 cursor-pointer"
                        >
                          {t.nextSession}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={openAlphabet}
                        className="rounded-xl border border-[var(--color-one-border)] px-4 py-2 text-xs font-medium text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                      >
                        {t.alphabet}
                      </button>
                      <button
                        type="button"
                        onClick={returnHome}
                        className="rounded-xl px-4 py-2 text-xs font-medium text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)] cursor-pointer"
                      >
                        {t.returnHome}
                      </button>
                    </div>
                  </section>
                ) : activeLetter ? (
                  <section className="mx-auto max-w-xl rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] backdrop-blur-xl overflow-hidden">
                    <div className="flex items-center justify-between border-b border-[var(--color-one-border)] px-5 py-3.5 sm:px-6">
                      <span className="text-xs font-medium text-[color:var(--color-one-text-muted)]">{t.practice}</span>
                      <span className="text-xs tabular-nums text-[color:var(--color-one-text-dim)]">
                        {queueIndex + 1} / {queue.length}
                      </span>
                    </div>
                    <div className="px-5 py-8 text-center sm:px-8 sm:py-10">
                      <p className="text-xs text-[color:var(--color-one-text-dim)]">{t.question}</p>
                      <div
                        dir="rtl"
                        lang="ar"
                        style={{ fontFamily: '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif' }}
                        className="my-6 text-8xl leading-none text-[color:var(--color-one-text)] sm:text-9xl"
                      >
                        {activeLetter.id}
                      </div>
                      {!revealed ? (
                        <button
                          type="button"
                          onClick={() => setRevealed(true)}
                          className="rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:brightness-110 cursor-pointer"
                        >
                          {t.reveal}
                        </button>
                      ) : (
                        <div className="mx-auto max-w-lg text-left">
                          <p className="mb-3 text-center text-xs font-medium text-[color:var(--color-one-text-muted)]">
                            {t.answer}
                          </p>
                          <LetterDetail
                            letter={activeLetter}
                            t={t}
                            lang={lang}
                            onSpeak={speak}
                            voiceMessage={voiceMessage}
                            compact
                          />
                          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <RatingButton label={t.again} tone="danger" onClick={() => rateCurrentCard('again')} />
                            <RatingButton label={t.hard} tone="warning" onClick={() => rateCurrentCard('hard')} />
                            <RatingButton label={t.good} tone="accent" onClick={() => rateCurrentCard('good')} />
                            <RatingButton label={t.easy} tone="success" onClick={() => rateCurrentCard('easy')} />
                          </div>
                        </div>
                      )}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

function StatCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="i2-card rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
      <div className="mb-2 flex items-center gap-2 text-xs text-[color:var(--color-one-text-dim)]">
        <span className="opacity-75">{icon}</span>
        <span>{label}</span>
      </div>
      <div className="text-2xl font-semibold tabular-nums text-[color:var(--color-one-text)]">{value}</div>
    </div>
  );
}

function LetterGrid({ selectedId, onSelect }: { selectedId: string; onSelect: (id: string) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      {ARABIC_LETTERS.map((letter) => {
        const active = selectedId === letter.id;
        return (
          <button
            key={letter.id}
            type="button"
            onClick={() => onSelect(letter.id)}
            aria-label={`${letter.id} ${letter.nameLatin}`}
            aria-pressed={active}
            className={`flex aspect-square flex-col items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 cursor-pointer ${
              active
                ? 'border-sky-400 bg-sky-400/14 text-sky-600 dark:border-cyan-300 dark:bg-cyan-400/14 dark:text-cyan-200'
                : 'border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 text-[color:var(--color-one-text)] hover:border-[var(--color-one-border-strong)]'
            }`}
          >
            <span
              dir="rtl"
              lang="ar"
              style={{ fontFamily: '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif' }}
              className="text-3xl leading-none"
            >
              {letter.id}
            </span>
            <span className="mt-1 text-[10px] text-[color:var(--color-one-text-dim)]">{letter.nameLatin}</span>
          </button>
        );
      })}
    </div>
  );
}

function LetterDetail({
  letter,
  t,
  lang,
  onSpeak,
  voiceMessage,
  compact = false,
}: {
  letter: ArabicLetter;
  t: Copy;
  lang: Language;
  onSpeak: (text: string) => void;
  voiceMessage: string;
  compact?: boolean;
}) {
  const soundHint = lang === 'zh' ? letter.soundZh : letter.soundEn;
  const meaning = lang === 'zh' ? letter.meaningZh : letter.meaningEn;
  return (
    <div className={`i2-card rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] ${compact ? 'p-4' : 'p-5 sm:p-6'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <span
            dir="rtl"
            lang="ar"
            style={{ fontFamily: '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif' }}
            className={`leading-none text-[color:var(--color-one-text)] ${compact ? 'text-5xl' : 'text-6xl'}`}
          >
            {letter.id}
          </span>
          <div>
            <p
              dir="rtl"
              lang="ar"
              style={{ fontFamily: '"Amiri", "Noto Naskh Arabic", serif' }}
              className="text-xl font-semibold text-[color:var(--color-one-text)]"
            >
              {letter.nameArabic}
            </p>
            <p className="mt-0.5 text-xs text-[color:var(--color-one-text-dim)]">{letter.nameLatin}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onSpeak(letter.id)}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--color-one-border)] px-3 py-1.5 text-xs font-medium text-[color:var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] transition-colors cursor-pointer"
        >
          <Volume2 className="h-3.5 w-3.5" />
          <span>{t.listen}</span>
        </button>
      </div>
      <p className="mt-4 text-sm leading-6 text-[color:var(--color-one-text-muted)]">{soundHint}</p>
      <div className="mt-4">
        <p className="mb-2 text-xs font-medium text-[color:var(--color-one-text-dim)]">{t.forms}</p>
        <div className="grid grid-cols-4 gap-2">
          {([
            ['isolated', t.isolated, letter.forms.isolated],
            ['initial', t.initial, letter.forms.initial],
            ['medial', t.medial, letter.forms.medial],
            ['final', t.final, letter.forms.final],
          ] as const).map(([key, label, form]) => (
            <div
              key={key}
              className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/60 p-2.5 text-center"
            >
              <span className="block text-[10px] text-[color:var(--color-one-text-dim)]">{label}</span>
              <span
                dir="rtl"
                lang="ar"
                style={{ fontFamily: '"Amiri", "Scheherazade New", "Noto Naskh Arabic", serif' }}
                className="mt-1.5 block text-2xl text-[color:var(--color-one-text)]"
              >
                {form}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 p-3.5">
        <p className="text-xs text-[color:var(--color-one-text-dim)]">{t.example}</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span
            dir="rtl"
            lang="ar"
            style={{ fontFamily: '"Amiri", "Noto Naskh Arabic", serif' }}
            className="text-2xl text-sky-600 dark:text-cyan-300"
          >
            {letter.exampleArabic}
          </span>
          <span className="text-xs text-[color:var(--color-one-text-dim)]">{letter.exampleLatin}</span>
          <span className="text-sm text-[color:var(--color-one-text)]">{meaning}</span>
        </div>
      </div>
      {voiceMessage && (
        <p role="status" className="mt-3 text-xs text-sky-600 dark:text-cyan-300">
          {voiceMessage}
        </p>
      )}
    </div>
  );
}

function RatingButton({
  label,
  tone,
  onClick,
}: {
  label: string;
  tone: 'danger' | 'warning' | 'accent' | 'success';
  onClick: () => void;
}) {
  const tones = {
    danger: 'border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:text-rose-300',
    warning: 'border-sky-300/60 bg-sky-500/10 text-sky-700 dark:border-sky-400/30 dark:text-sky-300',
    accent: 'border-cyan-400/45 bg-cyan-400/14 text-sky-700 dark:border-cyan-300/40 dark:text-cyan-200',
    success: 'border-teal-300/60 bg-teal-500/10 text-teal-700 dark:border-teal-400/30 dark:text-teal-300',
  } as const;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-11 rounded-xl border px-2 py-2 text-xs font-medium transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 cursor-pointer ${tones[tone]}`}
    >
      {label}
    </button>
  );
}

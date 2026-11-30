import React, { useEffect, useMemo, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  BookOpen,
  BookMarked,
  GraduationCap,
  Headphones,
  Layers,
  Mic,
  Sparkles,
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

// 2026-11-30 Boss 定版：删精听跟读（shadowing）、实景口语（live_studio）、
// 阿语字母独立模块（letters，字母学习并入「语言基础」）；新增「语言基础」（basics）。
// 被删模块的组件文件保留在仓库，只是不再出现在界面上。
type MainTab =
  | 'arabic_live'
  | 'basics'
  | 'exam'
  | 'dictionary'
  | 'flashcards'
  | 'english_engine'
  | 'duolingo_platform'
  | 'intel';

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
      // 阿语字母独立模块已删（2026-11-30），字母学习在「语言基础」里
      setMainTab('basics');
      return;
    }
    setMainTab('dictionary');
  }, [quickAction?.seq]);

  const now = new Date();
  const today = localDayKey(now);
  const practicedToday = Object.values(study.cards).filter(
    (card) => card.lastReviewedAt?.slice(0, 10) === today
  ).length;
  const masteredCount = Object.values(study.cards).filter((card) => card.repetitions >= 2).length;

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
              <h1 className="qh-serif i2-text-title1 mt-1 text-2xl font-semibold tracking-tight text-[color:var(--color-one-text)] text-balance sm:text-[30px]">
                {t.title}
              </h1>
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
                className="i2-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--i2-brand)] px-3.5 text-xs font-medium text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] cursor-pointer whitespace-nowrap"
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
                id: 'basics' as const,
                label: lang === 'zh' ? '语言基础' : 'Basics',
                icon: BookOpen,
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
                id: 'english_engine' as const,
                label: lang === 'zh' ? '英语精研' : 'English',
                icon: Headphones,
              },
              {
                id: 'duolingo_platform' as const,
                label: lang === 'zh' ? '多语课程' : 'Courses',
                icon: GraduationCap,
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
                  }}
                  className={`inline-flex min-h-[44px] items-center gap-2 border-b-2 pb-3 pt-1 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[var(--i2-brand)] text-[color:var(--color-one-text)]'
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

        {/* 语言基础：字母发音点读 + AI 生成基础课（缓存复用）；其他语言占位说明 */}
        {mainTab === 'basics' && <LanguageBasics lang={lang} />}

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
            {intelView === 'review' && (
              <TodayReviewQueue lang={lang} onOpenFlashcards={() => setMainTab('flashcards')} />
            )}
            {intelView === 'archive' && <LearningArchive lang={lang} />}
          </div>
        )}

        {/* TAB 1: AUTHORITATIVE CAMBRIDGE / OXFORD BILINGUAL DICTIONARY */}
        {mainTab === 'dictionary' && <AuthoritativeDictionaryStudio lang={lang} />}

        {/* TAB 1: SM-2 SPACED REPETITION FLASHCARDS + LIBRARY VOCABULARY SYNC */}
        {mainTab === 'flashcards' && <SmartSrsFlashcards lang={lang} />}

        {/* TAB 4: ENGLISH LEARNING ENGINE */}
        {mainTab === 'english_engine' && <EnglishLearningSection lang={lang} />}

        {/* TAB 5: MULTI-LANGUAGE IMMERSION PLATFORM */}
        {mainTab === 'duolingo_platform' && (
          <DuolingoImmersionPlatform
            lang={lang}
            onOpenEnglishEngine={() => setMainTab('english_engine')}
          />
        )}

      </div>
    </section>
  );
};

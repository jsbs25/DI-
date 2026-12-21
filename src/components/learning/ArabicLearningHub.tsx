import React, { useEffect, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  BookMarked,
  BookOpen,
  ClipboardCheck,
  FolderKanban,
  Globe2,
  GraduationCap,
  Layers,
  Mic,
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
import { UnifiedLanguageBridgePanel } from './UnifiedLanguageBridgePanel.tsx';
import type { LearningAgentAction } from '../../agent/agentClient.ts';

const STORAGE_KEY = 'earth_one_arabic_learning_v1';

interface ArabicLearningHubProps {
  lang: Language;
  onOpenLibrary?: () => void;
  quickAction?: LearningAgentAction | null;
  memberNumber?: string;
}

type MainTab =
  | 'arabic_live'
  | 'roots_plan'
  | 'basics'
  | 'exam'
  | 'dictionary'
  | 'flashcards'
  | 'english_engine'
  | 'duolingo_platform'
  | 'intel';

interface NavItem {
  id: MainTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

function readSavedProgress(): ArabicStudyState {
  if (typeof window === 'undefined') return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  try {
    return parseArabicStudyState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  }
}

export const ArabicLearningHub: React.FC<ArabicLearningHubProps> = ({ lang, onOpenLibrary, quickAction, memberNumber }) => {
  const isZh = lang === 'zh';
  const isRtl = lang === 'ar';

  const [mainTab, setMainTab] = useState<MainTab>('arabic_live');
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

  const [study] = useState<ArabicStudyState>(readSavedProgress);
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
    [],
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
      setMainTab('basics');
      return;
    }
    setMainTab('dictionary');
  }, [quickAction?.seq]);

  const now = new Date();
  const today = localDayKey(now);
  const practicedToday = Object.values(study.cards).filter(
    (card) => card.lastReviewedAt?.slice(0, 10) === today,
  ).length;
  const masteredCount = Object.values(study.cards).filter((card) => card.repetitions >= 2).length;

  const coreNav: NavItem[] = [
    { id: 'arabic_live', label: isZh ? '实时口语对话' : 'Live Speaking', icon: Mic },
    { id: 'roots_plan', label: isZh ? '词根变位与计划' : 'Roots & Plan', icon: BookMarked },
    { id: 'basics', label: isZh ? '语言基础' : 'Basics', icon: BookOpen },
    { id: 'exam', label: isZh ? '模拟考试' : 'Exams', icon: ClipboardCheck },
  ];

  const resourceNav: NavItem[] = [
    { id: 'dictionary', label: isZh ? '权威词典' : 'Dictionary', icon: BookMarked },
    { id: 'flashcards', label: isZh ? '记忆卡片' : 'Flashcards', icon: Layers },
    { id: 'english_engine', label: isZh ? '英语精研' : 'English', icon: GraduationCap },
    { id: 'duolingo_platform', label: isZh ? '多语课程' : 'Courses', icon: Globe2 },
    ...(intelEnabled
      ? [{ id: 'intel' as const, label: isZh ? '学习档案' : 'Study Desk', icon: FolderKanban }]
      : []),
  ];

  const allNav = [...coreNav, ...resourceNav];
  const activeNavItem = allNav.find((item) => item.id === mainTab) || coreNav[0];

  const titleText =
    lang === 'zh'
      ? '语言中心'
      : lang === 'ar'
        ? 'مركز اللغات'
        : lang === 'es'
          ? 'Centro de Idiomas'
          : lang === 'fr'
            ? 'Centre de langues'
            : lang === 'ru'
              ? 'Языковой центр'
              : 'Language Center';

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-[calc(100vh-4rem)] w-full text-[color:var(--color-one-text)]"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[1320px] flex-col">
        {/* Atelier Hairline Masthead */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="atelier-serif-zh text-[18px] font-normal tracking-[0.06em] text-[var(--ink-primary)]">
              {titleText}
            </h1>
            <span className="hidden sm:inline-block h-3.5 w-px bg-[var(--hairline-strong)]" aria-hidden="true" />
            <span className="hidden sm:inline text-xs text-[var(--ink-stone)]">
              {activeNavItem.label}
            </span>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <div className="hidden sm:flex items-center gap-3.5 text-xs text-[var(--ink-stone)]">
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '待复习' : 'Due'}</span>
                <strong className="atelier-mono font-medium tabular-nums text-[var(--accent-vermilion)]">
                  {srsStats.dueCount}
                </strong>
              </span>
              <span className="text-[var(--hairline-strong)]">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '今日' : 'Today'}</span>
                <strong className="atelier-mono font-medium tabular-nums text-[var(--ink-primary)]">
                  {srsStats.reviewedToday + practicedToday}
                </strong>
              </span>
              <span className="text-[var(--hairline-strong)]">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '已掌握' : 'Mastered'}</span>
                <strong className="atelier-mono font-medium tabular-nums text-[var(--ink-primary)]">
                  {srsStats.masteredCount + masteredCount}
                </strong>
              </span>
            </div>

            <button
              type="button"
              onClick={() => setMainTab('flashcards')}
              className="inline-flex h-8 items-center gap-1.5 bg-[var(--ink-primary)] px-3.5 text-xs tracking-[0.04em] text-[var(--bg-paper)] transition hover:opacity-85 cursor-pointer whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5 stroke-[1.5]" />
              <span>{isZh ? '开始复习' : 'Review'}</span>
            </button>
          </div>
        </header>

        {/* Mobile Atelier Single-Line Hairline Underline Switcher */}
        <div className="flex lg:hidden items-center gap-4 border-b border-[var(--hairline)] px-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {allNav.map((item) => {
            const Icon = item.icon;
            const active = mainTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMainTab(item.id)}
                className={`relative inline-flex h-10 shrink-0 items-center gap-1.5 text-xs transition cursor-pointer whitespace-nowrap ${
                  active
                    ? 'font-medium text-[var(--ink-primary)]'
                    : 'font-normal text-[var(--ink-archive)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 stroke-[1.5]" />
                <span>{item.label}</span>
                {active && (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[1px] bg-[var(--ink-primary)]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Desktop 2-Column Editorial Workspace: Left Hairline Rail + Main Content Canvas */}
        <div className="flex min-h-[calc(100vh-8rem)] flex-1">
          <aside
            aria-label={titleText}
            className="hidden lg:flex w-[216px] shrink-0 flex-col gap-6 border-r border-[var(--hairline)] px-3 py-5"
          >
            <div>
              <div className="px-2.5 pb-2 atelier-mono text-[10px] tracking-[0.16em] uppercase text-[var(--ink-archive)]">
                {isZh ? '核心训练' : 'Practice'}
              </div>
              <nav className="space-y-0.5">
                {coreNav.map((item) => {
                  const Icon = item.icon;
                  const active = mainTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMainTab(item.id)}
                      className={`relative flex w-full items-center gap-2.5 px-2.5 py-2 text-[13px] transition cursor-pointer ${
                        active
                          ? 'bg-[#141413]/[0.045] font-medium text-[var(--ink-primary)] border-l-[1.5px] border-[var(--ink-primary)]'
                          : 'font-normal text-[var(--ink-stone)] hover:bg-[#141413]/[0.025] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div>
              <div className="px-2.5 pb-2 atelier-mono text-[10px] tracking-[0.16em] uppercase text-[var(--ink-archive)]">
                {isZh ? '工具与积累' : 'Resources'}
              </div>
              <nav className="space-y-0.5">
                {resourceNav.map((item) => {
                  const Icon = item.icon;
                  const active = mainTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMainTab(item.id)}
                      className={`relative flex w-full items-center gap-2.5 px-2.5 py-2 text-[13px] transition cursor-pointer ${
                        active
                          ? 'bg-[#141413]/[0.045] font-medium text-[var(--ink-primary)] border-l-[1.5px] border-[var(--ink-primary)]'
                          : 'font-normal text-[var(--ink-stone)] hover:bg-[#141413]/[0.025] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          {/* Main Workspace Area */}
          <main className="min-w-0 flex-1 px-4 py-5 pb-[22vh] sm:px-6 lg:px-8">
            {mainTab === 'arabic_live' && <RealtimeArabicVoiceTutor lang={lang} memberNumber={memberNumber} />}
            {mainTab === 'roots_plan' && (
              <UnifiedLanguageBridgePanel
                lang={lang}
                dueCount={srsStats.dueCount}
                reviewedToday={srsStats.reviewedToday + practicedToday}
                masteredCount={srsStats.masteredCount + masteredCount}
                onStartReview={() => setMainTab('flashcards')}
                onStartSpeaking={() => setMainTab('arabic_live')}
                onOpenLibrary={onOpenLibrary}
              />
            )}
            {mainTab === 'basics' && <LanguageBasics lang={lang} />}
            {mainTab === 'exam' && <LanguageExamCenter lang={lang} memberNumber={memberNumber} />}

            {mainTab === 'intel' && intelEnabled && (
              <div className="space-y-4">
                {intelView !== 'home' && (
                  <button
                    type="button"
                    onClick={() => setIntelView('home')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] px-3 text-xs font-medium text-[color:var(--color-one-text)] transition hover:bg-[var(--color-one-surface)] cursor-pointer"
                  >
                    ← {isZh ? '返回学习首页' : 'Back to Study Home'}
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

            {mainTab === 'dictionary' && <AuthoritativeDictionaryStudio lang={lang} />}
            {mainTab === 'flashcards' && <SmartSrsFlashcards lang={lang} />}
            {mainTab === 'english_engine' && <EnglishLearningSection lang={lang} />}
            {mainTab === 'duolingo_platform' && (
              <DuolingoImmersionPlatform
                lang={lang}
                onOpenEnglishEngine={() => setMainTab('english_engine')}
              />
            )}
          </main>
        </div>
      </div>
    </section>
  );
};

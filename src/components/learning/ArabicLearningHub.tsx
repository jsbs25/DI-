import React, { useEffect, useRef, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  BookMarked,
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  FolderKanban,
  Globe2,
  GraduationCap,
  Layers,
  Mic,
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
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Listen for natural-language module switching from voice/text input & Jarvis
  useEffect(() => {
    const onLangIntent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: MainTab }>)?.detail;
      if (!detail?.tab) return;
      setMainTab(detail.tab);
      setSwitcherOpen(false);
    };
    window.addEventListener('one:language-intent', onLangIntent);
    return () => window.removeEventListener('one:language-intent', onLangIntent);
  }, []);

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
    if (quickAction.tab === 'flashcards') {
      setMainTab('flashcards');
      return;
    }
    if (quickAction.tab === 'exam') {
      setMainTab('exam');
      return;
    }
    if (quickAction.tab === 'roots_plan') {
      setMainTab('roots_plan');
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
      className="min-h-[calc(100dvh-54px)] w-full text-[color:var(--ink-primary)]"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[980px] flex-col px-4 sm:px-6 lg:px-8 pt-4 pb-10">
        {/* Quiet Single-Line Workspace Strip (zero double sidebar, zero stacked headers) */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div ref={switcherRef} className="relative">
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              aria-expanded={switcherOpen}
              aria-haspopup="menu"
              className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/95 px-3 text-[13px] font-medium text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors cursor-pointer"
            >
              <activeNavItem.icon className="h-3.5 w-3.5 stroke-[1.55] text-[var(--ink-stone)]" />
              <span>{activeNavItem.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-[var(--ink-archive)] transition-transform ${switcherOpen ? 'rotate-180' : ''}`} />
            </button>

            {switcherOpen && (
              <div
                role="menu"
                className="absolute left-0 top-[44px] z-40 w-[268px] rounded-[12px] border border-[var(--hairline-strong)] bg-[#FAF9F5] p-2 shadow-[0_16px_40px_rgba(20,20,19,0.1)]"
              >
                <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] text-[var(--ink-archive)]">
                  <span>{isZh ? '核心训练' : 'Practice'}</span>
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen(false)}
                    className="p-0.5 hover:text-[var(--ink-primary)] cursor-pointer"
                    aria-label={isZh ? '关闭菜单' : 'Close menu'}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-0.5">
                  {coreNav.map((item) => {
                    const Icon = item.icon;
                    const active = mainTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setMainTab(item.id);
                          setSwitcherOpen(false);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#141413]/[0.06] font-medium text-[var(--ink-primary)]'
                            : 'text-[var(--ink-stone)] hover:bg-[#141413]/[0.035] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.55]" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="my-2 border-t border-[var(--hairline)]" />

                <div className="px-2.5 py-1 text-[11px] text-[var(--ink-archive)]">
                  {isZh ? '词典、卡片与拓展' : 'Tools & Resources'}
                </div>
                <div className="space-y-0.5">
                  {resourceNav.map((item) => {
                    const Icon = item.icon;
                    const active = mainTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setMainTab(item.id);
                          setSwitcherOpen(false);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#141413]/[0.06] font-medium text-[var(--ink-primary)]'
                            : 'text-[var(--ink-stone)] hover:bg-[#141413]/[0.035] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.55]" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 border-t border-[var(--hairline)] px-2.5 pt-2 pb-1 flex items-center justify-between text-[11px] text-[var(--ink-archive)] tabular-nums">
                  <span>{isZh ? `今日 ${srsStats.reviewedToday + practicedToday}` : `Today ${srsStats.reviewedToday + practicedToday}`}</span>
                  <span>{isZh ? `已掌握 ${srsStats.masteredCount + masteredCount}` : `Mastered ${srsStats.masteredCount + masteredCount}`}</span>
                </div>
              </div>
            )}
          </div>

          {srsStats.dueCount > 0 && mainTab !== 'flashcards' && (
            <button
              type="button"
              onClick={() => setMainTab('flashcards')}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--hairline-strong)] bg-[#FAF9F5]/90 px-3 text-[12px] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{isZh ? '待复习' : 'Due'}</span>
              <span className="atelier-mono font-medium tabular-nums text-[var(--accent-vermilion)]">
                {srsStats.dueCount}
              </span>
            </button>
          )}
        </div>

        {/* Clean Single-Column Centered Workspace Canvas */}
        <div className="min-w-0 flex-1">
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
        </div>
      </div>
    </section>
  );
};

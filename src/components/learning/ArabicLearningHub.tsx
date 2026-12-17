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
  AudioWaveform,
  CalendarCheck2,
  Flame,
  Languages,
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
import type { LearningAgentAction } from '../../agent/agentClient.ts';
import { DailyFlowDashboard } from './flagship/DailyFlowDashboard.tsx';
import { FsrsDailyDeck } from './flagship/FsrsDailyDeck.tsx';
import { AcousticWaveLab } from './flagship/AcousticWaveLab.tsx';
import { MorphologyAndGradedStudio } from './flagship/MorphologyAndGradedStudio.tsx';
import { flagshipApi, type CefrLevel, type FlagshipLang, type FlagshipOverviewResponse } from './flagshipApi.ts';

const STORAGE_KEY = 'earth_one_arabic_learning_v1';

interface ArabicLearningHubProps {
  lang: Language;
  onOpenLibrary?: () => void;
  quickAction?: LearningAgentAction | null;
  memberNumber?: string;
}

type MainTab =
  | 'daily_flow'
  | 'fsrs'
  | 'acoustic'
  | 'morphology'
  | 'arabic_live'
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

export const ArabicLearningHub: React.FC<ArabicLearningHubProps> = ({ lang, quickAction, memberNumber }) => {
  const isZh = lang === 'zh';
  const isRtl = lang === 'ar';

  const [mainTab, setMainTab] = useState<MainTab>('daily_flow');
  const [targetLang, setTargetLang] = useState<FlagshipLang>('ar');
  const [overview, setOverview] = useState<FlagshipOverviewResponse | null>(null);
  const [shadowSeedSentence, setShadowSeedSentence] = useState<string | undefined>(undefined);
  const refreshOverview = async (langCode: FlagshipLang = targetLang) => {
    try {
      const data = await flagshipApi.getOverview(langCode);
      setOverview(data);
      if (data?.profile?.targetLang) {
        setTargetLang(data.profile.targetLang);
      }
    } catch {}
  };
  const handleChangeStudyLang = async (nextLang: FlagshipLang) => {
    setTargetLang(nextLang);
    try {
      await flagshipApi.updateProfile({ targetLang: nextLang });
    } catch {}
    await refreshOverview(nextLang);
  };
  const handleChangeCefr = async (nextLevel: CefrLevel) => {
    try {
      await flagshipApi.updateProfile({ cefrLevel: nextLevel });
    } catch {}
    await refreshOverview(targetLang);
  };
  useEffect(() => {
    void refreshOverview(targetLang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetLang]);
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
    { id: 'daily_flow', label: isZh ? '今日心流' : 'Daily Flow', icon: CalendarCheck2 },
    { id: 'fsrs', label: isZh ? 'FSRS 5.0 记忆' : 'FSRS 5.0', icon: Flame },
    { id: 'acoustic', label: isZh ? '声学波形评测' : 'Acoustic Lab', icon: AudioWaveform },
    { id: 'morphology', label: isZh ? '词根精析 · i+1' : 'Morphology · i+1', icon: Languages },
    { id: 'arabic_live', label: isZh ? '实时口语对话' : 'Live Speaking', icon: Mic },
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
        {/* Clean 56px Top Hairline Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-one-border)] px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-[17px] font-semibold tracking-tight text-[color:var(--color-one-text)]">
              {titleText}
            </h1>
            <span className="hidden sm:inline-block h-4 w-px bg-[var(--color-one-border)]" aria-hidden="true" />
            <span className="hidden sm:inline text-xs text-[color:var(--color-one-text-muted)]">
              {activeNavItem.label}
            </span>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <select
              aria-label={isZh ? '目标语言' : 'Target Language'}
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value as FlagshipLang)}
              className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2 text-xs text-[color:var(--color-one-text)] outline-none"
            >
              <option value="ar">العربية · Arabic</option>
              <option value="en">English · 英语</option>
              <option value="zh">中文 · Chinese</option>
              <option value="es">Español · 西语</option>
              <option value="fr">Français · 法语</option>
              <option value="ja">日本語 · 日语</option>
            </select>
            <div className="hidden sm:flex items-center gap-3.5 text-xs text-[color:var(--color-one-text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '待复习' : 'Due'}</span>
                <strong className="font-semibold tabular-nums text-[color:var(--color-one-text)]">
                  {srsStats.dueCount}
                </strong>
              </span>
              <span className="text-[var(--color-one-border)]">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '今日' : 'Today'}</span>
                <strong className="font-semibold tabular-nums text-[color:var(--color-one-text)]">
                  {srsStats.reviewedToday + practicedToday}
                </strong>
              </span>
              <span className="text-[var(--color-one-border)]">·</span>
              <span className="inline-flex items-center gap-1.5">
                <span>{isZh ? '已掌握' : 'Mastered'}</span>
                <strong className="font-semibold tabular-nums text-[color:var(--color-one-text)]">
                  {srsStats.masteredCount + masteredCount}
                </strong>
              </span>
            </div>

            <button
              type="button"
              onClick={() => setMainTab('flashcards')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-xs font-medium text-white transition hover:bg-[#1D4ED8] cursor-pointer whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{isZh ? '开始复习' : 'Review'}</span>
            </button>
          </div>
        </header>

        {/* Mobile Editorial Underline Module Switcher */}
        <div className="flex lg:hidden items-center gap-1 border-b border-[var(--color-one-border)] px-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {allNav.map((item) => {
            const Icon = item.icon;
            const active = mainTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMainTab(item.id)}
                className={`inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-xs transition cursor-pointer whitespace-nowrap -mb-px ${
                  active
                    ? 'border-[#2563EB] font-medium text-[color:var(--color-one-text)]'
                    : 'border-transparent font-normal text-[color:var(--color-one-text-muted)] hover:text-[color:var(--color-one-text)]'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#2563EB]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Desktop 2-Column Linear Workspace: Left Nav Rail + Main Content Canvas */}
        <div className="flex min-h-[calc(100vh-8rem)] flex-1">
          <aside
            aria-label={titleText}
            className="hidden lg:flex w-[216px] shrink-0 flex-col gap-6 border-r border-[var(--color-one-border)] px-3 py-5"
          >
            <div>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[color:var(--color-one-text-dim)]">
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
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition cursor-pointer ${
                        active
                          ? 'bg-[var(--color-one-surface)] font-medium text-[color:var(--color-one-text)] ring-1 ring-inset ring-[var(--color-one-border)]'
                          : 'font-normal text-[color:var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)]/70 hover:text-[color:var(--color-one-text)]'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#2563EB]' : ''}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[color:var(--color-one-text-dim)]">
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
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition cursor-pointer ${
                        active
                          ? 'bg-[var(--color-one-surface)] font-medium text-[color:var(--color-one-text)] ring-1 ring-inset ring-[var(--color-one-border)]'
                          : 'font-normal text-[color:var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)]/70 hover:text-[color:var(--color-one-text)]'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#2563EB]' : ''}`} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          {/* Main Workspace Area */}
          <main className="min-w-0 flex-1 px-4 py-5 pb-16 sm:px-6 lg:px-8">
            {(mainTab === 'daily_flow' || mainTab === 'fsrs' || mainTab === 'acoustic' || mainTab === 'morphology') && !overview && (
              <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-12 text-center">
                <p className="text-sm text-[color:var(--color-one-text-muted)]">
                  {isZh ? '正在同步 FSRS 5.0 记忆引擎与声学语言内核…' : 'Loading FSRS 5.0 & Acoustic Language Engines…'}
                </p>
                <button
                  type="button"
                  onClick={() => void refreshOverview(targetLang)}
                  className="mt-3 rounded-lg border border-[var(--color-one-border)] px-3 py-1.5 text-xs font-medium text-[color:var(--color-one-text)] hover:opacity-80 cursor-pointer"
                >
                  {isZh ? '重新同步' : 'Retry Sync'}
                </button>
              </div>
            )}
            {mainTab === 'daily_flow' && overview && (
              <DailyFlowDashboard
                lang={lang}
                overview={overview}
                onChangeStudyLang={(nextLang: FlagshipLang) => void handleChangeStudyLang(nextLang)}
                onChangeCefr={(nextLevel: CefrLevel) => void handleChangeCefr(nextLevel)}
                onJumpStep={(step) => setMainTab(step as MainTab)}
              />
            )}
            {mainTab === 'fsrs' && overview && (
              <FsrsDailyDeck
                lang={lang}
                studyLang={targetLang}
                dueCards={overview.dueQueue}
                allCards={overview.allCards}
                librarySyncedCount={overview.fsrs.librarySyncedCount}
                onCardsUpdated={() => void refreshOverview(targetLang)}
                onContinueNextStep={() => setMainTab('acoustic')}
                onPracticePhonetics={(sentence: string) => {
                  setShadowSeedSentence(sentence);
                  setMainTab('acoustic');
                }}
              />
            )}
            {mainTab === 'acoustic' && overview && (
              <AcousticWaveLab
                lang={lang}
                studyLang={targetLang}
                initialSentence={shadowSeedSentence}
                prompts={overview.shadowPrompts}
                history={overview.acousticHistory}
                onAttemptRecorded={() => void refreshOverview(targetLang)}
                onContinueNextStep={() => setMainTab('morphology')}
              />
            )}
            {mainTab === 'morphology' && overview && (
              <MorphologyAndGradedStudio
                lang={lang}
                studyLang={targetLang}
                cefrLevel={overview.profile.cefrLevel}
                libraryBooks={overview.libraryBooks}
                onCardAdded={() => void refreshOverview(targetLang)}
                onPracticeSentence={(sentence: string) => {
                  setShadowSeedSentence(sentence);
                  setMainTab('acoustic');
                }}
                onContinueNextStep={() => setMainTab('arabic_live')}
              />
            )}
            {mainTab === 'arabic_live' && <RealtimeArabicVoiceTutor lang={lang} memberNumber={memberNumber} />}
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

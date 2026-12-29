import React, { useEffect, useMemo, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import {
  BookMarked,
  BookOpen,
  ClipboardCheck,
  FolderKanban,
  Globe2,
  GraduationCap,
  Headphones,
  Layers,
  LayoutDashboard,
  MessageSquare,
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
import { LiveLanguageStudio } from './LiveLanguageStudio.tsx';
import { ShadowingImmersionLab } from './ShadowingImmersionLab.tsx';
import { LanguageMasteryDashboard, type HubMainTab } from './LanguageMasteryDashboard.tsx';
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
const TARGET_LANG_STORAGE_KEY = 'earth_one_target_lang_v1';
const HARAKAT_STORAGE_KEY = 'earth_one_show_harakat_v1';

interface ArabicLearningHubProps {
  lang: Language;
  onOpenLibrary?: () => void;
  quickAction?: LearningAgentAction | null;
  memberNumber?: string;
}

type MainTab = HubMainTab;

type TargetLangCode = 'ar' | 'en' | 'fr' | 'es' | 'ja' | 'ko' | 'de' | 'zh';

const TARGET_LANGUAGES: Array<{ code: TargetLangCode; zh: string; native: string }> = [
  { code: 'ar', zh: '阿拉伯语', native: 'العربية' },
  { code: 'en', zh: '英语', native: 'English' },
  { code: 'fr', zh: '法语', native: 'Français' },
  { code: 'es', zh: '西班牙语', native: 'Español' },
  { code: 'ja', zh: '日语', native: '日本語' },
  { code: 'ko', zh: '韩语', native: '한국어' },
  { code: 'de', zh: '德语', native: 'Deutsch' },
  { code: 'zh', zh: '中文', native: '中文' },
];

interface NavItem {
  id: MainTab;
  labelZh: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', labelZh: '总览仪表盘', labelEn: 'Mastery Hub', icon: LayoutDashboard },
  { id: 'arabic_live', labelZh: 'AI 实时口语', labelEn: 'Live Voice', icon: Mic },
  { id: 'roleplay', labelZh: '情景实战', labelEn: 'NPC Roleplay', icon: MessageSquare },
  { id: 'shadowing', labelZh: '跟读实验室', labelEn: 'Shadowing Lab', icon: Headphones },
  { id: 'flashcards', labelZh: 'FSRS 记忆卡', labelEn: 'Flashcards', icon: Layers },
  { id: 'roots_plan', labelZh: '词根形态台', labelEn: 'Roots & Morphology', icon: Sparkles },
  { id: 'dictionary', labelZh: '权威词典', labelEn: 'Dictionary', icon: BookMarked },
  { id: 'basics', labelZh: '字母与语音', labelEn: 'Phonics & Basics', icon: BookOpen },
  { id: 'exam', labelZh: '模拟考场', labelEn: 'Exam Center', icon: ClipboardCheck },
  { id: 'duolingo_platform', labelZh: '闯关课程', labelEn: 'Immersion Courses', icon: Globe2 },
  { id: 'english_engine', labelZh: '英语专修', labelEn: 'English Studio', icon: GraduationCap },
  { id: 'intel', labelZh: '深度学习台', labelEn: 'Study Desk', icon: FolderKanban },
];

const VALID_MAIN_TABS = new Set<string>(NAV_ITEMS.map((item) => item.id));

function readSavedProgress(): ArabicStudyState {
  if (typeof window === 'undefined') return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  try {
    return parseArabicStudyState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...EMPTY_ARABIC_STUDY_STATE, cards: {}, studyDays: [] };
  }
}

function readSavedTargetLang(): TargetLangCode {
  if (typeof window === 'undefined') return 'ar';
  try {
    const raw = window.localStorage.getItem(TARGET_LANG_STORAGE_KEY);
    if (raw && TARGET_LANGUAGES.some((item) => item.code === raw)) {
      return raw as TargetLangCode;
    }
  } catch {}
  return 'ar';
}

function readSavedHarakat(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(HARAKAT_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function toRoleplayLang(code: TargetLangCode): 'en' | 'ar' | 'ja' | 'fr' | 'es' | 'ko' {
  if (code === 'ar' || code === 'en' || code === 'ja' || code === 'fr' || code === 'es' || code === 'ko') {
    return code;
  }
  return 'en';
}

export const ArabicLearningHub: React.FC<ArabicLearningHubProps> = ({
  lang,
  onOpenLibrary,
  quickAction,
  memberNumber,
}) => {
  const isZh = lang === 'zh';
  const isRtl = lang === 'ar';

  const [mainTab, setMainTab] = useState<MainTab>('dashboard');
  const [targetLang, setTargetLang] = useState<TargetLangCode>(readSavedTargetLang);
  const [showHarakat, setShowHarakat] = useState<boolean>(readSavedHarakat);
  const [intelView, setIntelView] = useState<IntelView>('home');

  useEffect(() => {
    try {
      window.localStorage.setItem(TARGET_LANG_STORAGE_KEY, targetLang);
    } catch {}
  }, [targetLang]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HARAKAT_STORAGE_KEY, showHarakat ? '1' : '0');
    } catch {}
  }, [showHarakat]);

  // Listen for natural-language module switching from voice/text input & Jarvis
  useEffect(() => {
    const onLangIntent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: string; intelView?: IntelView; targetLang?: string }>)?.detail;
      if (detail?.targetLang && TARGET_LANGUAGES.some((t) => t.code === detail.targetLang)) {
        setTargetLang(detail.targetLang as TargetLangCode);
      }
      if (detail?.intelView) {
        setMainTab('intel');
        setIntelView(detail.intelView);
        return;
      }
      if (!detail?.tab) return;
      if (VALID_MAIN_TABS.has(detail.tab)) {
        setMainTab(detail.tab as MainTab);
        return;
      }
      if (detail.tab === 'english') setMainTab('english_engine');
      else if (detail.tab === 'alphabet' || detail.tab === 'practice') setMainTab('basics');
    };
    window.addEventListener('one:language-intent', onLangIntent);
    return () => window.removeEventListener('one:language-intent', onLangIntent);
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
    if (quickAction.language === 'en') {
      setTargetLang('en');
    } else if (quickAction.language === 'ar') {
      setTargetLang('ar');
    }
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
    if (quickAction.tab === 'dictionary') {
      setMainTab('dictionary');
      return;
    }
    setMainTab('dashboard');
  }, [quickAction?.seq]);

  const now = new Date();
  const today = localDayKey(now);
  const practicedToday = useMemo(
    () => Object.values(study.cards).filter((card) => card.lastReviewedAt?.slice(0, 10) === today).length,
    [study.cards, today],
  );
  const masteredCount = useMemo(
    () => Object.values(study.cards).filter((card) => card.repetitions >= 2).length,
    [study.cards],
  );

  const navigateIntel = (view: IntelView) => {
    setIntelView(view);
    setMainTab('intel');
  };

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-[calc(100dvh-54px)] w-full text-[color:var(--ink-primary)]"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[1180px] flex-col px-4 sm:px-6 lg:px-8 pt-4 pb-10">
        {/* Atelier Hub Header Bar: Global Target Language Switcher + Global Harakat Toggle + Due Shortcut */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Global Target Language Switcher Pill */}
            <div
              role="group"
              aria-label={isZh ? '目标学习语言切换' : 'Target language selector'}
              className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-[var(--hairline-strong)] bg-[#FAF9F5]/95 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <span className="inline-flex items-center gap-1 px-2 text-[11px] font-medium text-[var(--ink-archive)] whitespace-nowrap">
                <Globe2 className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
                <span className="hidden sm:inline">{isZh ? '目标语' : 'Target'}</span>
              </span>
              {TARGET_LANGUAGES.map((item) => {
                const active = targetLang === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => setTargetLang(item.code)}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#141413] text-[#FAF9F5]'
                        : 'text-[var(--ink-stone)] hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)]'
                    }`}
                    title={`${item.zh} · ${item.native}`}
                  >
                    {isZh ? item.zh : item.native}
                  </button>
                );
              })}
            </div>

            {/* Global Harakat (تشكيل) Toggle when targetLang === 'ar' */}
            {targetLang === 'ar' && (
              <button
                type="button"
                onClick={() => setShowHarakat((v) => !v)}
                aria-pressed={showHarakat}
                className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  showHarakat
                    ? 'border-[var(--qi-bronze)] bg-[#FAF9F5]/95 text-[var(--qi-bronze)]'
                    : 'border-[var(--hairline-strong)] bg-[#FAF9F5]/80 text-[var(--ink-stone)] hover:border-[var(--ink-primary)]'
                }`}
                title={isZh ? '切换阿拉伯语短元音符号（تشكيل）显示' : 'Toggle Arabic Harakat diacritics'}
              >
                <span className="atelier-arabic text-sm leading-none">تشكيل</span>
                <span>{showHarakat ? (isZh ? '标音开' : 'Harakat On') : isZh ? '标音关' : 'Harakat Off'}</span>
              </button>
            )}
          </div>

          {srsStats.dueCount > 0 && mainTab !== 'flashcards' && (
            <button
              type="button"
              onClick={() => setMainTab('flashcards')}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[var(--hairline-strong)] bg-[#FAF9F5]/90 px-3 text-[12px] text-[var(--ink-stone)] hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{isZh ? '待复习' : 'Due'}</span>
              <span className="atelier-mono font-semibold tabular-nums text-[var(--accent-vermilion)]">
                {srsStats.dueCount}
              </span>
            </button>
          )}
        </div>

        {/* Unified Atelier Horizontal Navigation Rail (scrollable pills on mobile, crisp segmented wrap on desktop) */}
        <nav
          aria-label={isZh ? '语言中心工坊导航' : 'Language Center Studios'}
          className="mb-5 rounded-2xl border border-[var(--hairline-strong)] bg-[#FAF9F5]/92 p-1.5 shadow-[0_2px_10px_rgba(20,20,19,0.03)]"
        >
          <div className="flex items-center gap-1 overflow-x-auto lg:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = mainTab === item.id;
              const showDueBadge = item.id === 'flashcards' && srsStats.dueCount > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMainTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[12.5px] transition-all cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#141413] font-semibold text-[#FAF9F5] shadow-sm'
                      : 'font-medium text-[var(--ink-stone)] hover:bg-[#141413]/[0.05] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.75]" />
                  <span>{isZh ? item.labelZh : item.labelEn}</span>
                  {showDueBadge && (
                    <span
                      className={`ms-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none ${
                        active
                          ? 'bg-[#FAF9F5]/20 text-[#FAF9F5]'
                          : 'bg-[var(--accent-vermilion)]/15 text-[var(--accent-vermilion)]'
                      }`}
                    >
                      {srsStats.dueCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Clean Single-Column Centered Workspace Canvas */}
        <div className="min-w-0 flex-1">
          {mainTab === 'dashboard' && (
            <LanguageMasteryDashboard
              lang={lang}
              targetLang={targetLang}
              showHarakat={showHarakat}
              dueCount={srsStats.dueCount}
              reviewedToday={srsStats.reviewedToday + practicedToday}
              masteredCount={srsStats.masteredCount + masteredCount}
              localStudyDaysCount={study.studyDays.length}
              onNavigateTab={(tab) => setMainTab(tab)}
              onNavigateIntel={navigateIntel}
              onOpenLibrary={onOpenLibrary}
            />
          )}

          {mainTab === 'arabic_live' && <RealtimeArabicVoiceTutor lang={lang} memberNumber={memberNumber} />}

          {mainTab === 'roleplay' && (
            <LiveLanguageStudio
              key={targetLang}
              lang={lang}
              variant="embedded"
              initialTargetLang={toRoleplayLang(targetLang)}
              initialMode="roleplay"
            />
          )}

          {mainTab === 'shadowing' && <ShadowingImmersionLab lang={lang} />}

          {mainTab === 'flashcards' && <SmartSrsFlashcards lang={lang} />}

          {mainTab === 'roots_plan' && (
            <UnifiedLanguageBridgePanel
              lang={lang}
              showHarakat={showHarakat}
              dueCount={srsStats.dueCount}
              reviewedToday={srsStats.reviewedToday + practicedToday}
              masteredCount={srsStats.masteredCount + masteredCount}
              onStartReview={() => setMainTab('flashcards')}
              onStartSpeaking={() => setMainTab('arabic_live')}
              onOpenLibrary={onOpenLibrary}
            />
          )}

          {mainTab === 'dictionary' && <AuthoritativeDictionaryStudio lang={lang} />}

          {mainTab === 'basics' && <LanguageBasics lang={lang} />}

          {mainTab === 'exam' && <LanguageExamCenter lang={lang} memberNumber={memberNumber} />}

          {mainTab === 'duolingo_platform' && (
            <DuolingoImmersionPlatform
              lang={lang}
              onOpenEnglishEngine={() => setMainTab('english_engine')}
            />
          )}

          {mainTab === 'english_engine' && <EnglishLearningSection lang={lang} />}

          {mainTab === 'intel' && (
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
                <LanguageIntelHome lang={lang} targetLang={targetLang} onNavigate={(v) => setIntelView(v)} />
              )}
              {intelView === 'placement' && (
                <PlacementTest lang={lang} targetLang={targetLang} onDone={() => setIntelView('home')} />
              )}
              {intelView === 'path' && <LearningPathView lang={lang} targetLang={targetLang} />}
              {intelView === 'listening' && <ListeningCenter lang={lang} targetLang={targetLang} />}
              {intelView === 'writing' && <WritingTutor lang={lang} targetLang={targetLang} />}
              {intelView === 'grammar' && <GrammarStudio lang={lang} targetLang={targetLang} />}
              {intelView === 'vocabulary' && <VocabularyStudio lang={lang} targetLang={targetLang} />}
              {intelView === 'pronunciation' && <PronunciationLab lang={lang} targetLang={targetLang} />}
              {intelView === 'reading' && <ReadingTrainer lang={lang} targetLang={targetLang} />}
              {intelView === 'review' && (
                <TodayReviewQueue
                  lang={lang}
                  targetLang={targetLang}
                  onOpenFlashcards={() => setMainTab('flashcards')}
                />
              )}
              {intelView === 'archive' && <LearningArchive lang={lang} targetLang={targetLang} />}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

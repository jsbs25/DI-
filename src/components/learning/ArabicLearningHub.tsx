import React, { useEffect, useMemo, useRef, useState } from 'react';
import { stopExpressiveSpeech } from '../../utils/expressiveSpeech.ts';
import { ChevronDown, Globe2 } from 'lucide-react';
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

const TARGET_LANGUAGES: Array<{ code: TargetLangCode; zh: string; en: string; native: string }> = [
  { code: 'ar', zh: '阿拉伯语', en: 'Arabic', native: 'العربية' },
  { code: 'en', zh: '英语', en: 'English', native: 'English' },
  { code: 'fr', zh: '法语', en: 'French', native: 'Français' },
  { code: 'es', zh: '西班牙语', en: 'Spanish', native: 'Español' },
  { code: 'ja', zh: '日语', en: 'Japanese', native: '日本語' },
  { code: 'ko', zh: '韩语', en: 'Korean', native: '한국어' },
  { code: 'de', zh: '德语', en: 'German', native: 'Deutsch' },
  { code: 'zh', zh: '中文', en: 'Chinese', native: '中文' },
];

type PrimaryGroupId = 'overview' | 'live' | 'practice' | 'flashcards' | 'lexicon' | 'curriculum';

interface SubTabItem {
  id: MainTab;
  labelZh: string;
  labelEn: string;
}

interface PrimaryNavGroup {
  id: PrimaryGroupId;
  labelZh: string;
  labelEn: string;
  defaultTab: MainTab;
  members: MainTab[];
  subItems?: SubTabItem[];
}

const PRIMARY_NAV_GROUPS: PrimaryNavGroup[] = [
  {
    id: 'overview',
    labelZh: '总览',
    labelEn: 'Overview',
    defaultTab: 'dashboard',
    members: ['dashboard'],
  },
  {
    id: 'live',
    labelZh: '实时口语',
    labelEn: 'Live Voice',
    defaultTab: 'arabic_live',
    members: ['arabic_live'],
  },
  {
    id: 'practice',
    labelZh: '实战与跟读',
    labelEn: 'Practice & Shadowing',
    defaultTab: 'roleplay',
    members: ['roleplay', 'shadowing'],
    subItems: [
      { id: 'roleplay', labelZh: '情景实战', labelEn: 'NPC Roleplay' },
      { id: 'shadowing', labelZh: '跟读实验室', labelEn: 'Shadowing Lab' },
    ],
  },
  {
    id: 'flashcards',
    labelZh: '记忆闪卡',
    labelEn: 'Flashcards',
    defaultTab: 'flashcards',
    members: ['flashcards'],
  },
  {
    id: 'lexicon',
    labelZh: '词根与词典',
    labelEn: 'Roots & Lexicon',
    defaultTab: 'roots_plan',
    members: ['roots_plan', 'dictionary'],
    subItems: [
      { id: 'roots_plan', labelZh: '词根形态台', labelEn: 'Roots & Morphology' },
      { id: 'dictionary', labelZh: '权威词典', labelEn: 'Dictionary' },
    ],
  },
  {
    id: 'curriculum',
    labelZh: '课程与考场',
    labelEn: 'Curriculum & Exam',
    defaultTab: 'intel',
    members: ['intel', 'duolingo_platform', 'basics', 'exam', 'english_engine'],
    subItems: [
      { id: 'intel', labelZh: '深度学习台', labelEn: 'Study Desk' },
      { id: 'duolingo_platform', labelZh: '闯关课程', labelEn: 'Courses' },
      { id: 'basics', labelZh: '字母语音', labelEn: 'Phonics & Basics' },
      { id: 'exam', labelZh: '模拟考场', labelEn: 'Exam Center' },
      { id: 'english_engine', labelZh: '英语专修', labelEn: 'English Studio' },
    ],
  },
];

const VALID_MAIN_TABS = new Set<string>([
  'dashboard',
  'arabic_live',
  'roleplay',
  'shadowing',
  'flashcards',
  'roots_plan',
  'dictionary',
  'basics',
  'exam',
  'duolingo_platform',
  'english_engine',
  'intel',
]);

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
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!langMenuOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(ev.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setLangMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [langMenuOpen]);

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

  const activeGroup = useMemo(
    () => PRIMARY_NAV_GROUPS.find((g) => g.members.includes(mainTab)) ?? PRIMARY_NAV_GROUPS[0],
    [mainTab],
  );

  const activeTargetLangMeta = useMemo(
    () => TARGET_LANGUAGES.find((item) => item.code === targetLang) ?? TARGET_LANGUAGES[0],
    [targetLang],
  );

  const navigateIntel = (view: IntelView) => {
    setIntelView(view);
    setMainTab('intel');
  };

  const hasSubItems = Boolean(activeGroup.subItems && activeGroup.subItems.length > 0);

  return (
    <section
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-[calc(100dvh-54px)] w-full text-[var(--ink-primary)]"
      style={{ background: 'transparent' }}
    >
      <div className="mx-auto flex w-full max-w-[1180px] flex-col px-4 sm:px-6 lg:px-8 pt-4 pb-12">
        {/* Single-Row Swiss Editorial Header */}
        <header
          className={`border-b border-[var(--hairline-strong)] pb-3 flex flex-wrap items-center justify-between gap-4 ${
            hasSubItems ? 'mb-0' : 'mb-7'
          }`}
        >
          {/* Left: 6 Crisp Editorial Navigation Tabs */}
          <nav
            aria-label={isZh ? '语言中心工坊导航' : 'Language Center Studios'}
            className="flex min-w-0 items-center gap-5 sm:gap-6 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {PRIMARY_NAV_GROUPS.map((group) => {
              const isActive = activeGroup.id === group.id;
              const showDueCount = group.id === 'flashcards' && srsStats.dueCount > 0;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => {
                    if (!isActive) {
                      setMainTab(group.defaultTab);
                    }
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative inline-flex shrink-0 items-center gap-1.5 pb-3 -mb-[13px] border-b-2 text-[13.5px] tracking-[0.01em] transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'border-[var(--accent-brass)] font-medium text-[var(--ink-primary)]'
                      : 'border-transparent font-normal text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{isZh ? group.labelZh : group.labelEn}</span>
                  {showDueCount && (
                    <span className="atelier-mono text-[11px] font-medium tabular-nums text-[var(--accent-brass)]">
                      {srsStats.dueCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Compact Target Language Selector & Harakat Hairline Toggle */}
          <div className="flex shrink-0 items-center gap-2.5">
            {targetLang === 'ar' && (
              <button
                type="button"
                onClick={() => setShowHarakat((v) => !v)}
                aria-pressed={showHarakat}
                className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] border px-2.5 text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  showHarakat
                    ? 'border-[var(--accent-brass)]/50 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
                    : 'border-[var(--hairline-strong)] bg-transparent text-[var(--ink-stone)] hover:border-[var(--accent-brass)]/40 hover:text-[var(--ink-primary)]'
                }`}
                title={isZh ? '切换阿拉伯语短元音符号（تشكيل）显示' : 'Toggle Arabic Harakat diacritics'}
              >
                <span className="atelier-arabic text-[13px] leading-none">تشكيل</span>
                <span className="text-[11.5px]">{isZh ? '标音' : 'Harakat'}</span>
              </button>
            )}

            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen((v) => !v)}
                aria-haspopup="listbox"
                aria-expanded={langMenuOpen}
                aria-label={isZh ? '目标学习语言切换' : 'Target language selector'}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-brass)] cursor-pointer whitespace-nowrap"
              >
                <Globe2 className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
                <span>{isZh ? activeTargetLangMeta.zh : activeTargetLangMeta.en}</span>
                <ChevronDown
                  className={`h-3 w-3 text-[var(--ink-archive)] transition-transform ${
                    langMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {langMenuOpen && (
                <div
                  role="listbox"
                  aria-label={isZh ? '选择目标语言' : 'Choose target language'}
                  className="atelier-popover absolute right-0 top-[calc(100%+6px)] z-40 min-w-[176px] rounded-[6px] py-1"
                >
                  {TARGET_LANGUAGES.map((item) => {
                    const selected = targetLang === item.code;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setTargetLang(item.code);
                          setLangMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-brass-soft)] text-[var(--accent-brass)] font-medium'
                            : 'text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <span>{isZh ? item.zh : item.en}</span>
                        <span
                          className={`text-[11px] ${
                            item.code === 'ar' ? 'atelier-arabic text-[13px]' : 'text-[var(--ink-archive)]'
                          }`}
                        >
                          {item.native}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Sleek Minimal Hairline Sub-Bar for Grouped Studios */}
        {hasSubItems && activeGroup.subItems && (
          <div
            role="tablist"
            aria-label={isZh ? `${activeGroup.labelZh}子工坊` : `${activeGroup.labelEn} studios`}
            className="mb-7 flex items-center gap-5 overflow-x-auto border-b border-[var(--hairline)] py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {activeGroup.subItems.map((sub, idx) => {
              const active = mainTab === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMainTab(sub.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'font-medium text-[var(--accent-brass)]'
                      : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span className="atelier-mono text-[10px] opacity-65">0{idx + 1}</span>
                  <span>{isZh ? sub.labelZh : sub.labelEn}</span>
                </button>
              );
            })}
          </div>
        )}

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
                  className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-[var(--hairline-strong)] bg-transparent px-3 text-xs font-medium text-[var(--ink-stone)] transition hover:border-[var(--accent-brass)] hover:text-[var(--ink-primary)] cursor-pointer"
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

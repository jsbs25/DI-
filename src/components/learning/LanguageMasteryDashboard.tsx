/**
 * ONE 3.0 — Language Center Flagship Mastery Dashboard
 * Default Atelier landing hub combining:
 *  - Unified Daily Mission Plan & Live Metrics Bar (FSRS due, Streak & XP, CEFR badge, 1-click CTAs)
 *  - 7-Skill Interactive SVG CEFR Radar Chart backed by live languageIntelApi.getHome(targetLang)
 *  - Live Cross-Module Vocab Inbox (Library + Live Translation captures) with Audio + 1-click FSRS push
 *  - Quick Launch Studio Grid across all Language Center studios
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  ClipboardCheck,
  Flame,
  FolderKanban,
  Headphones,
  Inbox,
  Layers,
  Loader2,
  MessageSquare,
  Mic,
  Sparkles,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { speakExpressively } from '../../utils/expressiveSpeech.ts';
import {
  getCapturedVocabBuffer,
  oneCoreBus,
  removeCapturedVocabItem,
  type CapturedVocabEntry,
} from '../../core/unifiedCore.ts';
import {
  SKILL_KEYS,
  SKILL_LABEL_ZH,
  languageIntelApi,
  stripArabicHarakat,
  targetLangLabelZh,
  type LanguageIntelHomeSummary,
  type SkillKey,
} from './intel/api.ts';
import type { IntelView } from './intel/LanguageIntelHome.tsx';
import { addCardToGlobalSrsDeck } from './SmartSrsFlashcards.tsx';

export type HubMainTab =
  | 'dashboard'
  | 'arabic_live'
  | 'roleplay'
  | 'shadowing'
  | 'flashcards'
  | 'roots_plan'
  | 'dictionary'
  | 'basics'
  | 'exam'
  | 'duolingo_platform'
  | 'english_engine'
  | 'intel';

interface LanguageMasteryDashboardProps {
  lang: Language;
  targetLang: string;
  showHarakat: boolean;
  dueCount: number;
  reviewedToday: number;
  masteredCount: number;
  localStudyDaysCount: number;
  onNavigateTab: (tab: HubMainTab) => void;
  onNavigateIntel: (view: IntelView) => void;
  onOpenLibrary?: () => void;
}

const DUOLINGO_PROGRESS_KEY = 'earth_one_duolingo_immersion_v1';

const BASELINE_SKILLS: Record<SkillKey, number> = {
  listening: 54,
  speaking: 48,
  reading: 60,
  writing: 45,
  vocabulary: 58,
  grammar: 50,
  pronunciation: 52,
};

const SKILL_LABEL_EN: Record<SkillKey, string> = {
  listening: 'Listening',
  speaking: 'Speaking',
  reading: 'Reading',
  writing: 'Writing',
  vocabulary: 'Vocabulary',
  grammar: 'Grammar',
  pronunciation: 'Pronunciation',
};

const SKILL_ACTION: Record<SkillKey, { tab?: HubMainTab; intelView?: IntelView; ctaZh: string; ctaEn: string }> = {
  listening: { intelView: 'listening', ctaZh: '进入精听训练', ctaEn: 'Open Listening' },
  speaking: { tab: 'arabic_live', ctaZh: '进入 AI 实时口语', ctaEn: 'Open Live Voice' },
  reading: { intelView: 'reading', ctaZh: '进入分级阅读', ctaEn: 'Open Reading' },
  writing: { intelView: 'writing', ctaZh: '进入写作批改', ctaEn: 'Open Writing' },
  vocabulary: { tab: 'flashcards', ctaZh: '进入 FSRS 记忆卡', ctaEn: 'Open Flashcards' },
  grammar: { intelView: 'grammar', ctaZh: '进入语法精研', ctaEn: 'Open Grammar' },
  pronunciation: { intelView: 'pronunciation', ctaZh: '进入发音实验室', ctaEn: 'Open Pronunciation' },
};

function scoreToCefrBand(score: number): string {
  if (score >= 85) return 'C1';
  if (score >= 70) return 'B2';
  if (score >= 55) return 'B1';
  if (score >= 40) return 'A2';
  return 'A1';
}

function readDuolingoSnapshot(): { xp: number; streak: number; completedUnits: number } {
  if (typeof window === 'undefined') return { xp: 0, streak: 1, completedUnits: 0 };
  try {
    const raw = window.localStorage.getItem(DUOLINGO_PROGRESS_KEY);
    if (!raw) return { xp: 0, streak: 1, completedUnits: 0 };
    const parsed = JSON.parse(raw);
    return {
      xp: Number.isFinite(parsed?.xp) ? Number(parsed.xp) : 0,
      streak: Number.isFinite(parsed?.streak) ? Math.max(1, Number(parsed.streak)) : 1,
      completedUnits: Array.isArray(parsed?.completedUnitIds) ? parsed.completedUnitIds.length : 0,
    };
  } catch {
    return { xp: 0, streak: 1, completedUnits: 0 };
  }
}

function sourceBadgeLabel(sourceModule: string, isZh: boolean): string {
  if (sourceModule === 'library') return isZh ? '阅读图书馆' : 'Library';
  if (sourceModule === 'interpreter') return isZh ? '实时翻译' : 'Live Translation';
  if (sourceModule === 'arabic-learning') return isZh ? '词典/语言' : 'Language Hub';
  return sourceModule;
}

export const LanguageMasteryDashboard: React.FC<LanguageMasteryDashboardProps> = ({
  lang,
  targetLang,
  showHarakat,
  dueCount,
  reviewedToday,
  masteredCount,
  localStudyDaysCount,
  onNavigateTab,
  onNavigateIntel,
  onOpenLibrary,
}) => {
  const isZh = lang === 'zh';
  const [homeData, setHomeData] = useState<LanguageIntelHomeSummary | null>(null);
  const [loadingHome, setLoadingHome] = useState(true);
  const [activeSkill, setActiveSkill] = useState<SkillKey>('speaking');
  const [inbox, setInbox] = useState<CapturedVocabEntry[]>(() => getCapturedVocabBuffer());
  const [savingId, setSavingId] = useState<string | null>(null);
  const [inboxToast, setInboxToast] = useState<string>('');
  const [duolingo, setDuolingo] = useState(readDuolingoSnapshot);

  // Hydrate live Language Intel Home data (graceful guest/offline baseline)
  useEffect(() => {
    let alive = true;
    setLoadingHome(true);
    languageIntelApi
      .getHome(targetLang)
      .then((res) => {
        if (alive) setHomeData(res);
      })
      .catch(() => {
        if (alive) setHomeData(null);
      })
      .finally(() => {
        if (alive) setLoadingHome(false);
      });
    return () => {
      alive = false;
    };
  }, [targetLang]);

  // Live subscription to cross-module vocab captures + SRS updates
  useEffect(() => {
    const syncInbox = () => {
      setInbox(getCapturedVocabBuffer());
      setDuolingo(readDuolingoSnapshot());
    };
    const unsub = oneCoreBus.on('one:vocab:captured', syncInbox);
    window.addEventListener('earthone-srs-updated', syncInbox);
    return () => {
      unsub();
      window.removeEventListener('earthone-srs-updated', syncInbox);
    };
  }, []);

  const hasLiveScores = useMemo(() => {
    const scores = homeData?.profile?.skillScores || homeData?.overview?.skillScores;
    return Boolean(scores && Object.values(scores).some((v) => typeof v === 'number' && v > 0));
  }, [homeData]);

  const skillValues = useMemo<Record<SkillKey, number>>(() => {
    const serverScores = homeData?.profile?.skillScores || homeData?.overview?.skillScores || {};
    const out = { ...BASELINE_SKILLS };
    for (const k of SKILL_KEYS) {
      const val = serverScores[k];
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[k] = Math.max(8, Math.min(100, Math.round(val)));
      }
    }
    return out;
  }, [homeData]);

  const avgScore = useMemo(() => {
    const sum = SKILL_KEYS.reduce((acc, k) => acc + skillValues[k], 0);
    return Math.round(sum / SKILL_KEYS.length);
  }, [skillValues]);

  const cefrLevel =
    homeData?.profile?.internalLevel ||
    homeData?.overview?.internalLevel ||
    scoreToCefrBand(avgScore);

  const combinedDue = Math.max(dueCount, homeData?.reviewCounts?.total ?? 0);
  const combinedStreak = Math.max(
    duolingo.streak,
    localStudyDaysCount,
    homeData?.overview?.studyDays ?? 0,
    reviewedToday > 0 ? 1 : 0,
  );
  const combinedXp =
    duolingo.xp +
    reviewedToday * 15 +
    masteredCount * 10 +
    (homeData?.overview?.totalEvents ?? 0) * 12;

  const speakWord = useCallback((word: string) => {
    if (!word.trim()) return;
    const isArWord = /[\u0600-\u06FF]/.test(word);
    void speakExpressively({
      text: word,
      lang: isArWord ? 'ar' : targetLang || 'en',
      locale: isArWord ? 'ar-SA' : undefined,
      module: 'language',
      emotion: 'warm_tutor',
      rate: 0.9,
    });
  }, [targetLang]);

  const handlePushToFsrs = useCallback(
    async (entry: CapturedVocabEntry) => {
      if (savingId) return;
      setSavingId(entry.id);
      setInboxToast('');
      const isArWord = /[\u0600-\u06FF]/.test(entry.word);
      const wordLang = isArWord ? 'ar' : targetLang === 'ar' ? 'en' : targetLang;
      const definition =
        [
          entry.meaning,
          entry.root ? (isZh ? `词根 ${entry.root}` : `Root ${entry.root}`) : '',
          entry.dialect ? entry.dialect : '',
        ]
          .filter(Boolean)
          .join(' · ') || entry.word;

      let serverSaved = false;
      try {
        const res = await fetch('/api/language-intel/vocabulary/save', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetLang: wordLang,
            word: entry.word,
            definition,
            context: entry.sourceModule,
          }),
        });
        serverSaved = res.ok;
      } catch {
        serverSaved = false;
      }

      // Always keep local FSRS deck in sync so guests never lose pushed cards
      addCardToGlobalSrsDeck({
        front: entry.word,
        back: definition,
        lang: (['ar', 'en', 'es', 'fr', 'ja', 'ko', 'zh', 'de', 'ru', 'it'].includes(wordLang)
          ? wordLang
          : 'en') as 'ar' | 'en' | 'es' | 'fr' | 'ja' | 'ko' | 'zh' | 'de' | 'ru' | 'it',
        source: entry.sourceModule === 'library' ? 'library' : 'custom',
      });

      const next = removeCapturedVocabItem(entry.id);
      setInbox(next);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('earthone-srs-updated'));
      }
      setInboxToast(
        serverSaved
          ? isZh
            ? `「${entry.word}」已加入云端 FSRS 记忆队列`
            : `"${entry.word}" added to cloud FSRS queue`
          : isZh
            ? `「${entry.word}」已加入本地 FSRS 复习卡`
            : `"${entry.word}" added to local FSRS deck`,
      );
      setSavingId(null);
    },
    [isZh, savingId, targetLang],
  );

  const handleDismiss = useCallback((id: string) => {
    setInbox(removeCapturedVocabItem(id));
  }, []);

  // SVG 7-Skill Radar Geometry
  const radarCenter = 150;
  const radarRadius = 96;
  const radarLevels = [25, 50, 75, 100];

  const getVertex = (index: number, pct: number, radiusScale = 1) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / SKILL_KEYS.length;
    const r = (pct / 100) * radarRadius * radiusScale;
    return {
      x: radarCenter + r * Math.cos(angle),
      y: radarCenter + r * Math.sin(angle),
    };
  };

  const dataPolygonPoints = SKILL_KEYS.map((k, idx) => {
    const pt = getVertex(idx, skillValues[k]);
    return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
  }).join(' ');

  const activeSkillAction = SKILL_ACTION[activeSkill];
  const launchActiveSkill = () => {
    if (activeSkillAction.tab) {
      onNavigateTab(activeSkillAction.tab);
    } else if (activeSkillAction.intelView) {
      onNavigateIntel(activeSkillAction.intelView);
    }
  };

  const studioCards: Array<{
    id: HubMainTab;
    title: string;
    subtitle: string;
    badge?: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'arabic_live',
      title: isZh ? 'AI 实时口语陪练' : 'Live AI Voice Tutor',
      subtitle: isZh ? '低延迟语音对话、实时纠音与双语字幕' : 'Real-time voice conversation & pronunciation coaching',
      badge: 'Live',
      icon: Mic,
    },
    {
      id: 'roleplay',
      title: isZh ? '情景实战 · NPC 剧场' : 'NPC Roleplay Studio',
      subtitle: isZh ? '咖啡馆、机场、面试等 8 大实景任务闯关' : '8 immersive real-life roleplay missions & rescue cards',
      icon: MessageSquare,
    },
    {
      id: 'shadowing',
      title: isZh ? '跟读实验室 · Shadowing' : 'Shadowing Immersion Lab',
      subtitle: isZh ? '逐句变速跟读、挖空精听与一键入卡' : 'Sentence-by-sentence shadowing, cloze drills & SRS sync',
      icon: Headphones,
    },
    {
      id: 'roots_plan',
      title: isZh ? '阿拉伯语词根形态台' : 'Arabic Morphology Lab',
      subtitle: isZh ? '三辅音词根 جذر、词型 وزن 与约旦口语↔MSA' : 'Live root/pattern analyzer & MSA ↔ Levantine contrast',
      icon: Sparkles,
    },
    {
      id: 'flashcards',
      title: isZh ? 'FSRS 智能记忆卡' : 'FSRS Smart Flashcards',
      subtitle: isZh ? '10 语种自适应间隔记忆与离线同步' : '10-language FSRS spaced repetition & keyboard review',
      badge: combinedDue > 0 ? (isZh ? `${combinedDue} 待复习` : `${combinedDue} due`) : undefined,
      icon: Layers,
    },
    {
      id: 'dictionary',
      title: isZh ? '权威双解词典' : 'Authoritative Dictionary',
      subtitle: isZh ? '英美/阿语发音、CEFR 词源、搭配与一键入箱' : 'Cambridge-grade phonetics, CEFR, etymology & 1-tap save',
      icon: BookMarked,
    },
    {
      id: 'exam',
      title: isZh ? '模拟考场中心' : 'Language Exam Center',
      subtitle: isZh ? '分层听说读写全真测评与诊断报告' : 'Timed proficiency mock tests & diagnostic breakdown',
      icon: ClipboardCheck,
    },
    {
      id: 'intel',
      title: isZh ? '深度学习台 · 11 专项' : 'Study Desk · 11 Modules',
      subtitle: isZh ? '声波发音实验室、写作批改、语法与今日复习' : 'Waveform Pronunciation Lab, Writing, Grammar & Archive',
      icon: FolderKanban,
    },
  ];

  return (
    <div className="space-y-6 i2-enter">
      {/* 1. UNIFIED DAILY MISSION PLAN & METRICS BAR */}
      <section className="qi-card p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--qi-bronze)]">
              <span>{isZh ? '语言中心总览' : 'MASTERY HUB'}</span>
              <span aria-hidden="true">·</span>
              <span>{targetLangLabelZh(targetLang)}</span>
              <span className="inline-flex items-center rounded-md border border-[var(--qi-bronze)]/35 bg-[var(--qi-surface-warm)] px-2 py-0.5 text-[11px] font-bold tracking-wider text-[var(--qi-bronze)]">
                CEFR {cefrLevel}
              </span>
            </div>
            <h1 className="qh-serif text-2xl font-semibold tracking-tight text-[var(--qi-ink)]">
              {isZh
                ? combinedDue > 0
                  ? `今日有 ${combinedDue} 项到期复习，保持节奏`
                  : '今日复习队列清爽，开启新一轮沉浸训练'
                : combinedDue > 0
                  ? `${combinedDue} reviews due today — keep your momentum`
                  : 'Review queue clear — ready for immersive practice'}
            </h1>
            <p className="max-w-2xl text-xs leading-relaxed text-[var(--qi-ink-muted)]">
              {homeData?.path?.stages?.[0]?.goal ||
                (isZh
                  ? '整合 FSRS 间隔复习、AI 实时口语、阿拉伯语词根形态拆解与跨模块生词同步，一站闭环掌握目标语言。'
                  : 'Unifies FSRS spaced repetition, real-time AI speaking, Arabic morphology analysis, and cross-module vocab sync.')}
            </p>
          </div>

          {/* 1-Click Primary CTAs */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('flashcards')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--qi-bronze)] px-4 text-xs font-semibold text-white transition hover:bg-[var(--qi-bronze-hover)] cursor-pointer whitespace-nowrap"
            >
              <Layers className="h-4 w-4" />
              <span>{isZh ? '开始今日复习' : 'Start Today’s Review'}</span>
              {combinedDue > 0 && (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10.5px] font-bold tabular-nums">
                  {combinedDue}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('arabic_live')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--qi-border-strong)] bg-[var(--qi-surface-warm)] px-4 text-xs font-semibold text-[var(--qi-ink)] transition hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] cursor-pointer whitespace-nowrap"
            >
              <Mic className="h-4 w-4 text-[var(--qi-bronze)]" />
              <span>{isZh ? '进入 AI 实时口语' : 'Enter AI Live Voice'}</span>
            </button>
          </div>
        </div>

        {/* Live Metrics Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[var(--qi-border)] pt-4 sm:grid-cols-4">
          <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3.5 py-3">
            <div className="flex items-center justify-between text-[11px] text-[var(--qi-ink-muted)]">
              <span>{isZh ? 'FSRS 待复习' : 'FSRS Due'}</span>
              <Layers className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--qi-ink)]">{combinedDue}</div>
            <div className="text-[11px] text-[var(--qi-ink-subtle)]">
              {isZh ? `今日已练 ${reviewedToday} 张` : `${reviewedToday} reviewed today`}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3.5 py-3">
            <div className="flex items-center justify-between text-[11px] text-[var(--qi-ink-muted)]">
              <span>{isZh ? '连续打卡' : 'Study Streak'}</span>
              <Flame className="h-3.5 w-3.5 text-[var(--accent-vermilion)]" />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--qi-ink)]">
              {combinedStreak}
              <span className="ml-1 text-xs font-normal text-[var(--qi-ink-muted)]">{isZh ? '天' : 'd'}</span>
            </div>
            <div className="text-[11px] text-[var(--qi-ink-subtle)]">
              {isZh ? `已掌握 ${masteredCount} 词` : `${masteredCount} mastered`}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3.5 py-3">
            <div className="flex items-center justify-between text-[11px] text-[var(--qi-ink-muted)]">
              <span>{isZh ? '累计经验 XP' : 'Total Mastery XP'}</span>
              <Trophy className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--qi-ink)]">{combinedXp}</div>
            <div className="text-[11px] text-[var(--qi-ink-subtle)]">
              {isZh ? `完成 ${duolingo.completedUnits} 闯关单元` : `${duolingo.completedUnits} course units`}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-3.5 py-3">
            <div className="flex items-center justify-between text-[11px] text-[var(--qi-ink-muted)]">
              <span>{isZh ? '跨模块生词箱' : 'Vocab Inbox'}</span>
              <Inbox className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--qi-ink)]">{inbox.length}</div>
            <div className="text-[11px] text-[var(--qi-ink-subtle)]">
              {isZh ? '图书馆 + 实时翻译同步' : 'Library + Translation'}
            </div>
          </div>
        </div>
      </section>

      {/* 2. 7-SKILL INTERACTIVE SVG CEFR RADAR + LIVE CROSS-MODULE VOCAB INBOX */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: 7-Skill Interactive SVG CEFR Radar Chart */}
        <section className="qi-card p-5 lg:col-span-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-[var(--qi-border)] pb-3">
              <div>
                <h2 className="qh-serif text-base font-semibold text-[var(--qi-ink)]">
                  {isZh ? '七维 CEFR 能力雷达' : '7-Skill CEFR Mastery Radar'}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-[var(--qi-ink-muted)]">
                  {loadingHome
                    ? isZh
                      ? '正在读取学习档案…'
                      : 'Loading skill telemetry…'
                    : hasLiveScores
                      ? isZh
                        ? `${targetLangLabelZh(targetLang)} · 实时档案评分（点击顶点直达训练）`
                        : `${targetLangLabelZh(targetLang)} · Live profile scores (click any axis)`
                      : isZh
                        ? `${targetLangLabelZh(targetLang)} · 初始基准画像（完成入学测试后自动校准）`
                        : `${targetLangLabelZh(targetLang)} · Starter baseline (take placement test to calibrate)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateIntel('placement')}
                className="shrink-0 rounded-lg border border-[var(--qi-border-strong)] bg-[var(--qi-surface-warm)] px-2.5 py-1 text-[11px] font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] cursor-pointer"
              >
                {isZh ? '分级自测' : 'Placement'}
              </button>
            </div>

            <div className="mt-3 flex flex-col items-center sm:flex-row sm:items-center sm:gap-4">
              {/* SVG Radar */}
              <svg
                viewBox="0 0 300 300"
                className="h-[250px] w-[250px] shrink-0 select-none"
                role="img"
                aria-label={isZh ? '七项语言能力雷达图' : 'Seven-skill CEFR radar chart'}
              >
                {/* Concentric Heptagon Grid Rings */}
                {radarLevels.map((lvl) => {
                  const pts = SKILL_KEYS.map((_, idx) => {
                    const p = getVertex(idx, lvl);
                    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                  }).join(' ');
                  return (
                    <polygon
                      key={lvl}
                      points={pts}
                      fill={lvl === 100 ? 'rgba(180, 140, 92, 0.04)' : 'none'}
                      stroke="rgba(138, 127, 114, 0.28)"
                      strokeWidth={lvl === 100 ? 1.1 : 0.8}
                      strokeDasharray={lvl === 50 ? '3 3' : undefined}
                    />
                  );
                })}

                {/* Axis Spokes */}
                {SKILL_KEYS.map((k, idx) => {
                  const end = getVertex(idx, 100);
                  const isSelected = activeSkill === k;
                  return (
                    <line
                      key={k}
                      x1={radarCenter}
                      y1={radarCenter}
                      x2={end.x}
                      y2={end.y}
                      stroke={isSelected ? 'rgba(180, 83, 9, 0.65)' : 'rgba(138, 127, 114, 0.25)'}
                      strokeWidth={isSelected ? 1.5 : 0.85}
                    />
                  );
                })}

                {/* Skill Data Polygon */}
                <polygon
                  points={dataPolygonPoints}
                  fill="rgba(180, 83, 9, 0.16)"
                  stroke="#B45309"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />

                {/* Interactive Vertices & Labels */}
                {SKILL_KEYS.map((k, idx) => {
                  const val = skillValues[k];
                  const pt = getVertex(idx, val);
                  const labelPt = getVertex(idx, 123);
                  const isSelected = activeSkill === k;
                  return (
                    <g
                      key={k}
                      onMouseEnter={() => setActiveSkill(k)}
                      onClick={() => setActiveSkill(k)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isSelected ? 6.5 : 4.2}
                        fill={isSelected ? '#B45309' : '#FAF9F5'}
                        stroke="#B45309"
                        strokeWidth={isSelected ? 2.5 : 2}
                      />
                      <text
                        x={labelPt.x}
                        y={labelPt.y}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        className={`text-[11px] transition-colors ${
                          isSelected ? 'fill-[#B45309] font-semibold' : 'fill-current opacity-75'
                        }`}
                      >
                        {isZh ? SKILL_LABEL_ZH[k] : SKILL_LABEL_EN[k]}
                      </text>
                    </g>
                  );
                })}

                {/* Center Overall Score */}
                <text
                  x={radarCenter}
                  y={radarCenter - 4}
                  textAnchor="middle"
                  className="fill-current text-[18px] font-semibold"
                >
                  {avgScore}
                </text>
                <text
                  x={radarCenter}
                  y={radarCenter + 12}
                  textAnchor="middle"
                  className="fill-current text-[9.5px] opacity-60"
                >
                  CEFR {cefrLevel}
                </text>
              </svg>

              {/* Selected Axis Drilldown Card */}
              <div className="w-full flex-1 space-y-2.5">
                <div className="rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--qi-ink)]">
                      {isZh ? SKILL_LABEL_ZH[activeSkill] : SKILL_LABEL_EN[activeSkill]}
                    </span>
                    <span className="rounded bg-[var(--qi-ink)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--qi-surface)] tabular-nums">
                      {skillValues[activeSkill]} · {scoreToCefrBand(skillValues[activeSkill])}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--qi-border)]">
                    <div
                      className="h-full rounded-full bg-[var(--qi-bronze)] transition-all duration-300"
                      style={{ width: `${skillValues[activeSkill]}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={launchActiveSkill}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--qi-bronze)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--qi-bronze-hover)] transition cursor-pointer"
                  >
                    <span>{isZh ? activeSkillAction.ctaZh : activeSkillAction.ctaEn}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {SKILL_KEYS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setActiveSkill(k)}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition cursor-pointer ${
                        activeSkill === k
                          ? 'border-[var(--qi-bronze)] bg-[var(--qi-surface-warm)] font-semibold text-[var(--qi-bronze)]'
                          : 'border-[var(--qi-border)] text-[var(--qi-ink-muted)] hover:border-[var(--qi-border-strong)]'
                      }`}
                    >
                      <span>{isZh ? SKILL_LABEL_ZH[k] : SKILL_LABEL_EN[k]}</span>
                      <span className="tabular-nums">{skillValues[k]}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Live Cross-Module Vocab Inbox */}
        <section className="qi-card p-5 lg:col-span-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--qi-border)] pb-3">
              <div>
                <h2 className="qh-serif text-base font-semibold text-[var(--qi-ink)]">
                  {isZh ? '跨模块实时生词箱' : 'Live Cross-Module Vocab Inbox'}
                </h2>
                <p className="mt-0.5 text-[11.5px] text-[var(--qi-ink-muted)]">
                  {isZh
                    ? '阅读图书馆 + 实时翻译捕获的生词自动汇入此处，一键试听并推入 FSRS 复习'
                    : 'Words captured from Library & Live Translation arrive here for 1-click audio & FSRS push'}
                </p>
              </div>
              {inbox.length > 0 && (
                <span className="rounded-full bg-[var(--qi-surface-warm)] border border-[var(--qi-border-strong)] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--qi-bronze)]">
                  {inbox.length}
                </span>
              )}
            </div>

            {inboxToast && (
              <div className="mt-3 rounded-lg border border-[var(--i2-success)]/35 bg-[var(--i2-success)]/10 px-3 py-1.5 text-xs text-[var(--i2-success)]">
                {inboxToast}
              </div>
            )}

            {inbox.length === 0 ? (
              <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--qi-border-strong)] bg-[var(--qi-surface-warm)]/60 px-5 py-10 text-center">
                <Inbox className="h-7 w-7 text-[var(--qi-ink-subtle)]" />
                <p className="mt-2.5 text-sm font-medium text-[var(--qi-ink)]">
                  {isZh ? '生词收件箱暂时为空' : 'Your Vocab Inbox is clear'}
                </p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--qi-ink-muted)]">
                  {isZh
                    ? '在「阅读图书馆」划词或「实时翻译」点选生词时，词汇会实时出现在这里，支持一键加入 FSRS 记忆曲线。'
                    : 'Capture any unfamiliar word in Library or Live Translation — it streams here automatically for FSRS review.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {onOpenLibrary && (
                    <button
                      type="button"
                      onClick={onOpenLibrary}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--qi-border-strong)] bg-[var(--qi-surface)] px-3 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] cursor-pointer"
                    >
                      <BookOpen className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
                      <span>{isZh ? '去阅读图书馆' : 'Open Library'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('dictionary')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--qi-border-strong)] bg-[var(--qi-surface)] px-3 text-xs font-medium text-[var(--qi-ink)] hover:border-[var(--qi-bronze)] cursor-pointer"
                  >
                    <BookMarked className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
                    <span>{isZh ? '去权威词典查词' : 'Open Dictionary'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <ul className="mt-3 max-h-[305px] space-y-2 overflow-y-auto pe-1">
                {inbox.slice(0, 12).map((item) => {
                  const isArWord = /[\u0600-\u06FF]/.test(item.word);
                  const displayWord = isArWord && !showHarakat ? stripArabicHarakat(item.word) : item.word;
                  return (
                    <li
                      key={item.id}
                      className="flex flex-col gap-2 rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            dir={isArWord ? 'rtl' : 'ltr'}
                            className={`${isArWord ? 'atelier-arabic text-lg leading-[1.7]' : 'text-sm'} font-semibold text-[var(--qi-ink)]`}
                          >
                            {displayWord}
                          </span>
                          <span className="rounded bg-[var(--qi-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--qi-ink-muted)] border border-[var(--qi-border)]">
                            {sourceBadgeLabel(item.sourceModule, isZh)}
                          </span>
                          {item.root && (
                            <span className="rounded bg-[var(--qi-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--qi-bronze)] border border-[var(--qi-bronze)]/35">
                              {isZh ? `词根 ${item.root}` : `Root ${item.root}`}
                            </span>
                          )}
                          {item.dialect && (
                            <span className="rounded bg-[var(--qi-surface)] px-1.5 py-0.5 text-[10px] text-[var(--qi-ink-muted)] border border-[var(--qi-border)]">
                              {item.dialect}
                            </span>
                          )}
                        </div>
                        {item.meaning && (
                          <p className="mt-0.5 truncate text-xs text-[var(--qi-ink-muted)]">{item.meaning}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => speakWord(item.word)}
                          aria-label={isZh ? `朗读 ${item.word}` : `Listen to ${item.word}`}
                          title={isZh ? '朗读发音' : 'Listen'}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface)] text-[var(--qi-ink-muted)] hover:border-[var(--qi-bronze)] hover:text-[var(--qi-bronze)] cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() => void handlePushToFsrs(item)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--qi-bronze)] px-2.5 text-[11px] font-medium text-white hover:bg-[var(--qi-bronze-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {savingId === item.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Layers className="h-3 w-3" />
                          )}
                          <span>{isZh ? '加入 FSRS 复习' : 'Add to FSRS'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismiss(item.id)}
                          aria-label={isZh ? '移除' : 'Dismiss'}
                          title={isZh ? '忽略' : 'Dismiss'}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--qi-border)] text-[var(--qi-ink-subtle)] hover:bg-[var(--qi-surface)] hover:text-[var(--qi-ink)] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* 3. QUICK LAUNCH STUDIO GRID */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="qh-serif text-base font-semibold text-[var(--qi-ink)]">
              {isZh ? '全场景训练工坊' : 'Flagship Learning Studios'}
            </h2>
            <p className="text-xs text-[var(--qi-ink-muted)]">
              {isZh ? '一键直达口语陪练、情景实战、跟读实验室、词根拆解与 FSRS 词卡' : 'Launch any studio directly from your Mastery Hub'}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {studioCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onNavigateTab(card.id)}
                className="group qi-card flex flex-col justify-between p-4 text-start transition hover:border-[var(--qi-bronze)] cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] text-[var(--qi-bronze)] group-hover:border-[var(--qi-bronze)] transition-colors">
                      <Icon className="h-4 w-4" />
                    </span>
                    {card.badge && (
                      <span className="rounded-full bg-[var(--qi-surface-warm)] border border-[var(--qi-bronze)]/35 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--qi-bronze)] tabular-nums">
                        {card.badge}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-[var(--qi-ink)] group-hover:text-[var(--qi-bronze)] transition-colors">
                    {card.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--qi-ink-muted)]">{card.subtitle}</p>
                </div>
                <div className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--qi-bronze)]">
                  <span>{isZh ? '立即进入' : 'Open Studio'}</span>
                  <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default LanguageMasteryDashboard;

/**
 * ONE · Noir Atelier — Language Center Editorial Mastery Sheet
 * Monocle-inspired open architectural sheet:
 *  - Open Editorial Masthead (no outer rounded card) + sculpted primary/secondary CTAs
 *  - Open 4-Column Architectural Metric Ledger separated purely by hairlines
 *  - Asymmetric 7/5 Split: Warm Champagne-Brass 7-Axis CEFR Radar + Cross-Module Vocab Ledger
 *  - Open 3-Column Hairline-Ruled Studio Index (01–06)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Layers, Loader2, Mic, Volume2, X } from 'lucide-react';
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

const TARGET_LANG_UPPER: Record<string, string> = {
  ar: 'ARABIC',
  en: 'ENGLISH',
  fr: 'FRENCH',
  es: 'SPANISH',
  ja: 'JAPANESE',
  ko: 'KOREAN',
  de: 'GERMAN',
  zh: 'CHINESE',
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
  if (sourceModule === 'library') return isZh ? '图书馆' : 'Library';
  if (sourceModule === 'interpreter') return isZh ? '实时翻译' : 'Translation';
  if (sourceModule === 'arabic-learning') return isZh ? '词典' : 'Lexicon';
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

  const speakWord = useCallback(
    (word: string) => {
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
    },
    [targetLang],
  );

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

  const studioIndex: Array<{
    num: string;
    id: HubMainTab;
    title: string;
    subtitle: string;
    meta?: string;
  }> = [
    {
      num: '01',
      id: 'arabic_live',
      title: isZh ? '实时口语陪练' : 'Live Voice Tutor',
      subtitle: isZh ? '低延迟语音对话、实时纠音与双语字幕' : 'Low-latency voice coaching & live bilingual transcript',
      meta: 'LIVE',
    },
    {
      num: '02',
      id: 'roleplay',
      title: isZh ? '情景实战 · NPC 剧场' : 'NPC Roleplay Studio',
      subtitle: isZh ? '咖啡馆、机场、面试等实景任务演练' : 'Real-life conversational missions & rescue prompts',
    },
    {
      num: '03',
      id: 'shadowing',
      title: isZh ? '跟读实验室' : 'Shadowing Lab',
      subtitle: isZh ? '逐句变速跟读、挖空精听与一键入卡' : 'Sentence shadowing, cloze listening & SRS capture',
    },
    {
      num: '04',
      id: 'roots_plan',
      title: isZh ? '词根形态台' : 'Arabic Roots Lab',
      subtitle: isZh ? '三辅音词根 جذر、词型 وزن 与标准语对照' : 'Triliteral roots, wazn patterns & MSA contrast',
    },
    {
      num: '05',
      id: 'dictionary',
      title: isZh ? '权威双解词典' : 'Authoritative Dictionary',
      subtitle: isZh ? '英美/阿语发音、CEFR 词源搭配与入箱' : 'UK/US & Arabic phonetics, CEFR levels & etymology',
    },
    {
      num: '06',
      id: 'exam',
      title: isZh ? '模拟考场中心' : 'Exam Center',
      subtitle: isZh ? '分层听说读写全真测评与能力诊断' : 'Timed proficiency mock tests & skill diagnostics',
    },
  ];

  const langEyebrow = TARGET_LANG_UPPER[targetLang] ?? targetLang.toUpperCase();

  return (
    <div className="space-y-8 atelier-ink-reveal">
      {/* 1. OPEN EDITORIAL MASTHEAD (Zero outer rounded box) */}
      <section className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 space-y-2.5">
          <div className="atelier-mono flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--accent-brass)]">
            <span>{langEyebrow}</span>
            <span className="opacity-45" aria-hidden="true">·</span>
            <span>CEFR {cefrLevel}</span>
            {isZh && (
              <>
                <span className="opacity-45" aria-hidden="true">·</span>
                <span className="tracking-[0.06em] text-[var(--ink-stone)]">{targetLangLabelZh(targetLang)}</span>
              </>
            )}
          </div>

          <h1 className="atelier-serif-zh text-[26px] sm:text-[32px] font-medium leading-[1.24] tracking-[-0.01em] text-[var(--ink-primary)]">
            {isZh
              ? combinedDue > 0
                ? `今日有 ${combinedDue} 项到期复习，保持节奏`
                : '今日复习队列清爽，开启新一轮沉浸训练'
              : combinedDue > 0
                ? `${combinedDue} reviews due today — keep your cadence`
                : 'Review queue clear — ready for focused immersion'}
          </h1>

          <p className="max-w-2xl text-[13.5px] leading-relaxed text-[var(--ink-stone)]">
            {homeData?.path?.stages?.[0]?.goal ||
              (isZh
                ? '将 FSRS 间隔记忆、AI 实时口语、词根形态拆解与跨模块生词同步收束于同一静谧案头。'
                : 'FSRS spaced repetition, live AI voice coaching, morphology analysis, and cross-module vocabulary in one calm study desk.')}
          </p>
        </div>

        {/* Sculpted Editorial CTAs */}
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateTab('flashcards')}
            className="inline-flex h-10 items-center gap-2 rounded-[4px] bg-[var(--accent-brass)] px-5 text-[13px] font-medium text-[var(--i2-on-brand)] transition-colors hover:bg-[var(--accent-brass-hover)] cursor-pointer whitespace-nowrap"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{isZh ? '开始今日复习' : 'Start Today’s Review'}</span>
            {combinedDue > 0 && (
              <span className="atelier-mono ms-0.5 text-[11px] font-semibold opacity-80">
                {combinedDue}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('arabic_live')}
            className="inline-flex h-10 items-center gap-2 rounded-[4px] border border-[var(--hairline-strong)] bg-transparent px-4 text-[13px] font-medium text-[var(--ink-primary)] transition-colors hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer whitespace-nowrap"
          >
            <Mic className="h-3.5 w-3.5 text-[var(--accent-brass)]" />
            <span>{isZh ? '进入 AI 实时口语' : 'Enter AI Live Voice'}</span>
          </button>
        </div>
      </section>

      {/* 2. OPEN 4-COLUMN ARCHITECTURAL METRIC LEDGER (Zero nested boxes) */}
      <section
        aria-label={isZh ? '核心学习指标' : 'Key study metrics'}
        className="grid grid-cols-2 md:grid-cols-4 border-y border-[var(--hairline)] divide-y md:divide-y-0 md:divide-x divide-[var(--hairline)] py-5"
      >
        <div className="py-2 md:py-0 md:pe-6">
          <div className="atelier-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-archive)]">
            {isZh ? 'FSRS 待复习' : 'FSRS DUE'}
          </div>
          <div className="atelier-serif atelier-clock-numerals mt-1.5 text-[32px] font-medium leading-none text-[var(--ink-primary)]">
            {combinedDue}
          </div>
          <div className="mt-2 text-[12px] text-[var(--ink-stone)]">
            {isZh ? `今日已练 ${reviewedToday} 张` : `${reviewedToday} reviewed today`}
          </div>
        </div>

        <div className="py-2 ps-4 md:py-0 md:px-6">
          <div className="atelier-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-archive)]">
            {isZh ? '连续打卡' : 'STREAK'}
          </div>
          <div className="atelier-serif atelier-clock-numerals mt-1.5 flex items-baseline gap-1.5 text-[32px] font-medium leading-none text-[var(--ink-primary)]">
            <span>{combinedStreak}</span>
            <span className="text-[13px] font-normal text-[var(--ink-stone)]">{isZh ? '天' : 'days'}</span>
          </div>
          <div className="mt-2 text-[12px] text-[var(--ink-stone)]">
            {isZh ? `已掌握 ${masteredCount} 词` : `${masteredCount} mastered`}
          </div>
        </div>

        <div className="pt-4 pb-1 md:py-0 md:px-6">
          <div className="atelier-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-archive)]">
            {isZh ? '累计经验 XP' : 'MASTERY XP'}
          </div>
          <div className="atelier-serif atelier-clock-numerals mt-1.5 text-[32px] font-medium leading-none text-[var(--ink-primary)]">
            {combinedXp}
          </div>
          <div className="mt-2 text-[12px] text-[var(--ink-stone)]">
            {isZh ? `完成 ${duolingo.completedUnits} 闯关单元` : `${duolingo.completedUnits} units completed`}
          </div>
        </div>

        <div className="pt-4 pb-1 ps-4 md:py-0 md:ps-6">
          <div className="atelier-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-archive)]">
            {isZh ? '跨模块生词' : 'SYNCED VOCAB'}
          </div>
          <div className="atelier-serif atelier-clock-numerals mt-1.5 text-[32px] font-medium leading-none text-[var(--ink-primary)]">
            {inbox.length}
          </div>
          <div className="mt-2 text-[12px] text-[var(--ink-stone)]">
            {isZh ? '图书馆 + 实时翻译同步' : 'Library & Translation sync'}
          </div>
        </div>
      </section>

      {/* 3. ASYMMETRIC TWO-COLUMN EDITORIAL SPLIT (7/5) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-2">
        {/* Left (7 cols): Warm Champagne-Brass 7-Axis CEFR Radar + Hairline 7-Skill Index */}
        <section className="one-quantum-card lg:col-span-7 bg-[var(--bg-elevated)]/92 backdrop-blur-md border border-[var(--hairline)] hover:border-[var(--accent-brass)]/35 rounded-[10px] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 border-b border-[var(--hairline)] pb-4">
              <div>
                <h2 className="atelier-serif-zh text-[17px] font-medium text-[var(--ink-primary)]">
                  {isZh ? '七维 CEFR 能力雷达' : '7-Axis CEFR Radar'}
                </h2>
                <p className="mt-1 text-[12px] text-[var(--ink-stone)]">
                  {loadingHome
                    ? isZh
                      ? '正在读取学习档案…'
                      : 'Reading proficiency telemetry…'
                    : hasLiveScores
                      ? isZh
                        ? `${targetLangLabelZh(targetLang)} · 实时档案评分，点选维度直达专项训练`
                        : `${targetLangLabelZh(targetLang)} · Live telemetry — select an axis to train`
                      : isZh
                        ? `${targetLangLabelZh(targetLang)} · 初始基准画像，完成分级自测后自动校准`
                        : `${targetLangLabelZh(targetLang)} · Starter baseline — take placement test to calibrate`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateIntel('placement')}
                className="shrink-0 rounded-[4px] border border-[var(--hairline-strong)] bg-transparent px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink-stone)] transition-colors hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer whitespace-nowrap"
              >
                {isZh ? '分级自测' : 'Placement'}
              </button>
            </div>

            <div className="mt-5 flex flex-col items-center gap-6 sm:flex-row sm:items-center">
              {/* SVG Warm Champagne-Brass Radar */}
              <svg
                viewBox="0 0 300 300"
                className="h-[252px] w-[252px] shrink-0 select-none"
                role="img"
                aria-label={isZh ? '七项语言能力雷达图' : 'Seven-axis CEFR radar chart'}
              >
                {/* Concentric Heptagon Rings */}
                {radarLevels.map((lvl) => {
                  const pts = SKILL_KEYS.map((_, idx) => {
                    const p = getVertex(idx, lvl);
                    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
                  }).join(' ');
                  return (
                    <polygon
                      key={lvl}
                      points={pts}
                      fill={lvl === 100 ? 'rgba(201, 164, 107, 0.03)' : 'none'}
                      stroke="var(--hairline-strong)"
                      strokeWidth={lvl === 100 ? 1 : 0.75}
                      strokeDasharray={lvl === 50 ? '2.5 3.5' : undefined}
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
                      stroke={isSelected ? '#C9A46B' : 'var(--hairline)'}
                      strokeWidth={isSelected ? 1.35 : 0.85}
                      strokeOpacity={isSelected ? 0.85 : 1}
                    />
                  );
                })}

                {/* Warm Champagne-Brass Skill Polygon */}
                <polygon
                  points={dataPolygonPoints}
                  fill="rgba(201, 164, 107, 0.18)"
                  stroke="#C9A46B"
                  strokeWidth="1.85"
                  strokeLinejoin="round"
                />

                {/* Ivory Vertex Highlights & Axis Labels */}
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
                        r={isSelected ? 5.6 : 3.6}
                        fill="#F0EAE0"
                        stroke="#C9A46B"
                        strokeWidth={isSelected ? 2.4 : 1.75}
                      />
                      <text
                        x={labelPt.x}
                        y={labelPt.y}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill={isSelected ? 'var(--accent-brass)' : 'var(--ink-stone)'}
                        className="text-[11px] transition-colors"
                        style={{ fontWeight: isSelected ? 600 : 400 }}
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
                  fill="var(--ink-primary)"
                  className="atelier-serif text-[20px] font-medium"
                >
                  {avgScore}
                </text>
                <text
                  x={radarCenter}
                  y={radarCenter + 12}
                  textAnchor="middle"
                  fill="var(--accent-brass)"
                  className="atelier-mono text-[9px] uppercase tracking-[0.14em]"
                >
                  CEFR {cefrLevel}
                </text>
              </svg>

              {/* Hairline 7-Skill Index List */}
              <div className="w-full flex-1 flex flex-col justify-between">
                <ul className="divide-y divide-[var(--hairline)] border-y border-[var(--hairline)]">
                  {SKILL_KEYS.map((k, idx) => {
                    const isSelected = activeSkill === k;
                    const val = skillValues[k];
                    return (
                      <li key={k}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveSkill(k)}
                          onClick={() => setActiveSkill(k)}
                          className={`flex w-full items-center justify-between py-2 text-left text-[12.5px] transition-colors cursor-pointer ${
                            isSelected
                              ? 'text-[var(--ink-primary)] font-medium'
                              : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <span
                              className={`atelier-mono text-[10px] ${
                                isSelected ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-archive)]'
                              }`}
                            >
                              0{idx + 1}
                            </span>
                            <span>{isZh ? SKILL_LABEL_ZH[k] : SKILL_LABEL_EN[k]}</span>
                          </span>
                          <span className="flex items-center gap-2.5">
                            <span className="hidden sm:inline-block h-[2px] w-12 bg-[var(--hairline)] overflow-hidden">
                              <span
                                className="block h-full transition-all duration-300"
                                style={{
                                  width: `${val}%`,
                                  backgroundColor: isSelected ? 'var(--accent-brass)' : 'var(--ink-archive)',
                                }}
                              />
                            </span>
                            <span
                              className={`atelier-mono text-[11.5px] tabular-nums ${
                                isSelected ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-stone)]'
                              }`}
                            >
                              {val}
                            </span>
                            <span className="atelier-mono w-6 text-right text-[10px] text-[var(--ink-archive)]">
                              {scoreToCefrBand(val)}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {/* Selected Axis Action Footer */}
                <div className="mt-4 flex items-center justify-between gap-3">
                  <div className="text-[12px] text-[var(--ink-stone)]">
                    <span className="text-[var(--ink-primary)] font-medium">
                      {isZh ? SKILL_LABEL_ZH[activeSkill] : SKILL_LABEL_EN[activeSkill]}
                    </span>
                    <span className="mx-1.5 opacity-40">·</span>
                    <span className="atelier-mono text-[11px] text-[var(--accent-brass)]">
                      {skillValues[activeSkill]} / 100
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={launchActiveSkill}
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--accent-brass)] transition-colors hover:text-[var(--accent-brass-hover)] cursor-pointer whitespace-nowrap"
                  >
                    <span>{isZh ? activeSkillAction.ctaZh : activeSkillAction.ctaEn}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right (5 cols): Cross-Module Vocab Ledger */}
        <section className="one-quantum-card lg:col-span-5 bg-[var(--bg-elevated)]/92 backdrop-blur-md border border-[var(--hairline)] hover:border-[var(--accent-brass)]/35 rounded-[10px] p-6 flex flex-col justify-between">
          <div className="flex flex-col flex-1">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] pb-4">
              <div>
                <h2 className="atelier-serif-zh text-[17px] font-medium text-[var(--ink-primary)]">
                  {isZh ? '跨模块生词账本' : 'Cross-Module Vocab Ledger'}
                </h2>
                <p className="mt-1 text-[12px] text-[var(--ink-stone)]">
                  {isZh
                    ? '来自阅读图书馆与实时翻译的生词自动汇流于此'
                    : 'Terms captured in Library & Live Translation stream here'}
                </p>
              </div>
              {inbox.length > 0 && (
                <span className="atelier-mono text-[12px] font-medium tabular-nums text-[var(--accent-brass)]">
                  {String(inbox.length).padStart(2, '0')}
                </span>
              )}
            </div>

            {inboxToast && (
              <div className="mt-3 border-b border-[var(--hairline)] pb-2.5 text-[12px] text-[var(--accent-brass)]">
                {inboxToast}
              </div>
            )}

            {inbox.length === 0 ? (
              /* Serene, Borderless Editorial Empty State (ZERO dashed boxes) */
              <div className="flex flex-1 flex-col items-start justify-center py-8">
                <div className="atelier-mono text-[10.5px] uppercase tracking-[0.16em] text-[var(--accent-brass)]">
                  00 · {isZh ? '静默待命' : 'LEDGER CLEAR'}
                </div>
                <p className="atelier-serif-zh mt-2.5 text-[19px] font-medium text-[var(--ink-primary)]">
                  {isZh ? '生词账本当前清朗' : 'No pending captures'}
                </p>
                <p className="mt-2 max-w-sm text-[12.5px] leading-relaxed text-[var(--ink-stone)]">
                  {isZh
                    ? '在阅读图书馆划词或实时翻译点选生词后，词条会安静列于此处，支持一键试听并写入 FSRS 间隔曲线。'
                    : 'Highlight words in the Digital Library or Live Translation — they will appear here ready for audio playback and 1-tap FSRS scheduling.'}
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-5 border-t border-[var(--hairline)] pt-4 w-full">
                  {onOpenLibrary && (
                    <button
                      type="button"
                      onClick={onOpenLibrary}
                      className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent-brass)] transition-colors hover:text-[var(--accent-brass-hover)] cursor-pointer"
                    >
                      <span>{isZh ? '前往阅读图书馆' : 'Open Library'}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('dictionary')}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--ink-stone)] transition-colors hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    <span>{isZh ? '打开权威词典' : 'Open Dictionary'}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <ul className="mt-1 max-h-[320px] divide-y divide-[var(--hairline)] overflow-y-auto pe-1">
                {inbox.slice(0, 12).map((item) => {
                  const isArWord = /[\u0600-\u06FF]/.test(item.word);
                  const displayWord = isArWord && !showHarakat ? stripArabicHarakat(item.word) : item.word;
                  return (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-3 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span
                            dir={isArWord ? 'rtl' : 'ltr'}
                            className={`${
                              isArWord ? 'atelier-arabic text-[18px] leading-[1.65]' : 'text-[14px]'
                            } font-medium text-[var(--ink-primary)]`}
                          >
                            {displayWord}
                          </span>
                          <span className="atelier-mono text-[10px] uppercase text-[var(--ink-archive)]">
                            {sourceBadgeLabel(item.sourceModule, isZh)}
                          </span>
                          {item.root && (
                            <span className="text-[11px] text-[var(--accent-brass)]">
                              {isZh ? `词根 ${item.root}` : `Root ${item.root}`}
                            </span>
                          )}
                        </div>
                        {item.meaning && (
                          <p className="mt-0.5 truncate text-[12px] text-[var(--ink-stone)]">{item.meaning}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                        <button
                          type="button"
                          onClick={() => speakWord(item.word)}
                          aria-label={isZh ? `朗读 ${item.word}` : `Listen to ${item.word}`}
                          title={isZh ? '朗读发音' : 'Listen'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[var(--hairline)] text-[var(--ink-stone)] transition-colors hover:border-[var(--accent-brass)] hover:text-[var(--accent-brass)] cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() => void handlePushToFsrs(item)}
                          className="inline-flex h-7 items-center gap-1 rounded-[4px] bg-[var(--accent-brass)] px-2.5 text-[11px] font-medium text-[var(--i2-on-brand)] transition-colors hover:bg-[var(--accent-brass-hover)] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {savingId === item.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Layers className="h-3 w-3" />
                          )}
                          <span>{isZh ? '入卡' : 'FSRS'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDismiss(item.id)}
                          aria-label={isZh ? '移除' : 'Dismiss'}
                          title={isZh ? '忽略' : 'Dismiss'}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--ink-archive)] transition-colors hover:text-[var(--ink-primary)] cursor-pointer"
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

      {/* 4. OPEN 3-COLUMN HAIRLINE-RULED STUDIO INDEX (01–06) */}
      <section className="pt-2">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h2 className="atelier-serif-zh text-[17px] font-medium text-[var(--ink-primary)]">
              {isZh ? '工坊索引' : 'Studio Index'}
            </h2>
            <span className="atelier-mono text-[10.5px] uppercase tracking-[0.14em] text-[var(--ink-archive)]">
              01 — 06
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('intel')}
            className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-stone)] transition-colors hover:text-[var(--accent-brass)] cursor-pointer"
          >
            <span>{isZh ? '深度学习台（11 专项）' : 'Study Desk (11 Modules)'}</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 border-t border-[var(--hairline)]">
          {studioIndex.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigateTab(item.id)}
              className="group flex items-start justify-between gap-4 border-b border-[var(--hairline)] py-4 text-start transition-colors cursor-pointer"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <span className="atelier-mono pt-0.5 text-[11px] font-medium text-[var(--accent-brass)]">
                  {item.num}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="atelier-serif-zh text-[15px] font-medium text-[var(--ink-primary)] transition-colors group-hover:text-[var(--accent-brass)]">
                      {item.title}
                    </h3>
                    {item.meta && (
                      <span className="inline-flex items-center gap-1 atelier-mono text-[9.5px] uppercase tracking-[0.14em] text-[var(--accent-vermilion)]">
                        <span className="atelier-vermilion-dot is-active" />
                        {item.meta}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-[var(--ink-stone)]">
                    {item.subtitle}
                  </p>
                </div>
              </div>
              <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-archive)] transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent-brass)]" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};

export default LanguageMasteryDashboard;

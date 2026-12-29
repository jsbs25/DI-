/**
 * ONE-ULI · 极简通透实时同传舞台 (Modern Spacious Dual-Track Translation Stage)
 *
 * Redesigned from first principles for visual clarity and ONE-ULI capability alignment:
 * - Zero cluttered chrome or awkward wrapping mastheads.
 * - Calm, centered empty-state studio with interactive mic ring, direct quick-translate input,
 *   Arabic dialect selector, and 1-click Jordanian/MSA showcase prompts.
 * - Crisp editorial bilingual cards with automatic ONE-ULI dialect badges, inline MSA parallel
 *   track for Jordanian/Levantine speech, USIR negation/ambiguity pills, and 1-click Root/G2P anatomy.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookmarkPlus,
  Cpu,
  Loader2,
  Mic,
  Send,
  Sparkles,
  Star,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import type { UliAnalyzeArabicResponse } from '../../../services/uli/client.ts';
import {
  ClickableSubtitleWords,
  WordInspectPopover,
  type WordInspectSavePayload,
  type WordInspectTarget,
} from './WordInspectPopover.tsx';
import {
  GLOBAL_LANGUAGES,
  TARGET_LANGUAGES,
  findLangLabel,
  formatMmSs,
  hasArabicScript,
  isRtlCode,
  type ClassroomSubMode,
  type DualTrackLayout,
  type SovereignCoreMode,
  type SpeakerRoleKey,
  type StitchedParagraph,
  type VerifiedCitationEntry,
} from './types.ts';

export interface ContinuousDualTrackStageProps {
  lang?: Language;
  coreMode: SovereignCoreMode;
  classroomSubMode: ClassroomSubMode;
  onChangeClassroomSubMode: (sub: ClassroomSubMode) => void;
  topicHint: string;
  onChangeTopicHint: (val: string) => void;
  activeSpeakerRole: SpeakerRoleKey;
  onSelectActiveRole: (role: SpeakerRoleKey) => void;
  paragraphs: StitchedParagraph[];
  layout: DualTrackLayout;
  sourceLang: string;
  targetLang: string;
  onChangeSourceLang?: (lang: string) => void;
  onChangeTargetLang?: (lang: string) => void;
  onSwapLanguages?: () => void;
  arabicDialect?: 'msa' | 'jordanian' | 'levantine';
  onChangeArabicDialect?: (d: 'msa' | 'jordanian' | 'levantine') => void;
  showMsaParallel?: boolean;
  onToggleMsaParallel?: () => void;
  uliAnalysisByParaId?: Record<string, UliAnalyzeArabicResponse>;
  onInspectParagraphUli?: (para: StitchedParagraph) => void;
  onQuickTranslateText?: (text: string) => Promise<void> | void;
  onStartRecording?: () => void;
  textBusy?: boolean;
  audioLevel?: number;
  citations: VerifiedCitationEntry[];
  highlightedParagraphId: string | null;
  statusMessage?: string;
  isRecording: boolean;
  onSelectCitation: (citationId: string) => void;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onSaveWord?: (payload: WordInspectSavePayload) => void;
  onSpeakWord?: (word: string, language: string) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onToggleParagraphRole?: (para: StitchedParagraph) => void;
}

const SUPERSCRIPT_DIGITS = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];

const DIALECT_TAG_ZH: Record<string, string> = {
  'ar-MSA': '标准阿语 MSA',
  'ar-JO-urban': '约旦城市口语',
  'ar-JO-rural': '约旦乡村口语',
  'ar-PS': '巴勒斯坦口语',
  'ar-LEV': '黎凡特口语',
  'ar-SY': '叙利亚方言',
  'ar-LB': '黎巴嫩方言',
  'ar-EG': '埃及方言',
  'ar-GULF': '海湾方言',
  mixed: '多语混说',
};

const HERO_SAMPLES: Array<{ label: string; text: string }> = [
  {
    label: '约旦课堂口语',
    text: 'هسا بدنا نبلش بالدرس، ركزوا معي عشان هيك رح نفهم الجذر بالزبط.',
  },
  {
    label: '环缀否定 ما...ش',
    text: 'أنا ما فهمتش المثال الثاني والموضوع لسا مش واضح.',
  },
  {
    label: '条件双重否定',
    text: 'إذا درست منيح، ما فش إشي مستحيل في تعلم العربية.',
  },
];

function toSuperscriptNum(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUPERSCRIPT_DIGITS[Number(ch)] || ch)
    .join('');
}

interface TextSegmentWithCitation {
  text: string;
  citationsAfter: Array<{ id: string; index: number; title: string; location: string }>;
}

function injectInlineCitations(
  text: string,
  paraCitations: Array<{ id: string; index: number; matchedPhrase: string; bookTitle: string; locationDetail: string }>,
): TextSegmentWithCitation[] {
  if (!text) return [];
  if (!paraCitations.length) {
    return [{ text, citationsAfter: [] }];
  }

  const placements: Array<{ offset: number; citation: { id: string; index: number; title: string; location: string } }> = [];
  const trailing: Array<{ id: string; index: number; title: string; location: string }> = [];

  for (const c of paraCitations) {
    const meta = {
      id: c.id,
      index: c.index,
      title: c.bookTitle,
      location: c.locationDetail,
    };
    const phrase = (c.matchedPhrase || '').trim();
    if (phrase.length >= 2) {
      const idx = text.toLowerCase().indexOf(phrase.toLowerCase());
      if (idx >= 0) {
        placements.push({ offset: idx + phrase.length, citation: meta });
        continue;
      }
    }
    trailing.push(meta);
  }

  if (placements.length === 0) {
    return [{ text, citationsAfter: trailing }];
  }

  placements.sort((a, b) => a.offset - b.offset);
  const segments: TextSegmentWithCitation[] = [];
  let cursor = 0;

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (p.offset > cursor) {
      const grouped = [p.citation];
      while (i + 1 < placements.length && placements[i + 1].offset === p.offset) {
        i++;
        grouped.push(placements[i].citation);
      }
      segments.push({
        text: text.slice(cursor, p.offset),
        citationsAfter: grouped,
      });
      cursor = p.offset;
    } else if (segments.length > 0) {
      segments[segments.length - 1].citationsAfter.push(p.citation);
    }
  }

  if (cursor < text.length) {
    segments.push({
      text: text.slice(cursor),
      citationsAfter: trailing,
    });
  } else if (trailing.length > 0 && segments.length > 0) {
    segments[segments.length - 1].citationsAfter.push(...trailing);
  }

  return segments;
}

export const ContinuousDualTrackStage: React.FC<ContinuousDualTrackStageProps> = ({
  lang = 'zh',
  coreMode,
  classroomSubMode,
  onChangeClassroomSubMode,
  topicHint,
  onChangeTopicHint,
  activeSpeakerRole,
  onSelectActiveRole,
  paragraphs,
  layout,
  sourceLang,
  targetLang,
  onChangeSourceLang,
  onChangeTargetLang,
  onSwapLanguages,
  arabicDialect = 'jordanian',
  onChangeArabicDialect,
  showMsaParallel = true,
  onToggleMsaParallel,
  uliAnalysisByParaId = {},
  onInspectParagraphUli,
  onQuickTranslateText,
  onStartRecording,
  textBusy = false,
  audioLevel = 0,
  citations,
  highlightedParagraphId,
  statusMessage,
  isRecording,
  onSelectCitation,
  onSpeakParagraph,
  onCaptureVocab,
  onSaveWord,
  onSpeakWord,
  onBookmarkParagraph,
  onToggleParagraphRole,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const paraRefs = useRef<Map<string, HTMLElement>>(new Map());
  const userScrolledUpRef = useRef<boolean>(false);
  const [heroInput, setHeroInput] = useState('');
  const [inspectTarget, setInspectTarget] = useState<WordInspectTarget | null>(null);

  const citationsByParagraph = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; index: number; matchedPhrase: string; bookTitle: string; locationDetail: string }>
    >();
    citations.forEach((c, idx) => {
      const list = map.get(c.paragraphId) || [];
      list.push({
        id: c.id,
        index: c.index ?? idx + 1,
        matchedPhrase: c.matchedPhrase,
        bookTitle: c.bookTitle,
        locationDetail: c.locationDetail,
      });
      map.set(c.paragraphId, list);
    });
    return map;
  }, [citations]);

  useEffect(() => {
    if (!highlightedParagraphId) return;
    const node = paraRefs.current.get(highlightedParagraphId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedParagraphId]);

  const prevParaCountRef = useRef<number>(paragraphs.length);
  const contentListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlightedParagraphId) return;
    const el = scrollContainerRef.current;
    if (paragraphs.length > prevParaCountRef.current) {
      userScrolledUpRef.current = false;
    }
    prevParaCountRef.current = paragraphs.length;
    if (!el || userScrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [
    paragraphs.length,
    paragraphs[paragraphs.length - 1]?.translatedText.length,
    paragraphs[paragraphs.length - 1]?.draftTranslatedStable,
    paragraphs[paragraphs.length - 1]?.draftTranslatedTail,
    paragraphs[paragraphs.length - 1]?.draftSourceTail,
    highlightedParagraphId,
  ]);

  useEffect(() => {
    const listEl = contentListRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const el = scrollContainerRef.current;
      if (el && !userScrolledUpRef.current && !highlightedParagraphId) {
        el.scrollTop = el.scrollHeight;
      }
    });
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [highlightedParagraphId, paragraphs.length > 0]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distFromBottom > 300;
  };

  const handleHeroSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = heroInput.trim();
    if (!t || textBusy || !onQuickTranslateText) return;
    setHeroInput('');
    await onQuickTranslateText(t);
  };

  const renderTranslatedContent = (para: StitchedParagraph) => {
    const paraCits = citationsByParagraph.get(para.id) || [];
    const chunks = injectInlineCitations(para.translatedText, paraCits);
    const hasDraft = Boolean(para.isLiveStreaming && (para.draftTranslatedStable || para.draftTranslatedTail));
    const fullSource = [para.sourceText, para.draftSourceTail].filter(Boolean).join(' ');
    const fullTranslated = [para.translatedText, para.draftTranslatedStable, para.draftTranslatedTail]
      .filter(Boolean)
      .join('');

    return (
      <>
        {chunks.map((chunk, ci) => (
          <React.Fragment key={ci}>
            <ClickableSubtitleWords
              text={chunk.text}
              language={para.targetLanguage}
              contextSentence={fullTranslated}
              translationHint={fullSource}
              sourceId={para.id}
              onWordClick={setInspectTarget}
            />
            {chunk.citationsAfter.map((cit) => (
              <sup key={cit.id} className="inline-block ml-0.5 align-super">
                <button
                  type="button"
                  onClick={() => onSelectCitation(cit.id)}
                  title={`[${cit.index}] ${cit.title} · ${cit.location}`}
                  aria-label={`查看参考溯源 ${cit.index}：${cit.title}`}
                  className="text-[11px] font-semibold text-[var(--nh-signal)] hover:underline px-0.5 rounded transition-colors cursor-pointer"
                >
                  {toSuperscriptNum(cit.index)}
                </button>
              </sup>
            ))}
          </React.Fragment>
        ))}

        {hasDraft ? (
          <>
            {para.translatedText ? ' ' : ''}
            {para.draftTranslatedStable && (
              <ClickableSubtitleWords
                text={para.draftTranslatedStable}
                language={para.targetLanguage}
                contextSentence={fullTranslated}
                translationHint={fullSource}
                sourceId={para.id}
                onWordClick={setInspectTarget}
                className="text-[var(--nh-ink)]"
              />
            )}
            {para.draftTranslatedTail && (
              <span className="text-[var(--nh-ink-subtle)] font-normal transition-colors duration-200">
                {para.draftTranslatedTail}
              </span>
            )}
            <span
              aria-hidden="true"
              className="inline-block w-[2px] h-[0.95em] ml-1 align-middle bg-[var(--nh-signal)]/75 animate-pulse"
            />
          </>
        ) : para.isLiveStreaming && para.draftSourceTail ? (
          <>
            {para.translatedText ? ' ' : ''}
            <span className="text-[var(--nh-ink-subtle)] font-normal text-[0.9em]">正在语义译出…</span>
            <span
              aria-hidden="true"
              className="inline-block w-[2px] h-[0.95em] ml-1 align-middle bg-[var(--nh-signal)]/75 animate-pulse"
            />
          </>
        ) : null}
      </>
    );
  };

  const renderSourceContent = (para: StitchedParagraph) => {
    const fullSource = [para.sourceText, para.draftSourceTail].filter(Boolean).join(' ');
    const fullTranslated = [para.translatedText, para.draftTranslatedStable, para.draftTranslatedTail]
      .filter(Boolean)
      .join('');
    return (
      <>
        {para.sourceText && (
          <ClickableSubtitleWords
            text={para.sourceText}
            language={para.sourceLanguage}
            contextSentence={fullSource}
            translationHint={fullTranslated}
            sourceId={para.id}
            onWordClick={setInspectTarget}
          />
        )}
        {para.isLiveStreaming && para.draftSourceTail && (
          <span className="text-[var(--nh-ink-subtle)] transition-colors duration-200">
            {para.sourceText ? ' ' : ''}
            {para.draftSourceTail}
          </span>
        )}
      </>
    );
  };

  const renderUliBadgesAndMsa = (para: StitchedParagraph) => {
    const uli = uliAnalysisByParaId[para.id];
    if (!uli) return null;
    const dialectLabel = DIALECT_TAG_ZH[uli.usir.detectedDialect];
    const hasMsaDiff = showMsaParallel && uli.msaContrastive.changed && uli.msaContrastive.msaNormalizedText;
    const hasUnc = uli.usir.uncertaintyMarkers.length > 0;
    const isDoubleNeg = uli.usir.negation.isDoubleNegation;
    const isNeg = !isDoubleNeg && uli.usir.negation.effectivePolarity === 'negative';

    return (
      <div className="mt-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {dialectLabel && (
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
              {dialectLabel}
            </span>
          )}
          {isDoubleNeg && (
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20">
              双重否定已保真
            </span>
          )}
          {isNeg && (
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
              否定极性锁定
            </span>
          )}
          {hasUnc && (
            <button
              type="button"
              onClick={() => onInspectParagraphUli?.(para)}
              className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25 inline-flex items-center gap-1 hover:opacity-85 cursor-pointer"
            >
              <AlertTriangle className="w-3 h-3" />
              词义歧义提示
            </button>
          )}
          {uli.usir.arabicMorphology.length > 0 && onInspectParagraphUli && (
            <button
              type="button"
              onClick={() => onInspectParagraphUli(para)}
              className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] border border-[var(--nh-signal-border)] inline-flex items-center gap-1 hover:opacity-85 cursor-pointer"
            >
              <Cpu className="w-3 h-3" />
              词根与形态解剖 ({uli.usir.arabicMorphology.length})
            </button>
          )}
        </div>

        {hasMsaDiff && (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-3.5 py-2 flex flex-col gap-0.5">
            <span className="text-[10px] font-semibold tracking-wide text-emerald-700 dark:text-emerald-300">
              标准阿拉伯语对照 (MSA)
            </span>
            <p
              dir="rtl"
              className="font-[Amiri,Noto_Naskh_Arabic,serif] text-[16.5px] leading-[1.85] text-[var(--nh-ink)] text-right"
            >
              {uli.msaContrastive.msaNormalizedText}
            </p>
          </div>
        )}
      </div>
    );
  };

  const orbScale = isRecording ? 1 + Math.min(0.28, audioLevel * 1.4) : 1;

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--nh-canvas)] overflow-hidden">
      {/* Slim Classroom Context Strip (only in classroom/meeting mode) */}
      {coreMode === 'classroom' && (
        <div className="px-4 sm:px-6 py-2 border-b border-[var(--nh-border)] bg-[var(--nh-surface)]/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1 max-w-2xl">
            <div className="inline-flex items-center p-0.5 rounded-full border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] shrink-0">
              <button
                type="button"
                onClick={() => onChangeClassroomSubMode('classroom')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  classroomSubMode === 'classroom'
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)] shadow-xs'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                大学课堂
              </button>
              <button
                type="button"
                onClick={() => onChangeClassroomSubMode('meeting')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  classroomSubMode === 'meeting'
                    ? 'bg-[var(--nh-surface)] text-[var(--nh-ink)] shadow-xs'
                    : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                商务会议
              </button>
            </div>

            <input
              type="text"
              value={topicHint}
              onChange={(e) => onChangeTopicHint(e.target.value)}
              placeholder={
                classroomSubMode === 'classroom'
                  ? '课程主题（如：约旦大学阿语形态学 · 自动对齐术语与词根）'
                  : '会议议题（自动提炼结论与行动项）'
              }
              className="flex-1 min-w-[140px] px-3.5 py-1.5 text-xs rounded-full border border-[var(--nh-border)] bg-[var(--nh-surface-muted)] text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] focus:border-[var(--nh-signal)] focus:bg-[var(--nh-surface)] outline-none"
            />
          </div>

          <div className="flex items-center gap-1 text-xs shrink-0">
            {(classroomSubMode === 'classroom'
              ? ([
                  { key: 'teacher' as SpeakerRoleKey, label: '主讲老师' },
                  { key: 'student' as SpeakerRoleKey, label: '学生提问' },
                ] as const)
              : ([
                  { key: 'host' as SpeakerRoleKey, label: '会议主讲' },
                  { key: 'participant' as SpeakerRoleKey, label: '参会发言' },
                ] as const)
            ).map((role) => (
              <button
                key={role.key}
                type="button"
                onClick={() => onSelectActiveRole(role.key)}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  activeSpeakerRole === role.key
                    ? 'bg-[var(--nh-signal)] text-white'
                    : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)]'
                }`}
              >
                {role.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Subtle Live Banner (only when statusMessage is active during existing session) */}
      {statusMessage && paragraphs.length > 0 && (
        <div className="px-4 sm:px-8 py-1.5 border-b border-[var(--nh-border)]/70 bg-[var(--nh-signal-soft)] text-[11.5px] text-[var(--nh-signal)] shrink-0 text-center truncate">
          {statusMessage}
        </div>
      )}

      {/* Main Scrollable Editorial Translation Canvas */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto select-text"
      >
        {paragraphs.length === 0 ? (
          /* ==================== CLEAN, CALM, SPACIOUS HERO CANVAS ==================== */
          <div className="min-h-full flex flex-col items-center justify-center px-4 sm:px-8 py-10 sm:py-14">
            <div className="w-full max-w-2xl flex flex-col items-center text-center space-y-6">
              {/* Interactive Listening Halo Orb */}
              <button
                type="button"
                onClick={onStartRecording}
                aria-label={isRecording ? '正在实时收音' : '点击开始实时同传'}
                className="relative group w-20 h-20 rounded-full flex items-center justify-center cursor-pointer focus:outline-none"
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-[var(--nh-signal)]/12 transition-transform duration-200 group-hover:scale-110"
                  style={{ transform: `scale(${orbScale})` }}
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-2 rounded-full bg-[var(--nh-signal)]/16"
                />
                <span className="relative w-12 h-12 rounded-full bg-[var(--nh-signal)] text-white shadow-[0_8px_24px_rgba(0,113,227,0.32)] flex items-center justify-center transition-transform group-hover:scale-105 group-active:scale-95">
                  <Mic className="w-5 h-5" />
                </span>
              </button>

              {/* Calm Editorial Title */}
              <div className="space-y-2">
                <h1 className="text-[26px] sm:text-[32px] font-semibold tracking-tight text-[var(--nh-ink)] leading-tight">
                  {coreMode === 'classroom' ? '课堂同传 · 实时成稿' : '开口即译，边听边懂'}
                </h1>
                <p className="text-sm text-[var(--nh-ink-muted)] max-w-lg mx-auto leading-relaxed">
                  ONE-ULI 语言智能内核实时驱动 · 约旦/黎凡特口语自动对照标准阿语（MSA）、词根语义解析与低闪烁稳定字幕
                </p>
              </div>

              {/* Clean Language & Arabic Dialect Inline Controls */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {onChangeSourceLang && onChangeTargetLang && (
                  <div className="inline-flex items-center gap-1 p-1 rounded-full border border-[var(--nh-border)] bg-[var(--nh-surface)] shadow-xs">
                    <select
                      aria-label="源语言"
                      value={sourceLang}
                      onChange={(e) => onChangeSourceLang(e.target.value)}
                      className="h-8 pl-3 pr-2 rounded-full bg-transparent text-xs font-medium text-[var(--nh-ink)] outline-none cursor-pointer"
                    >
                      {GLOBAL_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.zh}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={onSwapLanguages}
                      aria-label="互换语言"
                      className="w-7 h-7 rounded-full hover:bg-[var(--nh-surface-muted)] inline-flex items-center justify-center text-[var(--nh-ink-muted)] cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                    <select
                      aria-label="目标语言"
                      value={targetLang}
                      onChange={(e) => onChangeTargetLang(e.target.value)}
                      className="h-8 pl-2 pr-3 rounded-full bg-transparent text-xs font-medium text-[var(--nh-ink)] outline-none cursor-pointer"
                    >
                      {TARGET_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.zh}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {onChangeArabicDialect && (
                  <div className="inline-flex items-center gap-0.5 p-1 rounded-full border border-[var(--nh-border)] bg-[var(--nh-surface)] shadow-xs">
                    {(
                      [
                        { id: 'jordanian', label: '约旦口语' },
                        { id: 'levantine', label: '黎凡特' },
                        { id: 'msa', label: '标准阿语' },
                      ] as const
                    ).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => onChangeArabicDialect(d.id)}
                        className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                          arabicDialect === d.id
                            ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] font-semibold'
                            : 'text-[var(--nh-ink-muted)] hover:text-[var(--nh-ink)]'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                )}

                {onToggleMsaParallel && (
                  <button
                    type="button"
                    onClick={onToggleMsaParallel}
                    className={`h-9 px-3 rounded-full border text-[11.5px] font-medium transition-colors cursor-pointer ${
                      showMsaParallel
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)]'
                    }`}
                  >
                    MSA 对照 {showMsaParallel ? '开' : '关'}
                  </button>
                )}
              </div>

              {/* Clean Direct Type/Paste Bar right on the Stage */}
              {onQuickTranslateText && (
                <form
                  onSubmit={handleHeroSubmit}
                  className="w-full max-w-xl rounded-2xl border border-[var(--nh-border-strong)] bg-[var(--nh-surface)] shadow-[0_6px_24px_rgba(0,0,0,0.04)] p-1.5 flex items-center gap-2 focus-within:border-[var(--nh-signal)] transition-colors"
                >
                  <input
                    type="text"
                    value={heroInput}
                    onChange={(e) => setHeroInput(e.target.value)}
                    dir={hasArabicScript(heroInput) ? 'rtl' : 'ltr'}
                    placeholder="直接输入或粘贴任意中/阿/英句子，立即体验实时语义翻译与阿语词根对照…"
                    className="flex-1 min-w-0 bg-transparent px-3.5 py-2 text-sm text-[var(--nh-ink)] placeholder:text-[var(--nh-ink-subtle)] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={textBusy || !heroInput.trim()}
                    className="h-9 px-4 rounded-xl bg-[var(--nh-signal)] hover:bg-[var(--nh-signal-strong)] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0 transition-colors"
                  >
                    {textBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>翻译</span>
                  </button>
                </form>
              )}

              {/* Subtle 1-Click Showcase Chips */}
              {onQuickTranslateText && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="text-[11px] text-[var(--nh-ink-subtle)]">快速体验：</span>
                  {HERO_SAMPLES.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      disabled={textBusy}
                      onClick={() => void onQuickTranslateText(s.text)}
                      className="px-3 py-1 rounded-full text-xs text-[var(--nh-ink-muted)] bg-[var(--nh-surface)] border border-[var(--nh-border)] hover:border-[var(--nh-signal-border)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer disabled:opacity-45"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}

              {statusMessage && (
                <p className="text-xs font-medium text-[var(--nh-signal)]">{statusMessage}</p>
              )}
            </div>
          </div>
        ) : (
          /* ==================== CLEAN, SPACIOUS LIVE TRANSLATION STREAM ==================== */
          <div ref={contentListRef} className="max-w-5xl mx-auto px-4 sm:px-8 pt-5 space-y-3.5">
            {/* Compact Non-Wrapping Info Strip */}
            <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-[var(--nh-ink-subtle)]">
              <div className="flex items-center gap-2 min-w-0 truncate">
                <span className="font-medium text-[var(--nh-ink-muted)] truncate">
                  {findLangLabel(sourceLang)} → {findLangLabel(targetLang)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums shrink-0">{paragraphs.length} 段</span>
              </div>
              {onToggleMsaParallel && (
                <button
                  type="button"
                  onClick={onToggleMsaParallel}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer shrink-0 ${
                    showMsaParallel
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink-muted)]'
                  }`}
                >
                  阿语 MSA 对照 {showMsaParallel ? '已开' : '已关'}
                </button>
              )}
            </div>

            {paragraphs.map((para) => {
              const isHighlighted = highlightedParagraphId === para.id;
              const srcRtl = isRtlCode(para.sourceLanguage) || hasArabicScript(para.sourceText || para.draftSourceTail || '');
              const tgtRtl = isRtlCode(para.targetLanguage) || hasArabicScript(para.translatedText || para.draftTranslatedTail || '');

              return (
                <article
                  key={para.id}
                  ref={(el) => {
                    if (el) paraRefs.current.set(para.id, el);
                    else paraRefs.current.delete(para.id);
                  }}
                  className={`group rounded-2xl border transition-all duration-200 ${
                    isHighlighted
                      ? 'border-[var(--nh-signal)] bg-[var(--nh-signal-soft)] shadow-sm'
                      : para.isLiveStreaming
                        ? 'border-[var(--nh-signal-border)] bg-[var(--nh-surface)] shadow-xs'
                        : 'border-[var(--nh-border)] bg-[var(--nh-surface)] hover:border-[var(--nh-border-strong)]'
                  }`}
                >
                  {/* Clean Meta Header */}
                  <div className="px-4 sm:px-6 pt-3.5 pb-2 flex items-center justify-between gap-2 text-[11px] text-[var(--nh-ink-subtle)]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono tabular-nums">{formatMmSs(para.startMs)}</span>
                      <span aria-hidden="true">·</span>
                      {coreMode === 'classroom' && onToggleParagraphRole ? (
                        <button
                          type="button"
                          onClick={() => onToggleParagraphRole(para)}
                          className="font-medium text-[var(--nh-ink-muted)] hover:text-[var(--nh-signal)] cursor-pointer truncate"
                        >
                          {para.speakerLabel}
                        </button>
                      ) : (
                        <span className="font-medium text-[var(--nh-ink-muted)] truncate">{para.speakerLabel}</span>
                      )}
                      {para.isLiveStreaming ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--nh-signal-soft)] text-[var(--nh-signal)]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--nh-signal)] animate-pulse" />
                          实时译出中
                        </span>
                      ) : para.bookmarkKind === 'highlight' ? (
                        <span className="inline-flex items-center gap-1 text-[var(--nh-signal)] font-medium">
                          <Sparkles className="w-3 h-3" /> 重点
                        </span>
                      ) : null}
                    </div>

                    {!para.isLiveStreaming && (
                      <div className="flex items-center gap-0.5 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
                        {onInspectParagraphUli && (
                          <button
                            type="button"
                            onClick={() => onInspectParagraphUli(para)}
                            title="查看 ONE-ULI 语义与词根解剖"
                            className="px-2 py-1 rounded-lg text-[11px] font-medium text-[var(--nh-signal)] hover:bg-[var(--nh-signal-soft)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Cpu className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">语义解剖</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSpeakParagraph(para)}
                          aria-label="朗读译文"
                          title="朗读译文"
                          className="p-1.5 rounded-lg text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onCaptureVocab(para)}
                          aria-label="收藏生词"
                          title="收入语言中心词库"
                          className="p-1.5 rounded-lg text-[var(--nh-ink-subtle)] hover:text-[var(--nh-signal)] hover:bg-[var(--nh-surface-muted)] cursor-pointer"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onBookmarkParagraph(para, 'highlight')}
                          aria-label="标记重点"
                          title="标记重点"
                          className={`p-1.5 rounded-lg hover:bg-[var(--nh-surface-muted)] cursor-pointer ${
                            para.bookmarkKind === 'highlight'
                              ? 'text-[var(--nh-signal)]'
                              : 'text-[var(--nh-ink-subtle)] hover:text-[var(--nh-ink)]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Editorial Content Body (Side-by-Side or Stacked Arabic-First) */}
                  {layout === 'side_by_side' ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x divide-[var(--nh-border)]/70 px-4 sm:px-6 pb-4">
                      <div className="md:pr-6 pb-3 md:pb-0">
                        <p
                          dir={srcRtl ? 'rtl' : 'ltr'}
                          className={`text-[15px] leading-[1.85] text-[var(--nh-ink-muted)] whitespace-pre-wrap break-words ${
                            srcRtl ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[19px] leading-[2.05] text-right' : ''
                          }`}
                        >
                          {renderSourceContent(para)}
                        </p>
                        {renderUliBadgesAndMsa(para)}
                      </div>
                      <div className="md:pl-6 pt-3 md:pt-0 border-t md:border-t-0 border-[var(--nh-border)]/60">
                        <p
                          dir={tgtRtl ? 'rtl' : 'ltr'}
                          className={`text-[17.5px] sm:text-[19px] font-medium leading-[1.8] tracking-[-0.005em] text-[var(--nh-ink)] whitespace-pre-wrap break-words ${
                            tgtRtl ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[21px] leading-[2.05] text-right' : ''
                          }`}
                        >
                          {renderTranslatedContent(para)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="px-4 sm:px-6 pb-4 space-y-2.5">
                      <p
                        dir={srcRtl ? 'rtl' : 'ltr'}
                        className={`text-[15.5px] leading-[1.88] text-[var(--nh-ink-muted)] whitespace-pre-wrap break-words ${
                          srcRtl ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[21px] leading-[2.08] text-right' : ''
                        }`}
                      >
                        {renderSourceContent(para)}
                      </p>
                      {renderUliBadgesAndMsa(para)}
                      <p
                        dir={tgtRtl ? 'rtl' : 'ltr'}
                        className={`pt-2 border-t border-[var(--nh-border)]/60 text-[18px] sm:text-[20px] font-medium leading-[1.82] text-[var(--nh-ink)] whitespace-pre-wrap break-words ${
                          tgtRtl ? 'font-[Amiri,Noto_Naskh_Arabic,serif] text-[22px] leading-[2.05] text-right' : ''
                        }`}
                      >
                        {renderTranslatedContent(para)}
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
            <div className="h-[220px] sm:h-[240px] shrink-0" aria-hidden="true" />
          </div>
        )}
      </div>

      {/* Word-Level Tap-to-Inspect Popover */}
      <WordInspectPopover
        target={inspectTarget}
        lang={lang}
        onClose={() => setInspectTarget(null)}
        onSpeakWord={onSpeakWord}
        onSaveWord={(payload) => {
          if (onSaveWord) {
            onSaveWord(payload);
            return;
          }
          onCaptureVocab({
            id: payload.sourceId || `word_${Date.now()}`,
            segmentIds: [],
            speakerId: 'spk_a',
            speakerLabel: '',
            speakerRole: 'self',
            sourceLanguage: payload.language,
            targetLanguage: targetLang,
            sourceText: payload.word,
            translatedText: payload.meaning || payload.context || '',
            startMs: 0,
            endMs: 0,
            isLiveStreaming: false,
          });
        }}
      />
    </div>
  );
};

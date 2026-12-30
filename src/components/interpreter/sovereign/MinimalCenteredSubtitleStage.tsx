import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Keyboard,
  Volume2,
} from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { formatMmSs, isRtlCode, type StitchedParagraph } from './types.ts';
import { extractArabicRoots } from './arabicRoots.ts';
import { getInterpreterCopy } from './i18n.ts';
import {
  ClickableSubtitleWords,
  WordInspectPopover,
  type WordInspectSavePayload,
  type WordInspectTarget,
} from './WordInspectPopover.tsx';

interface MinimalCenteredSubtitleStageProps {
  lang?: Language;
  paragraphs: StitchedParagraph[];
  sourceLangLabel: string;
  targetLangLabel: string;
  isRecording: boolean;
  bidirectionalEnabled?: boolean;
  earbudMode?: boolean;
  offlineMode?: boolean;
  showSource?: boolean;
  latestParaRef?: React.RefObject<HTMLElement | null>;
  statusMessage?: string;
  audioLevel: number;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onInspectParagraphUli?: (para: StitchedParagraph) => void;
  onSaveWord?: (payload: WordInspectSavePayload) => void;
  onSpeakWord?: (word: string, language: string) => void;
  onOpenQuickText?: () => void;
  onStartRecording?: () => void;
  onSelectQuickMode?: (mode: 'simple' | 'dual' | 'face') => void;
}

/**
 * Formats the paragraph's stable startMs into MM:SS (e.g. "00:14")
 * rather than mutating Date.now() on every render.
 */
function formatEntryTime(para: StitchedParagraph): string {
  const startMs = Number(para.startMs);
  if (Number.isFinite(startMs) && startMs >= 0) {
    return formatMmSs(startMs);
  }
  return '00:00';
}

/**
 * High-Contrast Large Centered Live Subtitle Stage.
 * Keeps the active/latest bilingual turn prominently centered in crisp, large high-contrast typography,
 * with clear scrollable history above, inline Arabic root hints, word-level tap-to-inspect,
 * and clean per-turn actions.
 */
export const MinimalCenteredSubtitleStage: React.FC<MinimalCenteredSubtitleStageProps> = ({
  lang = 'zh',
  paragraphs,
  sourceLangLabel,
  targetLangLabel,
  isRecording,
  bidirectionalEnabled = false,
  earbudMode = false,
  offlineMode = false,
  showSource = true,
  latestParaRef,
  statusMessage,
  audioLevel,
  onSpeakParagraph,
  onCaptureVocab,
  onBookmarkParagraph,
  onInspectParagraphUli,
  onSaveWord,
  onSpeakWord,
  onOpenQuickText,
  onStartRecording,
  onSelectQuickMode,
}) => {
  const copy = getInterpreterCopy(lang);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inspectTarget, setInspectTarget] = useState<WordInspectTarget | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const contentWrapperRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef<boolean>(true);
  const prevCountRef = useRef<number>(paragraphs.length);

  const scrollToLatest = (smooth = false) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  };

  useEffect(() => {
    // Always re-pin cleanly whenever a brand-new utterance arrives
    if (paragraphs.length > prevCountRef.current) {
      nearBottomRef.current = true;
    }
    prevCountRef.current = paragraphs.length;
    if (!nearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => scrollToLatest(false));
    return () => window.cancelAnimationFrame(raf);
  }, [
    paragraphs.length,
    paragraphs[paragraphs.length - 1]?.translatedText,
    paragraphs[paragraphs.length - 1]?.sourceText,
    paragraphs[paragraphs.length - 1]?.draftTranslatedStable,
    paragraphs[paragraphs.length - 1]?.draftTranslatedTail,
    paragraphs[paragraphs.length - 1]?.draftSourceTail,
  ]);

  useEffect(() => {
    const wrapper = contentWrapperRef.current;
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (nearBottomRef.current) {
        scrollToLatest(false);
      }
    });
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [paragraphs.length > 0]);

  const handleCopy = async (para: StitchedParagraph) => {
    const text = [para.sourceText, para.translatedText].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(para.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === para.id ? null : cur)), 1600);
    } catch {}
  };

  const handleSaveInspectedWord = (payload: WordInspectSavePayload) => {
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
      targetLanguage: lang,
      sourceText: payload.word,
      translatedText: payload.meaning || payload.context || '',
      startMs: 0,
      endMs: 0,
      isLiveStreaming: false,
    });
  };

  const isStatusAlert = Boolean(
    statusMessage && /失败|权限|拒绝|无法|错误|error|denied|failed|未检测/i.test(statusMessage),
  );

  return (
    <div
      ref={scrollContainerRef}
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-transparent px-5 sm:px-10 pt-6"
      onClick={() => {
        if (activeId) setActiveId(null);
        if (inspectTarget) setInspectTarget(null);
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 320;
      }}
    >
      {paragraphs.length === 0 ? (
        <div className="flex h-full min-h-[300px] flex-col items-center justify-center px-4 sm:px-6 pb-20 text-center select-text">
          {/* Leica × UN Conference Concentric Hairline Acoustic Emblem */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStartRecording?.();
            }}
            aria-label={isRecording ? copy.listening : copy.startInterpret}
            className="group relative mb-7 flex h-16 w-16 items-center justify-center rounded-full border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/60 transition-colors duration-200 hover:border-[var(--accent-brass)]/55 cursor-pointer"
          >
            {/* Inner concentric acoustic ring */}
            <span
              aria-hidden="true"
              className="absolute h-10 w-10 rounded-full border border-[var(--hairline)] transition-transform duration-200"
              style={
                isRecording
                  ? { transform: `scale(${1 + Math.min(0.24, audioLevel * 1.15)})` }
                  : undefined
              }
            />
            {/* Cardinal optical registration hairlines */}
            <span aria-hidden="true" className="absolute -top-px h-2 w-px bg-[var(--accent-brass)]/45" />
            <span aria-hidden="true" className="absolute -bottom-px h-2 w-px bg-[var(--accent-brass)]/45" />
            <span aria-hidden="true" className="absolute -left-px h-px w-2 bg-[var(--accent-brass)]/45" />
            <span aria-hidden="true" className="absolute -right-px h-px w-2 bg-[var(--accent-brass)]/45" />
            {/* Quiet brass center dot (vermilion breathing when recording) */}
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors duration-200 ${
                isRecording
                  ? 'bg-[var(--accent-vermilion)] animate-pulse'
                  : 'bg-[var(--accent-brass)] group-hover:scale-110'
              }`}
            />
          </button>

          {/* Dignified Serif Masthead */}
          <h1 className="atelier-serif-zh text-[28px] sm:text-[34px] font-normal tracking-[0.06em] leading-[1.3] text-[var(--ink-primary)]">
            {isRecording ? copy.listening : copy.title}
          </h1>

          {/* Active Language Pair & Concise 1-Line Subtitle */}
          <div className="mt-2.5 atelier-mono text-[11px] tracking-[0.12em] text-[var(--accent-brass)]">
            {sourceLangLabel} {bidirectionalEnabled ? '⇄' : '→'} {targetLangLabel}
          </div>
          <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-[var(--ink-stone)]">
            {isRecording ? copy.listeningSub : copy.subtitleIdle}
          </p>

          {/* 3-Column Hairline Quick-Start Index */}
          <div className="mt-8 w-full max-w-[540px] grid grid-cols-3 divide-x divide-[var(--hairline)] border-y border-[var(--hairline)]">
            {(
              [
                {
                  num: '01',
                  mode: 'simple' as const,
                  label: lang === 'en' ? 'Simultaneous' : lang === 'ar' ? 'ترجمة فورية' : '同声传译',
                },
                {
                  num: '02',
                  mode: 'dual' as const,
                  label: lang === 'en' ? 'Dual-Track Notes' : lang === 'ar' ? 'ملاحظات مزدوجة' : '课堂双轨笔记',
                },
                {
                  num: '03',
                  mode: 'face' as const,
                  label: lang === 'en' ? 'Face-to-Face 180°' : lang === 'ar' ? 'وجهاً لوجه 180°' : '面对面 180°',
                },
              ]
            ).map((item) => (
              <button
                key={item.num}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onSelectQuickMode) {
                    onSelectQuickMode(item.mode);
                  } else if (item.mode === 'simple') {
                    onStartRecording?.();
                  }
                }}
                className="one-quantum-card group flex flex-col items-center justify-center px-2.5 py-3.5 text-center transition-all hover:bg-[var(--bg-elevated)]/75 cursor-pointer"
              >
                <span className="atelier-mono text-[10.5px] tracking-[0.14em] text-[var(--accent-brass)]">
                  {item.num}
                </span>
                <span className="mt-1 text-[12px] sm:text-[12.5px] font-normal text-[var(--ink-primary)] group-hover:text-[var(--accent-brass)] transition-colors">
                  {item.label}
                </span>
              </button>
            ))}
          </div>

          {/* Subtle Keyboard Shortcut Strip */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 atelier-mono text-[10.5px] text-[var(--ink-archive)]">
            {lang === 'en' ? (
              <>
                <span>Space Start</span>
                <span aria-hidden="true">·</span>
                <span>S Swap</span>
                <span aria-hidden="true">·</span>
                <span>K Quick Text</span>
                <span aria-hidden="true">·</span>
                <span>F Fullscreen</span>
              </>
            ) : lang === 'ar' ? (
              <>
                <span>Space ابدأ</span>
                <span aria-hidden="true">·</span>
                <span>S تبديل</span>
                <span aria-hidden="true">·</span>
                <span>K نص سريع</span>
                <span aria-hidden="true">·</span>
                <span>F شاشة كاملة</span>
              </>
            ) : (
              <>
                <span>Space 开始</span>
                <span aria-hidden="true">·</span>
                <span>S 换向</span>
                <span aria-hidden="true">·</span>
                <span>K 文字速译</span>
                <span aria-hidden="true">·</span>
                <span>F 全屏</span>
              </>
            )}
          </div>

          {statusMessage && (
            <div
              className={`mt-5 inline-flex max-w-lg flex-wrap items-center justify-center gap-2 rounded-[8px] border px-3.5 py-2 text-[12px] ${
                isStatusAlert
                  ? 'border-[var(--accent-vermilion)]/40 bg-[var(--accent-vermilion-soft)] text-[var(--accent-vermilion)]'
                  : 'border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[var(--ink-stone)]'
              }`}
            >
              {isStatusAlert ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <span className={`atelier-vermilion-dot${isRecording ? ' is-active' : ''}`} />
              )}
              <span>{statusMessage}</span>
              {isStatusAlert && onOpenQuickText && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenQuickText();
                  }}
                  className="ml-1 inline-flex items-center gap-1 rounded-[6px] bg-[var(--accent-vermilion)] px-2.5 py-1 text-[11px] font-medium text-[#F8F3EC] hover:opacity-90 cursor-pointer"
                >
                  <Keyboard className="h-3 w-3" />
                  <span>{copy.fallbackTextPrompt}</span>
                </button>
              )}
            </div>
          )}

          {(earbudMode || offlineMode) && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 atelier-mono text-[10.5px] text-[var(--ink-archive)]">
              {earbudMode && <span>{copy.earbudFullDuplex}</span>}
              {offlineMode && (
                <>
                  {earbudMode && <span aria-hidden="true">·</span>}
                  <span className="text-[var(--accent-brass)]">{copy.offlineReady}</span>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div ref={contentWrapperRef} className="mx-auto flex w-full max-w-[920px] flex-col items-center text-center select-text">
          {statusMessage && (
            <div className="mb-3 inline-flex items-center gap-2 border-b border-[var(--hairline-strong)] px-3 py-1.5 text-[12px] text-[var(--ink-stone)]">
              <span className={`atelier-vermilion-dot${isRecording ? ' is-active' : ''}`} />
              <span>{statusMessage}</span>
            </div>
          )}
          {paragraphs.map((para, idx) => {
            const isLatest = idx === paragraphs.length - 1;
            const isActive = activeId === para.id;
            const srcRtl = isRtlCode(para.sourceLanguage);
            const tgtRtl = isRtlCode(para.targetLanguage);
            const timeLabel = formatEntryTime(para);
            const arabicForRoots = [
              /[\u0600-\u06FF]/.test(para.translatedText || '') ? para.translatedText : '',
              /[\u0600-\u06FF]/.test(para.sourceText || '') ? para.sourceText : '',
            ]
              .filter(Boolean)
              .join(' ');
            const rootNotes = arabicForRoots ? extractArabicRoots(arabicForRoots, 3) : [];
            const fullSource = [para.sourceText, para.draftSourceTail].filter(Boolean).join(' ');
            const fullTranslated = [para.translatedText, para.draftTranslatedStable, para.draftTranslatedTail]
              .filter(Boolean)
              .join('');

            return (
              <article
                key={para.id}
                ref={isLatest ? (latestParaRef as React.RefObject<HTMLElement>) : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!para.isLiveStreaming) {
                    setActiveId((cur) => (cur === para.id ? null : para.id));
                  }
                }}
                className={`group w-full border-b-[0.5px] border-[var(--hairline)] transition-opacity duration-200 ${
                  isLatest ? 'py-8 sm:py-10' : 'py-5 sm:py-6'
                } ${!para.isLiveStreaming ? 'cursor-pointer' : ''}`}
              >
                {/* Quiet centered metadata line (unboxed) */}
                <div className="mb-3 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[var(--ink-archive)] atelier-mono tabular-nums">
                  <span>{timeLabel}</span>
                  {(bidirectionalEnabled || para.direction === 'B') && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={para.direction === 'B' ? 'text-[var(--accent-vermilion)] font-medium' : 'text-[var(--accent-brass)]'}>
                        {para.direction === 'B' ? copy.directionMeToPartner : copy.directionPartnerToMe}
                      </span>
                    </>
                  )}
                  {para.sourceLanguage && para.targetLanguage && para.sourceLanguage !== 'auto' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="uppercase tracking-wider">
                        {para.sourceLanguage}→{para.targetLanguage}
                      </span>
                    </>
                  )}
                  {para.isLiveStreaming && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-[var(--accent-vermilion)]">
                        <span className="atelier-vermilion-dot is-active" />
                        <span>{copy.liveBadge}</span>
                      </span>
                    </>
                  )}
                  {!para.isLiveStreaming && para.bookmarkKind && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--accent-brass)]">
                        {para.bookmarkKind === 'highlight'
                          ? copy.highlight
                          : para.bookmarkKind === 'question'
                            ? 'Q&A'
                            : 'Action'}
                      </span>
                    </>
                  )}
                </div>

                {/* Source Text (Refined Travertine, Word-Clickable) */}
                {showSource && (para.sourceText || para.draftSourceTail) && (
                  <p
                    dir={srcRtl ? 'rtl' : 'ltr'}
                    className={`mx-auto max-w-[780px] whitespace-pre-wrap break-words text-[var(--ink-stone)] ${
                      isLatest
                        ? srcRtl
                          ? 'atelier-arabic mb-4 text-[21px] sm:text-[25px] leading-[1.75]'
                          : 'mb-4 text-[16px] sm:text-[19px] font-normal leading-[1.62]'
                        : srcRtl
                          ? 'atelier-arabic mb-2.5 text-[18px] sm:text-[20px] leading-[1.7]'
                          : 'mb-2.5 text-[14.5px] sm:text-[16px] leading-[1.6]'
                    }`}
                  >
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
                    {para.draftSourceTail && (
                      <span className={para.sourceText ? 'opacity-65' : 'opacity-85'}>
                        {para.sourceText ? ' ' : ''}
                        {para.draftSourceTail}
                      </span>
                    )}
                  </p>
                )}

                {/* Primary Translated Subtitle (Monumental Warm Ivory Editorial Typography) */}
                <div>
                  {para.translatedText || para.draftTranslatedStable || para.draftTranslatedTail ? (
                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`mx-auto max-w-[860px] whitespace-pre-wrap break-words ${
                        isLatest
                          ? tgtRtl
                            ? 'atelier-arabic text-[32px] sm:text-[42px] lg:text-[48px] font-semibold leading-[1.72] text-[var(--ink-primary)]'
                            : 'text-[26px] sm:text-[34px] lg:text-[42px] font-medium leading-[1.45] tracking-[0.01em] text-[var(--ink-primary)]'
                          : tgtRtl
                            ? 'atelier-arabic text-[24px] sm:text-[29px] font-medium leading-[1.72] text-[var(--ink-primary)]/85'
                            : 'text-[22px] sm:text-[26px] font-normal leading-[1.52] text-[var(--ink-primary)]/85'
                      }`}
                    >
                      {para.translatedText && (
                        <ClickableSubtitleWords
                          text={para.translatedText}
                          language={para.targetLanguage}
                          contextSentence={fullTranslated}
                          translationHint={fullSource}
                          sourceId={para.id}
                          onWordClick={setInspectTarget}
                        />
                      )}
                      {para.draftTranslatedStable && (
                        <ClickableSubtitleWords
                          text={para.draftTranslatedStable}
                          language={para.targetLanguage}
                          contextSentence={fullTranslated}
                          translationHint={fullSource}
                          sourceId={para.id}
                          onWordClick={setInspectTarget}
                        />
                      )}
                      {para.draftTranslatedTail && <span className="opacity-55">{para.draftTranslatedTail}</span>}
                      {para.isLiveStreaming && (
                        <span className="ml-2 inline-block h-[0.78em] w-[2px] align-middle bg-[var(--accent-vermilion)] opacity-90" />
                      )}
                    </p>
                  ) : para.isLiveStreaming ? (
                    <p className="text-[16px] text-[var(--ink-stone)]">{copy.translating}</p>
                  ) : null}
                </div>

                {/* Inline Arabic Root Notes (Clean unboxed typographic metadata) */}
                {rootNotes.length > 0 && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--ink-stone)]">
                    {rootNotes.map((r) => (
                      <span key={`${para.id}-${r.root}`} className="inline-flex items-center gap-1.5">
                        <span className="atelier-arabic text-[15px] text-[var(--ink-primary)] font-medium">{r.word}</span>
                        <span className="atelier-mono text-[11px] text-[var(--accent-brass)]">[{r.root}]</span>
                        <span>{lang === 'en' ? r.meaningEn : r.meaningZh}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* Per-Turn Action Controls */}
                {!para.isLiveStreaming && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`mt-4 flex flex-wrap items-center justify-center gap-4 text-[12px] text-[var(--ink-archive)] transition-opacity duration-150 ${
                      isLatest || isActive
                        ? 'opacity-100'
                        : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSpeakParagraph(para)}
                      className="inline-flex items-center gap-1 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                      title={copy.speak}
                    >
                      <Volume2 className="h-3.5 w-3.5 stroke-[1.6]" />
                      <span>{copy.speak}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(para)}
                      className="inline-flex items-center gap-1 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                      title={copy.copy}
                    >
                      {copiedId === para.id ? (
                        <Check className="h-3.5 w-3.5 stroke-[1.8] text-[var(--accent-brass)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 stroke-[1.6]" />
                      )}
                      <span>{copiedId === para.id ? copy.copied : copy.copy}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onBookmarkParagraph(para, 'highlight')}
                      className="inline-flex items-center gap-1 hover:text-[var(--accent-vermilion)] transition-colors cursor-pointer"
                      title={copy.highlight}
                    >
                      <Bookmark className="h-3.5 w-3.5 stroke-[1.6]" />
                      <span>{copy.highlight}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCaptureVocab(para)}
                      className="inline-flex items-center gap-1 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                      title={copy.addToFsrs}
                    >
                      <BookOpen className="h-3.5 w-3.5 stroke-[1.6]" />
                      <span>{copy.saveVocab}</span>
                    </button>
                    {onInspectParagraphUli && (
                      <button
                        type="button"
                        onClick={() => onInspectParagraphUli(para)}
                        className="inline-flex items-center gap-1 hover:text-[var(--accent-brass)] transition-colors cursor-pointer"
                        title={copy.rootAnalysis}
                      >
                        <Cpu className="h-3.5 w-3.5 stroke-[1.6]" />
                        <span>{copy.rootAnalysis}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {isRecording && !paragraphs.some((p) => p.isLiveStreaming) && (
            <div className="flex items-center justify-center gap-2 pt-6 text-[13.5px] text-[var(--ink-stone)]">
              <span
                className={`atelier-vermilion-dot${audioLevel > 0.04 ? ' is-active' : ''}`}
              />
              <span>{copy.listening}</span>
            </div>
          )}

          <p className="mt-4 text-[11px] text-[var(--ink-archive)]">{copy.tapWordHint}</p>
          <div className="h-[220px] sm:h-[240px] shrink-0" aria-hidden="true" />
          <div ref={endRef} />
        </div>
      )}

      {/* Word-Level Tap-to-Inspect Popover */}
      <WordInspectPopover
        target={inspectTarget}
        lang={lang}
        onClose={() => setInspectTarget(null)}
        onSpeakWord={onSpeakWord}
        onSaveWord={handleSaveInspectedWord}
      />
    </div>
  );
};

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
        <div className="flex h-full min-h-[260px] flex-col items-center justify-center px-6 pb-24 text-center select-text">
          <h1 className="atelier-serif-zh text-[26px] sm:text-[32px] font-normal tracking-[0.03em] leading-[1.35] text-[var(--ink-primary)]">
            {isRecording ? copy.listening : copy.title}
          </h1>
          <p className="mt-2.5 max-w-md text-[13.5px] leading-relaxed text-[var(--ink-stone)]">
            {isRecording
              ? `${sourceLangLabel} ${bidirectionalEnabled ? '↔' : '→'} ${targetLangLabel} · ${copy.listeningSub}`
              : `${sourceLangLabel} ${bidirectionalEnabled ? '↔' : '→'} ${targetLangLabel} · ${copy.subtitleIdle}`}
          </p>

          {statusMessage && (
            <div
              className={`mt-4 inline-flex max-w-lg flex-wrap items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-[12.5px] ${
                isStatusAlert
                  ? 'border-[var(--accent-vermilion)]/35 bg-[var(--accent-vermilion)]/[0.08] text-[var(--accent-vermilion)]'
                  : 'border-[var(--hairline-strong)] bg-[#FAF9F5]/85 text-[var(--ink-stone)]'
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
                  className="ml-1 inline-flex items-center gap-1 rounded-lg bg-[var(--accent-vermilion)] px-2.5 py-1 text-[11.5px] font-medium text-white hover:opacity-90 cursor-pointer"
                >
                  <Keyboard className="h-3 w-3" />
                  <span>{copy.fallbackTextPrompt}</span>
                </button>
              )}
            </div>
          )}

          {(earbudMode || offlineMode) && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11.5px] text-[var(--ink-archive)]">
              {earbudMode && <span>{copy.earbudFullDuplex}</span>}
              {offlineMode && (
                <>
                  {earbudMode && <span aria-hidden="true">·</span>}
                  <span className="text-[var(--accent-vermilion)]">{copy.offlineReady}</span>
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
                <div className="mb-3 flex flex-wrap items-center justify-center gap-2 text-[11.5px] text-[#6B6860] atelier-mono tabular-nums">
                  <span>{timeLabel}</span>
                  {(bidirectionalEnabled || para.direction === 'B') && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={para.direction === 'B' ? 'text-[var(--accent-vermilion)] font-medium' : 'text-[#4A4842]'}>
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
                      <span className="text-[var(--accent-vermilion)]">
                        {para.bookmarkKind === 'highlight'
                          ? copy.highlight
                          : para.bookmarkKind === 'question'
                            ? 'Q&A'
                            : 'Action'}
                      </span>
                    </>
                  )}
                </div>

                {/* Source Text (Word-clickable for instant inspect + live draftSourceTail) */}
                {showSource && (para.sourceText || para.draftSourceTail) && (
                  <p
                    dir={srcRtl ? 'rtl' : 'ltr'}
                    className={`mx-auto max-w-[780px] whitespace-pre-wrap break-words text-[#44423C] ${
                      isLatest
                        ? srcRtl
                          ? 'atelier-arabic mb-4 text-[22px] sm:text-[26px] leading-[1.75]'
                          : 'mb-4 text-[17px] sm:text-[20px] font-normal leading-[1.6]'
                        : srcRtl
                          ? 'atelier-arabic mb-2.5 text-[19px] sm:text-[21px] leading-[1.7]'
                          : 'mb-2.5 text-[15px] sm:text-[16.5px] leading-[1.6]'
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

                {/* Primary Translated Subtitle (Giant, High-Contrast, Word-Clickable) */}
                <div>
                  {para.translatedText || para.draftTranslatedStable || para.draftTranslatedTail ? (
                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`mx-auto max-w-[860px] whitespace-pre-wrap break-words text-[#111110] ${
                        isLatest
                          ? tgtRtl
                            ? 'atelier-arabic text-[34px] sm:text-[44px] lg:text-[50px] font-bold leading-[1.72]'
                            : 'text-[29px] sm:text-[37px] lg:text-[44px] font-semibold leading-[1.42] tracking-[0.005em]'
                          : tgtRtl
                            ? 'atelier-arabic text-[26px] sm:text-[31px] font-semibold leading-[1.72] text-[#22211E]'
                            : 'text-[22px] sm:text-[26px] font-medium leading-[1.5] text-[#22211E]'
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
                    <p className="text-[16px] text-[#5E5C56]">{copy.translating}</p>
                  ) : null}
                </div>

                {/* Inline Arabic Root Notes (Clean unboxed typographic metadata) */}
                {rootNotes.length > 0 && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12.5px] text-[#56544E]">
                    {rootNotes.map((r) => (
                      <span key={`${para.id}-${r.root}`} className="inline-flex items-center gap-1.5">
                        <span className="atelier-arabic text-[15px] text-[#141413] font-medium">{r.word}</span>
                        <span className="atelier-mono text-[11px] text-[#6B6860]">[{r.root}]</span>
                        <span>{lang === 'en' ? r.meaningEn : r.meaningZh}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* Per-Turn Action Controls (touch-accessible on mobile, refined hover reveal on desktop) */}
                {!para.isLiveStreaming && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`mt-4 flex flex-wrap items-center justify-center gap-4 text-[12px] text-[#5E5C56] transition-opacity duration-150 ${
                      isLatest || isActive
                        ? 'opacity-100'
                        : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSpeakParagraph(para)}
                      className="inline-flex items-center gap-1 hover:text-[#111110] transition-colors cursor-pointer"
                      title={copy.speak}
                    >
                      <Volume2 className="h-3.5 w-3.5 stroke-[1.6]" />
                      <span>{copy.speak}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(para)}
                      className="inline-flex items-center gap-1 hover:text-[#111110] transition-colors cursor-pointer"
                      title={copy.copy}
                    >
                      {copiedId === para.id ? (
                        <Check className="h-3.5 w-3.5 stroke-[1.8] text-[#111110]" />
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
                      className="inline-flex items-center gap-1 hover:text-[#111110] transition-colors cursor-pointer"
                      title={copy.addToFsrs}
                    >
                      <BookOpen className="h-3.5 w-3.5 stroke-[1.6]" />
                      <span>{copy.saveVocab}</span>
                    </button>
                    {onInspectParagraphUli && (
                      <button
                        type="button"
                        onClick={() => onInspectParagraphUli(para)}
                        className="inline-flex items-center gap-1 hover:text-[#111110] transition-colors cursor-pointer"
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
            <div className="flex items-center justify-center gap-2 pt-6 text-[13.5px] text-[#5E5C56]">
              <span
                className={`atelier-vermilion-dot${audioLevel > 0.04 ? ' is-active' : ''}`}
              />
              <span>{copy.listening}</span>
            </div>
          )}

          <p className="mt-4 text-[11px] text-[#8A867C]">{copy.tapWordHint}</p>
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

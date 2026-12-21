import React, { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Volume2,
} from 'lucide-react';
import { isRtlCode, type StitchedParagraph } from './types.ts';

interface MinimalCenteredSubtitleStageProps {
  paragraphs: StitchedParagraph[];
  sourceLangLabel: string;
  targetLangLabel: string;
  isRecording: boolean;
  showSource?: boolean;
  latestParaRef?: React.RefObject<HTMLElement | null>;
  statusMessage?: string;
  audioLevel: number;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onInspectParagraphUli?: (para: StitchedParagraph) => void;
}

function formatEntryTime(para: StitchedParagraph): string {
  const ts = Number((para as any).startedAt || (para as any).createdAt || Date.now());
  try {
    return new Date(ts).toTimeString().slice(0, 5);
  } catch {
    return '--:--';
  }
}

/**
 * Atelier Diplomatic Bilingual Timeline Stage.
 * Zero cards or bubbles; cotton paper archival entries with hairline rules,
 * tabular-nums timestamps, collapsible source prose, and prominent serif / RTL Amiri target prose.
 */
export const MinimalCenteredSubtitleStage: React.FC<MinimalCenteredSubtitleStageProps> = ({
  paragraphs,
  sourceLangLabel,
  targetLangLabel,
  isRecording,
  showSource = true,
  latestParaRef,
  statusMessage,
  audioLevel,
  onSpeakParagraph,
  onCaptureVocab,
  onBookmarkParagraph,
  onInspectParagraphUli,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef<boolean>(true);

  useEffect(() => {
    if (!nearBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [paragraphs.length, paragraphs[paragraphs.length - 1]?.translatedText, paragraphs[paragraphs.length - 1]?.sourceText]);

  const handleCopy = async (para: StitchedParagraph) => {
    const text = [para.sourceText, para.translatedText].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(para.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === para.id ? null : cur)), 1600);
    } catch {}
  };

  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-transparent px-5 sm:px-8 pt-6 pb-[36vh]"
      onClick={() => {
        if (activeId) setActiveId(null);
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
      }}
    >
      {paragraphs.length === 0 ? (
        <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 text-center select-text">
          <div className="atelier-mono text-[10px] tracking-[0.26em] uppercase text-[var(--ink-archive)] mb-3.5">
            ATELIER · TRANSLATION
          </div>
          <h1 className="atelier-serif-zh max-w-lg text-[24px] sm:text-[29px] font-normal leading-[1.4] tracking-[0.04em] text-[var(--ink-primary)]">
            {isRecording ? '正在聆听，墨丝待凝。' : '墨丝凝字，落纸成文。'}
          </h1>
          <p className="mt-3 max-w-sm text-[12.5px] leading-relaxed text-[var(--ink-archive)]">
            {isRecording
              ? statusMessage || `${sourceLangLabel} → ${targetLangLabel} · 识别后自动双语落纸`
              : `${sourceLangLabel} → ${targetLangLabel} · 轻触底部水面唤起墨鱼同传控件，或切换键盘速译`}
          </p>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-[660px] flex-col select-text">
          {paragraphs.map((para, idx) => {
            const isLatest = idx === paragraphs.length - 1;
            const isActive = activeId === para.id;
            const srcRtl = isRtlCode(para.sourceLanguage);
            const tgtRtl = isRtlCode(para.targetLanguage);
            const timeLabel = formatEntryTime(para);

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
                className={`group grid grid-cols-[44px_minmax(0,1fr)] gap-3.5 border-b-[0.5px] border-[var(--hairline)] py-5 transition-opacity duration-200 ${
                  !para.isLiveStreaming ? 'cursor-pointer' : ''
                }`}
              >
                {/* Left Column: Monospace Archival Timestamp */}
                <div className="pt-1 flex flex-col items-start gap-1">
                  <span className="atelier-mono text-[10.5px] text-[var(--ink-archive)] tabular-nums">
                    {timeLabel}
                  </span>
                  {para.isLiveStreaming && (
                    <span className="atelier-vermilion-dot is-active mt-0.5" />
                  )}
                  {!para.isLiveStreaming && para.bookmarkKind && (
                    <span className="atelier-mono text-[9.5px] text-[var(--accent-vermilion)]">
                      {para.bookmarkKind === 'highlight' ? '重点' : para.bookmarkKind === 'question' ? '问答' : '行动'}
                    </span>
                  )}
                </div>

                {/* Right Column: Stone-Ink Source + Editorial Target Prose */}
                <div className="min-w-0">
                  {showSource && para.sourceText && (
                    <p
                      dir={srcRtl ? 'rtl' : 'ltr'}
                      className={`mb-2 whitespace-pre-wrap break-words text-[13px] leading-[1.65] text-[var(--ink-stone)] ${
                        srcRtl ? 'atelier-arabic text-[17px]' : ''
                      }`}
                    >
                      <span>{para.sourceText}</span>
                      {para.draftSourceTail && <span className="opacity-50">{para.draftSourceTail}</span>}
                    </p>
                  )}

                  <div>
                    {para.translatedText || para.draftTranslatedStable || para.draftTranslatedTail ? (
                      <p
                        dir={tgtRtl ? 'rtl' : 'ltr'}
                        className={`whitespace-pre-wrap break-words text-[var(--ink-primary)] ${
                          tgtRtl
                            ? 'atelier-arabic text-[24px] sm:text-[26px] leading-[1.85]'
                            : 'atelier-serif-zh text-[19.5px] sm:text-[21px] font-normal leading-[1.68]'
                        }`}
                      >
                        <span>{para.translatedText}</span>
                        {para.draftTranslatedStable && <span>{para.draftTranslatedStable}</span>}
                        {para.draftTranslatedTail && <span className="opacity-50">{para.draftTranslatedTail}</span>}
                        {para.isLiveStreaming && (
                          <span className="ml-1.5 inline-block h-[0.82em] w-[1.5px] align-middle bg-[var(--accent-vermilion)] opacity-85" />
                        )}
                      </p>
                    ) : para.isLiveStreaming ? (
                      <p className="atelier-mono text-[11px] tracking-[0.08em] text-[var(--ink-archive)]">
                        墨丝凝字中…
                      </p>
                    ) : null}
                  </div>

                  {/* Whisper-quiet hairline actions on hover/tap */}
                  {!para.isLiveStreaming && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-[var(--ink-archive)] transition-opacity duration-150 ${
                        isActive
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSpeakParagraph(para)}
                        className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                        title="朗读译文"
                      >
                        <Volume2 className="h-3.5 w-3.5 stroke-[1.5]" />
                        <span>朗读</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(para)}
                        className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                        title="复制双语"
                      >
                        {copiedId === para.id ? (
                          <Check className="h-3.5 w-3.5 stroke-[1.6] text-[var(--ink-primary)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5 stroke-[1.5]" />
                        )}
                        <span>{copiedId === para.id ? '已复制' : '复制'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onBookmarkParagraph(para, 'highlight')}
                        className="inline-flex items-center gap-1 hover:text-[var(--accent-vermilion)] transition-colors cursor-pointer"
                        title="标为重点"
                      >
                        <Bookmark className="h-3.5 w-3.5 stroke-[1.5]" />
                        <span>重点</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCaptureVocab(para)}
                        className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                        title="存入语言中心词库"
                      >
                        <BookOpen className="h-3.5 w-3.5 stroke-[1.5]" />
                        <span>存词</span>
                      </button>
                      {onInspectParagraphUli && (
                        <button
                          type="button"
                          onClick={() => onInspectParagraphUli(para)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
                          title="阿语词根与语义分析"
                        >
                          <Cpu className="h-3.5 w-3.5 stroke-[1.5]" />
                          <span>词根分析</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {isRecording && !paragraphs.some((p) => p.isLiveStreaming) && (
            <div className="flex items-center justify-center gap-2 pt-5 atelier-mono text-[11px] tracking-[0.12em] text-[var(--ink-archive)]">
              <span
                className={`atelier-vermilion-dot${audioLevel > 0.04 ? ' is-active' : ''}`}
              />
              <span>正在聆听声纹…</span>
            </div>
          )}

          <div ref={endRef} />
        </div>
      )}
    </div>
  );
};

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
  statusMessage?: string;
  audioLevel: number;
  onSpeakParagraph: (para: StitchedParagraph) => void;
  onCaptureVocab: (para: StitchedParagraph) => void;
  onBookmarkParagraph: (para: StitchedParagraph, kind: 'highlight' | 'question' | 'action') => void;
  onInspectParagraphUli?: (para: StitchedParagraph) => void;
}

/**
 * Centered large-subtitle immersive live translation stage.
 * Muted source text above, prominent target translation below.
 * Zero cards or chrome clutter at rest; quiet inline actions reveal on hover or tap.
 */
export const MinimalCenteredSubtitleStage: React.FC<MinimalCenteredSubtitleStageProps> = ({
  paragraphs,
  sourceLangLabel,
  targetLangLabel,
  isRecording,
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
      className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-8 pt-10 pb-8"
      onClick={() => {
        if (activeId) setActiveId(null);
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      }}
    >
      {paragraphs.length === 0 ? (
        <div className="flex h-full min-h-[260px] flex-col items-center justify-center px-6 text-center select-text">
          <div className="mb-3 inline-flex items-center gap-2 text-xs font-medium tracking-[0.04em] text-[var(--nh-ink-muted)]">
            <span>{sourceLangLabel}</span>
            <span aria-hidden="true">⇄</span>
            <span>{targetLangLabel}</span>
          </div>
          <h1 className="max-w-lg text-[24px] sm:text-[32px] font-semibold leading-[1.35] tracking-[-0.02em] text-balance text-[var(--nh-ink)]">
            {isRecording ? '正在聆听，随时开口' : '随时开口，即刻呈现译文'}
          </h1>
          <p className="mt-2.5 max-w-sm text-[13.5px] leading-relaxed text-[var(--nh-ink-muted)]">
            {isRecording
              ? statusMessage || '识别后将自动在画面中央显示双语字幕'
              : '点击下方开始同传，或使用文字输入速译'}
          </p>
        </div>
      ) : (
        <div className="mx-auto flex min-h-full w-full max-w-[780px] flex-col justify-end gap-6 sm:gap-8 pb-4 select-text">
          {paragraphs.map((para, idx) => {
            const dist = paragraphs.length - 1 - idx;
            const isLatest = dist === 0;
            const isActive = activeId === para.id;
            const srcRtl = isRtlCode(para.sourceLanguage);
            const tgtRtl = isRtlCode(para.targetLanguage);
            const opacityCls = isLatest || isActive
              ? 'opacity-100'
              : dist === 1
                ? 'opacity-78 hover:opacity-100'
                : dist === 2
                  ? 'opacity-62 hover:opacity-100'
                  : 'opacity-48 hover:opacity-100';

            const showMeta = para.isLiveStreaming || isActive || Boolean(para.bookmarkKind);

            return (
              <article
                key={para.id}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!para.isLiveStreaming) {
                    setActiveId((cur) => (cur === para.id ? null : para.id));
                  }
                }}
                className={`group mx-auto w-full px-2 py-2.5 text-center transition-opacity duration-200 ${opacityCls} ${
                  !para.isLiveStreaming ? 'cursor-pointer' : ''
                }`}
              >
                {showMeta && (
                  <div className="mb-1.5 flex items-center justify-center gap-2 text-[11px] text-[var(--nh-ink-muted)]">
                    <span>{para.speakerLabel || '发言人'}</span>
                    {para.isLiveStreaming && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--nh-signal)]">实时识别</span>
                      </>
                    )}
                    {!para.isLiveStreaming && para.bookmarkKind && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--nh-signal)]">
                          {para.bookmarkKind === 'highlight' ? '重点' : para.bookmarkKind === 'question' ? '问答' : '行动项'}
                        </span>
                      </>
                    )}
                  </div>
                )}

                {para.sourceText && (
                  <p
                    dir={srcRtl ? 'rtl' : 'ltr'}
                    className={`mx-auto max-w-[650px] whitespace-pre-wrap break-words text-balance ${
                      isLatest
                        ? 'text-[14.5px] sm:text-[16px] leading-[1.6] text-[var(--nh-ink-muted)]'
                        : 'text-[13px] sm:text-[14px] leading-[1.55] text-[var(--nh-ink-subtle)]'
                    }`}
                  >
                    <span>{para.sourceText}</span>
                    {para.draftSourceTail && <span className="opacity-50">{para.draftSourceTail}</span>}
                  </p>
                )}

                <div className={para.sourceText ? 'mt-2' : ''}>
                  {para.translatedText || para.draftTranslatedStable || para.draftTranslatedTail ? (
                    <p
                      dir={tgtRtl ? 'rtl' : 'ltr'}
                      className={`mx-auto whitespace-pre-wrap break-words text-balance text-[var(--nh-ink)] ${
                        isLatest
                          ? 'text-[23px] sm:text-[30px] lg:text-[34px] font-semibold leading-[1.42] tracking-[-0.015em]'
                          : 'text-[17px] sm:text-[21px] font-medium leading-[1.5] tracking-[-0.01em]'
                      }`}
                    >
                      <span>{para.translatedText}</span>
                      {para.draftTranslatedStable && <span>{para.draftTranslatedStable}</span>}
                      {para.draftTranslatedTail && <span className="opacity-55">{para.draftTranslatedTail}</span>}
                      {para.isLiveStreaming && (
                        <span className="ml-1.5 inline-block h-[0.82em] w-[2px] align-middle bg-[var(--nh-signal)] opacity-80" />
                      )}
                    </p>
                  ) : para.isLiveStreaming ? (
                    <p className="text-sm text-[var(--nh-ink-subtle)]">正在翻译…</p>
                  ) : null}
                </div>

                {!para.isLiveStreaming && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`mt-2.5 inline-flex flex-wrap items-center justify-center gap-0.5 rounded-full border border-[var(--nh-border)] bg-[var(--nh-surface)]/92 px-1.5 py-1 backdrop-blur-md transition-all duration-150 ${
                      isActive
                        ? 'opacity-100 translate-y-0 pointer-events-auto'
                        : 'opacity-0 -translate-y-0.5 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-y-0 group-focus-within:pointer-events-auto'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSpeakParagraph(para)}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
                      title="朗读译文"
                      aria-label="朗读译文"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(para)}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer"
                      title="复制双语"
                      aria-label="复制双语"
                    >
                      {copiedId === para.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onBookmarkParagraph(para, 'highlight')}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer"
                      title="标为重点"
                      aria-label="标为重点"
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onCaptureVocab(para)}
                      className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] transition-colors cursor-pointer whitespace-nowrap"
                      title="存入语言中心词库"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>存词</span>
                    </button>
                    {onInspectParagraphUli && (
                      <button
                        type="button"
                        onClick={() => onInspectParagraphUli(para)}
                        className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-signal)] transition-colors cursor-pointer whitespace-nowrap"
                        title="阿语词根与语义分析"
                      >
                        <Cpu className="h-3.5 w-3.5" />
                        <span>分析</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {isRecording && !paragraphs.some((p) => p.isLiveStreaming) && (
            <div className="flex items-center justify-center gap-2 pt-1 text-xs text-[var(--nh-ink-muted)]">
              <span
                className="h-2 w-2 rounded-full transition-colors duration-150"
                style={{
                  background: audioLevel > 0.05 ? 'var(--nh-signal)' : 'var(--nh-ink-subtle)',
                }}
              />
              <span>正在聆听…</span>
            </div>
          )}

          <div ref={endRef} />
        </div>
      )}
    </div>
  );
};

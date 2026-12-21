import React, { useMemo } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Loader2,
  Maximize2,
  Pencil,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { InterpreterSegment } from '../../services/interpreter/types';
import { toInterpreterSegment, type ConversationBubble } from '../../services/interpreter/transcriptStore';

export interface SubtitleActionDispatch {
  replay: (seg: InterpreterSegment) => void;
  copy: (bubbleId: string, sourceText: string, translatedText: string) => void;
  openAttention: (bubble: ConversationBubble, lastSeg?: InterpreterSegment) => void;
  startEdit: (bubbleId: string, segId: string, sourceText: string) => void;
  cancelEdit: () => void;
  changeEditDraft: (val: string) => void;
  submitEdit: (bubbleId: string, segId: string) => void;
  saveVocab: (bubble: ConversationBubble) => void;
  askAi: (bubble: ConversationBubble) => void;
}

interface ImmersiveSubtitleLineProps {
  bubble: ConversationBubble;
  sessionId: string;
  srcRtl: boolean;
  tgtRtl: boolean;
  isLatest: boolean;
  distanceFromLatest: number;
  isActive: boolean;
  onToggleActive: (bubbleId: string) => void;
  accent: string;
  mutedText: string;
  isZh: boolean;
  isAr: boolean;
  speakerMeLabel: string;
  speakerOtherLabel: string;
  stateTranslatingLabel: string;
  stateRecognizingLabel: string;
  replayTitle: string;
  savePhraseTitle: string;
  isCopied: boolean;
  isReplaying: boolean;
  isEditing: boolean;
  editingSegId: string | null;
  editingSourceText: string;
  isRetranslating: boolean;
  actionsRef: React.MutableRefObject<SubtitleActionDispatch>;
}

/**
 * Centered large-subtitle utterance block.
 * Quiet source text above, prominent target translation below.
 * Zero card boxes at rest; action strip reveals softly on hover/focus or tap.
 */
export const ImmersiveSubtitleLine: React.FC<ImmersiveSubtitleLineProps> = React.memo(
  ({
    bubble,
    sessionId,
    srcRtl,
    tgtRtl,
    isLatest,
    distanceFromLatest,
    isActive,
    onToggleActive,
    accent,
    mutedText,
    isZh,
    isAr,
    speakerMeLabel,
    speakerOtherLabel,
    stateTranslatingLabel,
    stateRecognizingLabel,
    replayTitle,
    savePhraseTitle,
    isCopied,
    isReplaying,
    isEditing,
    editingSegId,
    editingSourceText,
    isRetranslating,
    actionsRef,
  }) => {
    const isRight = bubble.side === 'right';
    const lastSegObj = useMemo(() => {
      for (let i = bubble.segments.length - 1; i >= 0; i--) {
        if (bubble.segments[i].isFinalized) {
          return toInterpreterSegment(bubble.segments[i], sessionId);
        }
      }
      return null;
    }, [bubble.segments, sessionId]);

    // Gentle optical fade for older utterances; snaps to full clarity when interacted with.
    const restingOpacityClass = isLatest || isEditing || isActive
      ? 'opacity-100'
      : distanceFromLatest === 1
        ? 'opacity-78 hover:opacity-100'
        : distanceFromLatest === 2
          ? 'opacity-62 hover:opacity-100'
          : 'opacity-48 hover:opacity-100';

    const showActions = !bubble.isLive && !isEditing;

    return (
      <article
        onClick={() => {
          if (!bubble.isLive && !isEditing) {
            onToggleActive(bubble.bubbleId);
          }
        }}
        style={!bubble.isLive ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 110px' } : undefined}
        className={`group relative mx-auto w-full max-w-[760px] px-2 py-3 text-center transition-opacity duration-200 ${restingOpacityClass} ${
          !bubble.isLive && !isEditing ? 'cursor-pointer' : ''
        }`}
      >
        {/* Subtle unboxed speaker / streaming indicator */}
        {(bubble.isLive || isActive || bubble.isRefined) && (
          <div
            className="mb-1.5 flex items-center justify-center gap-2 text-[11px] tracking-[0.02em]"
            style={{ color: mutedText }}
          >
            <span>{isRight ? speakerMeLabel : speakerOtherLabel}</span>
            {bubble.isLive ? (
              <>
                <span aria-hidden="true">·</span>
                <span style={{ color: accent }}>
                  {bubble.liveState === 'translating' ? stateTranslatingLabel : stateRecognizingLabel}
                </span>
              </>
            ) : bubble.isRefined ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3 w-3" />
                  <span>{isZh ? '已精校' : isAr ? 'منقّح' : 'Polished'}</span>
                </span>
              </>
            ) : null}
          </div>
        )}

        {/* Source text — quiet, muted, centered */}
        {bubble.sourceText && !isEditing && (
          <p
            dir={srcRtl ? 'rtl' : 'ltr'}
            className={`mx-auto max-w-[640px] whitespace-pre-wrap break-words text-balance ${
              isLatest
                ? 'text-[14.5px] sm:text-[16px] leading-[1.6] text-[var(--i2-text-secondary)]'
                : 'text-[13px] sm:text-[14px] leading-[1.55] text-[var(--i2-text-tertiary)]'
            }`}
          >
            {bubble.isLive && bubble.draftSourceText ? (
              <>
                <span>{bubble.stableSourceText}</span>
                <span className="opacity-55">{bubble.draftSourceText}</span>
              </>
            ) : (
              bubble.sourceText
            )}
            {bubble.isLive && !bubble.translatedText && (
              <span
                className="ml-1 inline-block h-3.5 w-[2px] align-middle opacity-75"
                style={{ background: accent }}
              />
            )}
          </p>
        )}

        {/* Inline Edit & Re-translate */}
        {isEditing && editingSegId ? (
          <div
            className="mx-auto mt-1 max-w-[600px] space-y-2.5 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <textarea
              autoFocus
              rows={2}
              value={editingSourceText}
              onChange={(e) => actionsRef.current.changeEditDraft(e.target.value)}
              className="w-full resize-none bg-transparent px-1 py-0.5 text-[15px] leading-relaxed text-[var(--i2-text)] outline-none placeholder:text-[var(--i2-text-tertiary)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => actionsRef.current.cancelEdit()}
                className="min-h-[36px] rounded-full px-3.5 text-xs font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
              >
                {isZh ? '取消' : isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isRetranslating || !editingSourceText.trim()}
                onClick={() => actionsRef.current.submitEdit(bubble.bubbleId, editingSegId)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 text-xs font-medium text-white disabled:opacity-45 cursor-pointer transition-opacity"
                style={{ background: accent }}
              >
                {isRetranslating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isZh ? '重新翻译' : isAr ? 'إعادة الترجمة' : 'Re-translate'}</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* Target translation — large, prominent, effortless to read */}
        {!isEditing && (
          <div className={bubble.sourceText ? 'mt-2' : ''}>
            {bubble.translatedText ? (
              <p
                dir={tgtRtl ? 'rtl' : 'ltr'}
                className={`mx-auto whitespace-pre-wrap break-words text-balance text-[var(--i2-text)] ${
                  isLatest
                    ? 'text-[23px] sm:text-[30px] lg:text-[34px] font-semibold leading-[1.4] tracking-[-0.015em]'
                    : 'text-[17px] sm:text-[21px] font-medium leading-[1.48] tracking-[-0.01em]'
                }`}
              >
                {bubble.isLive && bubble.draftTranslatedText ? (
                  <>
                    <span>{bubble.stableTranslatedText}</span>
                    <span className="opacity-55">{bubble.draftTranslatedText}</span>
                  </>
                ) : (
                  bubble.translatedText
                )}
                {bubble.isLive && (
                  <span
                    className="ml-1.5 inline-block h-[0.85em] w-[2px] align-middle opacity-80"
                    style={{ background: accent }}
                  />
                )}
              </p>
            ) : bubble.isLive ? (
              <p className="text-sm text-[var(--i2-text-tertiary)]">
                {bubble.liveState === 'translating' ? `${stateTranslatingLabel}…` : `${stateRecognizingLabel}…`}
              </p>
            ) : null}
          </div>
        )}

        {/* Quiet inline actions — invisible at rest, fade in on hover/focus or mobile tap */}
        {showActions && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`mt-2.5 inline-flex flex-wrap items-center justify-center gap-0.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]/92 px-1.5 py-1 backdrop-blur-md transition-all duration-150 ${
              isActive
                ? 'opacity-100 translate-y-0 pointer-events-auto'
                : 'opacity-0 -translate-y-0.5 pointer-events-none group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-y-0 group-focus-within:pointer-events-auto'
            }`}
          >
            {lastSegObj && (
              <button
                type="button"
                onClick={() => actionsRef.current.replay(lastSegObj)}
                disabled={isReplaying}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
                title={replayTitle}
                aria-label={replayTitle}
              >
                {isReplaying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => actionsRef.current.copy(bubble.bubbleId, bubble.sourceText, bubble.translatedText)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
              title={isZh ? '复制双语' : isAr ? 'نسخ' : 'Copy'}
              aria-label={isZh ? '复制双语' : 'Copy'}
            >
              {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current.openAttention(bubble, lastSegObj ?? undefined)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
              title={isZh ? '全屏大字展示' : isAr ? 'عرض بملء الشاشة' : 'Fullscreen card'}
              aria-label={isZh ? '全屏大字展示' : 'Fullscreen card'}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            {lastSegObj && (
              <button
                type="button"
                onClick={() => actionsRef.current.startEdit(bubble.bubbleId, lastSegObj.id, lastSegObj.sourceText)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors"
                title={isZh ? '修改原文并重译' : isAr ? 'تعديل وإعادة الترجمة' : 'Edit & re-translate'}
                aria-label={isZh ? '修改原文并重译' : 'Edit & re-translate'}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => actionsRef.current.saveVocab(bubble)}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors whitespace-nowrap"
              title={savePhraseTitle}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{isZh ? '存词' : isAr ? 'حفظ' : 'Save'}</span>
            </button>
            <button
              type="button"
              onClick={() => actionsRef.current.askAi(bubble)}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer transition-colors whitespace-nowrap"
              title={isZh ? '带到 ONE AI 精讲语法与词汇' : 'Explain with ONE AI'}
            >
              <Sparkles className="h-3.5 w-3.5" style={{ color: accent }} />
              <span>{isZh ? '问 AI' : 'AI'}</span>
            </button>
          </div>
        )}
      </article>
    );
  },
);

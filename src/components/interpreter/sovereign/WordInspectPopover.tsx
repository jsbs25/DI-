/**
 * Word-Level Tap-to-Inspect Popover & Clickable Subtitle Text Renderer
 *
 * Allows users to tap any word in live/finalized subtitles to:
 *  - Hear instant pronunciation via Web Speech Synthesis
 *  - Inspect Arabic trilateral/quadriliteral root, wazn pattern, & MSA note
 *    (instant local lookup via arabicRoots.ts + live async /api/uli/analyze/arabic enrichment)
 *  - 1-tap save to Language Center FSRS deck
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, BookPlus, Check, Loader2, Volume2, X } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { uliApi, type UliAnalyzeArabicResponse } from '../../../services/uli/client.ts';
import { extractArabicRoots, type ArabicRootNote } from './arabicRoots.ts';
import { getInterpreterCopy } from './i18n.ts';
import { hasArabicScript } from './types.ts';

export interface WordInspectTarget {
  word: string;
  language: string;
  contextSentence: string;
  translationHint?: string;
  anchorX: number;
  anchorY: number;
  sourceId?: string;
}

export interface WordInspectSavePayload {
  word: string;
  meaning?: string;
  language: string;
  context?: string;
  root?: string;
  sourceId?: string;
}

interface TextToken {
  text: string;
  clickable: boolean;
}

/**
 * Splits text into clickable word tokens + non-clickable whitespace/punctuation.
 * Handles Arabic words, Latin/Cyrillic/European words, and CJK runs cleanly.
 */
export function tokenizeInspectableWords(text: string): TextToken[] {
  if (!text) return [];
  const regex =
    /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+|[A-Za-zÀ-ÖØ-öø-ÿ\u0400-\u04FF]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ\u0400-\u04FF]+)*|[\u4E00-\u9FFF]{1,4})/g;
  const tokens: TextToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: text.slice(lastIndex, match.index), clickable: false });
    }
    const word = match[0];
    tokens.push({ text: word, clickable: word.trim().length > 0 });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    tokens.push({ text: text.slice(lastIndex), clickable: false });
  }
  return tokens;
}

export const ClickableSubtitleWords: React.FC<{
  text: string;
  language: string;
  contextSentence: string;
  translationHint?: string;
  sourceId?: string;
  onWordClick: (target: WordInspectTarget) => void;
  className?: string;
}> = ({
  text,
  language,
  contextSentence,
  translationHint,
  sourceId,
  onWordClick,
  className,
}) => {
  const tokens = useMemo(() => tokenizeInspectableWords(text), [text]);
  if (!text) return null;

  return (
    <span className={className}>
      {tokens.map((tok, i) =>
        tok.clickable ? (
          <span
            key={i}
            role="button"
            tabIndex={-1}
            onClick={(e) => {
              // Respect user text-range selection so copy/drag still feels natural
              const sel = typeof window !== 'undefined' ? window.getSelection()?.toString()?.trim() : '';
              if (sel && sel.length > tok.text.length + 2) return;
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              onWordClick({
                word: tok.text,
                language,
                contextSentence,
                translationHint,
                anchorX: rect.left + rect.width / 2,
                anchorY: rect.bottom + 8,
                sourceId,
              });
            }}
            className="rounded-[4px] px-[1px] -mx-[1px] transition-colors duration-100 hover:bg-[var(--accent-brass-soft)] hover:underline decoration-[var(--accent-brass)]/60 underline-offset-4 cursor-pointer"
          >
            {tok.text}
          </span>
        ) : (
          <React.Fragment key={i}>{tok.text}</React.Fragment>
        ),
      )}
    </span>
  );
};

interface WordInspectPopoverProps {
  target: WordInspectTarget | null;
  lang?: Language;
  onClose: () => void;
  onSpeakWord?: (word: string, language: string) => void;
  onSaveWord: (payload: WordInspectSavePayload) => void;
}

export const WordInspectPopover: React.FC<WordInspectPopoverProps> = ({
  target,
  lang = 'zh',
  onClose,
  onSpeakWord,
  onSaveWord,
}) => {
  const copy = getInterpreterCopy(lang);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [saved, setSaved] = useState(false);
  const [uliLoading, setUliLoading] = useState(false);
  const [uliResult, setUliResult] = useState<UliAnalyzeArabicResponse | null>(null);

  const isArabicWord = Boolean(target && hasArabicScript(target.word));

  const localRoot: ArabicRootNote | null = useMemo(() => {
    if (!target || !isArabicWord) return null;
    return extractArabicRoots(target.word, 1)[0] || null;
  }, [target, isArabicWord]);

  useEffect(() => {
    setSaved(false);
    setUliResult(null);
    if (!target || !isArabicWord) {
      setUliLoading(false);
      return;
    }
    let cancelled = false;
    setUliLoading(true);
    void uliApi
      .analyzeArabic({ text: target.word, sourceLanguage: 'ar' })
      .then((res) => {
        if (!cancelled) setUliResult(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setUliLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target?.word, isArabicWord]);

  useEffect(() => {
    if (!target) return;
    const onPointerDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [target, onClose]);

  if (!target) return null;

  const morph = uliResult?.usir?.arabicMorphology?.[0];
  const resolvedRoot = morph?.root || localRoot?.root || undefined;
  const resolvedMeaning =
    morph?.homographCandidates?.[0]?.glossZh ||
    (lang === 'en' ? localRoot?.meaningEn : localRoot?.meaningZh) ||
    target.translationHint?.slice(0, 90) ||
    '';
  const msaNote =
    morph?.msaEquivalent ||
    (uliResult?.msaContrastive?.changed ? uliResult.msaContrastive.msaNormalizedText : undefined);

  // Viewport-clamped popover coordinates
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const popWidth = Math.min(316, vw - 24);
  const left = Math.max(12, Math.min(vw - popWidth - 12, target.anchorX - popWidth / 2));
  const openAbove = target.anchorY + 210 > vh && target.anchorY > 240;
  const top = openAbove ? Math.max(12, target.anchorY - 215) : Math.min(vh - 200, target.anchorY);

  const handlePronounce = () => {
    const speakLang = isArabicWord
      ? 'ar'
      : /[\u4e00-\u9fff]/.test(target.word)
        ? 'zh'
        : target.language && target.language !== 'auto'
          ? target.language
          : 'en';
    if (onSpeakWord) {
      onSpeakWord(target.word, speakLang);
      return;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(target.word);
        utt.lang = speakLang === 'zh' ? 'zh-CN' : speakLang === 'ar' ? 'ar-SA' : speakLang;
        window.speechSynthesis.speak(utt);
      } catch {}
    }
  };

  const handleSave = () => {
    onSaveWord({
      word: target.word,
      meaning: resolvedMeaning || target.translationHint?.slice(0, 100),
      language: isArabicWord ? 'ar' : /[\u4e00-\u9fff]/.test(target.word) ? 'zh' : target.language || 'en',
      context: target.contextSentence.slice(0, 260),
      root: resolvedRoot,
      sourceId: target.sourceId,
    });
    setSaved(true);
  };

  return (
    <div
      ref={popRef}
      onClick={(e) => e.stopPropagation()}
      style={{ left, top, width: popWidth }}
      role="dialog"
      aria-label={target.word}
      className="fixed z-50 rounded-[12px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)]/98 backdrop-blur-xl shadow-[0_20px_54px_rgba(0,0,0,0.48)] p-3.5 text-left text-[var(--ink-primary)]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              dir={isArabicWord ? 'rtl' : 'ltr'}
              className={`font-semibold text-[var(--ink-primary)] truncate ${
                isArabicWord ? 'atelier-arabic text-[22px] leading-snug' : 'text-[16px]'
              }`}
            >
              {morph?.diacritizedHint || target.word}
            </span>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-console)] border border-[var(--hairline)] text-[10px] atelier-mono uppercase text-[var(--ink-stone)] shrink-0">
              {isArabicWord ? 'AR' : (target.language || 'AUTO').toUpperCase().slice(0, 4)}
            </span>
          </div>
          {morph?.g2pPhonetic && (
            <div className="mt-0.5 text-[11px] font-mono text-[var(--ink-stone)] truncate">
              /{morph.g2pPhonetic}/
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="h-7 w-7 rounded-[6px] inline-flex items-center justify-center text-[var(--ink-stone)] hover:bg-[var(--bg-console)] hover:text-[var(--ink-primary)] cursor-pointer shrink-0 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Root / MSA / Meaning Section */}
      <div className="mt-2.5 space-y-1.5 text-[12px]">
        {isArabicWord && (
          <div className="rounded-[8px] border border-[var(--accent-brass)]/28 bg-[var(--accent-brass-soft)] px-2.5 py-2 space-y-1">
            {uliLoading && !localRoot ? (
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-stone)]">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{copy.analyzingWord}</span>
              </div>
            ) : (
              <>
                {resolvedRoot && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-medium text-[var(--accent-brass)] inline-flex items-center gap-1">
                      <BookOpen className="w-3 h-3" />
                      {copy.arabicRoot}
                    </span>
                    <span className="atelier-arabic text-[14px] font-semibold text-[var(--ink-primary)]">
                      {resolvedRoot}
                      {morph?.patternWazn ? ` · ${morph.patternWazn}` : ''}
                    </span>
                  </div>
                )}
                {msaNote && (
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="text-[10.5px] text-[var(--ink-stone)]">{copy.msaNote}</span>
                    <span dir="rtl" className="atelier-arabic text-[14px] font-medium text-[var(--ink-primary)]">
                      {msaNote}
                    </span>
                  </div>
                )}
                {!resolvedRoot && !msaNote && (
                  <div className="text-[11px] text-[var(--ink-stone)]">{copy.noRootFound}</div>
                )}
              </>
            )}
          </div>
        )}

        {resolvedMeaning ? (
          <p className="text-[12px] leading-relaxed text-[var(--ink-stone)] line-clamp-2">
            {resolvedMeaning}
          </p>
        ) : !isArabicWord ? (
          <p className="text-[11.5px] text-[var(--ink-stone)]">{copy.noRootFound}</p>
        ) : null}
      </div>

      {/* Actions */}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={handlePronounce}
          className="h-8 px-3 rounded-[7px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] hover:border-[var(--accent-brass)]/45 hover:text-[var(--accent-brass)] text-[12px] font-medium text-[var(--ink-primary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <Volume2 className="w-3.5 h-3.5" />
          <span>{copy.pronounce}</span>
        </button>

        <button
          type="button"
          onClick={handleSave}
          disabled={saved}
          className={`flex-1 h-8 px-3 rounded-[7px] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            saved
              ? 'border border-[var(--accent-brass)]/40 bg-[var(--accent-brass-soft)] text-[var(--accent-brass)]'
              : 'bg-[var(--accent-brass)] hover:opacity-92 text-[var(--i2-on-brand)]'
          }`}
        >
          {saved ? <Check className="w-3.5 h-3.5" /> : <BookPlus className="w-3.5 h-3.5" />}
          <span className="truncate">{saved ? copy.addedToFsrs : copy.addToFsrs}</span>
        </button>
      </div>
    </div>
  );
};

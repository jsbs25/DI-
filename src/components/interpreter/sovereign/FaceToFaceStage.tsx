/**
 * Face-to-Face Bidirectional 180° Split-Screen Interpreter Stage
 *
 * Designed for two people sitting across a table sharing one device:
 *  - Top half rotated 180° (`rotate-180`) so the person across the table reads upright
 *  - Bottom half upright for you
 *  - Both halves show live partial streaming + latest finalized turn, tap-to-speak channel lock,
 *    and instant TTS playback
 */
import React from 'react';
import { ArrowLeftRight, Mic, Square, Volume2 } from 'lucide-react';
import type { Language } from '../../../types/index.ts';
import { getInterpreterCopy } from './i18n.ts';
import { findLangLabel, hasArabicScript, isRtlCode, type StitchedParagraph } from './types.ts';

export interface FaceToFaceStageProps {
  lang?: Language;
  paragraphs: StitchedParagraph[];
  sourceLang: string;
  targetLang: string;
  partnerLang: string;
  isRecording: boolean;
  isPaused: boolean;
  activeChannel: 'A' | 'B' | 'AUTO';
  audioLevel: number;
  statusMessage?: string;
  onTapSpeakSide: (side: 'partner' | 'me') => void;
  onSwapLanguages: () => void;
  onSpeakText: (text: string, langCode: string, channel: 'A' | 'B') => void;
}

export const FaceToFaceStage: React.FC<FaceToFaceStageProps> = ({
  lang = 'zh',
  paragraphs,
  sourceLang,
  targetLang,
  partnerLang,
  isRecording,
  isPaused,
  activeChannel,
  audioLevel,
  statusMessage,
  onTapSpeakSide,
  onSwapLanguages,
  onSpeakText,
}) => {
  const copy = getInterpreterCopy(lang);
  const myLangCode = targetLang || 'zh';
  const partnerLangCode = sourceLang === 'auto' ? partnerLang || (myLangCode === 'zh' ? 'en' : 'zh') : sourceLang;

  const myLangLabel = findLangLabel(myLangCode);
  const partnerLangLabel = findLangLabel(partnerLangCode);

  const latestPara = paragraphs[paragraphs.length - 1] || null;

  // Determine what to display in each half:
  // Direction 'B' = Me speaking -> Partner reads translatedText (large) + sourceText (small)
  // Direction 'A' = Partner speaking -> Me reads translatedText (large) + sourceText (small)
  const latestFromMe = latestPara?.direction === 'B';

  const partnerPrimary = latestPara
    ? latestFromMe
      ? [latestPara.translatedText, latestPara.draftTranslatedStable, latestPara.draftTranslatedTail].filter(Boolean).join('')
      : [latestPara.sourceText, latestPara.draftSourceTail].filter(Boolean).join(' ')
    : '';
  const partnerSecondary = latestPara
    ? latestFromMe
      ? [latestPara.sourceText, latestPara.draftSourceTail].filter(Boolean).join(' ')
      : [latestPara.translatedText, latestPara.draftTranslatedStable, latestPara.draftTranslatedTail].filter(Boolean).join('')
    : '';

  const mePrimary = latestPara
    ? latestFromMe
      ? [latestPara.sourceText, latestPara.draftSourceTail].filter(Boolean).join(' ')
      : [latestPara.translatedText, latestPara.draftTranslatedStable, latestPara.draftTranslatedTail].filter(Boolean).join('')
    : '';
  const meSecondary = latestPara
    ? latestFromMe
      ? [latestPara.translatedText, latestPara.draftTranslatedStable, latestPara.draftTranslatedTail].filter(Boolean).join('')
      : [latestPara.sourceText, latestPara.draftSourceTail].filter(Boolean).join(' ')
    : '';

  const partnerPrimaryRtl = isRtlCode(partnerLangCode) || hasArabicScript(partnerPrimary);
  const mePrimaryRtl = isRtlCode(myLangCode) || hasArabicScript(mePrimary);

  const partnerSpeaking = isRecording && !isPaused && activeChannel === 'A';
  const meSpeaking = isRecording && !isPaused && activeChannel === 'B';
  const autoListening = isRecording && !isPaused && activeChannel === 'AUTO';

  const pulseScale = isRecording && !isPaused ? 1 + Math.min(0.24, audioLevel * 1.1) : 1;

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--bg-paper)]">
      {/* TOP HALF — Rotated 180° for the person sitting across the table */}
      <section
        aria-label={copy.facePartnerLabel}
        className="flex-1 min-h-0 rotate-180 flex flex-col justify-between px-5 sm:px-10 py-5 sm:py-7 bg-[var(--bg-elevated)]/85 border-t border-[var(--hairline)] select-text"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-console)] text-[11px] font-medium text-[var(--ink-primary)]">
              {copy.facePartnerLabel} · {partnerLangLabel}
            </span>
            {(partnerSpeaking || autoListening) && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent-vermilion)]">
                <span className="w-2 h-2 rounded-full bg-[var(--accent-vermilion)] animate-pulse" />
                <span>{copy.faceListeningNow}</span>
              </span>
            )}
          </div>

          {partnerPrimary && (
            <button
              type="button"
              onClick={() => onSpeakText(partnerPrimary, partnerLangCode, 'B')}
              className="h-8 px-2.5 rounded-[7px] border border-[var(--hairline-strong)] text-[11.5px] font-medium text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:border-[var(--accent-brass)]/40 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>{copy.speak}</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center overflow-y-auto py-2">
          {partnerPrimary ? (
            <div className="max-w-3xl space-y-2.5">
              <p
                dir={partnerPrimaryRtl ? 'rtl' : 'ltr'}
                className={`whitespace-pre-wrap break-words text-[var(--ink-primary)] ${
                  partnerPrimaryRtl
                    ? 'atelier-arabic text-[28px] sm:text-[36px] font-bold leading-[1.65]'
                    : 'text-[24px] sm:text-[32px] font-medium leading-[1.4]'
                }`}
              >
                {partnerPrimary}
                {latestPara?.isLiveStreaming && (
                  <span className="ml-1.5 inline-block h-[0.78em] w-[2px] align-middle bg-[var(--accent-vermilion)] animate-pulse" />
                )}
              </p>
              {partnerSecondary && (
                <p
                  dir={hasArabicScript(partnerSecondary) ? 'rtl' : 'ltr'}
                  className="text-[14px] sm:text-[15.5px] text-[var(--ink-stone)] leading-relaxed"
                >
                  {partnerSecondary}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[15px] text-[var(--ink-stone)] max-w-md">{copy.faceEmptyPartner}</p>
          )}
        </div>

        <div className="flex items-center justify-center pt-2">
          <button
            type="button"
            onClick={() => onTapSpeakSide('partner')}
            className={`relative h-10 px-5 rounded-[8px] text-[13px] font-medium inline-flex items-center gap-2 transition-all cursor-pointer ${
              partnerSpeaking
                ? 'bg-[var(--accent-vermilion)] text-[#F8F3EC]'
                : 'bg-[var(--bg-console)] border border-[var(--hairline-strong)] text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--accent-brass)]'
            }`}
          >
            {partnerSpeaking ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className="w-4 h-4" />}
            <span>{partnerSpeaking ? copy.stop : `${copy.faceTapToSpeak} (${partnerLangLabel})`}</span>
          </button>
        </div>
      </section>

      {/* CENTER DIVIDER — Live Acoustic Meter & Direction Swap */}
      <div className="relative h-11 shrink-0 border-y border-[var(--hairline-strong)] bg-[var(--bg-console)]/95 px-4 flex items-center justify-between gap-3 z-10">
        <div className="flex items-center gap-2 text-[11.5px] font-medium text-[var(--ink-stone)] truncate">
          <span
            className={`w-2 h-2 rounded-full transition-transform ${
              isRecording && !isPaused ? 'bg-[var(--accent-vermilion)]' : 'bg-[var(--accent-brass)]/70'
            }`}
            style={{ transform: `scale(${pulseScale})` }}
          />
          <span className="truncate">
            {statusMessage || `${partnerLangLabel} ⇄ ${myLangLabel}`}
          </span>
        </div>

        <button
          type="button"
          onClick={onSwapLanguages}
          className="h-7 px-3 rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] text-[11.5px] font-medium text-[var(--ink-primary)] hover:border-[var(--accent-brass)]/50 hover:text-[var(--accent-brass)] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span>{copy.swapLanguages}</span>
        </button>
      </div>

      {/* BOTTOM HALF — Upright for You */}
      <section
        aria-label={copy.faceMeLabel}
        className="flex-1 min-h-0 flex flex-col justify-between px-5 sm:px-10 py-5 sm:py-7 pb-[84px] sm:pb-[88px] bg-transparent select-text"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-[6px] border border-[var(--accent-brass)]/30 bg-[var(--accent-brass-soft)] text-[11px] font-medium text-[var(--accent-brass)]">
              {copy.faceMeLabel} · {myLangLabel}
            </span>
            {(meSpeaking || autoListening) && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent-vermilion)]">
                <span className="w-2 h-2 rounded-full bg-[var(--accent-vermilion)] animate-pulse" />
                <span>{copy.faceListeningNow}</span>
              </span>
            )}
          </div>

          {mePrimary && (
            <button
              type="button"
              onClick={() => onSpeakText(mePrimary, myLangCode, 'A')}
              className="h-8 px-2.5 rounded-[7px] border border-[var(--hairline-strong)] text-[11.5px] font-medium text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:border-[var(--accent-brass)]/40 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>{copy.speak}</span>
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center overflow-y-auto py-2">
          {mePrimary ? (
            <div className="max-w-3xl space-y-2.5">
              <p
                dir={mePrimaryRtl ? 'rtl' : 'ltr'}
                className={`whitespace-pre-wrap break-words text-[var(--ink-primary)] ${
                  mePrimaryRtl
                    ? 'atelier-arabic text-[28px] sm:text-[36px] font-bold leading-[1.65]'
                    : 'text-[24px] sm:text-[32px] font-medium leading-[1.4]'
                }`}
              >
                {mePrimary}
                {latestPara?.isLiveStreaming && (
                  <span className="ml-1.5 inline-block h-[0.78em] w-[2px] align-middle bg-[var(--accent-vermilion)] animate-pulse" />
                )}
              </p>
              {meSecondary && (
                <p
                  dir={hasArabicScript(meSecondary) ? 'rtl' : 'ltr'}
                  className="text-[14px] sm:text-[15.5px] text-[var(--ink-stone)] leading-relaxed"
                >
                  {meSecondary}
                </p>
              )}
            </div>
          ) : (
            <p className="text-[15px] text-[var(--ink-stone)] max-w-md">{copy.faceEmptyMe}</p>
          )}
        </div>

        <div className="flex items-center justify-center pt-2">
          <button
            type="button"
            onClick={() => onTapSpeakSide('me')}
            className={`relative h-10 px-5 rounded-[8px] text-[13px] font-medium inline-flex items-center gap-2 transition-all cursor-pointer ${
              meSpeaking
                ? 'bg-[var(--accent-vermilion)] text-[#F8F3EC]'
                : 'bg-[var(--accent-brass)] text-[var(--i2-on-brand)] hover:opacity-92'
            }`}
          >
            {meSpeaking ? <Square className="w-3.5 h-3.5 fill-current" /> : <Mic className="w-4 h-4" />}
            <span>{meSpeaking ? copy.stop : `${copy.faceTapToSpeak} (${myLangLabel})`}</span>
          </button>
        </div>
      </section>
    </div>
  );
};

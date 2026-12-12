/**
 * ONE Live Interpreter voice-activity detection tuning.
 *
 * Keep a responsive default, but do not use the same endpoint for every language:
 * Arabic conversational turns commonly contain longer clause/breath pauses.
 * The input ASR language hint is based ONLY on the spoken/source language;
 * the target language must never bias recognition of the microphone audio.
 */
export const LIVE_ACTIVITY_DETECTION = Object.freeze({
  disabled: false,
  prefixPaddingMs: 120,
  silenceDurationMs: 750,
});

const SOURCE_LANGUAGE_HINT_RE = /^[a-z]{2,3}$/i;

/** Return only a known spoken-language hint. "auto" deliberately means no hint. */
export function resolveLiveInputLanguageHints(sourceLanguage: string): string[] {
  const value = String(sourceLanguage || '').trim().toLowerCase();
  if (!value || value === 'auto' || value === 'und') return [];
  const primary = value.split('-')[0];
  return SOURCE_LANGUAGE_HINT_RE.test(primary) ? [primary] : [];
}

/** Per-language speech endpoint: preserve Arabic clause pauses without slowing CJK/English. */
export function resolveLiveActivityDetection(sourceLanguage: string) {
  const language = String(sourceLanguage || '').trim().toLowerCase().split('-')[0];
  const silenceDurationMs =
    language === 'ar' ? 800
    : language === 'zh' || language === 'yue' ? 600
    : language === 'en' ? 700
    : 750;

  return {
    ...LIVE_ACTIVITY_DETECTION,
    silenceDurationMs,
    // LOW is deliberately less eager to close at breath pauses or clause boundaries.
    endSpeechSensitivity: 'low' as const,
  };
}

/**
 * The transcribe-only fallback can deliver several completed ASR chunks for one spoken
 * thought. Debounce long enough to join natural pauses, but flush promptly at a sentence end.
 */
export function resolveFallbackTranslationFlushDelay(sourceLanguage: string, text: string): number {
  if (/[.!?。！？؟۔]\s*$/u.test(String(text || '').trim())) return 500;
  const language = String(sourceLanguage || '').trim().toLowerCase().split('-')[0];
  if (language === 'ar') return 1050;
  if (language === 'zh' || language === 'yue') return 700;
  if (language === 'en') return 800;
  return 900;
}

/** Server-side fallback flush windows; punctuation flush should not split natural pauses. */
export const LIVE_TRANSLATION_FINALIZE_DELAYS = Object.freeze({
  terminalPunctuationMs: 600,
  naturalPauseMs: 900,
});

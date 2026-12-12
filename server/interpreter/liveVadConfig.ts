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

const LANGUAGE_HINT_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;

/**
 * Return BCP-47 hints for the languages that may be heard on the shared microphone.
 * In AUTO/bidirectional mode either participant can speak into the same stream, so
 * both sides of the selected pair may be present. An "auto" value is not forced.
 */
export function resolveLiveInputLanguageHints(
  sourceLanguage: string,
  targetLanguage: string,
): string[] {
  const toBcp47 = (raw: string): string | null => {
    const value = String(raw || '').trim().replace(/_/g, '-');
    if (!value || /^(?:auto|detect|und)$/i.test(value) || !LANGUAGE_HINT_RE.test(value)) return null;
    const parts = value.split('-');
    const language = parts[0].toLowerCase();
    const region = parts.slice(1).map((part) => part.length === 2 ? part.toUpperCase() : part).join('-');
    // ONE's Chinese option means Simplified Mandarin; Gemini 4 documents zh-Hans.
    if (language === 'zh') {
      const territory = parts[1]?.toUpperCase();
      return ['TW', 'HK', 'MO'].includes(territory || '') ? 'zh-Hant' : 'zh-Hans';
    }
    return region ? `${language}-${region}` : language;
  };

  return [...new Set(
    [sourceLanguage, targetLanguage]
      .map(toBcp47)
      .filter((value): value is string => Boolean(value)),
  )];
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
 * Streaming transcript flush window shared by direct-live caption safety finalization and
 * the transcribe-only fallback. Join natural pauses, but flush promptly at sentence endings.
 */
export function resolveFallbackTranslationFlushDelay(sourceLanguage: string, text: string): number {
  if (/[.!?。！？؟۔]\s*$/u.test(String(text || '').trim())) return 500;
  const language = String(sourceLanguage || '').trim().toLowerCase().split('-')[0];
  if (language === 'ar') return 1050;
  if (language === 'zh' || language === 'yue') return 700;
  if (language === 'en') return 800;
  return 900;
}


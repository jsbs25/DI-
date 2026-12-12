/**
 * ONE Live Interpreter voice-activity detection tuning.
 *
 * Google Live API guidance recommends a 500–800ms silence window for a balance
 * between natural pauses and response latency. Keep the setting centralized
 * and covered by a test so a future latency tweak does not silently reintroduce
 * fragmented phrases.
 */
export const LIVE_ACTIVITY_DETECTION = Object.freeze({
  disabled: false,
  prefixPaddingMs: 120,
  silenceDurationMs: 600,
});

/** Server-side fallback flush windows; keep punctuation flush from splitting natural pauses. */
export const LIVE_TRANSLATION_FINALIZE_DELAYS = Object.freeze({
  terminalPunctuationMs: 600,
  naturalPauseMs: 900,
});

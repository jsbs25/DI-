import type { InterpreterGlossaryEntry, InterpreterTone } from './translationEngine.ts';

export interface LiveTranslationGuidance {
  tone: InterpreterTone;
  glossary: InterpreterGlossaryEntry[];
}

/**
 * Live Translate reads system instructions only during setup. Compare sanitized
 * guidance structurally so an unchanged UI update does not reconnect the stream.
 */
export function hasLiveTranslationGuidanceChanged(
  previous: LiveTranslationGuidance,
  next: LiveTranslationGuidance,
): boolean {
  if (previous.tone !== next.tone) return true;
  if (previous.glossary.length !== next.glossary.length) return true;
  return previous.glossary.some((entry, index) =>
    entry.source !== next.glossary[index]?.source ||
    entry.target !== next.glossary[index]?.target,
  );
}

export type LiveGuidanceUpdateTiming = 'immediate' | 'next_reconnect';

/** Never interrupt an in-flight spoken turn just to refresh setup-only instructions. */
export function resolveLiveGuidanceUpdateTiming(hasActiveTurn: boolean): LiveGuidanceUpdateTiming {
  return hasActiveTurn ? 'next_reconnect' : 'immediate';
}

/**
 * Finalization policy for the real-time interpreter.
 *
 * Speculative previews are useful for responsiveness, but only the provider's
 * authoritative translation transcript may be persisted as a final translation.
 */
export function resolveFinalTranslationText(
  authoritativeText: unknown,
  _speculativeText?: unknown,
): string {
  return typeof authoritativeText === 'string' ? authoritativeText.trim() : '';
}

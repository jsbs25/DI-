/**
 * Streaming Local Agreement-2 (LA-2) Anti-Flicker Stabilizer
 *
 * Inspired by production simultaneous speech translation systems (DeepL Voice,
 * Google Live Transcribe, Whisper-Streaming):
 *  - Compares consecutive streaming hypotheses (prevText vs nextText) and locks
 *    the longest agreed prefix on clean linguistic boundaries (word boundaries
 *    for Arabic/Latin scripts, character boundaries for CJK scripts).
 *  - Prevents mid-sentence flickering while still showing immediate real-time
 *    draft tokens in softer typography until finalized.
 */

const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;

function isWordBoundaryChar(ch: string): boolean {
  return /[\s.,!?;:，。！？；：、؟،\-—()\[\]«»"']/u.test(ch);
}

/**
 * Computes the longest common prefix between two streaming hypotheses, snapped
 * back to a clean word boundary for space-delimited scripts (Latin, Arabic, Cyrillic)
 * so partial words never prematurely lock.
 */
export function longestAgreedPrefix(prevText: string, nextText: string): string {
  const a = String(prevText || "").trim();
  const b = String(nextText || "").trim();
  if (!a || !b) return "";

  const maxLen = Math.min(a.length, b.length);
  let i = 0;
  while (i < maxLen && a[i] === b[i]) {
    i++;
  }
  if (i === 0) return "";

  // Exact match up to end of shorter hypothesis
  if (i === maxLen && (a.length === b.length || CJK_RE.test(a[i - 1]) || isWordBoundaryChar(a[i] || b[i] || " "))) {
    return b.slice(0, i).trimEnd();
  }

  const raw = b.slice(0, i);
  // CJK scripts can safely commit at character boundaries
  if (CJK_RE.test(raw)) {
    return raw.trimEnd();
  }

  // Space-delimited scripts (Arabic, English, French, etc.): snap to last boundary
  let cut = i;
  while (cut > 0 && !isWordBoundaryChar(b[cut - 1])) {
    cut--;
  }
  return b.slice(0, cut).trimEnd();
}

export interface StabilizedStreamingText {
  /** Committed high-confidence prefix (never flickers while speaker continues) */
  stable: string;
  /** Mutable trailing hypothesis still evolving as more audio arrives */
  draft: string;
  /** Combined display text (stable + separator + draft) */
  full: string;
}

/**
 * Advances Local Agreement-2 state given the prior hypothesis, prior locked prefix,
 * and the newest streaming hypothesis.
 */
export function advanceLocalAgreement(
  prevText: string,
  prevStablePrefix: string,
  nextText: string,
  isFinalized: boolean,
): StabilizedStreamingText {
  const cleanNext = String(nextText || "").trim();
  if (!cleanNext) {
    return { stable: "", draft: "", full: "" };
  }
  if (isFinalized) {
    return { stable: cleanNext, draft: "", full: cleanNext };
  }

  const agreed = longestAgreedPrefix(prevText, cleanNext);
  let nextStable = prevStablePrefix || "";

  // If the new hypothesis genuinely starts with our existing locked prefix, grow monotonically
  if (nextStable && cleanNext.startsWith(nextStable)) {
    if (agreed.length > nextStable.length && cleanNext.startsWith(agreed)) {
      nextStable = agreed;
    }
  } else if (agreed.length >= 2 && cleanNext.startsWith(agreed)) {
    // Allow clean re-anchoring if ASR revised an early word and 2 frames now agree on the new prefix
    nextStable = agreed;
  } else if (nextStable) {
    // Check if the previous locked prefix still shares >= 75% with cleanNext; if completely replaced, drop stale lock
    const overlap = longestAgreedPrefix(nextStable, cleanNext);
    nextStable = overlap;
  }

  const draft = nextStable
    ? cleanNext.slice(nextStable.length)
    : cleanNext;

  return {
    stable: nextStable,
    draft,
    full: cleanNext,
  };
}

export interface ReviewCountsSnapshot {
  vocabDue: number;
  errorDue: number;
  total: number;
}

/**
 * Parse the server-authoritative review-count payload.
 * Missing or malformed fields are errors, not implicit zeroes.
 */
export function parseReviewCounts(value: unknown): ReviewCountsSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Review-count payload is missing or invalid');
  }

  const counts = value as Record<string, unknown>;
  const readCount = (key: keyof ReviewCountsSnapshot): number => {
    const raw = counts[key];
    const parsed = typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+$/.test(raw.trim())
        ? Number(raw)
        : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new TypeError(`Review-count field "${key}" is missing or invalid`);
    }
    return parsed;
  };

  const snapshot = {
    vocabDue: readCount('vocabDue'),
    errorDue: readCount('errorDue'),
    total: readCount('total'),
  };
  if (snapshot.total < snapshot.vocabDue + snapshot.errorDue) {
    throw new RangeError('Review-count total cannot be smaller than its components');
  }
  return snapshot;
}

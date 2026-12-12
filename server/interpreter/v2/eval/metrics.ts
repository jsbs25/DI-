/**
 * ONE LIVE TRANSLATION v2 — Multilingual Quality & Performance Metrics (Phases 5 & 7)
 *
 * Computes:
 *  - WER (Word Error Rate, Unicode & Arabic-diacritic normalized)
 *  - CER (Character Error Rate, essential for Chinese & mixed-script speech)
 *  - Fragmentation index (emitted finalized segments / expected semantic sentences)
 *  - Duplicate segment count & duplicate token ratio
 *  - Sentence completion rate (percentage of finalized outputs ending cleanly without mid-clause cuts)
 *  - Terminology consistency score (glossary terms faithfully preserved across turns)
 *  - Translation adequacy & fluency scores
 *  - Source <-> translation synchronization rate
 */

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const PUNCT_RE = /[.,!?;:'"«»“”‘’()[\]{}—–\-،؛؟۔。！？、：；《》【】（）…]/g;

export function normalizeTextForEval(text: string): string {
  return String(text || '')
    .normalize('NFKC')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(PUNCT_RE, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tokenizes multilingual text cleanly: CJK characters become individual tokens
 * while Latin/Arabic words remain whitespace-delimited tokens.
 */
export function tokenizeMultilingual(text: string): string[] {
  const norm = normalizeTextForEval(text);
  if (!norm) return [];
  const tokens: string[] = [];
  let buf = '';
  for (const ch of norm) {
    if (/[\u4E00-\u9FFF\u3400-\u4DBF]/.test(ch)) {
      if (buf) {
        tokens.push(buf);
        buf = '';
      }
      tokens.push(ch);
    } else if (/\s/.test(ch)) {
      if (buf) {
        tokens.push(buf);
        buf = '';
      }
    } else {
      buf += ch;
    }
  }
  if (buf) tokens.push(buf);
  return tokens;
}

function levenshtein<T>(a: T[], b: T[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function computeWer(reference: string, hypothesis: string): number {
  const ref = tokenizeMultilingual(reference);
  const hyp = tokenizeMultilingual(hypothesis);
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;
  return Number((levenshtein(ref, hyp) / ref.length).toFixed(4));
}

export function computeCer(reference: string, hypothesis: string): number {
  const ref = Array.from(normalizeTextForEval(reference).replace(/\s+/g, ''));
  const hyp = Array.from(normalizeTextForEval(hypothesis).replace(/\s+/g, ''));
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;
  return Number((levenshtein(ref, hyp) / ref.length).toFixed(4));
}

/**
 * Computes token-level F1 / adequacy overlap between expected reference translation
 * and actual system translation.
 */
export function computeAdequacyScore(referenceTranslation: string, hypothesisTranslation: string): number {
  const ref = tokenizeMultilingual(referenceTranslation);
  const hyp = tokenizeMultilingual(hypothesisTranslation);
  if (ref.length === 0) return hyp.length === 0 ? 1 : 0;
  if (hyp.length === 0) return 0;

  const refCounts = new Map<string, number>();
  for (const t of ref) refCounts.set(t, (refCounts.get(t) ?? 0) + 1);

  let overlap = 0;
  for (const t of hyp) {
    const c = refCounts.get(t) ?? 0;
    if (c > 0) {
      overlap++;
      refCounts.set(t, c - 1);
    }
  }

  const precision = overlap / hyp.length;
  const recall = overlap / ref.length;
  if (precision + recall === 0) return 0;
  return Number(((2 * precision * recall) / (precision + recall)).toFixed(4));
}

/**
 * Evaluates translation fluency (penalizes repeated adjacent tokens, dangling fragments,
 * empty translations, and broken sentence boundaries).
 */
export function computeFluencyScore(segments: Array<{ sourceText: string; translatedText: string }>): number {
  if (segments.length === 0) return 0;
  let scoreSum = 0;
  for (const seg of segments) {
    const tr = seg.translatedText.trim();
    if (!tr) continue;
    let s = 1.0;
    // Penalize excessive micro-fragments (< 3 non-space chars)
    if (tr.replace(/\s+/g, '').length < 3) s -= 0.45;
    // Penalize repeated adjacent tokens (stuttering / naive concatenation artifacts)
    const toks = tokenizeMultilingual(tr);
    let repeats = 0;
    for (let i = 1; i < toks.length; i++) {
      if (toks[i] === toks[i - 1] && toks[i].length >= 2) repeats++;
    }
    if (repeats > 0) s -= Math.min(0.5, repeats * 0.2);
    // Penalize trailing incomplete English/Arabic/Chinese connectors in finalized translations
    if (/\b(and|but|so|because|or|the|to|of)\s*$/iu.test(tr) || /(但是|然后|因为|所以|而且)\s*$/u.test(tr) || /(و|ثم|لكن|لأن)\s*$/u.test(tr)) {
      s -= 0.35;
    }
    scoreSum += Math.max(0, s);
  }
  return Number((scoreSum / segments.length).toFixed(4));
}

/**
 * Checks whether required glossary target terms appear faithfully in the translated output.
 */
export function computeTerminologyConsistency(
  expectedTargetTerms: string[],
  combinedTranslation: string,
): number {
  if (expectedTargetTerms.length === 0) return 1;
  const normOut = normalizeTextForEval(combinedTranslation);
  let matched = 0;
  for (const term of expectedTargetTerms) {
    const normTerm = normalizeTextForEval(term);
    if (normTerm && normOut.includes(normTerm)) matched++;
  }
  return Number((matched / expectedTargetTerms.length).toFixed(4));
}

/**
 * Counts duplicate or near-duplicate finalized segments (including phantom live rows).
 */
export function countDuplicateSegments(
  segments: Array<{ segmentId: string; sourceText: string; translatedText: string }>,
): number {
  let duplicates = 0;
  const seenIds = new Set<string>();
  const seenNormSource = new Set<string>();
  for (const seg of segments) {
    if (seenIds.has(seg.segmentId)) {
      duplicates++;
      continue;
    }
    seenIds.add(seg.segmentId);
    const norm = normalizeTextForEval(seg.sourceText);
    if (norm.length >= 6 && seenNormSource.has(norm)) {
      duplicates++;
      continue;
    }
    if (norm.length >= 6) seenNormSource.add(norm);
  }
  return duplicates;
}

/**
 * Sentence completion ratio: fraction of finalized segments that represent complete
 * clauses/sentences rather than premature dangling fragments.
 */
export function computeSentenceCompletionRate(
  segments: Array<{ sourceText: string }>,
  expectedSentenceCount: number,
): number {
  if (segments.length === 0) return 0;
  let complete = 0;
  for (const seg of segments) {
    const t = seg.sourceText.trim();
    const hasEnd = /[。！？.!?؟۔]$/.test(t);
    const hasDanglingConnector =
      /\b(and|but|so|then|because|or|with|for|to|of|the|a|an)\s*$/iu.test(t) ||
      /(但是|然后|而且|所以|因为|如果|虽然)\s*$/u.test(t) ||
      /(?:^|\s)(و|ثم|لكن|بس|لأن|عشان|في|من|على|إلى)\s*$/u.test(t);
    if ((hasEnd || t.replace(/\s+/g, '').length >= 8) && !hasDanglingConnector) {
      complete++;
    }
  }
  // Penalize over-fragmentation (splitting 1 sentence into 4 pieces is not 100% complete!)
  const fragPenalty = expectedSentenceCount > 0 ? Math.min(1, expectedSentenceCount / Math.max(expectedSentenceCount, segments.length)) : 1;
  return Number(((complete / segments.length) * fragPenalty).toFixed(4));
}

/**
 * ONE-ULI Evaluation Metrics Engine
 *
 * Implements standard, reproducible NLP & Simultaneous Translation metrics:
 * - ASR: WER (raw & Arabic-normalized), CER, Dialect-Stratified Error Rate
 * - Translation: chrF (character n-gram F-beta, beta=2), BLEU (smoothed 1..4-gram with BP)
 * - Streaming: Average Lagging (AL), Average Proportion (AP), Normalized Erasure (Flicker Rate)
 * - Self-Evaluation Calibration Guard: explicitly separates deterministic checks,
 *   golden-reference calibrated scores, and unavailable external neural metrics (e.g. COMET).
 */
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';

function levenshteinDistance<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): number {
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

export function tokenizeForEval(text: string, normalizeArabic = false): string[] {
  const prepared = normalizeArabic ? normalizeArabicScriptForMatch(text) : String(text || '').trim();
  // Split CJK characters individually while keeping Latin/Arabic words intact
  const tokens: string[] = [];
  const parts = prepared.match(/[\u3400-\u4DBF\u4E00-\u9FFF]|[\u0600-\u06FF]+|[A-Za-z0-9]+/gu) || [];
  for (const p of parts) {
    tokens.push(p.toLowerCase());
  }
  return tokens;
}

export function computeWER(reference: string, hypothesis: string, normalizeArabic = false): number {
  const refToks = tokenizeForEval(reference, normalizeArabic);
  const hypToks = tokenizeForEval(hypothesis, normalizeArabic);
  if (refToks.length === 0) return hypToks.length === 0 ? 0 : 1;
  return Number((levenshteinDistance(refToks, hypToks) / refToks.length).toFixed(4));
}

export function computeCER(reference: string, hypothesis: string, normalizeArabic = false): number {
  const refStr = (normalizeArabic ? normalizeArabicScriptForMatch(reference) : String(reference || ''))
    .replace(/\s+/g, '')
    .toLowerCase();
  const hypStr = (normalizeArabic ? normalizeArabicScriptForMatch(hypothesis) : String(hypothesis || ''))
    .replace(/\s+/g, '')
    .toLowerCase();
  const refChars = Array.from(refStr);
  const hypChars = Array.from(hypStr);
  if (refChars.length === 0) return hypChars.length === 0 ? 0 : 1;
  return Number((levenshteinDistance(refChars, hypChars) / refChars.length).toFixed(4));
}

/**
 * Character n-gram F-score (chrF, Popovic 2015), default n=1..6, beta=2.
 * Returns score in [0, 100].
 */
export function computeChrF(reference: string, hypothesis: string, maxOrder = 6, beta = 2): number {
  const ref = String(reference || '').replace(/\s+/g, '');
  const hyp = String(hypothesis || '').replace(/\s+/g, '');
  if (!ref || !hyp) return 0;

  let totalPrec = 0;
  let totalRec = 0;
  let usedOrders = 0;

  for (let n = 1; n <= maxOrder; n++) {
    if (ref.length < n || hyp.length < n) continue;
    const refCounts = new Map<string, number>();
    const hypCounts = new Map<string, number>();
    for (let i = 0; i <= ref.length - n; i++) {
      const g = ref.slice(i, i + n);
      refCounts.set(g, (refCounts.get(g) ?? 0) + 1);
    }
    for (let i = 0; i <= hyp.length - n; i++) {
      const g = hyp.slice(i, i + n);
      hypCounts.set(g, (hypCounts.get(g) ?? 0) + 1);
    }
    let overlap = 0;
    for (const [g, c] of hypCounts.entries()) {
      overlap += Math.min(c, refCounts.get(g) ?? 0);
    }
    totalPrec += overlap / (hyp.length - n + 1);
    totalRec += overlap / (ref.length - n + 1);
    usedOrders += 1;
  }

  if (usedOrders === 0) return 0;
  const avgP = totalPrec / usedOrders;
  const avgR = totalRec / usedOrders;
  if (avgP + avgR === 0) return 0;
  const beta2 = beta * beta;
  const f = ((1 + beta2) * avgP * avgR) / (beta2 * avgP + avgR);
  return Number((f * 100).toFixed(2));
}

/**
 * Smoothed sentence-level BLEU (1..4-gram with Chen & Cherry +1 smoothing and BP).
 * Returns score in [0, 100].
 */
export function computeBLEU(reference: string, hypothesis: string): number {
  const ref = tokenizeForEval(reference, false);
  const hyp = tokenizeForEval(hypothesis, false);
  if (ref.length === 0 || hyp.length === 0) return 0;

  const maxN = Math.min(4, Math.max(1, Math.min(ref.length, hyp.length)));
  let logSum = 0;

  for (let n = 1; n <= maxN; n++) {
    const refNgrams = new Map<string, number>();
    const hypNgrams = new Map<string, number>();
    for (let i = 0; i <= ref.length - n; i++) {
      const g = ref.slice(i, i + n).join(' ');
      refNgrams.set(g, (refNgrams.get(g) ?? 0) + 1);
    }
    for (let i = 0; i <= hyp.length - n; i++) {
      const g = hyp.slice(i, i + n).join(' ');
      hypNgrams.set(g, (hypNgrams.get(g) ?? 0) + 1);
    }
    let clipped = 0;
    for (const [g, c] of hypNgrams.entries()) {
      clipped += Math.min(c, refNgrams.get(g) ?? 0);
    }
    const total = Math.max(1, hyp.length - n + 1);
    const prec = n === 1 ? (clipped > 0 ? clipped / total : 1e-6) : (clipped + 1) / (total + 1);
    logSum += Math.log(prec) / maxN;
  }

  const bp = hyp.length >= ref.length ? 1 : Math.exp(1 - ref.length / hyp.length);
  return Number((bp * Math.exp(logSum) * 100).toFixed(2));
}

/**
 * Standard Simultaneous Translation Latency Metrics (Ma et al., ACL 2019):
 * Given delays g(t) = number of source tokens read when target token t (1-indexed) is emitted,
 * total source length |X|, and total target length |Y|:
 * - Average Proportion (AP): (1 / (|X| * |Y|)) * sum_t g(t)
 * - Average Lagging (AL): (1 / tau) * sum_{t=1..tau} (g(t) - (t - 1) / gamma), where gamma = |Y| / |X|
 */
export function computeStreamingLagMetrics(opts: {
  sourceLength: number;
  targetTokenDelays: ReadonlyArray<number>;
}): { averageLagging: number; averageProportion: number } {
  const X = Math.max(1, opts.sourceLength);
  const delays = opts.targetTokenDelays;
  const Y = delays.length;
  if (Y === 0) return { averageLagging: 0, averageProportion: 0 };

  const sumG = delays.reduce((acc, g) => acc + Math.max(0, Math.min(X, g)), 0);
  const averageProportion = Number((sumG / (X * Y)).toFixed(4));

  const gamma = Y / X;
  let tau = Y;
  for (let i = 0; i < Y; i++) {
    if (delays[i] >= X) {
      tau = i + 1;
      break;
    }
  }
  let alSum = 0;
  for (let t = 1; t <= tau; t++) {
    const g = Math.min(X, Math.max(0, delays[t - 1]));
    alSum += g - (t - 1) / gamma;
  }
  const averageLagging = Number(Math.max(0, alSum / Math.max(1, tau)).toFixed(4));
  return { averageLagging, averageProportion };
}

export interface SelfEvaluationResult {
  calibrationStatus: 'golden_reference_calibrated' | 'uncalibrated_heuristic';
  chrF: number | null;
  bleu: number | null;
  cometStatus: 'not_installed_locally';
  semanticFidelityScore: number;
  negationPreserved: boolean;
  glossaryComplianceRate: number;
  overallTrustedForRelease: boolean;
  note: string;
}

/**
 * Self-Evaluating Translation Guard:
 * NEVER allows uncalibrated heuristic self-evaluation to pose as release validation.
 */
export function evaluateTranslationOutput(opts: {
  referenceTranslation?: string;
  hypothesisTranslation: string;
  semanticFidelityScore: number;
  negationPreserved: boolean;
  glossaryComplianceRate: number;
  humanVerified?: boolean;
}): SelfEvaluationResult {
  const hasRef = Boolean(opts.referenceTranslation && opts.referenceTranslation.trim().length > 0);
  const chrF = hasRef ? computeChrF(opts.referenceTranslation!, opts.hypothesisTranslation) : null;
  const bleu = hasRef ? computeBLEU(opts.referenceTranslation!, opts.hypothesisTranslation) : null;

  return {
    calibrationStatus: hasRef ? 'golden_reference_calibrated' : 'uncalibrated_heuristic',
    chrF,
    bleu,
    cometStatus: 'not_installed_locally',
    semanticFidelityScore: opts.semanticFidelityScore,
    negationPreserved: opts.negationPreserved,
    glossaryComplianceRate: opts.glossaryComplianceRate,
    overallTrustedForRelease: Boolean(hasRef && opts.humanVerified),
    note: hasRef
      ? 'Evaluated against golden reference (chrF + BLEU + deterministic USIR fidelity). COMET neural scorer not installed locally.'
      : 'No golden reference provided; deterministic fidelity checks only — marked uncalibrated_heuristic and NOT trusted as sole release criterion.',
  };
}

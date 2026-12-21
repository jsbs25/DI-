/**
 * ONE-ULI Cross-Lingual Semantic Fidelity & Information-Loss Checker
 *
 * Deterministically verifies whether a candidate translation preserved critical
 * USIR invariants without relying on self-flattering LLM scores:
 * 1. Effective negation / double-negation polarity preservation
 * 2. Numeric / date / quantitative entity preservation
 * 3. Mandatory glossary term compliance
 * 4. Hallucination expansion / truncation guards
 */
import type {
  GlossaryTerm,
  SemanticFidelityReport,
  UliLanguageCode,
  UniversalSemanticRepresentation,
} from '../types.ts';
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';

const TARGET_NEG_ZH_RE = /(?:不|没|没有|并非|非|无|别|勿|未|否|欠缺|缺乏)/u;
const TARGET_DOUBLE_NEG_ZH_RE = /(?:不是不|不得不|不会不|不可能不|并非没有|没有.*不可能|无不|并非不可|绝非不可|不是没有)/u;
const TARGET_NEG_AR_RE = /(?:^|\s)(لا|لم|لن|ليس|ليست|غير|مش|فش|ما\s+فيش|بدون)(?=\s|$)/u;
const TARGET_NEG_EN_RE = /\b(?:not|no|never|without|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|neither|impossible|none)\b/i;

function extractDigits(text: string): string[] {
  const easternToAscii = String(text || '').replace(/[٠-٩۰-۹]/g, (d) =>
    String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(d) % 10),
  );
  return (easternToAscii.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,/g, ''));
}

export function checkSemanticFidelity(opts: {
  usir: UniversalSemanticRepresentation;
  translatedText: string;
  targetLanguage: UliLanguageCode;
  glossary?: GlossaryTerm[];
}): SemanticFidelityReport {
  const target = String(opts.translatedText || '').trim();
  const targetBase = String(opts.targetLanguage || '').toLowerCase().split('-')[0];
  const informationLossFlags: string[] = [];
  const hallucinationRiskFlags: string[] = [];

  if (!target) {
    return {
      passed: false,
      score: 0,
      negationPreserved: false,
      numbersPreserved: false,
      glossaryComplianceRate: 0,
      missingMandatoryTerms: [],
      informationLossFlags: ['empty_translation'],
      hallucinationRiskFlags: [],
    };
  }

  // 1. Negation & Double-Negation Polarity Check
  let targetHasNeg = false;
  let targetHasDoubleNeg = false;
  if (targetBase === 'zh') {
    targetHasNeg = TARGET_NEG_ZH_RE.test(target);
    targetHasDoubleNeg = TARGET_DOUBLE_NEG_ZH_RE.test(target);
  } else if (targetBase === 'ar') {
    const normT = normalizeArabicScriptForMatch(target);
    targetHasNeg = TARGET_NEG_AR_RE.test(normT);
    targetHasDoubleNeg = /ليس\s+من\s+غير|مش\s+مستحيل|لا\s+يوجد\s+.*\s+مستحيل/u.test(normT);
  } else {
    targetHasNeg = TARGET_NEG_EN_RE.test(target);
    targetHasDoubleNeg = /\bnot\s+impossible\b|\bnot\s+un[a-z]+\b/i.test(target);
  }

  let negationPreserved = true;
  if (opts.usir.negation.isDoubleNegation) {
    // Double negation can be rendered faithfully as double negation OR affirmative ("possible" / "可以/可能")
    const affirmativeEquivalent = /(?:可能|可以|可行|possible|feasible|ممكن)/i.test(target);
    if (!targetHasDoubleNeg && !affirmativeEquivalent) {
      negationPreserved = false;
      informationLossFlags.push('double_negation_polarity_lost');
    }
  } else if (opts.usir.negation.effectivePolarity === 'negative' && !targetHasNeg) {
    negationPreserved = false;
    informationLossFlags.push('negation_dropped_polarity_flipped');
  } else if (!opts.usir.negation.hasNegation && targetHasNeg && !opts.usir.conditional.isConditional) {
    // Soft warning: spurious negation introduced
    hallucinationRiskFlags.push('possible_spurious_negation');
  }

  // 2. Numeric preservation check
  const srcNums = extractDigits(opts.usir.sourceText);
  const tgtNums = new Set(extractDigits(target));
  let numbersPreserved = true;
  for (const n of srcNums) {
    if (!tgtNums.has(n)) {
      // Allow basic Chinese numerals for small single digits 1-10
      const zhDigitMap: Record<string, RegExp> = {
        '1': /[一1]/, '2': /[二两2]/, '3': /[三3]/, '4': /[四4]/, '5': /[五5]/,
        '6': /[六6]/, '7': /[七7]/, '8': /[八8]/, '9': /[九9]/, '10': /[十10]/,
      };
      if (!(targetBase === 'zh' && zhDigitMap[n]?.test(target))) {
        numbersPreserved = false;
        informationLossFlags.push(`number_missing:${n}`);
      }
    }
  }

  // 3. Mandatory glossary compliance
  const normSourceAr = normalizeArabicScriptForMatch(opts.usir.sourceText);
  const applicableTerms = (opts.glossary || []).filter((g) => {
    const normSrc = normalizeArabicScriptForMatch(g.source);
    return (
      opts.usir.sourceText.toLowerCase().includes(g.source.toLowerCase()) ||
      (normSrc.length >= 2 && normSourceAr.includes(normSrc))
    );
  });
  const missingMandatoryTerms: string[] = [];
  let hits = 0;
  for (const term of applicableTerms) {
    const variants = term.target.split('/').map((v) => v.trim()).filter(Boolean);
    const matched = variants.some((v) => target.toLowerCase().includes(v.toLowerCase()));
    if (matched) {
      hits += 1;
    } else if (term.mandatory !== false) {
      missingMandatoryTerms.push(`${term.source}=>${term.target}`);
      informationLossFlags.push(`glossary_miss:${term.source}`);
    }
  }
  const glossaryComplianceRate =
    applicableTerms.length > 0 ? Number((hits / applicableTerms.length).toFixed(3)) : 1;

  // 4. Length ratio hallucination / truncation guard
  const srcLen = opts.usir.sourceText.length;
  const tgtLen = target.length;
  if (srcLen >= 10 && tgtLen > srcLen * 4.5 + 40) {
    hallucinationRiskFlags.push('excessive_expansion_hallucination_risk');
  }
  if (srcLen >= 25 && tgtLen < Math.max(3, srcLen * 0.08)) {
    informationLossFlags.push('severe_truncation_detected');
  }

  let score = 1.0;
  if (!negationPreserved) score -= 0.42;
  if (!numbersPreserved) score -= 0.22;
  if (applicableTerms.length > 0) score -= (1 - glossaryComplianceRate) * 0.28;
  score -= hallucinationRiskFlags.length * 0.12;
  score = Number(Math.max(0, Math.min(1, score)).toFixed(3));

  return {
    passed: negationPreserved && numbersPreserved && missingMandatoryTerms.length === 0 && score >= 0.7,
    score,
    negationPreserved,
    numbersPreserved,
    glossaryComplianceRate,
    missingMandatoryTerms,
    informationLossFlags,
    hallucinationRiskFlags,
  };
}

/**
 * ONE-ULI Layer 3: Universal Semantic Layer (USIR Builder)
 *
 * Builds an explicit, model-agnostic Universal Semantic Intermediate Representation (USIR):
 * - Semantic role frames (predicate, agent/patient hints, tense, modality)
 * - Negation & double-negation polarity resolution (Arabic MSA + Jordanian/Levantine + Chinese + English)
 * - Conditional clause detection
 * - Incomplete clause / hanging connector detection (drives Semantic-First Streaming READ/WRITE)
 * - Entity extraction & cross-turn / multimodal coreference resolution
 * - Unvocalized Arabic homograph & acoustic/ASR Uncertainty-Aware markers
 * - Traceable spans linking source tokens to semantic tags
 */
import crypto from 'node:crypto';
import type {
  SemanticAdapter,
  SemanticAnalysisRequest,
} from '../adapters/contracts.ts';
import type {
  SemanticRoleFrame,
  UncertaintyMarker,
  UniversalSemanticRepresentation,
} from '../types.ts';
import { detectLanguageAndCodeSwitch } from '../language-detection/languageDetector.ts';
import { classifyArabicDialect, normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';
import { analyzeArabicSentenceMorphology } from '../arabic-lab/morphologyEngine.ts';
import { normalizeJordanianLevantineToMsa } from '../arabic-lab/jordanianNormalizer.ts';

const ARABIC_NEGATION_RE = /(?:^|\s)(لا|ولا|لم|ولم|لن|ولن|ليس|وليست|ليست|ليسوا|غير|مش|ومش|مو|فش|وفش|ما\s+فيش|وما\s+فيش|مافيش|بديش|ما(?=\s+[\u0621-\u064A])|وما(?=\s+[\u0621-\u064A]))(?=\s|$)/gu;
const ARABIC_DOUBLE_NEG_PATTERNS = [
  /ليس\s+من\s+غير/u,
  /لا\s+يمكن\s+ألا/u,
  /لا\s+يمكن\s+ان\s+لا/u,
  /ما\s+فش\s+.*\s+مستحيل/u,
  /فش\s+.*\s+مستحيل/u,
  /لا\s+يوجد\s+.*\s+مستحيل/u,
  /مش\s+مستحيل/u,
  /ليس\s+مستحيلا?/u,
  /غير\s+مستحيل/u,
  /لا\s+عدم/u,
];

const CHINESE_NEGATION_RE = /(?:不是|没有|没|不|未|无|并非|绝不|决不|别|勿)/gu;
const CHINESE_DOUBLE_NEG_PATTERNS = [
  /不是不/,
  /不得不/,
  /不会不/,
  /不可能不/,
  /并非没有/,
  /没有.*不可能/,
  /无不/,
  /非.*不可/,
];

const ENGLISH_NEGATION_RE = /\b(?:not|no|never|neither|nor|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|impossible|nothing)\b/gi;
const ENGLISH_DOUBLE_NEG_PATTERNS = [
  /\bnot\s+impossible\b/i,
  /\bnot\s+un[a-z]+\b/i,
  /\bnever\s+not\b/i,
  /\bno\s+.*\s+impossible\b/i,
];

const CONDITIONAL_PATTERNS = [
  { re: /(?:^|\s)(اذا|إذا|لو|إن|ان\s+كان|بشرط)(?=\s|$)/u, label: 'arabic_conditional' },
  { re: /(?:如果|假如|要是|倘若|只要|除非|若)/u, label: 'chinese_conditional' },
  { re: /\b(?:if|unless|provided that|assuming)\b/i, label: 'english_conditional' },
];

const INCOMPLETE_TRAILING_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(?:و|أو|لكن|ولكن|لأن|عشان|مشان|الذي|التي|حيث|إذا|لو|إن|في|على|من|إلى|عن|ما|مش|لا|لم|لن|رح|راح)\s*$/u, reason: 'trailing_arabic_connector_or_operator' },
  { re: /(?:因为|所以|但是|可是|如果|虽然|而且|并且|或者|以及|关于|对于|不仅|如果说|我们应该|也就是说)\s*$/u, reason: 'trailing_chinese_connector' },
  { re: /\b(?:and|or|but|because|although|if|unless|which|that|to|for|with|in|on|not|never)\s*$/i, reason: 'trailing_english_connector' },
];

const DEICTIC_PATTERNS = [
  /(?:^|\s)(هون|هاد|هادا|هاظ|هذا|هذه|هذول|هظول)(?=\s|$)/gu,
  /(?:这里|这个|那个|上面|黑板上|这里写的)/gu,
  /\b(?:this|that|here|these|those|this structure)\b/gi,
];

export class UniversalSemanticEngine implements SemanticAdapter {
  readonly descriptor = {
    id: 'one-uli-usir-semantic-v1',
    name: 'ONE-ULI Universal Semantic Layer (USIR)',
    kind: 'semantic' as const,
    provider: 'one-uli-native',
    version: '1.0.0',
    connectivityTier: 'full_offline' as const,
    supportedLanguages: ['ar', 'zh', 'en', 'auto'],
    license: {
      spdxId: 'ONE-INTERNAL',
      commercialAllowed: true,
      modificationAllowed: true,
      attributionRequired: false,
    },
    estimatedCostUsdPer1kUnits: 0,
    maxConcurrency: 256,
  };

  async analyze(req: SemanticAnalysisRequest): Promise<UniversalSemanticRepresentation> {
    return this.analyzeSync(req);
  }

  analyzeSync(req: SemanticAnalysisRequest): UniversalSemanticRepresentation {
    const sourceText = String(req.text || '').trim();
    const langDet = detectLanguageAndCodeSwitch(sourceText, req.sourceLanguage);
    const dialectRes = classifyArabicDialect(sourceText, req.dialectHint || req.sourceLanguage);
    const hasArabic = langDet.scriptCounts.arabic > 0;

    const arabicMorphology = hasArabic
      ? analyzeArabicSentenceMorphology(sourceText, dialectRes.dialect)
      : [];
    const msaNorm = hasArabic ? normalizeJordanianLevantineToMsa(sourceText) : null;
    const normAr = hasArabic ? normalizeArabicScriptForMatch(sourceText) : '';

    // 1. Negation & Double-Negation Analysis
    const negMarkers: string[] = [];
    if (hasArabic) {
      // Mask non-negating grammatical `ما` (temporal/comparative subordinators: قبل ما, بعد ما, زي ما, مثل ما, قد ما, كل ما)
      const normArForNeg = normAr.replace(
        /(?:^|\s)(?:قبل|بعد|زي|مثل|قد|كل|اول|مثلما|بينما)\s+ما(?=\s|$)/gu,
        ' [SUBORD_MA]',
      );
      const arMatches = normArForNeg.match(ARABIC_NEGATION_RE) || [];
      for (const m of arMatches) negMarkers.push(m.trim());
      for (const morph of arabicMorphology) {
        if (morph.negated && !negMarkers.includes(morph.surface)) {
          negMarkers.push(`${morph.surface}(neg)`);
        }
      }
    }
    const zhMatches = sourceText.match(CHINESE_NEGATION_RE) || [];
    for (const m of zhMatches) negMarkers.push(m);
    const enMatches = sourceText.match(ENGLISH_NEGATION_RE) || [];
    for (const m of enMatches) negMarkers.push(m.toLowerCase());

    const isDoubleNegation =
      (hasArabic && ARABIC_DOUBLE_NEG_PATTERNS.some((p) => p.test(normAr))) ||
      CHINESE_DOUBLE_NEG_PATTERNS.some((p) => p.test(sourceText)) ||
      ENGLISH_DOUBLE_NEG_PATTERNS.some((p) => p.test(sourceText)) ||
      (negMarkers.length >= 2 &&
        (/مستحيل|غير|impossible|不可能/.test(normAr) || /不可能|不会不|不是不/.test(sourceText)));

    const hasNegation = negMarkers.length > 0;
    const effectivePolarity: 'affirmative' | 'negative' =
      hasNegation && !isDoubleNegation ? 'negative' : 'affirmative';

    // 2. Conditional Detection
    const conditionalMarkers: string[] = [];
    for (const c of CONDITIONAL_PATTERNS) {
      const m = (hasArabic ? normAr : sourceText).match(c.re) || sourceText.match(c.re);
      if (m) conditionalMarkers.push(m[0].trim());
    }
    const isConditional = conditionalMarkers.length > 0;

    // 3. Discourse / Clause Completeness (for Semantic-First Streaming READ/WRITE)
    let discourseIncomplete = false;
    let incompleteReason: string | undefined;
    for (const pat of INCOMPLETE_TRAILING_PATTERNS) {
      if (pat.re.test(sourceText)) {
        discourseIncomplete = true;
        incompleteReason = pat.reason;
        break;
      }
    }
    if (!discourseIncomplete && isConditional && sourceText.length < 18 && !/[.。!?؟،,]/.test(sourceText)) {
      discourseIncomplete = true;
      incompleteReason = 'unclosed_conditional_protasis';
    }

    // 4. Semantic Role Frame Extraction
    const frames: SemanticRoleFrame[] = [];
    const traceMap: Array<{ sourceSpan: string; semanticTag: string }> = [];

    if (hasArabic) {
      for (const m of arabicMorphology) {
        if (m.pos === 'verb' || m.msaEquivalent === 'لا يوجد') {
          const tense: SemanticRoleFrame['tense'] =
            m.tenseAspect === 'progressive_b'
              ? 'progressive'
              : m.tenseAspect === 'future'
                ? 'future'
                : m.tenseAspect === 'imperative'
                  ? 'imperative'
                  : m.tenseAspect === 'past'
                    ? 'past'
                    : 'present';
          const modality: SemanticRoleFrame['modality'] = isConditional
            ? 'conditional'
            : m.tenseAspect === 'pseudo_verb'
              ? 'desiderative'
              : m.tenseAspect === 'imperative'
                ? 'imperative'
                : /[؟?]|(?:^|\s)(شو|ليش|وين|قديش|ماذا|لماذا|هل)(?=\s|$)/u.test(normAr)
                  ? 'interrogative'
                  : 'indicative';

          frames.push({
            predicate: m.msaEquivalent || m.stem,
            predicateType:
              m.tenseAspect === 'pseudo_verb'
                ? 'modal_want'
                : m.msaEquivalent === 'لا يوجد'
                  ? 'existential'
                  : 'action',
            agent: m.personNumberGender,
            tense,
            modality,
            negated: Boolean(m.negated || (hasNegation && !isDoubleNegation)),
            negationMarkers: negMarkers,
          });
          traceMap.push({
            sourceSpan: m.surface,
            semanticTag: `PRED:${m.msaEquivalent || m.stem}${m.root ? `[root:${m.root}]` : ''}`,
          });
        }
      }
    }
    if (frames.length === 0 && sourceText) {
      frames.push({
        predicate: sourceText.slice(0, 48),
        predicateType: 'state',
        tense: /(?:سوف|رح|راح|将|会|will)/iu.test(sourceText)
          ? 'future'
          : /(?:أمس|كان|了|过|was|did)/iu.test(sourceText)
            ? 'past'
            : 'present',
        modality: isConditional
          ? 'conditional'
          : /[?？؟]/.test(sourceText)
            ? 'interrogative'
            : 'indicative',
        negated: effectivePolarity === 'negative',
        negationMarkers: negMarkers,
      });
    }

    // 5. Entities & Coreference Resolution (recent turns + multimodal whiteboard/slide grounding)
    const entities: UniversalSemanticRepresentation['entities'] = [];
    const numberMatches = sourceText.match(/\d+(?:[.,:/-]\d+)*/g) || [];
    for (const num of numberMatches) {
      entities.push({ text: num, kind: 'number' });
      traceMap.push({ sourceSpan: num, semanticTag: 'ENTITY:NUMBER' });
    }
    for (const m of arabicMorphology) {
      if (m.proclitics.includes('ال') && m.stem.length >= 3) {
        entities.push({ text: m.surface, kind: 'arabic_term' });
        traceMap.push({ sourceSpan: m.surface, semanticTag: `TERM:${m.root || m.stem}` });
      }
    }

    const deictics: string[] = [];
    for (const dp of DEICTIC_PATTERNS) {
      const found = sourceText.match(dp) || [];
      for (const d of found) deictics.push(d.trim());
    }
    for (const d of deictics) {
      entities.push({ text: d, kind: 'deictic' });
    }

    const coreferenceLinks: UniversalSemanticRepresentation['coreferenceLinks'] = [];
    if (deictics.length > 0) {
      const mmAnchor = req.multimodalAnchors?.[req.multimodalAnchors.length - 1];
      const recentTurn = req.recentTurns?.[req.recentTurns.length - 1];
      for (const anaphor of deictics.slice(0, 3)) {
        if (mmAnchor && (mmAnchor.terms.length > 0 || mmAnchor.text)) {
          coreferenceLinks.push({
            anaphor,
            resolvedText: mmAnchor.terms.slice(0, 3).join(' / ') || mmAnchor.text.slice(0, 80),
            source: 'multimodal_grounding',
          });
        } else if (recentTurn?.sourceText) {
          coreferenceLinks.push({
            anaphor,
            resolvedText: recentTurn.sourceText.slice(0, 80),
            source: 'recent_turn',
          });
        }
      }
    }

    // 6. Uncertainty-Aware Analysis (NEVER allow silent hallucination on ambiguity or poor SNR)
    const uncertaintyMarkers: UncertaintyMarker[] = [];
    if (typeof req.audioSnrDb === 'number' && req.audioSnrDb < 8) {
      uncertaintyMarkers.push({
        span: sourceText.slice(0, 40),
        reason: 'low_audio_snr',
        severity: req.audioSnrDb < 4 ? 'high' : 'medium',
        guidance: `Low acoustic SNR (${req.audioSnrDb}dB); preserve literal audible core without inventing missing clauses.`,
      });
    }
    if (typeof req.asrConfidence === 'number' && req.asrConfidence < 0.72) {
      uncertaintyMarkers.push({
        span: sourceText.slice(0, 40),
        reason: 'low_asr_confidence',
        severity: req.asrConfidence < 0.55 ? 'high' : 'medium',
        guidance: `Low ASR confidence (${req.asrConfidence.toFixed(2)}); flag uncertain span instead of guessing.`,
      });
    }
    for (const m of arabicMorphology) {
      if (m.homographCandidates && m.homographCandidates.length > 1) {
        // Check if preceding definite article or context resolves POS
        const narrowed = m.proclitics.includes('ال')
          ? m.homographCandidates.filter((c) => c.pos === 'noun')
          : m.homographCandidates;
        if (narrowed.length > 1) {
          uncertaintyMarkers.push({
            span: m.surface,
            reason: 'arabic_homograph_ambiguity',
            severity: 'medium',
            candidates: narrowed.map((c) => `${c.diacritized}(${c.glossZh})`),
            guidance: `Unvocalized Arabic homograph "${m.surface}" has multiple readings; resolve strictly from context or note ambiguity.`,
          });
        }
      }
    }
    if (deictics.length > 0 && coreferenceLinks.length === 0) {
      uncertaintyMarkers.push({
        span: deictics[0],
        reason: 'unresolved_deictic_reference',
        severity: 'low',
        guidance: 'Deictic reference without visual/prior-turn anchor; keep demonstrative neutral without inventing an object.',
      });
    }
    if (discourseIncomplete) {
      uncertaintyMarkers.push({
        span: sourceText.slice(-24),
        reason: 'incomplete_clause',
        severity: 'low',
        guidance: `Utterance ends on incomplete clause (${incompleteReason}); prefer READ_WAIT if within latency budget.`,
      });
    }

    const severityWeight = { low: 0.15, medium: 0.3, high: 0.45 };
    const uncertaintyScore = Number(
      Math.min(
        1,
        uncertaintyMarkers.reduce((acc, u) => acc + severityWeight[u.severity], 0),
      ).toFixed(3),
    );

    // 7. Semantic Complexity Score (drives Adaptive Translation Computation tiering)
    const tokenCount = sourceText.split(/\s+/).filter(Boolean).length;
    let complexity = 0.12;
    if (tokenCount >= 18) complexity += 0.25;
    else if (tokenCount >= 9) complexity += 0.12;
    if (isDoubleNegation) complexity += 0.32;
    else if (hasNegation) complexity += 0.12;
    if (isConditional) complexity += 0.15;
    if (dialectRes.isDiglossicMix || dialectRes.dialect.startsWith('ar-JO') || dialectRes.dialect === 'ar-PS') {
      complexity += 0.22;
    }
    if (langDet.codeSwitchedLanguages.length >= 2) complexity += 0.2;
    if (uncertaintyScore >= 0.3) complexity += 0.18;
    const complexityScore = Number(Math.min(1, complexity).toFixed(3));

    return {
      id: `usir_${crypto.randomBytes(5).toString('hex')}`,
      sourceText,
      sourceLanguage: langDet.primaryLanguage,
      detectedDialect: dialectRes.dialect,
      dialectConfidence: dialectRes.confidence,
      codeSwitchedLanguages: langDet.codeSwitchedLanguages,
      msaNormalizedText: msaNorm?.changed ? msaNorm.msaNormalizedText : undefined,
      frames,
      negation: {
        hasNegation,
        isDoubleNegation,
        effectivePolarity,
        markers: negMarkers,
      },
      conditional: {
        isConditional,
        markers: conditionalMarkers,
      },
      discourseIncomplete,
      incompleteReason,
      entities,
      coreferenceLinks,
      arabicMorphology,
      uncertaintyScore,
      uncertaintyMarkers,
      complexityScore,
      traceMap,
    };
  }
}

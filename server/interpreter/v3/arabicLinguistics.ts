/**
 * ONE V3 — Arabic Linguistics & Jordanian/Levantine Classroom Specialist Module
 *
 * Addresses core Arabic <-> Chinese real-time interpretation challenges:
 * 1. Orthographic normalization (tashkil, alef variants, teh marbuta, alef maqsura,
 *    tatweel, Arabic-Indic digits) for accurate glossary matching and WER/CER scoring.
 * 2. Dialect & register detection: Jordanian (ar-JO), Levantine (ar-LEV),
 *    Modern Standard Arabic (ar-MSA), Gulf/Egyptian, and classroom code-switching.
 * 3. Pragmatic gloss extraction for Jordanian/Levantine spoken expressions so
 *    translators never produce robotic literal Chinese translations.
 * 4. Morphosyntactic translation guidance (trilateral roots/patterns, verb tense &
 *    person, gender/number agreement, omitted subjects / pro-drop, pronoun reference,
 *    academic/religious/historical/literary terms, optional Arabic term retention).
 */
import type { ArabicDialectTag, GlossaryEntryV3 } from './types.ts';

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;
const TASHKIL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;
const TATWEEL_RE = /\u0640/gu;

const EASTERN_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/**
 * Normalizes Arabic text for robust comparison, glossary matching, and WER/CER evaluation.
 */
export function normalizeArabicOrthography(
  input: string,
  options: { foldTehMarbuta?: boolean; stripPunctuation?: boolean } = {},
): string {
  let text = String(input || '')
    .normalize('NFKC')
    .replace(TASHKIL_RE, '')
    .replace(TATWEEL_RE, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ؤ/gu, 'و')
    .replace(/ئ/gu, 'ي')
    .replace(/[٠-٩۰-۹]/gu, (ch) => EASTERN_DIGITS[ch] ?? ch);

  if (options.foldTehMarbuta !== false) {
    text = text.replace(/ة/gu, 'ه');
  }
  if (options.stripPunctuation) {
    text = text.replace(/[.,!?;:،؛؟…\-—()\[\]{}"'«»]/gu, ' ');
  }
  return text.replace(/\s+/g, ' ').trim();
}

export interface DialectPragmaticHint {
  dialect: 'ar-JO' | 'ar-LEV';
  expression: string;
  normalized: string;
  naturalChinese: string;
  msaEquivalent: string;
}

/**
 * High-frequency Jordanian & Levantine classroom spoken expressions that professors
 * and students routinely mix with Modern Standard Arabic during lectures.
 */
export const JORDANIAN_LEVANTINE_PRAGMATIC_LEXICON: ReadonlyArray<DialectPragmaticHint> = [
  { dialect: 'ar-JO', expression: 'هسا', normalized: 'هسا', naturalChinese: '现在 / 马上', msaEquivalent: 'الآن' },
  { dialect: 'ar-JO', expression: 'هسع', normalized: 'هسع', naturalChinese: '现在 / 马上', msaEquivalent: 'الآن' },
  { dialect: 'ar-LEV', expression: 'هلق', normalized: 'هلق', naturalChinese: '现在', msaEquivalent: 'الآن' },
  { dialect: 'ar-JO', expression: 'بدي', normalized: 'بدي', naturalChinese: '我想 / 我需要', msaEquivalent: 'أريد' },
  { dialect: 'ar-JO', expression: 'بدنا', normalized: 'بدنا', naturalChinese: '我们要 / 我们需要', msaEquivalent: 'نريد' },
  { dialect: 'ar-JO', expression: 'بدكم', normalized: 'بدكم', naturalChinese: '你们需要 / 你们想', msaEquivalent: 'تريدون' },
  { dialect: 'ar-JO', expression: 'عشان هيك', normalized: 'عشان هيك', naturalChinese: '因此 / 正因为如此', msaEquivalent: 'لذلك' },
  { dialect: 'ar-JO', expression: 'عشان', normalized: 'عشان', naturalChinese: '为了 / 因为', msaEquivalent: 'من أجل / لأن' },
  { dialect: 'ar-LEV', expression: 'كرمال', normalized: 'كرمال', naturalChinese: '为了', msaEquivalent: 'من أجل' },
  { dialect: 'ar-JO', expression: 'شو', normalized: 'شو', naturalChinese: '什么', msaEquivalent: 'ماذا' },
  { dialect: 'ar-JO', expression: 'ليش', normalized: 'ليش', naturalChinese: '为什么', msaEquivalent: 'لماذا' },
  { dialect: 'ar-JO', expression: 'وين', normalized: 'وين', naturalChinese: '哪里', msaEquivalent: 'أين' },
  { dialect: 'ar-JO', expression: 'قديش', normalized: 'قديش', naturalChinese: '多少 / 多久', msaEquivalent: 'كم' },
  { dialect: 'ar-JO', expression: 'لسا', normalized: 'لسا', naturalChinese: '还 / 尚未', msaEquivalent: 'ما زال / ليس بعد' },
  { dialect: 'ar-JO', expression: 'لسه', normalized: 'لسه', naturalChinese: '还 / 尚未', msaEquivalent: 'ما زال / ليس بعد' },
  { dialect: 'ar-JO', expression: 'فش', normalized: 'فش', naturalChinese: '没有', msaEquivalent: 'لا يوجد' },
  { dialect: 'ar-JO', expression: 'ما فيش', normalized: 'ما فيش', naturalChinese: '没有 / 不存在', msaEquivalent: 'لا يوجد' },
  { dialect: 'ar-JO', expression: 'بالزبط', normalized: 'بالزبط', naturalChinese: '准确地说 / 正是如此', msaEquivalent: 'بالضبط' },
  { dialect: 'ar-JO', expression: 'زبط', normalized: 'زبط', naturalChinese: '行得通 / 对得上 / 解决好', msaEquivalent: 'نجح / انضبط' },
  { dialect: 'ar-JO', expression: 'إشي', normalized: 'اشي', naturalChinese: '某个事物 / 东西', msaEquivalent: 'شيء' },
  { dialect: 'ar-JO', expression: 'هيك', normalized: 'هيك', naturalChinese: '这样 / 如此', msaEquivalent: 'هكذا' },
  { dialect: 'ar-JO', expression: 'يعني', normalized: 'يعني', naturalChinese: '也就是说 / 换言之', msaEquivalent: 'أي / بمعنى' },
  { dialect: 'ar-JO', expression: 'منيح', normalized: 'منيح', naturalChinese: '好 / 清晰 / 扎实', msaEquivalent: 'جيد' },
  { dialect: 'ar-LEV', expression: 'كتير', normalized: 'كتير', naturalChinese: '非常 / 很多', msaEquivalent: 'كثيراً' },
  { dialect: 'ar-LEV', expression: 'شوي', normalized: 'شوي', naturalChinese: '稍微 / 一点点', msaEquivalent: 'قليلاً' },
  { dialect: 'ar-LEV', expression: 'بلش', normalized: 'بلش', naturalChinese: '开始', msaEquivalent: 'بدأ' },
  { dialect: 'ar-LEV', expression: 'دغري', normalized: 'دغري', naturalChinese: '直接 / 马上', msaEquivalent: 'مباشرة' },
  { dialect: 'ar-JO', expression: 'يعطيك العافية', normalized: 'يعطيك العافيه', naturalChinese: '辛苦了', msaEquivalent: 'بارك الله في جهودك' },
  { dialect: 'ar-JO', expression: 'الله يعطيكم العافية', normalized: 'الله يعطيكم العافيه', naturalChinese: '大家辛苦了', msaEquivalent: 'شكراً لجهودكم' },
  { dialect: 'ar-JO', expression: 'شوفوا', normalized: 'شوفوا', naturalChinese: '请大家看', msaEquivalent: 'انظروا' },
  { dialect: 'ar-JO', expression: 'ركزوا معي', normalized: 'ركزوا معي', naturalChinese: '请跟我集中注意力', msaEquivalent: 'انتبهوا معي' },
  { dialect: 'ar-JO', expression: 'واضح يا جماعة', normalized: 'واضح يا جماعه', naturalChinese: '各位都听明白了吗', msaEquivalent: 'هل هذا واضح للجميع' },
  { dialect: 'ar-JO', expression: 'خلينا نبلش', normalized: 'خلينا نبلش', naturalChinese: '我们开始吧', msaEquivalent: 'دعونا نبدأ' },
  { dialect: 'ar-JO', expression: 'طيب', normalized: 'طيب', naturalChinese: '好的 / 那么', msaEquivalent: 'حسناً' },
];

const JORDANIAN_STRONG_RE = /(?:^|\s)(هسا|هسع|فش|ما فيش|بالزبط|زبط|اشي|هاظ|شوفوا|خلينا|بدنا|بدي|عشان|قديش|لسا|لسه|منيح|يا جماعه)(?=\s|$)/u;
const LEVANTINE_STRONG_RE = /(?:^|\s)(هلق|كرمال|كتير|شوي|بلش|دغري|هون|شو|هيك|كيفك|ايمتي)(?=\s|$)/u;
const EGYPTIAN_STRONG_RE = /(?:^|\s)(ازيك|عايز|عاوز|كده|علشان|بتاع|دلوقتي|مفيش|ايه|فين)(?=\s|$)/u;
const GULF_STRONG_RE = /(?:^|\s)(وش|شخبارك|ابغي|ودي|زين|الحين|هذولا|ياخي|تري)(?=\s|$)/u;
const MSA_DISCOURSE_RE = /(?:^|\s)(حيث|انما|وذلك|بناء علي|مما يودي|استنادا|بالتالي|نظرا|اذ ان|لا سيما|تعد|يعتبر|يتضح|المقدمه|المنهجيه|النحو|الصرف|الفقه|الحديث|الشريعه|الجامعه الاردنيه)(?=\s|$)/u;

/**
 * Classifies spoken Arabic dialect/register (Jordanian, Levantine, MSA, Mixed) or other languages.
 */
export function detectArabicDialectAndRegister(
  text: string,
  sourceLanguageHint?: string,
): ArabicDialectTag {
  const raw = String(text || '').trim();
  const hint = String(sourceLanguageHint || '').toLowerCase();

  if (!raw) {
    if (hint === 'ar-jo') return 'ar-JO';
    if (hint === 'ar-lb' || hint === 'ar-sy' || hint === 'ar-ps' || hint === 'ar-lev') return 'ar-LEV';
    if (hint.startsWith('ar')) return 'ar-MSA';
    if (hint.startsWith('zh')) return 'zh';
    if (hint.startsWith('en')) return 'en';
    return 'other';
  }

  const arCount = (raw.match(/[\u0600-\u06FF]/g) || []).length;
  const zhCount = (raw.match(/[\u3400-\u4DBF\u4E00-\u9FFF]/g) || []).length;
  const latCount = (raw.match(/[A-Za-z]/g) || []).length;

  const activeScripts = [arCount >= 2, zhCount >= 2, latCount >= 3].filter(Boolean).length;
  if (activeScripts >= 2 && arCount === 0) {
    return 'mixed';
  }

  if (arCount === 0) {
    if (zhCount > 0) return 'zh';
    if (latCount > 0) return 'en';
    if (hint.startsWith('ar')) return 'ar-MSA';
    if (hint.startsWith('zh')) return 'zh';
    if (hint.startsWith('en')) return 'en';
    return 'other';
  }

  const norm = normalizeArabicOrthography(raw, { foldTehMarbuta: true, stripPunctuation: true });
  const isJo = JORDANIAN_STRONG_RE.test(norm);
  const isLev = LEVANTINE_STRONG_RE.test(norm);
  const isEg = EGYPTIAN_STRONG_RE.test(norm);
  const isGulf = GULF_STRONG_RE.test(norm);
  const isMsa = MSA_DISCOURSE_RE.test(norm);

  if (activeScripts >= 2) {
    return 'mixed';
  }
  if (isJo && isMsa) {
    return 'ar-JO';
  }
  if (isJo) return 'ar-JO';
  if (isLev) return 'ar-LEV';
  if (isEg) return 'ar-EG';
  if (isGulf) return 'ar-GULF';
  if (hint === 'ar-jo') return 'ar-JO';
  if (hint === 'ar-lev' || hint === 'ar-lb' || hint === 'ar-sy' || hint === 'ar-ps') return 'ar-LEV';
  return 'ar-MSA';
}

/**
 * Extracts matched Jordanian/Levantine spoken expressions present in the utterance.
 */
export function extractDialectPragmaticHints(text: string): DialectPragmaticHint[] {
  const norm = normalizeArabicOrthography(text, { foldTehMarbuta: true, stripPunctuation: true });
  if (!norm || !ARABIC_CHAR_RE.test(text)) return [];
  const padded = ` ${norm} `;
  const hits: DialectPragmaticHint[] = [];
  for (const entry of JORDANIAN_LEVANTINE_PRAGMATIC_LEXICON) {
    if (padded.includes(` ${entry.normalized} `)) {
      hits.push(entry);
    }
    if (hits.length >= 6) break;
  }
  return hits;
}

/**
 * Matches user/preset glossary entries with Arabic orthographic and definite-article (`ال`) tolerance.
 */
export function matchGlossaryTerms(
  sourceText: string,
  glossary: ReadonlyArray<GlossaryEntryV3>,
): GlossaryEntryV3[] {
  if (!sourceText || glossary.length === 0) return [];
  const rawLower = sourceText.toLowerCase();
  const normArabic = normalizeArabicOrthography(sourceText, {
    foldTehMarbuta: true,
    stripPunctuation: true,
  });
  const matched: GlossaryEntryV3[] = [];
  const seen = new Set<string>();

  for (const entry of glossary) {
    const src = String(entry.source || '').trim();
    const tgt = String(entry.target || '').trim();
    if (!src || !tgt) continue;
    const key = `${src.toLowerCase()}=>${tgt}`;
    if (seen.has(key)) continue;

    let hit = false;
    if (ARABIC_CHAR_RE.test(src)) {
      const normTerm = normalizeArabicOrthography(src, {
        foldTehMarbuta: true,
        stripPunctuation: true,
      });
      const strippedAl = normTerm.startsWith('ال') && normTerm.length > 3 ? normTerm.slice(2) : normTerm;
      if (normTerm && (normArabic.includes(normTerm) || (strippedAl.length >= 3 && normArabic.includes(strippedAl)))) {
        hit = true;
      }
    } else if (CJK_CHAR_RE.test(src)) {
      hit = sourceText.includes(src);
    } else if (LATIN_CHAR_RE.test(src)) {
      hit = rawLower.includes(src.toLowerCase());
    } else {
      hit = sourceText.includes(src);
    }

    if (hit) {
      seen.add(key);
      matched.push(entry);
    }
  }
  return matched;
}

/**
 * Builds specialized Arabic <-> Chinese classroom translation guidance injected into
 * the translation prompt/contextHint. Strictly bounded to keep token cost predictable.
 */
export function buildArabicClassroomTranslationPrompt(opts: {
  sourceText: string;
  sourceLanguage: string;
  targetLanguage: string;
  dialect: ArabicDialectTag;
  classroomTopic: string;
  glossaryHits: ReadonlyArray<GlossaryEntryV3>;
  recentContextSummary: string;
  preserveKeyArabicTerms?: boolean;
}): string {
  const srcBase = String(opts.sourceLanguage || '').toLowerCase().split('-')[0];
  const tgtBase = String(opts.targetLanguage || '').toLowerCase().split('-')[0];
  const lines: string[] = [];

  if (opts.classroomTopic) {
    lines.push(`Classroom Topic: ${opts.classroomTopic.slice(0, 180)}`);
  }

  if (srcBase === 'ar' || tgtBase === 'ar' || opts.dialect.startsWith('ar-')) {
    lines.push(
      `Register/Dialect: ${opts.dialect}.` +
        (opts.dialect === 'ar-JO' || opts.dialect === 'ar-LEV'
          ? ' Speaker uses Jordanian/Levantine spoken Arabic mixed with university MSA. Convert colloquial phrasing into natural academic Simplified Chinese without literal word-for-word rendering.'
          : ' Preserve academic Modern Standard Arabic semantics faithfully in natural Simplified Chinese.'),
    );
    lines.push(
      'Arabic Morphosyntax Rules: accurately resolve trilateral roots/derived verb forms (أوزان), verb tense/person/gender/number, omitted subjects (pro-drop), and attached pronoun antecedents using prior turns; handle Islamic/historical/literary/university terminology accurately.',
    );

    if (opts.preserveKeyArabicTerms && tgtBase === 'zh') {
      lines.push(
        'Learner Support: when translating specialized Arabic academic/religious/linguistic terms, render natural Chinese and optionally keep the key Arabic term in parentheses once for study clarity.',
      );
    }

    const pragmaticHits = extractDialectPragmaticHints(opts.sourceText);
    if (pragmaticHits.length > 0 && tgtBase === 'zh') {
      lines.push(
        'Jordanian/Levantine Pragmatic Cues: ' +
          pragmaticHits
            .map((h) => `"${h.expression}"≈${h.naturalChinese} (MSA:${h.msaEquivalent})`)
            .join('; '),
      );
    }
  }

  if (opts.glossaryHits.length > 0) {
    lines.push(
      'Mandatory Terminology: ' +
        opts.glossaryHits
          .slice(0, 10)
          .map((g) => `"${g.source}" -> "${g.target}"`)
          .join('; '),
    );
  }

  if (opts.recentContextSummary) {
    lines.push(`Recent Context:\n${opts.recentContextSummary}`);
  }

  return lines.join('\n').slice(0, 1600);
}

/**
 * Estimates linguistic difficulty / Arabic morphosyntactic complexity (0..1)
 * to decide whether a FINAL utterance warrants standard-tier refinement over fast draft.
 */
export function estimateArabicLinguisticComplexity(
  sourceText: string,
  dialect: ArabicDialectTag,
  glossaryHitCount: number,
): number {
  const clean = String(sourceText || '').trim();
  if (!clean) return 0;
  let score = 0.15;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 14) score += 0.22;
  else if (words.length >= 8) score += 0.12;

  if (dialect === 'ar-JO' || dialect === 'ar-LEV' || dialect === 'mixed') {
    score += 0.25;
  } else if (dialect === 'ar-MSA') {
    score += 0.15;
  }

  if (glossaryHitCount > 0) {
    score += Math.min(0.25, glossaryHitCount * 0.12);
  }

  // Long Arabic words (>= 8 chars) often indicate complex clitics/derived morphology
  const longArWords = words.filter((w) => ARABIC_CHAR_RE.test(w) && w.length >= 8).length;
  if (longArWords >= 2) score += 0.15;

  // Subordinate clauses / negation / discourse connectors
  if (/(لكن|إلا أن|على الرغم|مما|بالتالي|عشان هيك|بسبب|لأن)/u.test(clean)) {
    score += 0.1;
  }

  return Math.min(1, Number(score.toFixed(3)));
}

function levenshtein<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): number {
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

function tokenizeForWer(text: string): string[] {
  const norm = normalizeArabicOrthography(text, { foldTehMarbuta: true, stripPunctuation: true }).toLowerCase();
  if (!norm) return [];
  // Split CJK characters individually while keeping Latin/Arabic words space-delimited
  const tokens: string[] = [];
  for (const part of norm.split(/\s+/)) {
    if (!part) continue;
    if (CJK_CHAR_RE.test(part)) {
      for (const ch of Array.from(part)) {
        if (ch.trim()) tokens.push(ch);
      }
    } else {
      tokens.push(part);
    }
  }
  return tokens;
}

function tokenizeForCer(text: string): string[] {
  const norm = normalizeArabicOrthography(text, { foldTehMarbuta: true, stripPunctuation: true })
    .toLowerCase()
    .replace(/\s+/g, '');
  return Array.from(norm);
}

/**
 * Arabic-orthography-normalized Word Error Rate (WER), also safe for CJK and mixed text.
 */
export function computeNormalizedWer(reference: string, hypothesis: string): number {
  const refTokens = tokenizeForWer(reference);
  const hypTokens = tokenizeForWer(hypothesis);
  if (refTokens.length === 0) return hypTokens.length === 0 ? 0 : 1;
  return Number((levenshtein(refTokens, hypTokens) / refTokens.length).toFixed(4));
}

/**
 * Arabic-orthography-normalized Character Error Rate (CER), ideal for Chinese & Arabic morphology.
 */
export function computeNormalizedCer(reference: string, hypothesis: string): number {
  const refChars = tokenizeForCer(reference);
  const hypChars = tokenizeForCer(hypothesis);
  if (refChars.length === 0) return hypChars.length === 0 ? 0 : 1;
  return Number((levenshtein(refChars, hypChars) / refChars.length).toFixed(4));
}

/**
 * Computes lexical/semantic overlap score (0..1) between reference and candidate translations,
 * combining character-bigram F1 (robust for Chinese without external segmenters) and token recall.
 */
export function computeTranslationSimilarity(reference: string, candidate: string): number {
  const refChars = tokenizeForCer(reference);
  const candChars = tokenizeForCer(candidate);
  if (refChars.length === 0) return candChars.length === 0 ? 1 : 0;
  if (candChars.length === 0) return 0;

  const toBigrams = (arr: string[]): Map<string, number> => {
    const m = new Map<string, number>();
    if (arr.length === 1) {
      m.set(arr[0], 1);
      return m;
    }
    for (let i = 0; i < arr.length - 1; i++) {
      const bg = arr[i] + arr[i + 1];
      m.set(bg, (m.get(bg) || 0) + 1);
    }
    return m;
  };

  const refBg = toBigrams(refChars);
  const candBg = toBigrams(candChars);
  let overlap = 0;
  let refTotal = 0;
  let candTotal = 0;
  for (const [k, v] of refBg.entries()) {
    refTotal += v;
    overlap += Math.min(v, candBg.get(k) || 0);
  }
  for (const v of candBg.values()) candTotal += v;

  const precision = candTotal > 0 ? overlap / candTotal : 0;
  const recall = refTotal > 0 ? overlap / refTotal : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return Number(Math.min(1, f1).toFixed(4));
}

/**
 * ONE-ULI Dialect Engine
 *
 * Fine-grained Arabic dialect & register identification:
 * - Batch 1 (Primary Lab Focus): MSA, Jordanian Urban, Jordanian Rural, Palestinian, Levantine
 * - Batch 2 (Expansion Ready): Syrian, Lebanese, Gulf (Khaleeji), Egyptian, Maghrebi
 *
 * Uses weighted phonological, morphological, and lexical cues rather than naive single-regex matching.
 */
import type { ArabicDialectVariant } from '../types.ts';
import { detectLanguageAndCodeSwitch } from '../language-detection/languageDetector.ts';

const TASHKIL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;

export function normalizeArabicScriptForMatch(input: string): string {
  return String(input || '')
    .normalize('NFKC')
    .replace(TASHKIL_RE, '')
    .replace(/\u0640/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ة/gu, 'ه')
    .replace(/[.,!?;:،؛؟…\-—()\[\]{}"'«»]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface DialectClassification {
  dialect: ArabicDialectVariant;
  confidence: number;
  scores: Partial<Record<ArabicDialectVariant, number>>;
  matchedCues: Array<{ cue: string; dialect: ArabicDialectVariant; weight: number }>;
  isDiglossicMix: boolean;
}

interface DialectCueRule {
  dialect: ArabicDialectVariant;
  pattern: RegExp;
  label: string;
  weight: number;
}

function wb(expr: string): RegExp {
  return new RegExp(`(?:^|\\s)(${expr})(?=\\s|$)`, 'u');
}

const DIALECT_CUE_RULES: DialectCueRule[] = [
  // --- Jordanian Urban (Amman / Zarqa / Irbid) ---
  { dialect: 'ar-JO-urban', pattern: wb('هسا|هسع|هسه'), label: 'هسا/هسع (now)', weight: 3.4 },
  { dialect: 'ar-JO-urban', pattern: wb('بدي|بدك|بده|بدها|بدنا|بدكم|بدهم|بديش'), label: 'بد- (want)', weight: 2.3 },
  { dialect: 'ar-JO-urban', pattern: wb('عشان هيك|عشان'), label: 'عشان (because/for)', weight: 2.1 },
  { dialect: 'ar-JO-urban', pattern: wb('فش|ما فيش|مافيش'), label: 'فش/ما فيش (there is no)', weight: 2.8 },
  { dialect: 'ar-JO-urban', pattern: wb('بالزبط|زبط|زابط'), label: 'بالزبط/زبط (exactly/works)', weight: 2.5 },
  { dialect: 'ar-JO-urban', pattern: wb('اشي|هادا|هاد|هيك'), label: 'إشي/هاد/هيك', weight: 1.9 },
  { dialect: 'ar-JO-urban', pattern: wb('شوفوا|خلينا|ركزوا معي|يا جماعه|قديش|لسا|لسه|منيح|زلمه'), label: 'Jordanian classroom/colloquial', weight: 2.0 },
  { dialect: 'ar-JO-urban', pattern: wb('يسلمو|يعطيك العافيه|يعطيكم العافيه|بكره|دغري'), label: 'Jordanian pragmatic', weight: 1.6 },

  // --- Jordanian Rural / Southern / Bedouin ---
  { dialect: 'ar-JO-rural', pattern: wb('هاظ|هاظا|هظول|هظولا'), label: 'هاظ (rural JO demonstrative)', weight: 4.2 },
  { dialect: 'ar-JO-rural', pattern: wb('غاد|هونيك|مليح|گال|قالو|ودنا|ودي|يا خوي|النشامي'), label: 'Rural/Bedouin JO lexicon', weight: 3.2 },
  { dialect: 'ar-JO-rural', pattern: wb('وينتا|ايش|يا زلمه|چيف|تشيف'), label: 'Rural JO interrogative/palatalized', weight: 2.8 },

  // --- Palestinian ---
  { dialect: 'ar-PS', pattern: wb('ايمتي|ايمتا|تشفك|چيفك|ما فيش اشي|بلاش|هالوقت|هلقيت|يما|ازا'), label: 'Palestinian marker (هلقيت/إيمتى)', weight: 3.3 },
  { dialect: 'ar-PS', pattern: wb('اشي|مش عارف|بروحش|ما فهمتش|ما بعرفش'), label: 'Palestinian/Southern Levantine circumfix', weight: 2.2 },

  // --- General Levantine / Syrian / Lebanese ---
  { dialect: 'ar-SY', pattern: wb('هلق|شوبك|شبك|لكان|مشان هيك|مو هيك|منوب|كتير منيح'), label: 'Syrian Levantine marker', weight: 2.9 },
  { dialect: 'ar-LB', pattern: wb('كرمال|هيدا|هيدي|هول|عن جد|شو بكي|بدي روح|تعا'), label: 'Lebanese marker (كرمال/هيدا)', weight: 3.2 },
  { dialect: 'ar-LEV', pattern: wb('شو|ليش|وين|كيفك|كتير|شوي|بلش|هون|مصاري|يلا|يعني|طيب'), label: 'Pan-Levantine lexical core', weight: 1.4 },

  // --- Batch 2: Egyptian, Gulf, Maghrebi ---
  { dialect: 'ar-EG', pattern: wb('ازيك|عايز|عاوز|دلوقتي|كده|كدا|علشان|بتاع|مفيش|ايه|فين|ليه|اوي|كويس|بص|فلوس'), label: 'Egyptian marker', weight: 3.2 },
  { dialect: 'ar-GULF', pattern: wb('شلونك|شخبارك|ابي|ابغي|الحين|وايد|شنو|خوش|زين|ماكو|وش|هذولا'), label: 'Gulf Khaleeji marker', weight: 3.2 },
  { dialect: 'ar-MA', pattern: wb('واش|بزاف|دابا|مزيان|كيفاش|بغيت|ديال|علاش'), label: 'Maghrebi Darija marker', weight: 3.5 },

  // --- Modern Standard Arabic (MSA) ---
  { dialect: 'ar-MSA', pattern: wb('حيث|انما|وذلك|بناء علي|مما يودي|استنادا|بالتالي|نظرا|اذ ان|لا سيما|تعد|يعتبر|يتضح'), label: 'MSA academic discourse', weight: 2.4 },
  { dialect: 'ar-MSA', pattern: wb('لم|لن|ليس|ليست|ليسوا|سوف|الذي|التي|الذين|ماذا|لماذا|اين|متي|الان|جدا|كثيرا|اريد|نريد|لا يوجد'), label: 'MSA grammatical function words', weight: 1.8 },
  { dialect: 'ar-MSA', pattern: wb('النحو|الصرف|الفقه|الحديث|الشريعه|المنهجيه|الاطروحه|الجذر|الوزن|التعديه|البلاغه'), label: 'MSA academic terminology', weight: 1.7 },
];

// Circumfix negation `ما ... ش` strongly signals Levantine/Jordanian/Palestinian/Egyptian colloquial
const CIRCUMFIX_NEGATION_RE = /(?:^|\s)ما\s+[\u0621-\u064A]{2,}ش(?=\s|$)/u;
// Progressive b-prefix verb pattern (excluding common MSA nouns starting with ب)
const B_PREFIX_COLLOQUIAL_RE = /(?:^|\s)(بكتب|بدرس|بفهم|بحكي|بروح|باخد|بشوف|بعرف|بقدر|بتحكي|بتدرس|بتفهم|بيحكي|بيفيد|بنقدر|منحكي|منكتب)(?=\s|$)/u;

export function classifyArabicDialect(
  text: string,
  sourceHint?: string,
): DialectClassification {
  const langRes = detectLanguageAndCodeSwitch(text, sourceHint);
  const raw = String(text || '').trim();

  if (!raw) {
    return {
      dialect: 'unknown',
      confidence: 0,
      scores: {},
      matchedCues: [],
      isDiglossicMix: false,
    };
  }

  if (langRes.scriptCounts.arabic === 0) {
    const nonAr: ArabicDialectVariant =
      langRes.codeSwitchedLanguages.length >= 2
        ? 'mixed'
        : langRes.primaryLanguage === 'zh'
          ? 'zh-CN'
          : langRes.primaryLanguage === 'en'
            ? 'en'
            : 'unknown';
    return {
      dialect: nonAr,
      confidence: langRes.confidence,
      scores: { [nonAr]: 1 },
      matchedCues: [],
      isDiglossicMix: false,
    };
  }

  const norm = normalizeArabicScriptForMatch(raw);
  const scores: Partial<Record<ArabicDialectVariant, number>> = {};
  const matchedCues: Array<{ cue: string; dialect: ArabicDialectVariant; weight: number }> = [];

  const addScore = (d: ArabicDialectVariant, w: number, cue: string) => {
    scores[d] = Number(((scores[d] ?? 0) + w).toFixed(2));
    matchedCues.push({ cue, dialect: d, weight: w });
  };

  for (const rule of DIALECT_CUE_RULES) {
    if (rule.pattern.test(norm)) {
      addScore(rule.dialect, rule.weight, rule.label);
    }
  }

  if (CIRCUMFIX_NEGATION_RE.test(norm)) {
    addScore('ar-JO-urban', 1.8, 'ما...ش circumfix negation');
    addScore('ar-PS', 1.4, 'ما...ش circumfix negation');
  }
  if (B_PREFIX_COLLOQUIAL_RE.test(norm)) {
    addScore('ar-JO-urban', 2.0, 'بـ progressive verb prefix');
    addScore('ar-LEV', 1.6, 'بـ progressive verb prefix');
  }

  // Code-switching (e.g. Arabic + Chinese or Arabic + English)
  if (langRes.codeSwitchedLanguages.length >= 2) {
    return {
      dialect: 'mixed',
      confidence: 0.9,
      scores,
      matchedCues,
      isDiglossicMix: true,
    };
  }

  const msaScore = scores['ar-MSA'] ?? 0;
  const dialectEntries = (Object.entries(scores) as Array<[ArabicDialectVariant, number]>)
    .filter(([k]) => k !== 'ar-MSA')
    .sort((a, b) => b[1] - a[1]);

  const topDialect = dialectEntries[0];
  const isDiglossicMix = Boolean(msaScore >= 1.5 && topDialect && topDialect[1] >= 1.8);

  if (!topDialect && msaScore === 0) {
    const hint = String(sourceHint || '').toLowerCase();
    const fallback: ArabicDialectVariant =
      hint === 'ar-jo' || hint === 'ar-jo-urban'
        ? 'ar-JO-urban'
        : hint === 'ar-jo-rural'
          ? 'ar-JO-rural'
          : hint === 'ar-ps'
            ? 'ar-PS'
            : hint === 'ar-lev'
              ? 'ar-LEV'
              : 'ar-MSA';
    return {
      dialect: fallback,
      confidence: 0.62,
      scores: { [fallback]: 1 },
      matchedCues: [],
      isDiglossicMix: false,
    };
  }

  // In Jordanian/Levantine classrooms, if strong colloquial cues coexist with MSA discourse,
  // classify as the colloquial dialect (with isDiglossicMix=true) so dialectal pragmatics are never lost.
  let winner: ArabicDialectVariant;
  let winnerScore: number;
  if (topDialect && (topDialect[1] >= msaScore || (isDiglossicMix && topDialect[1] >= 2.2))) {
    winner = topDialect[0];
    winnerScore = topDialect[1];
  } else {
    winner = 'ar-MSA';
    winnerScore = msaScore;
  }

  const totalScore = Object.values(scores).reduce((acc, v) => acc + (v ?? 0), 0);
  const confidence = Number(
    Math.min(0.98, Math.max(0.6, totalScore > 0 ? 0.55 + (winnerScore / totalScore) * 0.43 : 0.65)).toFixed(3),
  );

  return {
    dialect: winner,
    confidence,
    scores,
    matchedCues,
    isDiglossicMix,
  };
}

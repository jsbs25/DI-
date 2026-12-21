/**
 * ONE-ULI Arabic-Chinese Language Laboratory — Arabic Morphology Engine
 *
 * Pure, zero-dependency, offline-capable Arabic linguistic analyzer covering:
 * - Orthographic normalization & diacritic stripping
 * - Proclitic (و/ف/ب/ك/ل/ال/س/لل) & enclitic (هم/هن/كم/كن/نا/ها/ني/ه/ك/ي/ش) segmentation
 * - Triliteral/quadriliteral Root Extraction (جذر) & Derived Pattern / Wazn (وزن) recognition
 * - Verb conjugation & colloquial Levantine/Jordanian b-prefix + circumfix `ما...ش` detection
 * - Nominal inflection (definite, feminine -ة, dual -ان/-ين, sound plurals -ون/-ين/-ات, nisba -ي)
 * - Unvocalized Homograph Disambiguation Alerts (feeding Uncertainty-Aware Translation)
 * - Dialect-aware Arabic Grapheme-to-Phoneme (G2P) approximation (MSA /q/ vs JO-urban /ʔ/ vs JO-rural /g/)
 */
import type { ArabicDialectVariant, ArabicMorphemeAnalysis } from '../types.ts';

const TASHKIL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu;
const ARABIC_WORD_RE = /[\u0621-\u064A\u0671-\u06D3\u064B-\u065F\u0670]+/gu;

interface KnownLexeme {
  root: string | null;
  wazn: string | null;
  pos: ArabicMorphemeAnalysis['pos'];
  msa?: string;
  diacritized?: string;
  tenseAspect?: ArabicMorphemeAnalysis['tenseAspect'];
  personNumberGender?: string;
  negated?: boolean;
}

/**
 * Curated high-frequency MSA + Jordanian/Levantine + Academic lexicon for exact morphological anchors.
 */
const KNOWN_LEXEMES: Record<string, KnownLexeme> = {
  // Dialectal & classroom verbs / pseudo-verbs / particles
  هسا: { root: 'س-و-ع', wazn: 'dialect_adv', pos: 'dialect_marker', msa: 'الآن', diacritized: 'هَسّا' },
  هسع: { root: 'س-و-ع', wazn: 'dialect_adv', pos: 'dialect_marker', msa: 'الآن', diacritized: 'هَسّع' },
  هلق: { root: 'و-ق-ت', wazn: 'dialect_adv', pos: 'dialect_marker', msa: 'الآن', diacritized: 'هَلَّق' },
  هلقيت: { root: 'و-ق-ت', wazn: 'dialect_adv', pos: 'dialect_marker', msa: 'الآن', diacritized: 'هَلْقيت' },
  بدي: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'أريد', diacritized: 'بِدّي', tenseAspect: 'pseudo_verb', personNumberGender: '1sg' },
  بدك: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'تريد', diacritized: 'بِدَّك', tenseAspect: 'pseudo_verb', personNumberGender: '2sg' },
  بده: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'يريد', diacritized: 'بِدُّه', tenseAspect: 'pseudo_verb', personNumberGender: '3sg.m' },
  بدها: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'تريد', diacritized: 'بِدْها', tenseAspect: 'pseudo_verb', personNumberGender: '3sg.f' },
  بدنا: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'نريد', diacritized: 'بِدْنا', tenseAspect: 'pseudo_verb', personNumberGender: '1pl' },
  بدكم: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'تريدون', diacritized: 'بِدْكُم', tenseAspect: 'pseudo_verb', personNumberGender: '2pl' },
  بدهم: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'يريدون', diacritized: 'بِدْهُم', tenseAspect: 'pseudo_verb', personNumberGender: '3pl' },
  بديش: { root: 'و-د-د', wazn: 'pseudo_verb', pos: 'verb', msa: 'لا أريد', diacritized: 'بِدّيش', tenseAspect: 'pseudo_verb', personNumberGender: '1sg', negated: true },
  فش: { root: null, wazn: 'exist_neg', pos: 'particle', msa: 'لا يوجد', diacritized: 'فِشّ', negated: true },
  مش: { root: null, wazn: 'neg_particle', pos: 'particle', msa: 'ليس / لا', diacritized: 'مِش', negated: true },
  مو: { root: null, wazn: 'neg_particle', pos: 'particle', msa: 'ليس / لا', diacritized: 'مو', negated: true },
  شو: { root: null, wazn: 'interrogative', pos: 'pronoun', msa: 'ماذا', diacritized: 'شو' },
  ليش: { root: null, wazn: 'interrogative', pos: 'particle', msa: 'لماذا', diacritized: 'ليش' },
  وين: { root: null, wazn: 'interrogative', pos: 'particle', msa: 'أين', diacritized: 'وين' },
  قديش: { root: 'ق-د-ر', wazn: 'interrogative', pos: 'particle', msa: 'كم', diacritized: 'قَدّيش' },
  عشان: { root: 'ش-أ-ن', wazn: 'conj', pos: 'particle', msa: 'لأن / من أجل', diacritized: 'عَشان' },
  كرمال: { root: 'ك-ر-م', wazn: 'conj', pos: 'particle', msa: 'من أجل', diacritized: 'كِرْمال' },
  اشي: { root: 'ش-ي-أ', wazn: 'فَعْل', pos: 'noun', msa: 'شيء', diacritized: 'إِشي' },
  هيك: { root: null, wazn: 'demonstrative', pos: 'particle', msa: 'هكذا', diacritized: 'هيك' },
  هاظ: { root: null, wazn: 'demonstrative', pos: 'pronoun', msa: 'هذا', diacritized: 'هاظ' },
  هاد: { root: null, wazn: 'demonstrative', pos: 'pronoun', msa: 'هذا', diacritized: 'هاد' },
  هون: { root: null, wazn: 'locative', pos: 'particle', msa: 'هنا', diacritized: 'هون' },
  غاد: { root: null, wazn: 'locative', pos: 'particle', msa: 'هناك', diacritized: 'غاد' },
  لسا: { root: 'س-و-ع', wazn: 'aspect_adv', pos: 'particle', msa: 'ما زال / ليس بعد', diacritized: 'لِسّا' },
  لسه: { root: 'س-و-ع', wazn: 'aspect_adv', pos: 'particle', msa: 'ما زال / ليس بعد', diacritized: 'لِسّه' },
  رح: { root: 'ر-و-ح', wazn: 'fut_particle', pos: 'particle', msa: 'سوف', diacritized: 'رَح' },
  راح: { root: 'ر-و-ح', wazn: 'fut_particle', pos: 'particle', msa: 'سوف', diacritized: 'راح' },
  منيح: { root: 'م-ل-ح', wazn: 'فَعيل', pos: 'adjective', msa: 'جيد', diacritized: 'مِنيح' },
  مليح: { root: 'م-ل-ح', wazn: 'فَعيل', pos: 'adjective', msa: 'جيد', diacritized: 'مَليح' },
  خلينا: { root: 'خ-ل-و', wazn: 'فَعَّلَ (Form II)', pos: 'verb', msa: 'دعونا', diacritized: 'خَلّينا', tenseAspect: 'imperative', personNumberGender: '1pl' },
  نبلش: { root: 'ب-ل-ش', wazn: 'فَعَّلَ (Form II)', pos: 'verb', msa: 'نبدأ', diacritized: 'نْبَلِّش', tenseAspect: 'present_indicative', personNumberGender: '1pl' },
  شوفوا: { root: 'ش-و-ف', wazn: 'فَعَلَ (Form I)', pos: 'verb', msa: 'انظروا', diacritized: 'شوفوا', tenseAspect: 'imperative', personNumberGender: '2pl' },
  ركزوا: { root: 'ر-ك-ز', wazn: 'فَعَّلَ (Form II)', pos: 'verb', msa: 'انتبهوا / ركّزوا', diacritized: 'رَكِّزوا', tenseAspect: 'imperative', personNumberGender: '2pl' },
  // MSA core academic & linguistic terms
  النحو: { root: 'ن-ح-و', wazn: 'فَعْل', pos: 'noun', diacritized: 'النَّحْو' },
  الصرف: { root: 'ص-ر-ف', wazn: 'فَعْل', pos: 'noun', diacritized: 'الصَّرْف' },
  الجذر: { root: 'ج-ذ-ر', wazn: 'فَعْل', pos: 'noun', diacritized: 'الجَذْر' },
  الوزن: { root: 'و-ز-ن', wazn: 'فَعْل', pos: 'noun', diacritized: 'الوَزْن' },
  التعديه: { root: 'ع-د-و', wazn: 'تَفْعِلة (Form II Masdar)', pos: 'noun', diacritized: 'التَّعْدِية' },
  الجامعه: { root: 'ج-م-ع', wazn: 'فاعِلة', pos: 'noun', diacritized: 'الجَامِعة' },
  مكتبه: { root: 'ك-ت-ب', wazn: 'مَفْعَلة (Place Noun)', pos: 'noun', diacritized: 'مَكْتَبة' },
  كتاب: { root: 'ك-ت-ب', wazn: 'فِعال', pos: 'noun', diacritized: 'كِتاب' },
  استكتب: { root: 'ك-ت-ب', wazn: 'اِسْتَفْعَلَ (Form X)', pos: 'verb', diacritized: 'اِسْتَكْتَبَ', tenseAspect: 'past', personNumberGender: '3sg.m' },
  مدرسه: { root: 'د-ر-س', wazn: 'مَفْعَلة (Place Noun)', pos: 'noun', diacritized: 'مَدْرَسة' },
  معلم: { root: 'ع-ل-م', wazn: 'مُفَعِّل (Form II Active Participle)', pos: 'noun', diacritized: 'مُعَلِّم' },
  متعلم: { root: 'ع-ل-م', wazn: 'مُتَفَعِّل (Form V Active Participle)', pos: 'noun', diacritized: 'مُتَعَلِّم' },
  اجتماع: { root: 'ج-م-ع', wazn: 'اِفْتِعال (Form VIII Masdar)', pos: 'noun', diacritized: 'اِجْتِماع' },
  استنتاج: { root: 'ن-ت-ج', wazn: 'اِسْتِفْعال (Form X Masdar)', pos: 'noun', diacritized: 'اِسْتِنْتاج' },
  تطبيق: { root: 'ط-ب-ق', wazn: 'تَفْعيل (Form II Masdar)', pos: 'noun', diacritized: 'تَطْبيق' },
  مستحيل: { root: 'ح-و-ل', wazn: 'مُسْتَفْعِل (Form X Active Participle)', pos: 'adjective', diacritized: 'مُسْتَحيل' },
  ممكن: { root: 'م-ك-ن', wazn: 'مُفْعِل (Form IV Active Participle)', pos: 'adjective', diacritized: 'مُمْكِن' },
};

/**
 * High-impact unvocalized Arabic homographs that require context disambiguation
 * or explicit uncertainty reporting when diacritics are absent.
 */
const ARABIC_HOMOGRAPHS: Record<string, Array<{ diacritized: string; glossZh: string; pos: string }>> = {
  علم: [
    { diacritized: 'عِلْم', glossZh: '科学 / 知识', pos: 'noun' },
    { diacritized: 'عَلِمَ', glossZh: '知道 / 获悉', pos: 'verb' },
    { diacritized: 'عَلَّمَ', glossZh: '教导 / 传授', pos: 'verb' },
    { diacritized: 'عَلَم', glossZh: '旗帜 / 专有名词', pos: 'noun' },
  ],
  درس: [
    { diacritized: 'دَرْس', glossZh: '课程 / 功课', pos: 'noun' },
    { diacritized: 'دَرَسَ', glossZh: '学习 / 研读', pos: 'verb' },
    { diacritized: 'دَرَّسَ', glossZh: '讲授 / 教授', pos: 'verb' },
  ],
  كتب: [
    { diacritized: 'كَتَبَ', glossZh: '他写了', pos: 'verb' },
    { diacritized: 'كُتِبَ', glossZh: '被写下（被动）', pos: 'verb' },
    { diacritized: 'كُتُب', glossZh: '书籍（复数）', pos: 'noun' },
  ],
  ذهب: [
    { diacritized: 'ذَهَبَ', glossZh: '去 / 前往', pos: 'verb' },
    { diacritized: 'ذَهَب', glossZh: '黄金', pos: 'noun' },
  ],
  ملك: [
    { diacritized: 'مَلِك', glossZh: '国王', pos: 'noun' },
    { diacritized: 'مَلَكَ', glossZh: '拥有', pos: 'verb' },
    { diacritized: 'مَلَك', glossZh: '天使', pos: 'noun' },
  ],
  قدر: [
    { diacritized: 'قَدَرَ', glossZh: '能够', pos: 'verb' },
    { diacritized: 'قَدْر', glossZh: '数量 / 价值 / 命运', pos: 'noun' },
    { diacritized: 'قِدْر', glossZh: '锅', pos: 'noun' },
  ],
  شعر: [
    { diacritized: 'شِعْر', glossZh: '诗歌', pos: 'noun' },
    { diacritized: 'شَعْر', glossZh: '头发', pos: 'noun' },
    { diacritized: 'شَعَرَ', glossZh: '感觉到', pos: 'verb' },
  ],
  سلم: [
    { diacritized: 'سِلْم', glossZh: '和平', pos: 'noun' },
    { diacritized: 'سُلَّم', glossZh: '梯子 / 量表', pos: 'noun' },
    { diacritized: 'سَلَّمَ', glossZh: '问候 / 递交', pos: 'verb' },
  ],
};

function stripDiacriticsAndNorm(word: string): string {
  return word
    .normalize('NFKC')
    .replace(TASHKIL_RE, '')
    .replace(/\u0640/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/ى/gu, 'ي')
    .replace(/ة/gu, 'ه');
}

function hasDiacritics(word: string): boolean {
  return TASHKIL_RE.test(word);
}

const G2P_BASE: Record<string, string> = {
  ا: 'aː', أ: 'ʔa', إ: 'ʔi', آ: 'ʔaː', ب: 'b', ت: 't', ث: 'θ',
  ج: 'dʒ', ح: 'ħ', خ: 'x', د: 'd', ذ: 'ð', ر: 'r', ز: 'z',
  س: 's', ش: 'ʃ', ص: 'sˤ', ض: 'dˤ', ط: 'tˤ', ظ: 'ðˤ', ع: 'ʕ',
  غ: 'ɣ', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n',
  ه: 'h', و: 'w', ي: 'j', ى: 'aː', ة: 'a', ء: 'ʔ', ئ: 'ʔ', ؤ: 'ʔ',
  'َ': 'a', 'ُ': 'u', 'ِ': 'i', 'ْ': '', 'ّ': 'ː', 'ً': 'an', 'ٌ': 'un', 'ٍ': 'in',
};

/**
 * Dialect-aware Arabic Grapheme-to-Phoneme (IPA approximation).
 * Reflects Urban Jordanian /q/ -> /ʔ/, /θ/ -> /t/, /ð/ -> /d/, and Rural Jordanian /q/ -> /g/.
 */
export function arabicToG2P(word: string, dialect: ArabicDialectVariant = 'ar-MSA'): string {
  let out = '';
  for (const ch of word) {
    if (ch === 'ق') {
      if (dialect === 'ar-JO-urban' || dialect === 'ar-LB' || dialect === 'ar-SY') {
        out += 'ʔ';
        continue;
      }
      if (dialect === 'ar-JO-rural' || dialect === 'ar-GULF') {
        out += 'ɡ';
        continue;
      }
    }
    if (dialect === 'ar-JO-urban' || dialect === 'ar-LEV') {
      if (ch === 'ث') {
        out += 't';
        continue;
      }
      if (ch === 'ذ') {
        out += 'd';
        continue;
      }
    }
    if (G2P_BASE[ch] !== undefined) {
      out += G2P_BASE[ch];
    }
  }
  return `/${out}/`;
}

interface PatternMatch {
  root: string;
  wazn: string;
  pos: ArabicMorphemeAnalysis['pos'];
}

function matchArabicPattern(stem: string): PatternMatch | null {
  const len = stem.length;
  // Form X: استفعل (6 chars) / مستفعل (6 chars) / استفعال (7 chars)
  if (len === 6 && stem.startsWith('است')) {
    return { root: `${stem[3]}-${stem[4]}-${stem[5]}`, wazn: 'اِسْتَفْعَلَ (Form X)', pos: 'verb' };
  }
  if (len === 7 && stem.startsWith('است') && stem[5] === 'ا') {
    return { root: `${stem[3]}-${stem[4]}-${stem[6]}`, wazn: 'اِسْتِفْعال (Form X Masdar)', pos: 'noun' };
  }
  if (len === 6 && stem.startsWith('مست')) {
    return { root: `${stem[3]}-${stem[4]}-${stem[5]}`, wazn: 'مُسْتَفْعِل (Form X Participle)', pos: 'adjective' };
  }
  // Form VIII: افتعل / افتعال / مفتعل
  if (len === 5 && stem[0] === 'ا' && stem[2] === 'ت') {
    return { root: `${stem[1]}-${stem[3]}-${stem[4]}`, wazn: 'اِفْتَعَلَ (Form VIII)', pos: 'verb' };
  }
  if (len === 6 && stem[0] === 'ا' && stem[2] === 'ت' && stem[4] === 'ا') {
    return { root: `${stem[1]}-${stem[3]}-${stem[5]}`, wazn: 'اِفْتِعال (Form VIII Masdar)', pos: 'noun' };
  }
  if (len === 5 && stem[0] === 'م' && stem[2] === 'ت') {
    return { root: `${stem[1]}-${stem[3]}-${stem[4]}`, wazn: 'مُفْتَعِل (Form VIII Participle)', pos: 'noun' };
  }
  // Form VII: انفعل
  if (len === 5 && stem.startsWith('ان')) {
    return { root: `${stem[2]}-${stem[3]}-${stem[4]}`, wazn: 'اِنْفَعَلَ (Form VII)', pos: 'verb' };
  }
  // Form VI: تفاعل
  if (len === 5 && stem[0] === 'ت' && stem[2] === 'ا') {
    return { root: `${stem[1]}-${stem[3]}-${stem[4]}`, wazn: 'تَفاعَلَ (Form VI)', pos: 'verb' };
  }
  // Form II Masdar: تفعيل / تفعلة
  if (len === 5 && stem[0] === 'ت' && stem[3] === 'ي') {
    return { root: `${stem[1]}-${stem[2]}-${stem[4]}`, wazn: 'تَفْعيل (Form II Masdar)', pos: 'noun' };
  }
  // Passive Participle: مفعول
  if (len === 5 && stem[0] === 'م' && stem[3] === 'و') {
    return { root: `${stem[1]}-${stem[2]}-${stem[4]}`, wazn: 'مَفْعول (Passive Participle)', pos: 'adjective' };
  }
  // Place / Tool noun: مفعله / مفعل
  if (len === 5 && stem[0] === 'م' && stem[4] === 'ه') {
    return { root: `${stem[1]}-${stem[2]}-${stem[3]}`, wazn: 'مَفْعَلة (Place Noun)', pos: 'noun' };
  }
  if (len === 4 && stem[0] === 'م') {
    return { root: `${stem[1]}-${stem[2]}-${stem[3]}`, wazn: 'مَفْعَل / مُفْعِل', pos: 'noun' };
  }
  // Active Participle: فاعل
  if (len === 4 && stem[1] === 'ا') {
    return { root: `${stem[0]}-${stem[2]}-${stem[3]}`, wazn: 'فاعِل (Active Participle)', pos: 'noun' };
  }
  // Form I / Adjectives: فعيل / فعال / فعول
  if (len === 4 && stem[2] === 'ي') {
    return { root: `${stem[0]}-${stem[1]}-${stem[3]}`, wazn: 'فَعيل', pos: 'adjective' };
  }
  if (len === 4 && stem[2] === 'ا') {
    return { root: `${stem[0]}-${stem[1]}-${stem[3]}`, wazn: 'فِعال / فَعال', pos: 'noun' };
  }
  if (len === 4 && stem[2] === 'و') {
    return { root: `${stem[0]}-${stem[1]}-${stem[3]}`, wazn: 'فَعول / فُعول', pos: 'noun' };
  }
  // Base triliteral: فعل
  if (len === 3) {
    return { root: `${stem[0]}-${stem[1]}-${stem[2]}`, wazn: 'فَعَلَ / فَعْل (Triliteral)', pos: 'unknown' };
  }
  return null;
}

export function analyzeArabicWord(
  surface: string,
  dialect: ArabicDialectVariant = 'ar-MSA',
  prevWordNormalized?: string,
): ArabicMorphemeAnalysis {
  const norm = stripDiacriticsAndNorm(surface);
  const g2pPhonetic = arabicToG2P(surface, dialect);

  // 1. Exact curated lexicon lookup (high precision for Jordanian/Levantine + academic MSA)
  const exact = KNOWN_LEXEMES[norm];
  if (exact) {
    return {
      surface,
      normalized: norm,
      proclitics: [],
      stem: norm,
      enclitics: [],
      root: exact.root,
      patternWazn: exact.wazn,
      pos: exact.pos,
      tenseAspect: exact.tenseAspect,
      personNumberGender: exact.personNumberGender,
      negated: exact.negated,
      msaEquivalent: exact.msa,
      diacritizedHint: exact.diacritized,
      g2pPhonetic,
    };
  }

  let stem = norm;
  const proclitics: string[] = [];
  const enclitics: string[] = [];
  let negated = false;
  let tenseAspect: ArabicMorphemeAnalysis['tenseAspect'];
  let personNumberGender: string | undefined;
  let inferredPos: ArabicMorphemeAnalysis['pos'] = 'unknown';

  // 2. Colloquial circumfix negation suffix `-ش` (e.g. `ما فهمتش`, `وما فهمتش`, `بعرفش`)
  if (
    stem.length >= 4 &&
    stem.endsWith('ش') &&
    (prevWordNormalized === 'ما' ||
      prevWordNormalized === 'وما' ||
      prevWordNormalized === 'فما' ||
      stem.startsWith('ب') ||
      stem.startsWith('م'))
  ) {
    enclitics.unshift('ش(neg)');
    stem = stem.slice(0, -1);
    negated = true;
  }

  // 3. Proclitic stripping (conjunctions, prepositions, definite article, future/progressive prefixes)
  if (stem.length >= 4 && (stem.startsWith('و') || stem.startsWith('ف'))) {
    proclitics.push(stem[0]);
    stem = stem.slice(1);
  }
  if (stem.length >= 5 && stem.startsWith('لل')) {
    proclitics.push('ل', 'ال');
    stem = stem.slice(2);
    inferredPos = 'noun';
  } else if (stem.length >= 5 && (stem.startsWith('بال') || stem.startsWith('كال') || stem.startsWith('فال'))) {
    proclitics.push(stem[0], 'ال');
    stem = stem.slice(3);
    inferredPos = 'noun';
  } else if (stem.length >= 4 && stem.startsWith('ال')) {
    proclitics.push('ال');
    stem = stem.slice(2);
    inferredPos = 'noun';
  } else if (
    stem.length >= 4 &&
    dialect !== 'ar-MSA' &&
    (stem.startsWith('بي') || stem.startsWith('بت') || stem.startsWith('بن') || stem.startsWith('ب'))
  ) {
    // Levantine/Jordanian progressive `بـ` prefix on imperfective verbs
    if (stem.startsWith('بي')) {
      proclitics.push('ب(prog)');
      stem = stem.slice(2);
      tenseAspect = 'progressive_b';
      personNumberGender = '3sg.m';
      inferredPos = 'verb';
    } else if (stem.startsWith('بت')) {
      proclitics.push('ب(prog)');
      stem = stem.slice(2);
      tenseAspect = 'progressive_b';
      personNumberGender = '2sg/3sg.f';
      inferredPos = 'verb';
    } else if (stem.startsWith('بن')) {
      proclitics.push('ب(prog)');
      stem = stem.slice(2);
      tenseAspect = 'progressive_b';
      personNumberGender = '1pl';
      inferredPos = 'verb';
    } else if (
      ['بكتب', 'بدرس', 'بفهم', 'بحكي', 'بروح', 'باخد', 'بشوف', 'بعرف', 'بقدر'].includes(norm)
    ) {
      proclitics.push('ب(prog)');
      stem = stem.slice(1);
      tenseAspect = 'progressive_b';
      personNumberGender = '1sg';
      inferredPos = 'verb';
    }
  } else if (stem.length >= 4 && ['ب', 'ل', 'ك'].includes(stem[0]) && inferredPos === 'unknown') {
    proclitics.push(stem[0]);
    stem = stem.slice(1);
  } else if (stem.length >= 5 && stem.startsWith('س') && ['ي', 'ت', 'ن', 'ا'].includes(stem[1])) {
    proclitics.push('س(fut)');
    stem = stem.slice(1);
    tenseAspect = 'future';
    inferredPos = 'verb';
  }

  // 4. Enclitic pronouns & nominal/verbal inflections
  const pronounSuffixes = ['هم', 'هن', 'كم', 'كن', 'نا', 'ها', 'ني'];
  for (const suf of pronounSuffixes) {
    if (stem.length - suf.length >= 3 && stem.endsWith(suf)) {
      enclitics.unshift(suf);
      stem = stem.slice(0, -suf.length);
      break;
    }
  }
  if (enclitics.length === 0) {
    if (stem.length >= 5 && (stem.endsWith('ون') || stem.endsWith('ين') || stem.endsWith('ات') || stem.endsWith('ان'))) {
      enclitics.unshift(stem.slice(-2));
      stem = stem.slice(0, -2);
      if (inferredPos === 'unknown') inferredPos = 'noun';
    } else if (stem.length >= 4 && stem.endsWith('وا')) {
      enclitics.unshift('وا(3pl/2pl)');
      stem = stem.slice(0, -2);
      inferredPos = 'verb';
      personNumberGender = personNumberGender || '3pl/2pl';
    } else if (stem.length >= 4 && ['ه', 'ك'].includes(stem[stem.length - 1]) && !KNOWN_LEXEMES[stem]) {
      // Keep feminine teh marbuta (normalized to ه) on known nouns if stem would drop below 3
      const candidate = stem.slice(0, -1);
      if (candidate.length >= 3 && !surface.endsWith('ة')) {
        enclitics.unshift(stem[stem.length - 1]);
        stem = candidate;
      }
    }
  }

  // 5. Imperfective verbal prefixes if not already classified as noun
  if (inferredPos !== 'noun' && stem.length === 4 && ['ي', 'ت', 'ن', 'ا'].includes(stem[0])) {
    const mapP: Record<string, string> = { ي: '3sg.m', ت: '2sg/3sg.f', ن: '1pl', ا: '1sg' };
    if (!personNumberGender) personNumberGender = mapP[stem[0]];
    if (!tenseAspect) tenseAspect = 'present_indicative';
    inferredPos = 'verb';
    stem = stem.slice(1);
  }

  // Re-check curated lexicon after affix stripping
  const stemKnown = KNOWN_LEXEMES[stem];
  const patternMatch = stemKnown
    ? { root: stemKnown.root, wazn: stemKnown.wazn, pos: stemKnown.pos }
    : matchArabicPattern(stem);

  // Check homograph ambiguity when surface text lacks diacritics
  const homographCandidates =
    !hasDiacritics(surface) && ARABIC_HOMOGRAPHS[stem] ? ARABIC_HOMOGRAPHS[stem] : undefined;

  return {
    surface,
    normalized: norm,
    proclitics,
    stem,
    enclitics,
    root: patternMatch?.root ?? null,
    patternWazn: patternMatch?.wazn ?? null,
    pos: inferredPos !== 'unknown' ? inferredPos : (patternMatch?.pos ?? 'unknown'),
    tenseAspect: tenseAspect ?? stemKnown?.tenseAspect,
    personNumberGender: personNumberGender ?? stemKnown?.personNumberGender,
    negated: negated || stemKnown?.negated || undefined,
    msaEquivalent: stemKnown?.msa,
    diacritizedHint: stemKnown?.diacritized,
    g2pPhonetic,
    homographCandidates,
  };
}

export function analyzeArabicSentenceMorphology(
  text: string,
  dialect: ArabicDialectVariant = 'ar-MSA',
): ArabicMorphemeAnalysis[] {
  const words = text.match(ARABIC_WORD_RE) || [];
  const results: ArabicMorphemeAnalysis[] = [];
  let prevNorm: string | undefined;
  for (const w of words) {
    const analysis = analyzeArabicWord(w, dialect, prevNorm);
    results.push(analysis);
    prevNorm = analysis.normalized;
  }
  return results;
}

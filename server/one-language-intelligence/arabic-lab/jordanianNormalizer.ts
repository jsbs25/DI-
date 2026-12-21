/**
 * ONE-ULI Arabic-Chinese Language Laboratory — Jordanian/Levantine <-> MSA Normalizer & Glossary
 *
 * Bridges spoken Jordanian (urban & rural), Palestinian, and Levantine Arabic to
 * Modern Standard Arabic (MSA) and idiomatic Simplified Chinese, enabling:
 * - Arabic -> MSA -> Chinese contrastive analysis
 * - Dialect-aware normalization for offline/lightweight MT adapters (like OPUS-MT)
 * - Academic Arabic-Chinese classroom glossary enrichment
 */
import type { ArabicDialectVariant, GlossaryTerm } from '../types.ts';
import { normalizeArabicScriptForMatch } from '../dialect-engine/dialectClassifier.ts';

export interface DialectMsaMapping {
  colloquialPattern: RegExp;
  colloquialDisplay: string;
  msaEquivalent: string;
  chineseGloss: string;
  dialect: ArabicDialectVariant;
  category: 'classroom' | 'pragmatic' | 'negation' | 'verb' | 'interrogative' | 'rural';
}

function arBoundary(expr: string): RegExp {
  return new RegExp(`(?<![\\u0621-\\u064A\\u0671-\\u06D3])(?:${expr})(?![\\u0621-\\u064A\\u0671-\\u06D3])`, 'gu');
}

export const JORDANIAN_TO_MSA_RULES: ReadonlyArray<DialectMsaMapping> = [
  // Multi-word idioms first (longest match priority)
  { colloquialPattern: arBoundary('عشان\\s+هيك|مشان\\s+هيك'), colloquialDisplay: 'عشان هيك', msaEquivalent: 'لذلك', chineseGloss: '因此 / 正因如此', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('ما\\s+فش\\s+إشي\\s+مستحيل|ما\\s+فش\\s+اشي\\s+مستحيل'), colloquialDisplay: 'ما فش إشي مستحيل', msaEquivalent: 'لا يوجد شيء مستحيل', chineseGloss: '没有什么是不可能的', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('ما\\s+فيش|مافيش'), colloquialDisplay: 'ما فيش', msaEquivalent: 'لا يوجد', chineseGloss: '没有 / 不存在', dialect: 'ar-PS', category: 'negation' },
  { colloquialPattern: arBoundary('خلينا\\s+نبلش'), colloquialDisplay: 'خلينا نبلش', msaEquivalent: 'دعونا نبدأ', chineseGloss: '我们开始吧', dialect: 'ar-JO-urban', category: 'classroom' },
  { colloquialPattern: arBoundary('ركزوا\\s+معي'), colloquialDisplay: 'ركزوا معي', msaEquivalent: 'انتبهوا معي', chineseGloss: '请跟我集中注意力', dialect: 'ar-JO-urban', category: 'classroom' },
  { colloquialPattern: arBoundary('واضح\\s+يا\\s+جماعة|واضح\\s+يا\\s+جماعه'), colloquialDisplay: 'واضح يا جماعة', msaEquivalent: 'هل هذا واضح للجميع', chineseGloss: '各位都听明白了吗', dialect: 'ar-JO-urban', category: 'classroom' },
  { colloquialPattern: arBoundary('الله\\s+يعطيكم\\s+العافية|الله\\s+يعطيكم\\s+العافيه'), colloquialDisplay: 'الله يعطيكم العافية', msaEquivalent: 'شكراً لجهودكم', chineseGloss: '大家辛苦了', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('يعطيك\\s+العافية|يعطيك\\s+العافيه'), colloquialDisplay: 'يعطيك العافية', msaEquivalent: 'بارك الله في جهدك', chineseGloss: '辛苦了', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('مش\\s+عارف'), colloquialDisplay: 'مش عارف', msaEquivalent: 'لا أعرف', chineseGloss: '不知道', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('مش\\s+واضح'), colloquialDisplay: 'مش واضح', msaEquivalent: 'غير واضح', chineseGloss: '不清楚', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('ما\\s+فهمتش'), colloquialDisplay: 'ما فهمتش', msaEquivalent: 'لم أفهم', chineseGloss: '我没听懂', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('ما\\s+بعرفش'), colloquialDisplay: 'ما بعرفش', msaEquivalent: 'لا أعرف', chineseGloss: '我不知道', dialect: 'ar-PS', category: 'negation' },
  { colloquialPattern: arBoundary('ما\\s+تنساش'), colloquialDisplay: 'ما تنساش', msaEquivalent: 'لا تنسَ', chineseGloss: '别忘了', dialect: 'ar-JO-urban', category: 'negation' },

  // Single-word core Jordanian/Levantine/Rural rules
  { colloquialPattern: arBoundary('هسا|هسع|هسة|هلأ|هلق|هلقيت'), colloquialDisplay: 'هسا', msaEquivalent: 'الآن', chineseGloss: '现在 / 马上', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('بديش'), colloquialDisplay: 'بديش', msaEquivalent: 'لا أريد', chineseGloss: '我不想 / 不需要', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('بدي'), colloquialDisplay: 'بدي', msaEquivalent: 'أريد', chineseGloss: '我想 / 我要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بدك'), colloquialDisplay: 'بدك', msaEquivalent: 'تريد', chineseGloss: '你想 / 你要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بده'), colloquialDisplay: 'بده', msaEquivalent: 'يريد', chineseGloss: '他想 / 他要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بدها'), colloquialDisplay: 'بدها', msaEquivalent: 'تريد', chineseGloss: '她想 / 她需要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بدنا'), colloquialDisplay: 'بدنا', msaEquivalent: 'نريد', chineseGloss: '我们要 / 我们需要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بدكم'), colloquialDisplay: 'بدكم', msaEquivalent: 'تريدون', chineseGloss: '你们要 / 你们需要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('بدهم'), colloquialDisplay: 'بدهم', msaEquivalent: 'يريدون', chineseGloss: '他们要', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('فش'), colloquialDisplay: 'فش', msaEquivalent: 'لا يوجد', chineseGloss: '没有', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('مش|مو'), colloquialDisplay: 'مش', msaEquivalent: 'ليس', chineseGloss: '不是 / 不', dialect: 'ar-JO-urban', category: 'negation' },
  { colloquialPattern: arBoundary('عشان|مشان|كرمال'), colloquialDisplay: 'عشان', msaEquivalent: 'لأن', chineseGloss: '因为 / 为了', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('شو'), colloquialDisplay: 'شو', msaEquivalent: 'ماذا', chineseGloss: '什么', dialect: 'ar-LEV', category: 'interrogative' },
  { colloquialPattern: arBoundary('ليش'), colloquialDisplay: 'ليش', msaEquivalent: 'لماذا', chineseGloss: '为什么', dialect: 'ar-LEV', category: 'interrogative' },
  { colloquialPattern: arBoundary('وين'), colloquialDisplay: 'وين', msaEquivalent: 'أين', chineseGloss: '哪里', dialect: 'ar-LEV', category: 'interrogative' },
  { colloquialPattern: arBoundary('إيمتى|ايمتى|ايمتا'), colloquialDisplay: 'إيمتى', msaEquivalent: 'متى', chineseGloss: '什么时候', dialect: 'ar-PS', category: 'interrogative' },
  { colloquialPattern: arBoundary('قديش|قديه'), colloquialDisplay: 'قديش', msaEquivalent: 'كم', chineseGloss: '多少', dialect: 'ar-JO-urban', category: 'interrogative' },
  { colloquialPattern: arBoundary('هاظ|هاظا|هاد|هادا'), colloquialDisplay: 'هاظ/هاد', msaEquivalent: 'هذا', chineseGloss: '这个', dialect: 'ar-JO-rural', category: 'rural' },
  { colloquialPattern: arBoundary('هظول|هول'), colloquialDisplay: 'هظول', msaEquivalent: 'هؤلاء', chineseGloss: '这些', dialect: 'ar-JO-rural', category: 'rural' },
  { colloquialPattern: arBoundary('هون'), colloquialDisplay: 'هون', msaEquivalent: 'هنا', chineseGloss: '这里', dialect: 'ar-LEV', category: 'pragmatic' },
  { colloquialPattern: arBoundary('غاد|هونيك'), colloquialDisplay: 'غاد', msaEquivalent: 'هناك', chineseGloss: '那里', dialect: 'ar-JO-rural', category: 'rural' },
  { colloquialPattern: arBoundary('إشي|اشي'), colloquialDisplay: 'إشي', msaEquivalent: 'شيء', chineseGloss: '东西 / 事物', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('هيك'), colloquialDisplay: 'هيك', msaEquivalent: 'هكذا', chineseGloss: '这样 / 如此', dialect: 'ar-LEV', category: 'pragmatic' },
  { colloquialPattern: arBoundary('لسا|لسه'), colloquialDisplay: 'لسا', msaEquivalent: 'ما زال', chineseGloss: '还 / 尚未', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('بالزبط'), colloquialDisplay: 'بالزبط', msaEquivalent: 'بالضبط', chineseGloss: '准确地说 / 正是如此', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('منيح|مليح'), colloquialDisplay: 'منيح/مليح', msaEquivalent: 'جيد', chineseGloss: '好 / 扎实', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('كتير'), colloquialDisplay: 'كتير', msaEquivalent: 'كثيراً', chineseGloss: '非常 / 很多', dialect: 'ar-LEV', category: 'pragmatic' },
  { colloquialPattern: arBoundary('شوي'), colloquialDisplay: 'شوي', msaEquivalent: 'قليلاً', chineseGloss: '稍微 / 一点点', dialect: 'ar-LEV', category: 'pragmatic' },
  { colloquialPattern: arBoundary('شوفوا'), colloquialDisplay: 'شوفوا', msaEquivalent: 'انظروا', chineseGloss: '请大家看', dialect: 'ar-JO-urban', category: 'classroom' },
  { colloquialPattern: arBoundary('رح|راح'), colloquialDisplay: 'رح', msaEquivalent: 'سوف', chineseGloss: '将要', dialect: 'ar-LEV', category: 'verb' },
  { colloquialPattern: arBoundary('دغري'), colloquialDisplay: 'دغري', msaEquivalent: 'مباشرة', chineseGloss: '直接 / 马上', dialect: 'ar-LEV', category: 'pragmatic' },
  { colloquialPattern: arBoundary('بكرة|بكره'), colloquialDisplay: 'بكرة', msaEquivalent: 'غداً', chineseGloss: '明天', dialect: 'ar-JO-urban', category: 'pragmatic' },
  { colloquialPattern: arBoundary('گال'), colloquialDisplay: 'گال', msaEquivalent: 'قال', chineseGloss: '说', dialect: 'ar-JO-rural', category: 'rural' },
  { colloquialPattern: arBoundary('بيفيد'), colloquialDisplay: 'بيفيد', msaEquivalent: 'يفيد', chineseGloss: '表示 / 有助于', dialect: 'ar-JO-urban', category: 'verb' },
  { colloquialPattern: arBoundary('نبلش'), colloquialDisplay: 'نبلش', msaEquivalent: 'نبدأ', chineseGloss: '我们开始', dialect: 'ar-JO-urban', category: 'classroom' },
];

export const ARABIC_CHINESE_CLASSROOM_GLOSSARY: ReadonlyArray<GlossaryTerm> = [
  { source: 'النحو', target: '句法学', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
  { source: 'الصرف', target: '形态学', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
  { source: 'الجذر', target: '词根', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
  { source: 'الوزن', target: '词型', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
  { source: 'التعدية', target: '使动/及物化', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
  { source: 'المبتدأ', target: '主语（起语）', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: false },
  { source: 'الخبر', target: '谓语（述语）', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: false },
  { source: 'الجامعة الأردنية', target: '约旦大学', domain: 'campus', dialect: 'ar-MSA', mandatory: true },
  { source: 'الفقه', target: '教法学', domain: 'academic', dialect: 'ar-MSA', mandatory: true },
  { source: 'البلاغة', target: '修辞学', domain: 'arabic_linguistics', dialect: 'ar-MSA', mandatory: true },
];

export interface ContrastiveDialectResult {
  originalText: string;
  msaNormalizedText: string;
  changed: boolean;
  replacements: Array<{
    colloquial: string;
    msa: string;
    chineseGloss: string;
    dialect: ArabicDialectVariant;
  }>;
}

export function normalizeJordanianLevantineToMsa(sourceText: string): ContrastiveDialectResult {
  let msa = String(sourceText || '').trim();
  const replacements: ContrastiveDialectResult['replacements'] = [];

  for (const rule of JORDANIAN_TO_MSA_RULES) {
    rule.colloquialPattern.lastIndex = 0;
    if (rule.colloquialPattern.test(msa)) {
      rule.colloquialPattern.lastIndex = 0;
      msa = msa.replace(rule.colloquialPattern, rule.msaEquivalent);
      replacements.push({
        colloquial: rule.colloquialDisplay,
        msa: rule.msaEquivalent,
        chineseGloss: rule.chineseGloss,
        dialect: rule.dialect,
      });
    }
    rule.colloquialPattern.lastIndex = 0;
  }

  msa = msa.replace(/\s+/g, ' ').trim();
  return {
    originalText: sourceText,
    msaNormalizedText: msa,
    changed: normalizeArabicScriptForMatch(msa) !== normalizeArabicScriptForMatch(sourceText),
    replacements,
  };
}

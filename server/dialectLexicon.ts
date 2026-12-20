// Comparative dialect lexicon and analyzer for Arabic regional dialects <-> Modern Standard Arabic (MSA),
// plus Mandarin <-> Cantonese markers and Japanese register hints.
// Enables genuine dialect detection, dual-track parallel output, and concise nuance notes even with zero API keys.

export interface DialectRule {
  dialectCode: string;
  labelZh: string;
  labelEn: string;
  labelAr: string;
  noteZh: string;
  noteEn: string;
  noteAr: string;
  replacements: Array<{ pattern: RegExp; msa: string; glossZh: string; glossEn: string; glossAr: string }>;
}

// JS \b only matches ASCII [A-Za-z0-9_]; match pure Arabic letters (exclude Arabic punctuation ، ؟ ؛ at U+060C/061B/061F).
function arWord(expr: string): RegExp {
  return new RegExp(`(?<![\\u0621-\\u064A\\u0671-\\u06D3])(?:${expr})(?![\\u0621-\\u064A\\u0671-\\u06D3])`, 'gi');
}

const ARABIC_DIALECT_RULES: DialectRule[] = [
  {
    dialectCode: 'ar-levant',
    labelZh: '黎凡特/约旦方言',
    labelEn: 'Levantine / Jordanian',
    labelAr: 'شامي / أردني',
    noteZh: '检测到黎凡特/约旦口语表达，已同步附现代标准语对照。',
    noteEn: 'Levantine/Jordanian colloquial phrasing detected; paired with Modern Standard Arabic.',
    noteAr: 'تم رصد تعبير شامي/أردني عامي مع مقابل بالفصحى المعاصرة.',
    replacements: [
      { pattern: arWord('مرحبا\\s+يا\\s+خوي'), msa: 'مرحباً يا أخي', glossZh: '你好兄弟', glossEn: 'hello brother', glossAr: 'تحية ودية' },
      { pattern: arWord('يا\\s+خوي'), msa: 'يا أخي', glossZh: '兄弟', glossEn: 'brother', glossAr: 'أخي' },
      { pattern: arWord('قديه\\s+بتاخد'), msa: 'كم تتقاضى', glossZh: '多少钱', glossEn: 'how much do you charge', glossAr: 'كم الأجرة' },
      { pattern: arWord('قديه|قديش'), msa: 'كم', glossZh: '多少', glossEn: 'how much', glossAr: 'كم' },
      { pattern: arWord('هسا|هسع|هلأ'), msa: 'الآن', glossZh: '现在', glossEn: 'now', glossAr: 'الآن' },
      { pattern: arWord('بدي'), msa: 'أريد', glossZh: '我想要', glossEn: 'I want', glossAr: 'أريد' },
      { pattern: arWord('بدك'), msa: 'تريد', glossZh: '你想要', glossEn: 'you want', glossAr: 'تريد' },
      { pattern: arWord('بده'), msa: 'يريد', glossZh: '他想要', glossEn: 'he wants', glossAr: 'يريد' },
      { pattern: arWord('بدنا'), msa: 'نريد', glossZh: '我们想要', glossEn: 'we want', glossAr: 'نريد' },
      { pattern: arWord('شو'), msa: 'ماذا', glossZh: '什么', glossEn: 'what', glossAr: 'ماذا' },
      { pattern: arWord('ليش'), msa: 'لماذا', glossZh: '为什么', glossEn: 'why', glossAr: 'لماذا' },
      { pattern: arWord('وين'), msa: 'أين', glossZh: '哪里', glossEn: 'where', glossAr: 'أين' },
      { pattern: arWord('كيفك'), msa: 'كيف حالك', glossZh: '你好吗', glossEn: 'how are you', glossAr: 'كيف حالك' },
      { pattern: arWord('منيح|مليح'), msa: 'جيد', glossZh: '好/不错', glossEn: 'good', glossAr: 'جيد' },
      { pattern: arWord('كثير|كتير'), msa: 'كثيراً', glossZh: '很/非常', glossEn: 'very', glossAr: 'كثيراً' },
      { pattern: arWord('يلا'), msa: 'هيا بنا', glossZh: '走吧', glossEn: "let's go", glossAr: 'هيا' },
      { pattern: arWord('عشان|مشان'), msa: 'من أجل', glossZh: '为了', glossEn: 'because / for', glossAr: 'من أجل' },
      { pattern: arWord('أروح\\s+على'), msa: 'أذهب إلى', glossZh: '去', glossEn: 'go to', glossAr: 'أذهب إلى' },
      { pattern: arWord('بروح|أروح'), msa: 'أذهب', glossZh: '去', glossEn: 'go', glossAr: 'أذهب' },
      { pattern: arWord('بتحكي'), msa: 'تتحدث', glossZh: '你说', glossEn: 'you speak', glossAr: 'تتحدث' },
      { pattern: arWord('مش\\s+عارف'), msa: 'لا أعرف', glossZh: '不知道', glossEn: "don't know", glossAr: 'لا أعرف' },
      { pattern: arWord('يسلمو'), msa: 'شكراً جزيلاً', glossZh: '多谢', glossEn: 'thank you kindly', glossAr: 'شكراً' },
      { pattern: arWord('يعطيك\\s+العافية'), msa: 'بارك الله في جهدك', glossZh: '辛苦了', glossEn: 'well done / bless your effort', glossAr: 'دعاء بالتوفيق' },
      { pattern: arWord('زلمة'), msa: 'رجل', glossZh: '男人/哥们', glossEn: 'man / guy', glossAr: 'رجل' },
      { pattern: arWord('مصاري'), msa: 'نقود', glossZh: '钱', glossEn: 'money', glossAr: 'نقود' },
      { pattern: arWord('بكرة'), msa: 'غداً', glossZh: '明天', glossEn: 'tomorrow', glossAr: 'غداً' },
    ],
  },
  {
    dialectCode: 'ar-egypt',
    labelZh: '埃及方言',
    labelEn: 'Egyptian Arabic',
    labelAr: 'مصري',
    noteZh: '检测到埃及开罗口语表达，已同步附现代标准语对照。',
    noteEn: 'Egyptian colloquial phrasing detected; paired with Modern Standard Arabic.',
    noteAr: 'تم رصد تعبير مصري عامي مع مقابل بالفصحى.',
    replacements: [
      { pattern: arWord('إزيك|ازيك'), msa: 'كيف حالك', glossZh: '你好吗', glossEn: 'how are you', glossAr: 'كيف حالك' },
      { pattern: arWord('عايز|عاوز'), msa: 'أريد', glossZh: '我想要', glossEn: 'I want', glossAr: 'أريد' },
      { pattern: arWord('عايزة|عاوزة'), msa: 'أريد', glossZh: '我想要', glossEn: 'I want', glossAr: 'أريد' },
      { pattern: arWord('دلوقتي'), msa: 'الآن', glossZh: '现在', glossEn: 'now', glossAr: 'الآن' },
      { pattern: arWord('كده|كدا'), msa: 'هكذا', glossZh: '这样', glossEn: 'like this', glossAr: 'هكذا' },
      { pattern: arWord('إيه|ايه'), msa: 'ماذا', glossZh: '什么', glossEn: 'what', glossAr: 'ماذا' },
      { pattern: arWord('فين'), msa: 'أين', glossZh: '哪里', glossEn: 'where', glossAr: 'أين' },
      { pattern: arWord('ليه'), msa: 'لماذا', glossZh: '为什么', glossEn: 'why', glossAr: 'لماذا' },
      { pattern: arWord('علشان'), msa: 'لأن', glossZh: '因为/为了', glossEn: 'because', glossAr: 'لأن' },
      { pattern: arWord('أوي|قوي'), msa: 'جداً', glossZh: '非常', glossEn: 'very', glossAr: 'جداً' },
      { pattern: arWord('فلوس'), msa: 'نقود', glossZh: '钱', glossEn: 'money', glossAr: 'نقود' },
      { pattern: arWord('بص'), msa: 'انظر', glossZh: '看', glossEn: 'look', glossAr: 'انظر' },
      { pattern: arWord('كويس'), msa: 'جيد', glossZh: '不错', glossEn: 'good', glossAr: 'جيد' },
      { pattern: arWord('عامل\\s+إيه'), msa: 'كيف أحوالك', glossZh: '最近怎么样', glossEn: 'how are things', glossAr: 'كيف أحوالك' },
    ],
  },
  {
    dialectCode: 'ar-gulf',
    labelZh: '海湾方言',
    labelEn: 'Gulf (Khaleeji)',
    labelAr: 'خليجي',
    noteZh: '检测到海湾口语表达，已同步附现代标准语对照。',
    noteEn: 'Gulf (Khaleeji) phrasing detected; paired with Modern Standard Arabic.',
    noteAr: 'تم رصد تعبير خليجي مع مقابل بالفصحى.',
    replacements: [
      { pattern: arWord('شلونك'), msa: 'كيف حالك', glossZh: '你好吗', glossEn: 'how are you', glossAr: 'كيف حالك' },
      { pattern: arWord('شخبارك'), msa: 'ما أخبارك', glossZh: '近况如何', glossEn: "what's new", glossAr: 'ما أخبارك' },
      { pattern: arWord('أبي|ابغى|أبغى'), msa: 'أريد', glossZh: '我想要', glossEn: 'I want', glossAr: 'أريد' },
      { pattern: arWord('الحين'), msa: 'الآن', glossZh: '现在', glossEn: 'now', glossAr: 'الآن' },
      { pattern: arWord('وايد'), msa: 'كثيراً', glossZh: '非常', glossEn: 'very / a lot', glossAr: 'كثيراً' },
      { pattern: arWord('شنو|شنهو'), msa: 'ماذا', glossZh: '什么', glossEn: 'what', glossAr: 'ماذا' },
      { pattern: arWord('خوش'), msa: 'ممتاز', glossZh: '很棒', glossEn: 'great', glossAr: 'ممتاز' },
      { pattern: arWord('زين'), msa: 'حسناً', glossZh: '好的', glossEn: 'good / okay', glossAr: 'حسناً' },
      { pattern: arWord('ماكو'), msa: 'لا يوجد', glossZh: '没有', glossEn: 'there is none', glossAr: 'لا يوجد' },
    ],
  },
  {
    dialectCode: 'ar-maghreb',
    labelZh: '马格里布/北非方言',
    labelEn: 'Maghrebi (Darija)',
    labelAr: 'دارجة مغاربية',
    noteZh: '检测到北非达里贾口语，已同步附现代标准语对照。',
    noteEn: 'Maghrebi Darija phrasing detected; paired with Modern Standard Arabic.',
    noteAr: 'تم رصد الدارجة المغاربية مع مقابل بالفصحى.',
    replacements: [
      { pattern: arWord('واش'), msa: 'هل / ماذا', glossZh: '是否/什么', glossEn: 'what / is it', glossAr: 'ماذا' },
      { pattern: arWord('بزاف'), msa: 'كثيراً', glossZh: '非常', glossEn: 'very much', glossAr: 'كثيراً' },
      { pattern: arWord('دابا'), msa: 'الآن', glossZh: '现在', glossEn: 'now', glossAr: 'الآن' },
      { pattern: arWord('مزيان'), msa: 'جيد', glossZh: '好', glossEn: 'good', glossAr: 'جيد' },
      { pattern: arWord('كيفاش'), msa: 'كيف', glossZh: '怎么', glossEn: 'how', glossAr: 'كيف' },
      { pattern: arWord('بغيت'), msa: 'أريد', glossZh: '我想要', glossEn: 'I want', glossAr: 'أريد' },
      { pattern: arWord('ديال'), msa: 'الخاص بـ', glossZh: '……的', glossEn: 'belonging to', glossAr: 'الخاص بـ' },
    ],
  },
];

// Reverse conversion: MSA -> Levantine/Jordanian colloquial phrasing for dual-track comparison
const MSA_TO_LEVANTINE_MAP: Array<{ pattern: RegExp; colloquial: string }> = [
  { pattern: arWord('أريد|اريد'), colloquial: 'بدي' },
  { pattern: arWord('تريد'), colloquial: 'بدك' },
  { pattern: arWord('نريد'), colloquial: 'بدنا' },
  { pattern: arWord('ماذا'), colloquial: 'شو' },
  { pattern: arWord('لماذا'), colloquial: 'ليش' },
  { pattern: arWord('أين|اين'), colloquial: 'وين' },
  { pattern: arWord('الآن|الان'), colloquial: 'هسا' },
  { pattern: arWord('كيف\\s+حالك'), colloquial: 'كيفك' },
  { pattern: arWord('جيداً?'), colloquial: 'منيح' },
  { pattern: arWord('كثيراً'), colloquial: 'كتير' },
  { pattern: arWord('غداً'), colloquial: 'بكرة' },
  { pattern: arWord('لا\\s+أعرف'), colloquial: 'مش عارف' },
  { pattern: arWord('أذهب\\s+إلى'), colloquial: 'أروح على' },
  { pattern: arWord('من\\s+أجل'), colloquial: 'عشان' },
  { pattern: arWord('كم\\s+الثمن|كم\\s+السعر'), colloquial: 'قديه السعر' },
  { pattern: arWord('شكراً\\s+جزيلاً'), colloquial: 'يسلمو كتير' },
  { pattern: arWord('حسناً'), colloquial: 'ماشي' },
  { pattern: arWord('هيا'), colloquial: 'يلا' },
];

const CANTONESE_MARKERS: Array<{ pattern: RegExp; mandarin: string }> = [
  { pattern: /唔该/g, mandarin: '请问/谢谢' },
  { pattern: /系咪/g, mandarin: '是不是' },
  { pattern: /点解/g, mandarin: '为什么' },
  { pattern: /冇/g, mandarin: '没有' },
  { pattern: /咗/g, mandarin: '了' },
  { pattern: /嘅/g, mandarin: '的' },
  { pattern: /喺/g, mandarin: '在' },
  { pattern: /咩|乜/g, mandarin: '什么' },
  { pattern: /佢/g, mandarin: '他/她' },
  { pattern: /哋/g, mandarin: '们' },
  { pattern: /嘢/g, mandarin: '东西' },
];

const ARABIC_TRANSLIT_MAP: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'i', 'آ': 'aa', 'ب': 'b', 'ت': 't', 'ث': 'th',
  'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z',
  'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': "'a",
  'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a', 'ء': "'", 'ئ': "'i",
  'ؤ': "'u", 'َ': 'a', 'ُ': 'u', 'ِ': 'i', 'ْ': '', 'ّ': '', 'ً': 'an',
  'ٌ': 'un', 'ٍ': 'in',
};

export function transliterateArabicBasic(text: string): string {
  if (!/[\u0600-\u06FF]/.test(text)) return '';
  let out = '';
  for (const ch of text) {
    if (ARABIC_TRANSLIT_MAP[ch] !== undefined) {
      out += ARABIC_TRANSLIT_MAP[ch];
    } else if (/[\s.,!?؛،\-:]/.test(ch)) {
      out += ch === '،' ? ', ' : ch === '؟' ? '?' : ch === '؛' ? ';' : ch;
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch;
    }
  }
  return out
    .replace(/\s+/g, ' ')
    .replace(/aa+/g, 'aa')
    .trim();
}

export interface DialectEnrichment {
  detectedDialect: string;
  standardEquivalent: string;
  dialectVariant: string;
  phoneticFallback: string;
  nuanceNote: string;
}

export function analyzeDialectAndBuildParallel(params: {
  sourceText: string;
  translatedText: string;
  targetDialectCode?: string;
  register: 'natural' | 'formal' | 'colloquial';
  explanationLang: 'zh' | 'en' | 'ar';
}): DialectEnrichment {
  const { sourceText, translatedText, targetDialectCode, register, explanationLang } = params;
  const pickNote = (zh: string, en: string, ar: string) =>
    explanationLang === 'ar' ? ar : explanationLang === 'en' ? en : zh;

  let detectedDialect = '';
  let standardEquivalent = '';
  let dialectVariant = '';
  let nuanceNote = '';

  // 1. Check Arabic source for regional dialect markers -> produce clean MSA parallel
  if (/[\u0600-\u06FF]/.test(sourceText)) {
    let bestRule: DialectRule | null = null;
    let bestHits = 0;
    for (const rule of ARABIC_DIALECT_RULES) {
      let hits = 0;
      for (const rep of rule.replacements) {
        if (rep.pattern.test(sourceText)) hits += 1;
        rep.pattern.lastIndex = 0;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestRule = rule;
      }
    }

    if (bestRule && bestHits > 0) {
      detectedDialect = pickNote(bestRule.labelZh, bestRule.labelEn, bestRule.labelAr);
      let msaCandidate = sourceText;
      const matchedGlosses: string[] = [];
      for (const rep of bestRule.replacements) {
        if (rep.pattern.test(msaCandidate)) {
          rep.pattern.lastIndex = 0;
          msaCandidate = msaCandidate.replace(rep.pattern, rep.msa);
          if (matchedGlosses.length < 3) {
            matchedGlosses.push(pickNote(rep.glossZh, rep.glossEn, rep.glossAr));
          }
        }
        rep.pattern.lastIndex = 0;
      }
      if (msaCandidate.trim() !== sourceText.trim()) {
        standardEquivalent = msaCandidate.trim();
      }
      const glossSuffix =
        matchedGlosses.length > 0
          ? pickNote(
              ` 关键词：${matchedGlosses.join('、')}。`,
              ` Key terms: ${matchedGlosses.join(', ')}.`,
              ` مصطلحات: ${matchedGlosses.join('، ')}.`
            )
          : '';
      nuanceNote = `${pickNote(bestRule.noteZh, bestRule.noteEn, bestRule.noteAr)}${glossSuffix}`;
    } else if (/[\u064B-\u0652]/.test(sourceText)) {
      detectedDialect = pickNote('阿拉伯语 · 标准语 (MSA)', 'Arabic · Modern Standard', 'العربية الفصحى');
    }
  }

  // 2. If target output is Arabic, build complementary colloquial <-> MSA dual-track variant
  if (/[\u0600-\u06FF]/.test(translatedText) && !dialectVariant) {
    const wantsColloquial =
      targetDialectCode === 'ar-levant' ||
      targetDialectCode === 'ar-egypt' ||
      targetDialectCode === 'ar-gulf' ||
      targetDialectCode === 'ar-maghreb' ||
      register === 'colloquial';

    let levantCandidate = translatedText;
    for (const item of MSA_TO_LEVANTINE_MAP) {
      levantCandidate = levantCandidate.replace(item.pattern, item.colloquial);
    }

    if (levantCandidate.trim() !== translatedText.trim()) {
      dialectVariant = levantCandidate.trim();
      if (!nuanceNote && wantsColloquial) {
        nuanceNote = pickNote(
          '上方为通用译文，双轨区提供黎凡特/约旦口语常用说法。',
          'Paired with everyday Levantine/Jordanian colloquial phrasing.',
          'مرفق مع الصياغة اليومية الشامية/الأردنية.'
        );
      }
    } else if (wantsColloquial && !standardEquivalent) {
      // Check if Google already emitted colloquial Arabic and build MSA track
      let msaOut = translatedText;
      for (const rep of ARABIC_DIALECT_RULES[0].replacements) {
        msaOut = msaOut.replace(rep.pattern, rep.msa);
        rep.pattern.lastIndex = 0;
      }
      if (msaOut.trim() !== translatedText.trim()) {
        standardEquivalent = msaOut.trim();
      }
    }
  }

  // 3. Cantonese source detection -> Mandarin parallel
  if (!detectedDialect && /(唔该|系咪|点解|冇|咗|嘅|喺|咩|乜|佢|哋|嘢)/.test(sourceText)) {
    detectedDialect = pickNote('中文 · 粤语口语', 'Chinese · Cantonese', 'الصينية · الكانتونية');
    let mand = sourceText;
    for (const c of CANTONESE_MARKERS) {
      mand = mand.replace(c.pattern, c.mandarin);
    }
    if (mand !== sourceText) {
      standardEquivalent = mand;
    }
    if (!nuanceNote) {
      nuanceNote = pickNote(
        '检测到粤语口语词汇，已附普通话对照。',
        'Cantonese colloquial phrasing detected; paired with Standard Mandarin.',
        'تم رصد تعبير كانتوني مع مقابل بالماندرين.'
      );
    }
  }

  // 4. Japanese politeness nuance
  if (!nuanceNote && /[\u3040-\u30FF]/.test(translatedText)) {
    if (/(です|ます|でしょうか|ございます)/.test(translatedText)) {
      nuanceNote = pickNote(
        '日语采用礼貌敬语（です/ます），适合日常礼貌沟通。',
        'Uses polite Japanese (desu/masu), suitable for courteous daily dialogue.',
        'تستخدم صيغة يابانية مهذبة مناسبة للمحادثات اليومية.'
      );
    } else if (targetDialectCode === 'ja-casual') {
      nuanceNote = pickNote(
        '日语采用轻松朋友口语（タメ口），适合熟人交流。',
        'Uses casual Japanese suitable for close friends.',
        'تستخدم صيغة يابانية غير رسمية مناسبة للأصدقاء.'
      );
    }
  }

  // 5. Phonetic transliteration fallback when Arabic output lacks public dt=rm romanization
  const phoneticFallback = /[\u0600-\u06FF]/.test(translatedText)
    ? transliterateArabicBasic(translatedText)
    : '';

  return {
    detectedDialect,
    standardEquivalent,
    dialectVariant,
    phoneticFallback,
    nuanceNote,
  };
}

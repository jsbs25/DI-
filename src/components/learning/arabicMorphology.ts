// Pure client-side Arabic linguistic engine + curated bilingual Arabic/English datasets:
// 1. Lossless 3-stage Tashkeel (diacritics) fading projection
// 2. Triliteral Semitic Root Family & Verb Conjugation explorer
// 3. MSA <-> Egyptian / Levantine Dialect daily comparisons
// 4. Arabic guttural/emphatic/shadda minimal-pair drills
// 5. English high-frequency roots/affixes & connected-speech drills

export type TashkeelMode = 'full' | 'partial' | 'none';

const ALL_HARAKAT_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/g;
const CASE_ENDING_RE = /[\u064B-\u0650](?=[\s.,،؛؟!:"'»)\]]|$)/g;
const BASIC_VOWEL_MARKS_RE = /[\u064E\u064F\u0650\u0652]/g;

/**
 * Lossless projection of Arabic diacritics (tashkeel):
 * - 'full': preserve complete vocalization
 * - 'partial': keep shadda, tanwin, and internal vowel hints while fading final case endings and sukun
 * - 'none': native unvocalized script
 */
export function applyTashkeelMode(text: string, mode: TashkeelMode): string {
  if (!text || mode === 'full') return text;
  if (mode === 'none') return text.replace(ALL_HARAKAT_RE, '');
  // Partial: strip trailing case endings & sukun first, keep shadda (\u0651) and tanwin for readability
  return text.replace(CASE_ENDING_RE, '').replace(/\u0652/g, '');
}

/** Normalize Arabic token for offline lookup (strip harakat & tatweel & surrounding punctuation) */
export function normalizeArabicLookup(token: string): string {
  return String(token || '')
    .replace(ALL_HARAKAT_RE, '')
    .replace(/\u0640/g, '')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .trim();
}

export function stripShortVowelsOnly(text: string): string {
  return text.replace(BASIC_VOWEL_MARKS_RE, '');
}

export interface RootDerivative {
  word: string;
  unvocalized: string;
  translit: string;
  pattern: string;
  posZh: string;
  posEn: string;
  meaningZh: string;
  meaningEn: string;
  exampleAr: string;
  exampleZh: string;
}

export interface VerbConjugation {
  pronounAr: string;
  pronounZh: string;
  past: string;
  present: string;
  translitPresent: string;
}

export interface ArabicRootFamily {
  id: string;
  root: string;
  letters: [string, string, string];
  coreMeaningZh: string;
  coreMeaningEn: string;
  derivatives: RootDerivative[];
  conjugations: VerbConjugation[];
}

export const ARABIC_ROOT_FAMILIES: ArabicRootFamily[] = [
  {
    id: 'ktb',
    root: 'ك - ت - ب',
    letters: ['ك', 'ت', 'ب'],
    coreMeaningZh: '书写、记录与文书',
    coreMeaningEn: 'Writing & correspondence',
    derivatives: [
      { word: 'كَتَبَ', unvocalized: 'كتب', translit: 'kataba', pattern: 'Form I (فَعَلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '写、书写', meaningEn: 'to write', exampleAr: 'كَتَبَ الطَّالِبُ رِسَالَةً قَصِيرَةً.', exampleZh: '学生写了一封短信。' },
      { word: 'كِتَابٌ', unvocalized: 'كتاب', translit: 'kitāb', pattern: 'فِعَال', posZh: '名词', posEn: 'Noun', meaningZh: '书、著作', meaningEn: 'book', exampleAr: 'هٰذَا الكِتَابُ مُفِيدٌ جِدًّا.', exampleZh: '这本书非常有用。' },
      { word: 'كَاتِبٌ', unvocalized: 'كاتب', translit: 'kātib', pattern: 'فَاعِل (主动分词)', posZh: '名词', posEn: 'Noun', meaningZh: '作家、作者', meaningEn: 'writer / author', exampleAr: 'الكَاتِبُ يَشْرَحُ الفِكْرَةَ بِوُضُوحٍ.', exampleZh: '作者清晰地阐述了这个想法。' },
      { word: 'مَكْتَبٌ', unvocalized: 'مكتب', translit: 'maktab', pattern: 'مَفْعَل (地点)', posZh: '名词', posEn: 'Noun', meaningZh: '办公室、书桌', meaningEn: 'office / desk', exampleAr: 'أَعْمَلُ فِي المَكْتَبِ كُلَّ صَبَاحٍ.', exampleZh: '我每天早上在办公室工作。' },
      { word: 'مَكْتَبَةٌ', unvocalized: 'مكتبة', translit: 'maktaba', pattern: 'مَفْعَلَة', posZh: '名词', posEn: 'Noun', meaningZh: '图书馆、书店', meaningEn: 'library / bookstore', exampleAr: 'ذَهَبْتُ إِلَى المَكْتَبَةِ لِلْقِرَاءَةِ.', exampleZh: '我去图书馆看书了。' },
      { word: 'مَكْتُوبٌ', unvocalized: 'مكتوب', translit: 'maktūb', pattern: 'مَفْعُول (被动分词)', posZh: '形容词/名词', posEn: 'Adj / Noun', meaningZh: '写好的、信件', meaningEn: 'written / letter', exampleAr: 'التَّفَاصِيلُ مَكْتُوبَةٌ هُنَا.', exampleZh: '细节都写在这里了。' },
    ],
    conjugations: [
      { pronounAr: 'أَنَا', pronounZh: '我', past: 'كَتَبْتُ', present: 'أَكْتُبُ', translitPresent: 'aktubu' },
      { pronounAr: 'أَنْتَ', pronounZh: '你（男）', past: 'كَتَبْتَ', present: 'تَكْتُبُ', translitPresent: 'taktubu' },
      { pronounAr: 'أَنْتِ', pronounZh: '你（女）', past: 'كَتَبْتِ', present: 'تَكْتُبِينَ', translitPresent: 'taktubīna' },
      { pronounAr: 'هُوَ', pronounZh: '他', past: 'كَتَبَ', present: 'يَكْتُبُ', translitPresent: 'yaktubu' },
      { pronounAr: 'هِيَ', pronounZh: '她', past: 'كَتَبَتْ', present: 'تَكْتُبُ', translitPresent: 'taktubu' },
      { pronounAr: 'نَحْنُ', pronounZh: '我们', past: 'كَتَبْنَا', present: 'نَكْتُبُ', translitPresent: 'naktubu' },
    ],
  },
  {
    id: 'elm',
    root: 'ع - ل - م',
    letters: ['ع', 'ل', 'م'],
    coreMeaningZh: '知识、知晓与教导',
    coreMeaningEn: 'Knowledge & learning',
    derivatives: [
      { word: 'عَلِمَ', unvocalized: 'علم', translit: 'ʿalima', pattern: 'Form I (فَعِلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '知道、了解', meaningEn: 'to know', exampleAr: 'عَلِمْتُ بِالخَبَرِ اليَوْمَ.', exampleZh: '我今天得知了这个消息。' },
      { word: 'تَعَلَّمَ', unvocalized: 'تعلم', translit: 'taʿallama', pattern: 'Form V (تَفَعَّلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '学习、研习', meaningEn: 'to learn', exampleAr: 'أَتَعَلَّمُ اللُّغَةَ العَرَبِيَّةَ كُلَّ يَوْمٍ.', exampleZh: '我每天学习阿拉伯语。' },
      { word: 'عِلْمٌ', unvocalized: 'علم', translit: 'ʿilm', pattern: 'فِعْل', posZh: '名词', posEn: 'Noun', meaningZh: '科学、学问', meaningEn: 'science / knowledge', exampleAr: 'العِلْمُ نُورٌ.', exampleZh: '知识就是光明。' },
      { word: 'مُعَلِّمٌ', unvocalized: 'معلم', translit: 'muʿallim', pattern: 'Form II 主动分词', posZh: '名词', posEn: 'Noun', meaningZh: '老师、教练', meaningEn: 'teacher', exampleAr: 'المُعَلِّمُ يَشْرَحُ الدَّرْسَ بِصَبْرٍ.', exampleZh: '老师耐心地讲解课文。' },
      { word: 'عَالَمٌ', unvocalized: 'عالم', translit: 'ʿālam', pattern: 'فَاعَل', posZh: '名词', posEn: 'Noun', meaningZh: '世界', meaningEn: 'world', exampleAr: 'نَعِيشُ فِي عَالَمٍ مُتَصِلٍ.', exampleZh: '我们生活在一个互联的世界。' },
      { word: 'مَعْلُومَةٌ', unvocalized: 'معلومة', translit: 'maʿlūma', pattern: 'مَفْعُولَة', posZh: '名词', posEn: 'Noun', meaningZh: '信息、资料', meaningEn: 'information', exampleAr: 'هٰذِهِ مَعْلُومَةٌ دَقِيقَةٌ.', exampleZh: '这是一条准确的信息。' },
    ],
    conjugations: [
      { pronounAr: 'أَنَا', pronounZh: '我', past: 'تَعَلَّمْتُ', present: 'أَتَعَلَّمُ', translitPresent: 'ataʿallamu' },
      { pronounAr: 'أَنْتَ', pronounZh: '你（男）', past: 'تَعَلَّمْتَ', present: 'تَتَعَلَّمُ', translitPresent: 'tataʿallamu' },
      { pronounAr: 'أَنْتِ', pronounZh: '你（女）', past: 'تَعَلَّمْتِ', present: 'تَتَعَلَّمِينَ', translitPresent: 'tataʿallamīna' },
      { pronounAr: 'هُوَ', pronounZh: '他', past: 'تَعَلَّمَ', present: 'يَتَعَلَّمُ', translitPresent: 'yataʿallamu' },
      { pronounAr: 'هِيَ', pronounZh: '她', past: 'تَعَلَّمَتْ', present: 'تَتَعَلَّمُ', translitPresent: 'tataʿallamu' },
      { pronounAr: 'نَحْنُ', pronounZh: '我们', past: 'تَعَلَّمْنَا', present: 'نَتَعَلَّمُ', translitPresent: 'nataʿallamu' },
    ],
  },
  {
    id: 'qra',
    root: 'ق - ر - أ',
    letters: ['ق', 'ر', 'أ'],
    coreMeaningZh: '阅读、朗诵与招请',
    coreMeaningEn: 'Reading & reciting',
    derivatives: [
      { word: 'قَرَأَ', unvocalized: 'قرأ', translit: 'qaraʾa', pattern: 'Form I (فَعَلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '阅读、念', meaningEn: 'to read', exampleAr: 'قَرَأْتُ صَفْحَتَيْنِ قَبْلَ النَّوْمِ.', exampleZh: '我睡前读了两页书。' },
      { word: 'قِرَاءَةٌ', unvocalized: 'قراءة', translit: 'qirāʾa', pattern: 'فِعَالَة (词根名词)', posZh: '名词', posEn: 'Noun', meaningZh: '阅读、朗读', meaningEn: 'reading', exampleAr: 'القِرَاءَةُ غِذَاءُ العَقْلِ.', exampleZh: '阅读是心灵的粮食。' },
      { word: 'قَارِئٌ', unvocalized: 'قارئ', translit: 'qāriʾ', pattern: 'فَاعِل', posZh: '名词', posEn: 'Noun', meaningZh: '读者、朗诵者', meaningEn: 'reader / reciter', exampleAr: 'أَصْبَحَ قَارِئًا نَهِمًا.', exampleZh: '他成了一位热爱阅读的读者。' },
      { word: 'مَقْرُوءٌ', unvocalized: 'مقروء', translit: 'maqrūʾ', pattern: 'مَفْعُول', posZh: '形容词', posEn: 'Adj', meaningZh: '可读的、清晰的', meaningEn: 'readable / legible', exampleAr: 'الخَطُّ وَاضِحٌ وَمَقْرُوءٌ.', exampleZh: '字迹清晰易读。' },
    ],
    conjugations: [
      { pronounAr: 'أَنَا', pronounZh: '我', past: 'قَرَأْتُ', present: 'أَقْرَأُ', translitPresent: 'aqraʾu' },
      { pronounAr: 'أَنْتَ', pronounZh: '你（男）', past: 'قَرَأْتَ', present: 'تَقْرَأُ', translitPresent: 'taqraʾu' },
      { pronounAr: 'أَنْتِ', pronounZh: '你（女）', past: 'قَرَأْتِ', present: 'تَقْرَئِينَ', translitPresent: 'taqraʾīna' },
      { pronounAr: 'هُوَ', pronounZh: '他', past: 'قَرَأَ', present: 'يَقْرَأُ', translitPresent: 'yaqraʾu' },
      { pronounAr: 'هِيَ', pronounZh: '她', past: 'قَرَأَتْ', present: 'تَقْرَأُ', translitPresent: 'taqraʾu' },
      { pronounAr: 'نَحْنُ', pronounZh: '我们', past: 'قَرَأْنَا', present: 'نَقْرَأُ', translitPresent: 'naqraʾu' },
    ],
  },
  {
    id: 'eml',
    root: 'ع - م - ل',
    letters: ['ع', 'م', 'ل'],
    coreMeaningZh: '工作、行动与使用',
    coreMeaningEn: 'Work, action & usage',
    derivatives: [
      { word: 'عَمِلَ', unvocalized: 'عمل', translit: 'ʿamila', pattern: 'Form I (فَعِلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '工作、做', meaningEn: 'to work / do', exampleAr: 'يَعْمَلُ فِي مَجَالِ التَّقْنِيَةِ.', exampleZh: '他在科技领域工作。' },
      { word: 'عَمَلٌ', unvocalized: 'عمل', translit: 'ʿamal', pattern: 'فَعَل', posZh: '名词', posEn: 'Noun', meaningZh: '工作、业务', meaningEn: 'work / job', exampleAr: 'العَمَلُ الجَمَاعِيُّ يُحَقِّقُ النَّجَاحَ.', exampleZh: '团队合作带来成功。' },
      { word: 'عَامِلٌ', unvocalized: 'عامل', translit: 'ʿāmil', pattern: 'فَاعِل', posZh: '名词', posEn: 'Noun', meaningZh: '工人、因素', meaningEn: 'worker / factor', exampleAr: 'الوَقْتُ عَامِلٌ مُهِمٌّ.', exampleZh: '时间是一个重要因素。' },
      { word: 'مَعْمَلٌ', unvocalized: 'معمل', translit: 'maʿmal', pattern: 'مَفْعَل', posZh: '名词', posEn: 'Noun', meaningZh: '实验室、工坊', meaningEn: 'lab / workshop', exampleAr: 'دَخَلْنَا مَعْمَلَ اللُّغَاتِ.', exampleZh: '我们走进了语言实验室。' },
      { word: 'اسْتَعْمَلَ', unvocalized: 'استعمل', translit: 'istaʿmala', pattern: 'Form X (اسْتَفْعَلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '使用、应用', meaningEn: 'to use', exampleAr: 'نَسْتَعْمِلُ القَامُوسَ لِفَهْمِ الجَذْرِ.', exampleZh: '我们使用词典来理解词根。' },
    ],
    conjugations: [
      { pronounAr: 'أَنَا', pronounZh: '我', past: 'عَمِلْتُ', present: 'أَعْمَلُ', translitPresent: 'aʿmalu' },
      { pronounAr: 'أَنْتَ', pronounZh: '你（男）', past: 'عَمِلْتَ', present: 'تَعْمَلُ', translitPresent: 'taʿmalu' },
      { pronounAr: 'أَنْتِ', pronounZh: '你（女）', past: 'عَمِلْتِ', present: 'تَعْمَلِينَ', translitPresent: 'taʿmalīna' },
      { pronounAr: 'هُوَ', pronounZh: '他', past: 'عَمِلَ', present: 'يَعْمَلُ', translitPresent: 'yaʿmalu' },
      { pronounAr: 'هِيَ', pronounZh: '她', past: 'عَمِلَتْ', present: 'تَعْمَلُ', translitPresent: 'taʿmalu' },
      { pronounAr: 'نَحْنُ', pronounZh: '我们', past: 'عَمِلْنَا', present: 'نَعْمَلُ', translitPresent: 'naʿmalu' },
    ],
  },
  {
    id: 'fhm',
    root: 'ف - ه - م',
    letters: ['ف', 'ه', 'م'],
    coreMeaningZh: '理解、领悟与沟通',
    coreMeaningEn: 'Understanding & comprehension',
    derivatives: [
      { word: 'فَهِمَ', unvocalized: 'فهم', translit: 'fahima', pattern: 'Form I (فَعِلَ)', posZh: '动词', posEn: 'Verb', meaningZh: '理解、明白', meaningEn: 'to understand', exampleAr: 'فَهِمْتُ السُّؤَالَ بِسُهُولَةٍ.', exampleZh: '我很容易就理解了这个问题。' },
      { word: 'فَهْمٌ', unvocalized: 'فهم', translit: 'fahm', pattern: 'فَعْل', posZh: '名词', posEn: 'Noun', meaningZh: '理解力、认知', meaningEn: 'comprehension', exampleAr: 'الفَهْمُ العَمِيقُ أَهَمُّ مِنَ الحِفْظِ.', exampleZh: '深度理解比死记硬背更重要。' },
      { word: 'مَفْهُومٌ', unvocalized: 'مفهوم', translit: 'mafhūm', pattern: 'مَفْعُول', posZh: '名词/形容词', posEn: 'Noun / Adj', meaningZh: '概念、易于理解的', meaningEn: 'concept / clear', exampleAr: 'شَرْحُكَ مَفْهُومٌ تَمَامًا.', exampleZh: '你的解释完全清楚。' },
      { word: 'تَفَاهُمٌ', unvocalized: 'تفاهم', translit: 'tafāhum', pattern: 'Form VI (تَفَاعُل)', posZh: '名词', posEn: 'Noun', meaningZh: '互相理解、默契', meaningEn: 'mutual understanding', exampleAr: 'التَّفَاهُمُ يَبْنِي الثِّقَةَ.', exampleZh: '互相理解建立信任。' },
    ],
    conjugations: [
      { pronounAr: 'أَنَا', pronounZh: '我', past: 'فَهِمْتُ', present: 'أَفْهَمُ', translitPresent: 'afhamu' },
      { pronounAr: 'أَنْتَ', pronounZh: '你（男）', past: 'فَهِمْتَ', present: 'تَفْهَمُ', translitPresent: 'tafhamu' },
      { pronounAr: 'أَنْتِ', pronounZh: '你（女）', past: 'فَهِمْتِ', present: 'تَفْهَمِينَ', translitPresent: 'tafhamīna' },
      { pronounAr: 'هُوَ', pronounZh: '他', past: 'فَهِمَ', present: 'يَفْهَمُ', translitPresent: 'yafhamu' },
      { pronounAr: 'هِيَ', pronounZh: '她', past: 'فَهِمَتْ', present: 'تَفْهَمُ', translitPresent: 'tafhamu' },
      { pronounAr: 'نَحْنُ', pronounZh: '我们', past: 'فَهِمْنَا', present: 'نَفْهَمُ', translitPresent: 'nafhamu' },
    ],
  },
];

export interface DialectComparisonItem {
  id: string;
  intentZh: string;
  intentEn: string;
  msa: string;
  msaTranslit: string;
  egyptian: string;
  egyptianTranslit: string;
  levantine: string;
  levantineTranslit: string;
}

export const MSA_DIALECT_PAIRS: DialectComparisonItem[] = [
  {
    id: 'how-are-you',
    intentZh: '你好吗？',
    intentEn: 'How are you?',
    msa: 'كَيْفَ حَالُكَ؟',
    msaTranslit: 'kayfa ḥāluka?',
    egyptian: 'إِزَّيَّك؟',
    egyptianTranslit: 'izzayyak?',
    levantine: 'كِيفَك؟',
    levantineTranslit: 'kīfak?',
  },
  {
    id: 'what-do-you-want',
    intentZh: '你想要什么？',
    intentEn: 'What do you want?',
    msa: 'مَاذَا تُرِيدُ؟',
    msaTranslit: 'mādhā turīdu?',
    egyptian: 'عَايِز إِيه؟',
    egyptianTranslit: 'ʿāyez ēh?',
    levantine: 'شُو بَدَّك؟',
    levantineTranslit: 'shū baddak?',
  },
  {
    id: 'good-very',
    intentZh: '非常好 / 挺好的',
    intentEn: 'Very good',
    msa: 'جَيِّدٌ جِدًّا',
    msaTranslit: 'jayyid jiddan',
    egyptian: 'كُوَيِّس أَوِي',
    egyptianTranslit: 'kuwayyes awī',
    levantine: 'مْنِيح كْتِير',
    levantineTranslit: 'mnīḥ ktīr',
  },
  {
    id: 'how-much',
    intentZh: '这个多少钱？',
    intentEn: 'How much is this?',
    msa: 'بِكَمْ هٰذَا؟',
    msaTranslit: 'bi-kam hādhā?',
    egyptian: 'بِكَام دَه؟',
    egyptianTranslit: 'bi-kām da?',
    levantine: 'أَدِّيش هَاد؟',
    levantineTranslit: 'addēsh hād?',
  },
  {
    id: 'not-problem',
    intentZh: '没关系',
    intentEn: 'No problem / It is okay',
    msa: 'لَا بَأْسَ',
    msaTranslit: 'lā baʾsa',
    egyptian: 'مَعْلِشّ',
    egyptianTranslit: 'maʿlesh',
    levantine: 'مَا فِي مُشْكِلِة',
    levantineTranslit: 'mā fī mushkile',
  },
  {
    id: 'now',
    intentZh: '现在',
    intentEn: 'Now',
    msa: 'الآنَ',
    msaTranslit: 'al-āna',
    egyptian: 'دِلْوَقْتِي',
    egyptianTranslit: 'dilwaʾtī',
    levantine: 'هَلَّأ',
    levantineTranslit: 'hallaʾ',
  },
];

export interface MinimalPairItem {
  id: string;
  contrastLabel: string;
  categoryZh: string;
  wordA: string;
  translitA: string;
  meaningA: string;
  wordB: string;
  translitB: string;
  meaningB: string;
  tipZh: string;
  tipEn: string;
}

export const ARABIC_MINIMAL_PAIRS: MinimalPairItem[] = [
  {
    id: 'haa-ha',
    contrastLabel: 'ح vs ه',
    categoryZh: '咽音 vs 轻喉擦音',
    wordA: 'حَلْق',
    translitA: 'ḥalq',
    meaningA: '喉咙',
    wordB: 'هَلْ',
    translitB: 'hal',
    meaningB: '是否',
    tipZh: 'ح 要收紧咽喉深处发“哈玻璃雾气”的摩擦声；ه 只是轻柔呼气，像中文“呵”。',
    tipEn: 'ح is a tight, airy pharyngeal fricative; ه is a soft English /h/.',
  },
  {
    id: 'ayn-hamza',
    contrastLabel: 'ع vs ء',
    categoryZh: '浊咽音 vs 声门塞音',
    wordA: 'عَمَل',
    translitA: 'ʿamal',
    meaningA: '工作',
    wordB: 'أَمَل',
    translitB: 'amal',
    meaningB: '希望',
    tipZh: 'ع 从咽壁挤压出低沉共振声，元音略厚；ء 只是声门轻轻一停顿（不挤压）。',
    tipEn: 'ع squeezes from the lower throat; ء is a crisp glottal stop.',
  },
  {
    id: 'sad-sin',
    contrastLabel: 'ص vs س',
    categoryZh: '重辅音 vs 平辅音',
    wordA: 'صَيْف',
    translitA: 'ṣayf',
    meaningA: '夏天',
    wordB: 'سَيْف',
    translitB: 'sayf',
    meaningB: '宝剑',
    tipZh: '发 ص 时舌后部抬高、口腔扩大，后面的元音会变厚重；س 与英语 s 接近。',
    tipEn: 'ص deepens the tongue root and darkens the following vowel; س is plain /s/.',
  },
  {
    id: 'qaf-kaf',
    contrastLabel: 'ق vs ك',
    categoryZh: '小舌塞音 vs 软腭塞音',
    wordA: 'قَلْب',
    translitA: 'qalb',
    meaningA: '心',
    wordB: 'كَلْب',
    translitB: 'kalb',
    meaningB: '狗',
    tipZh: '发 ق 舌根要贴到最靠后的小舌处弹开（非常容易读错词义！）。',
    tipEn: 'ق articulates far back at the uvula; confusing it with ك changes the word.',
  },
  {
    id: 'taa-ta',
    contrastLabel: 'ط vs ت',
    categoryZh: '重辅音 vs 平辅音',
    wordA: 'طِين',
    translitA: 'ṭīn',
    meaningA: '泥土',
    wordB: 'تِين',
    translitB: 'tīn',
    meaningB: '无花果',
    tipZh: 'ط 口腔内沉重饱满、不送太多气；ت 舌尖轻弹齿龈，较轻快。',
    tipEn: 'ط is emphatic and heavy; ت is light and crisp.',
  },
  {
    id: 'ghayn-kha',
    contrastLabel: 'غ vs خ',
    categoryZh: '浊擦音 vs 清擦音',
    wordA: 'غَالٍ',
    translitA: 'ghālin',
    meaningA: '昂贵的',
    wordB: 'خَالٍ',
    translitB: 'khālin',
    meaningB: '空的',
    tipZh: 'غ 类似法语小舌颤音带声带振动；خ 清音摩擦，无声带振动（像轻轻清嗓）。',
    tipEn: 'غ is voiced uvular friction; خ is voiceless.',
  },
];

export interface EnglishRootGroup {
  id: string;
  root: string;
  origin: string;
  meaningZh: string;
  meaningEn: string;
  words: Array<{ word: string; phonetic: string; meaningZh: string; example: string }>;
}

export const ENGLISH_ROOT_GROUPS: EnglishRootGroup[] = [
  {
    id: 'struct',
    root: 'struct',
    origin: 'Latin struere',
    meaningZh: '建造、构建、结构',
    meaningEn: 'to build / arrange',
    words: [
      { word: 'structure', phonetic: '/ˈstrʌk.tʃər/', meaningZh: '结构，构造', example: 'A clear structure makes complex writing effortless to follow.' },
      { word: 'construct', phonetic: '/kənˈstrʌkt/', meaningZh: '构建，建设', example: 'We construct meaning by connecting new words to familiar roots.' },
      { word: 'instruct', phonetic: '/ɪnˈstrʌkt/', meaningZh: '指导，教授', example: 'The coach instructed us to slow down on stressed syllables.' },
      { word: 'infrastructure', phonetic: '/ˈɪn.frə.strʌk.tʃər/', meaningZh: '基础设施', example: 'Reliable language habits act as infrastructure for fluency.' },
    ],
  },
  {
    id: 'spect',
    root: 'spect / spic',
    origin: 'Latin specere',
    meaningZh: '看、观察、审视',
    meaningEn: 'to look / see',
    words: [
      { word: 'perspective', phonetic: '/pəˈspek.tɪv/', meaningZh: '视角，观点', example: 'Learning another script widens your cultural perspective.' },
      { word: 'inspect', phonetic: '/ɪnˈspekt/', meaningZh: '检查，细看', example: 'Inspect the root letters before guessing the meaning.' },
      { word: 'respect', phonetic: '/rɪˈspekt/', meaningZh: '尊重（再看一眼）', example: 'Mutual respect keeps bilingual dialogue warm and natural.' },
      { word: 'expect', phonetic: '/ɪkˈspekt/', meaningZh: '期待，预料', example: 'Expect small daily gains rather than overnight fluency.' },
    ],
  },
  {
    id: 'port',
    root: 'port',
    origin: 'Latin portare',
    meaningZh: '携带、传递、运送',
    meaningEn: 'to carry',
    words: [
      { word: 'support', phonetic: '/səˈpɔːrt/', meaningZh: '支持，支撑', example: 'Context sentences support long-term vocabulary recall.' },
      { word: 'import', phonetic: '/ˈɪm.pɔːrt/', meaningZh: '导入，进口', example: 'Import any article to tap words and save them to review.' },
      { word: 'transport', phonetic: '/ˈtræn.spɔːrt/', meaningZh: '运输，传达', example: 'Stories transport learners directly into native phrasing.' },
      { word: 'portable', phonetic: '/ˈpɔːr.tə.bəl/', meaningZh: '便携的', example: 'Short audio drills make practice portable anywhere.' },
    ],
  },
];

export interface ConnectedSpeechDrill {
  id: string;
  titleZh: string;
  pattern: string;
  sentence: string;
  linkedGuide: string;
  zh: string;
  tipZh: string;
}

export const ENGLISH_CONNECTED_DRILLS: ConnectedSpeechDrill[] = [
  {
    id: 'link-vowel',
    titleZh: '辅音 + 元音自然连读',
    pattern: 'C + V Linking',
    sentence: 'Pick it up and look at it again.',
    linkedGuide: 'pi-ki-tup ‿ an loo-ka-ti-ta-gain',
    zh: '把它捡起来再看一遍。',
    tipZh: '词尾辅音不要停顿，直接滑入下一个元音开头，形成流畅的拍子。',
  },
  {
    id: 'weak-to-of',
    titleZh: '虚词弱读（Schwa /ə/）',
    pattern: 'Weak Forms',
    sentence: 'I want to get a cup of coffee before we start.',
    linkedGuide: 'I wan-tə get ə cup-əv coffee bə-fore we START.',
    zh: '开始前我想喝杯咖啡。',
    tipZh: 'to / a / of 弱读成轻短的 /ə/，重音落在 want, cup, coffee, start 上。',
  },
  {
    id: 'business-align',
    titleZh: '商务沟通重音与停顿',
    pattern: 'Stress & Pause',
    sentence: 'Could we align on the timeline before sending the final draft?',
    linkedGuide: 'Could we a-LIGN on the TIME-line | before sending the FI-nal draft?',
    zh: '发最终稿之前，我们能先对齐一下时间线吗？',
    tipZh: '在 timeline 后留一个半拍停顿，关键词重读略高、句尾柔和收住。',
  },
];

/** Find any matching Arabic root family offline for instant tap-word coaching */
export function lookupArabicRootOffline(rawWord: string): { root: ArabicRootFamily; derivative: RootDerivative } | null {
  const norm = normalizeArabicLookup(rawWord);
  if (!norm) return null;
  for (const family of ARABIC_ROOT_FAMILIES) {
    for (const d of family.derivatives) {
      if (norm === d.unvocalized || norm.includes(d.unvocalized) || d.unvocalized.includes(norm)) {
        return { root: family, derivative: d };
      }
    }
  }
  return null;
}

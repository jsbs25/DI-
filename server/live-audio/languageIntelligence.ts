/**
 * ONE LIVE INTELLIGENCE — Milestone 10: One Language Intelligence（语言学习模式）
 *
 * 规格：spec-2026-12-12.md 第十部分。
 *
 * 重点支持阿拉伯语学习：单词解释、语法解释、词根分析、阿语变位解释、
 * 句子结构分析、发音辅助、同义词、日常/正式表达、双语学习记录。
 *
 * 关键约束（规格第十部分末尾）：学习分析绝不阻塞实时翻译。
 *   - 本模块与实时音频处理完全分离：`LanguageIntelligenceService.enqueue()`
 *     把分析推迟到下一个事件循环（setImmediate）再做，做完后通过 onCard 回调
 *     补进学习面板；实时翻译链路不等待它、不依赖它。
 *   - 分析本身是纯规则计算（词典 + 变位范式生成 + 句法模式），无模型调用，
 *     单句通常 < 5ms；即使如此也不在实时路径上同步调用。
 *
 * 诚实边界：
 *   - 词典是人工整理的核心词表（约 60 词 + 16 个动词的变位范式）。
 *     未收录的词 meaning 为 null 并标注 `source: 'unknown'`，绝不编造释义；
 *     词根仅在能按规则剥离词缀时给出，并标注 `source: 'pattern-guess'`。
 *   - 只覆盖健全动词与已列出的 hollow 动词的现在时变位；不规则动词、
 *     被动式、命令式等不在本期范围，遇到时如实标注“未覆盖”。
 *   - 约旦口语（日常表达）只给已核对的固定说法，不逐词“翻译”方言。
 *   - 中文暂只做句级分析（分词需专用分词器，未接）；英语为基础词表。
 *     `analysisCoverage` 如实标注 full / partial / sentence-only。
 */

export type SupportedLearnLanguage = 'ar' | 'en' | 'zh';

export interface ConjugationInfo {
  tense: 'present' | 'past' | 'imperative';
  /** 可能含歧义并列，如 '2ms|3fs'（ت+词干形式相同），并在 note 中说明。 */
  person: string;
  /** 动词式（I–X），未知时省略。 */
  form?: number;
  root: string;
  baseForm: string;
  note?: string;
}

export interface WordCard {
  /** 原文中的词（保留变音符号原貌）。 */
  word: string;
  /** 去变音符号后的规范形，用于查词典。 */
  normalized: string;
  /** 中文释义；未收录时为 null（不编造）。 */
  meaning: string | null;
  partOfSpeech?: string;
  root?: string;
  /** 词型，如 فَعَلَ / أَفْعَلَ / فَاعِلَة。 */
  pattern?: string;
  conjugation?: ConjugationInfo;
  /** 近似读音转写（非 IPA，仅作认读辅助）。 */
  pronunciation?: string;
  synonyms?: string[];
  /** lexicon=词典命中；paradigm=变位范式生成命中；pattern-guess=规则猜词根；unknown=未收录。 */
  source: 'lexicon' | 'paradigm' | 'pattern-guess' | 'unknown';
  note?: string;
}

export interface GrammarNote {
  topic: string;
  explanation: string;
  example?: string;
}

export interface StructurePart {
  role: string;
  text: string;
  note?: string;
}

export interface StructureAnalysis {
  /** 句型，如 “أريد أن + 动词现在时（想要做某事）”。 */
  pattern: string;
  parts: StructurePart[];
  explanation: string;
}

export interface LearningCard {
  segmentId: string;
  sessionId?: string;
  sourceLanguage: string;
  /** 译文由翻译引擎传入，本模块不翻译；缺省时为 undefined。 */
  translation?: string;
  sourceText: string;
  words: WordCard[];
  grammar: GrammarNote[];
  structure: StructureAnalysis;
  /** 日常（约旦口语）与正式（标准语）说法对照；只给已核对的固定说法。 */
  register?: { daily?: string; formal?: string; note?: string };
  analysisCoverage: 'full' | 'partial' | 'sentence-only';
  analysisMs: number;
  createdAt: number;
}

export interface AnalyzeInput {
  segmentId: string;
  sessionId?: string;
  sourceText: string;
  sourceLanguage: string;
  /** 翻译引擎已产出的译文（可选，学习卡片只引用、不重新翻译）。 */
  translation?: string;
}

// ---------------------------------------------------------------------------
// 阿拉伯语基础处理：变音符号、切词、转写
// ---------------------------------------------------------------------------

const DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;
const AR_PUNCT = /[،。؟!؛:\(\)\[\]"'«»…\.\,\?\!]/g;

export function stripDiacritics(word: string): string {
  return String(word || '').replace(DIACRITICS, '');
}

export function tokenizeArabic(text: string): string[] {
  return String(text || '')
    .replace(AR_PUNCT, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

const ROMAN_MAP: Record<string, string> = {
  ا: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh',
  ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: "'",
  غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w',
  ي: 'y', ة: 'a', ى: 'a', ء: "'", ئ: "'", ؤ: "'",
  أ: 'a', إ: 'i', آ: 'aa',
};

/** 近似转写（非 IPA）：把阿拉伯字母逐个映射为拉丁字母，仅供认读。 */
export function romanizeArabic(word: string): string {
  return stripDiacritics(word)
    .split('')
    .map((c) => ROMAN_MAP[c] ?? c)
    .join('');
}

// ---------------------------------------------------------------------------
// 词典（人工整理核心词表）
// ---------------------------------------------------------------------------

interface VerbEntry {
  root: string;
  form: number;
  past: string;
  /** 现在时词干（去前缀后的部分），如 أراد → ريد，ذهب → ذهب。 */
  presentStem: string;
  meaning: string;
  synonyms?: string[];
  note?: string;
}

const VERBS: VerbEntry[] = [
  { root: 'ذهب', form: 1, past: 'ذهب', presentStem: 'ذهب', meaning: '去', synonyms: ['غادر', 'انطلق'] },
  { root: 'رود', form: 4, past: 'أراد', presentStem: 'ريد', meaning: '想要、想', synonyms: ['رغب', 'أحبّ'] },
  { root: 'درس', form: 1, past: 'درس', presentStem: 'درس', meaning: '学习、上课', synonyms: ['تعلم', 'ذاكر'] },
  { root: 'قرأ', form: 1, past: 'قرأ', presentStem: 'قرأ', meaning: '读', synonyms: ['طالع'] },
  { root: 'كتب', form: 1, past: 'كتب', presentStem: 'كتب', meaning: '写', synonyms: ['دون'] },
  { root: 'شرب', form: 1, past: 'شرب', presentStem: 'شرب', meaning: '喝', synonyms: [] },
  { root: 'أكل', form: 1, past: 'أكل', presentStem: 'أكل', meaning: '吃', synonyms: ['تناول'] },
  { root: 'حبب', form: 4, past: 'أحب', presentStem: 'حب', meaning: '喜欢、爱', synonyms: ['عشق', 'هوى'] },
  { root: 'عمل', form: 1, past: 'عمل', presentStem: 'عمل', meaning: '工作、做', synonyms: ['اشتغل', 'فعل'] },
  { root: 'سكن', form: 1, past: 'سكن', presentStem: 'سكن', meaning: '居住', synonyms: ['أقام', 'عاش'] },
  { root: 'كلم', form: 5, past: 'تكلم', presentStem: 'تكلم', meaning: '说话', synonyms: ['تحدث', 'قال'] },
  { root: 'علم', form: 5, past: 'تعلم', presentStem: 'تعلم', meaning: '学习', synonyms: ['درس'] },
  { root: 'نوم', form: 1, past: 'نام', presentStem: 'نام', meaning: '睡觉', synonyms: ['رقد'] },
  { root: 'جيء', form: 1, past: 'جاء', presentStem: 'جيء', meaning: '来', synonyms: ['أتى', 'حضر'] },
  { root: 'كون', form: 1, past: 'كان', presentStem: 'كون', meaning: '是、成为', synonyms: ['أصبح'] },
  { root: 'قول', form: 1, past: 'قال', presentStem: 'قول', meaning: '说', synonyms: ['تكلم', 'حدث'] },
];

interface NounEntry {
  meaning: string;
  partOfSpeech: string;
  root?: string;
  pattern?: string;
  synonyms?: string[];
  note?: string;
}

const NOUNS: Record<string, NounEntry> = {
  الجامعة: { meaning: '大学', partOfSpeech: '名词', root: 'جمع', pattern: 'فَاعِلَة', synonyms: ['الكلية'], note: 'جامعة 是“聚集”之意，大学是聚集求学者的地方' },
  جامعة: { meaning: '大学', partOfSpeech: '名词', root: 'جمع', pattern: 'فَاعِلَة' },
  المدرسة: { meaning: '学校', partOfSpeech: '名词', root: 'درس', pattern: 'مَفْعَلَة' },
  البيت: { meaning: '家、房子', partOfSpeech: '名词', root: 'بيت' },
  السوق: { meaning: '市场、集市', partOfSpeech: '名词', root: 'سوق' },
  العمل: { meaning: '工作', partOfSpeech: '名词', root: 'عمل' },
  الكتاب: { meaning: '书', partOfSpeech: '名词', root: 'كتب', pattern: 'فِعَال' },
  الماء: { meaning: '水', partOfSpeech: '名词', root: 'موه' },
  الطعام: { meaning: '食物', partOfSpeech: '名词', root: 'طعم' },
  اليوم: { meaning: '今天', partOfSpeech: '时间副词', root: 'يوم' },
  أمس: { meaning: '昨天', partOfSpeech: '时间副词', root: 'أمس' },
  غدا: { meaning: '明天', partOfSpeech: '时间副词（ظرف زمان）', root: 'غدو', note: 'غدًا 是 ظرف زمان， منصوب（带 تنوين）' },
  الآن: { meaning: '现在', partOfSpeech: '时间副词' },
  هنا: { meaning: '这里', partOfSpeech: '地点副词' },
  هناك: { meaning: '那里', partOfSpeech: '地点副词' },
  صباح: { meaning: '早晨', partOfSpeech: '名词', root: 'صبح' },
  مساء: { meaning: '晚上', partOfSpeech: '名词', root: 'مسو' },
  صديق: { meaning: '朋友', partOfSpeech: '名词', root: 'صدق' },
  معلم: { meaning: '老师', partOfSpeech: '名词', root: 'علم', pattern: 'مُفَعِّل' },
  طالب: { meaning: '学生', partOfSpeech: '名词', root: 'طلب', pattern: 'فَاعِل' },
  جميل: { meaning: '美丽的', partOfSpeech: '形容词', root: 'جمل' },
  كبير: { meaning: '大的', partOfSpeech: '形容词', root: 'كبر' },
  صغير: { meaning: '小的', partOfSpeech: '形容词', root: 'صغر' },
  جديد: { meaning: '新的', partOfSpeech: '形容词', root: 'جدد' },
  سعيد: { meaning: '高兴的', partOfSpeech: '形容词', root: 'سعد' },
  متعب: { meaning: '累的', partOfSpeech: '形容词', root: 'تعب' },
};

const PARTICLES: Record<string, { meaning: string; note?: string }> = {
  أنا: { meaning: '我' },
  أنت: { meaning: '你（阳性单数）' },
  أنتِ: { meaning: '你（阴性单数）' },
  هو: { meaning: '他' },
  هي: { meaning: '她' },
  نحن: { meaning: '我们' },
  أنتم: { meaning: '你们' },
  هم: { meaning: '他们' },
  هذا: { meaning: '这个（阳性）' },
  هذه: { meaning: '这个（阴性）' },
  أن: { meaning: '（引导从句）……；在动词前表示“去做……”', note: 'أن + 动词现在时 = المصدر المؤول，相当于“做某事”' },
  إلى: { meaning: '到、向', note: 'إلى + 地点表示目的地' },
  في: { meaning: '在……里' },
  من: { meaning: '从' },
  على: { meaning: '在……上' },
  مع: { meaning: '和……一起' },
  بعد: { meaning: '在……之后' },
  قبل: { meaning: '在……之前' },
  أين: { meaning: '在哪里' },
  كيف: { meaning: '怎么样、如何' },
  ماذا: { meaning: '什么' },
  متى: { meaning: '什么时候' },
  لماذا: { meaning: '为什么' },
};

// ---------------------------------------------------------------------------
// 变位：现在时范式生成（健全动词 + 已列 hollow 动词）
// ---------------------------------------------------------------------------

/** 现在时人称词缀：[前缀, 后缀, 人称, 说明]。ت+词干在 2ms 与 3fs 形式相同。 */
const PRESENT_PARADIGM: Array<[string, string, string, string]> = [
  ['أ', '', '1s', '第一人称单数（我）'],
  ['ت', '', '2ms|3fs', '第二人称阳性单数（你）或第三人称阴性单数（她），形式相同'],
  ['ت', 'ين', '2fs', '第二人称阴性单数（你，女）'],
  ['ي', '', '3ms', '第三人称阳性单数（他）'],
  ['ن', '', '1p', '第一人称复数（我们）'],
  ['ت', 'ون', '2mp', '第二人称阳性复数（你们）'],
  ['ي', 'ون', '3mp', '第三人称阳性复数（他们）'],
  ['ت', 'ن', '2fp', '第二人称阴性复数（你们，女）'],
  ['ي', 'ن', '3fp', '第三人称阴性复数（她们）'],
];

/** 为一个动词生成现在时全部形式：surface → {person, note}。 */
function buildPresentParadigm(verb: VerbEntry): Map<string, { person: string; note: string }> {
  const map = new Map<string, { person: string; note: string }>();
  for (const [pre, suf, person, note] of PRESENT_PARADIGM) {
    map.set(pre + verb.presentStem + suf, { person, note });
  }
  return map;
}

/** 规则猜词根：剥离冠词/连词/介词前缀与代词后缀；三字母结果作为候选词根。 */
export function guessRoot(normalized: string): string | null {
  let w = normalized;
  if (w.startsWith('ال')) w = w.slice(2);
  for (const pre of ['وسوف', 'فسوف', 'سوف', 'و', 'ف', 'ب', 'ل', 'ك', 'س']) {
    if (w.startsWith(pre) && w.length - pre.length >= 3) {
      w = w.slice(pre.length);
      break;
    }
  }
  for (const suf of ['هما', 'هم', 'هن', 'كما', 'كم', 'كن', 'نا', 'ها', 'ه', 'ك', 'ي', 'ة', 'ات', 'ون', 'ين']) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, w.length - suf.length);
      break;
    }
  }
  if (w.length === 3) return w;
  return null;
}

// ---------------------------------------------------------------------------
// 阿拉伯语分析
// ---------------------------------------------------------------------------

function analyzeArabicWord(surface: string): WordCard {
  const normalized = stripDiacritics(surface);
  const base: WordCard = {
    word: surface,
    normalized,
    meaning: null,
    pronunciation: romanizeArabic(surface),
    source: 'unknown',
  };

  // 1) 代词/虚词
  const particle = PARTICLES[normalized];
  if (particle) {
    return { ...base, meaning: particle.meaning, partOfSpeech: '虚词/代词', source: 'lexicon', note: particle.note };
  }

  // 2) 名词/副词词典
  const noun = NOUNS[normalized];
  if (noun) {
    return {
      ...base,
      meaning: noun.meaning,
      partOfSpeech: noun.partOfSpeech,
      root: noun.root,
      pattern: noun.pattern,
      synonyms: noun.synonyms,
      source: 'lexicon',
      note: noun.note,
    };
  }

  // 3) 动词：先查过去式原形，再查现在时范式
  for (const verb of VERBS) {
    if (normalized === stripDiacritics(verb.past)) {
      return {
        ...base,
        meaning: verb.meaning,
        partOfSpeech: '动词（过去时）',
        root: verb.root,
        pattern: verb.form === 4 ? 'أَفْعَلَ' : verb.form === 5 ? 'تَفَعَّلَ' : 'فَعَلَ',
        synonyms: verb.synonyms,
        source: 'lexicon',
        conjugation: {
          tense: 'past',
          person: '3ms',
          form: verb.form,
          root: verb.root,
          baseForm: verb.past,
          note: '第三人称阳性单数过去时（他……了）',
        },
      };
    }
    const paradigm = buildPresentParadigm(verb);
    const hit = paradigm.get(normalized);
    if (hit) {
      return {
        ...base,
        meaning: verb.meaning,
        partOfSpeech: '动词（现在时）',
        root: verb.root,
        pattern: verb.form === 4 ? 'أَفْعَلَ' : verb.form === 5 ? 'تَفَعَّلَ' : 'فَعَلَ',
        synonyms: verb.synonyms,
        source: 'paradigm',
        conjugation: {
          tense: 'present',
          person: hit.person,
          form: verb.form,
          root: verb.root,
          baseForm: verb.past,
          note: hit.note,
        },
      };
    }
  }

  // 4) 规则猜词根（只给词根候选，不编释义）
  const root = guessRoot(normalized);
  if (root) {
    return {
      ...base,
      root,
      source: 'pattern-guess',
      note: '未收录：只按规则剥离词缀猜出可能词根，释义未确认，请查词典核对',
    };
  }

  return { ...base, note: '未收录：本词表暂无该词，释义与词根均未确认' };
}

const TIME_ADVERBS = new Set(['غدا', 'اليوم', 'أمس', 'الآن', 'صباحا', 'مساء', 'ليلا', 'بكرا']);
const PLACE_PREPS = new Set(['إلى', 'في', 'على', 'من', 'عند', 'لدى']);

/** 句子结构分析：主语（动词前缀隐含或显式代词）+ 谓语 + المصدر المؤول + 介词短语 + 时间状语。 */
function analyzeArabicStructure(tokens: string[], words: WordCard[]): StructureAnalysis {
  const parts: StructurePart[] = [];
  const normalized = tokens.map((t) => stripDiacritics(t));

  // 主语：显式代词优先，否则由第一个动词的人称前缀推断
  const explicitSubject = words.find(
    (w) => w.partOfSpeech === '虚词/代词' && ['أنا', 'أنت', 'أنتِ', 'هو', 'هي', 'نحن', 'أنتم', 'هم'].includes(w.normalized),
  );
  const firstVerb = words.find((w) => w.conjugation);
  if (explicitSubject) {
    parts.push({ role: '主语', text: explicitSubject.word, note: '显式代词主语' });
  } else if (firstVerb?.conjugation?.person === '1s') {
    parts.push({ role: '主语（隐含）', text: 'أنا', note: '动词前缀 أـ 表明主语是“我”，阿拉伯语常省略主语代词' });
  } else if (firstVerb?.conjugation?.person === '1p') {
    parts.push({ role: '主语（隐含）', text: 'نحن', note: '动词前缀 نـ 表明主语是“我们”' });
  }

  // 谓语：第一个动词
  if (firstVerb) {
    parts.push({ role: '谓语', text: firstVerb.word, note: `${firstVerb.meaning || ''}（${firstVerb.conjugation?.tense === 'present' ? '现在时' : '过去时'}）` });
  }

  // أن + 动词：المصدر المؤول
  const anIdx = normalized.indexOf('أن');
  if (anIdx >= 0 && anIdx + 1 < tokens.length) {
    const subVerb = words[anIdx + 1];
    if (subVerb?.conjugation) {
      parts.push({
        role: '宾语（مصدر مؤول）',
        text: `${tokens[anIdx]} ${tokens[anIdx + 1]}`,
        note: 'أن + 动词现在时相当于“去做某事”，作“想要”的宾语',
      });
    }
  }

  // 介词短语：إلى/في/على/من + 名词
  for (let i = 0; i < tokens.length; i++) {
    if (PLACE_PREPS.has(normalized[i]) && i + 1 < tokens.length) {
      const prepNote =
        normalized[i] === 'إلى'
          ? '表示目的地：去……'
          : normalized[i] === 'في'
            ? '表示地点：在……'
            : normalized[i] === 'من'
              ? '表示起点：从……'
              : '介词短语';
      parts.push({ role: '状语（介词短语）', text: `${tokens[i]} ${tokens[i + 1]}`, note: prepNote });
    }
  }

  // 时间状语
  for (let i = 0; i < tokens.length; i++) {
    if (TIME_ADVERBS.has(normalized[i])) {
      parts.push({ role: '状语（时间）', text: tokens[i], note: 'ظرف زمان（时间状语），表示动作发生的时间' });
    }
  }

  const hasWantPattern = normalized.includes('أريد') || normalized.includes('أراد');
  const pattern = hasWantPattern
    ? 'أريد أن + 动词现在时（想要做某事）'
    : firstVerb
      ? '动词句（主语 + 谓语 + 补语）'
      : '名词句 / 短语';

  return {
    pattern,
    parts,
    explanation:
      parts.length > 0
        ? '按“主语—谓语—宾语/状语”拆分：阿拉伯语动词自带人称信息，主语代词常省略；أن + 现在时构成“去做某事”的从句；介词短语与时间词作状语。'
        : '未能按规则拆出句子成分：本期结构分析只覆盖“想要做某事”等常见句型，复杂句如实标注未覆盖。',
  };
}

function analyzeArabicGrammar(tokens: string[], words: WordCard[]): GrammarNote[] {
  const notes: GrammarNote[] = [];
  const normalized = tokens.map((t) => stripDiacritics(t));

  const anIdx = normalized.indexOf('أن');
  if (anIdx >= 0) {
    notes.push({
      topic: 'أن + 动词现在时（المصدر المؤول）',
      explanation: 'أن 后面接动词现在时，整体相当于一个“做某事”的名词性从句，中文常译为“去……/做……”。',
      example: 'أريد أن أذهب = 我想要去',
    });
  }
  const wantVerb = words.find((w) => w.normalized === 'أريد' || w.normalized === 'أراد');
  if (wantVerb) {
    notes.push({
      topic: 'أراد / يريد：表达愿望',
      explanation: 'أريد 是动词 أراد（第 IV 式，词根 ر-و-د）的现在时第一人称单数，意思是“想要”。后面常接 أن + 动词，构成“想要做某事”。',
      example: 'أريد أن أدرس = 我想学习',
    });
  }
  if (normalized.some((t) => TIME_ADVERBS.has(t))) {
    notes.push({
      topic: '时间状语 ظرف زمان',
      explanation: 'غدًا、اليوم、أمس 这类时间词在句中作时间状语，غدًا 带 تنوين、处于 منصوب（宾格）状态。',
      example: 'غدًا = 明天',
    });
  }
  if (normalized.includes('إلى')) {
    notes.push({
      topic: 'إلى + 地点',
      explanation: 'إلى 是表示方向的介词，后接名词表示目的地，相当于中文“到/向……”。',
      example: 'إلى الجامعة = 到大学',
    });
  }
  return notes;
}

/** 约旦口语对照：只给已核对的固定说法。 */
function arabicRegister(sourceText: string): LearningCard['register'] {
  const n = stripDiacritics(sourceText);
  if (n.includes('أريد') && n.includes('أذهب') && n.includes('الجامعة') && n.includes('غدا')) {
    return {
      daily: 'بدّي أروح عالجامعة بكرا',
      formal: 'أرغب في الذهاب إلى الجامعة غدًا',
      note: '日常约旦口语：بدّي = 想要，أروح = 去，بكرا = 明天；正式标准语用 أرغب في الذهاب。',
    };
  }
  if (n.includes('أريد')) {
    return {
      daily: 'بدّي…',
      formal: 'أريد… / أرغب في…',
      note: '约旦口语里“想要”常说 بدّي，正式场合用 أريد 或 أرغب في。',
    };
  }
  return undefined;
}

function analyzeArabic(input: AnalyzeInput): LearningCard {
  const started = Date.now();
  const tokens = tokenizeArabic(input.sourceText);
  const words = tokens.map((t) => analyzeArabicWord(t));
  const known = words.filter((w) => w.source === 'lexicon' || w.source === 'paradigm').length;
  return {
    segmentId: input.segmentId,
    sessionId: input.sessionId,
    sourceLanguage: 'ar',
    translation: input.translation,
    sourceText: input.sourceText,
    words,
    grammar: analyzeArabicGrammar(tokens, words),
    structure: analyzeArabicStructure(tokens, words),
    register: arabicRegister(input.sourceText),
    analysisCoverage: words.length === 0 ? 'sentence-only' : known === words.length ? 'full' : 'partial',
    analysisMs: Date.now() - started,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 英语（基础词表）与中文（句级）
// ---------------------------------------------------------------------------

const EN_LEXICON: Record<string, string> = {
  i: '我', you: '你', he: '他', she: '她', we: '我们', they: '他们',
  want: '想要', go: '去', come: '来', study: '学习', read: '读', write: '写',
  eat: '吃', drink: '喝', sleep: '睡觉', work: '工作', live: '居住',
  speak: '说话', learn: '学习', love: '爱、喜欢',
  university: '大学', school: '学校', house: '房子、家', today: '今天',
  tomorrow: '明天', yesterday: '昨天', now: '现在', here: '这里', there: '那里',
  what: '什么', where: '在哪里', when: '什么时候', why: '为什么', how: '怎么样',
  to: '到、向', in: '在……里', on: '在……上', from: '从', with: '和……一起',
  after: '在……之后', before: '在……之前', the: '（定冠词）', a: '（不定冠词）',
  good: '好的', big: '大的', small: '小的', new: '新的', happy: '高兴的',
  tired: '累的', friend: '朋友', teacher: '老师', student: '学生',
  book: '书', water: '水', food: '食物', morning: '早晨', evening: '晚上',
};

function analyzeEnglish(input: AnalyzeInput): LearningCard {
  const started = Date.now();
  const tokens = String(input.sourceText || '')
    .replace(/[.,?!;:()"']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const words: WordCard[] = tokens.map((t) => {
    const lower = t.toLowerCase();
    const meaning = EN_LEXICON[lower] ?? null;
    return {
      word: t,
      normalized: lower,
      meaning,
      partOfSpeech: meaning ? '单词' : undefined,
      pronunciation: undefined,
      source: meaning ? 'lexicon' : 'unknown',
      note: meaning ? undefined : '未收录：英语词表为基础词表，释义未确认',
    } as WordCard;
  });
  const known = words.filter((w) => w.meaning).length;
  return {
    segmentId: input.segmentId,
    sessionId: input.sessionId,
    sourceLanguage: 'en',
    translation: input.translation,
    sourceText: input.sourceText,
    words,
    grammar: [],
    structure: {
      pattern: '英语句（基础词表拆词，未做句法分析）',
      parts: [],
      explanation: '英语本期只做词表拆词与释义，未做句法结构分析；复杂句如实标注未覆盖。',
    },
    analysisCoverage: words.length === 0 ? 'sentence-only' : known === words.length ? 'full' : 'partial',
    analysisMs: Date.now() - started,
    createdAt: Date.now(),
  };
}

function analyzeChinese(input: AnalyzeInput): LearningCard {
  const started = Date.now();
  return {
    segmentId: input.segmentId,
    sessionId: input.sessionId,
    sourceLanguage: 'zh',
    translation: input.translation,
    sourceText: input.sourceText,
    words: [],
    grammar: [],
    structure: {
      pattern: '中文句（句级分析）',
      parts: [],
      explanation: '中文分词需专用分词器，本期未接：不做逐词拆分，只保留原句与译文供学习面板展示。',
    },
    analysisCoverage: 'sentence-only',
    analysisMs: Date.now() - started,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 对外入口（纯函数，可直接测试）
// ---------------------------------------------------------------------------

export function analyzeSegment(input: AnalyzeInput): LearningCard {
  const lang = String(input.sourceLanguage || '').toLowerCase().split(/[-_]/)[0];
  if (lang === 'ar') return analyzeArabic(input);
  if (lang === 'en') return analyzeEnglish(input);
  if (lang === 'zh') return analyzeChinese(input);
  // 未知语言：不猜，只返回句级卡片。
  return {
    segmentId: input.segmentId,
    sessionId: input.sessionId,
    sourceLanguage: input.sourceLanguage,
    translation: input.translation,
    sourceText: input.sourceText,
    words: [],
    grammar: [],
    structure: {
      pattern: '未支持的语言（句级）',
      parts: [],
      explanation: `语言 ${input.sourceLanguage} 的学习分析本期未覆盖，只保留原句与译文。`,
    },
    analysisCoverage: 'sentence-only',
    analysisMs: 0,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// 学习记录（双语学习记录，内存-only，默认不持久化）
// ---------------------------------------------------------------------------

export interface SessionLearningRecord {
  sessionId: string;
  cards: LearningCard[];
  /** 去重后的生词表：normalized -> {meaning, count}。 */
  vocabulary: Array<{ word: string; meaning: string | null; count: number }>;
  grammarPoints: string[];
  createdAt: number;
  updatedAt: number;
}

const MAX_CARDS_PER_SESSION = 200;
const MAX_SESSIONS = 100;

export interface LanguageIntelligenceServiceOptions {
  onCard?: (card: LearningCard) => void;
  onError?: (err: Error, segmentId: string) => void;
}

export class LanguageIntelligenceService {
  private readonly sessions = new Map<string, SessionLearningRecord>();
  private readonly onCard?: (card: LearningCard) => void;
  private readonly onError?: (err: Error, segmentId: string) => void;
  private queued = 0;
  private processed = 0;

  constructor(opts: LanguageIntelligenceServiceOptions = {}) {
    this.onCard = opts.onCard;
    this.onError = opts.onError;
  }

  /**
   * 异步入队：立即返回，不阻塞调用方（实时翻译链路）。
   * 分析在下一个事件循环做，做完后经 onCard 回调补进学习面板。
   */
  enqueue(input: AnalyzeInput): void {
    this.queued++;
    setImmediate(() => {
      try {
        const card = analyzeSegment(input);
        this.processed++;
        this.storeCard(card);
        this.onCard?.(card);
      } catch (e) {
        this.onError?.(e as Error, input.segmentId);
      }
    });
  }

  /** 同步分析（仅供测试与非实时调用；实时链路请用 enqueue）。 */
  analyzeNow(input: AnalyzeInput): LearningCard {
    const card = analyzeSegment(input);
    this.storeCard(card);
    return card;
  }

  private storeCard(card: LearningCard): void {
    const sessionId = card.sessionId || 'default';
    let rec = this.sessions.get(sessionId);
    if (!rec) {
      if (this.sessions.size >= MAX_SESSIONS) {
        const oldest = this.sessions.keys().next().value;
        if (oldest) this.sessions.delete(oldest);
      }
      rec = {
        sessionId,
        cards: [],
        vocabulary: [],
        grammarPoints: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.sessions.set(sessionId, rec);
    }
    // 同一 segmentId 只记一次（翻译重发不重复记）。
    if (rec.cards.some((c) => c.segmentId === card.segmentId)) return;
    rec.cards.push(card);
    if (rec.cards.length > MAX_CARDS_PER_SESSION) rec.cards.shift();
    rec.updatedAt = Date.now();
    const vocab = new Map<string, { word: string; meaning: string | null; count: number }>();
    for (const c of rec.cards) {
      for (const w of c.words) {
        if (!w.meaning) continue;
        const prev = vocab.get(w.normalized) || { word: w.word, meaning: w.meaning, count: 0 };
        prev.count++;
        vocab.set(w.normalized, prev);
      }
    }
    rec.vocabulary = [...vocab.values()].sort((a, b) => b.count - a.count);
    const points = new Set<string>();
    for (const c of rec.cards) {
      for (const g of c.grammar) points.add(g.topic);
    }
    rec.grammarPoints = [...points];
  }

  getSessionRecord(sessionId: string): SessionLearningRecord | undefined {
    return this.sessions.get(sessionId);
  }

  getStats(): { queued: number; processed: number; sessions: number } {
    return { queued: this.queued, processed: this.processed, sessions: this.sessions.size };
  }
}

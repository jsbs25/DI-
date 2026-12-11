/**
 * ONE LANGUAGE INTELLIGENCE · placement.ts
 * 入学水平测试：出题（AI 结构化生成优先，15 秒超时，失败降级内置题库）→
 * 判分 → 内部分级 A1/A2/B1/B2/C1 → 写学习档案 + 评估记录 + 学习事件。
 *
 * 诚实边界：内部分级是学习参考分级，不是任何官方考试成绩（LEVEL_DISCLAIMER_ZH）。
 * 本测试只测听力/阅读/词汇/语法四项；口语/写作/发音未测，档案中保持原值，
 * 评估详情里如实标注 unmeasured，不编造分数。
 *
 * 试卷暂存内存 Map（沿用 languageExam livePapers 模式），3 小时过期清理。
 * AI 调用沿用 languageCoach 模式：getGeminiClient + Type 结构化 schema，
 * 失败再走 ONE AI 路由（oneAiRouter），全程只用免费额度，付费调用 0。
 * 对外只自称 ONE AI；阿拉伯语一律现代标准阿拉伯语、词距不粘连、转写小写+长音符号 ā ī ū。
 */
import { Type } from '@google/genai';
import { getGeminiClient } from '../geminiClient.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import {
  getLanguageDb,
  newLangId,
  nowIso,
  type InternalLevel,
  type SkillScores,
} from './db.ts';
import {
  getOrCreateProfile,
  isGuestSubject,
  updateProfile,
  updateSkillScores,
  logStudyEvent,
} from './profile.ts';
import type { DatabaseSync } from 'node:sqlite';

export const LEVEL_DISCLAIMER_ZH =
  '本分级为 ONE 内部学习参考分级（A1–C1 映射），用于安排学习路线，不是任何官方考试成绩。';

export type PlacementSkill = 'listening' | 'reading' | 'vocabulary' | 'grammar';

export interface PlacementQuestion {
  id: string;
  skill: PlacementSkill;
  type: 'choice';
  /** 中文题干。 */
  promptZh: string;
  /** 目标语题干/句子（阿拉伯语为规范词距的现代标准阿拉伯语）。 */
  promptTarget?: string;
  /** 阅读短文（目标语）。 */
  passage?: string;
  /** 听力朗读文本（目标语，谷歌声音朗读）。 */
  audioText?: string;
  options: string[];
  answerIndex: number;
  explanationZh: string;
  /** 转写（阿拉伯语：小写+长音符号 ā ī ū；英语：IPA）。 */
  translit?: string;
}

export interface PlacementPaper {
  id: string;
  userId: string;
  lang: string;
  createdAt: number;
  source: 'ai' | 'bank';
  questions: PlacementQuestion[];
}

/** 对外下发的题目（去掉答案与解析）。 */
export function publicPlacementQuestion(q: PlacementQuestion) {
  const { answerIndex: _a, explanationZh: _e, ...rest } = q;
  return rest;
}

export interface PlacementResult {
  paperId: string;
  lang: string;
  /** 总得分率 0-100。 */
  totalPercent: number;
  /** 四项实测技能分（0-100）。 */
  skillScores: Pick<SkillScores, PlacementSkill>;
  /** 未测技能（口语/写作/发音），如实标注。 */
  unmeasuredSkills: Array<'speaking' | 'writing' | 'pronunciation'>;
  internalLevel: InternalLevel;
  disclaimerZh: string;
  wrong: Array<{ question: PlacementQuestion; userAnswer: string }>;
  assessmentId: string;
}

/* ------------------------------------------------------------------ */
/* 内置题库（原创题：阿拉伯语/英语各 16 题，听/读/词汇/语法各 4 题）      */
/* ------------------------------------------------------------------ */

type BankQ = Omit<PlacementQuestion, 'id'>;

const BANK_AR: BankQ[] = [
  // —— 听力 ——
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出听到的句子的意思。', audioText: 'أنا أدرسُ في الجامعةِ.', options: ['我在大学学习。', '我在市场买东西。', '我住在酒店。', '我去机场。'], answerIndex: 0, explanationZh: 'أدرس = 我学习；في الجامعة = 在大学。', translit: 'anā adrusu fī al-jāmiʿati' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，他要去哪里？', audioText: 'أذهبُ إلى السوقِ الآنَ.', options: ['去市场', '去图书馆', '回家', '去医院'], answerIndex: 0, explanationZh: 'أذهب إلى السوق = 我去市场；الآن = 现在。', translit: 'adhhabu ilā as-sūqi al-āna' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioText: 'ذهبتُ أمسِ إلى المكتبةِ وقرأتُ كتابًا.', options: ['我昨天去了图书馆并读了一本书。', '我明天去图书馆。', '我今天没去图书馆。', '我昨天买了一本书。'], answerIndex: 0, explanationZh: 'ذهبت أمس = 我昨天去了；قرأت كتابًا = 读了一本书（过去时）。', translit: 'dhahabtu amsi ilā al-maktabati wa-qaraʾtu kitāban' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioText: 'سنسافرُ إلى البتراءِ في الأسبوعِ القادمِ.', options: ['我们下周将去佩特拉旅行。', '我们上周去了佩特拉。', '我们每天去佩特拉。', '我们不去佩特拉。'], answerIndex: 0, explanationZh: 'سـ + 现在时表将来；الأسبوع القادم = 下周。', translit: 'sa-nusāfiru ilā al-Batrāʾi fī al-usbūʿi al-qādimi' },
  // —— 阅读 ——
  { skill: 'reading', type: 'choice', promptZh: '读短文：莉娜住在哪里？', passage: 'اسمي لينا. أسكنُ في مدينةِ عمّانَ وأدرسُ اللغةَ العربيةَ في الجامعةِ. أحبُّ القراءةَ في المساءِ.', options: ['安曼', '开罗', '大马士革', '贝鲁特'], answerIndex: 0, explanationZh: 'أسكن في مدينة عمّان = 我住在安曼市。', translit: 'ismī Līnā. askunu fī madīnati ʿAmmāna wa-adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati. uḥibbu al-qirāʾata fī al-masāʾi.' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：莉娜喜欢晚上做什么？', passage: 'اسمي لينا. أسكنُ في مدينةِ عمّانَ وأدرسُ اللغةَ العربيةَ في الجامعةِ. أحبُّ القراءةَ في المساءِ.', options: ['读书', '看电视', '散步', '做饭'], answerIndex: 0, explanationZh: 'أحب القراءة في المساء = 我喜欢在晚上阅读。', translit: 'uḥibbu al-qirāʾata fī al-masāʾi' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：作者为什么喜欢这座城市？', passage: 'هذه المدينةُ قديمةٌ وجميلةٌ. أحبُّها لأنَّ أهلَها طيّبونَ والطقسَ فيها معتدلٌ في الصيفِ.', options: ['居民友善、夏天温和', '有很多高楼', '离海很近', '冬天很暖和'], answerIndex: 0, explanationZh: 'لأنّ أهلها طيّبون والطقس معتدل في الصيف = 因为居民友善、夏天温和。', translit: 'hādhihi al-madīnatu qadīmatun wa-jamīlatun. uḥibbuhā li-anna ahlahā ṭayyibūna wa-ṭ-ṭaqsa fīhā muʿtadilun fī aṣ-ṣayfi.' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：「معتدل」的意思是？', passage: 'هذه المدينةُ قديمةٌ وجميلةٌ. أحبُّها لأنَّ أهلَها طيّبونَ والطقسَ فيها معتدلٌ في الصيفِ.', options: ['温和的', '寒冷的', '炎热的', '潮湿的'], answerIndex: 0, explanationZh: 'معتدل = 温和的（天气不冷不热）。', translit: 'muʿtadil' },
  // —— 词汇 ——
  { skill: 'vocabulary', type: 'choice', promptZh: '「كتاب」的意思是？', promptTarget: 'كتاب', options: ['书', '笔', '门', '水'], answerIndex: 0, explanationZh: 'كتاب = 书；قلم = 笔；باب = 门；ماء = 水。', translit: 'kitāb' },
  { skill: 'vocabulary', type: 'choice', promptZh: '「شكرًا」的意思是？', promptTarget: 'شكرًا', options: ['谢谢', '对不起', '请', '你好'], answerIndex: 0, explanationZh: 'شكرًا = 谢谢。', translit: 'shukran' },
  { skill: 'vocabulary', type: 'choice', promptZh: '「مكتبة」的意思是？', promptTarget: 'مكتبة', options: ['图书馆', '学校', '市场', '医院'], answerIndex: 0, explanationZh: 'مكتبة = 图书馆；مدرسة = 学校；سوق = 市场；مستشفى = 医院。', translit: 'maktaba' },
  { skill: 'vocabulary', type: 'choice', promptZh: '选出「城市」的阿拉伯语。', options: ['مدينة', 'قرية', 'بيت', 'شارع'], answerIndex: 0, explanationZh: 'مدينة = 城市；قرية = 村庄；بيت = 房子；شارع = 街道。', translit: 'madīna' },
  // —— 语法 ——
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的词：أنا ___ في عمّانَ.', promptTarget: 'أنا ___ في عمّانَ.', options: ['أسكنُ', 'أكتبُ', 'أشربُ', 'أقرأُ'], answerIndex: 0, explanationZh: 'أسكن = 我住，后接 في + 地点。', translit: 'anā askunu fī ʿAmmāna' },
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的介词：أذهبُ ___ الجامعةِ.', promptTarget: 'أذهبُ ___ الجامعةِ.', options: ['إلى', 'في', 'من', 'على'], answerIndex: 0, explanationZh: 'ذهب إلى = 去往；介词后名词用属格。', translit: 'adhhabu ilā al-jāmiʿati' },
  { skill: 'grammar', type: 'choice', promptZh: '选出过去时形式：هو ___ الرسالةَ أمسِ.', promptTarget: 'هو ___ الرسالةَ أمسِ.', options: ['كتبَ', 'يكتبُ', 'سيكتبُ', 'اكتبْ'], answerIndex: 0, explanationZh: 'أمس = 昨天，用过去时 كتبَ。', translit: 'huwa kataba ar-risālata amsi' },
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的动词形式：أريدُ أن ___ إلى السوقِ.', promptTarget: 'أريدُ أن ___ إلى السوقِ.', options: ['أذهبَ', 'أذهبُ', 'ذهبتُ', 'اذهبْ'], answerIndex: 0, explanationZh: 'أن 后用虚拟式（词尾 ـَ）：أن أذهبَ。', translit: 'urīdu an adhhaba ilā as-sūqi' },
];

const BANK_EN: BankQ[] = [
  // —— 听力 ——
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出听到的句子的意思。', audioText: 'I study at the university.', options: ['我在大学学习。', '我在市场买东西。', '我住在酒店。', '我去机场。'], answerIndex: 0, explanationZh: 'study at the university = 在大学学习。' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，她要去哪里？', audioText: 'She is going to the library now.', options: ['去图书馆', '去市场', '回家', '去医院'], answerIndex: 0, explanationZh: 'going to the library = 去图书馆。' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioText: 'Yesterday he bought a new book at the market.', options: ['他昨天在市场买了一本新书。', '他明天去买书。', '他今天没买书。', '他昨天卖了一本书。'], answerIndex: 0, explanationZh: 'Yesterday + bought（buy 的过去时）= 昨天买了。' },
  { skill: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioText: 'We will travel to Petra next week.', options: ['我们下周将去佩特拉旅行。', '我们上周去了佩特拉。', '我们每天去佩特拉。', '我们不去佩特拉。'], answerIndex: 0, explanationZh: 'will travel + next week = 将来时，下周去。' },
  // —— 阅读 ——
  { skill: 'reading', type: 'choice', promptZh: '读短文：莉娜住在哪里？', passage: 'My name is Lina. I live in Amman and study Arabic at the university. I like reading in the evening.', options: ['安曼', '开罗', '大马士革', '贝鲁特'], answerIndex: 0, explanationZh: 'I live in Amman = 我住在安曼。' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：莉娜喜欢晚上做什么？', passage: 'My name is Lina. I live in Amman and study Arabic at the university. I like reading in the evening.', options: ['读书', '看电视', '散步', '做饭'], answerIndex: 0, explanationZh: 'I like reading in the evening = 我喜欢晚上读书。' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：作者为什么喜欢这座城市？', passage: 'This city is old and beautiful. I love it because its people are kind and the weather is mild in summer.', options: ['居民友善、夏天温和', '有很多高楼', '离海很近', '冬天很暖和'], answerIndex: 0, explanationZh: 'because its people are kind and the weather is mild in summer = 因为居民友善、夏天温和。' },
  { skill: 'reading', type: 'choice', promptZh: '读短文：「mild」的意思是？', passage: 'This city is old and beautiful. I love it because its people are kind and the weather is mild in summer.', options: ['温和的', '寒冷的', '炎热的', '潮湿的'], answerIndex: 0, explanationZh: 'mild = 温和的（天气不冷不热）。' },
  // —— 词汇 ——
  { skill: 'vocabulary', type: 'choice', promptZh: '「book」的意思是？', promptTarget: 'book', options: ['书', '笔', '门', '水'], answerIndex: 0, explanationZh: 'book = 书；pen = 笔；door = 门；water = 水。' },
  { skill: 'vocabulary', type: 'choice', promptZh: '「thank you」的意思是？', promptTarget: 'thank you', options: ['谢谢', '对不起', '请', '你好'], answerIndex: 0, explanationZh: 'thank you = 谢谢。' },
  { skill: 'vocabulary', type: 'choice', promptZh: '「library」的意思是？', promptTarget: 'library', options: ['图书馆', '学校', '市场', '医院'], answerIndex: 0, explanationZh: 'library = 图书馆；school = 学校；market = 市场；hospital = 医院。' },
  { skill: 'vocabulary', type: 'choice', promptZh: '选出「城市」的英语。', options: ['city', 'village', 'house', 'street'], answerIndex: 0, explanationZh: 'city = 城市；village = 村庄；house = 房子；street = 街道。' },
  // —— 语法 ——
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的词：I ___ in Amman.', promptTarget: 'I ___ in Amman.', options: ['live', 'lives', 'living', 'lived yesterday'], answerIndex: 0, explanationZh: '主语 I 用动词原形 live。' },
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的介词：I go ___ the university.', promptTarget: 'I go ___ the university.', options: ['to', 'in', 'from', 'on'], answerIndex: 0, explanationZh: 'go to = 去往。' },
  { skill: 'grammar', type: 'choice', promptZh: '选出过去时形式：He ___ the letter yesterday.', promptTarget: 'He ___ the letter yesterday.', options: ['wrote', 'writes', 'will write', 'write'], answerIndex: 0, explanationZh: 'yesterday 用过去时 wrote（write 的过去时）。' },
  { skill: 'grammar', type: 'choice', promptZh: '选出正确的形式：I want ___ to the market.', promptTarget: 'I want ___ to the market.', options: ['to go', 'goes', 'went', 'going yesterday'], answerIndex: 0, explanationZh: 'want 后接 to + 动词原形：want to go。' },
];

const BANKS: Record<string, BankQ[]> = { ar: BANK_AR, en: BANK_EN };

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickFromBank(lang: string): PlacementQuestion[] {
  const pool = BANKS[lang] || BANK_EN;
  const picked: PlacementQuestion[] = [];
  for (const skill of ['listening', 'reading', 'vocabulary', 'grammar'] as PlacementSkill[]) {
    const sectionPool = shuffle(pool.filter((q) => q.skill === skill)).slice(0, 4);
    for (const q of sectionPool) picked.push({ ...q, id: newLangId('pq') });
  }
  return picked;
}

/* ------------------------------------------------------------------ */
/* AI 出题（Gemini 结构化优先，15 秒超时；失败走 ONE 路由；再失败降级题库） */
/* ------------------------------------------------------------------ */

const ARABIC_RULES =
  'STANDARD SCRIPT RULES (CRITICAL): Write Arabic in Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces.';

const PLACEMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          skill: { type: Type.STRING, description: 'One of: listening, reading, vocabulary, grammar' },
          promptZh: { type: Type.STRING, description: 'Chinese question stem' },
          promptTarget: { type: Type.STRING, description: 'Target-language sentence (optional)' },
          passage: { type: Type.STRING, description: 'Short reading passage in target language (reading questions)' },
          audioText: { type: Type.STRING, description: 'One target-language sentence to be read aloud (listening questions)' },
          options: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Exactly 4 Chinese options' },
          answerIndex: { type: Type.INTEGER, description: 'Index of correct option, 0-3' },
          explanationZh: { type: Type.STRING, description: 'Chinese explanation' },
          translit: { type: Type.STRING, description: 'Romanization (Arabic: lowercase + ā ī ū) or IPA' },
        },
        required: ['skill', 'promptZh', 'options', 'answerIndex', 'explanationZh'],
      },
    },
  },
  required: ['questions'],
};

function validatePlacementQuestion(q: any, lang: string): q is Omit<PlacementQuestion, 'id' | 'type'> {
  if (!q || typeof q !== 'object') return false;
  if (!['listening', 'reading', 'vocabulary', 'grammar'].includes(q.skill)) return false;
  if (typeof q.promptZh !== 'string' || !q.promptZh.trim()) return false;
  if (typeof q.explanationZh !== 'string' || !q.explanationZh.trim()) return false;
  if (!Array.isArray(q.options) || q.options.length !== 4) return false;
  if (q.options.some((o: any) => typeof o !== 'string' || !o.trim())) return false;
  if (new Set(q.options).size !== 4) return false;
  if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex > 3) return false;
  if (q.skill === 'listening' && (typeof q.audioText !== 'string' || !q.audioText.trim())) return false;
  if (q.skill === 'reading' && (typeof q.passage !== 'string' || !q.passage.trim())) return false;
  // 阿拉伯语：目标语字段必须含阿拉伯字母且不能整段无空格粘连
  if (lang === 'ar') {
    for (const key of ['promptTarget', 'passage', 'audioText'] as const) {
      const v = q[key];
      if (v !== undefined) {
        if (typeof v !== 'string' || !/[\u0600-\u06FF]/.test(v)) return false;
        const cleaned = v.replace(/\u0640/g, '').replace(/\s+/g, ' ').trim();
        if (cleaned.length > 12 && !cleaned.includes(' ')) return false;
      }
    }
  }
  return true;
}

function normalizeAiQuestions(rawList: any[], lang: string): PlacementQuestion[] | null {
  const valid: PlacementQuestion[] = [];
  for (const raw of rawList) {
    if (!validatePlacementQuestion(raw, lang)) continue;
    valid.push({
      id: newLangId('pq'),
      skill: raw.skill,
      type: 'choice',
      promptZh: String(raw.promptZh).trim(),
      promptTarget: typeof raw.promptTarget === 'string' ? raw.promptTarget.trim() : undefined,
      passage: typeof raw.passage === 'string' ? raw.passage.trim() : undefined,
      audioText: typeof raw.audioText === 'string' ? raw.audioText.trim() : undefined,
      options: raw.options.map((o: string) => String(o).trim()),
      answerIndex: raw.answerIndex,
      explanationZh: String(raw.explanationZh).trim(),
      translit: typeof raw.translit === 'string' ? raw.translit.trim() : undefined,
    });
  }
  // 四项每项至少 3 题才采用 AI 卷，否则降级题库（保证分级可信）
  for (const skill of ['listening', 'reading', 'vocabulary', 'grammar'] as PlacementSkill[]) {
    if (valid.filter((q) => q.skill === skill).length < 3) return null;
  }
  const picked: PlacementQuestion[] = [];
  for (const skill of ['listening', 'reading', 'vocabulary', 'grammar'] as PlacementSkill[]) {
    picked.push(...shuffle(valid.filter((q) => q.skill === skill)).slice(0, 4));
  }
  return picked.length >= 12 ? picked : null;
}

function buildPlacementPrompt(lang: string): { systemInstruction: string; prompt: string } {
  const langName = lang === 'ar' ? 'Arabic (阿拉伯语)' : lang === 'en' ? 'English (英语)' : lang;
  const systemInstruction = [
    'You are ONE AI, a language placement-test author for Chinese-speaking learners. Output ONLY structured JSON.',
    lang === 'ar' ? ARABIC_RULES : 'Write the target language in its standard, textbook-correct form.',
    'Never mention any AI or model name other than ONE AI. All questions must be original.',
  ].join('\n');
  const prompt = [
    `Create an original ${langName} placement test for a Chinese learner: 16 multiple-choice questions, 4 per skill (listening, reading, vocabulary, grammar), difficulty rising from beginner to upper-intermediate within each skill.`,
    'listening: each question has audioText = ONE short target-language sentence; promptZh asks about its meaning in Chinese; 4 Chinese options.',
    'reading: share ONE short passage (4-6 sentences) in "passage" across the 4 reading questions; promptZh in Chinese; 4 Chinese options.',
    'vocabulary: promptTarget = the target word; promptZh asks its meaning; 4 Chinese options.',
    'grammar: promptTarget = a sentence with ___ blank; promptZh in Chinese; 4 target-language options.',
    'Every question: exactly 4 distinct options, answerIndex 0-3, explanationZh in Chinese, translit (Arabic: lowercase + ā ī ū; English: IPA).',
  ].join('\n');
  return { systemInstruction, prompt };
}

/** Gemini 结构化调用（15 秒硬超时，AbortController 中止）。 */
async function generateWithGemini(lang: string): Promise<PlacementQuestion[] | null> {
  const ai = getGeminiClient();
  if (!ai) return null;
  const { systemInstruction, prompt } = buildPlacementPrompt(lang);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    for (const model of ['gemini-3.1-flash-lite', 'gemini-4-hydrogen']) {
      try {
        const stream = await ai.models.generateContentStream({
          model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: PLACEMENT_SCHEMA,
            abortSignal: controller.signal,
          },
        });
        let fullText = '';
        for await (const chunk of stream) {
          if (controller.signal.aborted) throw new Error('timeout');
          if (chunk.text) fullText += chunk.text;
        }
        const parsed = JSON.parse(fullText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim());
        const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
        const normalized = normalizeAiQuestions(rawList, lang);
        if (normalized) return normalized;
      } catch {
        if (controller.signal.aborted) return null;
        // 单个模型失败：试下一个模型
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** ONE AI 路由兜底（免费额度；20 秒超时）。 */
async function generateWithRouter(lang: string): Promise<PlacementQuestion[] | null> {
  const { systemInstruction, prompt } = buildPlacementPrompt(lang);
  try {
    const result = await Promise.race([
      oneAiRouter.executeUnifiedTurn({
        requestId: `lang_placement_${Date.now()}`,
        userId: null,
        subjectKey: 'language_placement',
        userTier: 'free',
        prompt,
        messages: [
          {
            role: 'system',
            content: `${systemInstruction}\nReturn ONLY one valid compact JSON object: {"questions":[{"skill":"listening","promptZh":"...","audioText":"...","options":["...","...","...","..."],"answerIndex":0,"explanationZh":"...","translit":"..."}]}`,
          },
          { role: 'user', content: prompt },
        ],
        mode: 'language-tutor',
        requiresStructuredOutput: false,
        maxTokens: 4000,
        stream: false,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 20_000)),
    ]);
    if (!result || !result.success || !result.content) return null;
    const match = String(result.content).match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
    return normalizeAiQuestions(rawList, lang);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* 试卷暂存（内存 Map，沿用 languageExam livePapers 模式）                 */
/* ------------------------------------------------------------------ */

const livePapers = new Map<string, PlacementPaper>();

function prunePapers(): void {
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  for (const [id, paper] of livePapers) {
    if (paper.createdAt < cutoff) livePapers.delete(id);
  }
}

/** 总得分率 → 内部分级（学习参考分级，非官方成绩）。 */
export function levelFromPercent(totalPercent: number): InternalLevel {
  if (totalPercent < 30) return 'A1';
  if (totalPercent < 45) return 'A2';
  if (totalPercent < 60) return 'B1';
  if (totalPercent < 75) return 'B2';
  return 'C1';
}

/* ------------------------------------------------------------------ */
/* 对外接口                                                             */
/* ------------------------------------------------------------------ */

/**
 * 开始入学测试：生成试卷并暂存内存，返回不含答案的公开卷。
 * AI 生成（Gemini 15 秒超时 → ONE 路由）失败时降级内置题库，保证一定能开考。
 */
export async function startPlacement(
  userId: string,
  lang: string,
): Promise<{ paper: Omit<PlacementPaper, 'questions'> & { questions: ReturnType<typeof publicPlacementQuestion>[] } }> {
  prunePapers();
  const targetLang = String(lang || 'ar').toLowerCase().trim() || 'ar';
  let questions = await generateWithGemini(targetLang);
  let source: 'ai' | 'bank' = 'ai';
  if (!questions) questions = await generateWithRouter(targetLang);
  if (!questions) {
    questions = pickFromBank(targetLang);
    source = 'bank';
  }
  // 打乱每题选项顺序并重映射答案序号（内置题库答案恒在首位，不打乱会被一眼看穿）
  questions = questions.map((q) => {
    const order = q.options.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return {
      ...q,
      options: order.map((i) => q.options[i]),
      answerIndex: order.indexOf(q.answerIndex),
    };
  });
  const paper: PlacementPaper = {
    id: newLangId('placement'),
    userId,
    lang: targetLang,
    createdAt: Date.now(),
    source,
    questions,
  };
  livePapers.set(paper.id, paper);
  return {
    paper: {
      id: paper.id,
      userId: paper.userId,
      lang: paper.lang,
      createdAt: paper.createdAt,
      source: paper.source,
      questions: paper.questions.map(publicPlacementQuestion),
    },
  };
}

/**
 * 交卷判分：算四项实测技能分与总得分率 → 内部分级 → 写档案（分级+四项技能分）、
 * 写评估记录（kind=placement）、记学习事件。口语/写作/发音未测，不动档案原值。
 */
export function submitPlacement(
  userId: string,
  paperId: string,
  answers: Record<string, string>,
  db: DatabaseSync = getLanguageDb(),
): PlacementResult {
  prunePapers();
  const paper = livePapers.get(paperId);
  if (!paper || paper.userId !== userId) {
    throw new Error('试卷已过期或不属于当前账号，请重新开始入学测试。');
  }
  livePapers.delete(paperId);

  const perSkill: Record<PlacementSkill, { got: number; total: number }> = {
    listening: { got: 0, total: 0 },
    reading: { got: 0, total: 0 },
    vocabulary: { got: 0, total: 0 },
    grammar: { got: 0, total: 0 },
  };
  const wrong: PlacementResult['wrong'] = [];
  for (const q of paper.questions) {
    perSkill[q.skill].total += 1;
    const userAnswer = String(answers?.[q.id] ?? '');
    if (Number(userAnswer) === q.answerIndex) {
      perSkill[q.skill].got += 1;
    } else {
      wrong.push({ question: q, userAnswer });
    }
  }
  const pct = (s: PlacementSkill) =>
    perSkill[s].total > 0 ? Math.round((perSkill[s].got / perSkill[s].total) * 100) : 0;
  const skillScores: Pick<SkillScores, PlacementSkill> = {
    listening: pct('listening'),
    reading: pct('reading'),
    vocabulary: pct('vocabulary'),
    grammar: pct('grammar'),
  };
  const totalGot = Object.values(perSkill).reduce((s, v) => s + v.got, 0);
  const totalQ = Object.values(perSkill).reduce((s, v) => s + v.total, 0);
  const totalPercent = totalQ > 0 ? Math.round((totalGot / totalQ) * 100) : 0;
  const internalLevel = levelFromPercent(totalPercent);

  // 写档案：内部分级 + 四项实测技能分（部分更新，未测三项保持原值）
  getOrCreateProfile(userId, paper.lang, {}, db);
  updateProfile(userId, paper.lang, { internalLevel }, db);
  updateSkillScores(userId, paper.lang, skillScores, db);

  // 写评估记录（kind=placement；detail 如实标注未测技能与非官方成绩）
  // 2026-12-11 AI 全开放：游客不写库，只出分、不存评估记录。
  const assessmentId = newLangId('assess');
  const detail = {
    source: paper.source,
    totalPercent,
    internalLevel,
    perSkill,
    unmeasuredSkills: ['speaking', 'writing', 'pronunciation'],
    disclaimerZh: LEVEL_DISCLAIMER_ZH,
    wrongCount: wrong.length,
  };
  if (!isGuestSubject(userId)) {
    db.prepare(
      `INSERT INTO lang_assessment_record
       (id, user_id, target_lang, kind, skill_scores_json, detail_json, created_at)
       VALUES (?, ?, ?, 'placement', ?, ?, ?)`,
    ).run(assessmentId, userId, paper.lang, JSON.stringify(skillScores), JSON.stringify(detail), nowIso());
  }

  logStudyEvent(
    userId,
    paper.lang,
    'placement',
    assessmentId,
    `完成入学测试，内部分级 ${internalLevel}（总得分率 ${totalPercent}%）`,
    db,
  );

  return {
    paperId: paper.id,
    lang: paper.lang,
    totalPercent,
    skillScores,
    unmeasuredSkills: ['speaking', 'writing', 'pronunciation'],
    internalLevel,
    disclaimerZh: LEVEL_DISCLAIMER_ZH,
    wrong,
    assessmentId,
  };
}

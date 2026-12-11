/**
 * 语言中心 · 真实考试模式（2026-11-28 用户定版）
 *
 * 按大学阿拉伯语课程大纲的常见考点与题型原创出题（听力/阅读/词汇语法/写作），
 * 随机组卷、计时、自动判分、成绩单与错题本。题目为原创模拟题，
 * 不是任何大学的官方真题，界面文案须写明「按大学阿拉伯语课程大纲模拟」。
 *
 * 出题链路：优先用现有免费模型（aiGateway，ONE AI 自称、付费 0）按结构化
 * JSON 生成并服务端校验；生成失败/超时/校验不过时降级用内置题库随机组卷，
 * 保证考试一定能开。成绩按登录账号隔离存 server_data/language_exams.json。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { aiGateway } from './aiGateway.ts';
import {
  CONFIDENTIALITY_LOCK_PROMPT,
  filterConfidentialityLeak,
  scrubStructuredStrings,
} from './ai/confidentialityLock.ts';

export type ExamLanguage = 'ar';
export type ExamLevel = 'beginner' | 'intermediate' | 'advanced';
export type ExamSection = 'listening' | 'reading' | 'vocab_grammar' | 'writing';
export type ExamQuestionType = 'choice' | 'true_false' | 'fill' | 'correction' | 'translation' | 'essay';

export interface ExamQuestion {
  id: string;
  section: ExamSection;
  type: ExamQuestionType;
  /** 中文题干 */
  promptZh: string;
  /** 阿拉伯语题干/句子（规范词距的现代标准阿拉伯语） */
  promptAr?: string;
  /** 阅读短文（阿拉伯语） */
  passageAr?: string;
  passageTranslit?: string;
  passageZh?: string;
  /** 听力朗读文本（阿拉伯语，谷歌声音朗读） */
  audioTextAr?: string;
  options?: string[];
  answerIndex?: number;
  answerText?: string;
  acceptedAnswers?: string[];
  /** 写作题要点（AI 按要点批改） */
  rubricZh?: string;
  /** CEFR 难度标签（增量可选，Round 2B）：无标签的题目走默认档，不影响既有组卷/判分 */
  cefrLevel?: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  /** 难度标签（增量可选）：如 'core' 高频核心 / 'extended' 拓展，无标签走默认档 */
  difficultyTag?: string;
  explanationZh: string;
  translit?: string;
  meaningZh?: string;
  points: number;
}

export interface ExamPaper {
  id: string;
  language: ExamLanguage;
  level: ExamLevel;
  createdAt: number;
  timeLimitSec: number;
  totalPoints: number;
  source: 'ai' | 'bank' | 'mixed';
  questions: ExamQuestion[];
}

export interface ExamRecord {
  id: string;
  userId: string;
  language: ExamLanguage;
  level: ExamLevel;
  score: number;
  total: number;
  sectionScores: Record<ExamSection, { got: number; max: number }>;
  durationSec: number;
  createdAt: number;
  wrong: Array<{
    question: ExamQuestion;
    userAnswer: string;
    got: number;
    commentZh?: string;
    correctedAr?: string;
  }>;
}

const LEVEL_TIME_LIMIT: Record<ExamLevel, number> = {
  beginner: 30 * 60,
  intermediate: 40 * 60,
  advanced: 50 * 60,
};

const SECTION_PLAN: Array<{ section: ExamSection; count: number; pointsEach: number }> = [
  { section: 'listening', count: 4, pointsEach: 5 },
  { section: 'reading', count: 5, pointsEach: 5 },
  { section: 'vocab_grammar', count: 10, pointsEach: 3 },
  { section: 'writing', count: 2, pointsEach: 0 }, // 写作单独计分：翻译 10 + 小作文 15
];

const WRITING_POINTS = [10, 15];

/* ------------------------------------------------------------------ */
/* 内置题库（原创模拟题，按大学阿拉伯语课程大纲考点分布）               */
/* ------------------------------------------------------------------ */

type BankQ = Omit<ExamQuestion, 'id' | 'points'>;

const BANK: Record<ExamLevel, BankQ[]> = {
  beginner: [
    // —— 听力 ——
    { section: 'listening', type: 'choice', promptZh: '听录音，选出听到的句子的意思。', audioTextAr: 'أنا طالبٌ في الجامعةِ الأردنيةِ.', options: ['我是约旦大学的学生。', '我是老师。', '我住在安曼。', '我喜欢阿拉伯语。'], answerIndex: 0, explanationZh: 'أنا = 我；طالب = 学生；في الجامعة الأردنية = 在约旦大学。', translit: 'anā ṭālibun fī al-jāmiʿati al-urdunniyyati', meaningZh: '我是约旦大学的学生。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，说话的人要去哪里？', audioTextAr: 'أذهبُ إلى المكتبةِ في الصباحِ.', options: ['去图书馆', '去市场', '去学校', '回家'], answerIndex: 0, explanationZh: 'أذهب إلى = 我去；المكتبة = 图书馆；في الصباح = 在早上。', translit: 'adhhabu ilā al-maktabati fī aṣ-ṣabāḥi', meaningZh: '我早上去图书馆。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出正确的数字。', audioTextAr: 'عندي ثلاثةُ كتبٍ وخمسةُ أقلامٍ.', options: ['三本书、五支笔', '五本书、三支笔', '三本书、七支笔', '两本书、五支笔'], answerIndex: 0, explanationZh: 'ثلاثة = 三；خمسة = 五；كتب = 书（复数）；أقلام = 笔（复数）。', translit: 'ʿindī thalāthatu kutubin wa-khamsatu aqlāmin', meaningZh: '我有三本书和五支笔。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，天气怎么样？', audioTextAr: 'الجوُّ اليومَ حارٌّ جدًّا.', options: ['很热', '很冷', '下雨', '有风'], answerIndex: 0, explanationZh: 'الجو = 天气；اليوم = 今天；حار = 热；جدًّا = 非常。', translit: 'al-jawwu al-yawma ḥārrun jiddan', meaningZh: '今天天气很热。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出听到的问候语的意思。', audioTextAr: 'صباحُ الخيرِ، كيفَ حالُكَ؟', options: ['早上好，你好吗？', '晚安。', '谢谢你。', '再见。'], answerIndex: 0, explanationZh: 'صباح الخير = 早上好；كيف حالك = 你好吗。', translit: 'ṣabāḥu al-khayri, kayfa ḥāluka?', meaningZh: '早上好，你好吗？' },
    { section: 'listening', type: 'choice', promptZh: '听录音，他喜欢喝什么？', audioTextAr: 'أحبُّ القهوةَ العربيةَ في المساءِ.', options: ['阿拉伯咖啡', '茶', '果汁', '牛奶'], answerIndex: 0, explanationZh: 'أحب = 我喜欢；القهوة العربية = 阿拉伯咖啡；في المساء = 在晚上。', translit: 'uḥibbu al-qahwata al-ʿarabiyyata fī al-masāʾi', meaningZh: '我喜欢晚上喝阿拉伯咖啡。' },
    // —— 阅读 ——
    { section: 'reading', type: 'choice', promptZh: '读短文：萨米住在哪里？', passageAr: 'اسمي سامي. أنا من الأردنِّ وأسكنُ في مدينةِ عمّانَ. أدرسُ اللغةَ العربيةَ في الجامعةِ. أحبُّ القراءةَ والموسيقى.', passageTranslit: 'ismī Sāmī. anā min al-Urdunni wa-askunu fī madīnati ʿAmmāna. adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati. uḥibbu al-qirāʾata wa-l-mūsīqā.', passageZh: '我叫萨米，来自约旦，住在安曼市。我在大学学阿拉伯语，喜欢阅读和音乐。', options: ['安曼', '大马士革', '开罗', '利雅得'], answerIndex: 0, explanationZh: 'أسكن في مدينة عمّان = 我住在安曼市。', meaningZh: '萨米住在安曼。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：萨米喜欢阅读和音乐。', passageAr: 'اسمي سامي. أنا من الأردنِّ وأسكنُ في مدينةِ عمّانَ. أدرسُ اللغةَ العربيةَ في الجامعةِ. أحبُّ القراءةَ والموسيقى.', passageTranslit: 'ismī Sāmī. anā min al-Urdunni wa-askunu fī madīnati ʿAmmāna. adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati. uḥibbu al-qirāʾata wa-l-mūsīqā.', passageZh: '我叫萨米，来自约旦，住在安曼市。我在大学学阿拉伯语，喜欢阅读和音乐。', options: ['对', '错'], answerIndex: 0, explanationZh: 'أحب القراءة والموسيقى = 我喜欢阅读和音乐，与题目一致。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：萨米在大学学什么？', passageAr: 'اسمي سامي. أنا من الأردنِّ وأسكنُ في مدينةِ عمّانَ. أدرسُ اللغةَ العربيةَ في الجامعةِ. أحبُّ القراءةَ والموسيقى.', passageTranslit: 'ismī Sāmī. anā min al-Urdunni wa-askunu fī madīnati ʿAmmāna. adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati. uḥibbu al-qirāʾata wa-l-mūsīqā.', passageZh: '我叫萨米，来自约旦，住在安曼市。我在大学学阿拉伯语，喜欢阅读和音乐。', options: ['阿拉伯语', '历史', '数学', '医学'], answerIndex: 0, explanationZh: 'أدرس اللغة العربية = 我学阿拉伯语。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：这家人有几个孩子？', passageAr: 'عائلتي صغيرةٌ. أبي مدرّسٌ وأمّي طبيبةٌ. عندي أخٌ واحدٌ وأختٌ واحدةٌ. نسكنُ في بيتٍ قريبٍ من الجامعةِ.', passageTranslit: 'ʿāʾilatī ṣaghīratun. abī mudarrisun wa-ummī ṭabībatun. ʿindī akhun wāḥidun wa-ukhtun wāḥidatun. naskunu fī baytin qarībin min al-jāmiʿati.', passageZh: '我家很小。爸爸是老师，妈妈是医生。我有一个兄弟和一个姐妹。我们住在离大学很近的房子里。', options: ['三个', '两个', '四个', '一个'], answerIndex: 0, explanationZh: '说话人 + 一个兄弟 + 一个姐妹 = 三个孩子。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：爸爸的职业是什么？', passageAr: 'عائلتي صغيرةٌ. أبي مدرّسٌ وأمّي طبيبةٌ. عندي أخٌ واحدٌ وأختٌ واحدةٌ. نسكنُ في بيتٍ قريبٍ من الجامعةِ.', passageTranslit: 'ʿāʾilatī ṣaghīratun. abī mudarrisun wa-ummī ṭabībatun. ʿindī akhun wāḥidun wa-ukhtun wāḥidatun. naskunu fī baytin qarībin min al-jāmiʿati.', passageZh: '我家很小。爸爸是老师，妈妈是医生。我有一个兄弟和一个姐妹。我们住在离大学很近的房子里。', options: ['老师', '医生', '工程师', '商人'], answerIndex: 0, explanationZh: 'أبي مدرّس = 我爸爸是老师；妈妈是医生（طبيبة）。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：他们住的地方离大学很远。', passageAr: 'عائلتي صغيرةٌ. أبي مدرّسٌ وأمّي طبيبةٌ. عندي أخٌ واحدٌ وأختٌ واحدةٌ. نسكنُ في بيتٍ قريبٍ من الجامعةِ.', passageTranslit: 'ʿāʾilatī ṣaghīratun. abī mudarrisun wa-ummī ṭabībatun. ʿindī akhun wāḥidun wa-ukhtun wāḥidatun. naskunu fī baytin qarībin min al-jāmiʿati.', passageZh: '我家很小。爸爸是老师，妈妈是医生。我有一个兄弟和一个姐妹。我们住在离大学很近的房子里。', options: ['对', '错'], answerIndex: 1, explanationZh: 'قريب من الجامعة = 离大学近，不是远。' },
    // —— 词汇与语法 ——
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的词填空：أنا ___ في عمّانَ.', promptAr: 'أنا ___ في عمّانَ.', options: ['أسكنُ', 'أكتبُ', 'أشربُ', 'أقرأُ'], answerIndex: 0, explanationZh: 'أسكن = 我住；后面接 في + 地点，表示住在某地。', translit: 'anā askunu fī ʿAmmāna', meaningZh: '我住在安曼。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「كتاب」的复数是？', promptAr: 'كتاب', options: ['كُتُب', 'كتابات', 'مكاتب', 'كُتّاب'], answerIndex: 0, explanationZh: 'كتاب（书）的破碎复数是 كُتُب；مكاتب 是 مكتب（办公室/书桌）的复数。', translit: 'kitāb → kutub', meaningZh: '书 → 书（复数）' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出阴性词。', options: ['مدرسة', 'كتاب', 'قلم', 'باب'], answerIndex: 0, explanationZh: '以 ة 结尾的 مدرسة（学校）是阴性词；其余为阳性。', translit: 'madrasa', meaningZh: '学校（阴性）' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：هي ___ اللغةَ العربيةَ.（她学阿拉伯语，填动词「学」的现在时）', promptAr: 'هي ___ اللغةَ العربيةَ.', answerText: 'تدرس', acceptedAnswers: ['تدرس', 'تدرسُ'], explanationZh: '「她」用动词前缀 تـ：هي تدرس = 她学/她在学习。', translit: 'hiya tadrusu al-lughata al-ʿarabiyyata', meaningZh: '她学阿拉伯语。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「من أينَ أنتَ؟」的意思是？', promptAr: 'من أينَ أنتَ؟', options: ['你来自哪里？', '你去哪里？', '你叫什么名字？', '你好吗？'], answerIndex: 0, explanationZh: 'من أين = 从哪里；أنت = 你（阳性）。', translit: 'min ayna anta?', meaningZh: '你来自哪里？' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的介词：أذهبُ ___ الجامعةِ.', promptAr: 'أذهبُ ___ الجامعةِ.', options: ['إلى', 'في', 'من', 'على'], answerIndex: 0, explanationZh: 'ذهب إلى = 去往；في = 在……里；من = 从；على = 在……上。', translit: 'adhhabu ilā al-jāmiʿati', meaningZh: '我去大学。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「شكرًا」的意思是？', promptAr: 'شكرًا', options: ['谢谢', '对不起', '请', '你好'], answerIndex: 0, explanationZh: 'شكرًا = 谢谢。', translit: 'shukran', meaningZh: '谢谢' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：هذا ___ جديدٌ.（这是一本新书，填「书」）', promptAr: 'هذا ___ جديدٌ.', answerText: 'كتاب', acceptedAnswers: ['كتاب', 'كتابٌ'], explanationZh: 'هذا = 这（阳性）；كتاب = 书；جديد = 新的。', translit: 'hādhā kitābun jadīdun', meaningZh: '这是一本新书。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出「我们」对应的代词。', options: ['نحنُ', 'أنتَ', 'هوَ', 'هيَ'], answerIndex: 0, explanationZh: 'نحن = 我们；أنت = 你；هو = 他；هي = 她。', translit: 'naḥnu', meaningZh: '我们' },
    { section: 'vocab_grammar', type: 'correction', promptZh: '改错：句子「أنا تدرسُ في الجامعةِ」错在哪里？写出正确的句子。', promptAr: 'أنا تدرسُ في الجامعةِ.', answerText: 'أنا أدرس في الجامعة', acceptedAnswers: ['أنا أدرس في الجامعة', 'أنا أدرسُ في الجامعةِ', 'أدرس في الجامعة'], explanationZh: '「我」作主语时动词用 أـ 前缀：أنا أدرس；تدرس 是「你/她学习」。', translit: 'anā adrusu fī al-jāmiʿati', meaningZh: '我在大学学习。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的定冠词形式：「大学」带定冠词是？', options: ['الجامعة', 'جامعة ال', 'الجامعةَ', 'جامعةٌ'], answerIndex: 0, explanationZh: '定冠词 ال 加在词首：الجامعة = 这所大学。', translit: 'al-jāmiʿa', meaningZh: '大学（定指）' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「صباح」的意思是？', promptAr: 'صباح', options: ['早上', '晚上', '中午', '夜里'], answerIndex: 0, explanationZh: 'صباح = 早上；مساء = 晚上；ليل = 夜里。', translit: 'ṣabāḥ', meaningZh: '早上' },
    // —— 写作 ——
    { section: 'writing', type: 'translation', promptZh: '把句子译成阿拉伯语：我喜欢阿拉伯语。', answerText: 'أحب اللغة العربية', acceptedAnswers: ['أحب اللغة العربية', 'أُحبُّ اللغةَ العربيةَ', 'انا احب اللغة العربية'], rubricZh: '要点：① 主语「我」对应 أـ 前缀动词 أحب；② 「阿拉伯语」= اللغة العربية（定指、阴性形容词跟随）；③ 词距规范。', explanationZh: '参考：أحبُّ اللغةَ العربيةَ。', translit: 'uḥibbu al-lughata al-ʿarabiyyata', meaningZh: '我喜欢阿拉伯语。' },
    { section: 'writing', type: 'essay', promptZh: '用阿拉伯语写 3–4 句自我介绍（名字、来自哪里、住在哪里、学什么）。', rubricZh: '要点：① 名字句 اسمي...；② 来自/住在 من/أسكن في；③ 学习内容 أدرس...；④ 句子完整、词距规范、动词人称正确。', explanationZh: '参考：اسمي أحمد. أنا من الصين وأسكن في عمّان. أدرس اللغة العربية في الجامعة. أحب القراءة.', translit: 'ismī Aḥmad. anā min aṣ-Ṣīni wa-askunu fī ʿAmmāna. adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati.', meaningZh: '我叫艾哈迈德，来自中国，住在安曼，在大学学阿拉伯语。' },
    { section: 'writing', type: 'translation', promptZh: '把句子译成中文：أشربُ القهوةَ في الصباحِ.', promptAr: 'أشربُ القهوةَ في الصباحِ.', answerText: '我早上喝咖啡', acceptedAnswers: ['我早上喝咖啡', '我在早上喝咖啡', '我上午喝咖啡'], rubricZh: '要点：① أشرب = 我喝；② القهوة = 咖啡（定指）；③ في الصباح = 在早上。', explanationZh: '参考译文：我早上喝咖啡。', translit: 'ashrabu al-qahwata fī aṣ-ṣabāḥi', meaningZh: '我早上喝咖啡。' },
  ],
  intermediate: [
    // —— 听力 ——
    { section: 'listening', type: 'choice', promptZh: '听录音，他昨天做了什么？', audioTextAr: 'ذهبتُ أمسِ إلى السوقِ واشتريتُ خبزًا وفاكهةً.', options: ['去市场买了面包和水果', '去图书馆看书', '在家做饭', '去看电影'], answerIndex: 0, explanationZh: 'ذهبت أمس = 我昨天去了；اشتريت = 我买了；خبز = 面包；فاكهة = 水果。', translit: 'dhahabtu amsi ilā as-sūqi wa-shtaraytu khubzan wa-fākihatan', meaningZh: '我昨天去市场买了面包和水果。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，明天他们打算做什么？', audioTextAr: 'سنزورُ مدينةَ البتراءِ غدًا مع الأصدقاءِ.', options: ['参观佩特拉', '去海边', '参加考试', '搬家'], answerIndex: 0, explanationZh: 'سنزور = 我们将参观（سـ + 现在时表将来）；غدًا = 明天；البتراء = 佩特拉。', translit: 'sa-nazūru madīnata al-Batrāʾi ghadan maʿa al-aṣdiqāʾi', meaningZh: '我们明天将和朋友们参观佩特拉城。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioTextAr: 'كانَ الطقسُ باردًا في الشتاءِ الماضي.', options: ['去年冬天天气冷', '今年冬天很暖和', '昨天很冷', '明天会下雪'], answerIndex: 0, explanationZh: 'كان + 形容词表示过去状态；الشتاء الماضي = 过去的冬天。', translit: 'kāna aṭ-ṭaqsu bāridan fī ash-shitāʾi al-māḍī', meaningZh: '去年冬天天气很冷。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，这本书是谁的？', audioTextAr: 'هذا كتابُ المدرّسِ، وذلكَ كتابُ الطالبِ.', options: ['这本是老师的，那本是学生的', '两本都是学生的', '这本是学生的', '两本都是老师的'], answerIndex: 0, explanationZh: 'كتاب المدرّس 是 إضافة 结构：老师的书；ذلك = 那（远指）。', translit: 'hādhā kitābu al-mudarrisi, wa-dhālika kitābu aṭ-ṭālibi', meaningZh: '这是老师的书，那是学生的书。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，他为什么迟到？', audioTextAr: 'تأخّرتُ لأنَّ الحافلةَ كانتْ بطيئةً.', options: ['公交车太慢', '睡过头了', '生病了', '忘了时间'], answerIndex: 0, explanationZh: 'تأخرت = 我迟到了；لأنّ = 因为；الحافلة = 公交车；بطيئة = 慢。', translit: 'taʾakhkhartu li-anna al-ḥāfilata kānat baṭīʾatan', meaningZh: '我迟到了，因为公交车太慢。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出听到的时间。', audioTextAr: 'يبدأُ الدرسُ في الساعةِ التاسعةِ صباحًا.', options: ['早上九点', '早上八点', '晚上九点', '中午十二点'], answerIndex: 0, explanationZh: 'الساعة التاسعة = 九点；صباحًا = 上午。', translit: 'yabdaʾu ad-darsu fī as-sāʿati at-tāsiʿati ṣabāḥan', meaningZh: '课程早上九点开始。' },
    // —— 阅读 ——
    { section: 'reading', type: 'choice', promptZh: '读短文：作者为什么喜欢安曼？', passageAr: 'عمّانُ مدينةٌ قديمةٌ وجميلةٌ. فيها جبالٌ كثيرةٌ وأسواقٌ قديمةٌ. أحبُّ عمّانَ لأنَّ أهلَها طيّبونَ والطقسَ فيها معتدلٌ في الصيفِ.', passageTranslit: 'ʿAmmānu madīnatun qadīmatun wa-jamīlatun. fīhā jibālun kathīratun wa-aswāqun qadīmatun. uḥibbu ʿAmmāna li-anna ahlahā ṭayyibūna wa-ṭ-ṭaqsa fīhā muʿtadilun fī aṣ-ṣayfi.', passageZh: '安曼是一座古老而美丽的城市，有很多山和老市场。我喜欢安曼，因为这里的人友善，夏天天气温和。', options: ['人友善、夏天温和', '有很多高楼', '离海很近', '冬天很暖和'], answerIndex: 0, explanationZh: 'لأنّ أهلها طيّبون والطقس معتدل في الصيف = 因为居民友善、夏天温和。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：安曼有很多山。', passageAr: 'عمّانُ مدينةٌ قديمةٌ وجميلةٌ. فيها جبالٌ كثيرةٌ وأسواقٌ قديمةٌ. أحبُّ عمّانَ لأنَّ أهلَها طيّبونَ والطقسَ فيها معتدلٌ في الصيفِ.', passageTranslit: 'ʿAmmānu madīnatun qadīmatun wa-jamīlatun. fīhā jibālun kathīratun wa-aswāqun qadīmatun. uḥibbu ʿAmmāna li-anna ahlahā ṭayyibūna wa-ṭ-ṭaqsa fīhā muʿtadilun fī aṣ-ṣayfi.', passageZh: '安曼是一座古老而美丽的城市，有很多山和老市场。我喜欢安曼，因为这里的人友善，夏天天气温和。', options: ['对', '错'], answerIndex: 0, explanationZh: 'فيها جبال كثيرة = 它有很多山。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：莱拉每天几点起床？', passageAr: 'تستيقظُ ليلى في الساعةِ السادسةِ كلَّ يومٍ. تتناولُ الفطورَ مع عائلتِها، ثمَّ تذهبُ إلى الجامعةِ بالحافلةِ. في المساءِ تدرسُ دروسَها وتقرأُ كتابًا.', passageTranslit: 'tastayqiẓu Laylā fī as-sāʿati as-sādisati kulla yawmin. tatanāwalu al-fuṭūra maʿa ʿāʾilatihā, thumma tadhhabu ilā al-jāmiʿati bi-l-ḥāfilati. fī al-masāʾi tadrusu durūsahā wa-taqraʾu kitāban.', passageZh: '莱拉每天六点起床，和家人吃早餐，然后坐公交去大学。晚上她复习功课、读书。', options: ['六点', '七点', '五点', '八点'], answerIndex: 0, explanationZh: 'الساعة السادسة = 六点。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：莱拉怎么去大学？', passageAr: 'تستيقظُ ليلى في الساعةِ السادسةِ كلَّ يومٍ. تتناولُ الفطورَ مع عائلتِها، ثمَّ تذهبُ إلى الجامعةِ بالحافلةِ. في المساءِ تدرسُ دروسَها وتقرأُ كتابًا.', passageTranslit: 'tastayqiẓu Laylā fī as-sāʿati as-sādisati kulla yawmin. tatanāwalu al-fuṭūra maʿa ʿāʾilatihā, thumma tadhhabu ilā al-jāmiʿati bi-l-ḥāfilati. fī al-masāʾi tadrusu durūsahā wa-taqraʾu kitāban.', passageZh: '莱拉每天六点起床，和家人吃早餐，然后坐公交去大学。晚上她复习功课、读书。', options: ['坐公交', '步行', '开车', '骑自行车'], answerIndex: 0, explanationZh: 'بالحافلة = 坐公交车（بـ + 交通工具）。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：莱拉晚上看电视。', passageAr: 'تستيقظُ ليلى في الساعةِ السادسةِ كلَّ يومٍ. تتناولُ الفطورَ مع عائلتِها، ثمَّ تذهبُ إلى الجامعةِ بالحافلةِ. في المساءِ تدرسُ دروسَها وتقرأُ كتابًا.', passageTranslit: 'tastayqiẓu Laylā fī as-sāʿati as-sādisati kulla yawmin. tatanāwalu al-fuṭūra maʿa ʿāʾilatihā, thumma tadhhabu ilā al-jāmiʿati bi-l-ḥāfilati. fī al-masāʾi tadrusu durūsahā wa-taqraʾu kitāban.', passageZh: '莱拉每天六点起床，和家人吃早餐，然后坐公交去大学。晚上她复习功课、读书。', options: ['对', '错'], answerIndex: 1, explanationZh: '文中说她晚上复习功课、读书，没有看电视。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：短文主要讲什么？', passageAr: 'تستيقظُ ليلى في الساعةِ السادسةِ كلَّ يومٍ. تتناولُ الفطورَ مع عائلتِها، ثمَّ تذهبُ إلى الجامعةِ بالحافلةِ. في المساءِ تدرسُ دروسَها وتقرأُ كتابًا.', passageTranslit: 'tastayqiẓu Laylā fī as-sāʿati as-sādisati kulla yawmin. tatanāwalu al-fuṭūra maʿa ʿāʾilatihā, thumma tadhhabu ilā al-jāmiʿati bi-l-ḥāfilati. fī al-masāʾi tadrusu durūsahā wa-taqraʾu kitāban.', passageZh: '莱拉每天六点起床，和家人吃早餐，然后坐公交去大学。晚上她复习功课、读书。', options: ['莱拉的日常作息', '莱拉的旅行', '莱拉的家庭', '莱拉的工作'], answerIndex: 0, explanationZh: '全文按时间顺序讲一天的安排，是日常作息。' },
    // —— 词汇与语法 ——
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出过去时形式：هو ___ الرسالةَ أمسِ.（他昨天写了信）', promptAr: 'هو ___ الرسالةَ أمسِ.', options: ['كتبَ', 'يكتبُ', 'سيكتبُ', 'اكتبْ'], answerIndex: 0, explanationZh: 'أمس = 昨天，用过去时 كتبَ；يكتب 是现在时。', translit: 'huwa kataba ar-risālata amsi', meaningZh: '他昨天写了信。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「طالبان」的意思是？', promptAr: 'طالبان', options: ['两个学生', '学生们', '一个学生', '女学生'], answerIndex: 0, explanationZh: '词尾 ـان 是双数标志：طالبان = 两个（男）学生。', translit: 'ṭālibān', meaningZh: '两个学生' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：كتابُ ___ على الطاولةِ.（老师的书在桌子上，填「老师」）', promptAr: 'كتابُ ___ على الطاولةِ.', answerText: 'المدرّس', acceptedAnswers: ['المدرس', 'المدرّس', 'المدرّسِ'], explanationZh: 'إضافة 结构：كتابُ المدرّس = 老师的书，第二个词定指且属格。', translit: 'kitābu al-mudarrisi ʿalā aṭ-ṭāwilati', meaningZh: '老师的书在桌子上。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的比较级：「安曼比……大」中「更大」是？', options: ['أكبر', 'كبير', 'كبيرة', 'كبار'], answerIndex: 0, explanationZh: '比较级用 أفعل 形式：أكبر = 更大；كبير 是原级。', translit: 'akbar', meaningZh: '更大' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的词：الطالبُ ___ يدرسُ في المكتبةِ مجتهدٌ.（在图书馆学习的那个学生很努力）', promptAr: 'الطالبُ ___ يدرسُ في المكتبةِ مجتهدٌ.', options: ['الذي', 'التي', 'هذا', 'هو'], answerIndex: 0, explanationZh: '阳性单数关系代词是 الذي；التي 用于阴性。', translit: 'aṭ-ṭālibu alladhī yadrusu fī al-maktabati mujtahidun', meaningZh: '在图书馆学习的那个学生很努力。' },
    { section: 'vocab_grammar', type: 'correction', promptZh: '改错：句子「ذهبتُ إلى الجامعةَ」错在哪里？写出正确的句子。', promptAr: 'ذهبتُ إلى الجامعةَ.', answerText: 'ذهبت إلى الجامعة', acceptedAnswers: ['ذهبت إلى الجامعة', 'ذهبتُ إلى الجامعةِ'], explanationZh: '介词 إلى 后面的名词用属格（ـِ）：إلى الجامعةِ，不能用宾格 ـَ。', translit: 'dhahabtu ilā al-jāmiʿati', meaningZh: '我去了大学。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「سوفَ أدرسُ」表示什么时态？', promptAr: 'سوفَ أدرسُ', options: ['将来时', '过去时', '现在时', '命令式'], answerIndex: 0, explanationZh: 'سوف + 现在时 = 将来时。', translit: 'sawfa adrusu', meaningZh: '我将学习。' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：كانَ الدرسُ ___ .（课很难，填「难的」阳性）', promptAr: 'كانَ الدرسُ ___ .', answerText: 'صعبًا', acceptedAnswers: ['صعبا', 'صعبًا', 'صعب'], explanationZh: 'كان 的表语用宾格：كان الدرسُ صعبًا。', translit: 'kāna ad-darsu ṣaʿban', meaningZh: '课很难。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出「图书馆」的正确拼写。', options: ['مكتبة', 'مكتبه', 'مكتبا', 'مكتبت'], answerIndex: 0, explanationZh: 'مكتبة 以 ة 结尾，拼写为 مكتبة。', translit: 'maktaba', meaningZh: '图书馆' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的动词形式：نحنُ ___ العربيةَ كلَّ يومٍ.', promptAr: 'نحنُ ___ العربيةَ كلَّ يومٍ.', options: ['ندرسُ', 'يدرسُ', 'تدرسُ', 'أدرسُ'], answerIndex: 0, explanationZh: 'نحن（我们）配 نـ 前缀：ندرس。', translit: 'naḥnu nadrusu al-ʿarabiyyata kulla yawmin', meaningZh: '我们每天学阿拉伯语。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「إذا درستَ نجحتَ」中 إذا 表示？', promptAr: 'إذا درستَ نجحتَ', options: ['条件（如果）', '时间（当）', '原因（因为）', '目的（为了）'], answerIndex: 0, explanationZh: 'إذا 是条件连词：如果你学习，你就会成功。', translit: 'idhā darasta najaḥta', meaningZh: '如果你学习，你就会成功。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出破碎复数：مدينة（城市）的复数是？', options: ['مُدُن', 'مدينات', 'مدائنَ', 'مَدَن'], answerIndex: 0, explanationZh: 'مدينة 的常用复数是 مُدُن。', translit: 'madīna → mudun', meaningZh: '城市 → 城市（复数）' },
    // —— 写作 ——
    { section: 'writing', type: 'translation', promptZh: '把句子译成阿拉伯语：我昨天去了市场，买了一本书。', answerText: 'ذهبت أمس إلى السوق واشتريت كتابا', acceptedAnswers: ['ذهبت أمس إلى السوق واشتريت كتابا', 'ذهبتُ أمسِ إلى السوقِ واشتريتُ كتابًا'], rubricZh: '要点：① 过去时 ذهبت/اشتريت；② أمس 放在动词后；③ إلى السوق 介词+属格；④ كتابًا 宾格不定指。', explanationZh: '参考：ذهبتُ أمسِ إلى السوقِ واشتريتُ كتابًا。', translit: 'dhahabtu amsi ilā as-sūqi wa-shtaraytu kitāban', meaningZh: '我昨天去了市场，买了一本书。' },
    { section: 'writing', type: 'essay', promptZh: '用阿拉伯语写一段话（5–6 句）：介绍你的一天（起床、上课、晚上做什么），至少用一个过去时和一个将来时。', rubricZh: '要点：① 时间顺序清楚（في الصباح/ثم/في المساء）；② 过去时与将来时各至少一个且变位正确；③ 词汇与日常作息相关；④ 词距规范、句子完整。', explanationZh: '参考：أستيقظ في الساعة السادسة. أتناول الفطور ثم أذهب إلى الجامعة. درستُ أمسِ في المكتبةِ. في المساء أقرأ كتابًا. غدًا سأزورُ صديقي.', translit: 'astayqiẓu fī as-sāʿati as-sādisati. atanāwalu al-fuṭūra thumma adhhabu ilā al-jāmiʿati. darastu amsi fī al-maktabati. fī al-masāʾi aqraʾu kitāban. ghadan sa-azūru ṣadīqī.', meaningZh: '我六点起床，吃早餐然后去大学。昨天我在图书馆学习。晚上我读书。明天我要去看朋友。' },
    { section: 'writing', type: 'translation', promptZh: '把句子译成中文：سأزورُ البتراءَ في الأسبوعِ القادمِ.', promptAr: 'سأزورُ البتراءَ في الأسبوعِ القادمِ.', answerText: '我下周将参观佩特拉', acceptedAnswers: ['我下周将参观佩特拉', '我下个星期要去佩特拉', '我下周去佩特拉'], rubricZh: '要点：① سـ + 现在时表将来；② البتراء = 佩特拉；③ الأسبوع القادم = 下周。', explanationZh: '参考译文：我下周将参观佩特拉。', translit: 'sa-azūru al-Batrāʾa fī al-usbūʿi al-qādimi', meaningZh: '我下周将参观佩特拉。' },
  ],
  advanced: [
    // —— 听力 ——
    { section: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioTextAr: 'لم يكنِ الطالبُ مستعدًّا للامتحانِ، فلم ينجحْ.', options: ['学生没准备好考试，所以没通过', '学生准备充分，通过了考试', '考试取消了', '学生没有参加考试'], answerIndex: 0, explanationZh: 'لم يكن مستعدًّا = 没有准备好（لم + 切格）；فلم ينجح = 于是没成功。', translit: 'lam yakun aṭ-ṭālibu mustaʿiddan li-l-imtiḥāni, fa-lam yanjaḥ', meaningZh: '学生没为考试做好准备，于是没有通过。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，说话人希望什么？', audioTextAr: 'أريدُ أن أتعلّمَ العربيةَ لأعملَ في الترجمةِ.', options: ['学阿拉伯语做翻译工作', '去阿拉伯国家旅游', '教阿拉伯语', '写阿拉伯语小说'], answerIndex: 0, explanationZh: 'أن + 虚拟式表目的；لأعمل = 为了工作；الترجمة = 翻译。', translit: 'urīdu an ataʿallama al-ʿarabiyyata li-aʿmala fī at-tarjama', meaningZh: '我想学阿拉伯语，以便从事翻译工作。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioTextAr: 'بُنيَ هذا المسجدُ قبلَ مئتَي عامٍ.', options: ['这座清真寺是两百年前建的', '这座清真寺刚建成', '这座清真寺有一千年历史', '这座清真寺正在修建'], answerIndex: 0, explanationZh: 'بُنيَ 是被动语态「被建造」；قبل مئتي عام = 两百年前。', translit: 'buniya hādhā al-masjidu qabla miʾatay ʿāmin', meaningZh: '这座清真寺是两百年前建的。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，他走的时候什么状态？', audioTextAr: 'خرجَ من البيتِ مسرعًا وهو يحملُ حقيبتَهُ.', options: ['匆忙地提着包出门', '慢慢地散步出门', '空手出门', '开车出门'], answerIndex: 0, explanationZh: 'مسرعًا 是 حال（状态状语，宾格）：匆忙地；وهو يحمل حقيبته = 提着他的包。', translit: 'kharaja min al-bayti musriʿan wa-huwa yaḥmilu ḥaqībatahu', meaningZh: '他匆忙地提着包离开了家。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，选出正确的理解。', audioTextAr: 'كلّما قرأتُ أكثرَ فهمتُ اللغةَ أفضلَ.', options: ['读得越多，理解越好', '读得越少越好', '他不喜欢阅读', '他读得很快'], answerIndex: 0, explanationZh: 'كلّما...（越……越……）结构；أفضل = 更好。', translit: 'kullamā qaraʾtu akthara fahimtu al-lughata afḍala', meaningZh: '我读得越多，对语言理解得越好。' },
    { section: 'listening', type: 'choice', promptZh: '听录音，会议推迟到什么时候？', audioTextAr: 'أُجِّلَ الاجتماعُ إلى يومِ الخميسِ القادمِ.', options: ['下周四', '明天', '下周一', '下个月'], answerIndex: 0, explanationZh: 'أُجِّلَ = 被推迟（被动）；يوم الخميس القادم = 下周四。', translit: 'ujjila al-ijtimāʿu ilā yawmi al-khamīsi al-qādimi', meaningZh: '会议被推迟到下周四。' },
    // —— 阅读 ——
    { section: 'reading', type: 'choice', promptZh: '读短文：佩特拉为什么重要？', passageAr: 'تُعدُّ البتراءُ من أهمِّ المدنِ الأثريةِ في العالمِ. بناها الأنباطُ قبلَ أكثرَ من ألفي عامٍ، وكانتْ مركزًا تجاريًّا مهمًّا بينَ الشرقِ والغربِ. يزورُها اليومَ آلافُ السيّاحِ كلَّ عامٍ.', passageTranslit: 'tuʿaddu al-Batrāʾu min ahammi al-muduni al-athariyyati fī al-ʿālami. banāhā al-Anbāṭu qabla akthara min alfay ʿāmin, wa-kānat markazan tijāriyyan muhimmam bayna ash-sharqi wa-l-gharbi. yazūruhā al-yawma ālāfu as-suyyāḥi kulla ʿāmin.', passageZh: '佩特拉被认为是世界上最重要的古城之一。纳巴泰人在两千多年前建造了它，它曾是东西方之间重要的贸易中心。今天每年有数千名游客参观它。', options: ['曾是东西方贸易中心', '是现代首都', '有最大的港口', '是宗教中心'], answerIndex: 0, explanationZh: 'كانت مركزًا تجاريًّا مهمًّا بين الشرق والغرب = 它曾是东西方之间重要的贸易中心。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：佩特拉是罗马人建造的。', passageAr: 'تُعدُّ البتراءُ من أهمِّ المدنِ الأثريةِ في العالمِ. بناها الأنباطُ قبلَ أكثرَ من ألفي عامٍ، وكانتْ مركزًا تجاريًّا مهمًّا بينَ الشرقِ والغربِ. يزورُها اليومَ آلافُ السيّاحِ كلَّ عامٍ.', passageTranslit: 'tuʿaddu al-Batrāʾu min ahammi al-muduni al-athariyyati fī al-ʿālami. banāhā al-Anbāṭu qabla akthara min alfay ʿāmin, wa-kānat markazan tijāriyyan muhimmam bayna ash-sharqi wa-l-gharbi. yazūruhā al-yawma ālāfu as-suyyāḥi kulla ʿāmin.', passageZh: '佩特拉被认为是世界上最重要的古城之一。纳巴泰人在两千多年前建造了它，它曾是东西方之间重要的贸易中心。今天每年有数千名游客参观它。', options: ['对', '错'], answerIndex: 1, explanationZh: 'بناها الأنباط = 纳巴泰人建造了它，不是罗马人。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：作者认为学语言最重要的是什么？', passageAr: 'يرى كثيرٌ من المعلّمينَ أنَّ الممارسةَ اليوميةَ أهمُّ من حفظِ القواعدِ وحدَها. فالطالبُ الذي يتحدّثُ كلَّ يومٍ يتقدّمُ أسرعَ ممن يقرأُ الكتبَ فقط، لأنَّ اللغةَ مهارةٌ تُكتسبُ بالاستعمالِ لا بالحفظِ.', passageTranslit: 'yarā kathīrun min al-muʿallimīna anna al-mumārasata al-yawmiyyata ahamma min ḥifẓi al-qawāʿidi waḥdahā. fa-ṭ-ṭālibu alladhī yataḥaddathu kulla yawmin yataqaddamu asraʿa mimman yaqraʾu al-kutuba faqaṭ, li-anna al-lughata mahāratun tuktasabu bi-l-istiʿmāli lā bi-l-ḥifẓi.', passageZh: '许多教师认为，每日练习比单纯背语法规则更重要。每天开口说的学生比只读书的学生进步更快，因为语言是靠使用获得的技能，不是靠背诵。', options: ['每天练习使用', '背语法规则', '多读书', '听录音'], answerIndex: 0, explanationZh: 'الممارسة اليومية أهمّ من حفظ القواعد = 每日练习比背规则更重要。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：「تُكتسبُ بالاستعمالِ」的意思是？', passageAr: 'يرى كثيرٌ من المعلّمينَ أنَّ الممارسةَ اليوميةَ أهمُّ من حفظِ القواعدِ وحدَها. فالطالبُ الذي يتحدّثُ كلَّ يومٍ يتقدّمُ أسرعَ ممن يقرأُ الكتبَ فقط، لأنَّ اللغةَ مهارةٌ تُكتسبُ بالاستعمالِ لا بالحفظِ.', passageTranslit: 'yarā kathīrun min al-muʿallimīna anna al-mumārasata al-yawmiyyata ahamma min ḥifẓi al-qawāʿidi waḥdahā. fa-ṭ-ṭālibu alladhī yataḥaddathu kulla yawmin yataqaddamu asraʿa mimman yaqraʾu al-kutuba faqaṭ, li-anna al-lughata mahāratun tuktasabu bi-l-istiʿmāli lā bi-l-ḥifẓi.', passageZh: '许多教师认为，每日练习比单纯背语法规则更重要。每天开口说的学生比只读书的学生进步更快，因为语言是靠使用获得的技能，不是靠背诵。', options: ['靠使用获得', '靠背诵获得', '天生就会', '靠考试获得'], answerIndex: 0, explanationZh: 'تُكتسب = 被获得（被动）；بالاستعمال = 通过使用。' },
    { section: 'reading', type: 'true_false', promptZh: '读短文，判断对错：只读书的学生进步最快。', passageAr: 'يرى كثيرٌ من المعلّمينَ أنَّ الممارسةَ اليوميةَ أهمُّ من حفظِ القواعدِ وحدَها. فالطالبُ الذي يتحدّثُ كلَّ يومٍ يتقدّمُ أسرعَ ممن يقرأُ الكتبَ فقط، لأنَّ اللغةَ مهارةٌ تُكتسبُ بالاستعمالِ لا بالحفظِ.', passageTranslit: 'yarā kathīrun min al-muʿallimīna anna al-mumārasata al-yawmiyyata ahamma min ḥifẓi al-qawāʿidi waḥdahā. fa-ṭ-ṭālibu alladhī yataḥaddathu kulla yawmin yataqaddamu asraʿa mimman yaqraʾu al-kutuba faqaṭ, li-anna al-lughata mahāratun tuktasabu bi-l-istiʿmāli lā bi-l-ḥifẓi.', passageZh: '许多教师认为，每日练习比单纯背语法规则更重要。每天开口说的学生比只读书的学生进步更快，因为语言是靠使用获得的技能，不是靠背诵。', options: ['对', '错'], answerIndex: 1, explanationZh: '文中说每天开口的学生进步更快（أسرع ممن يقرأ الكتب فقط）。' },
    { section: 'reading', type: 'choice', promptZh: '读短文：佩特拉建于多久以前？', passageAr: 'تُعدُّ البتراءُ من أهمِّ المدنِ الأثريةِ في العالمِ. بناها الأنباطُ قبلَ أكثرَ من ألفي عامٍ، وكانتْ مركزًا تجاريًّا مهمًّا بينَ الشرقِ والغربِ. يزورُها اليومَ آلافُ السيّاحِ كلَّ عامٍ.', passageTranslit: 'tuʿaddu al-Batrāʾu min ahammi al-muduni al-athariyyati fī al-ʿālami. banāhā al-Anbāṭu qabla akthara min alfay ʿāmin, wa-kānat markazan tijāriyyan muhimmam bayna ash-sharqi wa-l-gharbi. yazūruhā al-yawma ālāfu as-suyyāḥi kulla ʿāmin.', passageZh: '佩特拉被认为是世界上最重要的古城之一。纳巴泰人在两千多年前建造了它，它曾是东西方之间重要的贸易中心。今天每年有数千名游客参观它。', options: ['两千多年前', '一千年前', '五百年前', '一百年前'], answerIndex: 0, explanationZh: 'قبل أكثر من ألفي عام = 两千多年前。' },
    // —— 词汇与语法 ——
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的动词形式：أريدُ أن ___ إلى السوقِ.', promptAr: 'أريدُ أن ___ إلى السوقِ.', options: ['أذهبَ', 'أذهبُ', 'ذهبتُ', 'اذهبْ'], answerIndex: 0, explanationZh: 'أن 后面用虚拟式（宾格词尾 ـَ）：أن أذهبَ。', translit: 'urīdu an adhhaba ilā as-sūqi', meaningZh: '我想去市场。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的动词形式：لم ___ الطالبُ الدرسَ أمسِ.', promptAr: 'لم ___ الطالبُ الدرسَ أمسِ.', options: ['يكتبْ', 'يكتبُ', 'كتبَ', 'سيكتبُ'], answerIndex: 0, explanationZh: 'لم + 切格（词尾静音）：لم يكتبْ，表过去否定。', translit: 'lam yaktub aṭ-ṭālibu ad-darsa amsi', meaningZh: '学生昨天没写功课。' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：كُتبَ الدرسُ على ___.（课被写在黑板上，填「黑板」）', promptAr: 'كُتبَ الدرسُ على ___.', answerText: 'السبورة', acceptedAnswers: ['السبورة', 'السبورةِ'], explanationZh: 'كُتبَ 是被动语态；السبورة = 黑板。', translit: 'kutiba ad-darsu ʿalā as-sabbūrati', meaningZh: '课被写在黑板上。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出主动分词：「كاتب」的意思是？', promptAr: 'كاتب', options: ['写的人/作家', '被写的', '书', '图书馆'], answerIndex: 0, explanationZh: 'فاعل 形式是主动分词：كاتب = 书写者、作家。', translit: 'kātib', meaningZh: '作家' },
    { section: 'vocab_grammar', type: 'correction', promptZh: '改错：句子「لن أذهبُ غدًا」错在哪里？写出正确的句子。', promptAr: 'لن أذهبُ غدًا.', answerText: 'لن أذهب غدا', acceptedAnswers: ['لن أذهب غدا', 'لن أذهبَ غدًا'], explanationZh: 'لن 后面用虚拟式：لن أذهبَ（词尾 ـَ），不能用直陈式 ـُ。', translit: 'lan adhhaba ghadan', meaningZh: '我明天不会去。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的词：جاءَ الطالبُ ___ .（学生高兴地来了，填状态状语）', promptAr: 'جاءَ الطالبُ ___ .', options: ['مسرورًا', 'مسرورٌ', 'مسرورٍ', 'المسرور'], answerIndex: 0, explanationZh: 'حال（状态状语）用宾格不定指：مسرورًا。', translit: 'jāʾa aṭ-ṭālibu masrūran', meaningZh: '学生高兴地来了。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「اشتريتُ كيلو ___」中填哪个词表示「一公斤苹果」？', promptAr: 'اشتريتُ كيلو ___', options: ['تفاحًا', 'تفاحٌ', 'تفاحٍ', 'التفاح'], answerIndex: 0, explanationZh: 'تمييز（计量说明）用宾格：كيلو تفاحًا。', translit: 'ishtaraytu kīlū tuffāḥan', meaningZh: '我买了一公斤苹果。' },
    { section: 'vocab_grammar', type: 'fill', promptZh: '填空：إنَّ اللغةَ العربيةَ ___ .（阿拉伯语很难，填「难的」宾格形式）', promptAr: 'إنَّ اللغةَ العربيةَ ___ .', answerText: 'صعبةٌ', acceptedAnswers: ['صعبة', 'صعبةٌ'], explanationZh: 'إنّ 的主语用宾格（اللغةَ），表语用主格：صعبةٌ。', translit: 'inna al-lughata al-ʿarabiyyata ṣaʿbatun', meaningZh: '阿拉伯语确实很难。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出被动语态：كُسِرَ الزجاجُ 的意思是？', promptAr: 'كُسِرَ الزجاجُ', options: ['玻璃被打碎了', '他打碎了玻璃', '玻璃很结实', '他买了玻璃'], answerIndex: 0, explanationZh: 'كُسِرَ 是被动：玻璃被打碎了。', translit: 'kusira az-zujāju', meaningZh: '玻璃被打碎了。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的关系代词：الكتبُ ___ قرأتُها مفيدةٌ.', promptAr: 'الكتبُ ___ قرأتُها مفيدةٌ.', options: ['التي', 'الذي', 'الذين', 'هذا'], answerIndex: 0, explanationZh: '非人复数按阴性单数处理，关系代词用 التي。', translit: 'al-kutubu allatī qaraʾtuhā mufīdatun', meaningZh: '我读过的那些书很有用。' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '「على الرغمِ من」的意思是？', promptAr: 'على الرغمِ من', options: ['尽管', '因为', '为了', '除了'], answerIndex: 0, explanationZh: 'على الرغم من = 尽管。', translit: 'ʿalā ar-raghmi min', meaningZh: '尽管' },
    { section: 'vocab_grammar', type: 'choice', promptZh: '选出正确的动词形式：هم ___ في المكتبةِ الآنَ.', promptAr: 'هم ___ في المكتبةِ الآنَ.', options: ['يدرسونَ', 'يدرسُ', 'يدرسانِ', 'ندرسُ'], answerIndex: 0, explanationZh: 'هم（他们）阳性复数：يدرسون。', translit: 'hum yadrusūna fī al-maktabati al-āna', meaningZh: '他们现在在图书馆学习。' },
    // —— 写作 ——
    { section: 'writing', type: 'translation', promptZh: '把句子译成阿拉伯语：尽管阿拉伯语很难，我还是每天练习。', answerText: 'على الرغم من أن العربية صعبة أتمرن كل يوم', acceptedAnswers: ['على الرغم من أن العربية صعبة أتمرن كل يوم', 'على الرغمِ من أنَّ العربيةَ صعبةٌ أتمرّنُ كلَّ يومٍ'], rubricZh: '要点：① على الرغم من أن + 名词宾格；② 形容词表语主格；③ 「每天」كل يوم；④ 动词人称正确。', explanationZh: '参考：على الرغمِ من أنَّ العربيةَ صعبةٌ، أتمرّنُ كلَّ يومٍ。', translit: 'ʿalā ar-raghmi min anna al-ʿarabiyyata ṣaʿbatun, atamarranu kulla yawmin', meaningZh: '尽管阿拉伯语很难，我还是每天练习。' },
    { section: 'writing', type: 'essay', promptZh: '用阿拉伯语写一段话（6–8 句）：为什么你学阿拉伯语？至少用一次 أن + 虚拟式、一次被动语态、一次比较级。', rubricZh: '要点：① 观点明确、理由具体；② أن + 虚拟式正确；③ 被动语态一处正确；④ 比较级一处正确；⑤ 连接词自然（لأنّ/لذلك/أيضًا）；⑥ 词距规范。', explanationZh: '参考：أتعلم العربية لأنني أحب ثقافتها. أريد أن أعمل مترجمًا في المستقبل. تُدرَّس العربية في جامعات كثيرة. كلما تمرنت أكثر أصبحت أفضل. لذلك أدرس كل يوم.', translit: 'ataʿallamu al-ʿarabiyyata li-annanī uḥibbu thaqāfatahā. urīdu an aʿmala mutarjiman fī al-mustaqbali. tudarrasu al-ʿarabiyyatu fī jāmiʿātin kathīratin. kullamā tamarrantu akthara aṣbaḥtu afḍala. li-dhālika adrusu kulla yawmin.', meaningZh: '我学阿拉伯语因为我喜欢它的文化。我想将来做翻译。阿拉伯语在许多大学被教授。我练得越多就越好。所以我每天学习。' },
    { section: 'writing', type: 'translation', promptZh: '把句子译成中文：لم أستطعِ الحضورَ لأنني كنتُ مريضًا.', promptAr: 'لم أستطعِ الحضورَ لأنني كنتُ مريضًا.', answerText: '我没能出席，因为我病了', acceptedAnswers: ['我没能出席，因为我病了', '我不能来，因为我生病了', '我没能来，因为我病了'], rubricZh: '要点：① لم + 切格表过去否定「没能」；② الحضور = 出席；③ لأنني كنت مريضًا = 因为我病了。', explanationZh: '参考译文：我没能出席，因为我病了。', translit: 'lam astaṭiʿi al-ḥuḍūra li-annanī kuntu marīḍan', meaningZh: '我没能出席，因为我病了。' },
  ],
};

/* ------------------------------------------------------------------ */
/* 组卷：题库随机 + AI 生成（校验不过降级题库）                        */
/* ------------------------------------------------------------------ */

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

/**
 * 打乱一道选择题的选项顺序并重映射 answerIndex（与 placement.ts 同做法）。
 * 内置题库与 AI 生成题的正确答案大多在首位，不打乱时全选 A 即可高分（审查 #9）；
 * 组卷出口统一打乱，判分仍按重映射后的 answerIndex 走，错题本存的也是打乱后的题。
 */
export function shuffleQuestionOptions<T extends { options?: string[]; answerIndex?: number }>(q: T): T {
  if (!Array.isArray(q.options) || q.options.length < 2 || !Number.isInteger(q.answerIndex)) return q;
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...q,
    options: order.map((i) => q.options![i]),
    answerIndex: order.indexOf(q.answerIndex!),
  };
}

const ARABIC_RE = /[\u0600-\u06FF]/;

function normalizeArabicSpacing(text: string): string {
  return String(text || '')
    .replace(/\u0640/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 校验一道题是否可用（结构、选项、答案、阿拉伯语词距） */
export function validateExamQuestion(q: any): q is ExamQuestion {
  if (!q || typeof q !== 'object') return false;
  if (!['listening', 'reading', 'vocab_grammar', 'writing'].includes(q.section)) return false;
  if (!['choice', 'true_false', 'fill', 'correction', 'translation', 'essay'].includes(q.type)) return false;
  if (typeof q.promptZh !== 'string' || !q.promptZh.trim()) return false;
  if (typeof q.explanationZh !== 'string' || !q.explanationZh.trim()) return false;
  // 阿拉伯语字段：必须含阿拉伯字母，且不能整段无空格粘连
  for (const key of ['promptAr', 'passageAr', 'audioTextAr'] as const) {
    const v = q[key];
    if (v !== undefined) {
      if (typeof v !== 'string' || !ARABIC_RE.test(v)) return false;
      const cleaned = normalizeArabicSpacing(v);
      if (cleaned.length > 12 && !cleaned.includes(' ')) return false;
    }
  }
  if (q.section === 'listening' && !q.audioTextAr) return false;
  if (q.type === 'choice' || q.type === 'true_false') {
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 5) return false;
    if (q.options.some((o: any) => typeof o !== 'string' || !o.trim())) return false;
    if (new Set(q.options).size !== q.options.length) return false;
    if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= q.options.length) return false;
  }
  if (q.type === 'fill' || q.type === 'correction' || q.type === 'translation') {
    if (typeof q.answerText !== 'string' || !q.answerText.trim()) return false;
  }
  if (q.type === 'essay' && (typeof q.rubricZh !== 'string' || !q.rubricZh.trim())) return false;
  return true;
}

function pickFromBank(level: ExamLevel): ExamQuestion[] {
  const pool = BANK[level] || BANK.beginner;
  const questions: ExamQuestion[] = [];
  for (const plan of SECTION_PLAN) {
    const sectionPool = shuffle(pool.filter((q) => q.section === plan.section));
    const picked = sectionPool.slice(0, plan.count);
    picked.forEach((q, idx) => {
      const points = plan.section === 'writing' ? (WRITING_POINTS[idx] ?? 10) : plan.pointsEach;
      questions.push({ ...q, id: newId('q'), points });
    });
  }
  return questions;
}

const LEVEL_SYLLABUS: Record<ExamLevel, string> = {
  beginner: '大学一年级阿拉伯语：字母与发音、人称代词、现在时基本动词变位、定冠词 ال、阴阳性、简单复数、数字、常用介词（في/على/إلى/من）、疑问词、日常词汇（家庭/学校/食物/天气）。',
  intermediate: '大学二年级阿拉伯语：过去时与将来时（سـ/سوف）、双数、破碎复数、إضافة 所有格、كان 句、比较级 أفعل、关系代词 الذي/التي、条件句 إذا、动词派生式入门、时间表达。',
  advanced: '高级阿拉伯语：虚拟式（أن/لن）与切格（لم）、被动语态、主动/被动分词、حال 状态状语、تمييز、إنّ 句、كلّما 结构、让步 على الرغم من、较长阅读与议论写作。',
};

async function generateWithAi(level: ExamLevel): Promise<ExamQuestion[] | null> {
  const prompt = [
    '你是大学阿拉伯语课程的出题老师。请按下面的课程大纲原创一套阿拉伯语模拟考试题，输出严格 JSON，不要输出任何解释文字。',
    `大纲：${LEVEL_SYLLABUS[level]}`,
    '题量与结构：listening 4 道 choice（每道含 audioTextAr 一句阿拉伯语朗读文本，题干中文，选项中文 4 个）；reading 5 道（同一篇 passageAr 短文 4-6 句，含 passageTranslit 转写与 passageZh 中文译文，题目 choice 或 true_false）；vocab_grammar 10 道（choice 7、fill 2、correction 1）；writing 2 道（translation 1、essay 1，含 rubricZh 评分要点）。',
    'JSON 结构：{"questions":[{"section":"listening|reading|vocab_grammar|writing","type":"choice|true_false|fill|correction|translation|essay","promptZh":"中文题干","promptAr":"阿拉伯语题干(可选)","passageAr":"短文(阅读题)","passageTranslit":"转写","passageZh":"短文中文","audioTextAr":"朗读文本(听力题)","options":["选项"],"answerIndex":0,"answerText":"填空/翻译参考答案","acceptedAnswers":["可接受写法"],"rubricZh":"写作评分要点","explanationZh":"中文解析","translit":"转写(小写+长音符号 ā ī ū)","meaningZh":"中文意思"}]}',
    '铁律：阿拉伯语必须是现代标准阿拉伯语、词与词之间有正确空格、禁止粘连；转写统一小写加长音符号 ā ī ū；题目原创，不要照抄任何现成试卷；每道 choice 恰好 4 个选项且 answerIndex 在范围内；不要出现任何 AI 或模型的名字。',
  ].join('\n');
  try {
    const result = await Promise.race([
      aiGateway.generateContent(aiGateway.getChatModelId(), prompt, `你是 ONE AI 的出题模块，只输出 JSON。${CONFIDENTIALITY_LOCK_PROMPT}`, undefined, undefined, undefined, { mode: 'language-exam' }),
      // AI 出题最多等 15 秒，超时立即降级内置题库，不让用户在「正在出卷」干等
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 15000)),
    ]);
    if (!result?.success || !result.content) return null;
    const match = String(result.content).match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const rawList = Array.isArray(parsed?.questions) ? parsed.questions : [];
    const valid: ExamQuestion[] = [];
    for (const raw of rawList) {
      const q: any = { ...raw };
      for (const key of ['promptAr', 'passageAr', 'audioTextAr', 'answerText']) {
        if (typeof q[key] === 'string') q[key] = normalizeArabicSpacing(q[key]);
      }
      // 保密锁（2026-12-01）：题目字段交付前深层清洗
      if (validateExamQuestion(q)) valid.push(scrubStructuredStrings(q) as ExamQuestion);
    }
    // 必须凑够各部分最低题量才用 AI 卷，否则降级题库
    const counts: Record<string, number> = {};
    for (const q of valid) counts[q.section] = (counts[q.section] || 0) + 1;
    if ((counts.listening || 0) < 3 || (counts.reading || 0) < 3 || (counts.vocab_grammar || 0) < 6 || (counts.writing || 0) < 1) return null;
    const questions: ExamQuestion[] = [];
    for (const plan of SECTION_PLAN) {
      const picked = shuffle(valid.filter((q) => q.section === plan.section)).slice(0, plan.count);
      picked.forEach((q, idx) => {
        const points = plan.section === 'writing' ? (WRITING_POINTS[idx] ?? 10) : plan.pointsEach;
        questions.push({ ...q, id: newId('q'), points });
      });
    }
    return questions.length >= 12 ? questions : null;
  } catch {
    return null;
  }
}

/** AI 卷题量不足时用题库补齐到整卷结构（听力4/阅读5/词汇10/写作2，满分100），保证每张卷都是完整卷 */
function topUpFromBank(aiQuestions: ExamQuestion[], level: ExamLevel): ExamQuestion[] {
  const bank = pickFromBank(level);
  const result = [...aiQuestions];
  for (const plan of SECTION_PLAN) {
    const have = result.filter((q) => q.section === plan.section).length;
    if (have >= plan.count) continue;
    const fillers = bank.filter((q) => q.section === plan.section).slice(0, plan.count - have);
    for (const f of fillers) {
      const idx = result.filter((q) => q.section === plan.section).length;
      const points = plan.section === 'writing' ? (WRITING_POINTS[idx] ?? 10) : plan.pointsEach;
      result.push({ ...f, id: newId('q'), points });
    }
  }
  // 按 SECTION_PLAN 顺序排好，写作题分值按位置重排（10/15）
  const ordered: ExamQuestion[] = [];
  for (const plan of SECTION_PLAN) {
    const sectionQs = result.filter((q) => q.section === plan.section).slice(0, plan.count);
    sectionQs.forEach((q, idx) => {
      const points = plan.section === 'writing' ? (WRITING_POINTS[idx] ?? 10) : plan.pointsEach;
      ordered.push({ ...q, points });
    });
  }
  return ordered;
}

export async function buildExamPaper(language: ExamLanguage, level: ExamLevel): Promise<ExamPaper> {
  const aiQuestions = await generateWithAi(level);
  // AI 卷题量不足时用题库补齐到整卷（满分100），补过记 'mixed'
  const toppedUp = aiQuestions ? topUpFromBank(aiQuestions, level) : null;
  // 组卷出口统一打乱每道选择题的选项并重映射答案（题库/AI 卷都覆盖，全选 A 不再高分）
  const questions = (toppedUp ?? pickFromBank(level)).map(shuffleQuestionOptions);
  return {
    id: newId('paper'),
    language,
    level,
    createdAt: Date.now(),
    timeLimitSec: LEVEL_TIME_LIMIT[level],
    totalPoints: questions.reduce((s, q) => s + q.points, 0),
    source: !aiQuestions ? 'bank' : toppedUp && toppedUp.length > aiQuestions.length ? 'mixed' : 'ai',
    questions,
  };
}

/* ------------------------------------------------------------------ */
/* 判分                                                               */
/* ------------------------------------------------------------------ */

export function normalizeAnswerText(text: string): string {
  return String(text || '')
    .replace(/[\u064B-\u0652\u0640]/g, '') // 去除元音符号与连字线
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[.,，。、؟?!！:：;；"“”'‘’()（）]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function textAnswerMatches(userAnswer: string, q: ExamQuestion): boolean {
  const candidates = [q.answerText || '', ...(q.acceptedAnswers || [])].filter(Boolean);
  const normUser = normalizeAnswerText(userAnswer);
  if (!normUser) return false;
  return candidates.some((c) => normalizeAnswerText(c) === normUser);
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** 近似答案：归一化后与任一参考答案编辑相似度 ≥0.8（差一两个字母） */
function textAnswerNearMiss(userAnswer: string, q: ExamQuestion): boolean {
  const candidates = [q.answerText || '', ...(q.acceptedAnswers || [])].filter(Boolean);
  const normUser = normalizeAnswerText(userAnswer);
  if (!normUser || normUser.length < 3) return false;
  return candidates.some((c) => {
    const normC = normalizeAnswerText(c);
    if (!normC) return false;
    const dist = editDistance(normUser, normC);
    const maxLen = Math.max(normUser.length, normC.length);
    // 短词差一个字母也算近似（4 字母词差 1 个相似度只有 0.75，不能一刀切）
    return (dist === 1 && maxLen <= 6) || 1 - dist / maxLen >= 0.8;
  });
}

async function gradeWritingWithAi(q: ExamQuestion, userAnswer: string): Promise<{ got: number; commentZh: string; correctedAr?: string }> {
  const prompt = [
    '你是大学阿拉伯语老师，批改一道写作题。只输出 JSON：{"score":0,"commentZh":"中文评语","correctedAr":"修改后的阿拉伯语(可选)"}',
    `满分：${q.points}。题目：${q.promptZh}${q.promptAr ? `（${q.promptAr}）` : ''}`,
    `评分要点：${q.rubricZh || q.explanationZh}`,
    `参考答案：${q.answerText || q.explanationZh}`,
    `学生作答：${userAnswer}`,
    '按要点给分：内容是否齐全、语法变位、词距规范。评语用中文，指出具体错误，不要出现任何 AI 或模型的名字。',
  ].join('\n');
  try {
    const result = await Promise.race([
      aiGateway.generateContent(aiGateway.getChatModelId(), prompt, `你是 ONE AI 的批改模块，只输出 JSON。${CONFIDENTIALITY_LOCK_PROMPT}`, undefined, undefined, undefined, { mode: 'language-exam-grade' }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 30000)),
    ]);
    if (result?.success && result.content) {
      const match = String(result.content).match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        const score = Math.max(0, Math.min(q.points, Math.round(Number(parsed.score) || 0)));
        return {
          got: score,
          // 保密锁（2026-12-01）：批改文本交付前过滤
          commentZh: filterConfidentialityLeak(String(parsed.commentZh || '').slice(0, 600) || '已按要点批改。').text,
          correctedAr: typeof parsed.correctedAr === 'string' ? filterConfidentialityLeak(normalizeArabicSpacing(parsed.correctedAr).slice(0, 800)).text : undefined,
        };
      }
    }
  } catch {}
  // 降级：按作答长度与是否含阿拉伯语估分，并如实说明
  const hasArabic = ARABIC_RE.test(userAnswer);
  const len = userAnswer.trim().length;
  const ratio = !hasArabic && q.type === 'essay' ? 0.1 : len >= 40 ? 0.6 : len >= 15 ? 0.4 : len > 0 ? 0.2 : 0;
  return {
    got: Math.round(q.points * ratio),
    commentZh: 'AI 批改暂时不可用，本题按作答完整度估分，建议对照参考答案自查。',
  };
}

export async function gradeExamPaper(
  paper: ExamPaper,
  answers: Record<string, string>,
): Promise<{ score: number; sectionScores: ExamRecord['sectionScores']; wrong: ExamRecord['wrong'] }> {
  const sectionScores: ExamRecord['sectionScores'] = {
    listening: { got: 0, max: 0 },
    reading: { got: 0, max: 0 },
    vocab_grammar: { got: 0, max: 0 },
    writing: { got: 0, max: 0 },
  };
  const wrong: ExamRecord['wrong'] = [];
  let score = 0;
  // 写作题 AI 批改并行跑（原来串行等两轮，交卷最长要等一分钟）
  const writingGrades = new Map<string, { got: number; commentZh?: string; correctedAr?: string }>();
  const writingQuestions = paper.questions.filter(
    (q) =>
      q.type === 'essay' ||
      (q.type === 'translation' && q.rubricZh && String(answers[q.id] ?? '').trim().length > 0 && !textAnswerMatches(String(answers[q.id] ?? ''), q))
  );
  await Promise.all(
    writingQuestions.map(async (q) => {
      writingGrades.set(q.id, await gradeWritingWithAi(q, String(answers[q.id] ?? '')));
    })
  );
  for (const q of paper.questions) {
    sectionScores[q.section].max += q.points;
    const userAnswer = String(answers[q.id] ?? '');
    let got = 0;
    let commentZh: string | undefined;
    let correctedAr: string | undefined;
    if (q.type === 'choice' || q.type === 'true_false') {
      got = Number(userAnswer) === q.answerIndex ? q.points : 0;
    } else if (writingGrades.has(q.id)) {
      const graded = writingGrades.get(q.id)!;
      got = graded.got;
      commentZh = graded.commentZh;
      correctedAr = graded.correctedAr;
    } else if (textAnswerMatches(userAnswer, q)) {
      got = q.points;
    } else if ((q.type === 'fill' || q.type === 'correction') && textAnswerNearMiss(userAnswer, q)) {
      // 填空/改错近似答案（差一两个字母）给半分，不一刀切零分
      got = Math.round(q.points / 2);
      commentZh = '答案接近标准写法（个别字母有出入），给半分。对照参考答案再看一眼。';
    }
    sectionScores[q.section].got += got;
    score += got;
    if (got < q.points) wrong.push({ question: q, userAnswer, got, commentZh, correctedAr });
  }
  return { score, sectionScores, wrong };
}

/* ------------------------------------------------------------------ */
/* 成绩存储（按账号隔离，独立 JSON 文件，原子写）                        */
/* ------------------------------------------------------------------ */

const EXAM_DATA_FILE = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'), 'language_exams.json');
const MAX_RECORDS_PER_USER = 100;

function readRecords(): ExamRecord[] {
  try {
    const raw = fs.readFileSync(EXAM_DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.records) ? parsed.records : [];
  } catch {
    return [];
  }
}

function writeRecords(records: ExamRecord[]): void {
  fs.mkdirSync(path.dirname(EXAM_DATA_FILE), { recursive: true });
  const tmp = `${EXAM_DATA_FILE}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ records }, null, 2), 'utf-8');
  fs.renameSync(tmp, EXAM_DATA_FILE);
}

export function saveExamRecord(record: ExamRecord): void {
  const records = readRecords();
  records.unshift(record);
  const byUser = new Map<string, number>();
  const capped = records.filter((r) => {
    const n = (byUser.get(r.userId) || 0) + 1;
    byUser.set(r.userId, n);
    return n <= MAX_RECORDS_PER_USER;
  });
  writeRecords(capped);
}

export function listExamRecords(userId: string): ExamRecord[] {
  return readRecords().filter((r) => r.userId === userId);
}

/* ------------------------------------------------------------------ */
/* 路由                                                               */
/* ------------------------------------------------------------------ */

/** 在考试卷暂存：带归属账号，交卷时必须同账号（与 placement submitPlacement 同口径）。
 * 此前只按 paperId 取卷，任一登录账号拿到 paperId 即可交他人试卷并把成绩记到自己名下、
 * 同时把对方的卷消费掉；paperId 含时间戳+32 位随机，猜测窗口不可忽视。 */
const livePapers = new Map<string, { paper: ExamPaper; userId: string }>();

function prunePapers(): void {
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  for (const [id, entry] of livePapers) {
    if (entry.paper.createdAt < cutoff) livePapers.delete(id);
  }
  // 审查第 5 批④：条数硬上限兜底（超限淘汰最旧的试卷）
  const MAX_LIVE_PAPERS = 500;
  if (livePapers.size > MAX_LIVE_PAPERS) {
    const sorted = [...livePapers.entries()].sort((a, b) => a[1].paper.createdAt - b[1].paper.createdAt);
    for (const [id] of sorted.slice(0, livePapers.size - MAX_LIVE_PAPERS)) livePapers.delete(id);
  }
}

function publicQuestion(q: ExamQuestion) {
  const { answerIndex, answerText, acceptedAnswers, rubricZh, explanationZh, ...rest } = q as any;
  return rest;
}

export interface LanguageExamDeps {
  getSessionUser: (req: Request) => { id: string } | null | undefined;
  verifyMutationOrigin: (req: Request, res: Response) => boolean;
}

export function registerLanguageExamRoutes(app: Express, deps: LanguageExamDeps): void {
  // 2026-12-11 AI 全开放：考试生成与错题讲解对游客开放（免费、无需登录）。
  // 游客试卷按 guest:<ip> 暂存内存（不进成绩库、不留档）；登录用户口径不变。
  const examSubject = (req: any): { user: { id: string } | null | undefined; subject: string } => {
    const user = deps.getSessionUser(req);
    return { user, subject: user?.id ? `user:${user.id}` : `guest:${req.ip || 'unknown'}` };
  };

  app.post('/api/language-exam/generate', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const { subject } = examSubject(req);
    const language = req.body?.language === 'ar' ? 'ar' : null;
    const level: ExamLevel = ['beginner', 'intermediate', 'advanced'].includes(req.body?.level) ? req.body.level : 'beginner';
    if (!language) return res.status(400).json({ success: false, error: '目前只开阿拉伯语考试，其他语言即将推出。' });
    prunePapers();
    const paper = await buildExamPaper(language, level);
    livePapers.set(paper.id, { paper, userId: subject });
    return res.json({
      success: true,
      paper: {
        id: paper.id,
        language: paper.language,
        level: paper.level,
        timeLimitSec: paper.timeLimitSec,
        totalPoints: paper.totalPoints,
        source: paper.source,
        questions: paper.questions.map(publicQuestion),
      },
    });
  });

  app.post('/api/language-exam/submit', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    const { user, subject } = examSubject(req);
    const paperId = String(req.body?.paperId || '');
    const entry = livePapers.get(paperId);
    // 不属于当前主体（登录账号或同一游客 IP）的卷与过期卷同口径返回，不泄露试卷是否存在
    if (!entry || entry.userId !== subject) return res.status(404).json({ success: false, error: '试卷已过期，请重新生成一份。' });
    const paper = entry.paper;
    const answers = (req.body?.answers && typeof req.body.answers === 'object') ? req.body.answers : {};
    const durationSec = Math.max(0, Math.min(24 * 3600, Number(req.body?.durationSec || 0)));
    const graded = await gradeExamPaper(paper, answers);
    const record: ExamRecord = {
      id: newId('exam'),
      userId: subject,
      language: paper.language,
      level: paper.level,
      score: graded.score,
      total: paper.totalPoints,
      sectionScores: graded.sectionScores,
      durationSec,
      createdAt: Date.now(),
      wrong: graded.wrong,
    };
    // 游客交卷只出分、不保存成绩记录（不留档）；登录用户照常保存。
    if (user) saveExamRecord(record);
    livePapers.delete(paperId);
    return res.json({ success: true, record });
  });

  app.get('/api/language-exam/history', (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
    const records = listExamRecords(user.id).map(({ wrong, ...rest }) => ({ ...rest, wrongCount: wrong.length }));
    return res.json({ success: true, records });
  });

  app.get('/api/language-exam/wrong-book', (req, res) => {
    const user = deps.getSessionUser(req);
    if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
    const items = listExamRecords(user.id).flatMap((r) =>
      r.wrong.map((w) => ({ ...w, examId: r.id, level: r.level, createdAt: r.createdAt })),
    );
    return res.json({ success: true, items: items.slice(0, 200) });
  });

  app.post('/api/language-exam/explain', async (req, res) => {
    if (!deps.verifyMutationOrigin(req, res)) return;
    // 2026-12-11 AI 全开放：错题讲解对游客开放（免费、无需登录），纯 AI 生成、不写档。
    const q = req.body?.question;
    const userAnswer = String(req.body?.userAnswer || '').slice(0, 1000);
    if (!q || typeof q.promptZh !== 'string') return res.status(400).json({ success: false, error: '缺少题目。' });
    const prompt = [
      '你是大学阿拉伯语陪练老师，用中文给学生讲解一道错题。不要出现任何 AI 或模型的名字，自称 ONE AI。',
      `题目：${q.promptZh}${q.promptAr ? `\n阿拉伯语：${q.promptAr}` : ''}${q.passageAr ? `\n短文：${q.passageAr}` : ''}${q.audioTextAr ? `\n听力原文：${q.audioTextAr}` : ''}`,
      Array.isArray(q.options) ? `选项：${q.options.join(' / ')}` : '',
      `正确答案：${typeof q.answerIndex === 'number' && Array.isArray(q.options) ? q.options[q.answerIndex] : (q.answerText || '')}`,
      `学生作答：${userAnswer || '（未作答）'}`,
      `已有解析：${q.explanationZh || ''}`,
      '请讲清：① 这道题考什么知识点；② 为什么正确答案对、学生错在哪；③ 给一个同类例句（阿拉伯语+转写+中文）。控制在 300 字内。',
    ].filter(Boolean).join('\n');
    try {
      const result = await Promise.race([
        aiGateway.generateContent(aiGateway.getChatModelId(), prompt, `你是 ONE AI 的阿拉伯语陪练。${CONFIDENTIALITY_LOCK_PROMPT}`, undefined, undefined, undefined, { mode: 'language-exam-explain' }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 30000)),
      ]);
      if (result?.success && result.content) {
        return res.json({ success: true, explanation: filterConfidentialityLeak(String(result.content).trim().slice(0, 4000)).text });
      }
    } catch {}
    return res.json({ success: true, explanation: q.explanationZh || '这道题的解析暂时生成不了，先看正确答案和参考解析。' });
  });
}

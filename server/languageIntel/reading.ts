/**
 * ONE LANGUAGE INTELLIGENCE · 阅读训练（reading.ts）
 *
 * 分级短文生成（带理解题与生词表）、选词/选句分析（翻译/释义/语法三种模式）、
 * 阅读速度统计（字数/时长 → wpm，写入事件流水）。
 * 架构表里没有专门的阅读材料表：材料生成只返回内容 + 写事件流水，
 * 需要保存生词时走 vocabulary.ts 的 saveWord（前端/工具层衔接）。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { logStudyEvent } from './profile.ts';
import { aiUnavailable, callLanguageAiJson, invalidInput, type AiFail } from './aiJson.ts';

export type AnalyzeMode = 'translate' | 'explain' | 'grammar';

export interface ReadingQuestion {
  questionZh: string;
  options: string[];
  answerIndex: number;
  explanationZh: string;
}

export interface ReadingVocabItem {
  word: string;
  translit: string;
  meaningZh: string;
}

export interface GenerateReadingOk {
  ok: true;
  lang: SupportedStudyLang;
  level: string;
  topic: string;
  title: string;
  passage: string;
  translit: string;
  translationZh: string;
  vocabulary: ReadingVocabItem[];
  questions: ReadingQuestion[];
  /** 短文词数（服务端按空格分词统计，供前端算阅读速度的默认值） */
  wordCount: number;
}

export interface AnalyzeSelectionOk {
  ok: true;
  lang: SupportedStudyLang;
  text: string;
  mode: AnalyzeMode;
  translationZh: string;
  explanationZh: string;
  translit: string;
  grammarPoints: Array<{ point: string; explanationZh: string }>;
  vocabulary: ReadingVocabItem[];
  /** 阿拉伯语专用：MSA 与方言差异标注 */
  dialectNote: string;
}

export interface RecordReadingOk {
  ok: true;
  lang: SupportedStudyLang;
  wordCount: number;
  durationSec: number;
  /** 阅读速度：词/分钟（阿拉伯语按词计，与英文同口径；中文按字计） */
  wpm: number;
}

const VALID_LEVELS = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const ARABIC_RE = /[\u0600-\u06FF]/;

function normalizeArabicSpacing(text: string): string {
  return String(text || '')
    .replace(/\u0640/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 词数统计：空格分词语言按词数；中文按字数（无空格时整段按字符数） */
export function countWords(text: string, lang: SupportedStudyLang): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const spaced = clean.split(/\s+/).filter(Boolean);
  if (spaced.length > 1) return spaced.length;
  // 无空格（中文等）：按字符数计
  return Array.from(clean.replace(/\s+/g, '')).length;
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:reading] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

/**
 * 生成一篇分级阅读短文 + 理解题 + 生词表。
 * AI 失败诚实降级（阅读材料没有内置降级库，不编造短文）。
 */
export async function generateReadingMaterial(
  userId: string,
  lang: string,
  level: string,
  topic: string
): Promise<GenerateReadingOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanLevel = VALID_LEVELS.has(String(level || '').toUpperCase()) ? String(level).toUpperCase() : 'A2';
  const cleanTopic = String(topic || '').trim().slice(0, 120) || '日常生活';
  if (!userId) return invalidInput('未登录，不能生成阅读材料。');

  const meta = getLangMeta(targetLang);
  const lengthHint =
    cleanLevel === 'A1' || cleanLevel === 'A2'
      ? '80-130 words, short simple sentences'
      : cleanLevel === 'B1' || cleanLevel === 'B2'
        ? '150-230 words, varied sentences with connectors'
        : '240-320 words, richer vocabulary and complex sentences';
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) reading-material creator. Write an ORIGINAL graded passage at ONE internal level ${cleanLevel} (A1 easiest to C1 hardest; internal reference grading, not an official exam). Length: ${lengthHint}. Topic: ${cleanTopic}. Then create 3 comprehension questions (4 options each, exactly one correct) and a vocabulary list of 5-8 useful words from the passage.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: 'Short title in Chinese' },
      passage: { type: Type.STRING, description: 'The passage in target language, standard form, words separated by spaces' },
      translit: { type: Type.STRING, description: 'Full romanization of the passage: lowercase, ā ī ū; IPA only for short passages in English, else empty' },
      translationZh: { type: Type.STRING, description: 'Full Chinese translation of the passage' },
      vocabulary: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            translit: { type: Type.STRING },
            meaningZh: { type: Type.STRING },
          },
          required: ['word', 'translit', 'meaningZh'],
        },
      },
      questions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            questionZh: { type: Type.STRING, description: 'Comprehension question in Chinese' },
            options: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Exactly 4 options in Chinese' },
            answerIndex: { type: Type.INTEGER, description: 'Index of the correct option, 0-3' },
            explanationZh: { type: Type.STRING, description: 'Why this answer, in Chinese' },
          },
          required: ['questionZh', 'options', 'answerIndex', 'explanationZh'],
        },
      },
    },
    required: ['title', 'passage', 'translit', 'translationZh', 'vocabulary', 'questions'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Write a ${cleanLevel} ${meta.nameEn} reading passage about: ${cleanTopic}`,
    responseSchema: schema,
    timeoutMs: 30000,
    maxTokens: 2400,
  });
  const passage = normalizeArabicSpacing(String(result?.passage || ''));
  if (!result || !passage) return aiUnavailable();
  // 阿拉伯语校验：须含阿文字母且不能整段粘连
  if (targetLang === 'ar' && (!ARABIC_RE.test(passage) || (passage.length > 12 && !passage.includes(' ')))) {
    return aiUnavailable();
  }

  const questions: ReadingQuestion[] = Array.isArray(result.questions)
    ? result.questions
        .map((q: any) => ({
          questionZh: String(q?.questionZh || '').trim(),
          options: Array.isArray(q?.options) ? q.options.map((o: any) => String(o).trim()).filter(Boolean) : [],
          answerIndex: Number.isInteger(q?.answerIndex) ? Number(q.answerIndex) : -1,
          explanationZh: String(q?.explanationZh || '').trim(),
        }))
        .filter((q: any) => q.questionZh && q.options.length >= 2 && q.answerIndex >= 0 && q.answerIndex < q.options.length)
        .slice(0, 5)
    : [];
  const vocabulary: ReadingVocabItem[] = Array.isArray(result.vocabulary)
    ? result.vocabulary
        .map((v: any) => ({
          word: String(v?.word || '').trim(),
          translit: String(v?.translit || '').trim(),
          meaningZh: String(v?.meaningZh || '').trim(),
        }))
        .filter((v: any) => v.word && v.meaningZh)
        .slice(0, 10)
    : [];

  const out: GenerateReadingOk = {
    ok: true,
    lang: targetLang,
    level: cleanLevel,
    topic: cleanTopic,
    title: String(result.title || '阅读短文').trim(),
    passage,
    translit: String(result.translit || '').trim(),
    translationZh: String(result.translationZh || '').trim(),
    vocabulary,
    questions,
    wordCount: countWords(passage, targetLang),
  };

  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'reading_generate',
      summary: `生成阅读材料：${out.title}（${cleanLevel}，约 ${out.wordCount} 词，理解题 ${questions.length} 道）`,
    })
  );
  return out;
}

/**
 * 选词 / 选句分析：translate=以翻译为主；explain=释义讲解为主；grammar=语法拆解为主。
 * 三种模式返回同一结构，前端按 mode 决定展示重点。
 */
export async function analyzeSelection(
  userId: string,
  lang: string,
  text: string,
  mode: AnalyzeMode
): Promise<AnalyzeSelectionOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanText = String(text || '').trim().slice(0, 1500);
  const cleanMode: AnalyzeMode = mode === 'translate' || mode === 'grammar' ? mode : 'explain';
  if (!userId) return invalidInput('未登录，不能做选词分析。');
  if (!cleanText) return invalidInput('要分析的文本不能为空。');

  const meta = getLangMeta(targetLang);
  const modeInstruction =
    cleanMode === 'translate'
      ? 'Focus on an accurate, natural Chinese translation. Keep explanation short.'
      : cleanMode === 'grammar'
        ? 'Focus on grammar breakdown: sentence structure, verb forms, case/agreement, particles — point by point in Chinese.'
        : 'Focus on explaining meaning and usage in Chinese: what it means here, nuance, and how natives use it.';

  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) reading companion. The learner selected a word or sentence while reading. ${modeInstruction} Always give the Chinese translation. List useful vocabulary from the selection.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      translationZh: { type: Type.STRING, description: 'Accurate natural Chinese translation of the selection' },
      explanationZh: { type: Type.STRING, description: 'Explanation in Chinese according to the requested mode' },
      translit: { type: Type.STRING, description: 'Romanization: lowercase, ā ī ū; IPA for English' },
      grammarPoints: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            point: { type: Type.STRING, description: 'Grammar point name' },
            explanationZh: { type: Type.STRING, description: 'Explanation in Chinese' },
          },
          required: ['point', 'explanationZh'],
        },
      },
      vocabulary: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            word: { type: Type.STRING },
            translit: { type: Type.STRING },
            meaningZh: { type: Type.STRING },
          },
          required: ['word', 'translit', 'meaningZh'],
        },
      },
      dialectNote: {
        type: Type.STRING,
        description: 'For Arabic only: dialect vs MSA notes on this selection; empty string if not applicable',
      },
    },
    required: ['translationZh', 'explanationZh', 'translit', 'grammarPoints', 'vocabulary', 'dialectNote'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Selected ${meta.nameEn} text:\n${cleanText}`,
    responseSchema: schema,
    timeoutMs: 22000,
    maxTokens: 1600,
  });
  if (!result || !String(result.translationZh || '').trim()) return aiUnavailable();

  const out: AnalyzeSelectionOk = {
    ok: true,
    lang: targetLang,
    text: cleanText,
    mode: cleanMode,
    translationZh: String(result.translationZh).trim(),
    explanationZh: String(result.explanationZh || '').trim(),
    translit: String(result.translit || '').trim(),
    grammarPoints: Array.isArray(result.grammarPoints)
      ? result.grammarPoints
          .map((g: any) => ({ point: String(g?.point || '').trim(), explanationZh: String(g?.explanationZh || '').trim() }))
          .filter((g: any) => g.point)
          .slice(0, 6)
      : [],
    vocabulary: Array.isArray(result.vocabulary)
      ? result.vocabulary
          .map((v: any) => ({
            word: String(v?.word || '').trim(),
            translit: String(v?.translit || '').trim(),
            meaningZh: String(v?.meaningZh || '').trim(),
          }))
          .filter((v: any) => v.word && v.meaningZh)
          .slice(0, 8)
      : [],
    dialectNote: targetLang === 'ar' ? String(result.dialectNote || '').trim() : '',
  };

  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'reading_analyze',
      summary: `阅读选词分析（${cleanMode}）：${cleanText.slice(0, 40)}`,
    })
  );
  return out;
}

/**
 * 记录一次阅读速度：字数 / 时长 → wpm，写入事件流水（无专用表）。
 * wordCount 与 durationSec 由前端实测传入；服务端只做校验与换算，不编造速度。
 */
export async function recordReadingSession(
  userId: string,
  lang: string,
  input: { wordCount: number; durationSec: number; title?: string }
): Promise<RecordReadingOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const wordCount = Math.round(Number(input?.wordCount) || 0);
  const durationSec = Math.round(Number(input?.durationSec) || 0);
  if (!userId) return invalidInput('未登录，不能记录阅读速度。');
  if (wordCount <= 0) return invalidInput('阅读字数必须大于 0。');
  if (durationSec <= 0) return invalidInput('阅读时长必须大于 0 秒。');

  const wpm = Math.round(wordCount / (durationSec / 60));
  const title = String(input?.title || '').trim().slice(0, 120);
  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'reading_session',
      summary: `阅读速度：${title ? `《${title}》` : '阅读材料'} ${wordCount} 词 / ${durationSec} 秒 = ${wpm} wpm`,
    })
  );
  return { ok: true, lang: targetLang, wordCount, durationSec, wpm };
}

/**
 * ONE LANGUAGE INTELLIGENCE · AI 语言教师（teacher.ts）
 *
 * 职责：个性化讲解、句子纠错、例句生成。讲解前读取学习档案
 * （已掌握内容 / 弱点 / 常犯错误 / 内部分级），让讲解针对这个学员适配；
 * 纠错结果逐条写入错误日志（logError），供后续间隔复习与档案分析使用。
 *
 * 约定（A 路契约，见 architecture.md）：
 * - profile.ts 导出 getOrCreateProfile(userId, targetLang)、
 *   logError({...})、logStudyEvent({...})、updateSkillScores(userId, targetLang, partial)。
 * - 全部 AI 调用走 aiJson.callLanguageAiJson（免费额度 + 超时 + 诚实降级）。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getOrCreateProfile, logError, logStudyEvent } from './profile.ts';
import { aiUnavailable, callLanguageAiJson, invalidInput, type AiFail } from './aiJson.ts';

export type ExplainStyle = 'simple' | 'native' | 'target';

export interface TeacherExample {
  targetText: string;
  translit: string;
  translationZh: string;
  noteZh: string;
}

export interface ExplainConceptOk {
  ok: true;
  lang: SupportedStudyLang;
  topic: string;
  titleZh: string;
  explanationZh: string;
  keyPointsZh: string[];
  examples: TeacherExample[];
  commonMistakes: Array<{ wrong: string; correct: string; whyZh: string }>;
  practiceTipZh: string;
  /** 阿拉伯语专用：MSA 与方言差异标注；非阿语或无差异时为空字符串 */
  dialectNote: string;
}

export interface SentenceErrorItem {
  /** 原句中的错误片段 */
  span: string;
  /** 修正后的片段 */
  correctedSpan: string;
  /** 错误类别：grammar / spelling / vocabulary / word_order / agreement / other */
  category: string;
  explanationZh: string;
}

export interface CorrectSentenceOk {
  ok: true;
  lang: SupportedStudyLang;
  original: string;
  corrected: string;
  isCorrect: boolean;
  errors: SentenceErrorItem[];
  /** 更地道的说法（可选，与 corrected 区分：corrected 只改错，naturalVersion 给母语表达） */
  naturalVersion: string;
  translit: string;
  meaningZh: string;
  encouragementZh: string;
}

export interface GenerateExamplesOk {
  ok: true;
  lang: SupportedStudyLang;
  wordOrPattern: string;
  examples: TeacherExample[];
}

/** 防御式读取档案字段：兼容 A 路行对象 snake_case JSON 字符串与 camelCase 已解析对象两种形状 */
function readProfileContext(profile: any): {
  internalLevel: string;
  mastered: string[];
  weakPoints: string[];
  skillScores: Record<string, number>;
} {
  const parseList = (v: any): string[] => {
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean).slice(0, 20);
    if (typeof v === 'string' && v.trim()) {
      try {
        const parsed = JSON.parse(v);
        if (Array.isArray(parsed)) return parsed.map((x) => String(x)).filter(Boolean).slice(0, 20);
      } catch {
        return [v.trim()];
      }
    }
    return [];
  };
  const parseScores = (v: any): Record<string, number> => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, number>;
    if (typeof v === 'string' && v.trim()) {
      try {
        const parsed = JSON.parse(v);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {
        return {};
      }
    }
    return {};
  };
  return {
    internalLevel: String(profile?.internal_level ?? profile?.internalLevel ?? '').trim(),
    mastered: parseList(profile?.mastered_json ?? profile?.mastered),
    weakPoints: parseList(profile?.weak_points_json ?? profile?.weakPoints),
    skillScores: parseScores(profile?.skill_scores_json ?? profile?.skillScores),
  };
}

/** 档案写入类调用一律 try/catch 包裹：档案故障不能拖垮讲解主流程，但也不能假装写成功 */
async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:teacher] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

const EXAMPLE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    targetText: { type: Type.STRING, description: 'Example sentence in target language, standard form, words separated by spaces' },
    translit: { type: Type.STRING, description: 'Romanization: all lowercase, long vowels ā ī ū; for English use IPA' },
    translationZh: { type: Type.STRING, description: 'Natural Chinese translation' },
    noteZh: { type: Type.STRING, description: 'One short Chinese note on usage or grammar point in this example' },
  },
  required: ['targetText', 'translit', 'translationZh', 'noteZh'],
};

function normalizeExamples(raw: any, max: number): TeacherExample[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((e: any) => ({
      targetText: String(e?.targetText || '').trim(),
      translit: String(e?.translit || '').trim(),
      translationZh: String(e?.translationZh || '').trim(),
      noteZh: String(e?.noteZh || '').trim(),
    }))
    .filter((e: any) => e.targetText && e.translationZh)
    .slice(0, max);
}

/**
 * 个性化讲解一个概念 / 语法点 / 词的用法。
 * style: simple=通俗中文讲透；native=母语者视角讲地道用法；target=尽量用目标语讲解、中文兜底。
 * slow=true 时拆小步、句子更短；moreExamples=true 时例句从 3 条加到 5 条。
 */
export async function explainConcept(
  userId: string,
  lang: string,
  topic: string,
  opts?: { style?: ExplainStyle; slow?: boolean; moreExamples?: boolean; context?: string }
): Promise<ExplainConceptOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanTopic = String(topic || '').trim().slice(0, 300);
  if (!userId) return invalidInput('未登录，不能使用 AI 教师讲解。');
  if (!cleanTopic) return invalidInput('讲解主题不能为空。');

  const style: ExplainStyle = opts?.style === 'native' || opts?.style === 'target' ? opts.style : 'simple';
  const exampleCount = opts?.moreExamples ? 5 : 3;

  // 读档案：已掌握 / 弱点 / 分级，让讲解避开已会内容、重点补弱点
  let profileCtx = { internalLevel: '', mastered: [] as string[], weakPoints: [] as string[], skillScores: {} as Record<string, number> };
  try {
    const profile = await getOrCreateProfile(userId, targetLang);
    profileCtx = readProfileContext(profile);
  } catch {
    // 档案读不到时按通用学员讲解，不编造学员情况
  }

  const meta = getLangMeta(targetLang);
  const styleInstruction =
    style === 'native'
      ? 'Explain from a native speaker perspective: focus on how natives actually use this in real life, natural collocations and register.'
      : style === 'target'
        ? `Explain mainly in ${meta.nameEn} with short simple sentences, and give Chinese only as a safety net in explanationZh.`
        : 'Explain in clear, plain Chinese first, step by step, as if teaching a beginner who is smart but new.';
  const slowInstruction = opts?.slow
    ? 'The learner asked to go SLOW: break the explanation into very small steps, short sentences, one idea at a time.'
    : '';

  const systemInstruction = `You are ONE AI, a patient ${meta.nameEn} (${meta.nameZh}) teacher for Chinese-speaking learners. ${styleInstruction} ${slowInstruction}
Learner profile (adapt to it, do not repeat what they already mastered, gently target their weak points):
- Internal level (ONE internal reference grading, not an official exam score): ${profileCtx.internalLevel || 'unknown'}
- Already mastered: ${profileCtx.mastered.join('; ') || 'unknown'}
- Weak points: ${profileCtx.weakPoints.join('; ') || 'unknown'}
Give exactly ${exampleCount} examples. All explanations in Chinese unless style says otherwise.`;

  const prompt = [
    `Explain this ${meta.nameEn} topic to the learner: ${cleanTopic}`,
    opts?.context ? `Learner context / sentence they are asking about: ${String(opts.context).slice(0, 600)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const schema = {
    type: Type.OBJECT,
    properties: {
      titleZh: { type: Type.STRING, description: 'Short Chinese title of the topic' },
      explanationZh: { type: Type.STRING, description: 'Main explanation in Chinese, clear and step-by-step' },
      keyPointsZh: { type: Type.ARRAY, items: { type: Type.STRING }, description: '3-5 key points in Chinese' },
      examples: { type: Type.ARRAY, items: EXAMPLE_SCHEMA },
      commonMistakes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            wrong: { type: Type.STRING },
            correct: { type: Type.STRING },
            whyZh: { type: Type.STRING },
          },
          required: ['wrong', 'correct', 'whyZh'],
        },
      },
      practiceTipZh: { type: Type.STRING, description: 'One concrete practice tip in Chinese' },
      dialectNote: {
        type: Type.STRING,
        description: 'For Arabic only: how dialects differ from MSA on this topic; empty string if not applicable',
      },
    },
    required: ['titleZh', 'explanationZh', 'keyPointsZh', 'examples', 'commonMistakes', 'practiceTipZh', 'dialectNote'],
  };

  const result = await callLanguageAiJson<any>({ systemInstruction, prompt, responseSchema: schema, timeoutMs: 24000 });
  if (!result || !String(result.explanationZh || '').trim()) return aiUnavailable();

  const out: ExplainConceptOk = {
    ok: true,
    lang: targetLang,
    topic: cleanTopic,
    titleZh: String(result.titleZh || cleanTopic).trim(),
    explanationZh: String(result.explanationZh).trim(),
    keyPointsZh: Array.isArray(result.keyPointsZh) ? result.keyPointsZh.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 6) : [],
    examples: normalizeExamples(result.examples, exampleCount),
    commonMistakes: Array.isArray(result.commonMistakes)
      ? result.commonMistakes
          .map((m: any) => ({
            wrong: String(m?.wrong || '').trim(),
            correct: String(m?.correct || '').trim(),
            whyZh: String(m?.whyZh || '').trim(),
          }))
          .filter((m: any) => m.wrong && m.correct)
          .slice(0, 4)
      : [],
    practiceTipZh: String(result.practiceTipZh || '').trim(),
    dialectNote: targetLang === 'ar' ? String(result.dialectNote || '').trim() : '',
  };

  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'teacher_explain',
      summary: `AI 教师讲解：${cleanTopic}（${style}${opts?.slow ? '，慢速' : ''}）`,
    })
  );
  return out;
}

/**
 * 纠错一句话：逐条列出错误片段、修正与中文原因，并把每条错误写入错误日志。
 * 句子本身正确时 isCorrect=true，不写错误日志。
 */
export async function correctSentence(
  userId: string,
  lang: string,
  text: string
): Promise<CorrectSentenceOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const original = String(text || '').trim().slice(0, 1000);
  if (!userId) return invalidInput('未登录，不能使用纠错。');
  if (!original) return invalidInput('要纠错的句子不能为空。');

  const meta = getLangMeta(targetLang);
  const systemInstruction = `You are ONE AI, a careful ${meta.nameEn} (${meta.nameZh}) teacher. Correct the learner's sentence: list EVERY real error (grammar, spelling, vocabulary choice, word order, agreement) with the exact wrong span, the corrected span, a category, and a short Chinese explanation. If the sentence is already correct, set isCorrect=true and errors=[]. Do not invent errors. "corrected" must be the learner's own sentence with only the errors fixed (same meaning, same content). "naturalVersion" is optional: how a native would more naturally say the same thing.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      corrected: { type: Type.STRING, description: 'The sentence with only errors fixed, standard form' },
      isCorrect: { type: Type.BOOLEAN },
      errors: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            span: { type: Type.STRING, description: 'Exact wrong span from the original sentence' },
            correctedSpan: { type: Type.STRING },
            category: { type: Type.STRING, description: 'One of: grammar, spelling, vocabulary, word_order, agreement, other' },
            explanationZh: { type: Type.STRING, description: 'Why it is wrong, in Chinese' },
          },
          required: ['span', 'correctedSpan', 'category', 'explanationZh'],
        },
      },
      naturalVersion: { type: Type.STRING, description: 'Optional more native way to say the same thing; empty string if none' },
      translit: { type: Type.STRING, description: 'Romanization of corrected sentence: lowercase, ā ī ū; IPA for English' },
      meaningZh: { type: Type.STRING, description: 'Chinese meaning of the corrected sentence' },
      encouragementZh: { type: Type.STRING, description: 'One short encouraging sentence in Chinese' },
    },
    required: ['corrected', 'isCorrect', 'errors', 'naturalVersion', 'translit', 'meaningZh', 'encouragementZh'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Learner sentence (${meta.nameEn}): ${original}`,
    responseSchema: schema,
    timeoutMs: 20000,
  });
  if (!result || !String(result.corrected || '').trim()) return aiUnavailable();

  const errors: SentenceErrorItem[] = Array.isArray(result.errors)
    ? result.errors
        .map((e: any) => ({
          span: String(e?.span || '').trim(),
          correctedSpan: String(e?.correctedSpan || '').trim(),
          category: String(e?.category || 'grammar').trim() || 'grammar',
          explanationZh: String(e?.explanationZh || '').trim(),
        }))
        .filter((e: any) => e.span || e.correctedSpan)
        .slice(0, 10)
    : [];
  const isCorrect = Boolean(result.isCorrect) && errors.length === 0;

  const out: CorrectSentenceOk = {
    ok: true,
    lang: targetLang,
    original,
    corrected: String(result.corrected).trim(),
    isCorrect,
    errors,
    naturalVersion: String(result.naturalVersion || '').trim(),
    translit: String(result.translit || '').trim(),
    meaningZh: String(result.meaningZh || '').trim(),
    encouragementZh: String(result.encouragementZh || '').trim(),
  };

  // 每条错误写入错误日志（skill=writing：文本纠错口径），供档案与间隔复习使用
  for (const err of errors) {
    await safeProfileWrite(() =>
      logError({
        userId,
        targetLang,
        skill: 'writing',
        original: err.span || original,
        corrected: err.correctedSpan || out.corrected,
        explanation: err.explanationZh,
        category: err.category,
      })
    );
  }
  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'teacher_correct',
      summary: isCorrect ? '句子纠错：原句正确' : `句子纠错：发现 ${errors.length} 处错误`,
    })
  );
  return out;
}

/**
 * 为一个词 / 句型生成例句（无用户上下文的纯生成，不写档案）。
 * count 夹取到 1–8。
 */
export async function generateExamples(
  lang: string,
  wordOrPattern: string,
  count = 3
): Promise<GenerateExamplesOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const target = String(wordOrPattern || '').trim().slice(0, 200);
  if (!target) return invalidInput('要生成例句的词或句型不能为空。');
  const n = Math.max(1, Math.min(8, Math.round(Number(count) || 3)));

  const meta = getLangMeta(targetLang);
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) teacher. Create exactly ${n} natural, varied example sentences using the given word or pattern, from easier to harder. Each example must really use the word/pattern.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      examples: { type: Type.ARRAY, items: EXAMPLE_SCHEMA },
    },
    required: ['examples'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Word or pattern (${meta.nameEn}): ${target}`,
    responseSchema: schema,
    timeoutMs: 20000,
  });
  const examples = normalizeExamples(result?.examples, n);
  if (!result || examples.length === 0) return aiUnavailable();
  return { ok: true, lang: targetLang, wordOrPattern: target, examples };
}

/**
 * ONE LANGUAGE INTELLIGENCE · 口语训练（speaking.ts）
 *
 * 情景会话本身复用现有陪练链路（languageCoach / 实时对话，不动）；
 * 本模块负责会话结束后的结构化口语报告：表达清晰度、语法错误清单
 * （含原句与正确表达）、词汇使用、句子结构、流畅度、改进建议。
 *
 * 诚实边界（铁律）：输入只有转写文本，没有学员音频，报告绝不声称
 * 发音错误；pronunciationNoteZh 只能提示「听示范音跟读」类建议。
 *
 * 报告写入 lang_speaking_report，事件写入统一流水，语法错误逐条入错误日志。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, newLangId, nowIso } from './db.ts';
import { isGuestSubject, logError, logStudyEvent, updateSkillScores } from './profile.ts';
import { aiUnavailable, callLanguageAiJson, clampScore, invalidInput, type AiFail } from './aiJson.ts';

export interface SpeakingTurn {
  role: string;
  text: string;
}

export interface SpeakingGrammarError {
  original: string;
  corrected: string;
  explanationZh: string;
}

export interface SpeakingReport {
  overallScore: number;
  clarity: { score: number; commentZh: string };
  grammarErrors: SpeakingGrammarError[];
  vocabulary: { score: number; commentZh: string; goodWords: string[]; suggestedWords: string[] };
  sentenceStructure: { score: number; commentZh: string };
  fluency: { score: number; commentZh: string; noteZh: string };
  /** 诚实字段：只有转写文本时的发音相关提示，只能是跟读建议，不得声称发音错误 */
  pronunciationNoteZh: string;
  suggestionsZh: string[];
  encouragementZh: string;
}

export interface AnalyzeSpeakingOk {
  ok: true;
  reportId: string;
  lang: SupportedStudyLang;
  scenario: string;
  learnerTurnCount: number;
  report: SpeakingReport;
}

const LEARNER_ROLES = new Set(['user', 'learner', 'student', 'me', '学员', '用户']);

/** 从转写中挑出学员回合：role 明确是学员的算学员；其余（npc/ai/tutor 等）视为陪练 */
function extractLearnerTurns(transcript: SpeakingTurn[]): SpeakingTurn[] {
  return transcript.filter((t) => LEARNER_ROLES.has(String(t.role || '').trim().toLowerCase()) && String(t.text || '').trim());
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:speaking] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

/**
 * 分析一次口语情景会话的转写，生成结构化报告并落库。
 * transcript 至少要有一句学员发言，否则诚实返回 invalid_input，不编造报告。
 */
export async function analyzeSpeakingSession(
  userId: string,
  lang: string,
  scenario: string,
  transcript: SpeakingTurn[]
): Promise<AnalyzeSpeakingOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanScenario = String(scenario || '').trim().slice(0, 200) || '自由对话';
  if (!userId) return invalidInput('未登录，不能生成口语报告。');
  if (!Array.isArray(transcript) || transcript.length === 0) {
    return invalidInput('会话转写为空，无法生成口语报告。');
  }
  const cleanTranscript: SpeakingTurn[] = transcript
    .map((t) => ({ role: String(t?.role || '').trim(), text: String(t?.text || '').trim() }))
    .filter((t) => t.text)
    .slice(0, 60);
  const learnerTurns = extractLearnerTurns(cleanTranscript);
  if (learnerTurns.length === 0) {
    return invalidInput('转写里没有学员的发言，无法生成口语报告。');
  }

  const meta = getLangMeta(targetLang);
  const transcriptText = cleanTranscript
    .map((t) => `${LEARNER_ROLES.has(t.role.toLowerCase()) ? 'LEARNER' : 'PARTNER'}: ${t.text}`)
    .join('\n')
    .slice(0, 6000);

  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) speaking coach. Analyze ONLY the LEARNER turns in this conversation transcript and produce a structured speaking report in Chinese.
CRITICAL HONESTY RULE: you only have transcribed TEXT, never the learner's audio. You MUST NOT claim any pronunciation error, accent problem, or sound-level mistake. The pronunciationNoteZh field may ONLY suggest listening to model audio and shadowing/repeating; it must explicitly say pronunciation cannot be judged from text.
Score each dimension 0-100 based on the text evidence. List real grammar errors with the learner's exact original sentence and the corrected version. Do not invent errors that are not in the transcript.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      overallScore: { type: Type.INTEGER, description: 'Overall speaking score 0-100 based on text evidence' },
      clarity: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          commentZh: { type: Type.STRING, description: 'Expression clarity comment in Chinese' },
        },
        required: ['score', 'commentZh'],
      },
      grammarErrors: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            original: { type: Type.STRING, description: 'Learner exact original sentence with the error' },
            corrected: { type: Type.STRING, description: 'Corrected version' },
            explanationZh: { type: Type.STRING, description: 'Why, in Chinese' },
          },
          required: ['original', 'corrected', 'explanationZh'],
        },
      },
      vocabulary: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          commentZh: { type: Type.STRING },
          goodWords: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Words/phrases the learner used well' },
          suggestedWords: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Useful words to learn next for this scenario' },
        },
        required: ['score', 'commentZh', 'goodWords', 'suggestedWords'],
      },
      sentenceStructure: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          commentZh: { type: Type.STRING, description: 'Sentence structure variety and correctness comment in Chinese' },
        },
        required: ['score', 'commentZh'],
      },
      fluency: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          commentZh: { type: Type.STRING, description: 'Fluency judged from text: sentence completeness, filler/repetition patterns' },
          noteZh: { type: Type.STRING, description: 'Note that real fluency (speed/pauses) needs audio; text-only judgment' },
        },
        required: ['score', 'commentZh', 'noteZh'],
      },
      pronunciationNoteZh: {
        type: Type.STRING,
        description: 'MUST say pronunciation cannot be judged from transcript text; only suggest listening to model audio and shadowing. Never claim a pronunciation error.',
      },
      suggestionsZh: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2-4 concrete improvement suggestions in Chinese' },
      encouragementZh: { type: Type.STRING, description: 'One short encouraging sentence in Chinese' },
    },
    required: [
      'overallScore',
      'clarity',
      'grammarErrors',
      'vocabulary',
      'sentenceStructure',
      'fluency',
      'pronunciationNoteZh',
      'suggestionsZh',
      'encouragementZh',
    ],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Scenario: ${cleanScenario}\n\nTranscript:\n${transcriptText}`,
    responseSchema: schema,
    timeoutMs: 28000,
    maxTokens: 2000,
  });
  if (!result) return aiUnavailable();

  const report: SpeakingReport = {
    overallScore: clampScore(result.overallScore),
    clarity: { score: clampScore(result.clarity?.score), commentZh: String(result.clarity?.commentZh || '').trim() },
    grammarErrors: Array.isArray(result.grammarErrors)
      ? result.grammarErrors
          .map((e: any) => ({
            original: String(e?.original || '').trim(),
            corrected: String(e?.corrected || '').trim(),
            explanationZh: String(e?.explanationZh || '').trim(),
          }))
          .filter((e: any) => e.original && e.corrected)
          .slice(0, 12)
      : [],
    vocabulary: {
      score: clampScore(result.vocabulary?.score),
      commentZh: String(result.vocabulary?.commentZh || '').trim(),
      goodWords: Array.isArray(result.vocabulary?.goodWords) ? result.vocabulary.goodWords.map((w: any) => String(w).trim()).filter(Boolean).slice(0, 8) : [],
      suggestedWords: Array.isArray(result.vocabulary?.suggestedWords) ? result.vocabulary.suggestedWords.map((w: any) => String(w).trim()).filter(Boolean).slice(0, 8) : [],
    },
    sentenceStructure: {
      score: clampScore(result.sentenceStructure?.score),
      commentZh: String(result.sentenceStructure?.commentZh || '').trim(),
    },
    fluency: {
      score: clampScore(result.fluency?.score),
      commentZh: String(result.fluency?.commentZh || '').trim(),
      noteZh: String(result.fluency?.noteZh || '流畅度按转写文本判断（句子完整度与重复情况），真实语速与停顿需要听音频才能判断。').trim(),
    },
    // 诚实兜底：模型没给就用固定诚实文案，绝不声称发音错误
    pronunciationNoteZh:
      String(result.pronunciationNoteZh || '').trim() ||
      '本次只有转写文本，无法判断发音。建议听示范音逐句跟读，用发音训练里的识别匹配度检查自己说得对不对。',
    suggestionsZh: Array.isArray(result.suggestionsZh) ? result.suggestionsZh.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 4) : [],
    encouragementZh: String(result.encouragementZh || '').trim(),
  };

  // 落库：lang_speaking_report（带 user_id 隔离）；2026-12-11 AI 全开放：游客不写库，只返回报告。
  const reportId = newLangId('spk');
  if (!isGuestSubject(userId)) {
    const db = getLanguageDb();
    db.prepare(
      `INSERT INTO lang_speaking_report (id, user_id, target_lang, scenario, transcript_json, report_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(reportId, userId, targetLang, cleanScenario, JSON.stringify(cleanTranscript), JSON.stringify(report), nowIso());
  }

  // 语法错误逐条入错误日志（skill=speaking）
  for (const err of report.grammarErrors.slice(0, 10)) {
    await safeProfileWrite(() =>
      logError({
        userId,
        targetLang,
        skill: 'speaking',
        original: err.original,
        corrected: err.corrected,
        explanation: err.explanationZh,
        category: 'grammar',
      })
    );
  }
  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'speaking_report',
      refId: reportId,
      summary: `口语报告：${cleanScenario}，综合 ${report.overallScore} 分，语法错误 ${report.grammarErrors.length} 处`,
    })
  );
  await safeProfileWrite(() => updateSkillScores(userId, targetLang, { speaking: report.overallScore }));

  return { ok: true, reportId, lang: targetLang, scenario: cleanScenario, learnerTurnCount: learnerTurns.length, report };
}

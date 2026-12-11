/**
 * ONE LANGUAGE INTELLIGENCE · 写作导师（writing.ts）
 *
 * 分项检查（拼写 / 语法 / 词汇 / 句子结构 / 自然度）、错误原因、
 * 修改版 + 修改理由、原文与修改版双存、长期进步跟踪。
 *
 * 铁律：引导改错，不替用户写完整篇。提示词明确要求——只改用户已写的部分，
 * 给修改版对照与讲解，不代写新段落、不续写、不替用户完成作业；
 * 修改版只能是原文的修正版（内容与长度与原文相当）。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, newLangId, nowIso } from './db.ts';
import { isGuestSubject, logError, logStudyEvent, updateSkillScores } from './profile.ts';
import { aiUnavailable, callLanguageAiJson, clampScore, invalidInput, type AiFail } from './aiJson.ts';

export type WritingKind = 'sentence' | 'paragraph' | 'diary' | 'email' | 'essay' | 'academic' | 'other';

export interface WritingIssue {
  original: string;
  corrected: string;
  reasonZh: string;
}

export interface WritingScores {
  spelling: number;
  grammar: number;
  vocabulary: number;
  structure: number;
  naturalness: number;
  overall: number;
}

export interface WritingFeedback {
  scores: WritingScores;
  issues: {
    spelling: WritingIssue[];
    grammar: WritingIssue[];
    vocabulary: WritingIssue[];
    structure: WritingIssue[];
    naturalness: WritingIssue[];
  };
  revisionReasonsZh: string[];
  overallAdviceZh: string;
  encouragementZh: string;
  nextStepsZh: string[];
}

export interface CheckWritingOk {
  ok: true;
  recordId: string;
  lang: SupportedStudyLang;
  kind: string;
  originalText: string;
  revisedText: string;
  feedback: WritingFeedback;
}

export interface WritingRecord {
  id: string;
  lang: SupportedStudyLang;
  kind: string;
  originalText: string;
  revisedText: string;
  feedback: WritingFeedback | null;
  scores: WritingScores | null;
  /** ISO 时间字符串 */
  createdAt: string;
}

const VALID_KINDS = new Set(['sentence', 'paragraph', 'diary', 'email', 'essay', 'academic', 'other']);

function normalizeIssues(raw: any): WritingIssue[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((i: any) => ({
      original: String(i?.original || '').trim(),
      corrected: String(i?.corrected || '').trim(),
      reasonZh: String(i?.reasonZh || '').trim(),
    }))
    .filter((i) => i.original || i.corrected)
    .slice(0, 10);
}

function normalizeScores(raw: any): WritingScores {
  const spelling = clampScore(raw?.spelling);
  const grammar = clampScore(raw?.grammar);
  const vocabulary = clampScore(raw?.vocabulary);
  const structure = clampScore(raw?.structure);
  const naturalness = clampScore(raw?.naturalness);
  const overallRaw = Number(raw?.overall);
  const overall = Number.isFinite(overallRaw) && overallRaw > 0
    ? clampScore(overallRaw)
    : Math.round((spelling + grammar + vocabulary + structure + naturalness) / 5);
  return { spelling, grammar, vocabulary, structure, naturalness, overall };
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:writing] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

const ISSUE_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      original: { type: Type.STRING, description: 'Exact problematic span from the learner text' },
      corrected: { type: Type.STRING, description: 'Corrected span' },
      reasonZh: { type: Type.STRING, description: 'Why, in Chinese' },
    },
    required: ['original', 'corrected', 'reasonZh'],
  },
};

/**
 * 检查一篇写作：分项反馈 + 修改版对照 + 修改理由。
 * 原文与修改版双存 lang_writing_record；拼写/语法错误逐条入错误日志。
 */
export async function checkWriting(
  userId: string,
  lang: string,
  kind: string,
  text: string
): Promise<CheckWritingOk | AiFail> {
  const targetLang = normalizeStudyLang(lang);
  const cleanKind = VALID_KINDS.has(String(kind || '')) ? String(kind) : 'paragraph';
  const originalText = String(text || '').trim().slice(0, 6000);
  if (!userId) return invalidInput('未登录，不能使用写作导师。');
  if (!originalText) return invalidInput('要检查的写作内容不能为空。');

  const meta = getLangMeta(targetLang);
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) writing tutor for Chinese-speaking learners. Review the learner's ${cleanKind} writing across five dimensions: spelling, grammar, vocabulary, sentence structure, naturalness. Score each 0-100 and list concrete issues with exact original spans, corrections, and Chinese reasons.
IRON RULE — GUIDE, DO NOT GHOSTWRITE: You may ONLY correct what the learner already wrote. The revised version must be the learner's own text with errors fixed — same content, similar length. NEVER write new paragraphs, never continue the text, never complete the assignment for the learner, never add ideas the learner did not express. Explain every meaningful change in revisionReasonsZh so the learner learns to fix it themselves next time.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      scores: {
        type: Type.OBJECT,
        properties: {
          spelling: { type: Type.INTEGER },
          grammar: { type: Type.INTEGER },
          vocabulary: { type: Type.INTEGER },
          structure: { type: Type.INTEGER },
          naturalness: { type: Type.INTEGER },
          overall: { type: Type.INTEGER },
        },
        required: ['spelling', 'grammar', 'vocabulary', 'structure', 'naturalness', 'overall'],
      },
      issues: {
        type: Type.OBJECT,
        properties: {
          spelling: ISSUE_SCHEMA,
          grammar: ISSUE_SCHEMA,
          vocabulary: ISSUE_SCHEMA,
          structure: ISSUE_SCHEMA,
          naturalness: ISSUE_SCHEMA,
        },
        required: ['spelling', 'grammar', 'vocabulary', 'structure', 'naturalness'],
      },
      revisedText: {
        type: Type.STRING,
        description: 'The learner text with ONLY errors fixed. Same content and similar length. No new paragraphs, no continuation.',
      },
      revisionReasonsZh: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Chinese reasons for the main changes, so the learner learns' },
      overallAdviceZh: { type: Type.STRING, description: 'Overall advice in Chinese' },
      encouragementZh: { type: Type.STRING, description: 'One short encouraging sentence in Chinese' },
      nextStepsZh: { type: Type.ARRAY, items: { type: Type.STRING }, description: '2-3 concrete next practice steps in Chinese' },
    },
    required: ['scores', 'issues', 'revisedText', 'revisionReasonsZh', 'overallAdviceZh', 'encouragementZh', 'nextStepsZh'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Learner ${cleanKind} writing (${meta.nameEn}):\n\n${originalText}`,
    responseSchema: schema,
    timeoutMs: 30000,
    maxTokens: 2600,
  });
  if (!result) return aiUnavailable();

  // 修改版兜底：模型没给修改版时用原文（诚实：不编造修改版），并在建议里说明
  let revisedText = String(result.revisedText || '').trim();
  const revisedFallback = !revisedText;
  if (revisedFallback) revisedText = originalText;
  // 防代写护栏：修改版明显比原文长很多（疑似续写/代写）时截回并标注，保住铁律
  const ghostwriteSuspected = revisedText.length > Math.max(originalText.length * 2, originalText.length + 400);
  if (ghostwriteSuspected) revisedText = originalText;

  const feedback: WritingFeedback = {
    scores: normalizeScores(result.scores),
    issues: {
      spelling: normalizeIssues(result.issues?.spelling),
      grammar: normalizeIssues(result.issues?.grammar),
      vocabulary: normalizeIssues(result.issues?.vocabulary),
      structure: normalizeIssues(result.issues?.structure),
      naturalness: normalizeIssues(result.issues?.naturalness),
    },
    revisionReasonsZh: Array.isArray(result.revisionReasonsZh)
      ? result.revisionReasonsZh.map((r: any) => String(r).trim()).filter(Boolean).slice(0, 8)
      : [],
    overallAdviceZh:
      String(result.overallAdviceZh || '').trim() +
      (revisedFallback || ghostwriteSuspected ? '（本次没有给出可靠的修改版，请对照上面的问题清单自己修改一遍，这正是练习的一部分。）' : ''),
    encouragementZh: String(result.encouragementZh || '').trim(),
    nextStepsZh: Array.isArray(result.nextStepsZh) ? result.nextStepsZh.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 3) : [],
  };

  // 原文与修改版双存（登录用户）；游客不写库，只返回批改结果。
  const recordId = newLangId('wri');
  if (!isGuestSubject(userId)) {
    const db = getLanguageDb();
    db.prepare(
      `INSERT INTO lang_writing_record (id, user_id, target_lang, kind, original_text, revised_text, feedback_json, score_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      recordId,
      userId,
      targetLang,
      cleanKind,
      originalText,
      revisedText,
      JSON.stringify(feedback),
      JSON.stringify(feedback.scores),
      nowIso(),
    );
  }

  // 拼写与语法错误入错误日志（skill=writing），供档案与复习
  for (const issue of [...feedback.issues.spelling, ...feedback.issues.grammar].slice(0, 10)) {
    await safeProfileWrite(() =>
      logError({
        userId,
        targetLang,
        skill: 'writing',
        original: issue.original,
        corrected: issue.corrected,
        explanation: issue.reasonZh,
        category: feedback.issues.spelling.includes(issue) ? 'spelling' : 'grammar',
      })
    );
  }
  await safeProfileWrite(() =>
    logStudyEvent({
      userId,
      targetLang,
      kind: 'writing_check',
      refId: recordId,
      summary: `写作检查（${cleanKind}）：综合 ${feedback.scores.overall} 分`,
    })
  );
  await safeProfileWrite(() => updateSkillScores(userId, targetLang, { writing: feedback.scores.overall }));

  return { ok: true, recordId, lang: targetLang, kind: cleanKind, originalText, revisedText, feedback };
}

/** 写作记录列表（带 user_id 隔离，可按语言过滤） */
export function listWritingRecords(userId: string, lang?: string, limit = 30): WritingRecord[] {
  const cap = Math.max(1, Math.min(100, Math.round(Number(limit) || 30)));
  const db = getLanguageDb();
  const rows = (
    lang
      ? db
          .prepare('SELECT * FROM lang_writing_record WHERE user_id = ? AND target_lang = ? ORDER BY created_at DESC LIMIT ?')
          .all(userId, normalizeStudyLang(lang), cap)
      : db.prepare('SELECT * FROM lang_writing_record WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').all(userId, cap)
  ) as any[];
  return rows.map((row) => {
    let feedback: WritingFeedback | null = null;
    let scores: WritingScores | null = null;
    try {
      feedback = JSON.parse(String(row.feedback_json || 'null'));
    } catch {
      feedback = null;
    }
    try {
      scores = JSON.parse(String(row.score_json || 'null'));
    } catch {
      scores = null;
    }
    return {
      id: String(row.id),
      lang: normalizeStudyLang(String(row.target_lang || 'en')),
      kind: String(row.kind || ''),
      originalText: String(row.original_text || ''),
      revisedText: String(row.revised_text || ''),
      feedback,
      scores,
      createdAt: String(row.created_at || ''),
    };
  });
}

export interface WritingProgress {
  ok: true;
  lang: SupportedStudyLang;
  totalCount: number;
  /** 历次分项分（按时间升序，at 为 ISO 时间字符串） */
  points: Array<{ at: string; scores: WritingScores }>;
  /** 各维度趋势：最近 5 次平均 - 最早 5 次平均（百分点），不足 6 条时为 0 */
  trend: WritingScores;
}

/** 写作长期进步：历次分项分 + 各维度趋势 */
export function writingProgress(userId: string, lang: string, limit = 100): WritingProgress {
  const targetLang = normalizeStudyLang(lang);
  const cap = Math.max(1, Math.min(300, Math.round(Number(limit) || 100)));
  const db = getLanguageDb();
  const rows = db
    .prepare(
      'SELECT score_json, created_at FROM lang_writing_record WHERE user_id = ? AND target_lang = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(userId, targetLang, cap) as Array<{ score_json: string; created_at: string }>;
  const points = rows
    .map((r) => {
      let scores: WritingScores | null = null;
      try {
        scores = normalizeScores(JSON.parse(String(r.score_json || 'null')));
      } catch {
        scores = null;
      }
      return scores ? { at: String(r.created_at || ''), scores } : null;
    })
    .filter(Boolean)
    .reverse() as Array<{ at: string; scores: WritingScores }>;

  const zero: WritingScores = { spelling: 0, grammar: 0, vocabulary: 0, structure: 0, naturalness: 0, overall: 0 };
  let trend = zero;
  if (points.length >= 6) {
    const head = points.slice(0, 5);
    const tail = points.slice(-5);
    const avg = (arr: Array<{ scores: WritingScores }>, key: keyof WritingScores) =>
      arr.reduce((s, p) => s + p.scores[key], 0) / arr.length;
    trend = {
      spelling: Math.round(avg(tail, 'spelling') - avg(head, 'spelling')),
      grammar: Math.round(avg(tail, 'grammar') - avg(head, 'grammar')),
      vocabulary: Math.round(avg(tail, 'vocabulary') - avg(head, 'vocabulary')),
      structure: Math.round(avg(tail, 'structure') - avg(head, 'structure')),
      naturalness: Math.round(avg(tail, 'naturalness') - avg(head, 'naturalness')),
      overall: Math.round(avg(tail, 'overall') - avg(head, 'overall')),
    };
  }
  return { ok: true, lang: targetLang, totalCount: points.length, points, trend };
}

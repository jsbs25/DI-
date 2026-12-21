/**
 * ONE 独一出版级知识讲义合成引擎 — Publication-Grade Knowledge Dossier Synthesizer
 *
 * Completely re-authors raw classroom / meeting / call transcripts into a true
 * publication-grade editorial document (NEVER a raw chat-bubble dump!):
 *   1. Editorial Cover & Executive Brief (3-paragraph thesis + speaker breakdown)
 *   2. Hierarchical Knowledge Mind Map Tree (drives both interactive SVG & PDF vector curves)
 *   3. Structured Thematic Chapters + Teacher Core Exam Focus ("老师划重点") & Verbatim Golden Quotes
 *   4. Structured Teacher-Student Q&A + Meeting Decisions & Action Timeline
 *   5. Bilingual Domain Glossary Table + One-Click FSRS Flashcard Deck
 *   6. AI Self-Test Practice Quiz (MCQ + Short Answer + Answer Key) & Spaced Repetition Review Plan
 *   7. Cornell 3-Column Bilingual Parallel Appendix with Right-Side Margin Annotation Cues
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ThinkingLevel } from '@google/genai';
import { getGeminiClient } from '../../geminiClient.ts';
import type {
  InterpreterBookmarkRow,
  InterpreterSessionRow,
  InterpreterTranscriptSegmentRow,
} from '../db.ts';
import { getLanguageSpec, normalizeLangCode } from '../languages.ts';
import { detectScriptLanguageHint, invokeUserOwnAiJson } from './voiceEngine.ts';

export interface MindMapBranch {
  title: string;
  emphasis?: string;
  children: string[];
}

export interface PublicationMindMap {
  centralTopic: string;
  branches: MindMapBranch[];
}

export interface PublicationChapter {
  index: number;
  heading: string;
  timeRange: string;
  synthesizedProse: string;
  examFocusPoints: string[];
  goldenQuotes: Array<{ speaker: string; timestamp: string; quote: string; translation?: string }>;
}

export interface StructuredQaItem {
  timestamp: string;
  asker: string;
  question: string;
  responder: string;
  answer: string;
  keyTakeaway: string;
}

export interface ActionTimelineItem {
  timestamp: string;
  kind: 'decision' | 'action' | 'milestone';
  owner: string;
  description: string;
  deadline: string;
}

export interface DossierGlossaryTerm {
  term: string;
  translation: string;
  sourceLanguage: string;
  phonetic?: string;
  definition: string;
  example?: string;
}

export interface DossierQuizItem {
  id: string;
  kind: 'mcq' | 'short_answer';
  question: string;
  options?: string[];
  correctIndex?: number;
  answer: string;
  explanation: string;
}

export interface ReviewScheduleStage {
  stage: string; // e.g. "第 1 天 · 当晚巩固"
  focus: string;
  checklist: string[];
}

export interface CornellParallelRow {
  timestamp: string;
  speaker: string;
  sourceLanguage: string;
  targetLanguage: string;
  original: string;
  translation: string;
  marginCue: string;
  isHighlight?: boolean;
}

export interface DossierModuleSelection {
  includeMindMapAndHighlights: boolean;
  includeQaAndTimeline: boolean;
  includeQuizAndReviewPlan: boolean;
  includeGlossaryFlashcards: boolean;
  includeCornellParallel: boolean;
}

export interface StitchedManuscriptRow {
  id: string;
  timestamp: string;
  speaker: string;
  sourceLanguage: string;
  targetLanguage: string;
  original: string;
  translation: string;
  citationNumbers?: number[];
}

export interface DossierCitationEntry {
  index: number;
  paragraphId: string;
  timestamp: string;
  signalText: string;
  sourceKind: 'local_library' | 'web' | 'classical_knowledge';
  bookTitle: string;
  author?: string;
  locationDetail: string;
  originalExcerpt: string;
  bilingualExplanation: string;
  sourceUrl?: string;
}

export interface PublicationDossier {
  sessionId: string;
  title: string;
  subtitle: string;
  sceneType: 'classroom' | 'meeting' | 'call' | 'realtime';
  generatedAt: string;
  durationLabel: string;
  languagesDetected: string[];
  speakerStats: Array<{ label: string; count: number; role: string }>;
  executiveSummary: string[];
  coreTakeaways: string[];
  mindMap: PublicationMindMap;
  chapters: PublicationChapter[];
  qaPairs: StructuredQaItem[];
  actionTimeline: ActionTimelineItem[];
  glossary: DossierGlossaryTerm[];
  selfTestQuiz: DossierQuizItem[];
  reviewSchedule: ReviewScheduleStage[];
  cornellPairs: CornellParallelRow[];
  stitchedManuscript?: StitchedManuscriptRow[];
  citationsAppendix?: DossierCitationEntry[];
  dualLayout?: 'side_by_side' | 'stacked_arabic';
  provider: string;
}

// Persistent SQLite cache for publication dossiers + self-learning user glossary
const DATA_DIR = path.resolve(process.cwd(), 'server_data');
const SOV_DB_PATH = path.join(DATA_DIR, 'one_interpreter_sovereign.db');
let sovDb: DatabaseSync | null = null;

function getSovDb(): DatabaseSync {
  if (!sovDb) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    sovDb = new DatabaseSync(SOV_DB_PATH);
    sovDb.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    sovDb.exec(`
      CREATE TABLE IF NOT EXISTS interpreter_publication_dossiers (
        session_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        dossier_json TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS interpreter_user_glossary (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        source_term TEXT NOT NULL,
        target_term TEXT NOT NULL,
        domain_tag TEXT NOT NULL DEFAULT 'general',
        note TEXT NOT NULL DEFAULT '',
        hit_count INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        UNIQUE(owner_user_id, source_term)
      );
      CREATE INDEX IF NOT EXISTS idx_sov_glossary_owner ON interpreter_user_glossary(owner_user_id, updated_at DESC);
    `);
  }
  return sovDb;
}

export function getCachedPublicationDossier(sessionId: string, ownerUserId: string): PublicationDossier | null {
  try {
    const row = getSovDb()
      .prepare('SELECT dossier_json FROM interpreter_publication_dossiers WHERE session_id = ? AND owner_user_id = ?')
      .get(sessionId, ownerUserId) as { dossier_json?: string } | undefined;
    if (!row?.dossier_json) return null;
    return JSON.parse(row.dossier_json) as PublicationDossier;
  } catch {
    return null;
  }
}

export function savePublicationDossier(ownerUserId: string, dossier: PublicationDossier): void {
  try {
    getSovDb()
      .prepare(
        `INSERT INTO interpreter_publication_dossiers (session_id, owner_user_id, dossier_json, provider, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           owner_user_id = excluded.owner_user_id,
           dossier_json = excluded.dossier_json,
           provider = excluded.provider,
           updated_at = excluded.updated_at`,
      )
      .run(dossier.sessionId, ownerUserId, JSON.stringify(dossier), dossier.provider, dossier.generatedAt);
  } catch {
    // non-fatal cache write
  }
}

export function listUserGlossaryMemory(ownerUserId: string, limit = 60): Array<{
  id: string;
  source: string;
  target: string;
  domainTag: string;
  note: string;
  hitCount: number;
  updatedAt: string;
}> {
  try {
    const rows = getSovDb()
      .prepare(
        `SELECT id, source_term, target_term, domain_tag, note, hit_count, updated_at
         FROM interpreter_user_glossary
         WHERE owner_user_id = ?
         ORDER BY hit_count DESC, updated_at DESC
         LIMIT ?`,
      )
      .all(ownerUserId, Math.min(200, Math.max(1, limit))) as Array<Record<string, any>>;
    return rows.map((r) => ({
      id: String(r.id),
      source: String(r.source_term),
      target: String(r.target_term),
      domainTag: String(r.domain_tag || 'general'),
      note: String(r.note || ''),
      hitCount: Number(r.hit_count || 1),
      updatedAt: String(r.updated_at || ''),
    }));
  } catch {
    return [];
  }
}

export function upsertUserGlossaryTerms(
  ownerUserId: string,
  terms: Array<{ source: string; target: string; domainTag?: string; note?: string }>,
): number {
  const db = getSovDb();
  const stmt = db.prepare(
    `INSERT INTO interpreter_user_glossary (id, owner_user_id, source_term, target_term, domain_tag, note, hit_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(owner_user_id, source_term) DO UPDATE SET
       target_term = excluded.target_term,
       domain_tag = excluded.domain_tag,
       note = CASE WHEN excluded.note <> '' THEN excluded.note ELSE interpreter_user_glossary.note END,
       hit_count = interpreter_user_glossary.hit_count + 1,
       updated_at = excluded.updated_at`,
  );
  const now = new Date().toISOString();
  let count = 0;
  for (const t of terms.slice(0, 40)) {
    const src = String(t.source || '').trim().slice(0, 80);
    const tgt = String(t.target || '').trim().slice(0, 80);
    if (!src || !tgt) continue;
    const id = `gl_${Buffer.from(`${ownerUserId}:${src}`).toString('base64url').slice(0, 24)}`;
    stmt.run(id, ownerUserId, src, tgt, String(t.domainTag || 'general').slice(0, 32), String(t.note || '').slice(0, 200), now);
    count++;
  }
  return count;
}

export function deleteUserGlossaryTerm(ownerUserId: string, termId: string): boolean {
  try {
    const info = getSovDb()
      .prepare('DELETE FROM interpreter_user_glossary WHERE id = ? AND owner_user_id = ?')
      .run(termId, ownerUserId);
    return Number((info as any)?.changes || 0) > 0;
  } catch {
    return false;
  }
}

function fmtTimestamp(ms: number): string {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDurationLabel(sec: number): string {
  const total = Math.max(1, Math.round(sec || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s} 秒`;
  return `${m} 分 ${s} 秒`;
}

function extractJsonSafe(raw: string): Record<string, any> | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {}
  }
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(s.slice(first, last + 1));
    } catch {}
  }
  return null;
}

function normalizeSceneType(mode: string | undefined): 'classroom' | 'meeting' | 'call' | 'realtime' {
  if (mode === 'classroom') return 'classroom';
  if (mode === 'meeting') return 'meeting';
  if (mode === 'live_call' || mode === 'call') return 'call';
  return 'realtime';
}

function buildDeterministicFallbackDossier(
  session: InterpreterSessionRow,
  segments: InterpreterTranscriptSegmentRow[],
  bookmarks: InterpreterBookmarkRow[],
  sceneType: 'classroom' | 'meeting' | 'call' | 'realtime',
  customTitle?: string,
): PublicationDossier {
  const langSet = new Set<string>();
  const speakerMap = new Map<string, number>();
  const bmBySeg = new Map<string, InterpreterBookmarkRow>();
  for (const b of bookmarks) {
    if (b.segmentId) bmBySeg.set(b.segmentId, b);
  }

  for (const seg of segments) {
    const sl = normalizeLangCode(seg.sourceLanguage || detectScriptLanguageHint(seg.sourceText));
    if (sl && sl !== 'auto') langSet.add(getLanguageSpec(sl)?.nameZh || sl.toUpperCase());
    const tl = normalizeLangCode(seg.targetLanguage);
    if (tl && tl !== 'auto') langSet.add(getLanguageSpec(tl)?.nameZh || tl.toUpperCase());
    const sp = seg.speakerLabel || (seg.direction === 'A' ? '主讲老师' : '学生/对方');
    speakerMap.set(sp, (speakerMap.get(sp) || 0) + 1);
  }

  const speakerStats = Array.from(speakerMap.entries()).map(([label, count]) => ({
    label,
    count,
    role: /老师|教授|主讲|主持|Teacher|Host/i.test(label) ? '主讲方' : '互动方',
  }));

  const title = customTitle?.trim() || session.title || (sceneType === 'classroom' ? '课堂深度整理讲义' : sceneType === 'meeting' ? '高层会议精编纪要' : '双语同传纪要手册');

  // Group consecutive segments into coherent editorial chapters (every ~6 segments)
  const chapters: PublicationChapter[] = [];
  const chunkSize = Math.max(3, Math.ceil(segments.length / Math.min(4, Math.max(1, Math.ceil(segments.length / 5)))));
  for (let i = 0; i < segments.length; i += chunkSize) {
    const slice = segments.slice(i, i + chunkSize);
    const startTs = fmtTimestamp(slice[0]?.startMs || 0);
    const endTs = fmtTimestamp(slice[slice.length - 1]?.endMs || slice[slice.length - 1]?.startMs || 0);
    const prose = slice.map((s) => s.translatedText || s.sourceText).join(' ');
    const highlighted = slice
      .filter((s) => bmBySeg.has(s.id))
      .map((s) => s.translatedText || s.sourceText);
    chapters.push({
      index: chapters.length + 1,
      heading: `第 ${chapters.length + 1} 节 · ${(slice[0]?.translatedText || slice[0]?.sourceText || '核心内容').slice(0, 22)}`,
      timeRange: `${startTs} – ${endTs}`,
      synthesizedProse: prose,
      examFocusPoints: highlighted.length > 0 ? highlighted.slice(0, 3) : [prose.slice(0, 72)],
      goldenQuotes: slice.slice(0, 1).map((s) => ({
        speaker: s.speakerLabel || '主讲人',
        timestamp: fmtTimestamp(s.startMs),
        quote: s.sourceText,
        translation: s.translatedText,
      })),
    });
  }

  const qaPairs: StructuredQaItem[] = segments
    .filter((s) => /[?？]$/.test(s.sourceText.trim()) || bmBySeg.get(s.id)?.kind === 'question')
    .slice(0, 5)
    .map((qSeg) => {
      const idx = segments.indexOf(qSeg);
      const nextSeg = segments[idx + 1];
      return {
        timestamp: fmtTimestamp(qSeg.startMs),
        asker: qSeg.speakerLabel || '提问方',
        question: qSeg.translatedText || qSeg.sourceText,
        responder: nextSeg?.speakerLabel || '主讲方',
        answer: nextSeg?.translatedText || nextSeg?.sourceText || '见本节详述',
        keyTakeaway: (nextSeg?.translatedText || qSeg.translatedText || '').slice(0, 48),
      };
    });

  const actionTimeline: ActionTimelineItem[] = bookmarks
    .filter((b) => b.kind === 'action' || b.kind === 'highlight')
    .slice(0, 6)
    .map((b) => ({
      timestamp: fmtTimestamp(b.timestampMs),
      kind: b.kind === 'action' ? 'action' : 'decision',
      owner: sceneType === 'classroom' ? '课后复习' : '待定负责人',
      description: b.note || '重点跟进事项',
      deadline: '近期完成',
    }));

  // Auto-detect implicit homework / deadlines / exam alerts / meeting decisions from speech
  for (const seg of segments) {
    const combined = `${seg.sourceText} ${seg.translatedText}`;
    if (actionTimeline.length < 6 && /(?:homework|assignment|implement|submit|deadline|by friday|by monday|作业|提交|截止|完成|决定|决议|负责|安排|必考|期中|期末)/i.test(combined)) {
      const isExam = /(?:exam|midterm|final|必考|考点|期中|期末)/i.test(combined);
      actionTimeline.push({
        timestamp: fmtTimestamp(seg.startMs),
        kind: isExam ? 'milestone' : 'action',
        owner: isExam ? '核心考点' : sceneType === 'classroom' ? '全体学生' : seg.speakerLabel || '执行人',
        description: (seg.translatedText || seg.sourceText).slice(0, 120),
        deadline: /(?:friday|周五)/i.test(combined) ? '本周五前' : isExam ? '考前重点掌握' : '近期跟进',
      });
    }
  }

  // Extract domain/technical terms automatically (multi-word capitalized technical phrases & acronyms)
  const glossaryMap = new Map<string, DossierGlossaryTerm>();
  const stopWords = new Set(['Welcome', 'Today', 'Professor', 'Great', 'Please', 'Because', 'This', 'That', 'There', 'Here', 'Hello', 'Thank']);
  for (const seg of segments) {
    const matches = seg.sourceText.match(/\b(?:[A-Z][a-zA-Z0-9-]*(?:\s+[A-Z][a-zA-Z0-9-]*){0,3}|[A-Z]{2,6}s?)\b/g) || [];
    for (const rawTerm of matches) {
      const term = rawTerm.trim();
      if (term.length < 3 || stopWords.has(term) || glossaryMap.has(term.toLowerCase())) continue;
      if (!/[A-Za-z]/.test(term)) continue;
      glossaryMap.set(term.toLowerCase(), {
        term,
        translation: (seg.translatedText || term).slice(0, 44),
        sourceLanguage: normalizeLangCode(seg.sourceLanguage || 'en'),
        definition: `出现于 ${fmtTimestamp(seg.startMs)}（${seg.speakerLabel || '主讲人'}）语段核心概念`,
        example: seg.sourceText.slice(0, 110),
      });
      if (glossaryMap.size >= 8) break;
    }
    if (glossaryMap.size >= 8) break;
  }
  const glossary = Array.from(glossaryMap.values());

  // Build interactive comprehension self-test quiz from Q&A + exam highlights + glossary
  const selfTestQuiz: DossierQuizItem[] = [];
  if (qaPairs[0]) {
    selfTestQuiz.push({
      id: 'q1',
      kind: 'short_answer',
      question: qaPairs[0].question,
      answer: qaPairs[0].answer,
      explanation: `源自 ${qaPairs[0].timestamp} 现场问答核心解析。`,
    });
  }
  if (glossary.length >= 2) {
    const primary = glossary[0];
    selfTestQuiz.push({
      id: 'q2',
      kind: 'mcq',
      question: `本场内容中，关于专业术语「${primary.term}」的核心语境最准确的是哪一项？`,
      options: [
        primary.translation,
        '仅用于会后寒暄与开场白',
        '与本场核心主题无直接关联',
        '已被主讲人完全否定并弃用',
      ],
      correctIndex: 0,
      answer: primary.translation,
      explanation: `原文例句：${primary.example || primary.term}`,
    });
  }
  if (chapters[0]) {
    selfTestQuiz.push({
      id: `q${selfTestQuiz.length + 1}`,
      kind: 'short_answer',
      question: `请结合本场「${title}」，用自己的话复述最核心的知识点与落地行动。`,
      answer: chapters[0].examFocusPoints[0] || chapters[0].synthesizedProse.slice(0, 120),
      explanation: '建议合上讲义进行主动回忆，对照思维导图查漏补缺。',
    });
  }

  const cornellPairs: CornellParallelRow[] = segments.map((seg) => ({
    timestamp: fmtTimestamp(seg.startMs),
    speaker: seg.speakerLabel || (seg.direction === 'A' ? '主讲方' : '互动方'),
    sourceLanguage: seg.sourceLanguage || 'auto',
    targetLanguage: seg.targetLanguage || session.targetLanguage || 'zh',
    original: seg.sourceText,
    translation: seg.translatedText,
    marginCue: bmBySeg.get(seg.id)?.note || (seg.translatedText || seg.sourceText).slice(0, 20),
    isHighlight: Boolean(bmBySeg.get(seg.id)),
  }));

  const mindMapBranches: MindMapBranch[] = chapters.slice(0, 4).map((c) => ({
    title: c.heading.replace(/^第 \d+ 节 · /, ''),
    emphasis: c.timeRange,
    children: c.examFocusPoints.slice(0, 3),
  }));
  if (qaPairs.length > 0) {
    mindMapBranches.push({
      title: sceneType === 'classroom' ? '师生核心问答' : '关键议题讨论',
      emphasis: `${qaPairs.length} 组问答`,
      children: qaPairs.slice(0, 3).map((q) => q.question.slice(0, 28)),
    });
  }
  if (glossary.length > 0) {
    mindMapBranches.push({
      title: '双语专业术语',
      emphasis: `${glossary.length} 个词条`,
      children: glossary.slice(0, 3).map((g) => g.term),
    });
  }
  if (actionTimeline.length > 0) {
    mindMapBranches.push({
      title: sceneType === 'classroom' ? '考点与课后作业' : '决议与行动待办',
      emphasis: `${actionTimeline.length} 项跟进`,
      children: actionTimeline.slice(0, 3).map((a) => `${a.deadline} · ${a.description.slice(0, 20)}`),
    });
  }

  return {
    sessionId: session.id,
    title,
    subtitle: sceneType === 'classroom'
      ? 'ONE 独一智声 · 课堂知识重构讲义与复习手册'
      : sceneType === 'meeting'
        ? 'ONE 独一智声 · 国际会议执行纪要与决议追踪'
        : 'ONE 独一智声 · 跨语种同传精编纪要',
    sceneType,
    generatedAt: new Date().toISOString(),
    durationLabel: formatDurationLabel(
      session.durationSec || Math.max(10, (segments[segments.length - 1]?.endMs || 0) / 1000),
    ),
    languagesDetected: Array.from(langSet),
    speakerStats,
    executiveSummary: [
      segments.length > 0
        ? `本次${sceneType === 'classroom' ? '课堂' : sceneType === 'meeting' ? '会议' : '对话'}共收录 ${segments.length} 条核心语段，已按语义逻辑重新整合为 ${chapters.length} 个结构化章节，并自动提炼 ${glossary.length} 条专业术语与 ${actionTimeline.length} 项关键跟进节点。`
        : '本次会话尚无完整转录语段。',
    ],
    coreTakeaways: chapters.slice(0, 4).map((c) => c.examFocusPoints[0] || c.heading),
    mindMap: {
      centralTopic: title.slice(0, 24),
      branches: mindMapBranches.slice(0, 6),
    },
    chapters,
    qaPairs,
    actionTimeline,
    glossary,
    selfTestQuiz,
    reviewSchedule: [
      { stage: '第 1 天 · 当晚即时回顾', focus: '通读核心摘要与思维导图', checklist: ['核对老师划重点段落', '复习双语专业术语表'] },
      { stage: '第 3 天 · 主动回忆强化', focus: '独立完成随堂自测题', checklist: ['遮盖右侧译文复述关键概念', '回看师生问答要点'] },
      { stage: '第 7 天 · 跨章知识联结', focus: '重绘思维导图主干', checklist: ['将高频术语导入 FSRS 闪卡长期巩固'] },
    ],
    cornellPairs,
    provider: 'ONE Sovereign Structural Synthesizer',
  };
}

/**
 * Main AI Editorial Pipeline: transforms fragmented speech segments into a complete
 * publication-grade Knowledge Dossier using free-tier Gemini 4 Hydrogen -> User's own aiGateway.
 */
export async function synthesizePublicationDossier(opts: {
  session: InterpreterSessionRow;
  segments: InterpreterTranscriptSegmentRow[];
  bookmarks: InterpreterBookmarkRow[];
  ownerUserId: string;
  customTitle?: string;
  sceneOverride?: 'classroom' | 'meeting' | 'call' | 'realtime';
  forceRegenerate?: boolean;
}): Promise<PublicationDossier> {
  const { session, segments, bookmarks, ownerUserId, customTitle, forceRegenerate } = opts;
  const sceneType = opts.sceneOverride || normalizeSceneType(session.mode);

  if (!forceRegenerate) {
    const cached = getCachedPublicationDossier(session.id, ownerUserId);
    if (cached && (!customTitle || cached.title === customTitle)) {
      return cached;
    }
  }

  const fallback = buildDeterministicFallbackDossier(session, segments, bookmarks, sceneType, customTitle);
  if (segments.length === 0) {
    savePublicationDossier(ownerUserId, fallback);
    return fallback;
  }

  const targetLang = normalizeLangCode(session.targetLanguage || session.myLanguage || 'zh');
  const langName = getLanguageSpec(targetLang)?.nameZh || '简体中文';
  const bmMap = new Map<string, string>();
  for (const b of bookmarks) {
    if (b.segmentId) bmMap.set(b.segmentId, `[${b.kind.toUpperCase()}: ${b.note || '用户标重点'}]`);
  }

  const transcriptText = segments
    .slice(0, 140)
    .map((s, idx) => {
      const tag = bmMap.get(s.id) ? ` ${bmMap.get(s.id)}` : '';
      return `#${idx + 1} [${fmtTimestamp(s.startMs)}] (${s.speakerLabel || (s.direction === 'A' ? '主讲方' : '互动方')} | ${s.sourceLanguage}->${s.targetLanguage})${tag}\nRAW: ${s.sourceText}\nTR: ${s.translatedText}`;
    })
    .join('\n');

  const sceneGuidance =
    sceneType === 'classroom'
      ? 'This is a UNIVERSITY CLASSROOM / LECTURE. Re-author the professor/teacher speech into an extraordinary academic study monograph! Clearly separate Teacher Explanations from Student Questions, extract exam-likely key concepts ("老师划重点"), generate realistic study quiz questions, and build an Ebbinghaus review plan.'
      : sceneType === 'meeting'
        ? 'This is an EXECUTIVE / PROJECT MEETING. Re-author into a board-ready Executive Dossier! Clearly distill strategic decisions, owners, deadlines, open Q&A debates, and bilingual business terms.'
        : 'Re-author the bilingual spoken session into a polished, cohesive editorial brief with clear thematic sections, glossary, mind map, and structured review takeaways.';

  const sysPrompt = [
    `You are the Chief Editorial Synthesizer for ONE 独一智声 Publication Studio. Output primary prose in ${langName}.`,
    sceneGuidance,
    'CRITICAL RULE: NEVER reproduce raw fragmented chat bubbles in the chapters! Merge consecutive thoughts, remove spoken fillers, and write crisp, publication-grade paragraphs.',
    'Return ONLY a single valid JSON object with this exact shape:',
    `{
      "title": "Refined publication title (concise & authoritative)",
      "subtitle": "Editorial subtitle",
      "executiveSummary": ["Paragraph 1 (thesis & scope)", "Paragraph 2 (core arguments/findings)", "Paragraph 3 (practical takeaway/next steps)"],
      "coreTakeaways": ["Key takeaway 1", "Key takeaway 2", "Key takeaway 3", "Key takeaway 4"],
      "mindMap": {
        "centralTopic": "Short central node (<= 16 chars)",
        "branches": [
          { "title": "Branch 1", "emphasis": "key tag", "children": ["Leaf 1", "Leaf 2", "Leaf 3"] }
        ]
      },
      "chapters": [
        {
          "index": 1,
          "heading": "Chapter title",
          "timeRange": "00:00 – 06:30",
          "synthesizedProse": "Cohesive, deeply rewritten prose summarizing this thematic block...",
          "examFocusPoints": ["Teacher highlighted key point / exam focus 1", "Key point 2"],
          "goldenQuotes": [{ "speaker": "主讲老师", "timestamp": "02:15", "quote": "Original impactful quote", "translation": "Polished translation" }]
        }
      ],
      "qaPairs": [
        { "timestamp": "04:10", "asker": "学生/提问方", "question": "Clear question", "responder": "主讲老师", "answer": "Synthesized clear answer", "keyTakeaway": "One-line insight" }
      ],
      "actionTimeline": [
        { "timestamp": "08:40", "kind": "decision|action|milestone", "owner": "负责人/学生", "description": "Concrete decision or follow-up task", "deadline": "时间节点" }
      ],
      "glossary": [
        { "term": "Original foreign/domain term", "translation": "Accurate translation", "sourceLanguage": "en/ar/ja/...", "phonetic": "optional IPA/reading", "definition": "Concise contextual meaning", "example": "Short example from session" }
      ],
      "selfTestQuiz": [
        { "id": "q1", "kind": "mcq", "question": "Thoughtful comprehension question?", "options": ["A...", "B...", "C...", "D..."], "correctIndex": 0, "answer": "A...", "explanation": "Why this is right" },
        { "id": "q2", "kind": "short_answer", "question": "Open reflection / synthesis question?", "answer": "Model concise answer", "explanation": "Key grading rubric points" }
      ],
      "reviewSchedule": [
        { "stage": "第 1 天 · 当晚即时巩固", "focus": "Core thesis & terms", "checklist": ["Task 1", "Task 2"] },
        { "stage": "第 3 天 · 主动回忆自测", "focus": "Quiz & Q&A recall", "checklist": ["Task 1", "Task 2"] },
        { "stage": "第 7 天 · 结构迁移复盘", "focus": "Mind map reconstruction", "checklist": ["Task 1", "Task 2"] }
      ],
      "cornellCues": ["Short 4-10 char Cornell left/right margin cue for segment #1", "..."]
    }`,
  ].join('\n');

  const userPrompt = [
    customTitle ? `Requested Title: ${customTitle}` : `Session Title: ${session.title}`,
    `Total Segments: ${segments.length}`,
    `Transcript:\n${transcriptText.slice(0, 26000)}`,
  ].join('\n\n');

  const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Dossier synthesis timeout ${ms}ms`)), ms);
      promise.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        },
      );
    });

  let parsed: Record<string, any> | null = null;
  let usedProvider = 'none';

  const ai = getGeminiClient();
  if (ai) {
    for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'] as const) {
      for (let retry = 0; retry < 3; retry++) {
        try {
          const resp = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: userPrompt,
              config: {
                systemInstruction: sysPrompt,
                thinkingConfig: {
                  thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                },
                responseMimeType: 'application/json',
              },
            }),
            modelName === 'gemini-3.5-flash-lite' ? 24_000 : 18_000,
          );
          parsed = extractJsonSafe(String(resp.text || ''));
          if (parsed) {
            usedProvider = `ONE Sovereign · ${modelName}`;
            break;
          }
          break;
        } catch (err: any) {
          const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(String(err?.message || ''));
          if (isTransient && retry < 2) {
            await new Promise((r) => setTimeout(r, 800 * (retry + 1)));
            continue;
          }
          break;
        }
      }
      if (parsed) break;
    }
  }

  if (!parsed) {
    try {
      const own = await withTimeout(invokeUserOwnAiJson(sysPrompt, userPrompt, 4096), 16_000);
      if (own.parsed) {
        parsed = own.parsed;
        usedProvider = `ONE Sovereign · ${own.provider}`;
      }
    } catch {
      // fall back cleanly to deterministic structural synthesizer
    }
  }

  if (!parsed) {
    savePublicationDossier(ownerUserId, fallback);
    return fallback;
  }

  const cues: string[] = Array.isArray(parsed.cornellCues)
    ? parsed.cornellCues.map((c: any) => String(c || '').trim())
    : [];

  const cornellPairs: CornellParallelRow[] = fallback.cornellPairs.map((row, idx) => ({
    ...row,
    marginCue: cues[idx] || row.marginCue,
  }));

  const dossier: PublicationDossier = {
    sessionId: session.id,
    title: customTitle?.trim() || String(parsed.title || fallback.title).trim(),
    subtitle: String(parsed.subtitle || fallback.subtitle).trim(),
    sceneType,
    generatedAt: new Date().toISOString(),
    durationLabel: fallback.durationLabel,
    languagesDetected: fallback.languagesDetected,
    speakerStats: fallback.speakerStats,
    executiveSummary:
      Array.isArray(parsed.executiveSummary) && parsed.executiveSummary.length > 0
        ? parsed.executiveSummary.map((x: any) => String(x || '').trim()).filter(Boolean)
        : fallback.executiveSummary,
    coreTakeaways:
      Array.isArray(parsed.coreTakeaways) && parsed.coreTakeaways.length > 0
        ? parsed.coreTakeaways.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 6)
        : fallback.coreTakeaways,
    mindMap:
      parsed.mindMap && Array.isArray(parsed.mindMap.branches) && parsed.mindMap.branches.length > 0
        ? {
            centralTopic: String(parsed.mindMap.centralTopic || parsed.title || fallback.title).trim().slice(0, 32),
            branches: parsed.mindMap.branches.slice(0, 6).map((b: any) => ({
              title: String(b?.title || '').trim(),
              emphasis: b?.emphasis ? String(b.emphasis).trim() : undefined,
              children: Array.isArray(b?.children)
                ? b.children.map((c: any) => String(c || '').trim()).filter(Boolean).slice(0, 4)
                : [],
            })).filter((b: MindMapBranch) => b.title),
          }
        : fallback.mindMap,
    chapters:
      Array.isArray(parsed.chapters) && parsed.chapters.length > 0
        ? parsed.chapters.slice(0, 10).map((c: any, i: number) => ({
            index: Number(c?.index || i + 1),
            heading: String(c?.heading || `第 ${i + 1} 章`).trim(),
            timeRange: String(c?.timeRange || '').trim(),
            synthesizedProse: String(c?.synthesizedProse || '').trim(),
            examFocusPoints: Array.isArray(c?.examFocusPoints)
              ? c.examFocusPoints.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 5)
              : [],
            goldenQuotes: Array.isArray(c?.goldenQuotes)
              ? c.goldenQuotes.slice(0, 3).map((q: any) => ({
                  speaker: String(q?.speaker || '主讲人').trim(),
                  timestamp: String(q?.timestamp || '').trim(),
                  quote: String(q?.quote || '').trim(),
                  translation: q?.translation ? String(q.translation).trim() : undefined,
                })).filter((q: any) => q.quote)
              : [],
          })).filter((c: PublicationChapter) => c.synthesizedProse || c.heading)
        : fallback.chapters,
    qaPairs: Array.isArray(parsed.qaPairs)
      ? parsed.qaPairs.slice(0, 8).map((q: any) => ({
          timestamp: String(q?.timestamp || '').trim(),
          asker: String(q?.asker || '提问方').trim(),
          question: String(q?.question || '').trim(),
          responder: String(q?.responder || '主讲方').trim(),
          answer: String(q?.answer || '').trim(),
          keyTakeaway: String(q?.keyTakeaway || '').trim(),
        })).filter((q: StructuredQaItem) => q.question && q.answer)
      : fallback.qaPairs,
    actionTimeline: Array.isArray(parsed.actionTimeline)
      ? parsed.actionTimeline.slice(0, 10).map((a: any) => ({
          timestamp: String(a?.timestamp || '').trim(),
          kind: a?.kind === 'decision' || a?.kind === 'milestone' ? a.kind : 'action',
          owner: String(a?.owner || '待定').trim(),
          description: String(a?.description || '').trim(),
          deadline: String(a?.deadline || '待定').trim(),
        })).filter((a: ActionTimelineItem) => a.description)
      : fallback.actionTimeline,
    glossary: Array.isArray(parsed.glossary)
      ? parsed.glossary.slice(0, 20).map((g: any) => ({
          term: String(g?.term || '').trim(),
          translation: String(g?.translation || '').trim(),
          sourceLanguage: normalizeLangCode(g?.sourceLanguage || 'en'),
          phonetic: g?.phonetic ? String(g.phonetic).trim() : undefined,
          definition: String(g?.definition || '').trim(),
          example: g?.example ? String(g.example).trim() : undefined,
        })).filter((g: DossierGlossaryTerm) => g.term && g.translation)
      : [],
    selfTestQuiz: Array.isArray(parsed.selfTestQuiz)
      ? parsed.selfTestQuiz.slice(0, 6).map((q: any, i: number): DossierQuizItem => ({
          id: String(q?.id || `q${i + 1}`),
          kind: q?.kind === 'short_answer' ? 'short_answer' : 'mcq',
          question: String(q?.question || '').trim(),
          options: Array.isArray(q?.options) ? q.options.map((o: any) => String(o || '').trim()).slice(0, 4) : undefined,
          correctIndex: typeof q?.correctIndex === 'number' ? q.correctIndex : 0,
          answer: String(q?.answer || '').trim(),
          explanation: String(q?.explanation || '').trim(),
        })).filter((q: DossierQuizItem) => Boolean(q.question))
      : [],
    reviewSchedule:
      Array.isArray(parsed.reviewSchedule) && parsed.reviewSchedule.length > 0
        ? parsed.reviewSchedule.slice(0, 4).map((r: any) => ({
            stage: String(r?.stage || '').trim(),
            focus: String(r?.focus || '').trim(),
            checklist: Array.isArray(r?.checklist)
              ? r.checklist.map((c: any) => String(c || '').trim()).filter(Boolean).slice(0, 4)
              : [],
          })).filter((r: ReviewScheduleStage) => r.stage)
        : fallback.reviewSchedule,
    cornellPairs,
    provider: usedProvider,
  };

  // Self-learning loop: persist newly distilled domain glossary into user's long-term term memory!
  if (dossier.glossary.length > 0 && !ownerUserId.startsWith('guest:')) {
    upsertUserGlossaryTerms(
      ownerUserId,
      dossier.glossary.map((g) => ({
        source: g.term,
        target: g.translation,
        domainTag: sceneType,
        note: g.definition,
      })),
    );
  }

  savePublicationDossier(ownerUserId, dossier);
  return dossier;
}

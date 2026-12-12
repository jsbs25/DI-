// ONE LANGUAGE INTELLIGENCE —— 前端 API 客户端（/api/language-intel/*）
// 与 architecture.md 的 REST 清单一一对应；类型与 language.db 数据表对齐（服务端 snake_case 行在此统一转 camelCase、*_json 字段自动解析）。
// 接入说明：与语言中心现有接口共用同一同源会话（Cookie），不带 Authorization 头；服务端全部接口要求登录并按 user_id 隔离。
// 诚实边界：内部分级（A1–C1）是 ONE 内部学习分级、非官方成绩；发音比对是「识别匹配度」、不是音素级发音评分。
// 声音：本目录不做 TTS；朗读统一走现有 expressiveSpeech（谷歌声音链路），见各组件的 speak 调用。
// 学习数据一律走本文件调服务端，不直连 localStorage 存学习数据（陪练偏好 tutorPrefs 除外，那是既有偏好存储）。

import type { CSSProperties } from 'react';
import { parseReviewCounts } from './reviewCounts.ts';

export const LANGUAGE_INTEL_BASE = '/api/language-intel';

export class LanguageIntelApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'LanguageIntelApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${LANGUAGE_INTEL_BASE}${path}`, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; message?: string; code?: string };
    throw new LanguageIntelApiError(body.error || body.message || `请求失败（${res.status}）`, res.status, body.code);
  }
  // 语言中心既有接口用 { success:false, error } 表达业务失败；统一在此转成异常，中文错误文案透传给界面
  const body = (data ?? {}) as { success?: boolean; error?: string; message?: string };
  if (body.success === false) {
    throw new LanguageIntelApiError(body.error || body.message || '请求失败，请稍后再试。', res.status);
  }
  return data as T;
}

const get = <T,>(path: string) => request<T>(path, { method: 'GET' });
const post = <T,>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T,>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });

// 服务端返回 snake_case 原始行；前端类型为 camelCase。此处统一映射（含 *_json 字段解析）。
function camelizeRow<T>(row: unknown): T {
  if (!row || typeof row !== 'object') return row as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    if (k.endsWith('_json') && typeof v === 'string') {
      const base = k.slice(0, -5).replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      try { out[base] = JSON.parse(v); } catch { out[base] = v; }
      continue;
    }
    const camel = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    out[camel] = v;
  }
  return out as T;
}
const camelizeList = <T,>(rows: unknown): T[] => (Array.isArray(rows) ? rows.map((r) => camelizeRow<T>(r)) : []);

// 从响应体取命名键（兼容 { profile } / { items } / 直接对象三种服务端写法）
function pick<T>(body: Record<string, unknown>, ...keys: string[]): T {
  for (const k of keys) {
    if (body[k] !== undefined) return body[k] as T;
  }
  return body as T;
}

// ---------------------------------------------------------------------------
// 类型定义（与 architecture.md 数据表一一对应）
// ---------------------------------------------------------------------------

/** ONE 内部学习分级（学习参考分级，不是官方考试成绩） */
export type InternalLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export type SkillKey = 'listening' | 'speaking' | 'reading' | 'writing' | 'vocabulary' | 'grammar' | 'pronunciation';

/** 七项技能分（0–100） */
export type SkillScores = Partial<Record<SkillKey, number>>;

export const SKILL_LABEL_ZH: Record<SkillKey, string> = {
  listening: '听力',
  speaking: '口语',
  reading: '阅读',
  writing: '写作',
  vocabulary: '词汇',
  grammar: '语法',
  pronunciation: '发音',
};
export const SKILL_KEYS: SkillKey[] = ['listening', 'speaking', 'reading', 'writing', 'vocabulary', 'grammar', 'pronunciation'];

export interface LearnerProfile {
  userId?: string;
  targetLang: string;
  nativeLang?: string;
  goal?: string;
  internalLevel?: InternalLevel | string;
  skillScores: SkillScores;
  mastered?: string[];
  weakPoints?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface PlacementQuestion {
  id: string;
  skill: SkillKey | string;
  /** choice 选择 / fill 填空 / listening_read 听力朗读（听音频后选或读） */
  type: 'choice' | 'fill' | 'listening_read' | string;
  promptZh: string;
  promptTarget?: string;
  audioText?: string;
  options?: string[];
  points?: number;
}

export interface PlacementStartResult {
  sessionId?: string;
  targetLang: string;
  questions: PlacementQuestion[];
}

export interface PlacementSubmitResult {
  internalLevel: InternalLevel | string;
  skillScores: SkillScores;
  profile?: LearnerProfile;
  summaryZh?: string;
}

export interface PathStage {
  id?: string;
  title: string;
  goal: string;
  vocabulary?: string[];
  grammar?: string[];
  /** 四项训练要求（听/说/读/写各自要练什么） */
  training?: Partial<Record<'listening' | 'speaking' | 'reading' | 'writing', string>>;
  status?: 'done' | 'current' | 'upcoming' | string;
}

export interface LearningPath {
  id?: string;
  targetLang: string;
  goal?: string;
  internalLevel?: InternalLevel | string;
  stages: PathStage[];
  status?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DailyTask {
  id: string;
  pathId?: string;
  taskDate?: string;
  kind: string;
  title: string;
  payload?: Record<string, unknown>;
  status: 'pending' | 'done' | string;
  result?: Record<string, unknown>;
  doneAt?: string;
}

export interface TeacherExplainResult {
  explanation: string;
  examples?: { target: string; translation?: string }[];
}

export interface SpeakingReport {
  scenario?: string;
  expression?: string;
  grammar?: string;
  vocabulary?: string;
  fluency?: string;
  pronunciationIssues?: string[];
  suggestions?: string[];
  errors?: { original: string; corrected: string; explanation?: string }[];
  scores?: SkillScores;
}

export interface PronunciationCheckResult {
  /** 识别匹配度 0–100（识别文本与目标文本的匹配程度，不是音素级发音评分） */
  matchScore: number;
  targetText: string;
  recognizedText: string;
  feedback?: string;
  wordResults?: { word: string; matched: boolean }[];
  tips?: string[];
}

export interface ListeningSentence {
  text: string;
  translation?: string;
  transliteration?: string;
}

export interface ListeningMaterial {
  id: string;
  targetLang: string;
  level?: string;
  kind?: string;
  title: string;
  sentences: ListeningSentence[];
  source?: string;
  createdAt?: string;
}

export interface DictationResult {
  score: number;
  errors?: { expected: string; got: string; explanation?: string; category?: string }[];
  feedback?: string;
}

export interface ReadingMaterial {
  id?: string;
  targetLang: string;
  level?: string;
  title: string;
  sentences: ListeningSentence[];
  questions?: { id: string; promptZh: string; options?: string[]; answerIndex?: number; explanation?: string }[];
}

export interface ReadingAnalyzeResult {
  text: string;
  translation?: string;
  definition?: string;
  grammar?: string;
  pronunciation?: string;
  partOfSpeech?: string;
}

export type WritingKind = 'sentence' | 'rewrite' | 'paragraph' | 'diary' | 'email' | 'essay';

export const WRITING_KIND_LABEL_ZH: Record<WritingKind, string> = {
  sentence: '造句',
  rewrite: '改写',
  paragraph: '段落',
  diary: '日记',
  email: '邮件',
  essay: '作文',
};

export interface WritingScores {
  spelling?: number;
  grammar?: number;
  vocabulary?: number;
  structure?: number;
  naturalness?: number;
}

export interface WritingIssue {
  original: string;
  corrected?: string;
  reason?: string;
  category?: string;
}

export interface WritingCheckResult {
  scores: WritingScores;
  issues: WritingIssue[];
  revisedText?: string;
  summary?: string;
}

export interface WritingRecord {
  id: string;
  targetLang: string;
  kind: WritingKind | string;
  originalText: string;
  revisedText?: string;
  feedback?: WritingCheckResult;
  score?: WritingScores;
  createdAt?: string;
}

export interface GrammarTopic {
  id: string;
  title: string;
  titleTarget?: string;
  level?: string;
  /** MSA 现代标准阿拉伯语 / dialect 方言 / general 通用 —— 严格区分标注 */
  register: 'MSA' | 'dialect' | 'general' | string;
  summary?: string;
  status?: string;
  score?: number;
}

export interface GrammarExplainResult {
  topicId: string;
  explanation: string;
  examples?: { target: string; translation?: string; note?: string }[];
}

export interface GrammarExerciseQuestion {
  id: string;
  promptZh: string;
  promptTarget?: string;
  type?: 'choice' | 'fill' | string;
  options?: string[];
}

export interface GrammarExerciseResult {
  questions?: GrammarExerciseQuestion[];
  graded?: { id: string; correct: boolean; correctAnswer?: string; explanation?: string }[];
  score?: number;
}

export type MasteryState = 'new' | 'learning' | 'mastered' | 'forgetting' | 'error_prone' | 'stale';

export const MASTERY_LABEL_ZH: Record<string, string> = {
  new: '新词',
  learning: '正在学习',
  mastered: '已掌握',
  forgetting: '容易遗忘',
  error_prone: '经常答错',
  stale: '长期未复习',
};

export interface VocabCard {
  id: string;
  targetLang: string;
  word: string;
  pos?: string;
  definition?: string;
  pronunciation?: string;
  examples?: { target: string; translation?: string }[] | string[];
  synonyms?: string[];
  antonyms?: string[];
  root?: string;
  forms?: string[] | Record<string, string>;
  collocations?: string[];
  repetitions?: number;
  intervalDays?: number;
  easeFactor?: number;
  dueAt?: string;
  masteryState: MasteryState | string;
  correctCount?: number;
  wrongCount?: number;
  lastReviewedAt?: string;
  createdAt?: string;
  /** Round 1B：当前调度器（FSRS / SM-2） */
  scheduler?: 'fsrs' | 'sm2' | string;
  /** Round 1B：FSRS 四档间隔预览（服务端计算） */
  preview?: FsrsPreview | null;
}

/** FSRS 四档间隔预览项（服务端 fsrs.ts 同名结构） */
export interface FsrsPreviewItem {
  dueAt: string;
  scheduledDays: number;
  label: string;
}

export type FsrsPreview = Record<'again' | 'hard' | 'good' | 'easy', FsrsPreviewItem>;

/** 错题复习条目（lang_error_log + FSRS 排期） */
export interface ErrorReviewItem {
  id: string;
  lang?: string;
  skill?: string;
  original: string;
  corrected: string;
  explanation?: string;
  category?: string;
  occurredAt?: string;
  resolved?: boolean;
  dueAt?: string;
  preview?: FsrsPreview | null;
}

/** 今日复习队列（生词 + 错题） */
export interface TodayReviewQueue {
  vocab: VocabCard[];
  errors: ErrorReviewItem[];
  counts: { vocabDue: number; errorDue: number; total: number };
  scheduler?: string;
  generatedAt?: string;
}

export interface ReviewCounts {
  vocabDue: number;
  errorDue: number;
  total: number;
}

export interface VocabularyStats {
  total?: number;
  mastered?: number;
  learning?: number;
  forgetting?: number;
  errorProne?: number;
  stale?: number;
  dueToday?: number;
}

export interface AssessmentRecord {
  id: string;
  targetLang: string;
  kind: 'placement' | 'stage' | 'single' | 'comprehensive' | 'mock' | string;
  skillScores: SkillScores;
  detail?: Record<string, unknown>;
  createdAt?: string;
}

export interface ErrorLogItem {
  id?: string;
  skill?: string;
  original: string;
  corrected?: string;
  explanation?: string;
  category?: string;
  occurredAt?: string;
  resolved?: boolean;
  count?: number;
}

export interface AssessmentOverview {
  targetLang: string;
  internalLevel?: InternalLevel | string;
  skillScores: SkillScores;
  /** 历史评估（进步曲线数据源，按时间升序或降序均可，前端会排序） */
  history: AssessmentRecord[];
  /** 常犯错误 Top 列表 */
  topErrors: ErrorLogItem[];
  vocabularyStats?: VocabularyStats;
  studyDays?: number;
  totalEvents?: number;
}

export interface StudyEvent {
  id?: string;
  kind: string;
  summary?: string;
  createdAt?: string;
}

export interface LibraryBridgeResult {
  vocabulary?: { word: string; definition?: string }[];
  grammarPoints?: string[];
  listening?: ListeningMaterial;
  reading?: ReadingMaterial;
  writingPrompt?: string;
  speakingPrompt?: string;
  summary?: string;
}

export interface LibraryPracticePack {
  docId: string;
  docTitle: string;
  chapterId: string | null;
  chapterTitle: string;
  lang: string;
  savedWords: string[];
  skippedWords: string[];
  grammarPoints: Array<{ title: string; explanation: string; example?: string }>;
  listening: { materialId: string | null; title: string; sentences: string[]; persisted: boolean };
  speakingPrompts: string[];
  readingQuestions: Array<{ question: string; answer?: string }>;
  writingTask: { title: string; instruction: string };
  source: 'ai' | 'fallback';
  savedToArchive?: boolean;
  archiveId?: string | null;
  notice: string;
}

export interface SavedLibraryPracticePack {
  id: string;
  sourceBookId: string;
  bookTitle: string;
  chapterId: string | null;
  chapterTitle: string;
  targetLang: string;
  createdAt: string;
  updatedAt: string;
  pack: LibraryPracticePack;
}

// ---------------------------------------------------------------------------
// 接口（与 architecture.md REST 清单一一对应，全部需登录）
// ---------------------------------------------------------------------------

export const languageIntelApi = {
  // 开关状态（前端决定是否显示新入口；开关关时服务端不挂载路由，本调用会 404，上层按「未启用」处理）
  status: () => get<{ enabled: boolean }>('/status'),

  // 学习档案
  getProfile: async (lang?: string): Promise<LearnerProfile | null> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/profile${qs}`);
    const raw = pick<unknown>(r, 'profile');
    if (!raw || typeof raw !== 'object') return null;
    const p = camelizeRow<LearnerProfile>(raw);
    return { ...p, skillScores: p.skillScores ?? {} };
  },
  updateProfile: async (input: { targetLang?: string; nativeLang?: string; goal?: string }): Promise<LearnerProfile> => {
    const r = await put<Record<string, unknown>>('/profile', input);
    const p = camelizeRow<LearnerProfile>(pick(r, 'profile'));
    return { ...p, skillScores: p.skillScores ?? {} };
  },

  // 入学水平测试
  startPlacement: async (input: { targetLang: string }): Promise<PlacementStartResult> => {
    const r = await post<Record<string, unknown>>('/placement/start', input);
    return {
      sessionId: (r.sessionId as string) || (r.session_id as string) || undefined,
      targetLang: (r.targetLang as string) || (r.target_lang as string) || input.targetLang,
      questions: camelizeList<PlacementQuestion>(pick(r, 'questions')),
    };
  },
  submitPlacement: async (input: {
    targetLang: string;
    sessionId?: string;
    answers: Record<string, string>;
  }): Promise<PlacementSubmitResult> => {
    const r = await post<Record<string, unknown>>('/placement/submit', input);
    const rawProfile = (r.profile as unknown) ?? undefined;
    return {
      internalLevel: (r.internalLevel as string) || (r.internal_level as string) || '',
      skillScores: ((r.skillScores ?? r.skill_scores) as SkillScores) ?? {},
      profile: rawProfile ? camelizeRow<LearnerProfile>(rawProfile) : undefined,
      summaryZh: (r.summaryZh as string) || (r.summary_zh as string) || undefined,
    };
  },

  // 学习路线与每日任务
  generatePath: async (input: { targetLang: string; goal?: string }): Promise<LearningPath> => {
    const r = await post<Record<string, unknown>>('/path/generate', input);
    const p = camelizeRow<LearningPath>(pick(r, 'path'));
    return { ...p, stages: p.stages ?? [] };
  },
  getPath: async (lang?: string): Promise<LearningPath | null> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/path${qs}`);
    const raw = pick<unknown>(r, 'path');
    if (!raw || typeof raw !== 'object') return null;
    const p = camelizeRow<LearningPath>(raw);
    return { ...p, stages: p.stages ?? [] };
  },
  getTodayTasks: async (lang?: string): Promise<DailyTask[]> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/tasks/today${qs}`);
    return camelizeList<DailyTask>(pick(r, 'tasks', 'items'));
  },
  completeTask: async (taskId: string, result?: Record<string, unknown>): Promise<DailyTask> => {
    const r = await post<Record<string, unknown>>(`/tasks/${encodeURIComponent(taskId)}/complete`, { result });
    return camelizeRow<DailyTask>(pick(r, 'task'));
  },

  // ONE AI 语言教师讲解（可带上下文）
  teacherExplain: (input: { targetLang: string; question: string; context?: string }) =>
    post<TeacherExplainResult>('/teacher/explain', input),

  // 口语会话 → 结构化报告（情景会话复用现有陪练，此处只做报告）
  speakingReport: (input: { targetLang: string; scenario?: string; transcript: { role: string; text: string }[] }) =>
    post<SpeakingReport>('/speaking/report', input),

  // 发音练习比对（识别匹配度，诚实标注：不是音素级发音评分）
  pronunciationCheck: (input: { targetLang: string; targetText: string; recognizedText: string }) =>
    post<PronunciationCheckResult>('/pronunciation/check', input),

  // 听力训练
  listListeningMaterials: async (lang?: string): Promise<ListeningMaterial[]> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/listening/materials${qs}`);
    return camelizeList<ListeningMaterial>(pick(r, 'materials', 'items')).map((m) => ({ ...m, sentences: m.sentences ?? [] }));
  },
  generateListening: async (input: { targetLang: string; level?: string; kind?: string; topic?: string }): Promise<ListeningMaterial> => {
    const r = await post<Record<string, unknown>>('/listening/generate', input);
    const m = camelizeRow<ListeningMaterial>(pick(r, 'material'));
    return { ...m, sentences: m.sentences ?? [] };
  },
  submitDictation: (input: { materialId: string; answers: Record<string, string> }) =>
    post<DictationResult>('/listening/dictation', input),

  // 阅读训练
  generateReading: async (input: { targetLang: string; level?: string; topic?: string }): Promise<ReadingMaterial> => {
    const r = await post<Record<string, unknown>>('/reading/generate', input);
    const m = camelizeRow<ReadingMaterial>(pick(r, 'material'));
    return { ...m, sentences: m.sentences ?? [] };
  },
  analyzeReading: (input: { targetLang: string; text: string; context?: string }) =>
    post<ReadingAnalyzeResult>('/reading/analyze', input),

  // 写作导师
  checkWriting: (input: { targetLang: string; kind: WritingKind; text: string }) =>
    post<WritingCheckResult>('/writing/check', input),
  listWritingRecords: async (lang?: string): Promise<WritingRecord[]> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/writing/records${qs}`);
    return camelizeList<WritingRecord>(pick(r, 'records', 'items'));
  },

  // 语法系统
  listGrammarTopics: async (lang?: string): Promise<GrammarTopic[]> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/grammar/topics${qs}`);
    return camelizeList<GrammarTopic>(pick(r, 'topics', 'items'));
  },
  explainGrammar: (input: { targetLang: string; topicId: string }) =>
    post<GrammarExplainResult>('/grammar/explain', input),
  grammarExercise: (input: {
    targetLang: string;
    topicId: string;
    mode: 'generate' | 'grade';
    answers?: Record<string, string>;
  }) => post<GrammarExerciseResult>('/grammar/exercise', input),

  // 词汇记忆（服务端 SRS）
  saveVocabulary: async (input: {
    targetLang: string;
    word: string;
    context?: string;
    definition?: string;
    pronunciation?: string;
    example?: string;
  }): Promise<VocabCard> => {
    const r = await post<Record<string, unknown>>('/vocabulary/save', input);
    return camelizeRow<VocabCard>(pick(r, 'card'));
  },
  listVocabulary: async (lang?: string, limit = 200): Promise<VocabCard[]> => {
    const qs = new URLSearchParams();
    if (lang) qs.set('lang', lang);
    qs.set('limit', String(limit));
    const r = await get<Record<string, unknown>>(`/vocabulary/list?${qs.toString()}`);
    return camelizeList<VocabCard>(pick(r, 'cards', 'items'));
  },
  getDueVocabulary: async (lang?: string): Promise<{ cards: VocabCard[]; stats?: VocabularyStats }> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/vocabulary/due${qs}`);
    return {
      cards: camelizeList<VocabCard>(pick(r, 'cards', 'items')),
      stats: (r.stats as VocabularyStats) ?? undefined,
    };
  },
  reviewVocabulary: async (input: { cardId: string; quality: number }): Promise<VocabCard> => {
    const r = await post<Record<string, unknown>>('/vocabulary/review', input);
    return camelizeRow<VocabCard>(pick(r, 'card'));
  },
  deleteVocabulary: (cardId: string) =>
    request<{ deleted: boolean }>(`/vocabulary/${encodeURIComponent(cardId)}`, { method: 'DELETE' }),

  // 今日复习队列（Round 1B：生词 + 错题，FSRS 排期）
  getTodayReviewQueue: async (lang?: string, limit = 50): Promise<TodayReviewQueue> => {
    const qs = new URLSearchParams();
    if (lang) qs.set('lang', lang);
    qs.set('limit', String(limit));
    const r = await get<Record<string, unknown>>(`/review/today?${qs.toString()}`);
    const q = (pick(r, 'queue') ?? {}) as Record<string, unknown>;
    return {
      vocab: camelizeList<VocabCard>(q.vocab),
      errors: camelizeList<ErrorReviewItem>(q.errors),
      counts: (q.counts as TodayReviewQueue['counts']) ?? { vocabDue: 0, errorDue: 0, total: 0 },
      scheduler: typeof q.scheduler === 'string' ? q.scheduler : undefined,
      generatedAt: typeof q.generatedAt === 'string' ? q.generatedAt : undefined,
    };
  },
  getReviewCounts: async (lang?: string): Promise<ReviewCounts> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/review/counts${qs}`);
    return parseReviewCounts(pick(r, 'counts'));
  },
  reviewErrorItem: async (input: { errorId: string; quality: number }): Promise<ErrorReviewItem> => {
    const r = await post<Record<string, unknown>>('/review/error', input);
    return camelizeRow<ErrorReviewItem>(pick(r, 'item'));
  },

  // 能力评估总览
  getAssessmentOverview: async (lang?: string): Promise<AssessmentOverview> => {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
    const r = await get<Record<string, unknown>>(`/assessment/overview${qs}`);
    const o = camelizeRow<AssessmentOverview>(pick(r, 'overview'));
    return {
      ...o,
      skillScores: o.skillScores ?? {},
      history: Array.isArray(o.history) ? o.history : [],
      topErrors: Array.isArray(o.topErrors) ? o.topErrors : [],
    };
  },

  // Library Intelligence 文档 → 语言练习包（字段名与后端 REST 契约一致）
  generateFromBook: async (input: { docId: string; targetLang: string; chapterId?: string }): Promise<LibraryPracticePack> => {
    const result = await post<{ pack: LibraryPracticePack }>('/library-bridge/generate', {
      documentId: input.docId,
      lang: input.targetLang,
      chapterId: input.chapterId,
    });
    if (!result?.pack) throw new LanguageIntelApiError('语言中心没有返回练习包。', 502);
    return result.pack;
  },
  // Existing Library bookshelf → Language Center. Server verifies owner/visibility and reads stored chapter text.
  generateFromLibraryBook: async (input: { bookId: string; targetLang: string; chapterId?: string }): Promise<LibraryPracticePack> => {
    const result = await post<{ pack: LibraryPracticePack }>('/library-bridge/generate-from-library-book', {
      bookId: input.bookId,
      lang: input.targetLang,
      chapterId: input.chapterId,
    });
    if (!result?.pack) throw new LanguageIntelApiError('语言中心没有返回练习包。', 502);
    return result.pack;
  },
  listLibraryPracticePacks: async (lang?: string, limit = 30): Promise<SavedLibraryPracticePack[]> => {
    const qs = new URLSearchParams();
    if (lang) qs.set('lang', lang);
    qs.set('limit', String(limit));
    const result = await get<{ packs?: SavedLibraryPracticePack[] }>(`/library-bridge/packs?${qs.toString()}`);
    return Array.isArray(result?.packs) ? result.packs : [];
  },
};

// ---------------------------------------------------------------------------
// RTL / 阿拉伯语工具（与现有 arabicTextNormalize 的判定口径一致，轻量复刻）
// ---------------------------------------------------------------------------

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const HEBREW_RE = /[\u0590-\u05FF]/;

export function isRtlText(text: string): boolean {
  if (!text) return false;
  const sample = text.slice(0, 400);
  const rtlCount = (sample.match(new RegExp(`${ARABIC_RE.source}|${HEBREW_RE.source}`, 'g')) ?? []).length;
  const ltrCount = (sample.match(/[A-Za-z\u4E00-\u9FFF]/g) ?? []).length;
  return rtlCount > 0 && rtlCount >= ltrCount;
}

export function isRtlLanguageCode(code?: string | null): boolean {
  if (!code) return false;
  const base = code.toLowerCase().split('-')[0];
  return base === 'ar' || base === 'he' || base === 'fa' || base === 'ur';
}

/** 阿拉伯语正文排版：真字体（index.html 已加载 Noto Naskh Arabic/Amiri）+ 行高 1.9 + 字距归零，与语言中心定版一致 */
export const ARABIC_FONT_STYLE: CSSProperties = {
  fontFamily: '"Noto Naskh Arabic", "Amiri", "Scheherazade New", serif',
  lineHeight: 1.9,
  letterSpacing: 'normal',
};

/** 目标语文本的排版属性：阿拉伯语等 RTL 语言一律 dir=rtl + 真字体 + 行高 1.9 */
export function targetTextProps(code?: string | null): {
  dir: 'rtl' | 'ltr';
  lang: string;
  className: string;
  style?: CSSProperties;
} {
  const base = String(code || 'ar').toLowerCase().split('-')[0];
  if (isRtlLanguageCode(base)) {
    return { dir: 'rtl', lang: base, className: 'font-arabic-ui text-right', style: { lineHeight: 1.9 } };
  }
  return { dir: 'ltr', lang: base, className: '' };
}

/** 目标语言中文名（界面展示用） */
export function targetLangLabelZh(code?: string | null): string {
  const base = String(code || 'ar').toLowerCase().split('-')[0];
  const map: Record<string, string> = {
    ar: '阿拉伯语',
    en: '英语',
    fr: '法语',
    es: '西班牙语',
    ja: '日语',
    ko: '韩语',
    ru: '俄语',
    de: '德语',
    it: '意大利语',
    zh: '中文',
  };
  return map[base] || base.toUpperCase();
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function errorMessage(err: unknown): string {
  if (err instanceof LanguageIntelApiError) {
    if (err.status === 401) return '请先登录后使用语言学习功能。';
    if (err.status === 404) return '未找到该内容，或该功能尚未开启。';
    return err.message;
  }
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return '等待超时了，请再试一次。';
    return err.message;
  }
  return '请求失败，请稍后再试。';
}

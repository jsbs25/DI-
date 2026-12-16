/**
 * ONE LANGUAGE INTELLIGENCE · learningPath.ts
 * 个性化学习路线：按内部分级+目标生成阶段与每日任务；按表现自动调整。
 *
 * 生成策略：规则化阶段模板（确定性、可测试）为主；adjustPathFromPerformance
 * 规则化调整为主，AI 可选（useAi=true 时让 ONE AI 生成中文调整说明，15 秒超时，
 * 失败回退规则说明）。全程只用免费额度；对外只自称 ONE AI。
 * 阿拉伯语内容一律现代标准阿拉伯语、词距不粘连、转写小写+长音符号 ā ī ū。
 */
import { getGeminiClient } from '../geminiClient.ts';
import {
  getLanguageDb,
  newLangId,
  nowIso,
  todayStr,
  type InternalLevel,
  type LangDailyTaskRow,
  type LangLearningPathRow,
} from './db.ts';
import { getOrCreateProfile, isGuestSubject, listFrequentErrors, logStudyEvent } from './profile.ts';
import type { DatabaseSync } from 'node:sqlite';

export type TaskKind =
  | 'listening'
  | 'speaking'
  | 'reading'
  | 'writing'
  | 'vocabulary'
  | 'grammar'
  | 'pronunciation'
  | 'review';

export interface PathStage {
  id: string;
  titleZh: string;
  level: InternalLevel;
  goalZh: string;
  /** 本阶段词汇要求（数量+主题）。 */
  vocabTargetZh: string;
  /** 本阶段语法要求（主题列表）。 */
  grammarTopicsZh: string[];
  /** 听/说/读/写任务说明。 */
  skillTasksZh: { listening: string; speaking: string; reading: string; writing: string };
  durationDays: number;
  status: 'pending' | 'active' | 'done';
}

export interface LearningPath {
  id: string;
  userId: string;
  targetLang: string;
  goal: string;
  internalLevel: InternalLevel;
  stages: PathStage[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface DailyTask {
  id: string;
  userId: string;
  pathId: string;
  taskDate: string;
  kind: TaskKind;
  title: string;
  payload: Record<string, unknown>;
  status: string;
  result: Record<string, unknown>;
  createdAt: string;
  doneAt: string | null;
}

const LEVEL_ORDER: InternalLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

/* ---------------- 阶段模板（按内部分级） ---------------- */

interface StageTemplate {
  titleZh: string;
  goalZh: string;
  vocabTargetZh: string;
  grammarTopicsZh: string[];
  skillTasksZh: PathStage['skillTasksZh'];
  durationDays: number;
}

const STAGE_TEMPLATES: Record<InternalLevel, StageTemplate> = {
  A1: {
    titleZh: '起步阶段：生存表达',
    goalZh: '能打招呼、自我介绍、问路点餐，听懂最常用短句',
    vocabTargetZh: '核心词 300 个：家庭、学校、食物、天气、数字、日常动词',
    grammarTopicsZh: ['人称代词与指示词', '现在时基本变位', '定冠词与阴阳性', '常用介词（在/到/从/上）', '疑问句'],
    skillTasksZh: {
      listening: '每天听 5 分钟慢速短句听写，抓关键词',
      speaking: '每天跟读 10 句并录音自查识别匹配度',
      reading: '每天读 1 篇 80 词内短文，标注生词',
      writing: '每天写 3 句自我介绍/日常句',
    },
    durationDays: 30,
  },
  A2: {
    titleZh: '进阶阶段：日常叙述',
    goalZh: '能讲昨天做了什么、明天打算做什么，独立完成日常办事对话',
    vocabTargetZh: '核心词 800 个：出行、购物、健康、工作日常',
    grammarTopicsZh: ['过去时与将来时', '所有格结构', '比较级', '关系代词', '条件句入门'],
    skillTasksZh: {
      listening: '每天听 8 分钟日常对话，听后复述大意',
      speaking: '每天 1 次情景会话（购物/问路/点餐）',
      reading: '每天读 1 篇 150 词短文并答 3 道理解题',
      writing: '每天写 5 句日记（过去+将来各至少一句）',
    },
    durationDays: 40,
  },
  B1: {
    titleZh: '独立阶段：观点表达',
    goalZh: '能就熟悉话题表达观点并说明理由，听懂语速正常的广播要点',
    vocabTargetZh: '核心词 1500 个：社会、文化、学习、工作话题词',
    grammarTopicsZh: ['虚拟式与否定切格（阿拉伯语）/ 从句与时态呼应（英语）', '被动语态', '连接词与段落衔接', '让步与原因状语'],
    skillTasksZh: {
      listening: '每天听 10 分钟新闻/播客片段，记关键词',
      speaking: '每天 1 次观点表达练习（2 分钟连贯讲述）',
      reading: '每天读 1 篇 300 词文章，提炼主旨句',
      writing: '每两天写 1 段观点短文（120 词）',
    },
    durationDays: 50,
  },
  B2: {
    titleZh: '流利阶段：深入讨论',
    goalZh: '能就专业话题流利讨论，写作结构清晰、论证有据',
    vocabTargetZh: '核心词 2500 个：学术与职业高频词、固定搭配',
    grammarTopicsZh: ['分词与状态状语', '复杂长句拆解', '语体正式/口语区分（阿拉伯语：MSA 与方言标注）', '篇章修辞'],
    skillTasksZh: {
      listening: '每天听 15 分钟访谈/讲座，逐句精听 5 句',
      speaking: '每天 1 次辩论式练习（正反两面各说 1 分钟）',
      reading: '每天读 1 篇 500 词文章并写 3 句摘要',
      writing: '每周写 2 篇议论文（250 词）并自查修改',
    },
    durationDays: 60,
  },
  C1: {
    titleZh: '精通阶段：专业运用',
    goalZh: '能处理学术与专业文本，表达精准、语体得当',
    vocabTargetZh: '核心词 4000+：专业术语、低频词、成语搭配',
    grammarTopicsZh: ['古语/经典文本句法（阿拉伯语）', '文体与修辞细化', '长难句翻译策略'],
    skillTasksZh: {
      listening: '每天听 20 分钟学术讲座并做笔记',
      speaking: '每周 2 次专题演讲练习（5 分钟）',
      reading: '每天读 1 篇专业长文，标注术语与论证结构',
      writing: '每周写 1 篇学术短文（400 词）',
    },
    durationDays: 60,
  },
};

/** 按目标微调任务重心（关键词命中即加权对应技能）。 */
function goalFocusKinds(goal: string): TaskKind[] {
  const g = String(goal || '');
  if (/考试|升学|证书|exam|test/i.test(g)) return ['grammar', 'vocabulary', 'reading', 'writing'];
  if (/旅游|旅行|出行|travel/i.test(g)) return ['speaking', 'listening', 'vocabulary', 'pronunciation'];
  if (/工作|职场|面试|job|work/i.test(g)) return ['speaking', 'writing', 'listening', 'vocabulary'];
  if (/阅读|看书|读书|read/i.test(g)) return ['reading', 'vocabulary', 'grammar', 'writing'];
  if (/经文|古兰经|quran|宗教/i.test(g)) return ['reading', 'vocabulary', 'grammar', 'listening'];
  return ['listening', 'speaking', 'reading', 'writing'];
}

function rowToPath(row: LangLearningPathRow): LearningPath {
  let stages: PathStage[] = [];
  try {
    const parsed = JSON.parse(row.stages_json || '[]');
    if (Array.isArray(parsed)) stages = parsed as PathStage[];
  } catch {
    stages = [];
  }
  return {
    id: row.id,
    userId: row.user_id,
    targetLang: row.target_lang,
    goal: row.goal,
    internalLevel: (LEVEL_ORDER.includes(row.internal_level as InternalLevel)
      ? row.internal_level
      : 'A1') as InternalLevel,
    stages,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToTask(row: LangDailyTaskRow): DailyTask {
  const parse = (raw: string): Record<string, unknown> => {
    try {
      const obj = JSON.parse(raw || '{}');
      return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  return {
    id: row.id,
    userId: row.user_id,
    pathId: row.path_id,
    taskDate: row.task_date,
    kind: row.kind as TaskKind,
    title: row.title,
    payload: parse(row.payload_json),
    status: row.status,
    result: parse(row.result_json),
    createdAt: row.created_at,
    doneAt: row.done_at,
  };
}

/** 取当前 active 路线（无则 null）。 */
export function getActivePath(
  userId: string,
  targetLang: string,
  db: DatabaseSync = getLanguageDb(),
): LearningPath | null {
  const row = db
    .prepare(
      "SELECT * FROM lang_learning_path WHERE user_id = ? AND target_lang = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
    )
    .get(userId, targetLang) as LangLearningPathRow | undefined;
  return row ? rowToPath(row) : null;
}

/** 为指定路线生成某一天的任务（已存在则不重复生成）。 */
function ensureDailyTasks(
  userId: string,
  targetLang: string,
  path: LearningPath,
  date: string,
  db: DatabaseSync,
  persist = true,
): DailyTask[] {
  if (persist) {
    const existing = db
      .prepare('SELECT * FROM lang_daily_task WHERE user_id = ? AND path_id = ? AND task_date = ? ORDER BY created_at ASC')
      .all(userId, path.id, date) as unknown as LangDailyTaskRow[];
    if (existing.length > 0) return existing.map(rowToTask);
  }

  const stage = path.stages.find((s) => s.status === 'active') || path.stages[0];
  if (!stage) return [];
  const focus = goalFocusKinds(path.goal);
  const now = nowIso();
  const plan: Array<{ kind: TaskKind; title: string; payload: Record<string, unknown> }> = [
    { kind: 'listening', title: stage.skillTasksZh.listening, payload: { stageId: stage.id, level: stage.level } },
    { kind: 'speaking', title: stage.skillTasksZh.speaking, payload: { stageId: stage.id, level: stage.level } },
    { kind: 'reading', title: stage.skillTasksZh.reading, payload: { stageId: stage.id, level: stage.level } },
    { kind: 'writing', title: stage.skillTasksZh.writing, payload: { stageId: stage.id, level: stage.level } },
    { kind: 'vocabulary', title: `词汇复习：${stage.vocabTargetZh}`, payload: { stageId: stage.id, level: stage.level } },
    { kind: 'grammar', title: `语法：${stage.grammarTopicsZh[0] || '本阶段语法点'}`, payload: { stageId: stage.id, topics: stage.grammarTopicsZh } },
    { kind: 'review', title: '复习到期词卡（SM-2 队列）', payload: { stageId: stage.id } },
  ];
  // 目标重心技能排前面（不删任务，只调顺序，方便前端突出显示）
  plan.sort((a, b) => {
    const ai = focus.indexOf(a.kind);
    const bi = focus.indexOf(b.kind);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });

  // 2026-12-11 AI 全开放：游客不写库，今日任务只返回内存对象，不 INSERT。
  if (!persist) {
    return plan.map((item) =>
      rowToTask({
        id: newLangId('task'),
        user_id: userId,
        path_id: path.id,
        task_date: date,
        kind: item.kind,
        title: item.title,
        payload_json: JSON.stringify(item.payload),
        status: 'pending',
        result_json: '{}',
        created_at: now,
        done_at: null,
      }),
    );
  }
  const stmt = db.prepare(
    `INSERT INTO lang_daily_task
     (id, user_id, path_id, task_date, kind, title, payload_json, status, result_json, created_at, done_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '{}', ?, NULL)`,
  );
  const created: DailyTask[] = [];
  for (const item of plan) {
    const row: LangDailyTaskRow = {
      id: newLangId('task'),
      user_id: userId,
      path_id: path.id,
      task_date: date,
      kind: item.kind,
      title: item.title,
      payload_json: JSON.stringify(item.payload),
      status: 'pending',
      result_json: '{}',
      created_at: now,
      done_at: null,
    };
    stmt.run(row.id, row.user_id, row.path_id, row.task_date, row.kind, row.title, row.payload_json, row.created_at);
    created.push(rowToTask(row));
  }
  return created;
}

/* ------------------------------------------------------------------ */
/* 对外接口                                                             */
/* ------------------------------------------------------------------ */

/**
 * 生成/刷新学习路线：按档案内部分级从当前级别起生成 3 个阶段（当前+后两级），
 * 旧 active 路线归档，并生成今日任务。返回新路线与今日任务。
 */
export function generatePath(
  userId: string,
  targetLang: string,
  goal: string,
  db: DatabaseSync = getLanguageDb(),
): { path: LearningPath; todayTasks: DailyTask[] } {
  const profile = getOrCreateProfile(userId, targetLang, {}, db);
  const startIdx = Math.max(0, LEVEL_ORDER.indexOf(profile.internalLevel));
  const levels = LEVEL_ORDER.slice(startIdx, startIdx + 3);
  const stages: PathStage[] = levels.map((level, i) => {
    const t = STAGE_TEMPLATES[level];
    return {
      id: newLangId('stage'),
      titleZh: t.titleZh,
      level,
      goalZh: t.goalZh,
      vocabTargetZh: t.vocabTargetZh,
      grammarTopicsZh: [...t.grammarTopicsZh],
      skillTasksZh: { ...t.skillTasksZh },
      durationDays: t.durationDays,
      status: i === 0 ? 'active' : 'pending',
    };
  });

  const now = nowIso();
  // 2026-12-11 AI 全开放：游客不写库，不归档旧路线、不落库新路线，今日任务只返回内存对象。
  const guest = isGuestSubject(userId);
  if (!guest) {
    db.prepare(
      "UPDATE lang_learning_path SET status = 'archived', updated_at = ? WHERE user_id = ? AND target_lang = ? AND status = 'active'",
    ).run(now, userId, targetLang);
  }

  const row: LangLearningPathRow = {
    id: newLangId('path'),
    user_id: userId,
    target_lang: targetLang,
    goal: String(goal || profile.goal || '').slice(0, 200),
    internal_level: profile.internalLevel,
    stages_json: JSON.stringify(stages),
    status: 'active',
    created_at: now,
    updated_at: now,
  };
  if (!guest) {
    db.prepare(
      `INSERT INTO lang_learning_path
       (id, user_id, target_lang, goal, internal_level, stages_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.id, row.user_id, row.target_lang, row.goal, row.internal_level, row.stages_json, row.status, row.created_at, row.updated_at);
  }

  const path = rowToPath(row);
  const todayTasks = ensureDailyTasks(userId, targetLang, path, todayStr(), db, !guest);
  logStudyEvent(userId, targetLang, 'path_generate', path.id, `生成学习路线（${path.internalLevel} 起，共 ${stages.length} 个阶段）`, db);
  return { path, todayTasks };
}

/** 今日任务（无路线返回空数组；有路线但今日未生成则自动生成）。 */
export function getTodayTasks(
  userId: string,
  targetLang: string,
  date: string = todayStr(),
  db: DatabaseSync = getLanguageDb(),
): DailyTask[] {
  const rows = db
    .prepare('SELECT * FROM lang_daily_task WHERE user_id = ? AND task_date = ? ORDER BY created_at ASC')
    .all(userId, date) as unknown as LangDailyTaskRow[];
  if (rows.length > 0) return rows.map(rowToTask);
  const path = getActivePath(userId, targetLang, db);
  if (!path) return [];
  return ensureDailyTasks(userId, targetLang, path, date, db);
}

/** 完成任务（带结果），记学习事件。任务不存在或不属于该用户时抛错。 */
export function completeTask(
  userId: string,
  taskId: string,
  result: Record<string, unknown> = {},
  db: DatabaseSync = getLanguageDb(),
): DailyTask {
  const row = db
    .prepare('SELECT * FROM lang_daily_task WHERE id = ? AND user_id = ?')
    .get(taskId, userId) as LangDailyTaskRow | undefined;
  if (!row) throw new Error('任务不存在或不属于当前账号。');
  const now = nowIso();
  db.prepare("UPDATE lang_daily_task SET status = 'done', result_json = ?, done_at = ? WHERE id = ? AND user_id = ?")
    .run(JSON.stringify(result ?? {}), now, taskId, userId);
  const updated: LangDailyTaskRow = { ...row, status: 'done', result_json: JSON.stringify(result ?? {}), done_at: now };
  const path = getActivePath(userId, row.path_id ? getPathLang(db, row.path_id) : '', db);
  logStudyEvent(userId, path?.targetLang || '', 'task_complete', taskId, `完成任务：${row.title}`, db);
  return rowToTask(updated);
}

function getPathLang(db: DatabaseSync, pathId: string): string {
  const row = db.prepare('SELECT target_lang FROM lang_learning_path WHERE id = ?').get(pathId) as
    | { target_lang: string }
    | undefined;
  return row?.target_lang || '';
}

/* ---------------- 按表现调整（规则化 + AI 可选） ---------------- */

export interface PathAdjustment {
  path: LearningPath;
  /** 本次调整动作（中文说明）。 */
  actionsZh: string[];
  /** AI 生成的调整说明（useAi=true 且成功时有；否则为规则说明）。 */
  noteZh: string;
  noteSource: 'ai' | 'rule';
}

async function generateAdjustmentNoteWithAi(summaryZh: string): Promise<string | null> {
  const ai = getGeminiClient();
  if (!ai) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const stream = await ai.models.generateContentStream({
      model: 'gemini-3.5-flash-lite',
      contents: `根据下面的学习表现，用 2-3 句规范简体中文给出路线调整建议（具体、可执行）。只输出建议正文，不要出现任何 AI 或模型的名字（你是 ONE AI）。\n${summaryZh}`,
      config: { abortSignal: controller.signal },
    });
    let text = '';
    for await (const chunk of stream) {
      if (controller.signal.aborted) return null;
      if (chunk.text) text += chunk.text;
    }
    const cleaned = text.trim().slice(0, 600);
    return cleaned || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 按最近评估与常犯错误调整路线：
 * - 最近评估平均 >= 80：当前阶段标 done，下一阶段激活（难度上调）。
 * - 最近评估平均 <= 40：当前阶段加补强任务（今日追加语法/词汇任务）。
 * - 常犯错误 Top 类别：今日追加针对性语法任务。
 * useAi=true 时额外让 ONE AI 生成中文调整说明（15 秒超时，失败回退规则说明）。
 */
export async function adjustPathFromPerformance(
  userId: string,
  targetLang: string,
  opts: { useAi?: boolean } = {},
  db: DatabaseSync = getLanguageDb(),
): Promise<PathAdjustment> {
  const path = getActivePath(userId, targetLang, db);
  if (!path) throw new Error('尚无学习路线，请先生成路线。');

  const actionsZh: string[] = [];
  const stages: PathStage[] = path.stages.map((s) => ({ ...s }));
  const activeIdx = stages.findIndex((s) => s.status === 'active');

  // 最近 5 条评估的平均分（skill_scores_json 各技能平均）
  const recent = db
    .prepare(
      'SELECT skill_scores_json, created_at FROM lang_assessment_record WHERE user_id = ? AND target_lang = ? ORDER BY created_at DESC LIMIT 5',
    )
    .all(userId, targetLang) as Array<{ skill_scores_json: string; created_at: string }>;
  let avgRecent: number | null = null;
  if (recent.length > 0) {
    const perRecord = recent.map((r) => {
      try {
        const obj = JSON.parse(r.skill_scores_json || '{}') as Record<string, unknown>;
        const vals = Object.values(obj).map(Number).filter(Number.isFinite);
        return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      } catch {
        return null;
      }
    }).filter((v): v is number => v !== null);
    if (perRecord.length > 0) avgRecent = Math.round(perRecord.reduce((a, b) => a + b, 0) / perRecord.length);
  }

  if (avgRecent !== null && avgRecent >= 80 && activeIdx >= 0 && activeIdx < stages.length - 1) {
    stages[activeIdx].status = 'done';
    stages[activeIdx + 1].status = 'active';
    actionsZh.push(`最近评估平均 ${avgRecent} 分，表现优秀：当前阶段「${stages[activeIdx].titleZh}」完成，进入「${stages[activeIdx + 1].titleZh}」。`);
  } else if (avgRecent !== null && avgRecent <= 40 && activeIdx >= 0) {
    actionsZh.push(`最近评估平均 ${avgRecent} 分，基础不稳：保持当前阶段「${stages[activeIdx].titleZh}」，今日追加补强任务。`);
    addExtraTask(db, userId, path.id, 'grammar', `补强语法：${stages[activeIdx].grammarTopicsZh[0] || '本阶段语法点'}（慢速精讲+练习）`, { remedial: true });
    addExtraTask(db, userId, path.id, 'vocabulary', '补强词汇：复习本阶段核心词并跟读', { remedial: true });
  }

  const frequent = listFrequentErrors(userId, targetLang, 3, db);
  if (frequent.length > 0) {
    const top = frequent[0];
    actionsZh.push(`常犯错误最集中在「${top.category}」（${top.count} 次）：今日追加针对性练习。`);
    addExtraTask(db, userId, path.id, 'grammar', `针对性练习：${top.category} 类错误`, {
      category: top.category,
      examples: top.examples,
    });
  }

  if (actionsZh.length === 0) actionsZh.push('最近表现平稳，路线保持不变，继续按今日任务推进。');

  const now = nowIso();
  db.prepare('UPDATE lang_learning_path SET stages_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(JSON.stringify(stages), now, path.id, userId);
  const updatedPath: LearningPath = { ...path, stages, updatedAt: now };

  let noteZh = actionsZh.join(' ');
  let noteSource: 'ai' | 'rule' = 'rule';
  if (opts.useAi) {
    const summaryZh = [
      `当前内部分级：${path.internalLevel}；目标：${path.goal || '未设定'}。`,
      avgRecent !== null ? `最近评估平均分：${avgRecent}。` : '暂无评估记录。',
      frequent.length > 0
        ? `常犯错误：${frequent.map((f) => `${f.category} ${f.count} 次`).join('、')}。`
        : '暂无常犯错误记录。',
      `已执行的规则调整：${actionsZh.join(' ')}`,
    ].join('\n');
    const aiNote = await generateAdjustmentNoteWithAi(summaryZh);
    if (aiNote) {
      noteZh = aiNote;
      noteSource = 'ai';
    }
  }

  logStudyEvent(userId, targetLang, 'path_adjust', path.id, `路线调整：${actionsZh.join(' ')}`, db);
  return { path: updatedPath, actionsZh, noteZh, noteSource };
}

function addExtraTask(
  db: DatabaseSync,
  userId: string,
  pathId: string,
  kind: TaskKind,
  title: string,
  payload: Record<string, unknown>,
): void {
  db.prepare(
    `INSERT INTO lang_daily_task
     (id, user_id, path_id, task_date, kind, title, payload_json, status, result_json, created_at, done_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '{}', ?, NULL)`,
  ).run(newLangId('task'), userId, pathId, todayStr(), kind, title.slice(0, 200), JSON.stringify(payload), nowIso());
}

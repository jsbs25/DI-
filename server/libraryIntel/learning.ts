/**
* ONE LIBRARY INTELLIGENCE · 学习系统（子任务 B）
*
* 职责：知识卡片生成（AI 出题，来源 chunk 校验）、SM-2-lite 间隔复习调度、
* 测验生成与判分、掌握度统计、阅读计划（真实落库）。
*
* 落库说明：architecture.md 表清单里没有阅读计划表。本文件用
* CREATE TABLE IF NOT EXISTS lib_plans 自建（只加表、幂等、安全）；
* 协调人合并时请把该表并入 db.ts 的 migrate() v2，本文件届时删建表语句。
*
* 判分诚实性：选择题按标准答案精确判；简答题按关键词覆盖率判（确定性规则，
* 不调模型当裁判），判分结果带每题依据（chunk 引用），不假装 AI 精细评卷。
* 卡片/测验的 AI 生成内容必须能追溯到真实 chunk，追溯不到的丢弃。
*/
import type { DatabaseSync} from 'node:sqlite';
import {
newLibId,
nowIso,
type LibCard,
type LibQuiz,
} from './db.ts';
import {
libFail,
loadReadableDocument,
type LibResult,
type ModelFn,
type HybridSearchFn,
} from './readingAi.ts';

export interface LearningDeps {
db: DatabaseSync;
search: HybridSearchFn;
runModel: ModelFn;
}

/* ---------------- 阅读计划表（见文件头说明） ---------------- */

export function ensurePlanTable(db: DatabaseSync): void {
db.exec(`
CREATE TABLE IF NOT EXISTS lib_plans (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
doc_id TEXT NOT NULL,
title TEXT NOT NULL DEFAULT '',
plan_json TEXT NOT NULL DEFAULT '{}',
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_plans_user ON lib_plans(user_id, updated_at);
`);
}

export interface LibPlan {
id: string;
user_id: string;
doc_id: string;
title: string;
plan_json: string;
created_at: string;
updated_at: string;
}

export interface PlanDay {
day: number;
chapterIds: string[];
chapterTitles: string[];
goal: string;
}

export interface ReadingPlan {
docId: string;
docTitle: string;
totalChapters: number;
days: PlanDay[];
minutesPerDay: number;
}

/* ---------------- SM-2-lite ---------------- */

export interface Sm2State {
intervalDays: number;
ease: number;
reps: number;
lapses: number;
}

/**
* SM-2-lite：quality 0..5（0-2 忘了，3 勉强，4 记得，5 轻松）。
* 间隔：首次 1 天 → 6 天 → interval*ease；ease 下限 1.3。
* 纯函数，测试可直接断言调度结果。
*/
export function sm2Next(state: Sm2State, quality: number): Sm2State & { dueInDays: number} {
const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
let { intervalDays, ease, reps, lapses} = state;
if (q < 3) {
reps = 0;
lapses += 1;
intervalDays = 1;
} else {
if (reps === 0) intervalDays = 1;
else if (reps === 1) intervalDays = 6;
else intervalDays = Math.max(1, Math.round(intervalDays * ease));
reps += 1;
}
ease = ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
if (ease < 1.3) ease = 1.3;
if (ease > 2.8) ease = 2.8;
return { intervalDays, ease: Math.round(ease * 100) / 100, reps, lapses, dueInDays: intervalDays};
}

function dueIsoFromNow(days: number): string {
return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

/* ---------------- 测验结构 ---------------- */

export interface QuizQuestion {
q: string;
type: 'choice' | 'short';
choices?: string[];
answer: string;
/** 简答判分关键词（choice 可为空） */
keywords?: string[];
explanation: string;
chunkId: string;
}

export interface QuizGradeItem {
index: number;
correct: boolean;
expected: string;
given: string;
explanation: string;
chunkId: string;
}

function parseJsonLoose<T>(raw: string): T | null {
const text = String(raw || '');
const start = text.indexOf('{');
const end = text.lastIndexOf('}');
if (start < 0 || end <= start) return null;
try {
return JSON.parse(text.slice(start, end + 1)) as T;
} catch {
return null;
}
}

function normalizeAnswerText(s: string): string {
return String(s || '')
.toLowerCase()
.replace(/[\s，。、；：·,.!?！？;:'"“”‘’()（）\[\]]/g, '')
.trim();
}

export function createLearning(deps: LearningDeps) {
const { db, search, runModel} = deps;
ensurePlanTable(db);

function getOwnedCard(userId: string, id: string): LibCard | null {
const row = db
.prepare('SELECT * FROM lib_cards WHERE id =? AND user_id =?')
.get(String(id || ''), userId) as LibCard | undefined;
return row?? null;
}

function getOwnedQuiz(userId: string, id: string): LibQuiz | null {
const row = db
.prepare('SELECT * FROM lib_quizzes WHERE id =? AND user_id =?')
.get(String(id || ''), userId) as LibQuiz | undefined;
return row?? null;
}

/* ---------------- 卡片 ---------------- */

/**
* 从一本书生成知识卡片：检索代表性 chunks → 模型出卡（JSON）→
* 校验每张卡的来源 chunk 真实存在 → 落库（due_at=现在，立即可复习）。
* 也可传 chapterId 只针对一章出卡。
*/
async function generateCards(
userId: string,
docId: string,
opts?: { chapterId?: string; count?: number; focus?: string},
): Promise<LibResult<{ cards: LibCard[]; notice: string}>> {
const docRes = loadReadableDocument(db, userId, docId);
if (!docRes.ok) return docRes;
const doc = docRes.value;
if (doc.status!== 'ready') {
return libFail(409, 'DOCUMENT_NOT_READY', '文档还没入库完成，暂时不能做卡片。');
}
const count = Math.max(1, Math.min(20, opts?.count?? 8));
const query = String(opts?.focus || '').trim() || `${doc.title} 核心概念 关键事实`;
const hits = await search(userId, query, {
docIds: [doc.id],
chapterId: opts?.chapterId,
limit: Math.max(4, Math.min(12, count + 2)),
});
if (hits.length === 0) {
return {
ok: true,
value: { cards: [], notice: '没有检索到可做卡片的原文段落，未调用模型。'},
};
}
const evidenceBlock = hits
.map((h) => `[chunk:${h.chunk.id}] ${h.chunk.text.slice(0, 1400)}`)
.join('\n\n');
const res = await runModel({
prompt: [
`根据下面《${doc.title}》的原文段落，制作 ${count} 张学习卡片（正面提问、背面答案）。`,
'严格只依据这些段落；每张卡标注来源 chunk id（每段开头方括号里 chunk: 后面的编号）。',
'只返回严格 JSON：{"cards":[{"front":"问题","back":"答案","chunkId":"xxx"}]}',
'',
evidenceBlock,
].join('\n'),
systemInstruction:
'You are ONE AI. Make study cards only from the supplied passages. Return strict JSON only. ' +
'Never invent chunk ids. Never mention any other AI or model name.',
mode: 'library',
speed: 'fast',
responseMimeType: 'application/json',
maxTokens: 3072,
temperature: 0.3,
});
if (!res.success ||!res.content.trim()) {
return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能生成卡片，你再点一次试试。');
}
const parsed = parseJsonLoose<{ cards?: Array<Record<string, unknown>>}>(res.content);
if (!parsed ||!Array.isArray(parsed.cards)) {
return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的卡片格式不对，这次不采信，请重试。');
}
const validChunkIds = new Set(hits.map((h) => h.chunk.id));
const cards: LibCard[] = [];
let dropped = 0;
for (const raw of parsed.cards.slice(0, count)) {
const front = String(raw.front || '').trim().slice(0, 1000);
const back = String(raw.back || '').trim().slice(0, 3000);
const chunkId = String(raw.chunkId || '').trim();
if (!front ||!back ||!validChunkIds.has(chunkId)) {
dropped += 1;
continue;
}
// 去重：同书同正面问题不重复建卡
const dup = db
.prepare('SELECT id FROM lib_cards WHERE user_id =? AND doc_id =? AND front =? LIMIT 1')
.get(userId, doc.id, front) as { id: string} | undefined;
if (dup) {
dropped += 1;
continue;
}
const card: LibCard = {
id: newLibId('card'),
user_id: userId,
doc_id: doc.id,
front,
back,
due_at: nowIso(),
interval_days: 1,
ease: 2.5,
reps: 0,
lapses: 0,
};
db.prepare(
`INSERT INTO lib_cards (id, user_id, doc_id, front, back, due_at, interval_days, ease, reps, lapses)
VALUES (?,?,?,?,?,?,?,?,?,?)`,
).run(card.id, card.user_id, card.doc_id, card.front, card.back, card.due_at, card.interval_days, card.ease, card.reps, card.lapses);
cards.push(card);
}
return {
ok: true,
value: {
cards,
notice:
`依据 ${hits.length} 段原文生成 ${cards.length} 张卡片` +
(dropped > 0? `，${dropped} 张因来源无效或重复已丢弃`: '') +
'。卡片来源段落可在书里回查。',
},
};
}

/** 手动建卡（用户自己的卡片）。 */
function createCard(
userId: string,
input: { docId: string; front: string; back: string},
): LibResult<LibCard> {
const docRes = loadReadableDocument(db, userId, input.docId);
if (!docRes.ok) return docRes;
const front = String(input.front || '').trim().slice(0, 1000);
const back = String(input.back || '').trim().slice(0, 3000);
if (!front ||!back) return libFail(400, 'CARD_INVALID', '卡片正反面都不能为空。');
const card: LibCard = {
id: newLibId('card'),
user_id: userId,
doc_id: docRes.value.id,
front,
back,
due_at: nowIso(),
interval_days: 1,
ease: 2.5,
reps: 0,
lapses: 0,
};
db.prepare(
`INSERT INTO lib_cards (id, user_id, doc_id, front, back, due_at, interval_days, ease, reps, lapses)
VALUES (?,?,?,?,?,?,?,?,?,?)`,
).run(card.id, card.user_id, card.doc_id, card.front, card.back, card.due_at, card.interval_days, card.ease, card.reps, card.lapses);
return { ok: true, value: card};
}

/** 到期卡片（due_at <= 现在），按到期时间升序。 */
function listDueCards(userId: string, opts?: { docId?: string; limit?: number}): LibCard[] {
const limit = Math.max(1, Math.min(100, opts?.limit?? 20));
if (opts?.docId) {
return db
.prepare(
'SELECT * FROM lib_cards WHERE user_id =? AND doc_id =? AND due_at <=? ORDER BY due_at ASC LIMIT?',
)
.all(userId, opts.docId, nowIso(), limit) as unknown as LibCard[];
}
return db
.prepare(
'SELECT * FROM lib_cards WHERE user_id =? AND due_at <=? ORDER BY due_at ASC LIMIT?',
)
.all(userId, nowIso(), limit) as unknown as LibCard[];
}

function listCards(
userId: string,
opts?: { docId?: string; limit?: number; offset?: number},
): { cards: LibCard[]; total: number} {
const where: string[] = ['user_id =?'];
const params: Array<string | number> = [userId];
if (opts?.docId) {
where.push('doc_id =?');
params.push(opts.docId);
}
const whereSql = `WHERE ${where.join(' AND ')}`;
const limit = Math.max(1, Math.min(200, opts?.limit?? 50));
const offset = Math.max(0, opts?.offset?? 0);
const totalRow = db
.prepare(`SELECT COUNT(*) AS c FROM lib_cards ${whereSql}`)
.get(...params) as { c: number};
const cards = db
.prepare(`SELECT * FROM lib_cards ${whereSql} ORDER BY due_at ASC LIMIT? OFFSET?`)
.all(...params, limit, offset) as unknown as LibCard[];
return { cards, total: Number(totalRow.c)};
}

/** 复习一张卡：SM-2-lite 更新间隔/ease/reps/lapses 与 due_at。 */
function reviewCard(userId: string, cardId: string, quality: number): LibResult<LibCard> {
const card = getOwnedCard(userId, cardId);
if (!card) return libFail(404, 'CARD_NOT_FOUND', '卡片不存在。');
const next = sm2Next(
{
intervalDays: card.interval_days,
ease: card.ease,
reps: card.reps,
lapses: card.lapses,
},
quality,
);
const updated: LibCard = {
...card,
interval_days: next.intervalDays,
ease: next.ease,
reps: next.reps,
lapses: next.lapses,
due_at: dueIsoFromNow(next.dueInDays),
};
db.prepare(
'UPDATE lib_cards SET interval_days =?, ease =?, reps =?, lapses =?, due_at =? WHERE id =? AND user_id =?',
).run(updated.interval_days, updated.ease, updated.reps, updated.lapses, updated.due_at, updated.id, userId);
return { ok: true, value: updated};
}

function deleteCard(userId: string, cardId: string): LibResult<{ deleted: boolean}> {
const card = getOwnedCard(userId, cardId);
if (!card) return libFail(404, 'CARD_NOT_FOUND', '卡片不存在。');
db.prepare('DELETE FROM lib_cards WHERE id =? AND user_id =?').run(card.id, userId);
return { ok: true, value: { deleted: true}};
}

/* ---------------- 测验 ---------------- */

/** 生成测验：检索取证 → 模型出题（JSON）→ 校验 chunkId → 落库（未作答 score=null）。 */
async function generateQuiz(
userId: string,
docId: string,
opts?: { chapterId?: string; count?: number; focus?: string},
): Promise<LibResult<{ quiz: LibQuiz; questions: QuizQuestion[]; notice: string}>> {
const docRes = loadReadableDocument(db, userId, docId);
if (!docRes.ok) return docRes;
const doc = docRes.value;
if (doc.status!== 'ready') {
return libFail(409, 'DOCUMENT_NOT_READY', '文档还没入库完成，暂时不能出测验。');
}
const count = Math.max(1, Math.min(15, opts?.count?? 5));
const query = String(opts?.focus || '').trim() || `${doc.title} 关键内容`;
const hits = await search(userId, query, {
docIds: [doc.id],
chapterId: opts?.chapterId,
limit: Math.max(4, Math.min(12, count + 3)),
});
if (hits.length === 0) {
return libFail(409, 'NO_EVIDENCE', '没有检索到可出题的原文段落，暂时出不了测验。');
}
const evidenceBlock = hits
.map((h) => `[chunk:${h.chunk.id}] ${h.chunk.text.slice(0, 1400)}`)
.join('\n\n');
const res = await runModel({
prompt: [
`根据下面《${doc.title}》的原文段落，出 ${count} 道测验题（选择题和简答题混合）。`,
'严格只依据这些段落；每题标注来源 chunk id；简答题给出判分关键词数组。',
'只返回严格 JSON：{"questions":[{"q":"题干","type":"choice","choices":["A","B","C","D"],"answer":"正确选项原文","explanation":"解析","chunkId":"xxx"},',
'{"q":"题干","type":"short","answer":"参考答案","keywords":["词1","词2"],"explanation":"解析","chunkId":"xxx"}]}',
'',
evidenceBlock,
].join('\n'),
systemInstruction:
'You are ONE AI. Create quiz questions only from the supplied passages. Return strict JSON only. ' +
'Never invent chunk ids. Never mention any other AI or model name.',
mode: 'library',
speed: 'fast',
responseMimeType: 'application/json',
maxTokens: 4096,
temperature: 0.3,
});
if (!res.success ||!res.content.trim()) {
return libFail(502, 'MODEL_UNAVAILABLE', 'ONE AI 这会儿没能出题，你再点一次试试。');
}
const parsed = parseJsonLoose<{ questions?: Array<Record<string, unknown>>}>(res.content);
if (!parsed ||!Array.isArray(parsed.questions)) {
return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 返回的题目格式不对，这次不采信，请重试。');
}
const validChunkIds = new Set(hits.map((h) => h.chunk.id));
const questions: QuizQuestion[] = [];
for (const raw of parsed.questions.slice(0, count)) {
const q = String(raw.q || '').trim().slice(0, 1000);
const answer = String(raw.answer || '').trim().slice(0, 2000);
const chunkId = String(raw.chunkId || '').trim();
if (!q ||!answer ||!validChunkIds.has(chunkId)) continue;
const type = raw.type === 'choice'? 'choice': 'short';
const choices = Array.isArray(raw.choices)
? raw.choices.map((c) => String(c).slice(0, 500)).filter(Boolean).slice(0, 6)
: undefined;
if (type === 'choice' && (!choices || choices.length < 2)) continue;
const keywords = Array.isArray(raw.keywords)
? raw.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 10)
: undefined;
questions.push({
q,
type,
choices,
answer,
keywords,
explanation: String(raw.explanation || '').trim().slice(0, 2000),
chunkId,
});
}
if (questions.length === 0) {
return libFail(502, 'MODEL_BAD_OUTPUT', 'ONE AI 出的题来源都对不上原文，这次不采信，请重试。');
}
const quiz: LibQuiz = {
id: newLibId('quiz'),
user_id: userId,
doc_id: doc.id,
questions_json: JSON.stringify(questions),
answers_json: '[]',
score: null,
created_at: nowIso(),
};
db.prepare(
`INSERT INTO lib_quizzes (id, user_id, doc_id, questions_json, answers_json, score, created_at)
VALUES (?,?,?,?,?,?,?)`,
).run(quiz.id, quiz.user_id, quiz.doc_id, quiz.questions_json, quiz.answers_json, quiz.score, quiz.created_at);
return {
ok: true,
value: {
quiz,
questions,
notice: `依据 ${hits.length} 段原文出 ${questions.length} 题，每题都带来源段落可回查。`,
},
};
}

function getQuiz(
userId: string,
quizId: string,
): LibResult<{ quiz: LibQuiz; questions: QuizQuestion[]}> {
const quiz = getOwnedQuiz(userId, quizId);
if (!quiz) return libFail(404, 'QUIZ_NOT_FOUND', '测验不存在。');
let questions: QuizQuestion[] = [];
try {
questions = JSON.parse(quiz.questions_json) as QuizQuestion[];
} catch {
questions = [];
}
return { ok: true, value: { quiz, questions}};
}

/**
* 判分（确定性规则，不调模型）：
* - choice：归一化后与标准答案相等，或与某个选项相等且该选项即标准答案；
* - short：关键词覆盖率 >= 0.6 判对（无关键词时用参考答案包含判定）。
* 结果落库 answers_json + score（0..100）。
*/
function gradeQuiz(
userId: string,
quizId: string,
answers: string[],
): LibResult<{ score: number; items: QuizGradeItem[]}> {
const got = getQuiz(userId, quizId);
if (!got.ok) return got;
const { quiz, questions} = got.value;
const given = Array.isArray(answers)? answers.map((a) => String(a?? '')): [];
const items: QuizGradeItem[] = questions.map((qq, i) => {
const g = given[i]?? '';
let correct = false;
if (qq.type === 'choice') {
correct = normalizeAnswerText(g) === normalizeAnswerText(qq.answer);
} else {
const kws = (qq.keywords || []).filter(Boolean);
if (kws.length > 0) {
const hit = kws.filter((k) => g.includes(k)).length;
correct = hit / kws.length >= 0.6;
} else {
correct =
normalizeAnswerText(g).length > 0 &&
normalizeAnswerText(qq.answer).includes(normalizeAnswerText(g));
}
}
return {
index: i,
correct,
expected: qq.answer,
given: g,
explanation: qq.explanation,
chunkId: qq.chunkId,
};
});
const score = questions.length
? Math.round((items.filter((x) => x.correct).length / questions.length) * 100)
: 0;
db.prepare('UPDATE lib_quizzes SET answers_json =?, score =? WHERE id =? AND user_id =?').run(
JSON.stringify(given),
score,
quiz.id,
userId,
);
return { ok: true, value: { score, items}};
}

/* ---------------- 掌握度 ---------------- */

function mastery(userId: string, opts?: { docId?: string}) {
const docFilter = opts?.docId? ' AND doc_id =?': '';
const params: Array<string | number> = opts?.docId? [userId, opts.docId]: [userId];
const cardRow = db
.prepare(
`SELECT COUNT(*) AS total,
SUM(CASE WHEN due_at <=? THEN 1 ELSE 0 END) AS due,
SUM(CASE WHEN reps >= 3 THEN 1 ELSE 0 END) AS mature,
COALESCE(SUM(lapses), 0) AS lapses
FROM lib_cards WHERE user_id =?${docFilter}`,
)
.get(nowIso(),...params) as { total: number; due: number | null; mature: number | null; lapses: number};
const quizRow = db
.prepare(
`SELECT COUNT(*) AS total, AVG(score) AS avg_score
FROM lib_quizzes WHERE user_id =? AND score IS NOT NULL${docFilter}`,
)
.get(...params) as { total: number; avg_score: number | null};
const progressRows = db
.prepare(
`SELECT p.doc_id, p.percent, d.title FROM lib_progress p
JOIN lib_documents d ON d.id = p.doc_id
WHERE p.user_id =?${opts?.docId? ' AND p.doc_id =?': ''}
ORDER BY p.updated_at DESC LIMIT 20`,
)
.all(...params) as unknown as Array<{ doc_id: string; percent: number; title: string}>;
const totalCards = Number(cardRow.total || 0);
const matureCards = Number(cardRow.mature || 0);
return {
cards: {
total: totalCards,
due: Number(cardRow.due || 0),
mature: matureCards,
lapses: Number(cardRow.lapses || 0),
matureRatio: totalCards? Math.round((matureCards / totalCards) * 100) / 100: 0,
},
quizzes: {
graded: Number(quizRow.total || 0),
avgScore: quizRow.avg_score!= null? Math.round(Number(quizRow.avg_score)): null,
},
reading: progressRows.map((r) => ({
docId: r.doc_id,
title: r.title,
percent: Math.round(Number(r.percent || 0) * 100) / 100,
})),
};
}

/* ---------------- 阅读计划 ---------------- */

/** 按章节均分天数生成计划并落库（真实章节，不编造）。 */
function createReadingPlan(
userId: string,
docId: string,
opts?: { days?: number; minutesPerDay?: number},
): LibResult<{ planRow: LibPlan; plan: ReadingPlan}> {
const docRes = loadReadableDocument(db, userId, docId);
if (!docRes.ok) return docRes;
const doc = docRes.value;
const chapters = db
.prepare('SELECT id, title FROM lib_chapters WHERE doc_id =? ORDER BY idx ASC')
.all(doc.id) as unknown as Array<{ id: string; title: string}>;
if (chapters.length === 0) {
return libFail(409, 'NO_CHAPTERS', '这本书还没有章节结构，暂时排不了阅读计划。');
}
const days = Math.max(1, Math.min(90, opts?.days?? Math.min(14, chapters.length)));
const minutesPerDay = Math.max(5, Math.min(600, opts?.minutesPerDay?? 30));
const perDay = Math.ceil(chapters.length / days);
const planDays: PlanDay[] = [];
for (let d = 0; d < days; d++) {
const slice = chapters.slice(d * perDay, (d + 1) * perDay);
if (slice.length === 0) break;
planDays.push({
day: d + 1,
chapterIds: slice.map((c) => c.id),
chapterTitles: slice.map((c) => c.title),
goal: `读完 ${slice.map((c) => `「${c.title}」`).join('、')}`,
});
}
const plan: ReadingPlan = {
docId: doc.id,
docTitle: doc.title,
totalChapters: chapters.length,
days: planDays,
minutesPerDay,
};
const row: LibPlan = {
id: newLibId('plan'),
user_id: userId,
doc_id: doc.id,
title: `《${doc.title}》${planDays.length} 天阅读计划`,
plan_json: JSON.stringify(plan),
created_at: nowIso(),
updated_at: nowIso(),
};
db.prepare(
`INSERT INTO lib_plans (id, user_id, doc_id, title, plan_json, created_at, updated_at)
VALUES (?,?,?,?,?,?,?)`,
).run(row.id, row.user_id, row.doc_id, row.title, row.plan_json, row.created_at, row.updated_at);
return { ok: true, value: { planRow: row, plan}};
}

function listPlans(userId: string, opts?: { docId?: string}): LibPlan[] {
if (opts?.docId) {
return db
.prepare(
'SELECT * FROM lib_plans WHERE user_id =? AND doc_id =? ORDER BY updated_at DESC',
)
.all(userId, opts.docId) as unknown as LibPlan[];
}
return db
.prepare('SELECT * FROM lib_plans WHERE user_id =? ORDER BY updated_at DESC LIMIT 50')
.all(userId) as unknown as LibPlan[];
}

function getPlan(userId: string, planId: string): LibResult<{ planRow: LibPlan; plan: ReadingPlan}> {
const row = db
.prepare('SELECT * FROM lib_plans WHERE id =? AND user_id =?')
.get(String(planId || ''), userId) as LibPlan | undefined;
if (!row) return libFail(404, 'PLAN_NOT_FOUND', '阅读计划不存在。');
let plan: ReadingPlan;
try {
plan = JSON.parse(row.plan_json) as ReadingPlan;
} catch {
return libFail(500, 'PLAN_CORRUPT', '阅读计划数据损坏。');
}
return { ok: true, value: { planRow: row, plan}};
}

function deletePlan(userId: string, planId: string): LibResult<{ deleted: boolean}> {
const row = db
.prepare('SELECT id FROM lib_plans WHERE id =? AND user_id =?')
.get(String(planId || ''), userId) as { id: string} | undefined;
if (!row) return libFail(404, 'PLAN_NOT_FOUND', '阅读计划不存在。');
db.prepare('DELETE FROM lib_plans WHERE id =? AND user_id =?').run(row.id, userId);
return { ok: true, value: { deleted: true}};
}

return {
generateCards,
createCard,
listDueCards,
listCards,
reviewCard,
deleteCard,
generateQuiz,
getQuiz,
gradeQuiz,
mastery,
createReadingPlan,
listPlans,
getPlan,
deletePlan,
};
}

export type Learning = ReturnType<typeof createLearning>;

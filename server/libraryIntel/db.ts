/**
* ONE LIBRARY INTELLIGENCE · 服务端核心 db.ts
* 职责：library.db 连接 + 建表（按 architecture.md 表清单）+ 迁移 + 类型导出。
*
*
* - architecture.md 写 better-sqlite3，但现有仓库实际用 node:sqlite 的 DatabaseSync
* （见 server/oneAi/db.ts、server/agentRuntime/runtimeDb.ts），且 package.json
* 未装 better-sqlite3。本文件按现有代码口径用 DatabaseSync（prepare/exec API 同形），
* 避免新增原生依赖；若 Boss 决定改 better-sqlite3，只需替换连接层，表结构不变。
* - 数据库文件：EARTH_ONE_LIBRARY_DB_FILE 环境变量优先，否则
* <EARTH_ONE_DATA_DIR 或./server_data>/library.db（与 one_ai.db 同机同目录）。
* - 开关 ONE_LIBRARY_INTEL 默认关：本文件只提供 isLibraryIntelEnabled() 供
* index.ts 挂载时判断，db 本身不擅自启用任何路由。
*
*
* - sqlite-vec：动态 import('sqlite-vec') + DatabaseSync.loadExtension 尝试加载；
* 任一失败（包未装 / 运行时不支持扩展 / 平台无预编译二进制）→ hasVector=false，
* 不建 lib_chunk_vec 表，检索自动降级纯 FTS5+同义词（见 search.ts），绝不假装有向量。
* - FTS5 为 SQLite 内置（node:sqlite 自带 SQLite 含 FTS5），建表失败时抛错由调用方处理，
* 不静默吞掉（全文检索是本模块地基，失败必须显形）。
*
* （package.json 现均未装，动态导入，缺失自动降级）
* - sqlite-vec：向量 KNN（可选，降级跳过）
*
* 所有 lib_* 业务查询必须带 owner_id/user_id 过滤；本文件只管连接与表结构，
* 查询层隔离在 search.ts / routes.ts（后续文件）强制执行。
*/
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

/* ---------------- 开关与路径 ---------------- */

/** 总开关：2026-11-29 起默认开（统一由 oneAiSwitches.ts 管理），环境变量 ONE_LIBRARY_INTEL=0 可关回滚。 */
export function isLibraryIntelEnabled(): boolean {
  return isOneAiSwitchOn('ONE_LIBRARY_INTEL');
}

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
export const LIBRARY_DB_PATH =
process.env.EARTH_ONE_LIBRARY_DB_FILE || path.join(DATA_DIR, 'library.db');

/** 向量维度：all-MiniLM-L6-v2 输出 384 维（见 embed.ts / tech-selection）。 */
export const EMBEDDING_DIM = 384;

/* ---------------- 类型导出（与 architecture.md 表清单一一对应） ---------------- */

export type DocVisibility = 'private' | 'shared' | 'public';
export type DocStatus =
| 'pending' // 已登记，等待解析
| 'parsing' // 解析中
| 'chunking' // 切分中
| 'indexing' // 建 FTS 索引中
| 'embedding' // 向量嵌入中（可选阶段）
| 'needs_ocr' // 无文本层，等待 OCR
| 'ocr_running' // OCR 识别中（第 4 批接线：页图渲染+Tesseract 串行队列）
| 'ready' // 可检索
| 'failed'; // 失败（error 字段留痕）

// 2026-12-01 markitdown 兜底接入：xlsx/xls/pptx/csv/json/xml 由 VPS one-markitdown
// 服务转 Markdown 后入库（原生解析器不覆盖这些格式；开关 ONE_AI_MARKITDOWN 关时
// 仍按不支持格式报错，与改动前一致）。
export type DocFormat =
  | 'epub'
  | 'pdf'
  | 'docx'
  | 'md'
  | 'txt'
  | 'html'
  | 'xlsx'
  | 'xls'
  | 'pptx'
  | 'csv'
  | 'json'
  | 'xml'
  | 'unknown';

export interface LibDocument {
id: string;
owner_id: string;
title: string;
author: string;
format: DocFormat;
source: string; // 'upload' | 'connector:<id>' | 'seed' 等来源标记
visibility: DocVisibility;
category: string; // v2：书架分类（前端筛选）
tags_json: string; // v2：标签 JSON 数组字符串
file_ref: string; // 服务端文件引用（相对路径或 vault 名），不存绝对路径外泄
sha256: string;
status: DocStatus;
error: string | null;
created_at: string;
updated_at: string;
}

export interface LibChapter {
id: string;
doc_id: string;
idx: number;
title: string;
page_start: number | null;
page_end: number | null;
char_start: number;
char_end: number;
}

export interface LibChunk {
id: string;
doc_id: string;
chapter_id: string | null;
idx: number;
text: string;
page: number | null;
char_start: number;
char_end: number;
ocr_confidence: number | null; // 0..1，OCR 来源 chunk 才有；文本层为 null
}

export interface LibProgress {
user_id: string;
doc_id: string;
locator_json: string;
percent: number;
updated_at: string;
}

export interface LibAnnotation {
id: string;
user_id: string;
doc_id: string;
chapter_id: string | null;
locator_json: string;
quote: string;
note: string;
color: string;
created_at: string;
}

export type KnowledgeKind = 'concept' | 'person' | 'claim' | 'note' | 'card';
export interface LibKnowledge {
id: string;
user_id: string;
kind: KnowledgeKind;
title: string;
body: string;
source_doc_id: string | null;
source_chunk_id: string | null;
verified: number; // 0=AI 生成未核验，1=用户确认
created_at: string;
}

export interface LibEdge {
id: string;
user_id: string;
from_id: string;
to_id: string;
rel: string;
source: 'ai' | 'user';
verified: number;
}

export interface LibCard {
id: string;
user_id: string;
doc_id: string;
front: string;
back: string;
due_at: string;
interval_days: number;
ease: number;
reps: number;
lapses: number;
}

export interface LibQuiz {
id: string;
user_id: string;
doc_id: string;
questions_json: string;
answers_json: string;
score: number | null;
created_at: string;
}

export type ResearchStatus = 'pending' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
export interface LibResearch {
id: string;
user_id: string;
topic: string;
doc_ids_json: string;
status: ResearchStatus;
plan_json: string;
report_json: string;
created_at: string;
updated_at: string;
}

export type LibJobKind = 'ingest' | 'ocr' | 'embed' | 'research';
export type LibJobStatus = 'queued' | 'running' | 'paused' | 'succeeded' | 'failed' | 'cancelled';
export interface LibJob {
id: string;
user_id: string;
kind: LibJobKind;
ref_id: string; // doc_id 或 research_id
status: LibJobStatus;
progress: number; // 0..1
error: string | null;
created_at: string;
updated_at: string;
}

/** 检索引用（引用纪律：必须带 docTitle/chapterTitle/page/quote，quote 为 chunk 原文子串） */
export interface Citation {
docId: string;
docTitle: string;
chapterId: string | null;
chapterTitle: string;
page: number | null;
chunkId: string;
quote: string;
}

/* ---------------- ID 与时间工具 ---------------- */

export function newLibId(prefix: string): string {
return `${prefix}_${crypto.randomBytes(9).toString('hex')}`;
}

export function nowIso(): string {
return new Date().toISOString();
}

/* ---------------- 连接单例 ---------------- */

let dbSingleton: DatabaseSync | null = null;
let vectorAvailable = false;
let vectorLoadError: string | null = null;

/** sqlite-vec 是否可用（loadExtension 成功且 vec0 表已建）。 */
export function hasVector(): boolean {
return vectorAvailable;
}

/** 向量不可用时的原因（供 Boss 后台/日志如实展示，不假装）。 */
export function vectorUnavailableReason(): string | null {
return vectorAvailable? null: vectorLoadError;
}

/**
* 尝试加载 sqlite-vec。
* 步骤：动态 import('sqlite-vec') → 取其 load() 或 getLoadablePath() →
* DatabaseSync.loadExtension(path)。任一环节失败返回 false 并记录原因。
* 注：node:sqlite 的 loadExtension 在不同 Node 版本可用性不同，故全程 try/catch。
*/
async function tryLoadSqliteVec(db: DatabaseSync): Promise<boolean> {
try {
// 动态导入：包未安装时在此抛错，走降级
const mod: any = await import('sqlite-vec').catch(() => null);
if (!mod) {
vectorLoadError = 'sqlite-vec 未安装（待 Boss 批准安装），向量路降级关闭';
return false;
}
const loadableDb = db as unknown as { loadExtension?: (p: string) => void};
if (typeof loadableDb.loadExtension!== 'function') {
vectorLoadError = '当前 Node 运行时 DatabaseSync 不支持 loadExtension，向量路降级关闭';
return false;
}
if (typeof mod.load === 'function') {
mod.load(db);
} else if (typeof mod.getLoadablePath === 'function') {
loadableDb.loadExtension(mod.getLoadablePath());
} else {
vectorLoadError = 'sqlite-vec 包缺少 load/getLoadablePath，向量路降级关闭';
return false;
}
// 冒烟验证：vec_version() 可调用才算真加载
const row = db.prepare('SELECT vec_version() AS v').get() as { v?: string} | undefined;
if (!row?.v) {
vectorLoadError = 'sqlite-vec 已加载但 vec_version() 无返回，向量路降级关闭';
return false;
}
return true;
} catch (err) {
vectorLoadError = `sqlite-vec 加载失败：${err instanceof Error? err.message: String(err)}`;
return false;
}
}

/**
* 打开（或复用）library.db 连接并完成建表/迁移。
* customPath 供测试脚本传临时库路径（真实临时 DB，非 mock）。
*/
export async function getLibraryDb(customPath?: string): Promise<DatabaseSync> {
if (dbSingleton &&!customPath) return dbSingleton;

const finalPath = customPath || LIBRARY_DB_PATH;
const dir = path.dirname(finalPath);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true});

const db = new DatabaseSync(finalPath, { allowExtension: true });
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

initTables(db);
migrate(db);

// 向量扩展：失败自动降级（hasVector=false），不阻塞主流程
vectorAvailable = await tryLoadSqliteVec(db);
if (vectorAvailable) {
initVectorTable(db);
}

if (!customPath) dbSingleton = db;
return db;
}

/** 关闭单例（测试收尾/进程退出用）。 */
export function closeLibraryDb(): void {
try {
dbSingleton?.close();
} catch {
// 已关闭则忽略
}
dbSingleton = null;
vectorAvailable = false;
}

/* ---------------- 建表（architecture.md 表清单） ---------------- */

const SCHEMA_VERSION = 2;

function initTables(db: DatabaseSync): void {
db.exec(`
CREATE TABLE IF NOT EXISTS lib_schema_meta (
key TEXT PRIMARY KEY,
value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lib_documents (
id TEXT PRIMARY KEY,
owner_id TEXT NOT NULL,
title TEXT NOT NULL DEFAULT '',
author TEXT NOT NULL DEFAULT '',
format TEXT NOT NULL DEFAULT 'unknown',
source TEXT NOT NULL DEFAULT 'upload',
visibility TEXT NOT NULL DEFAULT 'private'
CHECK (visibility IN ('private','shared','public')),
category TEXT NOT NULL DEFAULT '',
tags_json TEXT NOT NULL DEFAULT '[]',
file_ref TEXT NOT NULL DEFAULT '',
sha256 TEXT NOT NULL DEFAULT '',
status TEXT NOT NULL DEFAULT 'pending',
error TEXT,
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_docs_owner ON lib_documents(owner_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_lib_docs_sha ON lib_documents(owner_id, sha256);
CREATE INDEX IF NOT EXISTS idx_lib_docs_status ON lib_documents(status);

CREATE TABLE IF NOT EXISTS lib_chapters (
id TEXT PRIMARY KEY,
doc_id TEXT NOT NULL REFERENCES lib_documents(id) ON DELETE CASCADE,
idx INTEGER NOT NULL,
title TEXT NOT NULL DEFAULT '',
page_start INTEGER,
page_end INTEGER,
char_start INTEGER NOT NULL DEFAULT 0,
char_end INTEGER NOT NULL DEFAULT 0,
UNIQUE(doc_id, idx)
);
CREATE INDEX IF NOT EXISTS idx_lib_chapters_doc ON lib_chapters(doc_id, idx);

CREATE TABLE IF NOT EXISTS lib_chunks (
id TEXT PRIMARY KEY,
doc_id TEXT NOT NULL REFERENCES lib_documents(id) ON DELETE CASCADE,
chapter_id TEXT REFERENCES lib_chapters(id) ON DELETE SET NULL,
idx INTEGER NOT NULL,
text TEXT NOT NULL,
page INTEGER,
char_start INTEGER NOT NULL DEFAULT 0,
char_end INTEGER NOT NULL DEFAULT 0,
ocr_confidence REAL,
UNIQUE(doc_id, idx)
);
CREATE INDEX IF NOT EXISTS idx_lib_chunks_doc ON lib_chunks(doc_id, idx);
CREATE INDEX IF NOT EXISTS idx_lib_chunks_chapter ON lib_chunks(chapter_id);

-- FTS5 external-content：正文只存 lib_chunks 一份，索引靠触发器同步
CREATE VIRTUAL TABLE IF NOT EXISTS lib_chunks_fts USING fts5(
text,
content='lib_chunks',
content_rowid='rowid',
tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS lib_progress (
user_id TEXT NOT NULL,
doc_id TEXT NOT NULL REFERENCES lib_documents(id) ON DELETE CASCADE,
locator_json TEXT NOT NULL DEFAULT '{}',
percent REAL NOT NULL DEFAULT 0,
updated_at TEXT NOT NULL,
PRIMARY KEY (user_id, doc_id)
);

CREATE TABLE IF NOT EXISTS lib_annotations (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
doc_id TEXT NOT NULL REFERENCES lib_documents(id) ON DELETE CASCADE,
chapter_id TEXT,
locator_json TEXT NOT NULL DEFAULT '{}',
quote TEXT NOT NULL DEFAULT '',
note TEXT NOT NULL DEFAULT '',
color TEXT NOT NULL DEFAULT 'yellow',
created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_anno_user_doc ON lib_annotations(user_id, doc_id);

CREATE TABLE IF NOT EXISTS lib_knowledge (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
kind TEXT NOT NULL DEFAULT 'note'
CHECK (kind IN ('concept','person','claim','note','card')),
title TEXT NOT NULL DEFAULT '',
body TEXT NOT NULL DEFAULT '',
source_doc_id TEXT,
source_chunk_id TEXT,
verified INTEGER NOT NULL DEFAULT 0,
created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_know_user ON lib_knowledge(user_id, kind);

CREATE TABLE IF NOT EXISTS lib_edges (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
from_id TEXT NOT NULL,
to_id TEXT NOT NULL,
rel TEXT NOT NULL DEFAULT '',
source TEXT NOT NULL DEFAULT 'ai' CHECK (source IN ('ai','user')),
verified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lib_edges_user ON lib_edges(user_id, from_id);

CREATE TABLE IF NOT EXISTS lib_cards (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
doc_id TEXT NOT NULL,
front TEXT NOT NULL DEFAULT '',
back TEXT NOT NULL DEFAULT '',
due_at TEXT NOT NULL,
interval_days REAL NOT NULL DEFAULT 1,
ease REAL NOT NULL DEFAULT 2.5,
reps INTEGER NOT NULL DEFAULT 0,
lapses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lib_cards_due ON lib_cards(user_id, due_at);

CREATE TABLE IF NOT EXISTS lib_quizzes (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
doc_id TEXT NOT NULL,
questions_json TEXT NOT NULL DEFAULT '[]',
answers_json TEXT NOT NULL DEFAULT '[]',
score REAL,
created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lib_research (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
topic TEXT NOT NULL DEFAULT '',
doc_ids_json TEXT NOT NULL DEFAULT '[]',
status TEXT NOT NULL DEFAULT 'pending',
plan_json TEXT NOT NULL DEFAULT '{}',
report_json TEXT NOT NULL DEFAULT '{}',
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_research_user ON lib_research(user_id, updated_at);

CREATE TABLE IF NOT EXISTS lib_jobs (
id TEXT PRIMARY KEY,
user_id TEXT NOT NULL,
kind TEXT NOT NULL CHECK (kind IN ('ingest','ocr','embed','research')),
ref_id TEXT NOT NULL,
status TEXT NOT NULL DEFAULT 'queued',
progress REAL NOT NULL DEFAULT 0,
error TEXT,
created_at TEXT NOT NULL,
updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lib_jobs_user ON lib_jobs(user_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_lib_jobs_ref ON lib_jobs(ref_id);
`);

// FTS 同步触发器（external-content 标准三件套；重复执行安全）
db.exec(`
CREATE TRIGGER IF NOT EXISTS lib_chunks_ai AFTER INSERT ON lib_chunks BEGIN
INSERT INTO lib_chunks_fts(rowid, text) VALUES (new.rowid, new.text);
END;
CREATE TRIGGER IF NOT EXISTS lib_chunks_ad AFTER DELETE ON lib_chunks BEGIN
INSERT INTO lib_chunks_fts(lib_chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
END;
CREATE TRIGGER IF NOT EXISTS lib_chunks_au AFTER UPDATE ON lib_chunks BEGIN
INSERT INTO lib_chunks_fts(lib_chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
INSERT INTO lib_chunks_fts(rowid, text) VALUES (new.rowid, new.text);
END;
`);
}

/**
* 向量表（仅 sqlite-vec 可用时建）。
* vec0 主键用 chunk 的 rowid（整数），+chunk_id 为辅助列存业务 id 便于回查；
* embedding float[384] 与 MiniLM 输出维度一致。vec0 不支持触发器，同步靠应用层
* （ingest.ts 写向量、删文档时显式删向量）。
*/
function initVectorTable(db: DatabaseSync): void {
db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS lib_chunk_vec USING vec0(
chunk_rowid INTEGER PRIMARY KEY,
embedding float[${EMBEDDING_DIM}],
+chunk_id TEXT
);
`);
}

/* ---------------- 迁移（只加不删，幂等） ---------------- */

function migrate(db: DatabaseSync): void {
const row = db
.prepare("SELECT value FROM lib_schema_meta WHERE key = 'schema_version'")
.get() as { value?: string} | undefined;
const current = row?.value? Number(row.value): 0;

if (current < 1) {
// v1：首版表结构即 initTables 全量；此处仅落版本号
db.prepare(
"INSERT INTO lib_schema_meta(key, value) VALUES ('schema_version',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
).run(String(SCHEMA_VERSION));
}

if (current < 2) {
// v2：lib_documents 加 category/tags_json（书架筛选）；lib_plans 并入统一迁移（原 learning.ts 自建）
for (const ddl of [
"ALTER TABLE lib_documents ADD COLUMN category TEXT NOT NULL DEFAULT ''",
"ALTER TABLE lib_documents ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'",
]) {
try { db.exec(ddl); } catch { /* 列已存在（新库 CREATE 已含）则跳过 */ }
}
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
db.prepare(
"INSERT INTO lib_schema_meta(key, value) VALUES ('schema_version',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
).run(String(SCHEMA_VERSION));
}
}

/* ---------------- 文档行小工具（供 ingest/search 共用） ---------------- */

export function getDocument(db: DatabaseSync, docId: string): LibDocument | null {
const row = db.prepare('SELECT * FROM lib_documents WHERE id =?').get(docId) as
| LibDocument
| undefined;
return row?? null;
}

/**
* 可见性判定（隔离核心）：
* - owner 本人永远可见；
* - visibility='shared'|'public' 的文档其他登录用户可读（只读，写操作仍限 owner）；
* - 'private' 对非 owner 一律不可见（调用方应返回 404 语义，不泄露存在性）。
*/
export function canReadDocument(doc: LibDocument, userId: string): boolean {
if (!doc ||!userId) return false;
if (doc.owner_id === userId) return true;
return doc.visibility === 'shared' || doc.visibility === 'public';
}

export function setDocumentStatus(
db: DatabaseSync,
docId: string,
status: DocStatus,
error?: string | null,
): void {
db.prepare('UPDATE lib_documents SET status =?, error =?, updated_at =? WHERE id =?').run(
status,
error?? null,
nowIso(),
docId,
);
}

/** sha256 去重查询：同一 owner 下同内容文件已入库则返回既有文档（不重复解析）。 */
export function findDocumentBySha256(
db: DatabaseSync,
ownerId: string,
sha256: string,
): LibDocument | null {
if (!sha256) return null;
const row = db
.prepare(
"SELECT * FROM lib_documents WHERE owner_id =? AND sha256 =? AND status!= 'failed' ORDER BY created_at ASC LIMIT 1",
)
.get(ownerId, sha256) as LibDocument | undefined;
return row?? null;
}

/** 删除文档及其章节/chunk/向量（FTS 靠触发器同步；vec0 无触发器须显式删）。 */
export function deleteDocumentCascade(db: DatabaseSync, docId: string): void {
db.exec('BEGIN IMMEDIATE');
try {
if (vectorAvailable) {
db.prepare(
'DELETE FROM lib_chunk_vec WHERE chunk_rowid IN (SELECT rowid FROM lib_chunks WHERE doc_id =?)',
).run(docId);
}
// lib_chunks/lib_chapters 由外键 CASCADE 随文档删除；FTS 触发器在 chunk 删除时同步
db.prepare('DELETE FROM lib_documents WHERE id =?').run(docId);
db.exec('COMMIT');
} catch (err) {
try {
db.exec('ROLLBACK');
} catch {}
throw err;
}
}

/** lib_jobs 小工具：入库/OCR/嵌入/研究任务镜像（与 Agent Runtime 桥接见后续 routes/research）。 */
export function createLibJob(
db: DatabaseSync,
input: { userId: string; kind: LibJobKind; refId: string},
): LibJob {
const job: LibJob = {
id: newLibId('job'),
user_id: input.userId,
kind: input.kind,
ref_id: input.refId,
status: 'queued',
progress: 0,
error: null,
created_at: nowIso(),
updated_at: nowIso(),
};
db.prepare(
`INSERT INTO lib_jobs (id, user_id, kind, ref_id, status, progress, error, created_at, updated_at)
VALUES (?,?,?,?,?,?,?,?,?)`,
).run(job.id, job.user_id, job.kind, job.ref_id, job.status, job.progress, job.error, job.created_at, job.updated_at);
return job;
}

export function updateLibJob(
db: DatabaseSync,
jobId: string,
patch: { status?: LibJobStatus; progress?: number; error?: string | null},
): void {
const cur = db.prepare('SELECT * FROM lib_jobs WHERE id =?').get(jobId) as LibJob | undefined;
if (!cur) return;
db.prepare('UPDATE lib_jobs SET status =?, progress =?, error =?, updated_at =? WHERE id =?').run(
patch.status?? cur.status,
patch.progress!== undefined? Math.max(0, Math.min(1, patch.progress)): cur.progress,
patch.error!== undefined? patch.error: cur.error,
nowIso(),
jobId,
);
}

/**
* ONE AUTONOMOUS INTELLIGENCE · One Memory 长期记忆管理层（子任务 F）
*
* 在现有 server/ai/memoryStore.ts 之上补「管理面」：列表/搜索/分页、修改、
* 软删（archived）、导出、近重复去重。不改 memoryStore 本体，只读引用其导出。
*
* 数据访问口径（如实注明）：
* - 写操作优先走 aiMemoryStore 公开方法：updateMemory（含软删 status=archived）。
* - 读操作（带 q 搜索、分页、计数、导出、去重扫描）自开 DatabaseSync 直连
* ai_memory.db 只读查询——因为公开 listMemories 上限 200 条且不支持 q/offset。
* - 去重正式跑需要写 superseded_by 列，公开 updateMemory 不支持该字段，
* 故该一处直写 UPDATE 并同步删除 FTS 行（与 memoryStore 内部口径一致）。
*
* 隔离：所有方法强制按 userId 过滤，A 看不到 B。
* 语义记忆开关 ONE_AI_SEMANTIC_MEMORY 不在本文件改动（默认关，待 Boss 拍板）。
*/
import { DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {
aiMemoryStore,
type AIMemoryDatabase,
type AIMemoryRecord,
type MemoryCategory,
type MemoryStatus,
} from '../ai/memoryStore.ts';
import { cosineSimilarity, getEmbeddingProvider, isSemanticMemoryEnabled} from '../ai/semanticMemory.ts';

export interface MemoryListQuery {
q?: string;
category?: MemoryCategory;
status?: MemoryStatus | 'all';
page?: number;
pageSize?: number;
}

export interface MemoryListResult {
items: AIMemoryRecord[];
total: number;
page: number;
pageSize: number;
}

export interface MemoryUpdatePatch {
summary?: string;
category?: MemoryCategory;
importance?: number;
confidence?: number;
status?: MemoryStatus;
}

export interface MemoryExportResult {
userId: string;
exportedAt: string;
count: number;
memories: AIMemoryRecord[];
}

export interface DedupGroupReport {
keepId: string;
keepSummary: string;
supersededIds: string[];
similarities: number[];
}

export interface DedupReport {
userId: string;
dryRun: boolean;
threshold: number;
scanned: number;
groups: DedupGroupReport[];
supersededCount: number;
ranAt: string;
/** 实际用的相似度方法：semantic-vector=真向量余弦（mem0 fastembed）；lexical-jaccard=词面兜底（如实标注，不冒充语义） */
method?: 'semantic-vector' | 'lexical-jaccard';
methodNote?: string;
}

export interface MemoryStats {
userId: string;
total: number;
byStatus: Record<string, number>;
byCategory: Record<string, number>;
}

export interface MemoryAdminDeps {
store?: AIMemoryDatabase;
/** ai_memory.db 路径；缺省按与 memoryStore 相同的环境变量规则解析 */
dbPath?: string;
}

function resolveMemoryDbPath(custom?: string): string {
if (custom && custom.trim()) return custom.trim();
if (process.env.EARTH_ONE_AI_MEMORY_DB_FILE) return process.env.EARTH_ONE_AI_MEMORY_DB_FILE;
const dir = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
return path.join(dir, 'ai_memory.db');
}

// 与 memoryStore 内部同口径的分词/Jaccard（原函数未导出，此处独立实现）
function buildTextBigrams(text: string): Set<string> {
const clean = text.toLowerCase().replace(/[\s，。！？、,.!?;；:"'“”‘’()（）\[\]]/g, '');
const tokens = new Set<string>();
const words = text.toLowerCase().match(/[a-z0-9_+-]{2,}/g) || [];
for (const w of words) tokens.add(w);
for (let i = 0; i < clean.length - 1; i++) tokens.add(clean.slice(i, i + 2));
return tokens;
}

export function memoryJaccardSimilarity(a: string, b: string): number {
const sa = buildTextBigrams(a);
const sb = buildTextBigrams(b);
if (sa.size === 0 || sb.size === 0) return 0;
let inter = 0;
for (const item of sa) if (sb.has(item)) inter++;
return inter / (sa.size + sb.size - inter);
}

function mapRow(row: any): AIMemoryRecord {
return {
id: String(row.id),
userId: String(row.user_id),
category: (row.category as MemoryCategory) || 'fact',
summary: String(row.summary),
canonicalKey: String(row.canonical_key || ''),
keywords: String(row.keywords || ''),
confidence: Number(row.confidence?? 0.85),
importance: Number(row.importance?? 5),
status: (row.status as MemoryStatus) || 'active',
supersededBy: row.superseded_by? String(row.superseded_by): null,
sourceSessionId: String(row.source_session_id || ''),
sourceQuote: String(row.source_quote || ''),
timesRecalled: Number(row.times_recalled || 0),
lastRecalledAt: Number(row.last_recalled_at || 0),
createdAt: Number(row.created_at || 0),
updatedAt: Number(row.updated_at || 0),
};
}

export interface MemoryAdmin {
listMemories(userId: string, query?: MemoryListQuery): MemoryListResult;
updateMemory(userId: string, id: string, patch: MemoryUpdatePatch): AIMemoryRecord | null;
deleteMemory(userId: string, id: string): boolean;
exportMemories(userId: string): MemoryExportResult;
dedupMemories(userId: string, opts?: { dryRun?: boolean; threshold?: number}): DedupReport;
dedupMemoriesSemantic(userId: string, opts?: { dryRun?: boolean; threshold?: number}): Promise<DedupReport>;
getStats(userId: string): MemoryStats;
close(): void;
}

export function createMemoryAdmin(deps: MemoryAdminDeps = {}): MemoryAdmin {
const store = deps.store || aiMemoryStore;
const dbPath = resolveMemoryDbPath(deps.dbPath);
let db: DatabaseSync | null = null;

function getDb(): DatabaseSync {
if (!db) {
db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
}
return db;
}

function cleanUserId(userId: string): string {
return (userId || 'guest').trim() || 'guest';
}

// 共享 guest 桶隔离（审查第 6 批①）：语义记忆开时落到 'guest' 说明无有效身份
// （未登录且无签名令牌），管理面直查 SQL 也不得读写共享桶，与 memoryStore 的
// upsert/recall/list 守卫同口径；开关关时保持旧行为（回滚演练依据）。
function isGuestBucketBlocked(uid: string): boolean {
return uid === 'guest' && isSemanticMemoryEnabled();
}

function listMemories(userId: string, query: MemoryListQuery = {}): MemoryListResult {
const uid = cleanUserId(userId);
const page = Math.max(1, Math.floor(query.page || 1));
const pageSize = Math.max(1, Math.min(200, Math.floor(query.pageSize || 50)));
if (isGuestBucketBlocked(uid)) return { items: [], total: 0, page, pageSize};
const conditions: string[] = ['user_id =?'];
const params: any[] = [uid];
const status = query.status || 'active';
if (status!== 'all') {
conditions.push('status =?');
params.push(status);
}
if (query.category) {
conditions.push('category =?');
params.push(query.category);
}
const q = (query.q || '').trim();
if (q) {
conditions.push('(summary LIKE? OR keywords LIKE? OR canonical_key LIKE?)');
const like = `%${q}%`;
params.push(like, like, like);
}
const where = conditions.join(' AND ');
const conn = getDb();
const countRow = conn.prepare(`SELECT COUNT(*) AS cnt FROM ai_memories WHERE ${where}`).get(...params) as { cnt: number};
const total = Number(countRow?.cnt || 0);
const rows = conn
.prepare(
`SELECT * FROM ai_memories WHERE ${where}
ORDER BY importance DESC, updated_at DESC LIMIT? OFFSET?`
)
.all(...params, pageSize, (page - 1) * pageSize);
return { items: rows.map(mapRow), total, page, pageSize};
}

function updateMemory(userId: string, id: string, patch: MemoryUpdatePatch): AIMemoryRecord | null {
if (isGuestBucketBlocked(cleanUserId(userId))) return null;
// 走公开方法：自带用户隔离、卫生门槛与 FTS 同步
return store.updateMemory(cleanUserId(userId), id, patch);
}

function deleteMemory(userId: string, id: string): boolean {
if (isGuestBucketBlocked(cleanUserId(userId))) return false;
// 软删：置 archived（不走 store.deleteMemory 的硬删），保留审计痕迹
const updated = store.updateMemory(cleanUserId(userId), id, { status: 'archived'});
return updated!== null;
}

function exportMemories(userId: string): MemoryExportResult {
const uid = cleanUserId(userId);
if (isGuestBucketBlocked(uid)) {
return { userId: uid, exportedAt: new Date().toISOString(), count: 0, memories: []};
}
const rows = getDb()
.prepare('SELECT * FROM ai_memories WHERE user_id =? ORDER BY created_at ASC')
.all(uid);
const memories = rows.map(mapRow);
return { userId: uid, exportedAt: new Date().toISOString(), count: memories.length, memories};
}

function dedupMemories(
userId: string,
opts: { dryRun?: boolean; threshold?: number} = {}
): DedupReport {
const uid = cleanUserId(userId);
const dryRun = opts.dryRun!== false; // 默认只报告，正式跑需显式 dryRun:false
const threshold =
typeof opts.threshold === 'number' && opts.threshold > 0 && opts.threshold <= 1? opts.threshold: 0.72;
if (isGuestBucketBlocked(uid)) {
return {
userId: uid,
dryRun,
threshold,
scanned: 0,
groups: [],
supersededCount: 0,
ranAt: new Date().toISOString(),
};
}
const conn = getDb();
const rows = conn
.prepare(`SELECT * FROM ai_memories WHERE user_id =? AND status = 'active' ORDER BY importance DESC, updated_at DESC`)
.all(uid)
.map(mapRow);

// 贪心聚类：按重要度/新近度排序后依次归组，组内与保留条相似度 >= 阈值即判重复
const groups: DedupGroupReport[] = [];
const assigned = new Set<string>();
for (const candidate of rows) {
if (assigned.has(candidate.id)) continue;
const group: DedupGroupReport = {
keepId: candidate.id,
keepSummary: candidate.summary,
supersededIds: [],
similarities: [],
};
for (const other of rows) {
if (other.id === candidate.id || assigned.has(other.id)) continue;
const sim = memoryJaccardSimilarity(candidate.summary, other.summary);
if (sim >= threshold) {
group.supersededIds.push(other.id);
group.similarities.push(Number(sim.toFixed(4)));
assigned.add(other.id);
}
}
if (group.supersededIds.length > 0) {
assigned.add(candidate.id);
groups.push(group);
}
}

let supersededCount = 0;
if (!dryRun) {
const now = Date.now();
// 直写说明：公开 updateMemory 不支持 superseded_by 字段，故此处直写并清 FTS
const stmt = conn.prepare(
`UPDATE ai_memories SET status = 'superseded', superseded_by =?, updated_at =? WHERE id =? AND user_id =? AND status = 'active'`
);
const ftsStmt = conn.prepare('DELETE FROM ai_memories_fts WHERE memory_id =?');
for (const group of groups) {
for (const dupId of group.supersededIds) {
const info = stmt.run(group.keepId, now, dupId, uid);
if (Number(info.changes || 0) > 0) {
ftsStmt.run(dupId);
supersededCount++;
}
}
}
} else {
supersededCount = groups.reduce((n, g) => n + g.supersededIds.length, 0);
}

return {
userId: uid,
dryRun,
threshold,
scanned: rows.length,
groups,
supersededCount,
ranAt: new Date().toISOString(),
method: 'lexical-jaccard',
methodNote: '词面 Jaccard 相似度（同步兜底路径，非向量语义）',
};
}

/**
 * 真语义去重（2026-12-04 旗舰后端补强）：用 getEmbeddingProvider（mem0
 * fast-bge-small-zh-v1.5 本地向量，或 Boss 配置的外部 embedding 端点）对每条
 * 记忆摘要算向量，余弦相似度 >= 阈值（默认 0.86）判重复。
 * 向量不可用（provider 为 null / 任一 embed 失败 / 维度不一致）时整轮降级回
 * 词面 Jaccard，并在报告 method/methodNote 里如实标注，绝不冒充语义。
 * 聚类与落库口径与 dedupMemories 完全一致（贪心聚类、superseded 直写+清 FTS）。
 */
async function dedupMemoriesSemantic(
userId: string,
opts: { dryRun?: boolean; threshold?: number} = {}
): Promise<DedupReport> {
const uid = cleanUserId(userId);
const dryRun = opts.dryRun!== false;
const threshold =
typeof opts.threshold === 'number' && opts.threshold > 0 && opts.threshold <= 1? opts.threshold: 0.86;
const provider = getEmbeddingProvider();
if (!provider || isGuestBucketBlocked(uid)) {
const fallback = dedupMemories(userId, { dryRun, threshold: opts.threshold});
return {
...fallback,
method: 'lexical-jaccard',
methodNote: !provider
? '向量提供方不可用（mem0 未启用或未配置 embedding 端点），已降级词面 Jaccard，非向量语义'
: '游客桶隔离拦截，未扫描',
};
}
const conn = getDb();
const rows = conn
.prepare(`SELECT * FROM ai_memories WHERE user_id =? AND status = 'active' ORDER BY importance DESC, updated_at DESC`)
.all(uid)
.map(mapRow);
const vectors = new Map<string, number[]>();
for (const row of rows) {
const vec = await provider.embed(row.summary).catch(() => null);
if (!vec || vec.length === 0) {
const fallback = dedupMemories(userId, { dryRun, threshold: opts.threshold});
return {
...fallback,
method: 'lexical-jaccard',
methodNote: `向量计算失败（记忆 ${row.id} 无向量返回），已整轮降级词面 Jaccard，非向量语义`,
};
}
vectors.set(row.id, vec);
}
const groups: DedupGroupReport[] = [];
const assigned = new Set<string>();
for (const candidate of rows) {
if (assigned.has(candidate.id)) continue;
const group: DedupGroupReport = {
keepId: candidate.id,
keepSummary: candidate.summary,
supersededIds: [],
similarities: [],
};
const candVec = vectors.get(candidate.id) || [];
for (const other of rows) {
if (other.id === candidate.id || assigned.has(other.id)) continue;
const sim = cosineSimilarity(candVec, vectors.get(other.id) || []);
if (sim >= threshold) {
group.supersededIds.push(other.id);
group.similarities.push(Number(sim.toFixed(4)));
assigned.add(other.id);
}
}
if (group.supersededIds.length > 0) {
assigned.add(candidate.id);
groups.push(group);
}
}
let supersededCount = 0;
if (!dryRun) {
const now = Date.now();
const stmt = conn.prepare(
`UPDATE ai_memories SET status = 'superseded', superseded_by =?, updated_at =? WHERE id =? AND user_id =? AND status = 'active'`
);
const ftsStmt = conn.prepare('DELETE FROM ai_memories_fts WHERE memory_id =?');
for (const group of groups) {
for (const dupId of group.supersededIds) {
const info = stmt.run(group.keepId, now, dupId, uid);
if (Number(info.changes || 0) > 0) {
ftsStmt.run(dupId);
supersededCount++;
}
}
}
} else {
supersededCount = groups.reduce((n, g) => n + g.supersededIds.length, 0);
}
return {
userId: uid,
dryRun,
threshold,
scanned: rows.length,
groups,
supersededCount,
ranAt: new Date().toISOString(),
method: 'semantic-vector',
methodNote: `真向量余弦相似度（${provider.model}）`,
};
}

function getStats(userId: string): MemoryStats {
const uid = cleanUserId(userId);
if (isGuestBucketBlocked(uid)) return { userId: uid, total: 0, byStatus: {}, byCategory: {}};
const conn = getDb();
const statusRows = conn
.prepare('SELECT status, COUNT(*) AS cnt FROM ai_memories WHERE user_id =? GROUP BY status')
.all(uid) as Array<{ status: string; cnt: number}>;
const catRows = conn
.prepare('SELECT category, COUNT(*) AS cnt FROM ai_memories WHERE user_id =? GROUP BY category')
.all(uid) as Array<{ category: string; cnt: number}>;
const byStatus: Record<string, number> = {};
let total = 0;
for (const r of statusRows) {
byStatus[r.status] = Number(r.cnt);
total += Number(r.cnt);
}
const byCategory: Record<string, number> = {};
for (const r of catRows) byCategory[r.category] = Number(r.cnt);
return { userId: uid, total, byStatus, byCategory};
}

return {
listMemories,
updateMemory,
deleteMemory,
exportMemories,
dedupMemories,
dedupMemoriesSemantic,
getStats,
close() {
if (db) {
try {
db.close();
} catch {}
db = null;
}
},
};
}

export const memoryAdmin: MemoryAdmin = createMemoryAdmin();

export function listMemories(userId: string, query?: MemoryListQuery): MemoryListResult {
return memoryAdmin.listMemories(userId, query);
}

export function updateMemory(userId: string, id: string, patch: MemoryUpdatePatch): AIMemoryRecord | null {
return memoryAdmin.updateMemory(userId, id, patch);
}

export function deleteMemory(userId: string, id: string): boolean {
return memoryAdmin.deleteMemory(userId, id);
}

export function exportMemories(userId: string): MemoryExportResult {
return memoryAdmin.exportMemories(userId);
}

export function dedupMemories(
userId: string,
opts?: { dryRun?: boolean; threshold?: number}
): DedupReport {
return memoryAdmin.dedupMemories(userId, opts);
}

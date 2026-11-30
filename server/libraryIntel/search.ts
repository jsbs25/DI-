/**
* ONE LIBRARY INTELLIGENCE · 服务端核心 search.ts
* 职责：混合检索 hybridSearch —— FTS5 BM25 + sqlite-vec KNN（无向量降级）+
* 同义词扩展，三路 RRF 融合；docIds/chapterId 过滤；返回带引用的结果。
*
* 每条结果必带 citation{docTitle, chapterTitle, page, quote}，
* quote 为 chunk 原文的逐字子串（截取含命中词的窗口），禁止编造页码/引文；
* 无命中返回空数组，上层（readingAi）必须明说无依据。
*
* 所有查询强制 owner 过滤：owner_id = userId 或 visibility in
* ('shared','public')；docIds 传入时仍与可见集求交，越权文档不泄露存在性。
*
*
* - sqlite-vec 不可用（db.hasVector()=false）或嵌入模型不可用（embedQuery=null）
* → 只跑 FTS5+同义词两路，RRF 照常融合，功能不瘫痪。
* - 同义词：优先复用现有语义记忆表（server/ai/semanticMemory.ts 的
* expandQuerySynonyms，动态导入）；导入失败（路径/开关问题）→ 本地小表兜底，
* 不因同义词缺失中断检索。
* - FTS5 查询构造：用户输入一律分词后逐词加引号转义（防 FTS 语法注入/报错），
* 原词与同义词以 OR 连接保召回，排序靠 BM25+RRF。
* - 中文：unicode61 按字切分，查询词组以短语形式（引号包裹）提交可命中连续字串；
* 召回弱时的 bigram 列改造为后续项（tech-selection 降级表），本版不假装已做。
*
* 无新增（sqlite-vec/transformers 的降级由 db/embed 处理）。
*/
import type { DatabaseSync} from 'node:sqlite';
import { hasVector, type Citation, type LibChunk} from './db.ts';
import { embedQuery, vectorToBlob} from './embed.ts';

/* ---------------- 类型 ---------------- */

export interface HybridSearchOptions {
docIds?: string[];
chapterId?: string;
limit?: number; // 默认 8，上限 50
/** 单路候选池大小（RRF 融合前），默认 50 */
candidatePool?: number;
}

export interface SearchHit {
chunk: LibChunk;
score: number; // RRF 融合分（越大越相关）
citation: Citation;
/** 命中的检索路（调试/如实展示用）：fts / vec / syn */
routes: Array<'fts' | 'vec' | 'syn'>;
}

/* ---------------- 同义词（复用语义记忆表 + 本地兜底） ---------------- */

/** 本地兜底小表（语义记忆表不可达时用；只做召回扩展，不改存储）。 */
const LOCAL_SYNONYMS: string[][] = [
['书', '书库', '图书馆', '读书', '看书', 'book', 'library'],
['学习', '学', '练习', '复习', 'study', 'learn'],
['阿拉伯语', '阿语', 'arabic'],
['英语', '英文', 'english'],
['知识', '学问', 'knowledge'],
['历史', '史', 'history'],
['哲学', '思想', 'philosophy'],
['宗教', '信仰', 'religion', 'faith'],
['科学', 'science'],
['文学', 'literature'],
];

let synonymFn: ((q: string) => Set<string>) | null | undefined;

async function loadSynonymFn(): Promise<(q: string) => Set<string>> {
if (synonymFn!== undefined) return synonymFn?? localExpand;
try {
// 复用现有语义记忆同义词表（相对路径：server/libraryIntel → server/ai）
const mod: any = await import('../ai/semanticMemory.ts').catch(() => null);
if (mod && typeof mod.expandQuerySynonyms === 'function') {
synonymFn = mod.expandQuerySynonyms as (q: string) => Set<string>;
return synonymFn;
}
} catch {
// 落本地兜底
}
synonymFn = null;
return localExpand;
}

function localExpand(query: string): Set<string> {
const out = new Set<string>();
const lower = String(query || '').toLowerCase();
for (const group of LOCAL_SYNONYMS) {
const hit = group.some((w) => lower.includes(w.toLowerCase()));
if (hit) for (const w of group) out.add(w.toLowerCase());
}
return out;
}

/* ---------------- FTS 查询构造 ---------------- */

/** 分词：拉丁/数字词 + CJK 连续串（unicode61 下 CJK 按字切，短语查询保词组召回）。 */
export function tokenizeQuery(query: string): string[] {
const raw = String(query || '').trim();
if (!raw) return [];
const tokens = new Set<string>();
for (const m of raw.matchAll(/[A-Za-z0-9][A-Za-z0-9_+-]*/g)) tokens.add(m[0].toLowerCase());
for (const m of raw.matchAll(/[\u4e00-\u9fff\u0600-\u06ff]{2,}/g)) tokens.add(m[0]);
// 单字 CJK/阿语词也保留（用户只输一个字时）
if (tokens.size === 0) {
for (const m of raw.matchAll(/[\u4e00-\u9fff\u0600-\u06ff]/g)) tokens.add(m[0]);
}
return [...tokens].slice(0, 16);
}

/** FTS5 安全查询：每词双引号包裹（内部双引号双写转义），OR 连接。 */
export function buildFtsQuery(tokens: string[]): string {
return tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ');
}

/* ---------------- 可见性过滤 SQL ---------------- */

/**
* 可见文档子查询：本人全部 + shared/public。
* 返回 {sql, params} 供各路查询拼 `doc_id IN (...)`。
*/
function visibleDocsClause(userId: string, docIds?: string[]): { sql: string; params: string[]} {
const base = `SELECT id FROM lib_documents WHERE (owner_id =? OR visibility IN ('shared','public'))`;
const params: string[] = [userId];
if (docIds && docIds.length > 0) {
const capped = docIds.slice(0, 100);
return {
sql: `${base} AND id IN (${capped.map(() => '?').join(',')})`,
params: [...params,...capped],
};
}
return { sql: base, params};
}

/* ---------------- 三路召回 ---------------- */

interface RankedRow {
chunkRowid: number;
chunkId: string;
}

function ftsRecall(
db: DatabaseSync,
userId: string,
ftsQuery: string,
opts: HybridSearchOptions,
pool: number,
): RankedRow[] {
if (!ftsQuery) return [];
const vis = visibleDocsClause(userId, opts.docIds);
const chapterClause = opts.chapterId? 'AND c.chapter_id =?': '';
const params: Array<string | number> = [ftsQuery,...vis.params];
if (opts.chapterId) params.push(opts.chapterId);
params.push(pool);
try {
const rows = db
.prepare(
`SELECT c.rowid AS chunk_rowid, c.id AS chunk_id
FROM lib_chunks_fts f
JOIN lib_chunks c ON c.rowid = f.rowid
WHERE f.text MATCH?
AND c.doc_id IN (${vis.sql})
${chapterClause}
ORDER BY bm25(lib_chunks_fts) ASC
LIMIT?`,
)
.all(...params) as Array<{ chunk_rowid: number; chunk_id: string}>;
if (rows.length > 0) {
return rows.map((r) => ({ chunkRowid: Number(r.chunk_rowid), chunkId: String(r.chunk_id)}));
}
// trigram 分词对 <3 字符的词无索引：短词（单/双字中文、短英文）走 LIKE 子串兜底
const shortTokens = [...ftsQuery.matchAll(/"((?:[^"]|"")+)"/g)]
.map((m) => m[1].replace(/""/g, '"'))
.filter((t) => t.length > 0 && t.length < 3);
const allTokens = [...ftsQuery.matchAll(/"((?:[^"]|"")+)"/g)].map((m) => m[1].replace(/""/g, '"'));
const likeTokens = (shortTokens.length > 0 ? shortTokens : allTokens).slice(0, 8);
if (likeTokens.length === 0) return [];
const likeClause = likeTokens.map(() => 'c.text LIKE ?').join(' OR ');
const likeParams: Array<string | number> = [
...likeTokens.map((t) => `%${t.replace(/[%_\\]/g, '\\$&')}%`),
...vis.params,
];
if (opts.chapterId) likeParams.push(opts.chapterId);
likeParams.push(pool);
const likeRows = db
.prepare(
`SELECT c.rowid AS chunk_rowid, c.id AS chunk_id
FROM lib_chunks c
WHERE (${likeClause})
AND c.doc_id IN (${vis.sql})
${chapterClause}
ORDER BY c.rowid ASC
LIMIT?`,
)
.all(...likeParams) as Array<{ chunk_rowid: number; chunk_id: string}>;
return likeRows.map((r) => ({ chunkRowid: Number(r.chunk_rowid), chunkId: String(r.chunk_id)}));
} catch {
// FTS 语法异常等：返回空路（其余路仍可工作），不抛错中断混合检索
return [];
}
}

async function vecRecall(
db: DatabaseSync,
userId: string,
query: string,
opts: HybridSearchOptions,
pool: number,
): Promise<RankedRow[]> {
if (!hasVector()) return [];
// 向量路超时竞速（2026-11-30 提速轮）：模型冷加载/慢时 800ms 内无向量就放弃本路，
// FTS 两路照常出结果（此前首次搜索要等模型加载数秒）。
const vec = await Promise.race([
embedQuery(query),
new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
]);
if (!vec) return []; // 模型不可用/超时 → 无向量路（不假装）
const vis = visibleDocsClause(userId, opts.docIds);
const chapterClause = opts.chapterId? 'AND c.chapter_id =?': '';
const params: Array<unknown> = [vectorToBlob(vec), pool * 4,...vis.params];
if (opts.chapterId) params.push(opts.chapterId);
params.push(pool);
try {
// vec0 KNN：embedding MATCH? AND k =? 取候选，再按可见性/章节过滤（暴力 KNN 小规模可接受）
const rows = db
.prepare(
`SELECT c.rowid AS chunk_rowid, c.id AS chunk_id
FROM lib_chunk_vec v
JOIN lib_chunks c ON c.rowid = v.chunk_rowid
WHERE v.embedding MATCH? AND k =?
AND c.doc_id IN (${vis.sql})
${chapterClause}
ORDER BY v.distance ASC
LIMIT?`,
)
.all(...(params as never[])) as Array<{ chunk_rowid: number; chunk_id: string}>;
return rows.map((r) => ({ chunkRowid: Number(r.chunk_rowid), chunkId: String(r.chunk_id)}));
} catch {
return [];
}
}

/* ---------------- RRF 融合与引用生成 ---------------- */

const RRF_K = 60;

/** 引用引文：取 chunk 原文内含首个命中词的窗口（逐字子串，≤300 字）。 */
export function makeQuote(chunkText: string, tokens: string[]): string {
const text = String(chunkText || '');
if (text.length <= 300) return text;
const lower = text.toLowerCase();
let hit = -1;
for (const t of tokens) {
const idx = lower.indexOf(t.toLowerCase());
if (idx >= 0) {
hit = idx;
break;
}
}
if (hit < 0) return text.slice(0, 300);
const start = Math.max(0, hit - 100);
return text.slice(start, start + 300);
}

/**
* 混合检索主入口。
* 流程：原词 FTS 路 + 同义词扩展 FTS 路 + 向量路（可用时）→ RRF 融合 →
* 回查 chunk/文档/章节生成引用 → 按融合分降序返回 limit 条。
*/
export async function hybridSearch(
db: DatabaseSync,
userId: string,
query: string,
opts: HybridSearchOptions = {},
): Promise<SearchHit[]> {
// 提速二轮（2026-12-01）：标记最近搜索时刻，后台嵌入循环据此让路（见 ingest.ts）
(globalThis as any).__oneLastLibSearchAt = Date.now();
const q = String(query || '').trim();
if (!q ||!String(userId || '').trim()) return [];
const limit = Math.max(1, Math.min(50, Math.trunc(opts.limit || 8)));
const pool = Math.max(limit, Math.min(200, Math.trunc(opts.candidatePool || 50)));

const tokens = tokenizeQuery(q);
if (tokens.length === 0) return [];

const expand = await loadSynonymFn();
const synTokens = [...expand(q)].filter((t) => t &&!tokens.includes(t.toLowerCase())).slice(0, 16);

const ftsRows = ftsRecall(db, userId, buildFtsQuery(tokens), opts, pool);
const synRows = synTokens.length > 0? ftsRecall(db, userId, buildFtsQuery(synTokens), opts, pool): [];
const vecRows = await vecRecall(db, userId, q, opts, pool);

// RRF：每路按名次贡献 1/(K+rank)，同义词路权重 0.6（扩展词相关性弱于原词）
const fused = new Map<string, { score: number; routes: Set<'fts' | 'vec' | 'syn'>}>();
const addRoute = (rows: RankedRow[], route: 'fts' | 'vec' | 'syn', weight: number) => {
rows.forEach((r, i) => {
const cur = fused.get(r.chunkId) || { score: 0, routes: new Set<'fts' | 'vec' | 'syn'>()};
cur.score += weight / (RRF_K + i + 1);
cur.routes.add(route);
fused.set(r.chunkId, cur);
});
};
addRoute(ftsRows, 'fts', 1);
addRoute(vecRows, 'vec', 1);
addRoute(synRows, 'syn', 0.6);

if (fused.size === 0) return [];

const rankedIds = [...fused.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, limit);
const quoteTokens = [...tokens,...synTokens];

const hits: SearchHit[] = [];
const chunkStmt = db.prepare(
`SELECT c.*, d.title AS doc_title, COALESCE(ch.title, '') AS chapter_title
FROM lib_chunks c
JOIN lib_documents d ON d.id = c.doc_id
LEFT JOIN lib_chapters ch ON ch.id = c.chapter_id
WHERE c.id =?`,
);
for (const [chunkId, info] of rankedIds) {
const row = chunkStmt.get(chunkId) as
| (LibChunk & { doc_title: string; chapter_title: string})
| undefined;
if (!row) continue;
const chunk: LibChunk = {
id: row.id,
doc_id: row.doc_id,
chapter_id: row.chapter_id,
idx: row.idx,
text: row.text,
page: row.page,
char_start: row.char_start,
char_end: row.char_end,
ocr_confidence: row.ocr_confidence,
};
hits.push({
chunk,
score: info.score,
routes: [...info.routes],
citation: {
docId: row.doc_id,
docTitle: String(row.doc_title || '未命名'),
chapterId: row.chapter_id,
chapterTitle: String(row.chapter_title || ''),
page: row.page,
chunkId: row.id,
quote: makeQuote(row.text, quoteTokens),
},
});
}
return hits;
}

/**
* 按章节顺序读原文段（read_section 工具/阅读定位用）：
* 返回指定文档某章节（或整书）的 chunk 列表，仍强制可见性过滤。
*/
export function readSection(
db: DatabaseSync,
userId: string,
docId: string,
chapterId?: string,
limit = 50,
): Array<{ chunk: LibChunk; citation: Citation}> {
const vis = visibleDocsClause(userId, [docId]);
const chapterClause = chapterId? 'AND c.chapter_id =?': '';
const params: Array<string | number> = [...vis.params];
if (chapterId) params.push(chapterId);
params.push(Math.max(1, Math.min(200, limit)));
const rows = db
.prepare(
`SELECT c.*, d.title AS doc_title, COALESCE(ch.title, '') AS chapter_title
FROM lib_chunks c
JOIN lib_documents d ON d.id = c.doc_id
LEFT JOIN lib_chapters ch ON ch.id = c.chapter_id
WHERE c.doc_id IN (${vis.sql}) ${chapterClause}
ORDER BY c.idx ASC
LIMIT?`,
)
.all(...params) as unknown as Array<LibChunk & { doc_title: string; chapter_title: string}>;
return rows.map((row) => ({
chunk: {
id: row.id,
doc_id: row.doc_id,
chapter_id: row.chapter_id,
idx: row.idx,
text: row.text,
page: row.page,
char_start: row.char_start,
char_end: row.char_end,
ocr_confidence: row.ocr_confidence,
},
citation: {
docId: row.doc_id,
docTitle: String(row.doc_title || '未命名'),
chapterId: row.chapter_id,
chapterTitle: String(row.chapter_title || ''),
page: row.page,
chunkId: row.id,
quote: String(row.text || '').slice(0, 300),
},
}));
}

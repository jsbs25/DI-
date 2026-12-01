/**
* ONE 自主智能体执行核心 · 第二阶段 语义记忆（过渡实现，开关 ONE_AI_SEMANTIC_MEMORY 默认关）
*
* 诚实边界（不假装有向量库）：
* - 核查结论：现有 providers/router 没有接通任何 embedding 端点（Gemini SDK 虽有
* embedContent 能力，但全仓无调用、无免费 embedding API 配置、无向量存储）。
* - 本文件当前是「本地轻量混合召回」：关键词 + 同义词扩展 + CJK bigram/trigram
* 重叠 + 类别意图加权 + 重要度/置信度/时间衰减。能处理同义改写问句（如
* 「我老婆叫什么」→ 召回「妻子马晓梅」），但不是真向量语义。
* - 真向量接口已预留：EmbeddingProvider / getEmbeddingProvider()。配置
* ONE_AI_EMBEDDING_URL（OpenAI 兼容 /embeddings）+ ONE_AI_EMBEDDING_MODEL 后
* 可切换；未配置时返回 null，召回自动走本地混合路径，绝不冒充向量结果。
*
* 开关 ONE_AI_SEMANTIC_MEMORY（默认关）：关 → 全部调用点走旧链路（memoryStore
* 原 recallMemories / db 原 searchKnowledgeEntries / 旧身份解析），行为不变。
*/
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { isMem0Enabled, mem0Embed } from './mem0Client.ts';

/** 开关：2026-11-28 仍默认关（前端身份令牌未接线，见 oneAiSwitches.ts），环境变量 =1 可开。 */
export function isSemanticMemoryEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_SEMANTIC_MEMORY');
}

// ---------- 同义词扩展（中文为主，含英/阿常用词；只做召回扩展，不改存储） ----------

/** 同义词组：组内任一词命中查询时，其余词以较低权重加入扩展集 */
const SYNONYM_GROUPS: string[][] = [
['妻子', '老婆', '太太', '媳妇', '夫人', '晓梅', 'wife'],
['丈夫', '老公', '先生', 'husband'],
['喜欢', '爱', '偏好', '喜好', '爱吃', '爱听', '爱看', 'like', 'love'],
['讨厌', '不喜欢', '反感', '忌讳', '不要', '别', 'hate', 'dislike'],
['学习', '学', '练习', '练', '复习', '上课', 'study', 'learn'],
['音乐', '歌', '歌曲', '听歌', 'music', 'song'],
['书', '书库', '图书馆', '读书', '看书', 'book', 'library'],
['阿拉伯语', '阿语', 'arabic'],
['英语', '英文', 'english'],
['孩子', '儿子', '女儿', '小孩', 'kid', 'child'],
['工作', '上班', '职业', 'work', 'job'],
['决定', '改用', '换成', '定为', 'decide'],
['目标', '计划', '打算', 'goal', 'plan'],
['习惯', '经常', '总是', '每天', 'habit'],
['咖啡', 'coffee'],
['茶', '喝茶', 'tea'],
['早起', '早睡', '熬夜', '作息'],
['项目', '工程', 'project'],
['名字', '叫什么', '称呼', 'name'],
['住在', '家住', '地址', '住址', 'live'],
['吃饭', '吃', '饭', 'food', 'eat'],
['运动', '锻炼', '健身', 'exercise'],
['电影', '影视', '电视剧', 'movie', 'film'],
['电话', '通话', '打电话', 'call', 'phone'],
['记得', '记住', '记下', 'remember'],
['忘记', '忘掉', '删掉', 'forget'],
['朋友', '好友', 'friend'],
['家人', '家里人', 'family'],
['妈妈', '母亲', '妈', 'mother'],
['爸爸', '父亲', '爸', 'father'],
['猫', '猫咪', 'cat'],
['狗', '狗狗', 'dog'],
['车', '汽车', 'car'],
['手机', '电话机', 'phone'],
['电脑', '笔记本', 'computer'],
['网站', '站点', 'website'],
['代码', '编程', '开发', 'code', 'coding'],
['语言', '外语', 'language'],
['时间', '几点', '什么时候', 'time'],
['钱', '价格', '费用', 'money', 'price'],
];

const SYNONYM_INDEX = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
const lower = group.map((w) => w.toLowerCase());
for (const w of lower) {
if (!SYNONYM_INDEX.has(w)) SYNONYM_INDEX.set(w, new Set());
const set = SYNONYM_INDEX.get(w)!;
for (const other of lower) if (other!== w) set.add(other);
}
}

/** 查询同义词扩展：返回扩展词集合（不含原词本身已有的部分由调用方去重） */
export function expandQuerySynonyms(query: string): Set<string> {
const out = new Set<string>();
const lower = String(query || '').toLowerCase();
for (const [word, syns] of SYNONYM_INDEX) {
if (word.length >= 1 && lower.includes(word)) {
for (const s of syns) out.add(s);
}
}
return out;
}

// ---------- 分词（与 memoryStore/db 同口径，独立实现避免循环依赖） ----------

export function semanticTokens(text: string): Set<string> {
const tokens = new Set<string>();
const raw = String(text || '');
const words = raw.toLowerCase().match(/[a-z0-9_+-]{2,}/g) || [];
for (const w of words) tokens.add(w);
const clean = raw.toLowerCase().replace(/[\s，。！？、,.!?;；:"'“”‘’()（）\[\]]/g, '');
for (let i = 0; i < clean.length - 1; i += 1) tokens.add(clean.slice(i, i + 2));
// trigram 提升长词区分度（同义改写时 bigram 仍是主力）
for (let i = 0; i < clean.length - 2; i += 1) tokens.add(clean.slice(i, i + 3));
return tokens;
}

/** 查询类别意图：问偏好/习惯/决定等时给对应类别加权 */
const CATEGORY_INTENT: Array<{ re: RegExp; categories: string[]}> = [
{ re: /(喜欢|讨厌|偏好|爱吃|爱听|爱看|忌讳|不要|别再)/, categories: ['preference']},
{ re: /(习惯|经常|总是|每天|作息|早起|熬夜)/, categories: ['habit']},
{ re: /(决定|改用|换成|定为|选了|用了)/, categories: ['decision']},
{ re: /(目标|计划|打算|想做|要做|项目)/, categories: ['goal', 'project']},
{ re: /(老婆|妻子|老公|丈夫|家人|朋友|妈妈|爸爸|儿子|女儿|孩子)/, categories: ['relationship', 'fact']},
];

export function categoryIntentBoost(query: string, category: string): number {
const q = String(query || '');
for (const rule of CATEGORY_INTENT) {
if (rule.re.test(q) && rule.categories.includes(category)) return 0.12;
}
return 0;
}

/**
* 语义混合打分（过渡实现）：词面重叠 + 同义词命中 + 类别意图，归一到 0..1。
* 与 memoryStore 原 lexicalScore 叠加使用（调用方取加权和），开关关时不调用。
*/
export function semanticLexicalScore(query: string, candidateText: string): number {
const q = String(query || '').trim();
const c = String(candidateText || '');
if (!q ||!c) return 0;
const qTokens = semanticTokens(q);
if (qTokens.size === 0) return 0;
const cTokens = semanticTokens(c);
const cLower = c.toLowerCase();
let direct = 0;
for (const t of qTokens) if (cTokens.has(t)) direct += 1;
const directScore = Math.min(1, direct / Math.max(2, Math.min(qTokens.size, 10)));
// 同义词命中：查询词的同义词出现在候选文本里
const syns = expandQuerySynonyms(q);
let synHits = 0;
for (const s of syns) if (s.length >= 2 && cLower.includes(s)) synHits += 1;
const synScore = syns.size > 0? Math.min(1, synHits / 3): 0;
// 整词子串命中（拉丁词/专名）
const latin = (q.match(/[a-zA-Z0-9_\u4e00-\u9fff]{2,}/g) || []).map((w) => w.toLowerCase());
let subHits = 0;
for (const w of latin) if (cLower.includes(w)) subHits += 1;
const subScore = latin.length > 0? subHits / latin.length: 0;
return Math.min(1, directScore * 0.55 + synScore * 0.3 + subScore * 0.15);
}

// ---------- 真向量预留接口（当前无端点，返回 null；绝不伪造向量） ----------

export interface EmbeddingProvider {
embed(text: string): Promise<number[] | null>;
model: string;
}

let cachedProvider: EmbeddingProvider | null | undefined;

/**
* 仅当 Boss 在服务器环境配置 ONE_AI_EMBEDDING_URL + ONE_AI_EMBEDDING_MODEL
* 时才返回 OpenAI 兼容 embedding 提供方；否则 null（走本地混合召回）。
* 密钥走 ONE_AI_EMBEDDING_KEY 环境变量，代码里不出现数值。
*/
export function getEmbeddingProvider(): EmbeddingProvider | null {
if (cachedProvider!== undefined) return cachedProvider;
const url = (process.env.ONE_AI_EMBEDDING_URL || '').trim();
const model = (process.env.ONE_AI_EMBEDDING_MODEL || '').trim();
if (!url ||!model) {
// 2026-12-01 Boss 批准 mem0 接入：未配外部 embedding 端点时，真向量走 VPS
// one-mem0 服务的本地 fastembed（fast-bge-small-zh-v1.5，512 维）；服务不可达
// 时 embed 返回 null，召回回落本地混合路径，绝不伪造向量。开关 ONE_AI_MEM0 关
// 时保持改动前行为（返回 null）。
if (isMem0Enabled()) {
cachedProvider = {
model: 'fast-bge-small-zh-v1.5 (one-mem0)',
async embed(text: string): Promise<number[] | null> {
return mem0Embed(text);
},
};
return cachedProvider;
}
cachedProvider = null;
return null;
}
const key = (process.env.ONE_AI_EMBEDDING_KEY || '').trim();
cachedProvider = {
model,
async embed(text: string): Promise<number[] | null> {
try {
const endpoint = url.replace(/\/+$/, '') + (url.includes('/embeddings')? '': '/embeddings');
const res = await fetch(endpoint, {
method: 'POST',
headers: {
'Content-Type': 'application/json',
...(key? { Authorization: `Bearer ${key}`}: {}),
},
body: JSON.stringify({ model, input: String(text || '').slice(0, 4000)}),
signal: AbortSignal.timeout(8000),
});
if (!res.ok) return null;
const data: any = await res.json().catch(() => null);
const vec = data?.data?.[0]?.embedding;
return Array.isArray(vec)? vec.map(Number).filter(Number.isFinite): null;
} catch {
return null;
}
},
};
return cachedProvider;
}

/** 余弦相似度（真向量接通后用；当前仅供测试与未来切换） */
export function cosineSimilarity(a: number[], b: number[]): number {
if (!a.length || a.length!== b.length) return 0;
let dot = 0;
let na = 0;
let nb = 0;
for (let i = 0; i < a.length; i += 1) {
dot += a[i] * b[i];
na += a[i] * a[i];
nb += b[i] * b[i];
}
if (na === 0 || nb === 0) return 0;
return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// ---------- 身份签发（HMAC，修复匿名 profileKey 可冒充） ----------

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const IDENTITY_SECRET_FILE = path.join(DATA_DIR, '.memory_identity_secret');

let cachedSecret: Buffer | null = null;

function getIdentitySecret(): Buffer {
if (cachedSecret) return cachedSecret;
const envSecret = (process.env.ONE_AI_MEMORY_IDENTITY_SECRET || '').trim();
if (envSecret) {
cachedSecret = crypto.createHash('sha256').update(envSecret, 'utf8').digest();
return cachedSecret;
}
try {
fs.mkdirSync(DATA_DIR, { recursive: true});
if (fs.existsSync(IDENTITY_SECRET_FILE)) {
const hex = fs.readFileSync(IDENTITY_SECRET_FILE, 'utf8').trim();
if (/^[0-9a-fA-F]{64}$/.test(hex)) {
cachedSecret = Buffer.from(hex, 'hex');
return cachedSecret;
}
}
const generated = crypto.randomBytes(32);
fs.writeFileSync(IDENTITY_SECRET_FILE, generated.toString('hex'), { mode: 0o600});
cachedSecret = generated;
return cachedSecret;
} catch {
// 文件系统只读时的临时兜底（重启后令牌失效，需重新签发；不记录数值）
cachedSecret = crypto.createHash('sha256').update(process.cwd() + ':one_memory_identity_ephemeral').digest();
return cachedSecret;
}
}

function b64url(buf: Buffer): string {
return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(s: string): Buffer {
const pad = s.length % 4 === 0? '': '='.repeat(4 - (s.length % 4));
return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export interface MemoryIdentityPayload {
uid: string;
iat: number;
exp: number;
}

/** 服务端签发记忆身份令牌（uid 为服务端确认的记忆主人，如登录 userId 或服务端分配的 anon id） */
export function issueMemoryIdentityToken(uid: string, ttlMs = 1000 * 60 * 60 * 24 * 180): string {
const cleanUid = String(uid || '').trim().slice(0, 96);
const now = Date.now();
const payload: MemoryIdentityPayload = { uid: cleanUid, iat: now, exp: now + Math.max(60_000, ttlMs)};
const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
const sig = crypto.createHmac('sha256', getIdentitySecret()).update(`v1.${body}`).digest();
return `v1.${body}.${b64url(sig)}`;
}

/** 校验令牌：签名不符/过期/格式错一律返回 null（调用方据此拒绝冒充） */
export function verifyMemoryIdentityToken(token: unknown): MemoryIdentityPayload | null {
const raw = typeof token === 'string'? token.trim(): '';
if (!raw) return null;
const parts = raw.split('.');
if (parts.length!== 3 || parts[0]!== 'v1') return null;
try {
const expected = crypto.createHmac('sha256', getIdentitySecret()).update(`v1.${parts[1]}`).digest();
const given = fromB64url(parts[2]);
if (given.length!== expected.length ||!crypto.timingSafeEqual(given, expected)) return null;
const payload = JSON.parse(fromB64url(parts[1]).toString('utf8')) as MemoryIdentityPayload;
if (!payload || typeof payload.uid!== 'string' ||!payload.uid.trim()) return null;
if (typeof payload.exp!== 'number' || payload.exp < Date.now()) return null;
return { uid: payload.uid.trim().slice(0, 96), iat: Number(payload.iat) || 0, exp: payload.exp};
} catch {
return null;
}
}

/**
* 语义开关开时的身份解析（开关关时调用方走旧逻辑，本函数不被调用）：
* 1) 登录用户 → 直接用服务端会话 userId（最可信）；
* 2) 匿名 + 有效签名令牌 → 用令牌里的 uid；
* 3) 其余（含只带自报 profileKey、无令牌/伪造令牌）→ guest，拒绝冒充他人记忆空间。
*/
export function resolveSemanticMemoryOwnerId(params: {
authUserId?: string | null;
memoryToken?: unknown;
}): string {
const authId = String(params.authUserId || '').trim();
if (authId) return authId.slice(0, 96);
const verified = verifyMemoryIdentityToken(params.memoryToken);
if (verified) return verified.uid;
return 'guest';
}

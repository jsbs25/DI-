/**
* ONE LIBRARY INTELLIGENCE · 服务端核心 ocr.ts
* 职责：Tesseract.js 单 worker 串行 OCR 队列（eng/chi_sim/ara 按需语言包），
* 置信度落库（lib_chunks.ocr_confidence），失败重试与进度回调；
* 把扫描 PDF 的空文本页识别结果按页回填为章节/chunk 并推进文档状态。
*
*
* - 服务端单 worker 串行：全局同一时刻只跑一个 recognize，禁止并发多 worker
* 压 Enzonic 主进程；浏览器端优先路径不在本文件（本文件是服务端兜底）。
* - 页数上限 MAX_OCR_PAGES_PER_DOC，单页超时 OCR_PAGE_TIMEOUT_MS，
* 超限如实失败并写 error，不无限占用。
* - 语言包：eng / chi_sim / ara 按需加载（tesseract.js 按语言参数拉取 traineddata；
* 生产建议自托管语言包并经 TESSDATA_PREFIX/缓存目录固定来源，防运行时拉不可信 CDN）。
*
*
* - tesseract.js 未安装 → recognizeImage 抛 OcrUnavailableError，
* 文档保持 needs_ocr 状态等待 Boss 装包后重跑，绝不产出假文本。
* - 单页识别失败 → 重试 MAX_RETRIES 次，仍失败记空页并继续后续页，
* 全部失败才置文档 failed；低置信度（<0.6）chunk 照常入库但带 ocr_confidence，
* 上层展示「待校对」而非假装准确（tech-selection 纪律）。
* - PDF 页面渲染为图片：本文件只收图片 Buffer（PNG/JPEG）；
* PDF→图片渲染需 pdfjs canvas 路径（Node 侧需 canvas 实现），不在本轮核心内，
* 由调用方（routes/前端预处理）提供页图；ingest 标记的 emptyPages 经
* ocrDocumentPages 接收页图映射后回填。接口已预留，渲染实现待 Boss 环境验证。
*
* （package.json 现未装，动态导入）
* - tesseract.js（Apache-2.0，WASM；Node 安装体积约 52MB 口径，单 worker 内存约 0.2GB）
*/
import type { DatabaseSync} from 'node:sqlite';
import {
createLibJob,
getDocument,
newLibId,
nowIso,
setDocumentStatus,
updateLibJob,
} from './db.ts';
import { chunkText, normalizeWhitespace} from './ingest.ts';

/* ---------------- 常量与错误 ---------------- */

export const MAX_OCR_PAGES_PER_DOC = 300;
export const OCR_PAGE_TIMEOUT_MS = 120_000;
export const OCR_MAX_RETRIES = 2;
export const OCR_LOW_CONFIDENCE = 0.6;

export type OcrLanguage = 'eng' | 'chi_sim' | 'ara';
export const OCR_LANGUAGES: OcrLanguage[] = ['eng', 'chi_sim', 'ara'];

export class OcrUnavailableError extends Error {
constructor(message: string) {
super(message);
this.name = 'OcrUnavailableError';
}
}

export interface OcrPageResult {
page: number;
text: string;
confidence: number; // 0..1（tesseract.js 返回 0..100，已归一）
}

export interface OcrProgress {
docId: string;
page: number;
totalPages: number;
progress: number; // 0..1
stage: 'recognizing' | 'retrying' | 'writing' | 'done';
}

/* ---------------- 单 worker 串行队列 ---------------- */

/**
* 全局串行链：所有 recognize 调用排队依次执行（单 worker 语义）。
* tesseract.js 的 createWorker 本身可复用；本队列保证任意时刻只有一个识别在跑，
* 避免多文档并发把 Enzonic 内存打满。
*/
let serialChain: Promise<unknown> = Promise.resolve();
let workerPromise: Promise<any> | null = null;
let workerLanguages = '';

function enqueueSerial<T>(fn: () => Promise<T>): Promise<T> {
const run = serialChain.then(fn, fn);
serialChain = run.then(
() => undefined,
() => undefined,
);
return run;
}

async function getWorker(languages: OcrLanguage[]): Promise<any> {
const langKey = languages.join('+');
if (workerPromise && workerLanguages === langKey) return workerPromise;
// 语言组合变化时重建 worker（旧 worker 终止，防语言包混杂）
if (workerPromise) {
const old = await workerPromise.catch(() => null);
try {
await old?.terminate?.();
} catch {}
workerPromise = null;
}
workerLanguages = langKey;
workerPromise = (async () => {
const mod: any = await import('tesseract.js').catch(() => null);
if (!mod || typeof mod.createWorker!== 'function') {
throw new OcrUnavailableError('tesseract.js 未安装（待 Boss 批准安装），服务端 OCR 不可用');
}
// 语言包按需：createWorker(langs) 只加载所选语言的 traineddata
return mod.createWorker(languages);
})();
return workerPromise;
}

/** 终止 worker（进程退出/测试收尾用）。 */
export async function terminateOcrWorker(): Promise<void> {
if (!workerPromise) return;
const w = await workerPromise.catch(() => null);
try {
await w?.terminate?.();
} catch {}
workerPromise = null;
workerLanguages = '';
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
return Promise.race([
p,
new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms)),
]);
}

/**
* 识别单张页图（串行队列内执行）。失败重试 OCR_MAX_RETRIES 次（退避 1s/2s）。
* 返回文本与置信度（0..1）；包缺失抛 OcrUnavailableError（不重试）。
*/
export async function recognizeImage(
image: Buffer,
languages: OcrLanguage[] = ['eng'],
onRetry?: (attempt: number) => void,
): Promise<{ text: string; confidence: number}> {
const langs = languages.filter((l) => OCR_LANGUAGES.includes(l));
const useLangs: OcrLanguage[] = langs.length > 0? langs: ['eng'];
return enqueueSerial(async () => {
let lastErr: unknown = null;
for (let attempt = 0; attempt <= OCR_MAX_RETRIES; attempt += 1) {
try {
const worker = await getWorker(useLangs);
const res = (await withTimeout(worker.recognize(image), OCR_PAGE_TIMEOUT_MS, 'OCR 识别')) as {
data?: { text?: string; confidence?: number };
};
const text = normalizeWhitespace(String(res?.data?.text || ''));
const confRaw = Number(res?.data?.confidence);
const confidence = Number.isFinite(confRaw)? Math.max(0, Math.min(1, confRaw / 100)): 0;
return { text, confidence};
} catch (err) {
if (err instanceof OcrUnavailableError) throw err; // 包缺失不重试
lastErr = err;
if (attempt < OCR_MAX_RETRIES) {
onRetry?.(attempt + 1);
await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
}
}
}
throw lastErr instanceof Error? lastErr: new Error('OCR 识别失败');
});
}

/* ---------------- 文档级 OCR 回填 ---------------- */

/**
* 把页图识别结果回填入库：
* - pageImages：页码（1 起）→ 图片 Buffer（由调用方渲染 PDF 页或直接上传图片页）
* - 按页建/续章节（已有文本层章节时 OCR 页作为独立章节「扫描页 N」追加，
* 避免覆盖文本层；全扫描件时逐页成章）
* - chunk 带 ocr_confidence 落库；FTS 触发器自动同步；向量不在此补（embed 任务另行）
* - 全部页处理完且至少一页有文本 → 文档 ready；全失败 → failed（error 留痕）
* - lib_jobs(kind=ocr) 镜像进度，onProgress 回调透传
*/
export async function ocrDocumentPages(
db: DatabaseSync,
input: {
userId: string;
docId: string;
pageImages?: Map<number, Buffer> | Record<number, Buffer>;
/**
* 可选异步页源（2026-11-30 提速轮）：提供时逐页流式取图（渲染→识别流水线，
* 不必先把整本渲染进内存），产出顺序须按页码升序。pageImages 可省略。
*/
pageSource?: AsyncIterable<[number, Buffer]>;
/** 页源模式下预估总页数（进度分母） */
totalPagesHint?: number;
languages?: OcrLanguage[];
onProgress?: (p: OcrProgress) => void;
},
): Promise<{ docId: string; pagesDone: number; pagesFailed: number; chunkCount: number}> {
const doc = getDocument(db, input.docId);
if (!doc) throw new Error('文档不存在');
if (doc.owner_id!== input.userId) throw new Error('无权操作他人文档（隔离纪律）');

const entries: Array<[number, Buffer]> | null = input.pageSource
? null
: input.pageImages instanceof Map
? [...input.pageImages.entries()]
: Object.entries(input.pageImages || {}).map(([k, v]) => [Number(k), v] as [number, Buffer]);
if (entries) {
entries.sort((a, b) => a[0] - b[0]);
if (entries.length === 0) throw new Error('没有可识别的页图');
if (entries.length > MAX_OCR_PAGES_PER_DOC) {
throw new Error(`单文档 OCR 页数 ${entries.length} 超过上限 ${MAX_OCR_PAGES_PER_DOC}`);
}
}
const totalPages = Math.max(1, input.totalPagesHint || entries?.length || 1);

const job = createLibJob(db, { userId: input.userId, kind: 'ocr', refId: input.docId});
let pagesDone = 0;
let pagesFailed = 0;
let chunkCount = 0;
let lastPage = 0;

// 增量落库（2026-11-30 提速轮）：每页识别完立刻写章节+chunk（带 ocr_confidence），
// 此前整本识别完才一次性落库——大书要等全部跑完才有第一页可读；
// 现在前几页几秒内可读，进度 job 持续更新，中途失败已落库页不丢失。
const base = db
.prepare(`SELECT COALESCE(MAX(idx), -1) AS maxCh FROM lib_chapters WHERE doc_id =?`)
.get(input.docId) as { maxCh: number};
const baseChunk = db
.prepare(`SELECT COALESCE(MAX(idx), -1) AS maxCk, COALESCE(MAX(char_end), 0) AS maxChar FROM lib_chunks WHERE doc_id =?`)
.get(input.docId) as { maxCk: number; maxChar: number};
let chapterIdx = Number(base.maxCh) + 1;
let chunkIdx = Number(baseChunk.maxCk) + 1;
let charBase = Number(baseChunk.maxChar);

const writePage = (r: OcrPageResult): void => {
const chId = newLibId('ch');
db.exec('BEGIN IMMEDIATE');
try {
db.prepare(
`INSERT INTO lib_chapters (id, doc_id, idx, title, page_start, page_end, char_start, char_end)
VALUES (?,?,?,?,?,?,?,?)`,
).run(chId, input.docId, chapterIdx, `扫描页 ${r.page}`, r.page, r.page, charBase, charBase + r.text.length);
const drafts = chunkText(r.text, { chapterIdx, baseOffset: charBase, pageOf: () => r.page});
for (const d of drafts) {
db.prepare(
`INSERT INTO lib_chunks (id, doc_id, chapter_id, idx, text, page, char_start, char_end, ocr_confidence)
VALUES (?,?,?,?,?,?,?,?,?)`,
).run(newLibId('ck'), input.docId, chId, chunkIdx, d.text, r.page, d.charStart, d.charEnd, r.confidence);
chunkIdx += 1;
chunkCount += 1;
}
db.exec('COMMIT');
} catch (err) {
try {
db.exec('ROLLBACK');
} catch {}
throw err;
}
charBase += r.text.length;
chapterIdx += 1;
};

try {
const processPage = async (page: number, image: Buffer, index: number): Promise<void> => {
lastPage = page;
const progress = (stage: OcrProgress['stage']) => {
const p = (index + (stage === 'done'? 1: 0)) / totalPages;
updateLibJob(db, job.id, { status: 'running', progress: Math.min(0.99, p)});
input.onProgress?.({ docId: input.docId, page, totalPages, progress: p, stage});
};
progress('recognizing');
try {
const r = await recognizeImage(image, input.languages, () => progress('retrying'));
if (r.text) {
writePage({ page, text: r.text, confidence: r.confidence});
pagesDone += 1;
} else pagesFailed += 1;
} catch (err) {
if (err instanceof OcrUnavailableError) throw err; // 包缺失整单失败，文档保持 needs_ocr
pagesFailed += 1;
}
};

if (input.pageSource) {
let idx = 0;
for await (const [page, image] of input.pageSource) {
if (idx >= MAX_OCR_PAGES_PER_DOC) break;
await processPage(page, image, idx);
idx += 1;
}
} else if (entries) {
for (let i = 0; i < entries.length; i += 1) {
await processPage(entries[i][0], entries[i][1], i);
}
}

if (pagesDone === 0) {
setDocumentStatus(db, input.docId, 'failed', 'OCR 全部页识别失败');
updateLibJob(db, job.id, { status: 'failed', error: 'OCR 全部页识别失败'});
return { docId: input.docId, pagesDone: 0, pagesFailed, chunkCount: 0};
}

setDocumentStatus(db, input.docId, 'ready');
updateLibJob(db, job.id, { status: 'succeeded', progress: 1});
input.onProgress?.({
docId: input.docId,
page: lastPage,
totalPages,
progress: 1,
stage: 'done',
});
return { docId: input.docId, pagesDone, pagesFailed, chunkCount};
} catch (err) {
const message = err instanceof Error? err.message: String(err);
// 包缺失：文档保持 needs_ocr（装包后可重跑），不置 failed 误伤
if (err instanceof OcrUnavailableError) {
setDocumentStatus(db, input.docId, 'needs_ocr', message.slice(0, 500));
} else {
setDocumentStatus(db, input.docId, 'failed', message.slice(0, 1000));
}
updateLibJob(db, job.id, { status: 'failed', error: message.slice(0, 1000)});
throw err;
}
}

/** 低置信度 chunk 计数（供上层提示「待校对」页数，如实展示不假装准确）。 */
export function countLowConfidenceChunks(db: DatabaseSync, docId: string): number {
const row = db
.prepare('SELECT COUNT(*) AS c FROM lib_chunks WHERE doc_id =? AND ocr_confidence IS NOT NULL AND ocr_confidence <?')
.get(docId, OCR_LOW_CONFIDENCE) as { c: number};
return Number(row.c);
}

export { nowIso};

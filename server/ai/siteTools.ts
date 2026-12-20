/**
* ONE AI 站内工具（2026-12-01 Boss 定版「站里所有工具接入 AI 中心」）：
* 把此前 AI 中心调不到的站内能力补进工具层（文字+语音双通道）——
* 查词、翻译、开放馆藏搜索、导入书架、存生词、搜歌。
*
* 纪律：全部走现有服务函数（与站内接口同一条链），不新开旁路；导入书架
* 复刻 /api/library/ingest 的全部闸门（来源黑名单、服务端复核、canImport
* 版权门、SSRF 安全下载、%PDF 校验），客户端传的 URL 一律不信。
* 开关 ONE_AI_SITE_TOOLS（默认开，env=0 回滚）。
*/
import { createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { lookup as dnsLookup} from 'node:dns/promises';
import { lookupAuthoritativeDictionary} from '../dictionaryService.ts';
import { aiGateway} from '../aiGateway.ts';
import {
getLibraryConnector,
isLibraryConnectorEnabled,
searchLibrary,
RightsCategory,
type ExternalLibraryRecord,
type LibrarySource,
} from '../integrations/libraries/index.ts';
import { dispatchUnifiedMusicSearch} from '../media/scheduler.ts';
import { store} from '../store.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle} from '../../src/utils/bookTextCleaner.ts';
import type { Book} from '../../src/types/index.ts';

export type SiteToolContext = {
authUserId?: string;
lang?: string;
signal?: AbortSignal;
};

type ToolResult = Record<string, unknown> & { ok: boolean; summary?: string; error?: string};

function str(value: unknown): string {
return typeof value === 'string'? value.trim(): '';
}

function num(value: unknown, fallback: number): number {
const n = typeof value === 'number'? value: Number(value);
return Number.isFinite(n)? n: fallback;
}

/* ------------------------------------------------------------------ */
/* 查词：与书库点词同一条权威词典链（快速通道 + AI 富集 + 磁盘缓存） */
/* ------------------------------------------------------------------ */
export async function dictionaryLookupTool(args: Record<string, unknown>): Promise<ToolResult> {
const word = str(args.word || args.text || args.query);
if (!word) return { ok: false, error: '没说要查哪个词。'};
if (word.length > 120) return { ok: false, error: '一次查一个词或短语，太长了。'};
const context = str(args.context || args.contextSentence) || undefined;
try {
const entry = await lookupAuthoritativeDictionary(word, context);
const senses = (entry.senses || []).slice(0, 4).map((s) => ({
partOfSpeech: s.partOfSpeech,
definitionZh: s.definitionZh || '',
definitionEn: s.definitionEn || '',
example: s.examples?.[0]?.en || '',
exampleZh: s.examples?.[0]?.zh || '',
}));
const zhMeanings = senses.map((s) => s.definitionZh).filter(Boolean);
const summaryParts: string[] = [];
summaryParts.push(`「${entry.word}」${entry.lemma && entry.lemma!== entry.word? `（原形 ${entry.lemma}）`: ''}`);
if (entry.root) summaryParts.push(`词根：${entry.root}`);
if (entry.contextMeaning) summaryParts.push(`在本句中：${entry.contextMeaning}`);
if (zhMeanings.length) summaryParts.push(`中文义：${zhMeanings.join('；')}`);
else if (senses.length) summaryParts.push(`释义：${senses.map((s) => s.definitionEn).filter(Boolean).join('；')}`);
if (entry.synonyms?.length) summaryParts.push(`近义词：${entry.synonyms.slice(0, 6).join('、')}`);
if (entry.antonyms?.length) summaryParts.push(`反义词：${entry.antonyms.slice(0, 6).join('、')}`);
return {
ok: true,
summary: summaryParts.join('。'),
word: entry.word,
lemma: entry.lemma,
language: entry.language,
root: entry.root || '',
reading: entry.reading || entry.usPhonetic || entry.ukPhonetic || '',
contextMeaning: entry.contextMeaning || '',
senses,
synonyms: (entry.synonyms || []).slice(0, 8),
antonyms: (entry.antonyms || []).slice(0, 8),
collocations: (entry.collocations || []).slice(0, 5).map((c) => ({ phrase: c.phrase, zh: c.zh || ''})),
partial:!!entry.partial,
};
} catch (err: any) {
return { ok: false, error: `查词没成功：${err?.message || '词典暂时不可用'}。`};
}
}

/* ------------------------------------------------------------------ */
/* 翻译：与 /api/ai/translate 同一条链 */
/* ------------------------------------------------------------------ */
export async function translateTextTool(args: Record<string, unknown>): Promise<ToolResult> {
const text = str(args.text || args.content);
if (!text) return { ok: false, error: '没给要翻译的文字。'};
if (text.length > 2000) return { ok: false, error: '一次翻译别太长（2000 字以内）。'};
const targetLang = str(args.targetLang || args.targetLanguage) || '中文';
try {
const prompt = `Translate the following text to ${targetLang}. Return ONLY the direct natural translation:\n"${text}"`;
const result = await aiGateway.generateContent(
aiGateway.getChatModelId(),
prompt,
undefined,
undefined,
undefined,
undefined,
{ mode: 'translate'}
);
if (result.success && result.content?.trim()) {
const translation = result.content.trim();
return { ok: true, summary: translation, translation, targetLang};
}
return { ok: false, error: result.errorMessage || '翻译没成功，稍后再试。'};
} catch (err: any) {
return { ok: false, error: `翻译没成功：${err?.message || '稍后再试'}。`};
}
}

/* ------------------------------------------------------------------ */
/* 开放馆藏搜索：与书库单搜索框同一条 21 源并行搜索 */
/* ------------------------------------------------------------------ */
export async function searchOpenCatalogTool(args: Record<string, unknown>): Promise<ToolResult> {
const query = str(args.query || args.q || args.title);
if (!query) return { ok: false, error: '没说要搜什么书。'};
const limit = Math.max(1, Math.min(10, Math.floor(num(args.limit, 8))));
try {
const result = await searchLibrary(query, { limit});
const books = (result.results || []).slice(0, limit).map((r) => ({
title: r.title,
author: r.author,
language: r.language,
year: r.year || '',
source: r.source,
sourceName: r.sourceName,
externalId: r.externalId,
identifier: r.identifier || '',
pageTitle: r.pageTitle || '',
doi: r.doi || '',
canImport:!!r.canImport,
rights: r.rights,
hasPdf:!!r.pdfUrl,
hasText:!!r.textUrl,
description: String(r.description || '').slice(0, 200),
}));
const importable = books.filter((b) => b.canImport).length;
const summary = books.length
? `开放馆藏搜到 ${books.length} 条：` +
books.map((b, i) => `${i + 1}.《${b.title}》${b.author? ` ${b.author}`: ''}${b.year? `（${b.year}）`: ''}${b.canImport? '': ''}`).join('；') +
(importable? `。其中 ${importable} 条可直接导入书架，用户确认后可用 import_book_to_shelf 导入（带上该条的 source 与 externalId/identifier/pageTitle/doi）。`: '。这些暂时只能在官网读，不能导入。')
: '开放馆藏里没搜到匹配的书。';
return { ok: true, summary, books, total: books.length};
} catch (err: any) {
return { ok: false, error: `开放馆藏搜索没成功：${err?.message || '稍后再试'}。`};
}
}

/* ------------------------------------------------------------------ */
/* 导入书架：复刻 /api/library/ingest 全部闸门 */
/* ------------------------------------------------------------------ */

// 与 server.ts /api/library/ingest 完全同口径的来源黑名单（只读发现源不得导入）
const IMPORT_BLOCKED_SOURCES: Record<string, string> = {
shamela: 'Shamela 只能在官网读，不能导入站内。',
openlibrary: 'Open Library 只提供发现信息，请去官网看借阅方式。',
loc: '美国国会图书馆只提供发现信息，权利各异，请去 loc.gov 读。',
europeana: 'Europeana 只提供文化遗产元信息与官网链接，不能导入。',
pmc: 'PubMed/PMC 是发现信息；开放获取全文走 Europe PMC 的官方 PDF 导入。',
pubmed: 'PubMed/PMC 是发现信息；开放获取全文走 Europe PMC 的官方 PDF 导入。',
};

const KNOWN_SOURCES: LibrarySource[] = [
'openlibrary', 'archive', 'gutenberg', 'googlebooks', 'europeana', 'wikisource', 'ar_wikisource',
'openalex', 'crossref', 'arxiv', 'europepmc', 'pmc', 'pubmed', 'shamela', 'loc', 'doaj',
'semanticscholar', 'core', 'hindawi', 'turath', 'islamhouse', 'standardebooks', 'doab', 'oapen', 'gutendex', 'gallica',
];

// SSRF 安全下载：与 server.ts downloadOfficialPdfBuffer 逐字同口径（复制而非引用，
// 避免改动 server.ts 既有函数；两处口径如需调整请同步）。
const PDF_IMPORT_MAX_BYTES = 60 * 1024 * 1024;

function isPrivateIpAddress(ip: string): boolean {
const value = ip.toLowerCase();
if (value.includes(':')) {
return value === '::1'
|| value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')
|| value.startsWith('fc') || value.startsWith('fd')
|| value.startsWith('::ffff:127.') || value.startsWith('::ffff:10.') || value.startsWith('::ffff:192.168.')
|| /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(value)
|| /^::ffff:169\.254\./.test(value);
}
const parts = value.split('.').map(Number);
if (parts.length!== 4 || parts.some((n) =>!Number.isInteger(n) || n < 0 || n > 255)) return true;
const [a, b] = parts;
return a === 10 || a === 127 || a === 0
|| (a === 172 && b >= 16 && b <= 31)
|| (a === 192 && b === 168)
|| (a === 169 && b === 254)
|| (a === 100 && b >= 64 && b <= 127)
|| a >= 224;
}

function publicHttpUrl(raw: string): URL | null {
try {
const url = new URL(raw);
if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
const host = url.hostname.toLowerCase();
if (host === 'localhost' || host.endsWith('.local') || host === '::1' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return null;
return url;
} catch {
return null;
}
}

async function downloadOfficialPdfBuffer(startUrl: string): Promise<Buffer> {
let current = startUrl;
for (let hop = 0; hop <= 5; hop++) {
const url = publicHttpUrl(current);
if (!url) throw new Error('Official PDF link failed safety validation');
const addresses = await dnsLookup(url.hostname, { all: true});
if (!addresses.length || addresses.some((entry) => isPrivateIpAddress(entry.address))) {
throw new Error('Official PDF host does not resolve to a public address');
}
const response = await fetch(url, {
redirect: 'manual',
signal: AbortSignal.timeout(45_000),
headers: { 'User-Agent': 'EarthOne-Library/1.0', Accept: 'application/pdf,*/*'},
});
if ([301, 302, 303, 307, 308].includes(response.status)) {
const location = response.headers.get('location');
if (!location) throw new Error('Official PDF link redirected without a location');
current = new URL(location, url).toString();
continue;
}
if (!response.ok ||!response.body) throw new Error(`Official PDF download failed (HTTP ${response.status})`);
const contentType = (response.headers.get('content-type') || '').toLowerCase();
if (contentType.includes('text/html')) throw new Error('Official PDF link returned a web page, not a PDF file');
const chunks: Buffer[] = [];
let total = 0;
for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
total += chunk.byteLength;
if (total > PDF_IMPORT_MAX_BYTES) throw new Error('Official PDF exceeds the in-site import size limit (60 MB)');
chunks.push(Buffer.from(chunk));
}
const buf = Buffer.concat(chunks);
if (buf.byteLength < 1024 ||!buf.subarray(0, 8).toString('ascii').includes('%PDF')) {
throw new Error('Official PDF link did not return a valid PDF file');
}
return buf;
}
throw new Error('Official PDF link redirected too many times');
}

async function importOfficialPdf(
userId: string,
source: LibrarySource,
record: ExternalLibraryRecord,
): Promise<ToolResult> {
const stableKey = record.externalId || record.identifier || record.pageTitle || record.id;
const hash = createHash('sha256').update(`${source}:${stableKey}`).digest('hex').slice(0, 24);
const bookId = `${source}_${hash}`;
const filename = `${source}_${hash}.pdf`;
const localUrl = `/api/library/local-pdfs/${filename}`;
const existing = store.books.find((b) => b.id === bookId);
if (existing && existing.externalReadUrl === localUrl) {
store.addToBookShelf(userId, existing.id, 'reading');
return {
ok: true,
summary: `《${existing.title}》之前已经导入过了，已放到你的书架。`,
bookId: existing.id,
title: existing.title,
alreadyImported: true,
};
}
if (!record.pdfUrl) return { ok: false, error: '这条记录没有官方 PDF 链接，没法导入。'};
let buf: Buffer;
try {
buf = await downloadOfficialPdfBuffer(record.pdfUrl);
} catch (err: any) {
return { ok: false, error: err?.message || '官方 PDF 下载没成功，可以去官网读。'};
}
const vaultDir = path.resolve(process.cwd(), 'data', 'pdfs');
fs.mkdirSync(vaultDir, { recursive: true});
fs.writeFileSync(path.join(vaultDir, filename), buf);
const sourceLabel: Book['source'] = source === 'archive'? 'Internet Archive': 'Open Access';
const book: Book = {
id: bookId,
title: sanitizeImportedChapterTitle(record.title || 'Untitled', 'Untitled'),
author: record.author || 'Unknown Author',
category: 'literature',
language: record.language!== 'und'? record.language: 'en',
source: sourceLabel,
year: record.year,
publisher: record.publisher,
isbn: record.isbn?.[0],
coverImage: record.coverImage || undefined,
description: sanitizeImportedBookText(
record.description || `Official open-access PDF from ${record.sourceName}.`,
{ preserveBlankLines: false}
),
readProgress: 0,
chapters: [],
externalReadUrl: localUrl,
sourceUrl: record.sourceUrl,
connectorId: source,
externalId: record.externalId,
licenseUrl: record.licenseUrl,
rightsClassification: record.rights,
rightsNote: record.rightsNote,
textAvailability: 'full_text',
formatType: 'pdf',
copyrightStatus: record.rights === RightsCategory.PUBLIC_DOMAIN? 'public_domain': record.rights === RightsCategory.OPEN_LICENSE? 'licensed': 'copyrighted',
};
const saved = store.addBook(book);
store.addToBookShelf(userId, saved.id, 'reading');
return {
ok: true,
summary: `《${saved.title}》已导入并放到你的书架，可以在书库里打开读。`,
bookId: saved.id,
title: saved.title,
sizeBytes: buf.byteLength,
};
}

export async function importBookToShelfTool(args: Record<string, unknown>, ctx: SiteToolContext): Promise<ToolResult> {
if (!ctx.authUserId) return { ok: false, error: '导入书架要先登录。'};
const rawSource = str(args.source);
if (!KNOWN_SOURCES.includes(rawSource as LibrarySource)) {
return { ok: false, error: '要先用 search_open_catalog 搜到书，再带上那条结果的 source 来导入。'};
}
const source = rawSource as LibrarySource;
if (IMPORT_BLOCKED_SOURCES[source]) return { ok: false, error: IMPORT_BLOCKED_SOURCES[source]};
if (!isLibraryConnectorEnabled(source)) return { ok: false, error: '这个书源暂时关着。'};

const externalId = str(args.externalId);
const identifier = str(args.identifier);
const pageTitle = str(args.pageTitle);
const doi = str(args.doi);
const language = str(args.language) || undefined;

let recordLocator: { id?: string; identifier?: string; pageTitle?: string; language?: string; doi?: string};
if (source === 'archive') {
const archiveId = identifier || externalId.replace(/^archive_/, '');
if (!archiveId) return { ok: false, error: '缺这本书的标识（identifier）。'};
recordLocator = { id: archiveId, identifier: archiveId};
} else if (source === 'gutenberg') {
const gutId = (externalId || identifier).replace(/^gutenberg_/, '');
if (!/^\d{1,8}$/.test(gutId)) return { ok: false, error: '古腾堡的书要带数字 ID（externalId）。'};
recordLocator = { id: gutId};
} else if (source === 'wikisource' || source === 'ar_wikisource') {
if (!pageTitle || pageTitle.length > 500) return { ok: false, error: '维基文库的书要带页面标题（pageTitle）。'};
recordLocator = { pageTitle, language};
} else {
recordLocator = {
id: externalId || undefined,
identifier: identifier || undefined,
doi: doi || undefined,
};
if (!recordLocator.id &&!recordLocator.identifier &&!recordLocator.doi) {
return { ok: false, error: '缺这本书的标识（externalId / identifier / doi 至少一个）。'};
}
}

try {
const connector = getLibraryConnector(source);
if (!connector) return { ok: false, error: '这个书源的连接器不在。'};
const locator = {...recordLocator, record: undefined};
const providerRecord = await connector.getBook(locator);
if (providerRecord.status!== 'ok' ||!providerRecord.data) {
return { ok: false, error: providerRecord.reason || '没核实到这本书的官方记录，导入不了。'};
}
const record = providerRecord.data;
if (!record.canImport) {
return { ok: false, error: '这本书没确认是公版或开放许可，不能导入站内，可以去官网读。'};
}

const EPUB_DIRECT_SOURCES = new Set<LibrarySource>(['gutenberg', 'gutendex', 'standardebooks', 'doab', 'oapen', 'hindawi', 'archive']);
const pdfOnlySource =!record.textUrl && source!== 'archive' && source!== 'wikisource' && source!== 'ar_wikisource' && source!== 'gutenberg' && source!== 'gutendex' && source!== 'standardebooks';
if (record.pdfUrl && (pdfOnlySource || (!record.epubUrl && !record.textUrl))) {
return await importOfficialPdf(ctx.authUserId, source, record);
}

let fullText: { title: string; author: string; chapters: { title: string; content: string}[]};
const hasText =!!record.textUrl || source === 'archive' || source === 'wikisource' || source === 'ar_wikisource';
if (EPUB_DIRECT_SOURCES.has(source) && record.epubUrl) {
fullText = { title: record.title, author: record.author, chapters: []};
} else if (hasText) {
const textResult = await connector.getFullText(locator);
if (textResult.status!== 'ok' ||!textResult.data) {
if (textResult.status === 'unsupported' && record.pdfUrl) {
return await importOfficialPdf(ctx.authUserId, source, record);
}
return { ok: false, error: textResult.reason || '这本书暂时没有可读的全文，可以去官网读。'};
}
fullText = textResult.data;
} else if (record.pdfUrl) {
return await importOfficialPdf(ctx.authUserId, source, record);
} else {
return { ok: false, error: '这本书没有站内能读的全文格式，可以去官网读。'};
}

const stableKey = record.externalId || record.identifier || record.pageTitle || record.id;
const bookId = `${source}_${createHash('sha256').update(`${source}:${stableKey}`).digest('hex').slice(0, 24)}`;
const sourceLabel: Book['source'] = source === 'gutenberg'? 'Project Gutenberg': source === 'archive'? 'Internet Archive': 'Open Access';
const book: Book = {
id: bookId,
title: sanitizeImportedChapterTitle(record.title || fullText.title || 'Untitled', 'Untitled'),
author: record.author || fullText.author || 'Unknown Author',
category: 'literature',
language: record.language!== 'und'? record.language: language || 'en',
source: sourceLabel,
year: record.year,
publisher: record.publisher,
isbn: record.isbn?.[0],
coverImage: record.coverImage || undefined,
description: sanitizeImportedBookText(
record.description || `Readable full text from ${record.sourceName}.`,
{ preserveBlankLines: false}
),
readProgress: 0,
chapters: fullText.chapters
.map((ch, i) => ({
id: `ch${i + 1}`,
title: sanitizeImportedChapterTitle(ch.title, `Chapter ${i + 1}`),
content: sanitizeImportedBookText(ch.content, { preserveBlankLines: true}),
}))
.filter((ch) => ch.content.length > 0),
epubUrl: record.epubUrl || undefined,
externalReadUrl: record.sourceUrl,
sourceUrl: record.sourceUrl,
connectorId: source,
externalId: record.externalId,
licenseUrl: record.licenseUrl,
rightsClassification: record.rights,
rightsNote: record.rightsNote,
textAvailability: fullText.chapters.length > 0? 'full_text': 'metadata_only',
formatType: record.epubUrl && fullText.chapters.length === 0? 'epub': 'text',
copyrightStatus: record.rights === RightsCategory.PUBLIC_DOMAIN? 'public_domain': record.rights === RightsCategory.OPEN_LICENSE? 'licensed': 'copyrighted',
};
const saved = store.addBook(book);
// 工具口径：导入即上架（接口文本分支只入库、由前端上架；这里一步到位）
store.addToBookShelf(ctx.authUserId, saved.id, 'reading');
return {
ok: true,
summary: `《${saved.title}》已导入并放到你的书架，可以在书库里打开读。`,
bookId: saved.id,
title: saved.title,
chapters: saved.chapters?.length || 0,
};
} catch (err: any) {
return { ok: false, error: `导入没成功：${err?.message || '稍后再试'}。`};
}
}

/* ------------------------------------------------------------------ */
/* 存生词：进语言中心生词本 + FSRS 复习排期 */
/* ------------------------------------------------------------------ */
let languageServicesPromise: Promise<any> | null = null;
async function loadLanguageServices(): Promise<any> {
if (!languageServicesPromise) {
languageServicesPromise = (async () => {
const mod = await import('../languageIntel/index.ts');
const built = await mod.createLanguageIntelServices({});
return built.services;
})();
}
return languageServicesPromise;
}

export async function saveWordToVocabTool(args: Record<string, unknown>, ctx: SiteToolContext): Promise<ToolResult> {
if (!ctx.authUserId) return { ok: false, error: '存生词要先登录。'};
const word = str(args.word || args.text);
if (!word) return { ok: false, error: '没说要存哪个词。'};
if (word.length > 120) return { ok: false, error: '生词太长了，一次存一个词或短语。'};
const lang = str(args.lang || args.language) || 'ar';
try {
const services = await loadLanguageServices();
const result = await services.vocabulary.saveWord(ctx.authUserId, lang, word, {
source: str(args.source) || 'ai_centre',
context: str(args.context) || undefined,
definition: str(args.definition) || undefined,
pronunciation: str(args.pronunciation) || undefined,
example: str(args.example) || undefined,
});
if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
return { ok: false, error: String((result as any).error || (result as any).message || '存生词没成功。')};
}
return {
ok: true,
summary: `「${word}」已存进生词本，会按复习排期出现。`,
word,
lang,
card: (result as any)?.data?? result?? null,
};
} catch (err: any) {
return { ok: false, error: `存生词没成功：${err?.message || '稍后再试'}。`};
}
}

/* ------------------------------------------------------------------ */
/* 搜歌：与音乐中心同一条多源搜索（播放仍走客户端 control_music_player） */
/* ------------------------------------------------------------------ */
export async function searchMusicTool(args: Record<string, unknown>): Promise<ToolResult> {
const query = str(args.query || args.q || args.title);
if (!query) return { ok: false, error: '没说要找什么歌。'};
const limit = Math.max(1, Math.min(15, Math.floor(num(args.limit, 8))));
try {
const result = await dispatchUnifiedMusicSearch({ query, region: 'overseas', limit});
const tracks = (result.tracks || []).slice(0, limit).map((t: any) => ({
title: String(t?.title || t?.name || ''),
artist: String(t?.artist || t?.singer || ''),
providerId: String(t?.providerId || t?.provider || ''),
durationSec: typeof t?.durationSec === 'number'? t.durationSec: typeof t?.duration === 'number'? t.duration: undefined,
})).filter((t) => t.title);
const summary = tracks.length
? `找到 ${tracks.length} 首：` + tracks.map((t, i) => `${i + 1}.《${t.title}》${t.artist? ` ${t.artist}`: ''}`).join('；') + '。用户想听哪首就用 control_music_player 放。'
: '没找到匹配的歌。';
return { ok: true, summary, tracks, total: tracks.length};
} catch (err: any) {
return { ok: false, error: `找歌没成功：${err?.message || '稍后再试'}。`};
}
}

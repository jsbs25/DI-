// 存书库（ONE ORIGIN READER）：与现有 Library 打通，不建第二个书库。
//
// 现有 Library 只读核查结论（2026-12-12，wt-integration f3b7c89）：
// - 真实存储是 server/store.ts 的 DataStore 单例 `store`：books 数组 +
//   server_data/books/ 正文文件 + bookShelf 书架项，saveToDisk 持久化。
// - 既有入口：POST /api/library/ingest（仅限白名单书源连接器、须权利核验，
//   不接受任意网页 URL）、POST /api/library/shelf {bookId}（只把已有书上架）。
//   两者都不适合"把搜索结果网页存进书库"，故做最小适配层：
//   本模块组装与 ingest 同形的 Book 记录（ownerId=保存者，沿用自传书隔离：
//   仅本人与 Boss 可见），经 store.addBook() 写真实存储，再
//   store.addToBookShelf() 上本人书架。不新建书表、不冒充书库。
// - store 经动态 import 懒加载：ONE SEARCH 默认关时不触碰书库；
//   测试可经 deps.librarySaver 注入替身，不写真实数据。
// - Book.source 类型联合只有四个书源名，网页保存如实写 'ONE SEARCH'
//   （运行时字符串，类型层 cast）；rightsClassification 写
//   'user-saved-link'、copyrightStatus 保守写 'copyrighted'，
//   绝不把用户保存的网页冒充公版/开放授权。
import { createHash } from 'node:crypto';
import { parseCrawlUrlSync } from '../security/ssrf.ts';
import { domainOf, normalizeUrl } from '../discovery/urlNormalize.ts';

export const SAVE_KINDS = [
  'website', 'article', 'pdf', 'research', 'bookmark', 'translation', 'ai-note',
] as const;
export type SaveKind = (typeof SAVE_KINDS)[number];

export interface SaveToLibraryInput {
  url: string;
  title: string;
  author?: string;
  publishedAt?: string;
  source: string;
  content?: string;
  kind: SaveKind;
}

/** 与现有 Library Book 同形的记录（字段子集+出处字段全保留） */
export interface LibraryBookDraft {
  id: string;
  title: string;
  author: string;
  category: string;
  language: string;
  year?: string;
  source: string;
  description: string;
  readProgress: number;
  chapters: Array<{ id: string; title: string; content: string }>;
  copyrightStatus: string;
  formatType: 'text' | 'pdf';
  externalReadUrl: string;
  subjects: string;
  connectorId: string;
  externalId: string;
  sourceUrl: string;
  rightsClassification: string;
  rightsNote: string;
  textAvailability: 'excerpt' | 'metadata_only';
  importedAt: string;
  ownerId: string;
}

export interface LibrarySaver {
  save(userId: string, book: LibraryBookDraft): Promise<{
    bookId: string; shelfItemId: string; created: boolean;
  }>;
}

export class SaveValidationError extends Error {
  status = 400;
}

const MAX_CONTENT_CHARS = 200_000;

function cleanText(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function validateSaveInput(body: unknown): SaveToLibraryInput {
  const b = (body || {}) as Record<string, unknown>;
  const urlRaw = typeof b.url === 'string' ? b.url.trim() : '';
  // 与爬虫同一 SSRF 口径：仅 http/https、无凭据、非私网/内部地址。
  // 书签也不许存内网地址，避免书库变成内网入口清单。
  const parsed = parseCrawlUrlSync(urlRaw);
  if (!parsed) throw new SaveValidationError('url 无效或不允许保存（仅公开 http/https 地址）');
  const url = normalizeUrl(parsed.toString()) || parsed.toString();
  const title = cleanText(b.title, 300);
  if (!title) throw new SaveValidationError('title 不能为空');
  const source = cleanText(b.source, 200);
  if (!source) throw new SaveValidationError('source 不能为空（出处不可丢）');
  const kind = b.kind;
  if (typeof kind !== 'string' || !(SAVE_KINDS as readonly string[]).includes(kind)) {
    throw new SaveValidationError(`kind 必须是 ${SAVE_KINDS.join('|')} 之一`);
  }
  let publishedAt: string | undefined;
  if (b.publishedAt !== undefined && b.publishedAt !== null && b.publishedAt !== '') {
    const t = typeof b.publishedAt === 'string' ? Date.parse(b.publishedAt) : NaN;
    if (!Number.isFinite(t)) throw new SaveValidationError('publishedAt 不是有效日期');
    publishedAt = new Date(t).toISOString();
  }
  let content: string | undefined;
  if (b.content !== undefined && b.content !== null && b.content !== '') {
    if (typeof b.content !== 'string') throw new SaveValidationError('content 必须是文本');
    if (b.content.length > MAX_CONTENT_CHARS) {
      throw new SaveValidationError(`content 超过 ${MAX_CONTENT_CHARS} 字上限`);
    }
    content = b.content;
  }
  return {
    url, title, source, kind: kind as SaveKind,
    author: cleanText(b.author, 200) || undefined,
    publishedAt, content,
  };
}

/** 组装现有 Library 的 Book 记录：原 URL/标题/作者/日期/来源全部保留。 */
export function buildLibraryBook(userId: string, input: SaveToLibraryInput): LibraryBookDraft {
  const hash = createHash('sha256')
    .update(`${userId}:${input.kind}:${input.url}`).digest('hex').slice(0, 24);
  const provenance = [
    `来源：${input.source}`,
    `原地址：${input.url}`,
    input.author ? `作者：${input.author}` : '',
    input.publishedAt ? `发布日期：${input.publishedAt.slice(0, 10)}` : '',
    `保存类型：${input.kind}（经 ONE SEARCH 存入书库）`,
  ].filter(Boolean).join('\n');
  const body = (input.content || '').trim();
  const chapterContent = body
    ? `${provenance}\n\n${body}`
    : `${provenance}\n\n（未保存正文，点原地址在原站阅读。）`;
  return {
    id: `one_search_${hash}`,
    title: input.title,
    author: input.author || domainOf(input.url) || '未知作者',
    category: 'literature',
    language: 'und',
    year: input.publishedAt ? input.publishedAt.slice(0, 4) : undefined,
    source: 'ONE SEARCH',
    description: provenance.replace(/\n/g, ' · ').slice(0, 500),
    readProgress: 0,
    chapters: [{ id: 'ch1', title: input.title, content: chapterContent }],
    copyrightStatus: 'copyrighted',
    formatType: input.kind === 'pdf' ? 'pdf' : 'text',
    externalReadUrl: input.url,
    subjects: input.kind,
    connectorId: 'one-search',
    externalId: hash,
    sourceUrl: input.url,
    rightsClassification: 'user-saved-link',
    rightsNote: `用户经 ONE SEARCH 保存的${input.kind}，出处 ${input.source}，权利归原站/原作者，未做公版或开放授权认定。`,
    textAvailability: body ? 'excerpt' : 'metadata_only',
    importedAt: new Date().toISOString(),
    ownerId: userId,
  };
}

/**
 * 默认保存器：懒加载现有 Library 的真实 store 单例。
 * addBook 写 books+正文文件；已在书架则保留原阅读状态，不重置进度。
 */
export const defaultLibrarySaver: LibrarySaver = {
  async save(userId, book) {
    const { store } = await import('../../store.ts');
    const existed = store.books.some((b) => b.id === book.id);
    const saved = store.addBook(book as never);
    const existingItem = store.getBookShelfItem(userId, saved.id);
    const item = existingItem || store.addToBookShelf(userId, saved.id, 'want_to_read');
    return { bookId: saved.id, shelfItemId: item.id, created: !existed };
  },
};

/**
 * World-class legal open digital library connectors & format cluster helpers:
 * - English / Global Open: Gutendex, Standard Ebooks, DOAB, Unpaywall
 * - Arabic Classical & Modern: Turath.io, Hindawi Foundation
 * - Chinese Classical & Heritage: CText (中国哲学书电子化计划), Shuge (书格)
 */

import { hasVerifiedRealCover, isBookCompliant } from './complianceAndGallery.ts';

export interface ConnectorSharedDeps<TSource extends string, TRecord, TFullText, TLocator, TResponse, TSourceInfo> {
  RightsCategory: {
    PUBLIC_DOMAIN: any;
    OPEN_LICENSE: any;
    OPEN_ACCESS: any;
    BORROWABLE: any;
    PREVIEW_ONLY: any;
    METADATA_ONLY: any;
    COPYRIGHT_RESTRICTED: any;
    UNKNOWN: any;
  };
  ok: <T>(data: T) => TResponse;
  unsupported: <T = never>(reason: string) => TResponse;
  failed: <T = never>(error: unknown) => TResponse;
  requestText: (source: TSource, url: string, timeoutMs?: number, cacheKey?: string) => Promise<string>;
  baseRecord: (source: TSource, record: any) => TRecord;
  enabledSourceInformation: (source: TSource, policies: string[], authentication?: 'none' | 'api-key') => TSourceInfo;
  cap: (value?: number) => number;
}

export interface LibraryFormatOptionServer {
  format: 'epub' | 'pdf' | 'text' | 'html' | 'embed' | 'borrow';
  label: string;
  url: string;
  source: string;
  sourceName: string;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttps(raw: unknown, base?: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const url = base ? new URL(raw.trim(), base) : new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export function isArabicQuery(q: string): boolean {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u.test(q);
}

export function isCjkQuery(q: string): boolean {
  return /[\u4e00-\u9fff\u3400-\u4dbf]/u.test(q);
}

export function extractIsbnFromQuery(q: string): string | undefined {
  const cleaned = q.trim().replace(/^isbn[:\s-]*/i, '').replace(/[-\s]/g, '');
  if (/^(?:97[89])?\d{9}[\dX]$/i.test(cleaned)) return cleaned.toUpperCase();
  return undefined;
}

// ---------------------------------------------------------------------------
// 1. Gutendex (Fast JSON index for 70,000+ Project Gutenberg public-domain books)
// ---------------------------------------------------------------------------
export function createGutendexConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'gutendex' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q) return deps.ok([]);
      try {
        const url = `https://gutendex.com/books/?search=${encodeURIComponent(q)}`;
        const raw = await deps.requestText('gutendex', url, 10_000);
        const data = JSON.parse(raw);
        const items: any[] = Array.isArray(data?.results) ? data.results : [];
        const out = items.slice(0, deps.cap(limit)).map((b: any) => {
          const id = String(b.id);
          const formats = b.formats || {};
          const epubUrl = safeHttps(formats['application/epub+zip']);
          const textUrl = safeHttps(formats['text/plain; charset=utf-8'] || formats['text/plain; charset=us-ascii'] || formats['text/plain']);
          const htmlUrl = safeHttps(formats['text/html'] || formats['text/html; charset=utf-8']);
          const coverImage = safeHttps(formats['image/jpeg']);
          const authors = Array.isArray(b.authors) ? b.authors.map((a: any) => a?.name).filter(Boolean) : [];
          const langs = Array.isArray(b.languages) ? b.languages : ['en'];
          const subjects = Array.isArray(b.subjects) ? b.subjects.slice(0, 4).join(', ') : '';
          const formatList: LibraryFormatOptionServer[] = [];
          if (epubUrl) formatList.push({ format: 'epub', label: 'EPUB', url: epubUrl, source: 'gutendex', sourceName: 'Gutendex (Gutenberg)' });
          if (textUrl) formatList.push({ format: 'text', label: 'TXT 全文', url: textUrl, source: 'gutendex', sourceName: 'Gutendex (Gutenberg)' });
          if (htmlUrl) formatList.push({ format: 'html', label: 'HTML 阅读', url: htmlUrl, source: 'gutendex', sourceName: 'Gutendex (Gutenberg)' });
          return deps.baseRecord('gutendex', {
            id: `gutendex_${id}`,
            externalId: id,
            identifier: `gutenberg_${id}`,
            title: String(b.title || 'Untitled'),
            author: authors[0] || 'Unknown Author',
            authors,
            language: String(langs[0] || 'en'),
            coverImage,
            description: [subjects, Number.isFinite(b.download_count) ? `${b.download_count.toLocaleString()} 次下载` : ''].filter(Boolean).join(' · ') || 'Project Gutenberg public-domain edition.',
            sourceUrl: `https://www.gutenberg.org/ebooks/${id}`,
            providerFullTextUrl: htmlUrl,
            textUrl,
            epubUrl,
            downloadLinks: [epubUrl, textUrl, htmlUrl].filter((u): u is string => !!u),
            rights: deps.RightsCategory.PUBLIC_DOMAIN,
            rightsNote: 'U.S. public-domain status via Project Gutenberg / Gutendex catalog.',
            availability: epubUrl || textUrl ? 'provider-download' : 'official-source-only',
            canImport: !!(textUrl || epubUrl),
            metadata: { downloadCount: b.download_count, subjects: b.subjects, formats: formatList }
          });
        });
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const id = String(locator.externalId || locator.identifier || locator.id || '').replace(/^(?:gutendex_|gutenberg_)/, '');
      if (!/^\d{1,8}$/.test(id)) return deps.failed(new Error('Gutendex requires a numeric Gutenberg book ID.'));
      try {
        const raw = await deps.requestText('gutendex', `https://gutendex.com/books/${id}/`, 10_000);
        const b = JSON.parse(raw);
        const formats = b.formats || {};
        const epubUrl = safeHttps(formats['application/epub+zip']);
        const textUrl = safeHttps(formats['text/plain; charset=utf-8'] || formats['text/plain; charset=us-ascii'] || formats['text/plain']);
        const authors = Array.isArray(b.authors) ? b.authors.map((a: any) => a?.name).filter(Boolean) : [];
        return deps.ok(deps.baseRecord('gutendex', {
          id: `gutendex_${id}`,
          externalId: id,
          identifier: `gutenberg_${id}`,
          title: String(b.title || 'Untitled'),
          author: authors[0] || 'Unknown Author',
          authors,
          language: String(b.languages?.[0] || 'en'),
          coverImage: safeHttps(formats['image/jpeg']),
          sourceUrl: `https://www.gutenberg.org/ebooks/${id}`,
          textUrl,
          epubUrl,
          downloadLinks: [epubUrl, textUrl].filter((u): u is string => !!u),
          rights: deps.RightsCategory.PUBLIC_DOMAIN,
          rightsNote: 'U.S. public-domain edition indexed via Gutendex.',
          canImport: !!(textUrl || epubUrl)
        }));
      } catch (err) {
        return deps.failed(err);
      }
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability(locator: any) {
      const r = await this.getBook(locator);
      return r.status === 'ok' ? deps.ok({ rights: r.data.rights, epub: !!r.data.epubUrl, text: !!r.data.textUrl }) : r;
    },
    async getFullText(locator: any) {
      const r = await this.getBook(locator);
      if (r.status !== 'ok' || !r.data?.textUrl) return deps.unsupported('No plain-text URL listed for this Gutendex record.');
      const { fetchBookFullText } = await import('../../webFetcher.ts');
      return deps.ok(await fetchBookFullText(r.data.textUrl));
    },
    async getDownloadLinks(locator: any) {
      const r = await this.getBook(locator);
      return r.status === 'ok' ? deps.ok(r.data?.downloadLinks || []) : r;
    },
    getSourceInformation() {
      return deps.enabledSourceInformation('gutendex', [
        'Uses the open Gutendex JSON catalog for fast multilingual Project Gutenberg metadata, covers, EPUB, and plain-text URLs.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 2. Standard Ebooks (Public-domain meticulously formatted English editions)
// ---------------------------------------------------------------------------
export function createStandardEbooksConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'standard_ebooks' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q || isArabicQuery(q) || isCjkQuery(q)) {
        return deps.ok([]);
      }
      try {
        const searchUrl = `https://standardebooks.org/ebooks?query=${encodeURIComponent(q)}`;
        const html = await deps.requestText('standard_ebooks', searchUrl, 10_000);
        const items = [...html.matchAll(/<li[^>]*typeof="schema:Book"[^>]*>([\s\S]*?)<\/li>/gi)];
        const out: any[] = [];
        for (const match of items) {
          const block = match[1];
          const hrefMatch = block.match(/href="(\/ebooks\/[^"?#]+)"/i);
          if (!hrefMatch) continue;
          const pathSlug = hrefMatch[1];
          const titleMatch = block.match(/property="schema:name"[^>]*>([\s\S]*?)<\/span>/i) || block.match(/<p[^>]*class="title"[^>]*>([\s\S]*?)<\/p>/i);
          const authorMatch = block.match(/typeof="schema:Person"[^>]*>[\s\S]*?<span[^>]*property="schema:name"[^>]*>([\s\S]*?)<\/span>/i) || block.match(/<p[^>]*class="author"[^>]*>([\s\S]*?)<\/p>/i);
          const imgMatch = block.match(/<img[^>]+src="([^"]+)"/i);
          const title = stripTags(titleMatch?.[1] || pathSlug.split('/').pop()?.replace(/-/g, ' ') || 'Standard Ebook');
          const author = stripTags(authorMatch?.[1] || 'Standard Ebooks');
          const coverImage = safeHttps(imgMatch?.[1], 'https://standardebooks.org');
          const officialUrl = `https://standardebooks.org${pathSlug}`;
          const fileSlug = pathSlug.replace(/^\/ebooks\//, '').replace(/\//g, '_');
          const epubUrl = `https://standardebooks.org${pathSlug}/downloads/${fileSlug}.epub`;
          out.push(deps.baseRecord('standard_ebooks', {
            id: `se_${fileSlug}`,
            externalId: pathSlug,
            identifier: pathSlug,
            title,
            author,
            language: 'en',
            coverImage,
            description: 'Standard Ebooks · 精校公版文学典藏版本（高水准排版与语义标注）。',
            sourceUrl: officialUrl,
            providerFullTextUrl: officialUrl,
            epubUrl,
            downloadLinks: [epubUrl],
            rights: deps.RightsCategory.PUBLIC_DOMAIN,
            rightsNote: 'U.S. public-domain literary work with CC0 formatting by Standard Ebooks.',
            availability: 'provider-download',
            canImport: true,
            metadata: {
              formats: [
                { format: 'epub', label: '精校 EPUB', url: epubUrl, source: 'standard_ebooks', sourceName: 'Standard Ebooks' },
                { format: 'html', label: '官方目录页', url: officialUrl, source: 'standard_ebooks', sourceName: 'Standard Ebooks' }
              ]
            }
          }));
          if (out.length >= deps.cap(limit)) break;
        }
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const slug = String(locator.externalId || locator.identifier || '').trim();
      if (!slug.startsWith('/ebooks/')) return deps.failed(new Error('Standard Ebooks path slug required.'));
      const fileSlug = slug.replace(/^\/ebooks\//, '').replace(/\//g, '_');
      const officialUrl = `https://standardebooks.org${slug}`;
      const epubUrl = `${officialUrl}/downloads/${fileSlug}.epub`;
      return deps.ok(deps.baseRecord('standard_ebooks', {
        id: `se_${fileSlug}`,
        externalId: slug,
        title: slug.split('/').pop()?.replace(/-/g, ' ') || 'Standard Ebook',
        author: 'Standard Ebooks',
        language: 'en',
        sourceUrl: officialUrl,
        epubUrl,
        downloadLinks: [epubUrl],
        rights: deps.RightsCategory.PUBLIC_DOMAIN,
        rightsNote: 'U.S. public-domain text with CC0 typesetting.',
        canImport: true
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.PUBLIC_DOMAIN, format: 'epub' }); },
    async getFullText() { return deps.unsupported('Standard Ebooks distributes formatted EPUB files; open directly in the EPUB reader.'); },
    async getDownloadLinks(locator: any) {
      const r = await this.getBook(locator);
      return r.status === 'ok' ? deps.ok(r.data?.downloadLinks || []) : r;
    },
    getSourceInformation() {
      return deps.enabledSourceInformation('standard_ebooks', [
        'Searches Standard Ebooks public catalog cleanly; bulk OPDS endpoints remain reserved for Patrons.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 3. DOAB (Directory of Open Access Books — Peer-reviewed academic books)
// ---------------------------------------------------------------------------
export function createDoabConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'doab' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q) return deps.ok([]);
      try {
        const isbn = extractIsbnFromQuery(q);
        const searchTerm = isbn ? `isbn:${isbn}` : q;
        const url = `https://directory.doabooks.org/rest/search?query=${encodeURIComponent(searchTerm)}&expand=metadata,bitstreams&limit=${deps.cap(limit)}`;
        const raw = await deps.requestText('doab', url, 12_000);
        const parsed = JSON.parse(raw);
        const items: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : [];
        const out = items.slice(0, deps.cap(limit)).map((item: any) => {
          const meta: Array<{ key: string; value: string }> = Array.isArray(item.metadata) ? item.metadata : [];
          const getMeta = (k: string) => meta.filter(m => m.key === k).map(m => String(m.value || '').trim()).filter(Boolean);
          const title = getMeta('dc.title')[0] || item.name || 'Untitled Open Access Book';
          const authors = getMeta('dc.contributor.author');
          const year = (getMeta('dc.date.issued')[0] || '').slice(0, 4) || undefined;
          const language = (getMeta('dc.language.iso')[0] || 'en').toLowerCase();
          const isbnList = getMeta('dc.identifier.isbn');
          const doi = getMeta('oapen.identifier.doi')[0] || getMeta('dc.identifier.doi')[0];
          const publisher = getMeta('publisher.name')[0] || getMeta('dc.publisher')[0];
          const description = stripTags(getMeta('dc.description.abstract')[0] || getMeta('dc.subject')[0] || 'DOAB 开放获取同行评审学术专著');
          const handle = item.handle || getMeta('dc.identifier.uri')[0];
          const officialUrl = safeHttps(handle) || `https://directory.doabooks.org/handle/${item.handle || item.uuid}`;

          const bitstreams: any[] = Array.isArray(item.bitstreams) ? item.bitstreams : [];
          let pdfUrl: string | undefined;
          let epubUrl: string | undefined;
          for (const b of bitstreams) {
            const bUrl = safeHttps(b.retrieveLink ? `https://directory.doabooks.org${b.retrieveLink}` : b.url);
            const mime = String(b.mimeType || b.format || '').toLowerCase();
            if (!bUrl) continue;
            if ((mime.includes('pdf') || /\.pdf/i.test(b.name || '')) && !pdfUrl) pdfUrl = bUrl;
            if ((mime.includes('epub') || /\.epub/i.test(b.name || '')) && !epubUrl) epubUrl = bUrl;
          }
          // Check OAPEN/DOAB external bitstream URLs in metadata
          for (const u of getMeta('dc.identifier.uri')) {
            const su = safeHttps(u);
            if (!su) continue;
            if (!pdfUrl && /\.pdf($|\?)/i.test(su)) pdfUrl = su;
            if (!epubUrl && /\.epub($|\?)/i.test(su)) epubUrl = su;
          }
          const formatList: LibraryFormatOptionServer[] = [];
          if (pdfUrl) formatList.push({ format: 'pdf', label: 'OA PDF', url: pdfUrl, source: 'doab', sourceName: 'DOAB' });
          if (epubUrl) formatList.push({ format: 'epub', label: 'OA EPUB', url: epubUrl, source: 'doab', sourceName: 'DOAB' });

          return deps.baseRecord('doab', {
            id: `doab_${item.uuid || item.id}`,
            externalId: String(item.uuid || item.id),
            title,
            author: authors[0] || publisher || 'Academic Author',
            authors,
            language,
            year,
            publisher,
            isbn: isbnList,
            doi,
            description: description.slice(0, 280),
            sourceUrl: officialUrl,
            providerFullTextUrl: pdfUrl || epubUrl || officialUrl,
            pdfUrl,
            epubUrl,
            downloadLinks: [pdfUrl, epubUrl].filter((u): u is string => !!u),
            rights: deps.RightsCategory.OPEN_ACCESS,
            rightsNote: 'Open-access academic monograph indexed by Directory of Open Access Books (DOAB).',
            availability: pdfUrl || epubUrl ? 'open-access-link' : 'official-source-only',
            canImport: Boolean(pdfUrl || epubUrl),
            metadata: { pdfUrl, formats: formatList }
          });
        });
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const id = String(locator.externalId || locator.id || '').replace(/^doab_/, '');
      if (!id) return deps.failed(new Error('DOAB item UUID required.'));
      return deps.ok(deps.baseRecord('doab', {
        id: `doab_${id}`,
        externalId: id,
        title: locator.record?.title || 'DOAB Monograph',
        author: locator.record?.author || 'Academic Author',
        sourceUrl: locator.record?.sourceUrl || `https://directory.doabooks.org/handle/${id}`,
        rights: deps.RightsCategory.OPEN_ACCESS,
        canImport: false
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.OPEN_ACCESS, freeAcademicBook: true }); },
    async getFullText() { return deps.unsupported('DOAB books open directly via PDF or EPUB viewer.'); },
    async getDownloadLinks(locator: any) { return deps.ok(locator.record?.downloadLinks || []); },
    getSourceInformation() {
      return deps.enabledSourceInformation('doab', [
        'Queries the open Directory of Open Access Books REST API for peer-reviewed academic monographs.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 4. Turath.io (Classical Arabic & Islamic JSON Library — Full In-App Reader)
// ---------------------------------------------------------------------------
export async function fetchTurathBookChapters(bookId: string, maxPages = 35): Promise<{
  title: string;
  author: string;
  info?: string;
  chapters: Array<{ title: string; content: string }>;
}> {
  const cleanId = bookId.replace(/^turath_/, '').trim();
  if (!/^\d{1,8}$/.test(cleanId)) throw new Error('Invalid Turath book ID');
  const headers = { Accept: 'application/json', 'User-Agent': 'EARTH-ONE-Library/1.0' };
  const metaRes = await fetch(`https://api.turath.io/book?id=${cleanId}&include=indexes`, {
    headers,
    signal: AbortSignal.timeout(12_000)
  });
  if (!metaRes.ok) throw new Error(`Turath book metadata HTTP ${metaRes.status}`);
  const meta: any = await metaRes.json();
  const title = String(meta?.meta?.name || meta?.name || `كتاب تراث ${cleanId}`);
  const author = String(meta?.meta?.author?.name || meta?.author?.name || 'التراث العربي');
  const totalPages = Math.min(maxPages, Math.max(1, Number(meta?.meta?.pages_count || meta?.pages_count || 20)));
  const headings: Array<{ title: string; page: number }> = Array.isArray(meta?.indexes?.headings)
    ? meta.indexes.headings.slice(0, 60).map((h: any) => ({ title: String(h.title || ''), page: Number(h.page || 1) }))
    : [];

  // Fetch pages in polite small batches
  const pagesToFetch = Array.from({ length: totalPages }, (_, idx) => idx + 1);
  const pageTexts: Array<{ page: number; text: string }> = [];
  for (let i = 0; i < pagesToFetch.length; i += 5) {
    const batch = pagesToFetch.slice(i, i + 5);
    const settled = await Promise.all(batch.map(async p => {
      try {
        const res = await fetch(`https://api.turath.io/page?book_id=${cleanId}&page=${p}`, {
          headers,
          signal: AbortSignal.timeout(8_000)
        });
        if (!res.ok) return null;
        const d: any = await res.json();
        const rawText = typeof d?.text === 'string' ? stripTags(d.text) : '';
        return rawText ? { page: p, text: rawText } : null;
      } catch {
        return null;
      }
    }));
    for (const entry of settled) if (entry) pageTexts.push(entry);
  }

  if (pageTexts.length === 0) {
    throw new Error('Turath returned no readable page text for this book.');
  }

  // Group pages into readable chapters (~5 pages per chapter or aligned to headings)
  const chapters: Array<{ title: string; content: string }> = [];
  const pagesPerChapter = 5;
  for (let i = 0; i < pageTexts.length; i += pagesPerChapter) {
    const chunk = pageTexts.slice(i, i + pagesPerChapter);
    const startPage = chunk[0].page;
    const endPage = chunk[chunk.length - 1].page;
    const matchedHeading = headings.find(h => h.page >= startPage && h.page <= endPage && h.title.trim());
    chapters.push({
      title: matchedHeading?.title || `الصفحات ${startPage} – ${endPage}`,
      content: chunk.map(p => `[${p.page}]\n${p.text}`).join('\n\n')
    });
  }

  return { title, author, info: meta?.meta?.info, chapters };
}

export function createTurathConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'turath' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q || !isArabicQuery(q)) return deps.ok([]);
      try {
        const url = `https://api.turath.io/search?q=${encodeURIComponent(q)}`;
        const raw = await deps.requestText('turath', url, 10_000);
        const data = JSON.parse(raw);
        const hits: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data?.results) ? data.results : [];
        const seenBooks = new Set<string>();
        const out: any[] = [];
        for (const hit of hits) {
          const bookId = String(hit.book_id || hit.id || '');
          if (!/^\d{1,8}$/.test(bookId) || seenBooks.has(bookId)) continue;
          seenBooks.add(bookId);
          const bookName = String(hit.book_name || hit.title || hit.meta?.name || `Turath Book #${bookId}`);
          const authorName = String(hit.author_name || hit.author?.name || 'التراث العربي');
          const snippet = hit.text ? stripTags(String(hit.text)).slice(0, 220) : 'نص عربي تراثي كامل من مكتبة تراث (Turath.io)';
          const officialUrl = `https://app.turath.io/book/${bookId}`;
          out.push(deps.baseRecord('turath', {
            id: `turath_${bookId}`,
            externalId: bookId,
            identifier: bookId,
            title: bookName,
            author: authorName,
            language: 'ar',
            description: snippet,
            sourceUrl: officialUrl,
            providerFullTextUrl: officialUrl,
            textUrl: `https://api.turath.io/book?id=${bookId}`,
            rights: deps.RightsCategory.PUBLIC_DOMAIN,
            rightsNote: 'Classical Arabic public-domain / open heritage text served via Turath.io JSON API.',
            availability: 'provider-full-view',
            canImport: true,
            metadata: {
              formats: [
                { format: 'text', label: '站内精读全文', url: officialUrl, source: 'turath', sourceName: 'Turath.io' },
                { format: 'html', label: 'Turath 官方阅读', url: officialUrl, source: 'turath', sourceName: 'Turath.io' }
              ]
            }
          }));
          if (out.length >= deps.cap(limit)) break;
        }
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const id = String(locator.externalId || locator.identifier || locator.id || '').replace(/^turath_/, '');
      if (!/^\d{1,8}$/.test(id)) return deps.failed(new Error('Turath requires a numeric book ID.'));
      try {
        const raw = await deps.requestText('turath', `https://api.turath.io/book?id=${id}`, 10_000);
        const data = JSON.parse(raw);
        const title = String(data?.meta?.name || data?.name || `Turath #${id}`);
        const author = String(data?.meta?.author?.name || data?.author?.name || 'التراث العربي');
        const officialUrl = `https://app.turath.io/book/${id}`;
        return deps.ok(deps.baseRecord('turath', {
          id: `turath_${id}`,
          externalId: id,
          identifier: id,
          title,
          author,
          language: 'ar',
          description: stripTags(String(data?.meta?.info || '')) || 'كتاب تراثي عربي متاح للقراءة والتحليل النصي.',
          sourceUrl: officialUrl,
          providerFullTextUrl: officialUrl,
          textUrl: `https://api.turath.io/book?id=${id}`,
          rights: deps.RightsCategory.PUBLIC_DOMAIN,
          rightsNote: 'Classical Arabic text accessible via Turath.io open JSON API.',
          canImport: true
        }));
      } catch (err) {
        return deps.failed(err);
      }
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.PUBLIC_DOMAIN, inAppChapters: true }); },
    async getFullText(locator: any) {
      const id = String(locator.externalId || locator.identifier || locator.id || '').replace(/^turath_/, '');
      const hydrated = await fetchTurathBookChapters(id, 30);
      return deps.ok({ title: hydrated.title, author: hydrated.author, chapters: hydrated.chapters });
    },
    async getDownloadLinks() { return deps.ok([]); },
    getSourceInformation() {
      return deps.enabledSourceInformation('turath', [
        'Queries Turath.io open JSON library of 8,600+ classical Arabic and Islamic books for direct in-app RTL reading.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 5. Hindawi Foundation (Modern Arabic literature & non-fiction EPUB/PDF/HTML)
// ---------------------------------------------------------------------------
export function createHindawiConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'hindawi' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q) return deps.ok([]);
      try {
        const searchUrl = `https://www.hindawi.org/search/keyword/${encodeURIComponent(q)}/`;
        const html = await deps.requestText('hindawi', searchUrl, 10_000);
        const links = [...html.matchAll(/<a[^>]+href="(\/books\/(\d{4,12})\/)"[^>]*>([\s\S]*?)<\/a>/gi)];
        const seen = new Set<string>();
        const out: any[] = [];
        for (const m of links) {
          const pathUrl = m[1];
          const bookId = m[2];
          if (seen.has(bookId)) continue;
          const rawLabel = stripTags(m[3]);
          if (!rawLabel || rawLabel.length < 2) continue;
          seen.add(bookId);
          const officialUrl = `https://www.hindawi.org${pathUrl}`;
          const epubUrl = `https://www.hindawi.org/books/${bookId}.epub`;
          const pdfUrl = `https://www.hindawi.org/books/${bookId}.pdf`;
          const coverImage = `https://www.hindawi.org/books/${bookId}.jpg`;
          out.push(deps.baseRecord('hindawi', {
            id: `hindawi_${bookId}`,
            externalId: bookId,
            identifier: bookId,
            title: rawLabel,
            author: 'مؤسسة هنداوي (Hindawi Foundation)',
            language: 'ar',
            coverImage,
            description: 'مؤسسة هنداوي · كتاب عربي حديث متاح قانونياً ومجاناً بصيغ EPUB و PDF والقراءة عبر الويب.',
            sourceUrl: officialUrl,
            providerFullTextUrl: officialUrl,
            epubUrl,
            pdfUrl,
            downloadLinks: [epubUrl, pdfUrl],
            rights: deps.RightsCategory.OPEN_ACCESS,
            rightsNote: 'Free open-access Arabic book published officially by Hindawi Foundation.',
            availability: 'open-access-link',
            canImport: true,
            metadata: {
              pdfUrl,
              formats: [
                { format: 'epub', label: 'EPUB', url: epubUrl, source: 'hindawi', sourceName: 'Hindawi' },
                { format: 'pdf', label: 'PDF', url: pdfUrl, source: 'hindawi', sourceName: 'Hindawi' },
                { format: 'html', label: 'قراءة أونلاين', url: officialUrl, source: 'hindawi', sourceName: 'Hindawi' }
              ]
            }
          }));
          if (out.length >= deps.cap(limit)) break;
        }
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const id = String(locator.externalId || locator.identifier || locator.id || '').replace(/^hindawi_/, '');
      if (!/^\d{4,12}$/.test(id)) return deps.failed(new Error('Hindawi numeric book ID required.'));
      const officialUrl = `https://www.hindawi.org/books/${id}/`;
      return deps.ok(deps.baseRecord('hindawi', {
        id: `hindawi_${id}`,
        externalId: id,
        title: locator.record?.title || `Hindawi Book #${id}`,
        author: locator.record?.author || 'Hindawi Foundation',
        language: 'ar',
        coverImage: `https://www.hindawi.org/books/${id}.jpg`,
        sourceUrl: officialUrl,
        epubUrl: `https://www.hindawi.org/books/${id}.epub`,
        textUrl: `https://www.hindawi.org/books/${id}.pdf`,
        downloadLinks: [`https://www.hindawi.org/books/${id}.epub`, `https://www.hindawi.org/books/${id}.pdf`],
        rights: deps.RightsCategory.OPEN_ACCESS,
        rightsNote: 'Open-access Arabic publication by Hindawi Foundation.',
        canImport: true
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.OPEN_ACCESS, formats: ['epub', 'pdf', 'html'] }); },
    async getFullText() { return deps.unsupported('Hindawi distributes formatted EPUB and PDF editions; open in the EPUB or PDF reader.'); },
    async getDownloadLinks(locator: any) {
      const r = await this.getBook(locator);
      return r.status === 'ok' ? deps.ok(r.data?.downloadLinks || []) : r;
    },
    getSourceInformation() {
      return deps.enabledSourceInformation('hindawi', [
        'Indexes Hindawi Foundation open-access modern Arabic books with direct EPUB, PDF, and web editions.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 6. CText (中国哲学书电子化计划 — Classical Chinese Texts & URN API)
// ---------------------------------------------------------------------------
const CURATED_CTEXT_URNS: Array<{ urn: string; title: string; author: string; year: string; desc: string; coverImage?: string }> = [
  { urn: 'ctp:analects', title: '论语 (Analects)', author: '孔子及其弟子', year: '先秦', desc: '儒家核心经典，记录孔子及其弟子言行。', coverImage: 'https://covers.openlibrary.org/b/id/727362-L.jpg' },
  { urn: 'ctp:dao-de-jing', title: '道德经 (Dao De Jing)', author: '老子', year: '先秦', desc: '道家哲学根本典籍，八十一章阐发道与德。', coverImage: 'https://covers.openlibrary.org/b/id/662232-L.jpg' },
  { urn: 'ctp:zhuangzi', title: '庄子 (Zhuangzi)', author: '庄周', year: '战国', desc: '道家代表作，汪洋恣肆，深究天地万物与精神自由。', coverImage: 'https://covers.openlibrary.org/b/id/9147609-L.jpg' },
  { urn: 'ctp:mengzi', title: '孟子 (Mengzi)', author: '孟轲', year: '战国', desc: '四书之一，倡导性善论与仁政学说。' },
  { urn: 'ctp:art-of-war', title: '孙子兵法 (The Art of War)', author: '孙武', year: '春秋', desc: '中国现存最早的兵书与战略经典。', coverImage: 'https://covers.openlibrary.org/b/id/4849549-L.jpg' },
  { urn: 'ctp:book-of-changes', title: '周易 (I Ching)', author: '周文王 / 孔子传', year: '先秦', desc: '群经之首，阐述阴阳变化与宇宙哲理。' },
  { urn: 'ctp:shiji', title: '史记 (Records of the Grand Historian)', author: '司马迁', year: '西汉', desc: '中国第一部纪传体通史，二十四史之首。', coverImage: 'https://covers.openlibrary.org/b/id/144072-L.jpg' },
  { urn: 'ctp:xunzi', title: '荀子 (Xunzi)', author: '荀况', year: '战国', desc: '先秦儒家集大成著作，重礼法与劝学。' },
  { urn: 'ctp:mozi', title: '墨子 (Mozi)', author: '墨翟', year: '战国', desc: '墨家经典，主张兼爱、非攻、尚贤与逻辑辨学。' },
  { urn: 'ctp:hanfeizi', title: '韩非子 (Han Feizi)', author: '韩非', year: '战国', desc: '法家集大成著作，融法、术、势于一体。' },
  { urn: 'ctp:shijing', title: '诗经 (Book of Poetry)', author: '先秦无名氏等', year: '先秦', desc: '中国最早的诗歌总集，风雅颂三体共三百零五篇。' },
  { urn: 'ctp:hongloumeng', title: '红楼梦 (Dream of the Red Chamber)', author: '曹雪芹', year: '清', desc: '中国古典四大名著之首。', coverImage: 'https://covers.openlibrary.org/b/id/9005335-L.jpg' },
  { urn: 'ctp:sanguo-yanyi', title: '三国演义 (Romance of the Three Kingdoms)', author: '罗贯中', year: '明', desc: '中国古典长篇章回体历史演义小说。', coverImage: 'https://covers.openlibrary.org/b/id/5445126-L.jpg' },
  { urn: 'ctp:xiyouji', title: '西游记 (Journey to the West)', author: '吴承恩', year: '明', desc: '中国古典神魔浪漫主义长篇小说。', coverImage: 'https://covers.openlibrary.org/b/id/8246231-L.jpg' }
];

export async function fetchCtextChapters(urn: string, simplified = true, maxChapters = 18): Promise<{
  title: string;
  author: string;
  chapters: Array<{ title: string; content: string }>;
}> {
  const cleanUrn = urn.startsWith('ctp:') ? urn : `ctp:${urn}`;
  const remapParam = simplified ? '&remap=gb' : '';
  const headers = { Accept: 'application/json', 'User-Agent': 'EARTH-ONE-Library/1.0' };
  const rootRes = await fetch(`https://api.ctext.org/gettext?urn=${encodeURIComponent(cleanUrn)}${remapParam}`, {
    headers,
    signal: AbortSignal.timeout(10_000)
  });
  if (!rootRes.ok) throw new Error(`CText API HTTP ${rootRes.status}`);
  const rootData: any = await rootRes.json();
  const title = String(rootData?.title || CURATED_CTEXT_URNS.find(c => c.urn === cleanUrn)?.title || cleanUrn);
  const author = CURATED_CTEXT_URNS.find(c => c.urn === cleanUrn)?.author || '中国哲学书电子化计划';

  // If subsections exist, fetch up to `maxChapters` chapters politely
  const subsections: string[] = Array.isArray(rootData?.subsections) ? rootData.subsections.slice(0, maxChapters) : [];
  if (subsections.length === 0) {
    const fulltext: string[] = Array.isArray(rootData?.fulltext) ? rootData.fulltext : [];
    if (fulltext.length === 0) throw new Error('CText returned empty text (may be rate-limited).');
    return { title, author, chapters: [{ title, content: fulltext.join('\n\n') }] };
  }

  const chapters: Array<{ title: string; content: string }> = [];
  for (const subUrn of subsections) {
    try {
      const subRes = await fetch(`https://api.ctext.org/gettext?urn=${encodeURIComponent(subUrn)}${remapParam}`, {
        headers,
        signal: AbortSignal.timeout(8_000)
      });
      if (!subRes.ok) continue;
      const subData: any = await subRes.json();
      const lines: string[] = Array.isArray(subData?.fulltext) ? subData.fulltext : [];
      if (lines.length > 0) {
        chapters.push({
          title: String(subData.title || subUrn),
          content: lines.join('\n\n')
        });
      }
      await new Promise(r => setTimeout(r, 150));
    } catch {
      // skip individual failing chapter
    }
  }
  if (chapters.length === 0) throw new Error('CText returned no chapter passages.');
  return { title, author, chapters };
}

export function createCtextConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'ctext' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q) return deps.ok([]);
      const qLower = q.toLowerCase();
      const results: any[] = [];

      // 1. Match curated classical canon URNs first (fast + clean chapter hydration)
      for (const item of CURATED_CTEXT_URNS) {
        if (
          item.title.toLowerCase().includes(qLower) ||
          item.author.toLowerCase().includes(qLower) ||
          item.urn.toLowerCase().includes(qLower) ||
          item.desc.toLowerCase().includes(qLower)
        ) {
          const slug = item.urn.replace(/^ctp:/, '');
          const officialUrl = `https://ctext.org/${encodeURIComponent(slug)}/zhs`;
          results.push(deps.baseRecord('ctext', {
            id: `ctext_${slug}`,
            externalId: item.urn,
            identifier: item.urn,
            title: item.title,
            author: item.author,
            language: 'zh',
            year: item.year,
            coverImage: item.coverImage,
            description: `${item.desc} · 支持简繁转换与站内逐章精读`,
            sourceUrl: officialUrl,
            providerFullTextUrl: officialUrl,
            textUrl: `https://api.ctext.org/gettext?urn=${encodeURIComponent(item.urn)}&remap=gb`,
            rights: deps.RightsCategory.PUBLIC_DOMAIN,
            rightsNote: 'Classical Chinese public-domain work indexed by Chinese Text Project (ctext.org).',
            availability: 'provider-full-view',
            canImport: true,
            metadata: {
              formats: [
                { format: 'text', label: '站内逐章精读', url: officialUrl, source: 'ctext', sourceName: 'CText' },
                { format: 'html', label: 'CText 原典页', url: officialUrl, source: 'ctext', sourceName: 'CText' }
              ]
            }
          }));
        }
      }

      // 2. Also query CText searchbooks if CJK or English classic title
      if (results.length < deps.cap(limit) && (isCjkQuery(q) || q.length >= 3)) {
        try {
          const url = `https://ctext.org/searchbooks.pl?if=gb&title=${encodeURIComponent(q)}`;
          const html = await deps.requestText('ctext', url, 9_000);
          const links = [...html.matchAll(/<a[^>]+href="(https?:\/\/ctext\.org\/([^/"?#]+)(?:\/zhs)?)"[^>]*>([^<]{2,60})<\/a>/gi)];
          const seen = new Set(results.map(r => r.externalId));
          for (const m of links) {
            const slug = m[2];
            if (!slug || ['searchbooks.pl', 'tools', 'instructions', 'faq', 'library.pl'].includes(slug)) continue;
            const urn = `ctp:${slug}`;
            if (seen.has(urn)) continue;
            seen.add(urn);
            const title = stripTags(m[3]);
            if (!title) continue;
            const officialUrl = `https://ctext.org/${encodeURIComponent(slug)}/zhs`;
            results.push(deps.baseRecord('ctext', {
              id: `ctext_${slug}`,
              externalId: urn,
              identifier: urn,
              title,
              author: '中国古籍文献 (CText)',
              language: 'zh',
              description: '中国哲学书电子化计划公开古籍文本，支持站内章节加载。',
              sourceUrl: officialUrl,
              providerFullTextUrl: officialUrl,
              textUrl: `https://api.ctext.org/gettext?urn=${encodeURIComponent(urn)}&remap=gb`,
              rights: deps.RightsCategory.PUBLIC_DOMAIN,
              rightsNote: 'Classical Chinese public-domain text indexed by CText.',
              availability: 'provider-full-view',
              canImport: true
            }));
            if (results.length >= deps.cap(limit)) break;
          }
        } catch {
          // curated matches still return cleanly
        }
      }

      return deps.ok(results.slice(0, deps.cap(limit)));
    },
    async getBook(locator: any) {
      const rawUrn = String(locator.externalId || locator.identifier || locator.id || '').replace(/^ctext_/, '');
      const urn = rawUrn.startsWith('ctp:') ? rawUrn : `ctp:${rawUrn}`;
      const curated = CURATED_CTEXT_URNS.find(c => c.urn === urn);
      const slug = urn.replace(/^ctp:/, '');
      return deps.ok(deps.baseRecord('ctext', {
        id: `ctext_${slug}`,
        externalId: urn,
        title: curated?.title || locator.record?.title || slug,
        author: curated?.author || locator.record?.author || 'CText',
        language: 'zh',
        year: curated?.year,
        sourceUrl: `https://ctext.org/${encodeURIComponent(slug)}/zhs`,
        textUrl: `https://api.ctext.org/gettext?urn=${encodeURIComponent(urn)}&remap=gb`,
        rights: deps.RightsCategory.PUBLIC_DOMAIN,
        rightsNote: 'Classical Chinese public-domain work from CText.',
        canImport: true
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.PUBLIC_DOMAIN, inAppChapters: true }); },
    async getFullText(locator: any) {
      const rawUrn = String(locator.externalId || locator.identifier || locator.id || '').replace(/^ctext_/, '');
      const hydrated = await fetchCtextChapters(rawUrn, true, 18);
      return deps.ok(hydrated);
    },
    async getDownloadLinks() { return deps.ok([]); },
    getSourceInformation() {
      return deps.enabledSourceInformation('ctext', [
        'Queries Chinese Text Project (ctext.org) for public-domain Chinese classics with throttled Simplified/Traditional chapter retrieval.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 7. Shuge (书格 — Public-Domain High-Resolution Rare Classical PDFs)
// ---------------------------------------------------------------------------
export function createShugeConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'shuge' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q) return deps.ok([]);
      try {
        const endpoints = [
          `https://new.shuge.org/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=${deps.cap(limit)}&_embed=1`,
          `https://www.shuge.org/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=${deps.cap(limit)}&_embed=1`
        ];
        let posts: any[] | null = null;
        for (const ep of endpoints) {
          try {
            const raw = await deps.requestText('shuge', ep, 9_000);
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              posts = parsed;
              break;
            }
          } catch {
            // try next host
          }
        }
        if (!posts) return deps.ok([]);
        const out = posts
          .slice(0, deps.cap(limit))
          .map((p: any) => {
            const title = stripTags(String(p.title?.rendered || '书格珍本'));
            const officialUrl = safeHttps(p.link) || 'https://new.shuge.org/';
            const excerpt = stripTags(String(p.excerpt?.rendered || '')).slice(0, 220);
            const contentHtml = String(p.content?.rendered || '');
            const pdfMatch = contentHtml.match(/href="(https?:\/\/[^"]+\.pdf[^"]*)"/i);
            const pdfUrl = safeHttps(pdfMatch?.[1]);
            const embeddedImg = safeHttps(p._embedded?.['wp:featuredmedia']?.[0]?.source_url);
            const bodyImg = safeHttps(contentHtml.match(/<img[^>]+src="(https:\/\/[^"]+)"/i)?.[1]);
            const mediaThumb = embeddedImg || bodyImg;
            return deps.baseRecord('shuge', {
              id: `shuge_${p.id}`,
              externalId: String(p.id),
              identifier: String(p.id),
              title,
              author: '书格公开古籍影印馆藏',
              language: 'zh',
              coverImage: mediaThumb,
              description: excerpt || '书格（Shuge.org）公版高清古籍珍本数字化资源。',
              sourceUrl: officialUrl,
              providerFullTextUrl: pdfUrl || officialUrl,
              textUrl: pdfUrl,
              downloadLinks: pdfUrl ? [pdfUrl] : [],
              rights: deps.RightsCategory.PUBLIC_DOMAIN,
              rightsNote: 'Public-domain ancient book scans curated by Shuge (shuge.org).',
              availability: pdfUrl ? 'open-access-link' : 'official-source-only',
              canImport: false,
              metadata: {
                pdfUrl,
                formats: [
                  ...(pdfUrl ? [{ format: 'pdf' as const, label: '高清影印 PDF', url: pdfUrl, source: 'shuge', sourceName: '书格 Shuge' }] : []),
                  { format: 'html' as const, label: '书格原页', url: officialUrl, source: 'shuge', sourceName: '书格 Shuge' }
                ]
              }
            });
          })
          .filter(rec => isBookCompliant(rec));
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const id = String(locator.externalId || locator.id || '').replace(/^shuge_/, '');
      return deps.ok(deps.baseRecord('shuge', {
        id: `shuge_${id}`,
        externalId: id,
        title: locator.record?.title || '书格古籍珍本',
        author: '书格公开古籍馆藏',
        language: 'zh',
        sourceUrl: locator.record?.sourceUrl || `https://www.shuge.org/`,
        rights: deps.RightsCategory.PUBLIC_DOMAIN,
        canImport: false
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.PUBLIC_DOMAIN }); },
    async getFullText() { return deps.unsupported('Shuge distributes high-resolution scanned PDF manuscripts.'); },
    async getDownloadLinks(locator: any) { return deps.ok(locator.record?.downloadLinks || []); },
    getSourceInformation() {
      return deps.enabledSourceInformation('shuge', [
        'Queries Shuge (书格) open WordPress JSON index for public-domain classical Chinese high-resolution PDF editions.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 8. Unpaywall (Legal Open-Access PDF resolution by DOI)
// ---------------------------------------------------------------------------
export async function resolveUnpaywallOpenAccess(doi: string): Promise<{ pdfUrl?: string; oaUrl?: string; license?: string } | null> {
  const cleanDoi = doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (!/^10\.\d{4,9}\//.test(cleanDoi)) return null;
  const email = process.env.EARTH_ONE_LIBRARY_CONTACT_EMAIL?.trim() || 'library@earthone.world';
  try {
    const res = await fetch(`https://api.unpaywall.org/v2/${encodeURIComponent(cleanDoi)}?email=${encodeURIComponent(email)}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'EARTH-ONE-Library/1.0' },
      signal: AbortSignal.timeout(6_000)
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (!data?.is_oa) return null;
    const best = data.best_oa_location || {};
    return {
      pdfUrl: safeHttps(best.url_for_pdf),
      oaUrl: safeHttps(best.url_for_landing_page || best.url),
      license: typeof best.license === 'string' ? best.license : undefined
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 9. Planet eBook (Designer-Cover Public-Domain Classics — EPUB & PDF)
// ---------------------------------------------------------------------------
function normalizePlanetCoverUrl(raw?: string): string | undefined {
  const safe = safeHttps(raw, 'https://www.planetebook.com');
  if (!safe) return undefined;
  return safe.replace(/^https:\/\/planetebook\.wpengine\.com/i, 'https://www.planetebook.com');
}

function extractPlanetCoverFromHtml(html: string): string | undefined {
  const imgs = [...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map(m => m[1]);
  const primary = imgs.find(u => /Book-Cover-/i.test(u) && !/-\d+x\d+\./i.test(u) && !/1984|animal[-_]?farm|brave[-_]?new[-_]?world/i.test(u));
  if (primary) return normalizePlanetCoverUrl(primary);
  const fallback = imgs.find(u => /Book-Cover-/i.test(u) && !/PE-copyright/i.test(u) && !/1984|animal[-_]?farm/i.test(u));
  return fallback ? normalizePlanetCoverUrl(fallback) : undefined;
}

function cleanPlanetExcerpt(html: string): string {
  // Strip Related eBooks and download lists so unrelated book titles never pollute description
  const preDownloads = html.split(/<h[23][^>]*>(?:Related|Downloads|Free eBooks)/i)[0] || html;
  const firstParagraph = preDownloads.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] || preDownloads;
  const cleaned = stripTags(firstParagraph).replace(/Download\s+.*$/i, '').trim();
  return cleaned.slice(0, 260) || 'Planet eBook 设计师精装封面公版世界名著，支持 EPUB 与精排 PDF。';
}

export function createPlanetEbookConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'planetebook' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q || isArabicQuery(q) || isCjkQuery(q)) return deps.ok([]);
      try {
        const url = `https://www.planetebook.com/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=${deps.cap(limit)}`;
        const raw = await deps.requestText('planetebook', url, 10_000);
        const posts: any[] = JSON.parse(raw);
        if (!Array.isArray(posts)) return deps.ok([]);
        const out: any[] = [];
        for (const p of posts) {
          const title = stripTags(String(p.title?.rendered || 'Classic eBook'));
          const slug = String(p.slug || p.id);
          const contentHtml = String(p.content?.rendered || '');
          const officialUrl = safeHttps(p.link, 'https://www.planetebook.com') || `https://www.planetebook.com/${slug}/`;
          const epubHref = contentHtml.match(/href="([^"]+\.epub)"/i)?.[1];
          const pdfHref = contentHtml.match(/href="([^"]+\.pdf)"/i)?.[1];
          const epubUrl = safeHttps(epubHref, 'https://www.planetebook.com');
          const pdfUrl = safeHttps(pdfHref, 'https://www.planetebook.com');
          const coverImage = extractPlanetCoverFromHtml(contentHtml);
          if (!epubUrl && !pdfUrl) continue;

          const authorMatch = contentHtml.match(/\bby\s+([A-Z][A-Za-z.\s'-]{2,48})/i);
          const author = authorMatch?.[1]?.trim() || 'Classic Literature';
          const rec = deps.baseRecord('planetebook', {
            id: `planetebook_${slug}`,
            externalId: slug,
            identifier: slug,
            title,
            author,
            language: 'en',
            coverImage: hasVerifiedRealCover(coverImage) ? coverImage : undefined,
            description: cleanPlanetExcerpt(contentHtml),
            sourceUrl: officialUrl,
            providerFullTextUrl: pdfUrl || epubUrl || officialUrl,
            epubUrl,
            textUrl: pdfUrl,
            downloadLinks: [epubUrl, pdfUrl].filter((u): u is string => !!u),
            rights: deps.RightsCategory.PUBLIC_DOMAIN,
            rightsNote: 'Public-domain classic literary edition distributed free by Planet eBook.',
            availability: 'provider-download',
            canImport: true,
            metadata: {
              pdfUrl,
              formats: [
                ...(epubUrl ? [{ format: 'epub' as const, label: '精排 EPUB', url: epubUrl, source: 'planetebook', sourceName: 'Planet eBook' }] : []),
                ...(pdfUrl ? [{ format: 'pdf' as const, label: '精排 PDF', url: pdfUrl, source: 'planetebook', sourceName: 'Planet eBook' }] : []),
                { format: 'html' as const, label: 'Planet eBook 官页', url: officialUrl, source: 'planetebook', sourceName: 'Planet eBook' }
              ]
            }
          });
          if (!isBookCompliant(rec)) continue;
          out.push(rec);
          if (out.length >= deps.cap(limit)) break;
        }
        return deps.ok(out);
      } catch (err) {
        return deps.failed(err);
      }
    },
    async getBook(locator: any) {
      const slug = String(locator.externalId || locator.identifier || locator.id || '').replace(/^planetebook_/, '').trim();
      if (!slug || !/^[a-z0-9-]+$/i.test(slug)) return deps.failed(new Error('Planet eBook slug required.'));
      try {
        const raw = await deps.requestText('planetebook', `https://www.planetebook.com/wp-json/wp/v2/posts?slug=${encodeURIComponent(slug)}`, 10_000);
        const posts: any[] = JSON.parse(raw);
        const p = posts?.[0];
        if (!p) return deps.failed(new Error('Planet eBook record not found.'));
        const contentHtml = String(p.content?.rendered || '');
        const title = stripTags(String(p.title?.rendered || slug));
        const epubUrl = safeHttps(contentHtml.match(/href="([^"]+\.epub)"/i)?.[1], 'https://www.planetebook.com');
        const pdfUrl = safeHttps(contentHtml.match(/href="([^"]+\.pdf)"/i)?.[1], 'https://www.planetebook.com');
        const coverImage = extractPlanetCoverFromHtml(contentHtml);
        const officialUrl = safeHttps(p.link, 'https://www.planetebook.com') || `https://www.planetebook.com/${slug}/`;
        const rec = deps.baseRecord('planetebook', {
          id: `planetebook_${slug}`,
          externalId: slug,
          identifier: slug,
          title,
          author: locator.record?.author || 'Classic Literature',
          language: 'en',
          coverImage: hasVerifiedRealCover(coverImage) ? coverImage : undefined,
          description: cleanPlanetExcerpt(contentHtml),
          sourceUrl: officialUrl,
          epubUrl,
          pdfUrl,
          downloadLinks: [epubUrl, pdfUrl].filter((u): u is string => !!u),
          rights: deps.RightsCategory.PUBLIC_DOMAIN,
          rightsNote: 'Public-domain classic literary edition distributed free by Planet eBook.',
          canImport: true
        });
        if (!isBookCompliant(rec)) return deps.unsupported('Blocked by content compliance policy.');
        return deps.ok(rec);
      } catch (err) {
        return deps.failed(err);
      }
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.PUBLIC_DOMAIN, formats: ['epub', 'pdf'] }); },
    async getFullText() { return deps.unsupported('Planet eBook distributes formatted EPUB and PDF editions; open in the EPUB or PDF reader.'); },
    async getDownloadLinks(locator: any) {
      const r = await this.getBook(locator);
      return r.status === 'ok' ? deps.ok(r.data?.downloadLinks || []) : r;
    },
    getSourceInformation() {
      return deps.enabledSourceInformation('planetebook', [
        'Queries Planet eBook WordPress REST catalog for custom-designed public-domain literary classics in EPUB and PDF.'
      ]);
    }
  };
}

// ---------------------------------------------------------------------------
// 10. Kanripo 汉籍库 (Kyoto University Sibu 四部 Classical Chinese Archive)
// ---------------------------------------------------------------------------
const CURATED_KANRIPO_CATALOG: Array<{
  krId: string;
  title: string;
  author: string;
  era: string;
  sibu: string;
  desc: string;
  coverImage?: string;
}> = [
  { krId: 'KR1h0004', title: '论语集注 / 论语', author: '孔子及其弟子', era: '春秋', sibu: '经部 · 四书', desc: '京都大学人文研汉籍库数字底本，学而至尧曰完整二十篇。', coverImage: 'https://covers.openlibrary.org/b/id/727362-L.jpg' },
  { krId: 'KR3c0001', title: '老子道德经', author: '老子', era: '先秦', sibu: '子部 · 道家', desc: '汉籍库高质量校本，八十一章《道经》《德经》全文。', coverImage: 'https://covers.openlibrary.org/b/id/662232-L.jpg' },
  { krId: 'KR5c0057', title: '庄子（南华真经）', author: '庄周', era: '战国', sibu: '道部 · 庄子', desc: '逍遥游、齐物论、养生主等内外杂三十三篇全本。', coverImage: 'https://covers.openlibrary.org/b/id/9147609-L.jpg' },
  { krId: 'KR2a0001', title: '史记', author: '司马迁', era: '西汉', sibu: '史部 · 正史', desc: '中国首部纪传体通史，二十四史之首，汉籍库原典卷次。', coverImage: 'https://covers.openlibrary.org/b/id/144072-L.jpg' },
  { krId: 'KR1a0001', title: '周易', author: '周文王 / 孔子传', era: '先秦', sibu: '经部 · 易类', desc: '六十四卦经文与《十翼》全传。' },
  { krId: 'KR1c0001', title: '诗经（毛诗）', author: '先秦诗集', era: '先秦', sibu: '经部 · 诗类', desc: '风雅颂三百零五篇完整汉籍库文本。' },
  { krId: 'KR1d0052', title: '礼记', author: '戴圣 编纂', era: '西汉', sibu: '经部 · 礼类', desc: '儒家礼制与人文经典汇编。' },
  { krId: 'KR1e0001', title: '春秋左传', author: '左丘明', era: '春秋', sibu: '经部 · 春秋', desc: '先秦编年体史书与散文叙事巅峰。' },
  { krId: 'KR3b0001', title: '孙子兵法', author: '孙武', era: '春秋', sibu: '子部 · 兵家', desc: '始计、作战、谋攻等十三篇军事哲学源典。', coverImage: 'https://covers.openlibrary.org/b/id/4849549-L.jpg' },
  { krId: 'KR3l0001', title: '世说新语', author: '刘义庆', era: '南朝宋', sibu: '子部 · 小说家', desc: '魏晋风度与名士清谈经典笔记小说。' },
  { krId: 'KR4a0001', title: '楚辞章句', author: '屈原 等 / 王逸 注', era: '战国·汉', sibu: '集部 · 楚辞', desc: '离骚、九歌、天问等浪漫主义诗歌总集。' }
];

function cleanKanripoOrgText(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter(line => !/^\s*#\+/.test(line) && !/^\s*:PROPERTIES:/i.test(line) && !/^\s*:END:/i.test(line))
    .map(line =>
      line
        .replace(/<pb:[^>]+>/g, '')
        .replace(/<md:[^>]+>/g, '')
        .replace(/^\*+\s+/, '')
        .replace(/¶/g, '\n')
        .replace(/【[^】]*】/g, '')
        .trim()
    )
    .filter(line => line.length > 0)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchKanripoBookChapters(
  krIdRaw: string,
  maxChapters = 24
): Promise<{ title: string; author: string; chapters: Array<{ title: string; content: string }> }> {
  const krId = krIdRaw.replace(/^kanripo_/, '').trim().toUpperCase();
  if (!/^KR[1-5][A-Z]\d{4}$/.test(krId)) {
    throw new Error('Invalid Kanripo repository ID (expected format like KR1h0004)');
  }
  const meta = CURATED_KANRIPO_CATALOG.find(item => item.krId === krId);
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'EARTH-ONE-Library/1.0' };
  const listRes = await fetch(`https://api.github.com/repos/kanripo/${krId}/contents`, {
    headers,
    signal: AbortSignal.timeout(12_000)
  });
  if (!listRes.ok) throw new Error(`Kanripo GitHub HTTP ${listRes.status}`);
  const files: any[] = await listRes.json();
  const txtFiles = (Array.isArray(files) ? files : [])
    .filter(f => typeof f?.name === 'string' && /^KR[1-5][a-z]\d{4}_\d+\.txt$/i.test(f.name))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))
    .slice(0, maxChapters);

  if (txtFiles.length === 0) {
    throw new Error(`No text volumes found in Kanripo repo ${krId}`);
  }

  const chapters: Array<{ title: string; content: string }> = [];
  for (let i = 0; i < txtFiles.length; i += 4) {
    const batch = txtFiles.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map(async f => {
        try {
          const rawRes = await fetch(`https://raw.githubusercontent.com/kanripo/${krId}/master/${encodeURIComponent(f.name)}`, {
            headers: { 'User-Agent': 'EARTH-ONE-Library/1.0' },
            signal: AbortSignal.timeout(10_000)
          });
          if (!rawRes.ok) return null;
          const text = await rawRes.text();
          const titleLine = text.match(/^#\+TITLE:\s*(.+)$/m)?.[1]?.trim();
          const cleaned = cleanKanripoOrgText(text);
          if (!cleaned) return null;
          const volMatch = f.name.match(/_(\d+)\.txt$/i)?.[1];
          return {
            name: f.name,
            title: titleLine || `卷 ${volMatch || chapters.length + 1}`,
            content: cleaned
          };
        } catch {
          return null;
        }
      })
    );
    for (const item of settled) {
      if (item) chapters.push({ title: item.title, content: item.content });
    }
  }

  if (chapters.length === 0) throw new Error(`Kanripo ${krId} returned empty chapters.`);
  return {
    title: meta?.title || krId,
    author: meta?.author || 'Kanripo 汉籍库',
    chapters
  };
}

export function createKanripoConnector(deps: ConnectorSharedDeps<any, any, any, any, any, any>) {
  return {
    source: 'kanripo' as const,
    async search(query: string, limit = 10) {
      const q = query.trim();
      if (!q || (!isCjkQuery(q) && !/^KR[1-5]/i.test(q))) return deps.ok([]);
      const qLower = q.toLowerCase();
      const matches = CURATED_KANRIPO_CATALOG.filter(
        item =>
          item.title.toLowerCase().includes(qLower) ||
          item.author.toLowerCase().includes(qLower) ||
          item.krId.toLowerCase().includes(qLower) ||
          item.sibu.toLowerCase().includes(qLower) ||
          item.desc.toLowerCase().includes(qLower)
      );

      // Also search live KR1a / KR3l / KR4a catalogs when specific keyword isn't in core canon
      const out: any[] = matches.slice(0, deps.cap(limit)).map(item => {
        const officialUrl = `https://github.com/kanripo/${item.krId}`;
        return deps.baseRecord('kanripo', {
          id: `kanripo_${item.krId}`,
          externalId: item.krId,
          identifier: item.krId,
          title: item.title,
          author: item.author,
          language: 'zh',
          year: item.era,
          coverImage: item.coverImage,
          description: `${item.sibu} · ${item.desc}（支持站内分卷精读与 EPUB 3 导出）`,
          sourceUrl: officialUrl,
          providerFullTextUrl: officialUrl,
          textUrl: `https://api.github.com/repos/kanripo/${item.krId}/contents`,
          rights: deps.RightsCategory.OPEN_LICENSE,
          rightsNote: 'Classical Chinese canonical edition preserved by Kanseki Repository (Kanripo).',
          availability: 'provider-full-view',
          canImport: true,
          metadata: {
            formats: [
              { format: 'text', label: '站内精读 & EPUB 3', url: officialUrl, source: 'kanripo', sourceName: 'Kanripo 汉籍库' },
              { format: 'html', label: 'GitHub 原典库', url: officialUrl, source: 'kanripo', sourceName: 'Kanripo 汉籍库' }
            ]
          }
        });
      });

      if (out.length < deps.cap(limit) && isCjkQuery(q)) {
        try {
          const catRaw = await deps.requestText('kanripo', 'https://raw.githubusercontent.com/kanripo/KR-Catalog/master/KR/KR1a.txt', 8_000);
          const seen = new Set(out.map(r => r.externalId));
          const lines = catRaw.split(/\r?\n/);
          for (const line of lines) {
            const m = line.match(/\[\[kr:(KR[1-5][a-z]\d{4})\]\[([^\]]+)\]\]/i);
            if (!m) continue;
            const krId = m[1].toUpperCase();
            const title = m[2].trim();
            if (seen.has(krId) || !title.toLowerCase().includes(qLower)) continue;
            seen.add(krId);
            const officialUrl = `https://github.com/kanripo/${krId}`;
            const rec = deps.baseRecord('kanripo', {
              id: `kanripo_${krId}`,
              externalId: krId,
              identifier: krId,
              title,
              author: 'Kanripo 汉籍库',
              language: 'zh',
              description: '京都大学人文研 Kanripo 汉籍库开源底本，支持站内分卷加载与 EPUB 3。',
              sourceUrl: officialUrl,
              providerFullTextUrl: officialUrl,
              textUrl: `https://api.github.com/repos/kanripo/${krId}/contents`,
              rights: deps.RightsCategory.OPEN_LICENSE,
              rightsNote: 'Open Kanseki Repository classical Chinese edition.',
              availability: 'provider-full-view',
              canImport: true
            });
            if (isBookCompliant(rec)) out.push(rec);
            if (out.length >= deps.cap(limit)) break;
          }
        } catch {
          // non-fatal live catalog fallback
        }
      }

      return deps.ok(out.filter(r => isBookCompliant(r)).slice(0, deps.cap(limit)));
    },
    async getBook(locator: any) {
      const krId = String(locator.externalId || locator.identifier || locator.id || '').replace(/^kanripo_/, '').trim().toUpperCase();
      if (!/^KR[1-5][A-Z]\d{4}$/.test(krId)) return deps.failed(new Error('Valid Kanripo ID (e.g. KR1h0004) required.'));
      const meta = CURATED_KANRIPO_CATALOG.find(item => item.krId === krId);
      const officialUrl = `https://github.com/kanripo/${krId}`;
      return deps.ok(deps.baseRecord('kanripo', {
        id: `kanripo_${krId}`,
        externalId: krId,
        identifier: krId,
        title: meta?.title || locator.record?.title || krId,
        author: meta?.author || locator.record?.author || 'Kanripo 汉籍库',
        language: 'zh',
        year: meta?.era,
        coverImage: meta?.coverImage,
        sourceUrl: officialUrl,
        textUrl: `https://api.github.com/repos/kanripo/${krId}/contents`,
        rights: deps.RightsCategory.OPEN_LICENSE,
        rightsNote: 'Open Kanseki Repository canonical edition.',
        canImport: true
      }));
    },
    getMetadata(locator: any) { return this.getBook(locator); },
    async getAvailability() { return deps.ok({ rights: deps.RightsCategory.OPEN_LICENSE, inAppChapters: true }); },
    async getFullText(locator: any) {
      const krId = String(locator.externalId || locator.identifier || locator.id || '').replace(/^kanripo_/, '');
      return deps.ok(await fetchKanripoBookChapters(krId));
    },
    async getDownloadLinks() { return deps.ok([]); },
    getSourceInformation() {
      return deps.enabledSourceInformation('kanripo', [
        'Queries Kanseki Repository (Kanripo 汉籍库) four-category classical Chinese open editions and hydrates volumes directly for reading and EPUB 3.'
      ]);
    }
  };
}


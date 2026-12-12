// 外部发现补充（M4/M7）：只用免费免钥匙源，每条标注 external:<name>，
// 绝不冒充自有索引。无外部源/全部失败时系统仍靠自有索引+爬虫可用。
// 源：OpenAlex / Crossref / arXiv（学术）、Open Library（图书）、
// Wikipedia（知识）、Common Crawl index（URL 发现候选）。
import type { SearchResultItem } from '../types.ts';
import { domainOf } from './urlNormalize.ts';

export interface ExternalCandidate {
  title: string;
  url: string;
  description: string;
  language: string;
  publishedAt: string | null;
  sourceType: string;
  discoverySource: `external:${string}`;
}

const UA = 'ONE-Crawler/1.0 (+https://www.xn--dqry4os3s3gb.com/crawler)';

async function fetchJson(url: string, timeoutMs = 6000, signal?: AbortSignal): Promise<unknown | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function fetchText(url: string, timeoutMs = 6000, signal?: AbortSignal): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA }, signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.text()).slice(0, 500_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function discoverOpenAlex(query: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const data = await fetchJson(
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=8&select=title,doi,publication_date,language,abstract_inverted_index,primary_location`,
    6000, signal) as { results?: Array<Record<string, unknown>> } | null;
  if (!data?.results) return [];
  return data.results.flatMap((w) => {
    const loc = w.primary_location as { landing_page_url?: string } | undefined;
    const url = loc?.landing_page_url || (w.doi ? String(w.doi) : '');
    if (!url || !w.title) return [];
    // abstract_inverted_index 还原
    let abstract = '';
    const inv = w.abstract_inverted_index as Record<string, number[]> | undefined;
    if (inv) {
      const words: Array<[number, string]> = [];
      for (const [word, positions] of Object.entries(inv)) for (const p of positions) words.push([p, word]);
      abstract = words.sort((a, b) => a[0] - b[0]).map(([, word]) => word).join(' ').slice(0, 500);
    }
    return [{
      title: String(w.title), url, description: abstract,
      language: String(w.language || 'und'),
      publishedAt: w.publication_date ? String(w.publication_date) : null,
      sourceType: 'academic', discoverySource: 'external:openalex' as const,
    }];
  });
}

export async function discoverCrossref(query: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const data = await fetchJson(
    `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=8&select=title,URL,published,abstract,language`,
    6000, signal) as { message?: { items?: Array<Record<string, unknown>> } } | null;
  const items = data?.message?.items;
  if (!items) return [];
  return items.flatMap((it) => {
    const title = Array.isArray(it.title) ? String(it.title[0] || '') : '';
    const url = String(it.URL || '');
    if (!title || !url) return [];
    const pub = it.published as { 'date-parts'?: number[][] } | undefined;
    const parts = pub?.['date-parts']?.[0];
    return [{
      title, url,
      description: String(it.abstract || '').replace(/<[^>]+>/g, '').slice(0, 500),
      language: String(it.language || 'und'),
      publishedAt: parts ? `${parts[0]}-${String(parts[1] || 1).padStart(2, '0')}-${String(parts[2] || 1).padStart(2, '0')}` : null,
      sourceType: 'academic', discoverySource: 'external:crossref' as const,
    }];
  });
}

export async function discoverArxiv(query: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const xml = await fetchText(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=8`,
    8000, signal);
  if (!xml) return [];
  const out: ExternalCandidate[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const block = m[1];
    const title = /<title>([\s\S]*?)<\/title>/.exec(block)?.[1]?.replace(/\s+/g, ' ').trim();
    const id = /<id>([\s\S]*?)<\/id>/.exec(block)?.[1]?.trim();
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(block)?.[1]?.replace(/\s+/g, ' ').trim() || '';
    const published = /<published>([^<]+)<\/published>/.exec(block)?.[1] || null;
    if (title && id) {
      out.push({
        title, url: id, description: summary.slice(0, 500), language: 'en',
        publishedAt: published, sourceType: 'academic', discoverySource: 'external:arxiv',
      });
    }
  }
  return out;
}

export async function discoverOpenLibrary(query: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const data = await fetchJson(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=8&fields=title,key,author_name,first_publish_year,language`,
    6000, signal) as { docs?: Array<Record<string, unknown>> } | null;
  if (!data?.docs) return [];
  return data.docs.flatMap((d) => {
    if (!d.title || !d.key) return [];
    const authors = Array.isArray(d.author_name) ? d.author_name.join(', ') : '';
    return [{
      title: String(d.title),
      url: `https://openlibrary.org${String(d.key)}`,
      description: authors ? `作者: ${authors}` : '',
      language: Array.isArray(d.language) ? String(d.language[0] || 'und') : 'und',
      publishedAt: d.first_publish_year ? `${d.first_publish_year}-01-01` : null,
      sourceType: 'book', discoverySource: 'external:openlibrary' as const,
    }];
  });
}

export async function discoverWikipedia(query: string, lang: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const wikiLang = ['ar', 'zh', 'en'].includes(lang) ? lang : 'en';
  const data = await fetchJson(
    `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=8&format=json&origin=*`,
    6000, signal) as { query?: { search?: Array<{ title: string; snippet: string; timestamp: string }> } } | null;
  const hits = data?.query?.search;
  if (!hits) return [];
  return hits.map((h) => ({
    title: h.title,
    url: `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
    description: h.snippet.replace(/<[^>]+>/g, '').slice(0, 500),
    language: wikiLang,
    publishedAt: null,
    sourceType: 'knowledge',
    discoverySource: 'external:wikipedia' as const,
  }));
}

/** Common Crawl index：按域名/URL 模式发现候选 URL（仅发现，不取内容冒充） */
export async function discoverCommonCrawl(urlPattern: string, signal?: AbortSignal): Promise<ExternalCandidate[]> {
  const indexes = await fetchJson('https://index.commoncrawl.org/collinfo.json', 6000, signal) as
    Array<{ id: string; 'cdx-api': string }> | null;
  if (!indexes?.length) return [];
  const api = indexes[0]['cdx-api'];
  const text = await fetchText(
    `${api}?url=${encodeURIComponent(urlPattern)}&output=json&limit=20&filter=status:200&filter=mime:text/html`,
    8000, signal);
  if (!text) return [];
  const out: ExternalCandidate[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as { url?: string; timestamp?: string };
      if (rec.url) {
        out.push({
          title: rec.url, url: rec.url, description: 'Common Crawl 索引发现的候选 URL（待 ONE Crawler 抓取核验）',
          language: 'und', publishedAt: null, sourceType: 'web', discoverySource: 'external:commoncrawl',
        });
      }
    } catch { /* 跳过坏行 */ }
  }
  return out;
}

export function candidateToResult(c: ExternalCandidate, category: SearchResultItem['category'], rank: number): SearchResultItem {
  return {
    documentId: null,
    title: c.title,
    url: c.url,
    domain: domainOf(c.url),
    description: c.description,
    snippet: c.description.slice(0, 280),
    language: c.language,
    publishedAt: c.publishedAt,
    lastVerifiedAt: null,
    sourceType: c.sourceType,
    discoverySource: c.discoverySource,
    category,
    score: Math.max(0.1, 0.6 - rank * 0.04),
    scoreBreakdown: { bm25: 0, semantic: 0.4, freshness: 0.4, quality: 0.5, language: 0.5, exact: 0.3 },
    whySelected: `外部发现源 ${c.discoverySource.replace('external:', '')} 返回（非 ONE 自有索引，待爬虫抓取核验后入索引）`,
    freshness: '',
  };
}

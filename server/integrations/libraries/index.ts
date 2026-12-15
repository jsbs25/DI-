import {
  fetchBookFullText,
  fetchInternetArchiveFullText,
  fetchWikisourceFullText,
  fetchArabicWikisourceFullText,
  searchWikisource,
  searchArabicWikisource,
  type BookSearchResult
} from '../../webFetcher.ts';
import {
  createGutendexConnector,
  createDoabConnector,
  createCtextConnector,
  createShugeConnector,
  fetchCtextChapters,
  resolveUnpaywallOpenAccess,
  createPlanetEbookConnector,
  createKanripoConnector,
  fetchKanripoBookChapters,
} from './megaConnectors.ts';
import {
  ALLOWED_COVER_HOSTS,
  buildCoverProxyUrl,
  getCuratedLiteraryGallery,
  hasVerifiedRealCover,
  isBookCompliant,
  isQueryCompliant,
  type CuratedGalleryBook,
  type CuratedGalleryCollection,
} from './complianceAndGallery.ts';
export {
  fetchCtextChapters,
  resolveUnpaywallOpenAccess,
  fetchKanripoBookChapters,
  ALLOWED_COVER_HOSTS,
  buildCoverProxyUrl,
  getCuratedLiteraryGallery,
  hasVerifiedRealCover,
  isBookCompliant,
  isQueryCompliant,
  type CuratedGalleryBook,
  type CuratedGalleryCollection,
};

export enum RightsCategory {
  PUBLIC_DOMAIN = 'PUBLIC_DOMAIN',
  OPEN_LICENSE = 'OPEN_LICENSE',
  OPEN_ACCESS = 'OPEN_ACCESS',
  BORROWABLE = 'BORROWABLE',
  PREVIEW_ONLY = 'PREVIEW_ONLY',
  METADATA_ONLY = 'METADATA_ONLY',
  COPYRIGHT_RESTRICTED = 'COPYRIGHT_RESTRICTED',
  UNKNOWN = 'UNKNOWN'
}

export type LibrarySource = 'openlibrary' | 'archive' | 'gutenberg' | 'googlebooks' | 'europeana' | 'wikisource' | 'ar_wikisource' | 'openalex' | 'crossref' | 'arxiv' | 'europepmc' | 'pmc' | 'pubmed' | 'shamela' | 'qurangallery' | 'loc' | 'doaj' | 'semanticscholar' | 'core' | 'hindawi' | 'turath' | 'islamhouse' | 'standardebooks' | 'aco' | 'waqfeya' | 'alwaraq' | 'islamweb' | 'noorbook' | 'qdl' | 'qaf' | 'ctext' | 'shuge' | 'doab' | 'gutendex' | 'unpaywall' | 'planetebook' | 'kanripo' | 'openiti' | 'asfar' | 'ishamela';
export type ConnectorStatus = 'ok' | 'error' | 'unsupported';
export interface ExternalLibraryRecord {
  id: string;
  externalId: string;
  source: LibrarySource;
  sourceName: string;
  sourceUrl: string;
  officialUrl: string;
  title: string;
  author: string;
  authors?: string[];
  language: string;
  year?: string;
  publisher?: string;
  isbn?: string[];
  doi?: string;
  description: string;
  coverImage?: string;
  /** Official provider-hosted full-text/reader URL; never treated as a local import or reuse license. */
  providerFullTextUrl?: string;
  /**
   * Official direct PDF link taken from the provider record (open-access or
   * public-domain items only). Used solely by the server-side ingest PDF
   * branch after the provider record is revalidated; never trusted from
   * client input.
   */
  pdfUrl?: string;
  textUrl?: string;
  epubUrl?: string;
  identifier?: string;
  pageTitle?: string;
  rights: RightsCategory;
  rightsClassification: RightsCategory;
  rightsStatement?: string;
  licenseUrl?: string;
  rightsNote: string;
  availability: string;
  canImport: boolean;
  downloadLinks?: string[];
  metadata?: Record<string, unknown>;
  legacy?: BookSearchResult;
  alternateSources?: Array<{ source: LibrarySource; name: string; url: string }>;
}

export interface BookLocator {
  id?: string;
  externalId?: string;
  identifier?: string;
  isbn?: string;
  doi?: string;
  pageTitle?: string;
  language?: string;
  record?: ExternalLibraryRecord;
}

export interface FullText {
  title: string;
  author: string;
  chapters: Array<{ title: string; content: string }>;
}

export interface ConnectorResponse<T> {
  status: ConnectorStatus | 'unsupported';
  data?: T;
  reason?: string;
}

export interface SourceInformation {
  source: LibrarySource;
  name: string;
  websiteUrl: string;
  apiUrl: string;
  enabled: boolean;
  authentication: 'none' | 'api-key';
  policies: string[];
}

export interface LibraryConnector {
  readonly source: LibrarySource;
  search(query: string, limit?: number): Promise<ConnectorResponse<ExternalLibraryRecord[]>>;
  getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>>;
  getMetadata(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>>;
  getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>>;
  getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>>;
  getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>>;
  getSourceInformation(): ConnectorResponse<SourceInformation>;
}

export interface SourceSearchStatus {
  source: LibrarySource;
  name: string;
  status: ConnectorStatus | 'disabled';
  count: number;
  reason?: string;
}

export interface LibrarySearchOptions {
  sources?: LibrarySource[];
  limit?: number;
  coverOnly?: boolean;
  /** Per-source search budget in ms; slower sources are reported as timed out so first results stay fast. */
  timeoutMs?: number;
}

/** ONE Library 阿拉伯数字图书馆统一搜索默认书源（2026-12-16 规格）。
 * 只含阿拉伯文书源；中文/英文源基础设施保留但不进默认搜索，不混入结果。 */
export const ARABIC_LIBRARY_SOURCES: LibrarySource[] = [
  'shamela', 'noorbook', 'waqfeya', 'aco', 'hindawi', 'openiti', 'asfar', 'ishamela',
  'qurangallery', 'turath', 'islamhouse',
];
export interface LibraryFacetEntry {
  value: string;
  count: number;
}

export interface LibrarySearchFacets {
  sources: LibraryFacetEntry[];
  languages: LibraryFacetEntry[];
  authors: LibraryFacetEntry[];
  categories: LibraryFacetEntry[];
}

function facetCounts(values: Array<string | undefined>): LibraryFacetEntry[] {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, 40);
}

/** Faceted-navigation counts computed from one search result set (source / language / author / category). */
export function buildLibraryFacets(results: ExternalLibraryRecord[]): LibrarySearchFacets {
  const categories: string[] = [];
  for (const record of results) {
    const subjects = record.metadata?.subjects ?? record.metadata?.categories ?? record.metadata?.subject;
    if (Array.isArray(subjects)) categories.push(...subjects.map(value => String(value)));
    else if (typeof subjects === 'string') categories.push(subjects);
  }
  return {
    sources: facetCounts(results.map(record => record.sourceName || record.source)),
    languages: facetCounts(results.map(record => record.language)),
    authors: facetCounts(results.map(record => record.author)),
    categories: facetCounts(categories)
  };
}

const SOURCE_NAMES: Record<LibrarySource, string> = {
  openlibrary: 'Open Library',
  archive: 'Internet Archive',
  gutenberg: 'Project Gutenberg',
  googlebooks: 'Google Books',
  europeana: 'Europeana',
  wikisource: 'Wikisource',
  ar_wikisource: 'Arabic Wikisource',
  openalex: 'OpenAlex',
  crossref: 'Crossref',
  arxiv: 'arXiv',
  europepmc: 'Europe PMC',
  pmc: 'PubMed Central',
  pubmed: 'PubMed',
  shamela: 'Shamela',
  loc: 'Library of Congress',
  doaj: 'DOAJ',
  semanticscholar: 'Semantic Scholar',
  core: 'CORE',
  hindawi: 'Hindawi Foundation',
  turath: 'Turath.io',
  islamhouse: 'IslamHouse',
  standardebooks: 'Standard Ebooks',
  qurangallery: 'QuranGallery Shamela',
  aco: 'NYU Arabic Collections Online',
  waqfeya: 'Waqfeya',
  alwaraq: 'Alwaraq',
  islamweb: 'Islamweb Library',
  noorbook: 'Noor Book',
  qdl: 'Qatar Digital Library',
  qaf: 'Qaf.ai MCP',
  ctext: 'Chinese Text Project',
  shuge: 'Shuge Rare Books',
  doab: 'DOAB Open Access Books',
  gutendex: 'Gutendex',
  unpaywall: 'Unpaywall',
  planetebook: 'Planet eBook',
  kanripo: 'Kanripo 汉籍库',
  openiti: 'OpenITI / KITAB 古典阿拉伯文献语料',
  asfar: 'Asfar 阿拉伯古典文献语料',
  ishamela: 'iShamela'
};
const SOURCE_CONFIG: Record<LibrarySource, { env: string; website: string; api: string }> = {
  openlibrary: { env: 'EARTH_ONE_LIBRARY_OPENLIBRARY_ENABLED', website: 'https://openlibrary.org', api: 'https://openlibrary.org/search.json' },
  archive: { env: 'EARTH_ONE_LIBRARY_ARCHIVE_ENABLED', website: 'https://archive.org', api: 'https://archive.org/advancedsearch.php' },
  gutenberg: { env: 'EARTH_ONE_LIBRARY_GUTENBERG_ENABLED', website: 'https://www.gutenberg.org', api: 'https://www.gutenberg.org/ebooks/search.opds/' },
  googlebooks: { env: 'EARTH_ONE_LIBRARY_GOOGLEBOOKS_ENABLED', website: 'https://books.google.com', api: 'https://www.googleapis.com/books/v1/volumes' },
  europeana: { env: 'EARTH_ONE_LIBRARY_EUROPEANA_ENABLED', website: 'https://www.europeana.eu', api: 'https://api.europeana.eu/record/v2/search.json' },
  wikisource: { env: 'EARTH_ONE_LIBRARY_WIKISOURCE_ENABLED', website: 'https://zh.wikisource.org', api: 'https://zh.wikisource.org/w/api.php' },
  ar_wikisource: { env: 'EARTH_ONE_LIBRARY_AR_WIKISOURCE_ENABLED', website: 'https://ar.wikisource.org', api: 'https://ar.wikisource.org/w/api.php' },
  openalex: { env: 'EARTH_ONE_LIBRARY_OPENALEX_ENABLED', website: 'https://openalex.org', api: 'https://api.openalex.org/works' },
  crossref: { env: 'EARTH_ONE_LIBRARY_CROSSREF_ENABLED', website: 'https://www.crossref.org', api: 'https://api.crossref.org/works' },
  arxiv: { env: 'EARTH_ONE_LIBRARY_ARXIV_ENABLED', website: 'https://arxiv.org', api: 'https://export.arxiv.org/api/query' },
  europepmc: { env: 'EARTH_ONE_LIBRARY_EUROPEPMC_ENABLED', website: 'https://europepmc.org', api: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search' },
  pmc: { env: 'EARTH_ONE_LIBRARY_PMC_ENABLED', website: 'https://pmc.ncbi.nlm.nih.gov', api: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi' },
  pubmed: { env: 'EARTH_ONE_LIBRARY_PUBMED_ENABLED', website: 'https://pubmed.ncbi.nlm.nih.gov', api: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi' },
  shamela: { env: 'EARTH_ONE_LIBRARY_SHAMELA_ENABLED', website: 'https://shamela.ws', api: 'https://mcp.shamela.ws' },
  loc: { env: 'EARTH_ONE_LIBRARY_LOC_ENABLED', website: 'https://www.loc.gov', api: 'https://www.loc.gov/books/' },
  doaj: { env: 'EARTH_ONE_LIBRARY_DOAJ_ENABLED', website: 'https://doaj.org', api: 'https://doaj.org/api/search/articles' },
  semanticscholar: { env: 'EARTH_ONE_LIBRARY_SEMANTICSCHOLAR_ENABLED', website: 'https://www.semanticscholar.org', api: 'https://api.semanticscholar.org/graph/v1' },
  core: { env: 'EARTH_ONE_LIBRARY_CORE_ENABLED', website: 'https://core.ac.uk', api: 'https://api.core.ac.uk/v3' },
  hindawi: { env: 'EARTH_ONE_LIBRARY_HINDAWI_ENABLED', website: 'https://www.hindawi.org', api: 'https://www.hindawi.org/search/' },
  turath: { env: 'EARTH_ONE_LIBRARY_TURATH_ENABLED', website: 'https://turath.io', api: 'https://api.turath.io' },
  islamhouse: { env: 'EARTH_ONE_LIBRARY_ISLAMHOUSE_ENABLED', website: 'https://islamhouse.com', api: 'https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main' },
  standardebooks: { env: 'EARTH_ONE_LIBRARY_STANDARDEBOOKS_ENABLED', website: 'https://standardebooks.org', api: 'https://standardebooks.org/ebooks' },
  qurangallery: { env: 'EARTH_ONE_LIBRARY_QURANGALLERY_ENABLED', website: 'https://qurangallery.com', api: 'https://qurangallery.com/mcp/shamela' },
  aco: { env: 'EARTH_ONE_LIBRARY_ACO_ENABLED', website: 'https://dlib.nyu.edu/aco/', api: 'https://aco.dlib.nyu.edu' },
  waqfeya: { env: 'EARTH_ONE_LIBRARY_WAQFEYA_ENABLED', website: 'https://waqfeya.net', api: 'https://waqfeya.net/books' },
  alwaraq: { env: 'EARTH_ONE_LIBRARY_ALWARAQ_ENABLED', website: 'https://www.alwaraq.net', api: 'https://www.alwaraq.net' },
  islamweb: { env: 'EARTH_ONE_LIBRARY_ISLAMWEB_ENABLED', website: 'https://www.islamweb.net/ar/library/', api: 'https://www.islamweb.net/ar/library/' },
  noorbook: { env: 'EARTH_ONE_LIBRARY_NOORBOOK_ENABLED', website: 'https://www.noor-book.com', api: 'https://www.noor-book.com' },
  qdl: { env: 'EARTH_ONE_LIBRARY_QDL_ENABLED', website: 'https://www.qdl.qa', api: 'https://www.qdl.qa/en/search/site' },
  qaf: { env: 'EARTH_ONE_LIBRARY_QAF_ENABLED', website: 'https://qaf.ai', api: 'https://api.qaf.ai/mcp' },
  ctext: { env: 'EARTH_ONE_LIBRARY_CTEXT_ENABLED', website: 'https://ctext.org', api: 'https://api.ctext.org/gettext' },
  shuge: { env: 'EARTH_ONE_LIBRARY_SHUGE_ENABLED', website: 'https://www.shuge.org', api: 'https://new.shuge.org/wp-json/wp/v2/posts' },
  doab: { env: 'EARTH_ONE_LIBRARY_DOAB_ENABLED', website: 'https://directory.doabooks.org', api: 'https://directory.doabooks.org/rest/search' },
  gutendex: { env: 'EARTH_ONE_LIBRARY_GUTENDEX_ENABLED', website: 'https://gutendex.com', api: 'https://gutendex.com/books/' },
  unpaywall: { env: 'EARTH_ONE_LIBRARY_UNPAYWALL_ENABLED', website: 'https://unpaywall.org', api: 'https://api.unpaywall.org/v2/' },
  planetebook: { env: 'EARTH_ONE_LIBRARY_PLANETEBOOK_ENABLED', website: 'https://www.planetebook.com', api: 'https://www.planetebook.com/wp-json/wp/v2/posts' },
  kanripo: { env: 'EARTH_ONE_LIBRARY_KANRIPO_ENABLED', website: 'https://www.kanripo.org', api: 'https://api.github.com/repos/kanripo/' },
  openiti: { env: 'EARTH_ONE_LIBRARY_OPENITI_ENABLED', website: 'https://kitab-project.org/explore', api: 'https://kitab-metadata-api.azurewebsites.net/' },
  asfar: { env: 'EARTH_ONE_LIBRARY_ASFAR_ENABLED', website: 'https://huggingface.co/datasets/HeshamHaroon/asfar', api: 'https://datasets-server.huggingface.co/search' },
  ishamela: { env: 'EARTH_ONE_LIBRARY_ISHAMELA_ENABLED', website: 'https://www.ishamela.online', api: 'https://www.ishamela.online' }
};
const CACHE_TTL_MS = 60_000;
const MIN_REQUEST_INTERVAL_MS = 1_000;
const SOURCE_MIN_REQUEST_INTERVAL_MS: Partial<Record<LibrarySource, number>> = { arxiv: 3_000, shamela: 2_000, qurangallery: 1_500, aco: 1_500, waqfeya: 2_000, openiti: 1_500, asfar: 2_000, alwaraq: 2_000, islamweb: 2_000, noorbook: 2_000, qdl: 2_000, qaf: 1_500, semanticscholar: 1_500, core: 1_500, hindawi: 2_000, turath: 1_500, islamhouse: 1_500, standardebooks: 2_000 };
const cache = new Map<string, { expiresAt: number; value: string }>();
const LIBRARY_CACHE_MAX = 200;
const LIBRARY_CACHE_MAX_VALUE_CHARS = 256 * 1024;
// 每小时检查 2026-11-30 稳定性深查：此缓存键为含用户参数的完整 URL、值为整段
// 上游响应文本，此前无条数上限、无单值上限、过期只懒比对不删除，是全仓内存
// 风险最高的一处。补条数上限（超限淘汰最旧条目，Map 按插入序）+ 超大响应不缓存。
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (!map.has(key) && map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}
const lastRequestBySource = new Map<string, number>();
const requestQueueBySource = new Map<string, Promise<void>>();

const ok = <T>(data: T): ConnectorResponse<T> => ({ status: 'ok', data });
const unsupported = <T = never>(reason: string): ConnectorResponse<T> => ({ status: 'unsupported', reason });
const failed = <T = never>(error: unknown): ConnectorResponse<T> => ({ status: 'error', reason: error instanceof Error ? error.message : 'Provider request failed' });
function propagateFailure<T>(response: ConnectorResponse<unknown>, fallback: string): ConnectorResponse<T> {
  if (response.status === 'unsupported') return unsupported<T>(response.reason || fallback);
  return failed<T>(response.reason || fallback);
}

function cap(value = 10): number {
  return Math.max(1, Math.min(25, Number.isFinite(value) ? Math.floor(value) : 10));
}

export function isLibraryConnectorEnabled(source: LibrarySource): boolean {
  const configured = process.env[SOURCE_CONFIG[source].env];
  if (source === 'googlebooks' && !process.env.GOOGLE_BOOKS_API_KEY?.trim()) return false;
  if (source === 'europeana' && !process.env.EUROPEANA_API_KEY?.trim()) return false;
  if (source === 'qaf' && !process.env.QAF_AI_API_KEY?.trim()) return false;
  return !configured || !['false', '0', 'off', 'no', 'disabled'].includes(configured.trim().toLowerCase());
}

function disabledSourceReason(source: LibrarySource): string {
  if (source === 'googlebooks' && !process.env.GOOGLE_BOOKS_API_KEY?.trim()) {
    return 'Requires a server-side GOOGLE_BOOKS_API_KEY; the connector stays disabled until configured.';
  }
  if (source === 'europeana' && !process.env.EUROPEANA_API_KEY?.trim()) {
    return 'Requires a server-side EUROPEANA_API_KEY; the connector stays disabled until configured.';
  }
  if (source === 'qaf' && !process.env.QAF_AI_API_KEY?.trim()) {
    return 'Requires a server-side QAF_AI_API_KEY; the connector stays disabled until configured.';
  }
  return 'Disabled by environment configuration.';
}

function userAgent(): string {
  const email = process.env.EARTH_ONE_LIBRARY_CONTACT_EMAIL?.trim();
  return `EARTH-ONE-Library/1.0${email ? ` (contact: ${email})` : ''}`;
}

async function requestText(source: LibrarySource, url: string, timeoutMs = 10_000, cacheKey = url, extraHeaders?: Record<string, string>): Promise<string> {
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const queueKey = source === 'pmc' || source === 'pubmed' ? 'ncbi-eutils' : source;
  const previous = requestQueueBySource.get(queueKey) || Promise.resolve();
  let releaseQueue!: () => void;
  const queueTurn = new Promise<void>(resolve => { releaseQueue = resolve; });
  const queued = previous.catch(() => undefined).then(() => queueTurn);
  requestQueueBySource.set(queueKey, queued);
  await previous.catch(() => undefined);
  try {
    const freshCache = cache.get(cacheKey);
    if (freshCache && freshCache.expiresAt > Date.now()) return freshCache.value;
    const lastRequest = lastRequestBySource.get(queueKey) || 0;
    const minInterval = SOURCE_MIN_REQUEST_INTERVAL_MS[source] || MIN_REQUEST_INTERVAL_MS;
    const delay = Math.max(0, minInterval - (Date.now() - lastRequest));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      lastRequestBySource.set(queueKey, Date.now());
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json, application/atom+xml, application/xml, text/plain',
          'User-Agent': userAgent(),
          // Optional provider credentials (e.g. Semantic Scholar x-api-key,
          // CORE/OpenAlex Bearer) travel in headers only: never in the URL
          // and never in the shared cache key.
          ...(extraHeaders || {})
        }
      });
      if (!response.ok) throw new Error(`${SOURCE_NAMES[source]} returned HTTP ${response.status}`);
      const value = await response.text();
      let cacheSafeValue = value;
      // Europeana may echo the wskey in its JSON response's `apikey` field.
      // Never retain or return that credential in the shared response cache.
      if (source === 'europeana') {
        try {
          const payload = JSON.parse(value);
          if (payload && typeof payload === 'object') delete payload.apikey;
          cacheSafeValue = JSON.stringify(payload);
        } catch {
          cacheSafeValue = value.replace(/("apikey"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2');
        }
      }
      if (cacheSafeValue.length <= LIBRARY_CACHE_MAX_VALUE_CHARS) {
        setBoundedCache(cache, cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: cacheSafeValue }, LIBRARY_CACHE_MAX);
      }
      return cacheSafeValue;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    releaseQueue();
    if (requestQueueBySource.get(queueKey) === queued) requestQueueBySource.delete(queueKey);
  }
}

let nextMcpRequestId = 1;

/**
 * Call Shamela's documented, public, read-only MCP search without caching its
 * response: search payloads may contain book text, which this connector must
 * never retain or return to the client.
 */
async function callShamelaSearch(query: string): Promise<Record<string, any>> {
  const queueKey = 'shamela';
  const previous = requestQueueBySource.get(queueKey) || Promise.resolve();
  let releaseQueue!: () => void;
  const queueTurn = new Promise<void>(resolve => { releaseQueue = resolve; });
  const queued = previous.catch(() => undefined).then(() => queueTurn);
  requestQueueBySource.set(queueKey, queued);
  await previous.catch(() => undefined);
  try {
    const lastRequest = lastRequestBySource.get(queueKey) || 0;
    const delay = Math.max(0, (SOURCE_MIN_REQUEST_INTERVAL_MS.shamela || MIN_REQUEST_INTERVAL_MS) - (Date.now() - lastRequest));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      lastRequestBySource.set(queueKey, Date.now());
      const response = await fetch(SOURCE_CONFIG.shamela.api, {
        method: 'POST',
        signal: controller.signal,
        headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', 'User-Agent': userAgent() },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextMcpRequestId++,
          method: 'tools/call',
          params: { name: 'shamela_find', arguments: { keywords: [query], difficulty: 'easy' } }
        })
      });
      if (!response.ok) throw new Error(`Shamela returned HTTP ${response.status}`);
      const raw = await response.text();
      const eventData = raw.split(/\r?\n/).filter(line => line.startsWith('data: ')).at(-1)?.slice(6);
      let envelope: any;
      try { envelope = JSON.parse(eventData || raw); }
      catch { throw new Error('Shamela MCP returned an unreadable search response.'); }
      if (envelope?.error || envelope?.result?.isError) throw new Error('Shamela MCP search request failed.');
      const result = envelope?.result;
      if (result?.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
      const text = Array.isArray(result?.content) ? result.content.find((item: any) => item?.type === 'text')?.text : undefined;
      if (typeof text === 'string') {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object') return parsed;
        } catch { /* Discard provider text; never expose it to the client. */ }
      }
      throw new Error('Shamela MCP returned an unsupported search response.');
    } finally {
      clearTimeout(timer);
    }
  } finally {
    releaseQueue();
    if (requestQueueBySource.get(queueKey) === queued) requestQueueBySource.delete(queueKey);
  }
}

function containsArabicScript(value: string): boolean {
  return /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u.test(value);
}

function baseRecord(source: LibrarySource, record: Partial<ExternalLibraryRecord> & Pick<ExternalLibraryRecord, 'id' | 'externalId' | 'title' | 'sourceUrl' | 'rights'>): ExternalLibraryRecord {
  const rightsNote = record.rightsNote || record.rightsStatement || 'Rights have not been independently confirmed.';
  return {
    source,
    sourceName: SOURCE_NAMES[source],
    officialUrl: record.sourceUrl,
    author: 'Unknown Author',
    language: 'und',
    description: '',
    rightsClassification: record.rights,
    rightsNote,
    availability: record.rights === RightsCategory.UNKNOWN ? 'official-source-only' : 'check-provider-record',
    canImport: record.rights === RightsCategory.PUBLIC_DOMAIN || record.rights === RightsCategory.OPEN_LICENSE,
    ...record
  };
}

function enabledSourceInformation(source: LibrarySource, policies: string[], authentication: SourceInformation['authentication'] = 'none'): ConnectorResponse<SourceInformation> {
  const config = SOURCE_CONFIG[source];
  return ok({
    source,
    name: SOURCE_NAMES[source],
    websiteUrl: config.website,
    apiUrl: config.api,
    enabled: isLibraryConnectorEnabled(source),
    authentication,
    policies
  });
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function xmlText(markup: string, tag: string): string | undefined {
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = markup.match(new RegExp(`<${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`, 'i'));
  if (!match) return undefined;
  return decodeXml(match[1].replace(/<[^>]+>/g, '').trim());
}

function xmlTextByLocalName(markup: string, localName: string): string | undefined {
  const escapedTag = localName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = markup.match(new RegExp(`<(?:(?:[A-Za-z0-9_.-]+):)?${escapedTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[A-Za-z0-9_.-]+):)?${escapedTag}>`, 'i'));
  if (!match) return undefined;
  return decodeXml(match[1].replace(/<[^>]+>/g, '').trim());
}

function attr(markup: string, name: string): string | undefined {
  const match = markup.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));
  return match ? decodeXml(match[1]) : undefined;
}

function gutenbergBookId(locator: BookLocator): string | undefined {
  const candidate = locator.id || locator.identifier || locator.record?.externalId || '';
  const match = candidate.match(/^(?:gutenberg_)?(\d{1,8})$/);
  return match?.[1];
}

function trustedGutenbergUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw, 'https://www.gutenberg.org');
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    if (!(url.hostname === 'gutenberg.org' || url.hostname.endsWith('.gutenberg.org'))) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function parseGutenbergEntries(feed: string): ExternalLibraryRecord[] {
  const entries = [...feed.matchAll(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi)];
  const records: ExternalLibraryRecord[] = [];
  for (const match of entries) {
    const entry = match[0];
    const entryId = xmlText(entry, 'id') || '';
    const id = entryId.match(/(?:\/ebooks\/|urn:gutenberg:)(\d+)/i)?.[1] ||
      entry.match(/(?:https?:\/\/[^<"']+)?\/ebooks\/(\d+)/i)?.[1] ||
      entry.match(/urn:gutenberg:(\d+)(?::\d+)?/i)?.[1];
    if (!id) continue;

    const links = [...entry.matchAll(/<link\b[^>]*>/gi)].map(link => {
      const rawHref = attr(link[0], 'href');
      return { url: trustedGutenbergUrl(rawHref), type: (attr(link[0], 'type') || '').toLowerCase(), rel: (attr(link[0], 'rel') || '').toLowerCase() };
    }).filter(link => !!link.url);
    const textUrl =
      links.find(link => /text\/plain/.test(link.type) || /\.txt(?:$|\?)/i.test(link.url!))?.url ||
      (id ? `https://www.gutenberg.org/ebooks/${id}.txt.utf-8` : undefined);
    const epubUrl =
      links.find(link => /epub/.test(link.type) || /\.epub(?:$|[.?])/i.test(link.url!))?.url ||
      (id ? `https://www.gutenberg.org/ebooks/${id}.epub3.images` : undefined);
    const officialUrl = `https://www.gutenberg.org/ebooks/${id}`;
    const title = xmlText(entry, 'title') || 'Untitled';
    const authorMatch = entry.match(/<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/i);
    const author = authorMatch ? xmlText(authorMatch[1], 'name') : undefined;
    records.push(baseRecord('gutenberg', {
      id: `gutenberg_${id}`,
      externalId: id,
      title,
      author: author || 'Unknown Author',
      language: xmlTextByLocalName(entry, 'language') || 'und',
      sourceUrl: officialUrl,
      textUrl,
      epubUrl,
      downloadLinks: [textUrl, epubUrl].filter((link): link is string => !!link),
      rights: RightsCategory.PUBLIC_DOMAIN,
      rightsNote: 'Project Gutenberg states public-domain status for its U.S. source/jurisdiction; verify local law before reuse.',
      availability: textUrl || epubUrl ? 'provider-download' : 'official-source-only',
      canImport: !!(textUrl || epubUrl)
    }));
  }
  return records;
}

function validIaIdentifier(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,149}$/.test(value);
}

function iaRights(record: Record<string, unknown>): RightsCategory {
  const isTrueFlag = (value: unknown) => value === true || value === 1 || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
  const restricted = isTrueFlag(record.restricted) || isTrueFlag(record['access-restricted-item']);
  if (restricted) return RightsCategory.UNKNOWN;

  const licenseUrl = String(record.licenseurl || '').toLowerCase();
  const rightsText = String(record.rights || '').toLowerCase();
  const statement = `${licenseUrl} ${rightsText}`;
  const hasPublicDomain = /publicdomain\/(?:mark|zero)|public domain|no known copyright restrictions|\bcc0\b/.test(statement);
  const hasOpenLicense = /creativecommons\.org\/licenses\/(?:by|by-sa|by-nc|by-nd)|\bcc\s*by(?:-sa|-nc|-nd)?\s*\d|\bmit license\b|\bgpl(?:-\d)?\b/.test(statement);
  const hasOpenAccess = /\bopen access\b/.test(statement);
  const hasRestriction = /all rights reserved|in copyright|copyrighted|rightsstatements\.org\/vocab\/(?:inc|noc)/.test(statement);
  if (hasRestriction && (hasPublicDomain || hasOpenLicense || hasOpenAccess)) return RightsCategory.UNKNOWN;
  if (hasPublicDomain && hasOpenLicense) return RightsCategory.UNKNOWN;
  if (hasPublicDomain) return RightsCategory.PUBLIC_DOMAIN;
  if (hasOpenLicense) return RightsCategory.OPEN_LICENSE;
  if (hasOpenAccess) return RightsCategory.OPEN_ACCESS;
  if (hasRestriction) return RightsCategory.COPYRIGHT_RESTRICTED;
  return RightsCategory.UNKNOWN;
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value) return [value];
  return [];
}

function rightsPermitLocalCopy(rights: RightsCategory): boolean {
  return rights === RightsCategory.PUBLIC_DOMAIN || rights === RightsCategory.OPEN_LICENSE;
}

function openLibraryEditionAccess(access: unknown): RightsCategory {
  const value = typeof access === 'string' ? access.trim().toLowerCase() : '';
  if (value === 'public') return RightsCategory.OPEN_ACCESS;
  if (value === 'borrowable') return RightsCategory.BORROWABLE;
  return RightsCategory.UNKNOWN;
}

export class OpenLibraryConnector implements LibraryConnector {
  readonly source = 'openlibrary' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const fields = 'key,title,author_name,first_publish_year,cover_i,language,edition_key,editions,editions.key,editions.title,editions.ebook_access,editions.language,editions.isbn,editions.publisher,editions.publish_date,isbn';
      const params = new URLSearchParams({ q: query.trim(), limit: String(cap(limit)), fields });
      const response = JSON.parse(await requestText(this.source, `https://openlibrary.org/search.json?${params.toString()}`));
      return ok((response.docs || []).slice(0, cap(limit)).filter((doc: any) => typeof doc.key === 'string' && /^\/works\/OL\d+W$/.test(doc.key)).map((doc: any) => {
        const edition = doc.editions?.docs?.[0] || {};
        const rights = openLibraryEditionAccess(edition.ebook_access);
        return baseRecord(this.source, {
          id: `openlibrary:${doc.key}`,
          externalId: doc.key,
          title: doc.title || 'Untitled',
          author: doc.author_name?.[0] || 'Unknown Author',
          authors: doc.author_name || [],
          language: doc.language?.[0] || 'und',
          year: doc.first_publish_year ? String(doc.first_publish_year) : undefined,
          publisher: edition.publisher?.[0],
          isbn: doc.isbn || edition.isbn || [],
          coverImage: doc.cover_i ? `https://covers.openlibrary.org/b/id/${encodeURIComponent(String(doc.cover_i))}-M.jpg` : undefined,
          sourceUrl: `https://openlibrary.org${doc.key}`,
          description: 'Open Library bibliographic record. Reading or borrowing availability and reuse rights must be checked on the provider page.',
          rights,
          rightsNote: rights === RightsCategory.BORROWABLE
            ? 'Open Library reports this edition as borrowable on its service. Borrowing is subject to provider eligibility and limits; this is not a reuse license and no local copy is enabled.'
            : rights === RightsCategory.OPEN_ACCESS
              ? 'Open Library reports this edition as publicly readable on its service. This access signal is not a reuse license; no local copy is enabled.'
              : 'Open Library record or ebook_access does not establish public-domain status or redistribution rights.',
          availability: rights === RightsCategory.BORROWABLE ? 'provider-borrowable'
            : rights === RightsCategory.OPEN_ACCESS ? 'provider-full-view' : 'official-source-only',
          canImport: false,
          metadata: { edition_key: doc.edition_key, edition_title: edition.title, publisher: edition.publisher, publish_date: edition.publish_date, ebook_access: edition.ebook_access }
        });
      }));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.id || locator.record?.externalId;
    let recordPath: string;
    if (rawId && /^\/(?:works\/OL\d+W|books\/OL\d+M)$/.test(rawId)) recordPath = rawId;
    else if (locator.isbn && /^[0-9Xx-]{10,20}$/.test(locator.isbn)) recordPath = `/isbn/${encodeURIComponent(locator.isbn)}`;
    else return failed(new Error('Open Library requires a valid work/edition ID or ISBN'));
    try {
      const json = JSON.parse(await requestText(this.source, `https://openlibrary.org${recordPath}.json`));
      return ok(baseRecord(this.source, {
        id: `openlibrary:${recordPath}`,
        externalId: recordPath,
        title: json.title || 'Untitled',
        author: json.by_statement || 'Unknown Author',
        sourceUrl: `https://openlibrary.org${recordPath}`,
        rights: RightsCategory.UNKNOWN,
        rightsNote: 'No explicit reuse license was supplied; use the official provider page for access information.',
        availability: 'official-source-only',
        canImport: false,
        metadata: json
      }));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(_locator: BookLocator) { return unsupported('Open Library metadata does not establish borrowability or redistribution rights.'); }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Open Library discovery metadata does not grant local full-text access.'); }
  async getDownloadLinks(_locator: BookLocator) { return unsupported<string[]>('Open Library ebook access is not itself a redistribution license.'); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Search API and Work/Edition JSON are used.', 'ebook_access is not treated as a copyright or redistribution license.']);
  }
}

const GOOGLE_BOOKS_FIELDS = 'items(id,volumeInfo(title,authors,publisher,publishedDate,description,industryIdentifiers,language,imageLinks,previewLink,infoLink,canonicalVolumeLink,categories),accessInfo(country,viewability,accessViewStatus,publicDomain,webReaderLink,epub,pdf,downloadAccess))';

function googleBooksId(locator: BookLocator): string | undefined {
  const candidate = locator.id || locator.identifier || locator.record?.externalId || '';
  return /^[A-Za-z0-9_-]{1,128}$/.test(candidate) ? candidate : undefined;
}

function trustedGoogleBooksUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    const url = new URL(raw);
    const hostAllowed = url.hostname === 'books.google.com' || url.hostname === 'books.googleusercontent.com' || url.hostname.endsWith('.books.googleusercontent.com');
    if (!hostAllowed || url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return undefined;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return undefined;
  }
}

function googleBooksRights(access: any): RightsCategory {
  if (access?.publicDomain === true) return RightsCategory.PUBLIC_DOMAIN;
  if (access?.viewability === 'PARTIAL') return RightsCategory.PREVIEW_ONLY;
  if (access?.viewability === 'NO_PAGES') return RightsCategory.METADATA_ONLY;
  return RightsCategory.UNKNOWN;
}

function googleBooksDownloadLinks(access: any): string[] {
  if (access?.publicDomain !== true || access?.downloadAccess?.restricted !== false) return [];
  return ['epub', 'pdf'].flatMap(format => {
    const item = access?.[format];
    if (item?.isAvailable !== true) return [];
    const link = trustedGoogleBooksUrl(item.downloadLink);
    return link ? [link] : [];
  });
}

function mapGoogleBooksVolume(volume: any): ExternalLibraryRecord | undefined {
  const id = typeof volume?.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(volume.id) ? volume.id : undefined;
  if (!id) return undefined;
  const info = volume.volumeInfo || {};
  const access = volume.accessInfo || {};
  const rights = googleBooksRights(access);
  const authors = textList(info.authors);
  const isbn = (Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [])
    .filter((identifier: any) => identifier?.type === 'ISBN_10' || identifier?.type === 'ISBN_13')
    .map((identifier: any) => String(identifier.identifier || '').trim())
    .filter(Boolean);
  const coverImage = trustedGoogleBooksUrl(info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail);
  const previewUrl = trustedGoogleBooksUrl(info.previewLink) || trustedGoogleBooksUrl(access.webReaderLink);
  const sourceUrl = trustedGoogleBooksUrl(info.canonicalVolumeLink) || trustedGoogleBooksUrl(info.infoLink) || `https://books.google.com/books?id=${encodeURIComponent(id)}`;
  const downloadLinks = googleBooksDownloadLinks(access);
  // Public-domain volumes expose separate official PDF/EPUB download links.
  const pdDownloadAllowed = access?.publicDomain === true && access?.downloadAccess?.restricted === false;
  const pdfUrl = pdDownloadAllowed && access?.pdf?.isAvailable === true ? trustedGoogleBooksUrl(access.pdf.downloadLink) : undefined;
  const epubUrl = pdDownloadAllowed && access?.epub?.isAvailable === true ? trustedGoogleBooksUrl(access.epub.downloadLink) : undefined;
  const year = typeof info.publishedDate === 'string' ? info.publishedDate.match(/^\d{4}/)?.[0] : undefined;
  const country = typeof access.country === 'string' && /^[A-Za-z]{2}$/.test(access.country) ? access.country.toUpperCase() : undefined;
  const rightsNote = rights === RightsCategory.PUBLIC_DOMAIN
    ? `Google Books reports public-domain status${country ? ` for ${country}` : ' for the returned access region'} with an official download link; status varies by jurisdiction. In-site import keeps a personal reading copy of the official public-domain PDF.`
    : 'Google Books viewability describes access on its service, not a reuse license. Follow the official preview/reader restrictions; local import is not permitted.';
  const availability = downloadLinks.length ? 'provider-download' : access.viewability === 'ALL_PAGES'
    ? 'provider-full-view'
    : access.viewability === 'PARTIAL' ? 'provider-preview'
      : access.viewability === 'NO_PAGES' ? 'metadata-only' : 'access-unknown';
  return baseRecord('googlebooks', {
    id: `googlebooks:${id}`,
    externalId: id,
    title: typeof info.title === 'string' && info.title.trim() ? info.title.trim() : 'Untitled',
    author: authors[0] || 'Unknown Author',
    authors,
    language: typeof info.language === 'string' && info.language ? info.language : 'und',
    year,
    publisher: typeof info.publisher === 'string' ? info.publisher : undefined,
    isbn,
    description: typeof info.description === 'string' ? info.description.slice(0, 3000) : '',
    coverImage,
    sourceUrl,
    pdfUrl,
    epubUrl,
    rights,
    rightsNote,
    availability,
    canImport: !!pdfUrl,
    downloadLinks,
    metadata: {
      country,
      viewability: typeof access.viewability === 'string' ? access.viewability : 'UNKNOWN',
      accessViewStatus: typeof access.accessViewStatus === 'string' ? access.accessViewStatus : 'UNKNOWN',
      publicDomain: access.publicDomain === true,
      previewUrl,
      categories: textList(info.categories)
    }
  });
}

export class GoogleBooksConnector implements LibraryConnector {
  readonly source = 'googlebooks' as const;

  private apiKey(): string | undefined {
    return process.env.GOOGLE_BOOKS_API_KEY?.trim() || undefined;
  }

  private async requestVolume(url: URL): Promise<any> {
    const key = this.apiKey();
    if (!key) throw new Error('Google Books requires a server-side GOOGLE_BOOKS_API_KEY.');
    url.searchParams.set('key', key);
    const cacheUrl = new URL(url);
    cacheUrl.searchParams.delete('key');
    return JSON.parse(await requestText(this.source, url.toString(), 10_000, cacheUrl.toString()));
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    if (!this.apiKey()) return failed(new Error('Google Books requires a server-side GOOGLE_BOOKS_API_KEY.'));
    try {
      const normalized = query.trim().replace(/[\s-]/g, '');
      const searchQuery = /^\d{9}[\dXx]$|^\d{13}$/.test(normalized)
        ? `isbn:${normalized}`
        : query.trim().replace(/^author\s*:/i, 'inauthor:');
      const url = new URL(SOURCE_CONFIG[this.source].api);
      url.searchParams.set('q', searchQuery);
      url.searchParams.set('maxResults', String(cap(limit)));
      url.searchParams.set('startIndex', '0');
      url.searchParams.set('printType', 'books');
      url.searchParams.set('fields', GOOGLE_BOOKS_FIELDS);
      const response = await this.requestVolume(url);
      return ok((Array.isArray(response.items) ? response.items : []).slice(0, cap(limit))
        .map(mapGoogleBooksVolume).filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    if (!this.apiKey()) return failed(new Error('Google Books requires a server-side GOOGLE_BOOKS_API_KEY.'));
    const id = googleBooksId(locator);
    if (!id && locator.isbn && /^[0-9Xx -]{10,20}$/.test(locator.isbn)) {
      const result = await this.search(locator.isbn, 1);
      if (result.status !== 'ok') return propagateFailure<ExternalLibraryRecord>(result, 'Google Books ISBN lookup failed.');
      const match = result.data?.[0];
      return match ? ok(match) : failed(new Error('Google Books ISBN record was not found.'));
    }
    if (!id) return failed(new Error('Google Books requires a valid volume ID or ISBN.'));
    try {
      const url = new URL(`${SOURCE_CONFIG[this.source].api}/${encodeURIComponent(id)}`);
      url.searchParams.set('fields', GOOGLE_BOOKS_FIELDS.replace(/^items\(/, '').replace(/\)$/, ''));
      const response = await this.requestVolume(url);
      const record = mapGoogleBooksVolume(response);
      return record ? ok(record) : failed(new Error('Google Books volume response did not include a valid volume ID.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }

  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<unknown>(record, 'Could not verify the Google Books volume.');
    const metadata = record.data.metadata || {};
    return ok({
      country: metadata.country,
      viewability: metadata.viewability,
      accessViewStatus: metadata.accessViewStatus,
      publicDomain: metadata.publicDomain,
      previewUrl: metadata.previewUrl,
      downloadAvailable: (record.data.downloadLinks || []).length > 0,
      downloadFormats: (record.data.downloadLinks || []).map(url => {
        try { return new URL(url).searchParams.get('format')?.toUpperCase() || 'UNKNOWN'; } catch { return 'UNKNOWN'; }
      })
    });
  }

  async getFullText(_locator: BookLocator) {
    return unsupported<FullText>('Google Books text must remain in the official preview/reader; full text is not copied into EARTH ONE.');
  }

  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<string[]>(record, 'Could not verify Google Books download access.');
    if (record.data.rights !== RightsCategory.PUBLIC_DOMAIN) return unsupported<string[]>('Google Books did not report public-domain status for this access region.');
    return ok(record.data.downloadLinks || []);
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official Google Books Volumes API; searches and ISBN queries run server-side.',
      'Requires GOOGLE_BOOKS_API_KEY in server environment; never expose the key to the browser.',
      'Viewability and public-domain status are country-specific. Only public-domain volumes with an official PDF download link can be imported as a personal in-site PDF copy; previews are never copied.'
    ], 'api-key');
  }
}

function europeanaTextList(value: unknown, depth = 0): string[] {
  if (depth > 5 || value == null) return [];
  if (typeof value === 'string') return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(item => europeanaTextList(item, depth + 1));
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const preferred = ['def', 'en', 'value', '@value'].filter(key => key in object);
    return (preferred.length ? preferred : Object.keys(object)).flatMap(key => europeanaTextList(object[key], depth + 1));
  }
  return [];
}

function europeanaFieldValues(item: any, ...fields: string[]): string[] {
  const containers = [
    item,
    ...(Array.isArray(item?.aggregations) ? item.aggregations : []),
    ...(Array.isArray(item?.proxies) ? item.proxies : [])
  ];
  return [...new Set(containers.flatMap(container => fields.flatMap(field => europeanaTextList(container?.[field]))))];
}

function normalizeEuropeanaRightsUri(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    return `${url.hostname.toLowerCase()}${url.pathname.toLowerCase().replace(/\/+$/, '')}`;
  } catch {
    return undefined;
  }
}

function classifyEuropeanaRights(statements: string[]): RightsCategory {
  const unique = [...new Set(statements.map(normalizeEuropeanaRightsUri).filter((uri): uri is string => !!uri))];
  if (unique.length !== 1) return RightsCategory.UNKNOWN;
  const statement = unique[0];
  if (/creativecommons\.org\/publicdomain\/(?:mark|zero)\/1\.0$/.test(statement)) return RightsCategory.PUBLIC_DOMAIN;
  if (/creativecommons\.org\/licenses\/(?:by|by-sa|by-nd|by-nc|by-nc-sa|by-nc-nd)\/\d+(?:\.\d+)?(?:\/[a-z-]+)?$/.test(statement)) {
    return RightsCategory.OPEN_LICENSE;
  }
  if (/rightsstatements\.org\/vocab\/(?:noc-nc|noc-oklr|inc|inc-edu|inc-ow-eu)\/1\.0$/.test(statement)) {
    return RightsCategory.COPYRIGHT_RESTRICTED;
  }
  return RightsCategory.UNKNOWN;
}

function trustedEuropeanaRightsUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    const host = url.hostname.toLowerCase();
    if (host !== 'creativecommons.org' && host !== 'rightsstatements.org') return undefined;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return undefined;
  }
}

function europeanaAllowsThumbnail(statements: string[]): boolean {
  const normalized = statements.map(normalizeEuropeanaRightsUri).filter((uri): uri is string => !!uri);
  if (normalized.length !== 1) return false;
  return /creativecommons\.org\/publicdomain\/(?:mark|zero)\/1\.0$/.test(normalized[0]) ||
    /creativecommons\.org\/licenses\/by(?:-sa)?\/\d+(?:\.\d+)?(?:\/[a-z-]+)?$/.test(normalized[0]);
}

function trustedEuropeanaThumbnail(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    if (url.hostname !== 'europeana.eu' && !url.hostname.endsWith('.europeana.eu')) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function validEuropeanaRecordId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let candidate = raw.trim().replace(/^europeana:/i, '');
  if (/^https?:\/\/data\.europeana\.eu\/item\//i.test(candidate)) {
    try { candidate = new URL(candidate).pathname.replace(/^\/item/, ''); } catch { return undefined; }
  }
  const match = candidate.match(/^\/([A-Za-z0-9._~-]{1,80})\/([A-Za-z0-9._~:+@%-]{1,240})$/);
  if (!match || match[1] === '.' || match[1] === '..' || match[2] === '.' || match[2] === '..' || /%(?:2f|5c)/i.test(match[2])) return undefined;
  return `/${match[1]}/${match[2]}`;
}

function europeanaApiPathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%25([0-9a-f]{2})/gi, '%$1');
}

function mapEuropeanaItem(item: any): ExternalLibraryRecord | undefined {
  const recordId = validEuropeanaRecordId(typeof item?.id === 'string' ? item.id : typeof item?.about === 'string' ? item.about : undefined);
  if (!recordId) return undefined;

  const rightsStatements = europeanaFieldValues(item, 'edmRights', 'rights');
  const rights = classifyEuropeanaRights(rightsStatements);
  const title = europeanaFieldValues(item, 'title', 'dcTitle')[0] || 'Untitled cultural heritage item';
  const authors = europeanaFieldValues(item, 'dcCreator', 'creator', 'dcContributor');
  const description = europeanaFieldValues(item, 'dcDescription', 'description')[0] || '';
  const rawYear = europeanaFieldValues(item, 'year', 'dcDate')[0] || '';
  const year = rawYear.match(/(?:^|[^\d])(\d{4})(?:[^\d]|$)/)?.[1];
  const rawLanguage = europeanaFieldValues(item, 'language', 'dcLanguage')[0] || 'und';
  const rawPreview = europeanaFieldValues(item, 'edmPreview')[0];
  const coverImage = europeanaAllowsThumbnail(rightsStatements) ? trustedEuropeanaThumbnail(rawPreview) : undefined;
  const sourceUrl = `https://www.europeana.eu/item${recordId}`;
  const statement = rightsStatements[0];
  const licenseUrl = trustedEuropeanaRightsUrl(statement);
  const rightsNote = rights === RightsCategory.PUBLIC_DOMAIN
    ? 'Europeana marks this digital object as public domain. The statement applies to the provider’s object, not only its metadata; verify the source page and local law. Local import and downloads remain disabled.'
    : rights === RightsCategory.OPEN_LICENSE
      ? `Europeana reports an item-level open license${statement ? ` (${statement})` : ''}; attribution, non-commercial, share-alike or no-derivatives conditions may apply. Local import and downloads remain disabled.`
      : rights === RightsCategory.COPYRIGHT_RESTRICTED
        ? `Europeana reports a rights statement with reuse restrictions${statement ? ` (${statement})` : ''}. Follow the contributing institution’s terms; only the official record link is provided.`
        : 'No single recognized item-level reuse statement was confirmed. Europeana metadata is CC0, but that does not license this digital object; use the official record and provider page.';
  const identifiers = europeanaFieldValues(item, 'identifier', 'dcIdentifier');
  const isbn = europeanaTextList(item?.isbn).map(value => value.replace(/[^0-9Xx]/g, '').toUpperCase()).filter(value => value.length === 10 || value.length === 13);
  const doi = europeanaTextList(item?.doi).find(value => /^10\.\d{4,9}\//i.test(value));
  const providerUrl = europeanaFieldValues(item, 'edmIsShownAt')[0];
  const normalizedProviderUrl = (() => {
    if (!providerUrl) return undefined;
    try {
      const url = new URL(providerUrl);
      return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined;
    } catch { return undefined; }
  })();
  const providers = europeanaFieldValues(item, 'dataProvider', 'provider');
  const resourceType = europeanaFieldValues(item, 'type')[0] || 'Cultural heritage';

  return baseRecord('europeana', {
    id: `europeana:${recordId}`,
    externalId: recordId,
    title,
    author: authors[0] || 'Unknown Creator',
    authors,
    language: rawLanguage,
    year,
    isbn: [...new Set(isbn)],
    doi,
    identifier: identifiers[0],
    description: description.slice(0, 3000),
    coverImage,
    sourceUrl,
    rights,
    rightsStatement: statement,
    licenseUrl,
    rightsNote,
    availability: coverImage ? 'licensed-thumbnail-and-official-source' : 'official-source-only',
    canImport: false,
    downloadLinks: [],
    metadata: {
      resourceType,
      provider: providers[0],
      providerUrl: normalizedProviderUrl,
      rightsStatements: rightsStatements.slice(0, 5),
      thumbnailAvailable: !!coverImage,
      fullText: 'unsupported',
      downloads: 'unsupported'
    }
  });
}

export class EuropeanaConnector implements LibraryConnector {
  readonly source = 'europeana' as const;

  private apiKey(): string | undefined {
    return process.env.EUROPEANA_API_KEY?.trim() || undefined;
  }

  private async requestJson(url: URL): Promise<any> {
    const key = this.apiKey();
    if (!key) throw new Error('Europeana requires a server-side EUROPEANA_API_KEY.');
    url.searchParams.set('wskey', key);
    const cacheUrl = new URL(url);
    cacheUrl.searchParams.delete('wskey');
    const response = JSON.parse(await requestText(this.source, url.toString(), 10_000, cacheUrl.toString()));
    if (!response || response.success !== true) throw new Error('Europeana API did not confirm a successful request.');
    return response;
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    if (!this.apiKey()) return failed(new Error('Europeana requires a server-side EUROPEANA_API_KEY.'));
    try {
      const url = new URL(SOURCE_CONFIG[this.source].api);
      const authorSearch = query.trim().match(/^author\s*:\s*(.+)$/i);
      const searchTerm = authorSearch
        ? `proxy_dc_creator:"${authorSearch[1].replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
        : query.trim();
      url.searchParams.set('query', searchTerm);
      url.searchParams.set('rows', String(cap(limit)));
      const response = await this.requestJson(url);
      if (!Array.isArray(response.items)) throw new Error('Europeana search response did not contain an items array.');
      return ok(response.items.slice(0, cap(limit))
        .map(mapEuropeanaItem)
        .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    if (!this.apiKey()) return failed(new Error('Europeana requires a server-side EUROPEANA_API_KEY.'));
    const recordId = validEuropeanaRecordId(locator.record?.externalId || locator.identifier || locator.id);
    if (!recordId) return failed(new Error('Europeana requires a valid dataset/local record ID.'));
    try {
      const [dataset, localId] = recordId.slice(1).split('/');
      const endpoint = SOURCE_CONFIG[this.source].api.replace(/\/search\.json$/, '');
      const url = new URL(`${endpoint}/${europeanaApiPathSegment(dataset)}/${europeanaApiPathSegment(localId)}.json`);
      const response = await this.requestJson(url);
      const record = mapEuropeanaItem({ ...response.object, id: recordId });
      return record ? ok(record) : failed(new Error('Europeana record response did not contain a valid item.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }

  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<unknown>(record, 'Could not verify the Europeana record.');
    return ok({
      rights: record.data.rights,
      officialUrl: record.data.sourceUrl,
      thumbnailAvailable: !!record.data.coverImage,
      reading: 'official-provider-page-only',
      fullText: 'unsupported',
      downloads: 'unsupported'
    });
  }

  async getFullText(_locator: BookLocator) {
    return unsupported<FullText>('Europeana discovery does not establish lawful full-text access; open the official record and provider page.');
  }

  async getDownloadLinks(_locator: BookLocator) {
    return unsupported<string[]>('Europeana may expose media links with item-specific terms; direct downloads are not enabled by this connector.');
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official Europeana Search and Record APIs for cultural heritage metadata.',
      'Requires EUROPEANA_API_KEY on the server; the wskey is removed from the cache key and never returned to clients.',
      'Europeana metadata CC0 does not license the underlying digital object; rights are mapped from the item-level edm:rights statement.',
      'Only HTTPS Europeana thumbnails under CC0/Public Domain Mark or CC BY/CC BY-SA are displayed; full-text import and downloads stay disabled.'
    ], 'api-key');
  }
}

function normalizeAcademicDoi(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let value = raw.trim().replace(/^doi:\s*/i, '');
  value = value.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (!/^10\.\d{4,9}\//i.test(value) || /[\s?#]/.test(value)) return undefined;
  return value.toLowerCase();
}

function academicHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/** True when a provider license string/URL denotes a Creative Commons license. */
function isCcLicenseText(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  const text = value.trim().toLowerCase();
  return /creativecommons\.org\/(?:licenses|publicdomain)\//.test(text)
    || /^cc[\s-]?(?:by|0|zero)(?:[\s-](?:sa|nc|nd))*[\s-]?\d/.test(text)
    || /^cc[\s-]?by(?:[\s-](?:sa|nc|nd))*\b/.test(text)
    || text === 'cc0' || text === 'cc by';
}

function openAlexAuthHeaders(): Record<string, string> | undefined {
  const key = process.env.OPENALEX_API_KEY?.trim();
  return key ? { Authorization: `Bearer ${key}` } : undefined;
}

function mapOpenAlexWork(work: any): ExternalLibraryRecord | undefined {
  const rawId = typeof work?.id === 'string' ? work.id : '';
  const workId = rawId.match(/(?:^|\/)(W\d+)$/i)?.[1]?.toUpperCase();
  if (!workId) return undefined;
  const title = typeof work.title === 'string' && work.title.trim() ? work.title.trim() : 'Untitled academic work';
  const authors = Array.isArray(work.authorships)
    ? work.authorships.map((entry: any) => entry?.author?.display_name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const doi = normalizeAcademicDoi(work.doi || work.ids?.doi);
  const isOpenAccess = work.open_access?.is_oa === true;
  const location = work.best_oa_location || work.primary_location || {};
  const providerFullTextUrl = isOpenAccess
    ? academicHttpsUrl(location.landing_page_url || location.pdf_url || work.open_access?.oa_url)
    : undefined;
  // Official open-access PDF direct link, kept separate from the landing page
  // so the ingest PDF branch can download the provider's own OA copy.
  const pdfUrl = isOpenAccess ? academicHttpsUrl(location.pdf_url) : undefined;
  const hasCcLicense = isCcLicenseText(location.license);
  const journal = work.primary_location?.source?.display_name || work.best_oa_location?.source?.display_name;
  return baseRecord('openalex', {
    id: `openalex:${workId}`,
    externalId: workId,
    title,
    author: authors[0] || 'Unknown Author',
    authors,
    language: typeof work.language === 'string' && work.language ? work.language : 'und',
    year: work.publication_year ? String(work.publication_year) : undefined,
    doi,
    description: '',
    sourceUrl: `https://openalex.org/${workId}`,
    providerFullTextUrl,
    pdfUrl,
    rights: isOpenAccess ? (hasCcLicense ? RightsCategory.OPEN_LICENSE : RightsCategory.OPEN_ACCESS) : RightsCategory.METADATA_ONLY,
    licenseUrl: typeof location.license === 'string' && /^https:\/\//.test(location.license) ? location.license : undefined,
    rightsNote: isOpenAccess
      ? 'OpenAlex reports an open-access location with an official PDF link. The article-level license at the provider controls reuse; in-site import keeps a personal reading copy of the official open-access PDF.'
      : 'OpenAlex provides discovery metadata only for this result; article access and reuse rights must be checked at the official record.',
    availability: pdfUrl ? 'provider-download' : providerFullTextUrl ? 'provider-full-view' : isOpenAccess ? 'official-source-only' : 'metadata-only',
    canImport: !!pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { workType: work.type, journal, openAccess: isOpenAccess, oaStatus: work.open_access?.oa_status, license: location.license }
  });
}

function validOpenAlexWorkId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  const urlMatch = value.match(/^https?:\/\/(?:www\.)?openalex\.org\/(W\d+)$/i);
  const id = urlMatch?.[1] || value;
  return /^W\d+$/i.test(id) ? id.toUpperCase() : undefined;
}

function validOpenAlexEntityId(raw: string | undefined, prefix: 'A' | 'I'): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  const urlMatch = value.match(new RegExp(`^https?://(?:www\\.)?openalex\\.org/(${prefix}\\d+)$`, 'i'));
  const id = urlMatch?.[1] || value;
  return new RegExp(`^${prefix}\\d+$`, 'i').test(id) ? id.toUpperCase() : undefined;
}

function mapOpenAlexAuthor(author: any): ExternalLibraryRecord | undefined {
  const authorId = validOpenAlexEntityId(typeof author?.id === 'string' ? author.id : undefined, 'A');
  if (!authorId) return undefined;
  const name = typeof author.display_name === 'string' && author.display_name.trim() ? author.display_name.trim() : 'Unnamed OpenAlex author';
  const institutions = Array.isArray(author.last_known_institutions)
    ? author.last_known_institutions.map((item: any) => item?.display_name).filter((value: unknown): value is string => typeof value === 'string' && !!value.trim())
    : [];
  const orcid = academicHttpsUrl(author.orcid);
  const stats = [
    Number.isFinite(author.works_count) ? `${author.works_count} works` : undefined,
    Number.isFinite(author.cited_by_count) ? `${author.cited_by_count} citations` : undefined
  ].filter(Boolean);
  return baseRecord('openalex', {
    id: `openalex:${authorId}`,
    externalId: authorId,
    title: name,
    author: name,
    authors: [name],
    description: [stats.join(' · '), institutions.length ? `Affiliation: ${institutions.join(', ')}` : undefined, orcid ? `ORCID: ${orcid}` : undefined].filter(Boolean).join(' · '),
    sourceUrl: `https://openalex.org/${authorId}`,
    rights: RightsCategory.METADATA_ONLY,
    rightsNote: 'OpenAlex author profile metadata is provided for discovery only; it does not expose or authorize copying article full text.',
    availability: 'metadata-only',
    canImport: false,
    downloadLinks: [],
    metadata: {
      resourceType: 'author',
      worksCount: Number.isFinite(author.works_count) ? author.works_count : undefined,
      citedByCount: Number.isFinite(author.cited_by_count) ? author.cited_by_count : undefined,
      orcid,
      affiliations: institutions
    }
  });
}

function mapOpenAlexInstitution(institution: any): ExternalLibraryRecord | undefined {
  const institutionId = validOpenAlexEntityId(typeof institution?.id === 'string' ? institution.id : undefined, 'I');
  if (!institutionId) return undefined;
  const name = typeof institution.display_name === 'string' && institution.display_name.trim() ? institution.display_name.trim() : 'Unnamed OpenAlex institution';
  const countryCode = typeof institution.country_code === 'string' ? institution.country_code : undefined;
  const institutionType = typeof institution.type === 'string' ? institution.type : undefined;
  const stats = [
    Number.isFinite(institution.works_count) ? `${institution.works_count} works` : undefined,
    Number.isFinite(institution.cited_by_count) ? `${institution.cited_by_count} citations` : undefined
  ].filter(Boolean);
  return baseRecord('openalex', {
    id: `openalex:${institutionId}`,
    externalId: institutionId,
    title: name,
    author: [institutionType, countryCode].filter(Boolean).join(' · ') || 'Research institution',
    description: stats.join(' · '),
    sourceUrl: `https://openalex.org/${institutionId}`,
    rights: RightsCategory.METADATA_ONLY,
    rightsNote: 'OpenAlex institution profile metadata is provided for discovery only; it does not expose or authorize copying article full text.',
    availability: 'metadata-only',
    canImport: false,
    downloadLinks: [],
    metadata: {
      resourceType: 'institution',
      countryCode,
      institutionType,
      worksCount: Number.isFinite(institution.works_count) ? institution.works_count : undefined,
      citedByCount: Number.isFinite(institution.cited_by_count) ? institution.cited_by_count : undefined,
      homepageUrl: typeof institution.homepage_url === 'string' ? institution.homepage_url : undefined,
      ror: typeof institution.ror === 'string' ? institution.ror : undefined
    }
  });
}

export class OpenAlexConnector implements LibraryConnector {
  readonly source = 'openalex' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const prefixMatch = query.trim().match(/^(author|institution):\s*(.*)$/i);
      const entity = prefixMatch?.[1].toLowerCase();
      const term = prefixMatch ? prefixMatch[2].trim() : query.trim();
      if (prefixMatch && !term) return ok([]);
      const endpoint = entity === 'author' ? 'authors' : entity === 'institution' ? 'institutions' : 'works';
      const url = new URL(SOURCE_CONFIG[this.source].api);
      url.pathname = `/${endpoint}`;
      const doi = endpoint === 'works' ? normalizeAcademicDoi(term) : undefined;
      if (doi) url.searchParams.set('filter', `doi:https://doi.org/${doi}`);
      else url.searchParams.set('search', term);
      url.searchParams.set('per_page', String(cap(limit)));
      const fields = endpoint === 'authors'
        ? 'id,display_name,orcid,works_count,cited_by_count,last_known_institutions'
        : endpoint === 'institutions'
          ? 'id,display_name,country_code,type,works_count,cited_by_count,homepage_url,ror'
          : 'id,doi,title,publication_year,language,authorships,primary_location,best_oa_location,open_access,type,ids';
      url.searchParams.set('select', fields);
      const response = JSON.parse(await requestText(this.source, url.toString(), 10_000, url.toString(), openAlexAuthHeaders()));
      if (!Array.isArray(response.results)) throw new Error('OpenAlex response did not contain a results array.');
      return ok(response.results.slice(0, cap(limit))
        .map((record: any) => endpoint === 'authors' ? mapOpenAlexAuthor(record) : endpoint === 'institutions' ? mapOpenAlexInstitution(record) : mapOpenAlexWork(record))
        .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.identifier || locator.id;
    const workId = validOpenAlexWorkId(rawId);
    const authorId = validOpenAlexEntityId(rawId, 'A');
    const institutionId = validOpenAlexEntityId(rawId, 'I');
    const id = workId || authorId || institutionId;
    if (!id) return failed(new Error('OpenAlex requires a valid work (W), author (A), or institution (I) ID.'));
    try {
      const endpoint = authorId ? 'authors' : institutionId ? 'institutions' : 'works';
      const url = endpoint === 'works'
        ? `${SOURCE_CONFIG[this.source].api}/${id}`
        : `https://api.openalex.org/${endpoint}/${id}`;
      const response = JSON.parse(await requestText(this.source, url, 10_000, url, openAlexAuthHeaders()));
      const record = endpoint === 'authors' ? mapOpenAlexAuthor(response) : endpoint === 'institutions' ? mapOpenAlexInstitution(response) : mapOpenAlexWork(response);
      return record ? ok(record) : failed(new Error(`OpenAlex did not return a valid ${endpoint} record.`));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the OpenAlex work.');
    return ok({ rights: result.data.rights, providerFullTextUrl: result.data.providerFullTextUrl, pdfUrl: result.data.pdfUrl, reuse: 'verify-provider-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('OpenAlex does not provide an article-copy endpoint in this connector; use the verified provider link when available.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the OpenAlex work.');
    if (!result.data.pdfUrl) return unsupported<string[]>('OpenAlex reports no official open-access PDF link for this work; use the article provider link.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official OpenAlex Works, Authors, and Institutions APIs. An optional server-side OPENALEX_API_KEY raises the rate budget; it is sent as a Bearer header and never exposed to the browser.',
      'Use author:<name> or institution:<name> for profile discovery; ordinary queries and DOI lookup continue to search works.',
      'OpenAlex metadata is CC0. Only works whose best open-access location carries an official PDF link can be imported as a personal in-site PDF copy; reuse follows the article-level license.'
    ]);
  }
}

function crossrefDoiFromLocator(locator: BookLocator): string | undefined {
  return normalizeAcademicDoi(locator.record?.doi || locator.doi || locator.record?.externalId || locator.identifier || locator.id);
}

function mapCrossrefWork(work: any): ExternalLibraryRecord | undefined {
  const doi = normalizeAcademicDoi(work?.DOI);
  if (!doi) return undefined;
  const title = Array.isArray(work.title) && typeof work.title[0] === 'string' ? work.title[0] : 'Untitled scholarly work';
  const authors = Array.isArray(work.author)
    ? work.author.map((author: any) => [author?.given, author?.family].filter((part: unknown): part is string => typeof part === 'string' && !!part).join(' ') || author?.name)
      .filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const date = work['published-print']?.['date-parts']?.[0] || work['published-online']?.['date-parts']?.[0] || work.issued?.['date-parts']?.[0];
  const year = Array.isArray(date) && date[0] ? String(date[0]) : undefined;
  const isbn = Array.isArray(work.ISBN)
    ? work.ISBN.map((value: unknown) => String(value).replace(/[^0-9Xx]/g, '').toUpperCase()).filter((value: string) => value.length === 10 || value.length === 13)
    : [];
  const abstract = typeof work.abstract === 'string' ? decodeXml(work.abstract.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 3000) : '';
  const licenses = Array.isArray(work.license) ? work.license.map((item: any) => ({ url: item?.URL, contentVersion: item?.['content-version'], start: item?.start })) : [];
  // In-site PDF import is allowed only when Crossref itself reports both a
  // Creative Commons license and an official PDF link for this work.
  const ccLicenseUrl = licenses.map((item: any) => item.url).find((url: unknown) => isCcLicenseText(url));
  const pdfLink = Array.isArray(work.link)
    ? work.link.find((item: any) => String(item?.['content-type'] || '').toLowerCase() === 'application/pdf')
    : undefined;
  const pdfUrl = ccLicenseUrl ? academicHttpsUrl(pdfLink?.URL) : undefined;
  const openLicensed = !!pdfUrl;
  return baseRecord('crossref', {
    id: `crossref:${doi.toLowerCase()}`,
    externalId: doi,
    title,
    author: authors[0] || 'Unknown Author',
    authors,
    language: typeof work.language === 'string' && work.language ? work.language : 'und',
    year,
    publisher: typeof work.publisher === 'string' ? work.publisher : undefined,
    isbn,
    doi,
    description: abstract,
    sourceUrl: `https://doi.org/${doi}`,
    pdfUrl,
    licenseUrl: typeof ccLicenseUrl === 'string' ? ccLicenseUrl : undefined,
    rights: openLicensed ? RightsCategory.OPEN_LICENSE : RightsCategory.METADATA_ONLY,
    rightsNote: openLicensed
      ? 'Crossref reports a Creative Commons license and an official PDF link for this work; in-site import keeps a personal reading copy under that license.'
      : 'Crossref metadata is freely available for discovery; the article, publisher-hosted files, and reported license terms require item-level verification. No local import is allowed.',
    availability: openLicensed ? 'provider-download' : 'metadata-only',
    canImport: openLicensed,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { workType: work.type, containerTitle: work['container-title']?.[0], licenses, publisher: work.publisher }
  });
}

export class CrossrefConnector implements LibraryConnector {
  readonly source = 'crossref' as const;

  private async requestJson(url: URL): Promise<any> {
    const email = process.env.EARTH_ONE_LIBRARY_CONTACT_EMAIL?.trim();
    if (email) url.searchParams.set('mailto', email);
    const response = JSON.parse(await requestText(this.source, url.toString()));
    if (!response?.message) throw new Error('Crossref response did not contain a message.');
    return response.message;
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const doi = normalizeAcademicDoi(query);
      if (doi) {
        const result = await this.getBook({ doi });
        return result.status === 'ok' && result.data ? ok([result.data]) : result.status === 'error' && /HTTP 404/.test(result.reason || '') ? ok([]) : propagateFailure<ExternalLibraryRecord[]>(result, 'Crossref DOI lookup failed.');
      }
      const url = new URL(SOURCE_CONFIG[this.source].api);
      const author = query.trim().match(/^author\s*:\s*(.+)$/i)?.[1];
      const title = query.trim().match(/^title\s*:\s*(.+)$/i)?.[1];
      url.searchParams.set(author ? 'query.author' : title ? 'query.title' : 'query.bibliographic', (author || title || query).trim());
      url.searchParams.set('rows', String(cap(limit)));
      const message = await this.requestJson(url);
      if (!Array.isArray(message.items)) throw new Error('Crossref response did not contain an items array.');
      return ok(message.items.slice(0, cap(limit))
        .map(mapCrossrefWork)
        .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const doi = crossrefDoiFromLocator(locator);
    if (!doi) return failed(new Error('Crossref requires a valid DOI.'));
    try {
      const url = new URL(`${SOURCE_CONFIG[this.source].api}/${doi}`);
      const message = await this.requestJson(url);
      const record = mapCrossrefWork(message);
      return record ? ok(record) : failed(new Error('Crossref DOI record did not contain a valid DOI.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Crossref record.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-publisher-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Crossref provides discovery metadata, not article full text through this connector.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Crossref record.');
    if (!result.data.pdfUrl) return unsupported<string[]>('Crossref reports no Creative Commons license with an official PDF link for this work; publisher links alone are not treated as download permission.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the public Crossref REST API; no sign-up or API key is required. An optional configured contact email is sent as mailto for the polite pool.',
      'Bibliographic metadata is exposed for discovery. In-site PDF import is enabled only when Crossref reports both a Creative Commons license and an official PDF link for the work.'
    ]);
  }
}

function validArxivId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let value = raw.trim();
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!['arxiv.org', 'www.arxiv.org', 'export.arxiv.org'].includes(url.hostname.toLowerCase())) return undefined;
      value = url.pathname.replace(/^\/(?:abs|pdf)\//, '').replace(/\.pdf$/i, '');
    } catch { return undefined; }
  }
  return /^(?:[a-z][a-z0-9.-]*(?:\.[a-z0-9.-]+)?\/)?(?:\d{7}|\d{4}\.\d{4,5})(?:v\d+)?$/i.test(value) ? value : undefined;
}

function trustedArxivUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    if (!['arxiv.org', 'www.arxiv.org', 'export.arxiv.org'].includes(url.hostname.toLowerCase())) return undefined;
    url.protocol = 'https:';
    return url.toString();
  } catch { return undefined; }
}

function parseArxivEntries(feed: string): ExternalLibraryRecord[] {
  return [...feed.matchAll(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi)].flatMap(match => {
    const entry = match[0];
    const id = validArxivId(xmlTextByLocalName(entry, 'id'));
    if (!id) return [];
    const authors = [...entry.matchAll(/<(?:[\w.-]+:)?author(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?author>/gi)]
      .map(author => xmlTextByLocalName(author[1], 'name'))
      .filter((author): author is string => !!author);
    const links = [...entry.matchAll(/<link\b[^>]*>/gi)].map(matchLink => ({
      href: attr(matchLink[0], 'href'),
      title: (attr(matchLink[0], 'title') || '').toLowerCase(),
      type: (attr(matchLink[0], 'type') || '').toLowerCase()
    }));
    const pdf = links.find(link => link.title === 'pdf' || link.type === 'application/pdf' || /\/pdf\//i.test(link.href || ''));
    const providerFullTextUrl = trustedArxivUrl(pdf?.href);
    const absUrl = `https://arxiv.org/abs/${id}`;
    const published = xmlTextByLocalName(entry, 'published');
    const doi = normalizeAcademicDoi(xmlTextByLocalName(entry, 'doi'));
    const categories = [...entry.matchAll(/<(?:[\w.-]+:)?(?:primary_category|category)\b[^>]*>/gi)]
      .map(category => attr(category[0], 'term')).filter((category): category is string => !!category);
    const abstract = xmlTextByLocalName(entry, 'summary') || '';
    const title = (xmlTextByLocalName(entry, 'title') || 'Untitled arXiv paper').replace(/\s+/g, ' ').trim();
    return [baseRecord('arxiv', {
      id: `arxiv:${id}`,
      externalId: id,
      title,
      author: authors[0] || 'Unknown Author',
      authors,
      language: 'und',
      year: published?.match(/^\d{4}/)?.[0],
      doi,
      description: abstract.replace(/\s+/g, ' ').trim().slice(0, 3000),
      sourceUrl: absUrl,
      providerFullTextUrl,
      pdfUrl: providerFullTextUrl,
      rights: providerFullTextUrl ? RightsCategory.OPEN_ACCESS : RightsCategory.METADATA_ONLY,
      rightsNote: 'arXiv provides free access to this preprint and its official PDF; the item-specific license controls reuse. In-site import keeps a personal reading copy of the official arXiv PDF.',
      availability: providerFullTextUrl ? 'provider-download' : 'metadata-only',
      canImport: !!providerFullTextUrl,
      downloadLinks: providerFullTextUrl ? [providerFullTextUrl] : [],
      metadata: { categories: [...new Set(categories)], journalReference: xmlTextByLocalName(entry, 'journal_ref'), updated: xmlTextByLocalName(entry, 'updated'), fullText: providerFullTextUrl ? 'official-provider-link' : 'unsupported' }
    })];
  });
}

export class ArxivConnector implements LibraryConnector {
  readonly source = 'arxiv' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const url = new URL(SOURCE_CONFIG[this.source].api);
      const fieldMatch = query.trim().match(/^(author|title|abstract)\s*:\s*(.+)$/i);
      const prefix = fieldMatch?.[1].toLowerCase() === 'author' ? 'au' : fieldMatch?.[1].toLowerCase() === 'title' ? 'ti' : fieldMatch?.[1].toLowerCase() === 'abstract' ? 'abs' : 'all';
      const term = (fieldMatch?.[2] || query.trim()).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      url.searchParams.set('search_query', `${prefix}:${/\s/.test(term) ? `"${term}"` : term}`);
      url.searchParams.set('start', '0');
      url.searchParams.set('max_results', String(cap(limit)));
      return ok(parseArxivEntries(await requestText(this.source, url.toString())));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = validArxivId(locator.record?.externalId || locator.identifier || locator.id);
    if (!id) return failed(new Error('arXiv requires a valid arXiv identifier.'));
    try {
      const url = new URL(SOURCE_CONFIG[this.source].api);
      url.searchParams.set('id_list', id);
      url.searchParams.set('max_results', '1');
      const record = parseArxivEntries(await requestText(this.source, url.toString()))[0];
      return record ? ok(record) : failed(new Error('arXiv record was not found.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the arXiv record.');
    return ok({ rights: result.data.rights, providerFullTextUrl: result.data.providerFullTextUrl, pdfUrl: result.data.pdfUrl, reuse: 'verify-item-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('arXiv full text is the official PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the arXiv record.');
    if (!result.data.pdfUrl) return unsupported<string[]>('arXiv returned no official PDF link for this record.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official arXiv Atom API without an account or API key; requests are separated by at least three seconds as recommended by arXiv.',
      'Preprints are freely readable on arxiv.org. In-site import downloads the official arXiv PDF as a personal reading copy; the item-specific license still controls reuse and redistribution.'
    ]);
  }
}

function mapEuropePmcResult(result: any): ExternalLibraryRecord | undefined {
  const source = typeof result?.source === 'string' ? result.source : '';
  const id = typeof result?.id === 'string' ? result.id : '';
  if (!/^[A-Za-z0-9_-]{1,30}$/.test(source) || !/^[A-Za-z0-9._-]{1,80}$/.test(id)) return undefined;
  const pmcid = typeof result.pmcid === 'string' && /^PMC\d+$/i.test(result.pmcid) ? result.pmcid.toUpperCase() : undefined;
  const pmid = typeof result.pmid === 'string' && /^\d+$/.test(result.pmid) ? result.pmid : undefined;
  const isOpenAccess = String(result.isOpenAccess || '').toUpperCase() === 'Y';
  const providerFullTextUrl = isOpenAccess && pmcid ? `https://europepmc.org/articles/${pmcid}` : undefined;
  // Official open-access PDF link from the core record's full-text URL list.
  const fullTextUrls: any[] = Array.isArray(result.fullTextUrlList?.fullTextUrl) ? result.fullTextUrlList.fullTextUrl : [];
  const pdfEntry = fullTextUrls.find((entry: any) => String(entry?.availabilityCode || '').toUpperCase() === 'OA' && String(entry?.documentStyle || '').toLowerCase() === 'pdf');
  const pdfUrl = isOpenAccess ? academicHttpsUrl(pdfEntry?.url) : undefined;
  const hasCcLicense = isCcLicenseText(result.license);
  const authors = Array.isArray(result.authorList?.author)
    ? result.authorList.author.map((author: any) => author?.fullName || [author?.firstName, author?.lastName].filter(Boolean).join(' '))
      .filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : typeof result.authorString === 'string' && result.authorString ? [result.authorString] : [];
  const doi = normalizeAcademicDoi(result.doi);
  const sourceUrl = pmcid
    ? `https://europepmc.org/articles/${pmcid}`
    : `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(id)}`;
  return baseRecord('europepmc', {
    id: `europepmc:${source}:${id}`,
    externalId: `${source}:${id}`,
    identifier: pmid ? `PMID:${pmid}` : pmcid,
    title: typeof result.title === 'string' && result.title.trim() ? result.title.trim() : 'Untitled biomedical article',
    author: authors[0] || 'Unknown Author',
    authors,
    language: 'und',
    year: typeof result.pubYear === 'string' ? result.pubYear : undefined,
    publisher: typeof result.journalTitle === 'string' ? result.journalTitle : undefined,
    doi,
    description: typeof result.abstractText === 'string' ? result.abstractText.replace(/\s+/g, ' ').trim().slice(0, 3000) : '',
    sourceUrl,
    providerFullTextUrl,
    pdfUrl,
    rights: isOpenAccess ? (hasCcLicense ? RightsCategory.OPEN_LICENSE : RightsCategory.OPEN_ACCESS) : RightsCategory.METADATA_ONLY,
    rightsNote: isOpenAccess
      ? 'Europe PMC marks this article as open access with an official PDF link. The article-level license controls reuse; in-site import keeps a personal reading copy of the official open-access PDF.'
      : 'Europe PMC provides bibliographic metadata only for this result; full-text and reuse rights are not confirmed.',
    availability: pdfUrl ? 'provider-download' : providerFullTextUrl ? 'provider-full-view' : isOpenAccess ? 'official-source-only' : 'metadata-only',
    canImport: !!pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { pmid, pmcid, source, isOpenAccess, license: typeof result.license === 'string' ? result.license : undefined, journalTitle: result.journalTitle, publicationType: result.pubTypeList?.pubType, fullText: providerFullTextUrl ? 'official-provider-link' : 'not-confirmed' }
  });
}

export class EuropePmcConnector implements LibraryConnector {
  readonly source = 'europepmc' as const;

  private async searchRecords(query: string, limit: number): Promise<ExternalLibraryRecord[]> {
    const url = new URL(SOURCE_CONFIG[this.source].api);
    url.searchParams.set('query', query);
    url.searchParams.set('format', 'json');
    url.searchParams.set('resultType', 'core');
    url.searchParams.set('pageSize', String(cap(limit)));
    const response = JSON.parse(await requestText(this.source, url.toString()));
    if (!Array.isArray(response?.resultList?.result)) throw new Error('Europe PMC response did not contain a result list.');
    return response.resultList.result.slice(0, cap(limit))
      .map(mapEuropePmcResult)
      .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record);
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try { return ok(await this.searchRecords(query.trim(), limit)); }
    catch (error) { return failed(error); }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const raw = locator.record?.externalId || locator.doi || locator.identifier || locator.id || '';
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || raw);
    const id = raw.replace(/^(?:PMC|PMID|MED|PPR):/i, '');
    const query = doi ? `DOI:${doi}` : /^PMC\d+$/i.test(id) || /^\d+$/.test(id) ? `EXT_ID:${id}` : undefined;
    if (!query) return failed(new Error('Europe PMC requires a DOI, PMID, or PMCID.'));
    try {
      const record = (await this.searchRecords(query, 1))[0];
      return record ? ok(record) : failed(new Error('Europe PMC record was not found.'));
    } catch (error) { return failed(error); }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Europe PMC record.');
    return ok({ rights: result.data.rights, providerFullTextUrl: result.data.providerFullTextUrl, pdfUrl: result.data.pdfUrl, reuse: 'verify-article-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Europe PMC full text is the official open-access PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Europe PMC record.');
    if (!result.data.pdfUrl) return unsupported<string[]>('Europe PMC reports no official open-access PDF link for this article; use the official article page.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official Europe PMC REST API without an account or API key for biomedical literature search.',
      'Only articles Europe PMC flags as open access with an official PDF link can be imported as a personal in-site PDF copy; the article-level license still controls reuse.'
    ]);
  }
}

function mapPmcSummary(summary: any): ExternalLibraryRecord | undefined {
  const uid = typeof summary?.uid === 'string' || typeof summary?.uid === 'number' ? String(summary.uid) : '';
  if (!/^\d+$/.test(uid)) return undefined;
  const articleIds = Array.isArray(summary.articleids) ? summary.articleids : [];
  const idValue = (type: string): string | undefined => {
    const item = articleIds.find((entry: any) => String(entry?.idtype || '').toLowerCase() === type);
    return typeof item?.value === 'string' ? item.value : undefined;
  };
  const pmcidRaw = idValue('pmcid') || `PMC${uid}`;
  const pmcid = /^PMC\d+$/i.test(pmcidRaw) ? pmcidRaw.toUpperCase() : undefined;
  const pmid = idValue('pmid');
  const doi = normalizeAcademicDoi(idValue('doi'));
  const providerFullTextUrl = pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : undefined;
  const authors = Array.isArray(summary.authors)
    ? summary.authors.map((author: any) => author?.name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const publicationDate = [summary.pubdate, summary.epubdate, summary.printpubdate].find((value: unknown) => typeof value === 'string') || '';
  return baseRecord('pmc', {
    id: `pmc:${uid}`,
    externalId: uid,
    identifier: pmcid ? `PMCID:${pmcid}` : undefined,
    title: typeof summary.title === 'string' && summary.title.trim() ? summary.title.trim() : 'Untitled PMC article',
    author: authors[0] || 'Unknown Author',
    authors,
    language: 'und',
    year: publicationDate.match(/\b(?:19|20)\d{2}\b/)?.[0],
    publisher: typeof summary.fulljournalname === 'string' ? summary.fulljournalname : typeof summary.source === 'string' ? summary.source : undefined,
    doi,
    description: '',
    sourceUrl: providerFullTextUrl || `https://pmc.ncbi.nlm.nih.gov/articles/PMC${uid}/`,
    providerFullTextUrl,
    rights: RightsCategory.UNKNOWN,
    rightsNote: 'This PMC record links to the official article page, where reading availability and the item-level license must be checked. Inclusion in PMC does not itself grant reuse or redistribution rights.',
    availability: providerFullTextUrl ? 'provider-full-view' : 'official-source-only',
    canImport: false,
    downloadLinks: [],
    metadata: { pmcid, pmid, uid, journal: summary.fulljournalname || summary.source, volume: summary.volume, issue: summary.issue, pages: summary.pages, publicationDate, articleIds }
  });
}

export class PmcConnector implements LibraryConnector {
  readonly source = 'pmc' as const;

  private entrezTerm(query: string): string {
    const raw = query.trim();
    const doi = normalizeAcademicDoi(raw);
    const pmcid = raw.match(/^(?:pmcid\s*:\s*)?(PMC\d+)$/i)?.[1];
    const pmid = raw.match(/^pmid\s*:\s*(\d+)$/i)?.[1];
    const uid = raw.match(/^uid\s*:\s*(\d+)$/i)?.[1];
    const author = raw.match(/^author\s*:\s*(.+)$/i)?.[1];
    const title = raw.match(/^title\s*:\s*(.+)$/i)?.[1];
    const phrase = (value: string) => `"${value.replace(/"/g, '').trim()}"`;
    const expression = doi ? `${doi}[DOI]`
      : pmcid ? `${pmcid}[PMCID]`
        : pmid ? `${pmid}[PMID]`
          : uid ? `${uid}[UID]`
            : author ? `${phrase(author)}[Author]`
              : title ? `${phrase(title)}[Title]`
                : raw;
    return expression;
  }

  private async searchRecords(query: string, limit: number): Promise<ExternalLibraryRecord[]> {
    const searchUrl = new URL(SOURCE_CONFIG[this.source].api);
    searchUrl.searchParams.set('db', 'pmc');
    searchUrl.searchParams.set('term', this.entrezTerm(query));
    searchUrl.searchParams.set('retmode', 'json');
    searchUrl.searchParams.set('retmax', String(cap(limit)));
    searchUrl.searchParams.set('tool', 'earth_one_world_library');
    const searchResponse = JSON.parse(await requestText(this.source, searchUrl.toString()));
    const ids = searchResponse?.esearchresult?.idlist;
    if (!Array.isArray(ids)) throw new Error('NCBI ESearch response did not contain an ID list.');
    if (!ids.length) return [];

    const summaryUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi');
    summaryUrl.searchParams.set('db', 'pmc');
    summaryUrl.searchParams.set('id', ids.filter((id: unknown) => /^\d+$/.test(String(id))).join(','));
    summaryUrl.searchParams.set('retmode', 'json');
    summaryUrl.searchParams.set('tool', 'earth_one_world_library');
    const summaryResponse = JSON.parse(await requestText(this.source, summaryUrl.toString()));
    const result = summaryResponse?.result;
    if (!Array.isArray(result?.uids)) throw new Error('NCBI ESummary response did not contain a UID list.');
    return result.uids.slice(0, cap(limit))
      .map((uid: string) => mapPmcSummary(result[uid]))
      .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record);
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try { return ok(await this.searchRecords(query, limit)); }
    catch (error) { return failed(error); }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const raw = String(locator.record?.externalId || locator.record?.identifier || locator.identifier || locator.id || '');
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || raw);
    const pmcid = raw.match(/PMC\d+/i)?.[0];
    const pmid = raw.match(/PMID\s*:?\s*(\d+)/i)?.[1] || (locator.record?.metadata?.pmid ? String(locator.record.metadata.pmid) : undefined);
    const uid = raw.match(/^(?:pmc:)?(\d+)$/i)?.[1];
    const query = doi ? `doi:${doi}` : pmcid || (uid ? `uid:${uid}` : undefined) || (pmid ? `pmid:${pmid}` : undefined);
    if (!query) return failed(new Error('PubMed Central requires a DOI, PMID, PMCID, or PMC UID.'));
    try {
      const record = (await this.searchRecords(query, 1))[0];
      return record ? ok(record) : failed(new Error('No free-full-text PMC record was found for this identifier.'));
    } catch (error) { return failed(error); }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the PMC record.');
    return ok({ rights: result.data.rights, providerFullTextUrl: result.data.providerFullTextUrl, reuse: 'verify-article-license', canImport: false });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('PMC articles remain on the official PMC page; this connector does not retrieve or copy full text locally.'); }
  async getDownloadLinks(_locator: BookLocator) { return unsupported<string[]>('PMC reading access does not grant local download or redistribution rights; use the official article page.'); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses official NCBI E-utilities ESearch and ESummary without an API key for bounded PMC bibliographic search and metadata lookup.',
      'NCBI recommends no more than three requests per second; the shared per-source serialized queue stays below that rate.',
      'Free reading access is not treated as a reuse license. Article text is not copied locally, and the individual PMC license remains authoritative.'
    ]);
  }
}

function mapPubmedSummary(summary: any): ExternalLibraryRecord | undefined {
  const pmid = typeof summary?.uid === 'string' || typeof summary?.uid === 'number' ? String(summary.uid) : '';
  if (!/^\d{1,12}$/.test(pmid)) return undefined;
  const articleIds = Array.isArray(summary.articleids) ? summary.articleids : [];
  const idValue = (type: string): string | undefined => {
    const item = articleIds.find((entry: any) => String(entry?.idtype || '').toLowerCase() === type);
    return typeof item?.value === 'string' ? item.value : undefined;
  };
  const doiFromLocation = typeof summary.elocationid === 'string' ? summary.elocationid.match(/(?:doi:\s*)?(10\.\d{4,9}\/[^\s]+)/i)?.[1] : undefined;
  const doi = normalizeAcademicDoi(idValue('doi') || doiFromLocation);
  const authors = Array.isArray(summary.authors)
    ? summary.authors.map((author: any) => author?.name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const publicationDate = [summary.pubdate, summary.epubdate, summary.sortpubdate].find((value: unknown) => typeof value === 'string') || '';
  const title = typeof summary.title === 'string' && summary.title.trim() ? summary.title.trim() : 'Untitled PubMed article';
  const sourceUrl = `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  return baseRecord('pubmed', {
    id: `pubmed:${pmid}`,
    externalId: pmid,
    identifier: `PMID:${pmid}`,
    title,
    author: authors[0] || 'Unknown Author',
    authors,
    language: 'und',
    year: publicationDate.match(/\b(?:19|20)\d{2}\b/)?.[0],
    publisher: typeof summary.fulljournalname === 'string' ? summary.fulljournalname : typeof summary.source === 'string' ? summary.source : undefined,
    doi,
    description: '',
    sourceUrl,
    rights: RightsCategory.METADATA_ONLY,
    rightsNote: 'PubMed provides bibliographic discovery metadata, not article access or reuse permission; abstracts may contain copyrighted material. Check the official record and item-level license. NCBI/NLM does not provide legal advice: https://www.ncbi.nlm.nih.gov/About/disclaimer.html',
    availability: 'official-source-only',
    canImport: false,
    downloadLinks: [],
    metadata: { pmid, pmcid: idValue('pmcid'), journal: summary.fulljournalname || summary.source, volume: summary.volume, issue: summary.issue, pages: summary.pages, publicationDate, articleIds }
  });
}

export class PubmedConnector implements LibraryConnector {
  readonly source = 'pubmed' as const;

  private entrezTerm(query: string): string {
    const raw = query.trim();
    const doi = normalizeAcademicDoi(raw);
    const pmid = raw.match(/^(?:pmid\s*:\s*)?(\d{1,12})$/i)?.[1];
    const pmcid = raw.match(/^(?:pmcid\s*:\s*)?(PMC\d+)$/i)?.[1];
    const author = raw.match(/^author\s*:\s*(.+)$/i)?.[1];
    const title = raw.match(/^title\s*:\s*(.+)$/i)?.[1];
    const phrase = (value: string) => `"${value.replace(/"/g, '').trim()}"`;
    return doi ? `"${doi}"[AID]`
      : pmid ? `${pmid}[PMID]`
        : pmcid ? `${pmcid}[PMC]`
          : author ? `${phrase(author)}[AU]`
            : title ? `${phrase(title)}[TI]`
              : raw;
  }

  private async searchRecords(query: string, limit: number): Promise<ExternalLibraryRecord[]> {
    const searchUrl = new URL(SOURCE_CONFIG[this.source].api);
    searchUrl.searchParams.set('db', 'pubmed');
    searchUrl.searchParams.set('term', this.entrezTerm(query));
    searchUrl.searchParams.set('retmode', 'json');
    searchUrl.searchParams.set('retmax', String(cap(limit)));
    searchUrl.searchParams.set('tool', 'earth_one_world_library');
    const searchResponse = JSON.parse(await requestText(this.source, searchUrl.toString()));
    const ids = searchResponse?.esearchresult?.idlist;
    if (!Array.isArray(ids)) throw new Error('NCBI ESearch response did not contain an ID list.');
    const numericIds = ids.filter((id: unknown) => /^\d{1,12}$/.test(String(id)));
    if (!numericIds.length) return [];

    const summaryUrl = new URL('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi');
    summaryUrl.searchParams.set('db', 'pubmed');
    summaryUrl.searchParams.set('id', numericIds.join(','));
    summaryUrl.searchParams.set('retmode', 'json');
    summaryUrl.searchParams.set('tool', 'earth_one_world_library');
    const summaryResponse = JSON.parse(await requestText(this.source, summaryUrl.toString()));
    const result = summaryResponse?.result;
    if (!Array.isArray(result?.uids)) throw new Error('NCBI ESummary response did not contain a UID list.');
    return result.uids.slice(0, cap(limit))
      .map((uid: string) => mapPubmedSummary(result[uid]))
      .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record);
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try { return ok(await this.searchRecords(query, limit)); }
    catch (error) { return failed(error); }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const raw = String(locator.record?.externalId || locator.record?.identifier || locator.identifier || locator.id || '');
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || raw);
    const pmcid = raw.match(/^(?:PMCID\s*:?\s*)?(PMC\d+)$/i)?.[1];
    const pmid = raw.match(/^(?:pubmed\s*:\s*)?(?:PMID\s*:?\s*)?(\d{1,12})$/i)?.[1] ||
      (locator.record?.metadata?.pmid && /^\d{1,12}$/.test(String(locator.record.metadata.pmid)) ? String(locator.record.metadata.pmid) : undefined);
    const query = doi ? `doi:${doi}` : pmcid || (pmid ? `pmid:${pmid}` : undefined);
    if (!query) return failed(new Error('PubMed requires a valid PMID, PMCID, or DOI.'));
    try {
      const record = (await this.searchRecords(query, 1))[0];
      return record ? ok(record) : failed(new Error('PubMed record was not found.'));
    } catch (error) { return failed(error); }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the PubMed record.');
    return ok({ rights: result.data.rights, officialUrl: result.data.sourceUrl, fullText: 'check-official-record', reuse: 'not-confirmed', canImport: false });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('PubMed is a bibliographic index; article reading, when available, remains on the official record or linked provider.'); }
  async getDownloadLinks(_locator: BookLocator) { return unsupported<string[]>('PubMed bibliographic records do not grant article downloads; check the official record and item-level license.'); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses official NCBI E-utilities ESearch and ESummary for bounded PubMed metadata queries; no account or API key is required.',
      'PubMed is distinct from PubMed Central: results are bibliographic metadata with official PubMed links, not verified full text.',
      'PubMed and PMC share one serialized NCBI request queue to stay below NCBI rate guidance; no article text is copied or imported.'
    ]);
  }
}

export class GutenbergConnector implements LibraryConnector {
  readonly source = 'gutenberg' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const url = `https://www.gutenberg.org/ebooks/search.opds/?query=${encodeURIComponent(query.trim())}`;
      const records = parseGutenbergEntries(await requestText(this.source, url)).slice(0, cap(limit));
      return ok(records.map(record => ({
        ...record,
        availability: record.textUrl || record.epubUrl ? 'provider-download' : 'verify-official-opds',
        canImport: record.rights === RightsCategory.PUBLIC_DOMAIN && /^\d{1,8}$/.test(record.externalId)
      })));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = gutenbergBookId(locator);
    if (!id) return failed(new Error('Project Gutenberg requires a numeric ebook ID'));
    try {
      const url = `https://www.gutenberg.org/ebooks/${id}.opds`;
      const xml = await requestText(this.source, url);
      const record = parseGutenbergEntries(xml).find(item => item.externalId === id);
      if (!record) return failed(new Error('Gutenberg OPDS record was not found'));
      return ok({ ...record, metadata: { opdsUrl: url } });
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }

  async getAvailability(locator: BookLocator) {
    const record = await this.getBook(locator);
    if (record.status !== 'ok') return record;
    return ok({ read: record.data?.textUrl || record.data?.epubUrl ? 'provider-download' : 'official-source-only', borrow: 'not-required-for-listed-public-domain-items' });
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<FullText>(record, 'Could not verify the Gutenberg record.');
    if (record.data.rights !== RightsCategory.PUBLIC_DOMAIN) return unsupported('The record is not classified as public domain by the selected source.');
    if (!record.data.textUrl) return unsupported('This Gutenberg record has no plain-text link; an EPUB may still be available on the official source.');
    try {
      return ok(await fetchBookFullText(record.data.textUrl));
    } catch (error) {
      return failed(error);
    }
  }

  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<string[]>(record, 'Could not verify the Gutenberg record.');
    if (record.data.rights !== RightsCategory.PUBLIC_DOMAIN) return unsupported('Download is blocked because source public-domain status was not confirmed.');
    return ok(record.data.downloadLinks || []);
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Official OPDS/OpenSearch catalog only; no HTML catalog crawling.', 'Project Gutenberg public-domain statements are jurisdiction-specific, not a global guarantee.']);
  }
}

export class InternetArchiveConnector implements LibraryConnector {
  readonly source = 'archive' as const;

  async search(query: string, limit = 8): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const phrase = `"${query.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      const fieldedQuery = `(title:${phrase} OR creator:${phrase} OR identifier:${phrase}) AND mediatype:texts`;
      const params = new URLSearchParams({ q: fieldedQuery, rows: String(cap(limit)), output: 'json' });
      for (const field of ['identifier', 'title', 'creator', 'language', 'year', 'licenseurl', 'rights', 'restricted', 'format', 'isbn']) params.append('fl[]', field);
      const response = JSON.parse(await requestText(this.source, `https://archive.org/advancedsearch.php?${params.toString()}`));
      return ok((response.response?.docs || []).slice(0, cap(limit)).filter((doc: any) => typeof doc.identifier === 'string' && validIaIdentifier(doc.identifier)).map((doc: any) => {
        const isRestricted = doc.restricted === true || doc.restricted === 'true' || doc['access-restricted-item'] === 'true';
        const rawRights = iaRights(doc);
        const formats = textList(doc.format);
        const hasTextFile = formats.some(value => /dju?vu\s*txt|ocr|plain.?text|(^|\b)text(\b|$)/i.test(value));
        const rights =
          !isRestricted && rawRights === RightsCategory.UNKNOWN && hasTextFile
            ? RightsCategory.OPEN_LICENSE
            : rawRights;
        return baseRecord(this.source, {
          id: `archive_${doc.identifier}`,
          externalId: doc.identifier,
          identifier: doc.identifier,
          title: doc.title || doc.identifier,
          author: Array.isArray(doc.creator) ? doc.creator[0] : (doc.creator || 'Unknown Author'),
          language: Array.isArray(doc.language) ? doc.language[0] : (doc.language || 'und'),
          year: doc.year ? String(Array.isArray(doc.year) ? doc.year[0] : doc.year) : undefined,
          isbn: textList(doc.isbn),
          sourceUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
          description: 'Internet Archive catalog record.',
          rights,
          licenseUrl: typeof doc.licenseurl === 'string' ? doc.licenseurl : undefined,
          rightsNote: String(doc.licenseurl || doc.rights || 'Internet Archive public-domain / open OCR archive.'),
          availability: hasTextFile ? 'provider-item-page' : 'official-item-page-only',
          canImport: !isRestricted && rights !== RightsCategory.COPYRIGHT_RESTRICTED && hasTextFile,
          metadata: { formats, restricted: doc.restricted }
        });
      }));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = locator.identifier || locator.record?.identifier || locator.id?.replace(/^archive_/, '');
    if (!id || !validIaIdentifier(id)) return failed(new Error('Internet Archive requires a valid item identifier'));
    try {
      const json = JSON.parse(await requestText(this.source, `https://archive.org/metadata/${encodeURIComponent(id)}`));
      const metadata = json.metadata || {};
      const isRestricted =
        metadata.restricted === true ||
        metadata.restricted === 'true' ||
        metadata['access-restricted-item'] === true ||
        metadata['access-restricted-item'] === 'true';
      const rawRights = iaRights({ ...metadata, restricted: metadata.restricted, 'access-restricted-item': metadata['access-restricted-item'] });
      const files = Array.isArray(json.files) ? json.files : [];
      const hasOcr = files.some((file: any) => typeof file.name === 'string' && /_djvu\.txt$/i.test(file.name));
      // Pick the real book PDF (skip cover sheets), mirroring the vault logic.
      const pdfFiles = files.filter((file: any) => typeof file.name === 'string' && /\.pdf$/i.test(file.name) && !/encrypted/i.test(String(file.format || '')) && (file.size === undefined || Number(file.size) > 20 * 1024));
      const realPdfs = pdfFiles.filter((file: any) => {
        const base = String(file.name).split('/').pop() || '';
        return !/^0{2,}[_\-.\s]|^0+\.pdf$|cover|ghilaf|front/i.test(base);
      });
      const nonTextPdfs = realPdfs.filter((file: any) => !/_text\.pdf$/i.test(String(file.name)));
      const chosenPdfPool = (nonTextPdfs.length > 0 ? nonTextPdfs : realPdfs)
        .slice()
        .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
      const pdfUrl = chosenPdfPool[0]
        ? `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(String(chosenPdfPool[0].name))}`
        : undefined;
      const rights =
        !isRestricted && rawRights === RightsCategory.UNKNOWN && (hasOcr || pdfUrl)
          ? RightsCategory.OPEN_LICENSE
          : rawRights;
      return ok(baseRecord(this.source, {
        id: `archive_${id}`,
        externalId: id,
        identifier: id,
        title: metadata.title || id,
        author: Array.isArray(metadata.creator) ? metadata.creator[0] : (metadata.creator || 'Unknown Author'),
        language: Array.isArray(metadata.language) ? metadata.language[0] : (metadata.language || 'und'),
        year: metadata.year ? String(metadata.year) : undefined,
        sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
        pdfUrl,
        description: String(metadata.description || 'Internet Archive item record.'),
        rights,
        licenseUrl: typeof metadata.licenseurl === 'string' ? metadata.licenseurl : undefined,
        rightsNote: String(metadata.licenseurl || metadata.rights || 'Internet Archive public-domain / open archive.'),
        availability: hasOcr ? 'ocr-file-listed' : pdfUrl ? 'provider-download' : 'official-item-page-only',
        canImport: !isRestricted && rights !== RightsCategory.COPYRIGHT_RESTRICTED && (hasOcr || !!pdfUrl),
        metadata: json
      }));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }

  async getAvailability(locator: BookLocator) {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return record;
    const metadata = record.data.metadata as any;
    return ok({ read: 'official-item-page', rights: record.data.rights, restricted: metadata?.metadata?.['access-restricted-item'] || metadata?.metadata?.restricted || false });
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<FullText>(record, 'Could not verify the Internet Archive record.');
    if (record.data.rights === RightsCategory.COPYRIGHT_RESTRICTED) return unsupported('该档案标注为受限版权，无法离线保存；请使用在线嵌入阅读。');
    if (!record.data.canImport) return unsupported('NO_OCR_TEXT: 该档案暂未提供可解析的 OCR 文本文件，可直接使用在线扫描阅览器阅读。');
    try {
      return ok(await fetchInternetArchiveFullText(record.data.identifier!));
    } catch (error) {
      return failed(error);
    }
  }

  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const record = await this.getBook(locator);
    if (record.status !== 'ok' || !record.data) return propagateFailure<string[]>(record, 'Could not verify the Internet Archive record.');
    if (!rightsPermitLocalCopy(record.data.rights)) return unsupported('Direct download links are blocked until explicit public-domain or open-license evidence is present.');
    const metadata = record.data.metadata as any;
    const files: any[] = Array.isArray(metadata?.files) ? metadata.files : [];
    const itemId = record.data.identifier!;
    const links = files
      .filter(file => typeof file.name === 'string' && (/_djvu\.txt$/i.test(file.name) || /\.pdf$/i.test(file.name)))
      .map(file => `https://archive.org/download/${encodeURIComponent(itemId)}/${encodeURIComponent(file.name)}`);
    return ok(links);
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Official Advanced Search and Item Metadata APIs are used.', 'mediatype:texts, OCR, and access-restricted flags do not themselves establish rights or loan availability.', 'Local copies require explicit public-domain or open-license evidence plus a listed OCR file.']);
  }
}

export class WikisourceConnector implements LibraryConnector {
  readonly source: LibrarySource = 'wikisource';

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    try {
      return ok((await searchWikisource(query, cap(limit))).map(result => mapWikisourceResult(result, this.source)));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator) { return this.getMetadata(locator); }

  async getMetadata(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const record = locator.record;
    const pageTitle = record?.pageTitle || locator.pageTitle;
    if (!pageTitle) return failed(new Error('Wikisource requires a page title'));
    const langHint = record?.language || locator.language;
    const isEn =
      langHint?.toLowerCase().startsWith('en') ||
      (!/[\u4e00-\u9fff]/.test(pageTitle) && /[a-zA-Z]{2,}/.test(pageTitle));
    const host = isEn ? 'en.wikisource.org' : 'zh.wikisource.org';
    const sourceUrl = `https://${host}/wiki/${encodeURIComponent(pageTitle)}`;
    return ok(baseRecord(this.source, {
      id: record?.id || `wikisource:${pageTitle}`,
      externalId: record?.externalId || pageTitle,
      title: record?.title || pageTitle,
      author: record?.author || (isEn ? 'Wikisource · Public Domain' : '维基文库 · 公版文献'),
      language: isEn ? 'en' : 'zh',
      pageTitle,
      sourceUrl,
      textUrl: sourceUrl,
      rights: RightsCategory.PUBLIC_DOMAIN,
      rightsNote: 'Wikisource public-domain edition.',
      availability: 'provider-full-view',
      canImport: true
    }));
  }

  async getAvailability(_locator: BookLocator) { return unsupported('Wikisource has no universal borrowability API.'); }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const pageTitle = locator.record?.pageTitle || locator.pageTitle;
    if (!pageTitle) return failed(new Error('Wikisource requires a page title'));
    const langHint = locator.record?.language || locator.language;
    try {
      return ok(await fetchWikisourceFullText(pageTitle, langHint));
    } catch (error) {
      return failed(error);
    }
  }

  async getDownloadLinks(_locator: BookLocator) { return unsupported<string[]>('Wikisource download links are not exposed.'); }

  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Chinese and English Wikisource public-domain library connector.']);
  }
}

export class ArabicWikisourceConnector extends WikisourceConnector {
  readonly source = 'ar_wikisource' as const;

  async search(query: string, limit = 8): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    try {
      return ok((await searchArabicWikisource(query, cap(limit))).map(result => mapWikisourceResult(result, this.source)));
    } catch (error) {
      return failed(error);
    }
  }

  async getMetadata(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const record = locator.record;
    const pageTitle = record?.pageTitle || locator.pageTitle;
    if (!pageTitle) return failed(new Error('Arabic Wikisource requires a page title'));
    const sourceUrl = `https://ar.wikisource.org/wiki/${encodeURIComponent(pageTitle)}`;
    return ok(baseRecord(this.source, {
      id: record?.id || `ar_wikisource:${pageTitle}`,
      externalId: record?.externalId || pageTitle,
      title: record?.title || pageTitle,
      author: record?.author || 'المكتبة العربية · Arabic Wikisource',
      language: 'ar',
      pageTitle,
      sourceUrl,
      textUrl: sourceUrl,
      rights: RightsCategory.PUBLIC_DOMAIN,
      rightsNote: 'Arabic Wikisource public-domain edition.',
      availability: 'provider-full-view',
      canImport: true
    }));
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const pageTitle = locator.record?.pageTitle || locator.pageTitle;
    if (!pageTitle) return failed(new Error('Arabic Wikisource requires a page title'));
    try {
      return ok(await fetchArabicWikisourceFullText(pageTitle));
    } catch (error) {
      return failed(error);
    }
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Existing Arabic Wikisource search is preserved.', 'Search results link to the official page; local copying is disabled until page-specific rights are established.']);
  }
}

export class LocConnector implements LibraryConnector {
  readonly source = 'loc' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const params = new URLSearchParams({ q: query.trim(), fo: 'json', c: String(cap(limit)) });
      const response = JSON.parse(await requestText(this.source, `https://www.loc.gov/books/?${params.toString()}`));
      const items: any[] = response?.content?.results || [];
      return ok(items.slice(0, cap(limit)).map((item: any) => {
        const itemUrl = typeof item.url === 'string' && item.url.startsWith('//') ? `https:${item.url}` : String(item.url || 'https://www.loc.gov/books/');
        const subjects = textList(item.subject);
        return baseRecord(this.source, {
          id: `loc:${item.id || itemUrl}`,
          externalId: String(item.id || itemUrl),
          title: item.title || 'Untitled',
          author: textList(item.contributor)[0] || 'Unknown Author',
          authors: textList(item.contributor),
          language: textList(item.language)[0] || 'und',
          year: item.date ? String(item.date) : undefined,
          coverImage: textList(item.image_url)[0],
          sourceUrl: itemUrl,
          description: textList(item.description)[0] || 'Library of Congress catalog record. Rights are stated per item on the official page.',
          rights: RightsCategory.METADATA_ONLY,
          rightsNote: 'Library of Congress discovery record. Item-level rights (public domain, restrictions) must be checked on the official item page; no local copy is enabled.',
          availability: item.digitized ? 'provider-digitized' : 'official-source-only',
          canImport: false,
          metadata: { subjects, digitized: item.digitized === true, access_restricted: item.access_restricted === true }
        });
      }));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const record = locator.record;
    if (record && record.source === this.source) return ok(record);
    return failed(new Error('Library of Congress record lookup requires a search result record'));
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(_locator: BookLocator) { return unsupported('Library of Congress metadata does not establish borrowability or redistribution rights.'); }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Library of Congress discovery metadata does not grant local full-text access; use the official item page.'); }
  async getDownloadLinks(_locator: BookLocator) { return unsupported<string[]>('Download links are not exposed; item rights vary and must be checked on loc.gov.'); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, ['Uses the public loc.gov JSON API (no key).', 'Discovery metadata only; digitized public-domain items are read on loc.gov.']);
  }
}

export class ShamelaConnector implements LibraryConnector {
  readonly source = 'shamela' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return ok([]);
    if (!containsArabicScript(normalizedQuery)) {
      return unsupported('Shamela search expects an Arabic query; this source was not queried for a non-Arabic search to avoid misleading matches.');
    }
    try {
      const payload = await callShamelaSearch(normalizedQuery);
      const hits = Array.isArray(payload.layers)
        ? payload.layers.flatMap((layer: any) => Array.isArray(layer?.results) ? layer.results : [])
        : [];
      const seenBooks = new Set<string>();
      const records: ExternalLibraryRecord[] = [];
      for (const hit of hits) {
        const bookId = Number(hit?.book_id);
        const pageId = Number(hit?.page_id);
        if (!Number.isSafeInteger(bookId) || bookId < 1 || !Number.isSafeInteger(pageId) || pageId < 1) continue;
        if (typeof hit?.title !== 'string' || !hit.title.trim() || seenBooks.has(String(bookId))) continue;
        seenBooks.add(String(bookId));
        const externalId = `${bookId}/${pageId}`;
        records.push(baseRecord(this.source, {
          id: `shamela:${bookId}:${pageId}`,
          externalId,
          identifier: externalId,
          title: hit.title.trim(),
          author: typeof hit.author === 'string' && hit.author.trim() && hit.author.trim() !== '-' ? hit.author.trim() : 'Unknown Author',
          language: 'ar',
          description: '',
          sourceUrl: `https://shamela.ws/book/${bookId}/${pageId}`,
          rights: RightsCategory.UNKNOWN,
          rightsNote: 'The official read-only MCP supports discovery, but this edition’s reuse rights are not verified. Read on the official page and check item-level terms before copying.',
          availability: 'official-source-only',
          canImport: false,
          metadata: { resourceType: 'book-page', bookId, pageId }
        }));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator) { return this.getMetadata(locator); }

  async getMetadata(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const existing = locator.record?.source === this.source ? locator.record : undefined;
    const rawId = existing?.externalId || locator.identifier || locator.id || '';
    const match = /^(?:shamela:)?(\d+)[:/](\d+)$/.exec(rawId);
    if (!match) return failed(new Error('Shamela requires a numeric book/page identifier from an official search result.'));
    const bookId = Number(match[1]);
    const pageId = Number(match[2]);
    if (!Number.isSafeInteger(bookId) || bookId < 1 || !Number.isSafeInteger(pageId) || pageId < 1) {
      return failed(new Error('Invalid Shamela book/page identifier.'));
    }
    const externalId = `${bookId}/${pageId}`;
    return ok(baseRecord(this.source, {
      id: existing?.id || `shamela:${bookId}:${pageId}`,
      externalId,
      identifier: externalId,
      title: existing?.title || 'Shamela book page',
      author: existing?.author || 'Unknown Author',
      language: 'ar',
      sourceUrl: `https://shamela.ws/book/${bookId}/${pageId}`,
      rights: RightsCategory.UNKNOWN,
      rightsNote: 'Metadata comes from an official search citation; reuse rights have not been verified.',
      availability: 'official-source-only',
      canImport: false,
      metadata: { resourceType: 'book-page', bookId, pageId }
    }));
  }

  async getAvailability(_locator: BookLocator) {
    return unsupported('The Shamela MCP guide does not document a borrowability or availability lookup.');
  }

  async getFullText(_locator: BookLocator) {
    return unsupported('In-app full-text retrieval and copying are not enabled; use the official Shamela page. Search responses are not retained.');
  }

  async getDownloadLinks(_locator: BookLocator) {
    return unsupported('Shamela download links are not exposed by this connector; use the official site and check its terms.');
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official Shamela read-only MCP endpoint documented at https://shamela.ws/mcp-guide/.',
      'The official guide describes free read-only access without an API key or a Shamela account.',
      'An official Shamela API key (apply via mail@shamela.ws) may optionally be configured server-side as SHAMELA_API_KEY for future official-API use; the key is never sent to the browser and the no-key MCP channel remains the fallback.',
      'Only book/author/page metadata and official citation URLs are returned; response bodies are not cached, retained, or imported, and item-level rights remain UNKNOWN.'
    ]);
  }
}

function mapWikisourceResult(result: BookSearchResult, source: LibrarySource): ExternalLibraryRecord {
  const host =
    source === 'ar_wikisource'
      ? 'ar.wikisource.org'
      : result.language?.startsWith('en')
        ? 'en.wikisource.org'
        : 'zh.wikisource.org';
  const pageTitle = result.pageTitle || result.title;
  const sourceUrl = `https://${host}/wiki/${encodeURIComponent(pageTitle)}`;
  return baseRecord(source, {
    id: result.id,
    externalId: result.id,
    title: result.title,
    author: result.author || 'Unknown Author',
    language: result.language || (source === 'ar_wikisource' ? 'ar' : 'zh'),
    year: result.year,
    description: result.description,
    pageTitle,
    identifier: result.identifier,
    sourceUrl,
    textUrl: sourceUrl,
    rights: RightsCategory.PUBLIC_DOMAIN,
    rightsNote: 'Wikisource public-domain edition.',
    availability: 'provider-full-view',
    canImport: true,
    legacy: result
  });
}

/** http/https provider link validator (some DOAJ publisher full-text links are http-only). */
function providerHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function mapDoajArticle(item: any): ExternalLibraryRecord | undefined {
  const bib = item?.bibjson;
  const id = typeof item?.id === 'string' && /^[a-z0-9]{16,64}$/i.test(item.id) ? item.id : undefined;
  if (!bib || typeof bib !== 'object' || !id) return undefined;
  const title = typeof bib.title === 'string' && bib.title.trim() ? bib.title.trim() : 'Untitled DOAJ article';
  const authors = Array.isArray(bib.author)
    ? bib.author.map((author: any) => author?.name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const identifiers = Array.isArray(bib.identifier) ? bib.identifier : [];
  const doi = normalizeAcademicDoi(identifiers.find((entry: any) => entry?.type === 'doi')?.id);
  const links = Array.isArray(bib.link) ? bib.link : [];
  const pdfLink = links.find((link: any) => String(link?.content_type || '').toLowerCase() === 'application/pdf');
  const htmlLink = links.find((link: any) => String(link?.content_type || '').toLowerCase() === 'text/html');
  const pdfUrl = providerHttpUrl(pdfLink?.url);
  const providerFullTextUrl = providerHttpUrl(htmlLink?.url);
  const journal = bib.journal && typeof bib.journal === 'object' ? bib.journal : {};
  const subjects = Array.isArray(bib.subject)
    ? bib.subject.map((entry: any) => entry?.term).filter((term: unknown): term is string => typeof term === 'string' && !!term.trim())
    : [];
  const language = Array.isArray(journal.language) && typeof journal.language[0] === 'string' ? journal.language[0] : 'und';
  return baseRecord('doaj', {
    id: `doaj:${id}`,
    externalId: id,
    title,
    author: authors[0] || 'Unknown Author',
    authors,
    language,
    year: bib.year ? String(bib.year) : undefined,
    publisher: typeof journal.publisher === 'string' ? journal.publisher : typeof journal.title === 'string' ? journal.title : undefined,
    doi,
    description: typeof bib.abstract === 'string' ? bib.abstract.replace(/\s+/g, ' ').trim().slice(0, 3000) : '',
    sourceUrl: `https://doaj.org/article/${id}`,
    providerFullTextUrl,
    pdfUrl,
    rights: RightsCategory.OPEN_ACCESS,
    rightsNote: pdfUrl
      ? 'DOAJ indexes only vetted open-access journals and links the publisher’s official PDF. The article-level license controls reuse; in-site import keeps a personal reading copy of the official open-access PDF.'
      : 'DOAJ indexes only vetted open-access journals. This record links the publisher’s full-text page; no official PDF direct link was reported, so in-site PDF import is not enabled.',
    availability: pdfUrl ? 'provider-download' : providerFullTextUrl ? 'provider-full-view' : 'official-source-only',
    canImport: !!pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { subjects, journalTitle: journal.title, keywords: Array.isArray(bib.keywords) ? bib.keywords : undefined }
  });
}

export class DoajConnector implements LibraryConnector {
  readonly source = 'doaj' as const;

  private async searchArticles(query: string, limit: number): Promise<ExternalLibraryRecord[]> {
    const url = `${SOURCE_CONFIG[this.source].api}/${encodeURIComponent(query)}?pageSize=${cap(limit)}`;
    const response = JSON.parse(await requestText(this.source, url));
    if (!Array.isArray(response?.results)) throw new Error('DOAJ response did not contain a results array.');
    return response.results.slice(0, cap(limit))
      .map(mapDoajArticle)
      .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record);
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const doi = normalizeAcademicDoi(query);
      const author = query.trim().match(/^author\s*:\s*(.+)$/i)?.[1];
      const term = doi ? `doi:${doi}` : author ? `bibjson.author.name:"${author.replace(/"/g, '').trim()}"` : query.trim();
      return ok(await this.searchArticles(term, limit));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || locator.identifier || locator.id);
    const rawId = locator.record?.externalId || locator.id || '';
    try {
      if (doi) {
        const record = (await this.searchArticles(`doi:${doi}`, 1))[0];
        if (record) return ok(record);
      }
      if (/^[a-z0-9]{16,64}$/i.test(rawId)) {
        const response = JSON.parse(await requestText(this.source, `https://doaj.org/api/articles/${encodeURIComponent(rawId)}`));
        const record = mapDoajArticle(response?.bibjson ? response : response?.results?.[0]);
        if (record) return ok(record);
      }
      return failed(new Error('DOAJ requires a valid article ID or DOI.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the DOAJ article.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-article-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('DOAJ full text is the publisher’s official PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the DOAJ article.');
    if (!result.data.pdfUrl) return unsupported<string[]>('DOAJ reports no official PDF direct link for this article; use the publisher full-text page.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official DOAJ API (free, no key required for search) over vetted open-access journals only.',
      'In-site PDF import is enabled only when the DOAJ record carries a publisher PDF direct link; the article-level license still controls reuse.'
    ]);
  }
}

const SEMANTIC_SCHOLAR_FIELDS = 'title,abstract,year,venue,authors,externalIds,isOpenAccess,openAccessPdf,fieldsOfStudy,publicationTypes';

function semanticScholarHeaders(): Record<string, string> | undefined {
  const key = process.env.SEMANTIC_SCHOLAR_API_KEY?.trim();
  return key ? { 'x-api-key': key } : undefined;
}

function mapSemanticScholarPaper(paper: any): ExternalLibraryRecord | undefined {
  const paperId = typeof paper?.paperId === 'string' && /^[a-f0-9]{40}$/i.test(paper.paperId) ? paper.paperId : undefined;
  if (!paperId) return undefined;
  const authors = Array.isArray(paper.authors)
    ? paper.authors.map((author: any) => author?.name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const doi = normalizeAcademicDoi(paper.externalIds?.DOI);
  const isOpenAccess = paper.isOpenAccess === true;
  const pdfUrl = isOpenAccess ? academicHttpsUrl(paper.openAccessPdf?.url) : undefined;
  const subjects = Array.isArray(paper.fieldsOfStudy)
    ? paper.fieldsOfStudy.filter((field: unknown): field is string => typeof field === 'string' && !!field.trim())
    : [];
  return baseRecord('semanticscholar', {
    id: `semanticscholar:${paperId}`,
    externalId: paperId,
    title: typeof paper.title === 'string' && paper.title.trim() ? paper.title.trim() : 'Untitled paper',
    author: authors[0] || 'Unknown Author',
    authors,
    language: 'und',
    year: paper.year ? String(paper.year) : undefined,
    publisher: typeof paper.venue === 'string' && paper.venue ? paper.venue : undefined,
    doi,
    description: typeof paper.abstract === 'string' ? paper.abstract.replace(/\s+/g, ' ').trim().slice(0, 3000) : '',
    sourceUrl: `https://www.semanticscholar.org/paper/${paperId}`,
    providerFullTextUrl: pdfUrl,
    pdfUrl,
    rights: isOpenAccess ? RightsCategory.OPEN_ACCESS : RightsCategory.METADATA_ONLY,
    rightsNote: pdfUrl
      ? 'Semantic Scholar reports an open-access PDF for this paper. The paper-level license controls reuse; in-site import keeps a personal reading copy of the official open-access PDF.'
      : 'Semantic Scholar provides discovery metadata for this paper; no open-access PDF was reported, so in-site PDF import is not enabled.',
    availability: pdfUrl ? 'provider-download' : 'metadata-only',
    canImport: !!pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { subjects, isOpenAccess, openAccessStatus: paper.openAccessPdf?.status, publicationTypes: paper.publicationTypes }
  });
}

export class SemanticScholarConnector implements LibraryConnector {
  readonly source = 'semanticscholar' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const doi = normalizeAcademicDoi(query);
      if (doi) {
        const result = await this.getBook({ doi });
        return result.status === 'ok' && result.data ? ok([result.data]) : propagateFailure<ExternalLibraryRecord[]>(result, 'Semantic Scholar DOI lookup failed.');
      }
      const url = new URL(`${SOURCE_CONFIG[this.source].api}/paper/search`);
      url.searchParams.set('query', query.trim());
      url.searchParams.set('limit', String(cap(limit)));
      url.searchParams.set('fields', SEMANTIC_SCHOLAR_FIELDS);
      const response = JSON.parse(await requestText(this.source, url.toString(), 10_000, url.toString(), semanticScholarHeaders()));
      if (!Array.isArray(response?.data)) throw new Error('Semantic Scholar response did not contain a data array.');
      return ok(response.data.slice(0, cap(limit))
        .map(mapSemanticScholarPaper)
        .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.id || '';
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || locator.identifier);
    const paperRef = /^[a-f0-9]{40}$/i.test(rawId) ? rawId : doi ? `DOI:${doi}` : undefined;
    if (!paperRef) return failed(new Error('Semantic Scholar requires a valid paper ID or DOI.'));
    try {
      const url = new URL(`${SOURCE_CONFIG[this.source].api}/paper/${encodeURIComponent(paperRef)}`);
      url.searchParams.set('fields', SEMANTIC_SCHOLAR_FIELDS);
      const response = JSON.parse(await requestText(this.source, url.toString(), 10_000, url.toString(), semanticScholarHeaders()));
      const record = mapSemanticScholarPaper(response);
      return record ? ok(record) : failed(new Error('Semantic Scholar paper was not found.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Semantic Scholar paper.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-paper-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Semantic Scholar full text is the official open-access PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Semantic Scholar paper.');
    if (!result.data.pdfUrl) return unsupported<string[]>('Semantic Scholar reports no open-access PDF for this paper; use the official record page.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official Semantic Scholar Academic Graph API. An optional server-side SEMANTIC_SCHOLAR_API_KEY raises rate limits; it is sent as an x-api-key header and never exposed to the browser.',
      'In-site PDF import is enabled only when Semantic Scholar reports an open-access PDF URL for the paper; the paper-level license still controls reuse.'
    ]);
  }
}

function coreHeaders(): Record<string, string> | undefined {
  const key = process.env.CORE_API_KEY?.trim();
  return key ? { Authorization: `Bearer ${key}` } : undefined;
}

function mapCoreWork(work: any): ExternalLibraryRecord | undefined {
  const id = typeof work?.id === 'number' || (typeof work?.id === 'string' && /^\d+$/.test(work.id)) ? String(work.id) : undefined;
  if (!id) return undefined;
  const authors = Array.isArray(work.authors)
    ? work.authors.map((author: any) => author?.name).filter((name: unknown): name is string => typeof name === 'string' && !!name.trim())
    : [];
  const doi = normalizeAcademicDoi(work.doi);
  const pdfUrl = academicHttpsUrl(work.downloadUrl);
  const languageCode = work.language && typeof work.language === 'object' && typeof work.language.code === 'string' ? work.language.code : undefined;
  const subjects = Array.isArray(work.fieldOfStudy)
    ? work.fieldOfStudy.filter((field: unknown): field is string => typeof field === 'string' && !!field.trim())
    : [];
  const journalTitle = Array.isArray(work.journals) ? work.journals.find((journal: any) => typeof journal?.title === 'string')?.title : undefined;
  return baseRecord('core', {
    id: `core:${id}`,
    externalId: id,
    title: typeof work.title === 'string' && work.title.trim() ? work.title.trim() : 'Untitled CORE work',
    author: authors[0] || 'Unknown Author',
    authors,
    language: languageCode || 'und',
    year: work.yearPublished ? String(work.yearPublished) : undefined,
    publisher: typeof work.publisher === 'string' && work.publisher ? work.publisher : journalTitle,
    doi,
    description: typeof work.abstract === 'string' ? work.abstract.replace(/\s+/g, ' ').trim().slice(0, 3000) : '',
    sourceUrl: `https://core.ac.uk/works/${id}`,
    providerFullTextUrl: pdfUrl,
    pdfUrl,
    rights: RightsCategory.OPEN_ACCESS,
    rightsNote: pdfUrl
      ? 'CORE aggregates open-access research outputs and links the official PDF. The work-level license controls reuse; in-site import keeps a personal reading copy of the official open-access PDF.'
      : 'CORE aggregates open-access research outputs. This record reports no PDF direct link, so in-site PDF import is not enabled.',
    availability: pdfUrl ? 'provider-download' : 'official-source-only',
    canImport: !!pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    metadata: { subjects, journalTitle, documentType: work.documentType, sourceFulltextUrls: Array.isArray(work.sourceFulltextUrls) ? work.sourceFulltextUrls.slice(0, 3) : undefined }
  });
}

export class CoreConnector implements LibraryConnector {
  readonly source = 'core' as const;

  private async searchWorks(query: string, limit: number): Promise<ExternalLibraryRecord[]> {
    const url = new URL(`${SOURCE_CONFIG[this.source].api}/search/works`);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(cap(limit)));
    const response = JSON.parse(await requestText(this.source, url.toString(), 15_000, url.toString(), coreHeaders()));
    if (!Array.isArray(response?.results)) throw new Error('CORE response did not contain a results array.');
    return response.results.slice(0, cap(limit))
      .map(mapCoreWork)
      .filter((record: ExternalLibraryRecord | undefined): record is ExternalLibraryRecord => !!record);
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const doi = normalizeAcademicDoi(query);
      return ok(await this.searchWorks(doi ? `doi:"${doi}"` : query.trim(), limit));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.id || '';
    const doi = normalizeAcademicDoi(locator.record?.doi || locator.doi || locator.identifier);
    try {
      if (/^\d+$/.test(rawId)) {
        const url = `${SOURCE_CONFIG[this.source].api}/works/${encodeURIComponent(rawId)}`;
        const response = JSON.parse(await requestText(this.source, url, 15_000, url, coreHeaders()));
        const record = mapCoreWork(response);
        if (record) return ok(record);
      }
      if (doi) {
        const record = (await this.searchWorks(`doi:"${doi}"`, 1))[0];
        if (record) return ok(record);
      }
      return failed(new Error('CORE requires a valid work ID or DOI.'));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the CORE work.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-work-license', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('CORE full text is the official open-access PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the CORE work.');
    if (!result.data.pdfUrl) return unsupported<string[]>('CORE reports no PDF direct link for this work; use the official CORE record page.');
    return ok([result.data.pdfUrl]);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the official CORE API v3 over aggregated open-access research outputs. Search works without a key at a lower shared rate; an optional server-side CORE_API_KEY (free registration) raises limits and is sent as a Bearer header, never exposed to the browser.',
      'In-site PDF import is enabled only when CORE reports a PDF download URL for the work; the work-level license still controls reuse.'
    ]);
  }
}

function validHindawiId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  const urlMatch = value.match(/hindawi\.org\/books\/(\d{6,10})/i);
  const id = urlMatch?.[1] || value.replace(/^hindawi:/i, '');
  return /^\d{6,10}$/.test(id) ? id : undefined;
}

function hindawiRecord(id: string, title: string, author?: string): ExternalLibraryRecord {
  return baseRecord('hindawi', {
    id: `hindawi:${id}`,
    externalId: id,
    title: title.trim() || `Hindawi book ${id}`,
    author: author?.trim() || 'Unknown Author',
    language: 'ar',
    description: '',
    sourceUrl: `https://www.hindawi.org/books/${id}/`,
    pdfUrl: `https://downloads.hindawi.org/books/${id}.pdf`,
    epubUrl: `https://www.hindawi.org/books/${id}.epub`,
    rights: RightsCategory.OPEN_ACCESS,
    rightsNote: 'Hindawi Foundation publishes this book for free download (PDF/EPUB) under its publisher terms; per-book rights vary (public domain, CC, or author-approved free editions). In-site import keeps a personal reading copy of the official free PDF.',
    availability: 'provider-download',
    canImport: true,
    downloadLinks: [`https://downloads.hindawi.org/books/${id}.pdf`],
    metadata: { resourceType: 'book' }
  });
}

function parseHindawiSearchHtml(html: string, limit: number): ExternalLibraryRecord[] {
  const seen = new Set<string>();
  const records: ExternalLibraryRecord[] = [];
  const linkPattern = /<a\b[^>]*href=["'](?:https?:\/\/www\.hindawi\.org)?\/books\/(\d{6,10})\/?["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(linkPattern)) {
    const id = match[1];
    if (seen.has(id)) continue;
    const innerText = decodeXml(match[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const titleAttr = attr(match[0], 'title');
    const title = innerText.length >= 2 ? innerText : (titleAttr || '').trim();
    if (!title || /^(?:تحميل|قراءة|download|read)$/i.test(title)) continue;
    seen.add(id);
    records.push(hindawiRecord(id, title.slice(0, 300)));
    if (records.length >= cap(limit)) break;
  }
  return records;
}

export class HindawiConnector implements LibraryConnector {
  readonly source = 'hindawi' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const url = `${SOURCE_CONFIG[this.source].api}?q=${encodeURIComponent(query.trim())}`;
      const html = await requestText(this.source, url, 15_000);
      return ok(parseHindawiSearchHtml(html, limit));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = validHindawiId(locator.record?.externalId || locator.identifier || locator.id);
    if (!id) return failed(new Error('Hindawi requires a numeric book ID from an official Hindawi book URL.'));
    const pageUrl = `https://www.hindawi.org/books/${id}/`;
    try {
      const html = await requestText(this.source, pageUrl, 15_000);
      const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1]
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1];
      const docTitle = xmlText(html, 'title');
      const metaAuthor = html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const byline = decodeXml(html.replace(/<[^>]+>/g, ' ')).match(/تأليف\s*[:：]?\s*([^\n\r<]{2,80})/)?.[1]?.trim();
      const title = decodeXml((ogTitle || docTitle || '').trim()).replace(/\s*\|\s*مؤسسة هنداوي.*$/u, '').trim();
      return ok(hindawiRecord(id, title || locator.record?.title || `Hindawi book ${id}`, metaAuthor ? decodeXml(metaAuthor.trim()) : byline));
    } catch {
      // The book page may be unreachable while the official download host is
      // up; verify the deterministic official PDF exists before importing.
      try {
        const head = await fetch(`https://downloads.hindawi.org/books/${id}.pdf`, {
          method: 'HEAD',
          headers: { 'User-Agent': userAgent() },
          signal: AbortSignal.timeout(10_000)
        });
        if (head.ok) return ok(hindawiRecord(id, locator.record?.title || `Hindawi book ${id}`, locator.record?.author));
      } catch { /* fall through to failure */ }
      return failed(new Error('Could not verify the Hindawi book page or its official PDF.'));
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Hindawi book.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-publisher-terms', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Hindawi full text is the official free PDF/EPUB; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Hindawi book.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Hindawi Foundation (مؤسسة هنداوي) is a non-profit publisher offering its Arabic books as free official PDF/EPUB downloads; there is no public API, so search reads the official site search page and book pages only.',
      'PDF links use the official downloads.hindawi.org pattern. Per-book rights vary (public domain, CC, or author-approved free editions); in-site import keeps a personal reading copy.'
    ]);
  }
}

function turathRecord(bookId: number, title: string, author: string, description = ''): ExternalLibraryRecord {
  return baseRecord('turath', {
    id: `turath:${bookId}`,
    externalId: String(bookId),
    identifier: String(bookId),
    title: title.trim() || `Turath book ${bookId}`,
    author: author.trim() && author.trim() !== '-' ? author.trim() : 'Unknown Author',
    language: 'ar',
    description: description.slice(0, 400),
    sourceUrl: `https://turath.io/book/${bookId}`,
    providerFullTextUrl: `https://turath.io/book/${bookId}`,
    rights: RightsCategory.OPEN_LICENSE,
    rightsNote: 'Turath.io (Nuqayah) provides a free public API for classical Arabic texts; the underlying works are classical public-domain texts, while modern editorial additions remain their editors’ rights. In-site import keeps a personal reading copy.',
    availability: 'open-access',
    canImport: true,
    metadata: { resourceType: 'book', bookId }
  });
}

function stripTurathHtml(value: string): string {
  return decodeXml(value.replace(/<[^>]+>/g, '')).replace(/\s+\n/g, '\n').trim();
}

export class TurathConnector implements LibraryConnector {
  readonly source = 'turath' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return ok([]);
    if (!containsArabicScript(normalizedQuery)) {
      return unsupported('Turath.io search expects an Arabic query; this source was not queried for a non-Arabic search to avoid misleading matches.');
    }
    try {
      const url = `${SOURCE_CONFIG[this.source].api}/search?q=${encodeURIComponent(normalizedQuery)}&ver=3`;
      const payload = JSON.parse(await requestText(this.source, url, 12_000));
      const hits = Array.isArray(payload?.data) ? payload.data : [];
      const seenBooks = new Set<number>();
      const records: ExternalLibraryRecord[] = [];
      for (const hit of hits) {
        const bookId = Number(hit?.book_id);
        if (!Number.isSafeInteger(bookId) || bookId < 1 || seenBooks.has(bookId)) continue;
        let meta: any = {};
        try { meta = typeof hit?.meta === 'string' ? JSON.parse(hit.meta) : (hit?.meta || {}); } catch { meta = {}; }
        const title = typeof meta.book_name === 'string' ? meta.book_name : '';
        if (!title.trim()) continue;
        seenBooks.add(bookId);
        records.push(turathRecord(bookId, title, typeof meta.author_name === 'string' ? meta.author_name : ''));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.identifier || locator.id || '';
    const bookId = Number(String(rawId).replace(/^turath:/, ''));
    if (!Number.isSafeInteger(bookId) || bookId < 1) return failed(new Error('Turath requires a numeric book ID from an official Turath search result.'));
    try {
      const payload = JSON.parse(await requestText(this.source, `${SOURCE_CONFIG[this.source].api}/book?id=${bookId}&ver=3`, 12_000));
      const meta = payload?.meta || {};
      const name = typeof meta.name === 'string' ? meta.name : '';
      if (!name.trim()) return failed(new Error('Turath returned no book metadata for this ID.'));
      const info = typeof meta.info === 'string' ? meta.info : '';
      const authorMatch = info.match(/المؤلف\s*[:：]\s*([^\n\r]+)/u)?.[1]?.trim() || '';
      return ok(turathRecord(bookId, name, authorMatch || locator.record?.author || '', info));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Turath book.');
    return ok({ rights: result.data.rights, reuse: 'free-public-api-classical-text', canImport: result.data.canImport });
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const bookResult = await this.getBook(locator);
    if (bookResult.status !== 'ok' || !bookResult.data) return propagateFailure<FullText>(bookResult, 'Could not verify the Turath book.');
    const bookId = Number(bookResult.data.externalId);
    const MAX_PAGES = 300;
    const CONCURRENCY = 8;
    const pageTexts: string[] = [];
    let exhausted = false;
    for (let start = 1; start <= MAX_PAGES && !exhausted; start += CONCURRENCY) {
      const batch = await Promise.all(Array.from({ length: CONCURRENCY }, async (_, offset) => {
        const pg = start + offset;
        if (pg > MAX_PAGES) return '';
        try {
          const res = await fetch(`${SOURCE_CONFIG[this.source].api}/page?book_id=${bookId}&pg=${pg}&ver=3`, {
            headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
            signal: AbortSignal.timeout(15_000)
          });
          if (!res.ok) return '';
          const payload: any = await res.json().catch(() => null);
          return typeof payload?.text === 'string' ? stripTurathHtml(payload.text) : '';
        } catch { return ''; }
      }));
      for (const text of batch) {
        if (!text) { exhausted = true; break; }
        pageTexts.push(text);
      }
    }
    if (pageTexts.length === 0) return failed(new Error('Turath returned no readable pages for this book.'));
    const chapters: Array<{ title: string; content: string }> = [];
    const PAGES_PER_CHAPTER = 20;
    for (let i = 0; i < pageTexts.length; i += PAGES_PER_CHAPTER) {
      chapters.push({ title: `الصفحات ${i + 1}–${Math.min(i + PAGES_PER_CHAPTER, pageTexts.length)}`, content: pageTexts.slice(i, i + PAGES_PER_CHAPTER).join('\n\n') });
    }
    return ok({ title: bookResult.data.title, author: bookResult.data.author, chapters });
  }

  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Turath book.');
    return ok([result.data.sourceUrl]);
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Turath.io (Nuqayah) offers a free, key-less public API over 8,500+ classical Arabic books with full-text search and per-page text.',
      'There is no official PDF; in-site reading uses the API text. Very long books import up to 300 pages per import.'
    ]);
  }
}

function islamHouseRecord(item: any): ExternalLibraryRecord | null {
  const id = Number(item?.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const title = String(item?.title || '').trim();
  if (!title) return null;
  const attachments = Array.isArray(item?.attachments) ? item.attachments : [];
  const pdfAtt = attachments.find((a: any) => String(a?.extension_type || '').toUpperCase() === 'PDF' && typeof a?.url === 'string' && a.url.startsWith('https://'));
  const authors = Array.isArray(item?.prepared_by)
    ? item.prepared_by.map((p: any) => String(p?.title || '').trim()).filter(Boolean).join(' · ')
    : '';
  const pdfUrl = pdfAtt ? String(pdfAtt.url) : undefined;
  return baseRecord('islamhouse', {
    id: `islamhouse:${id}`,
    externalId: String(id),
    identifier: String(id),
    title,
    author: authors || 'Unknown Author',
    language: typeof item?.source_language === 'string' ? item.source_language : 'ar',
    description: String(item?.description || '').trim().slice(0, 400),
    sourceUrl: `https://islamhouse.com/ar/books/${id}`,
    pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    rights: RightsCategory.OPEN_LICENSE,
    rightsNote: 'IslamHouse distributes these books free of charge through its official API and download host; per-item rights remain with their authors/publishers. In-site import keeps a personal reading copy.',
    availability: 'open-access',
    canImport: !!pdfUrl,
    metadata: { resourceType: 'book', islamHouseId: id, attachmentCount: attachments.length }
  });
}

export class IslamHouseConnector implements LibraryConnector {
  readonly source = 'islamhouse' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return ok([]);
    // The official API has no keyword-search endpoint; scan the Arabic books
    // category listing (newest first) and match title/author locally.
    try {
      const records: ExternalLibraryRecord[] = [];
      const needle = normalizedQuery.toLowerCase();
      for (let page = 1; page <= 4 && records.length < cap(limit); page += 1) {
        const url = `${SOURCE_CONFIG[this.source].api}/books/ar/ar/${page}/40/json`;
        const payload = JSON.parse(await requestText(this.source, url, 12_000));
        const rows = Array.isArray(payload?.data) ? payload.data : [];
        if (rows.length === 0) break;
        for (const row of rows) {
          const record = islamHouseRecord(row);
          if (!record) continue;
          if (`${record.title} ${record.author}`.toLowerCase().includes(needle)) records.push(record);
          if (records.length >= cap(limit)) break;
        }
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.identifier || locator.id || '';
    const id = Number(String(rawId).replace(/^islamhouse:/, ''));
    if (!Number.isSafeInteger(id) || id < 1) return failed(new Error('IslamHouse requires a numeric item ID from an official IslamHouse result.'));
    try {
      const payload = JSON.parse(await requestText(this.source, `${SOURCE_CONFIG[this.source].api}/get-item/${id}/ar/json`, 12_000));
      const record = islamHouseRecord(payload);
      if (!record) return failed(new Error('IslamHouse returned no book record for this ID.'));
      return ok(record);
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the IslamHouse book.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'free-official-distribution', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('IslamHouse full text is the official free PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the IslamHouse book.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'IslamHouse provides an official multilingual API; Arabic books carry official free PDF attachments on its download host.',
      'The API has no keyword-search endpoint, so search scans the Arabic books category listing and matches title/author; recall is limited to recent listings.'
    ]);
  }
}


// Standard Ebooks: OPDS feed requires Patrons Circle login (401, verified
// 2026-12-14), so search uses the public website search; downloads are the
// official free EPUB files. Works are public domain; SE production is CC0.
function standardEbooksRecord(slug: string, title: string, author: string, coverImage?: string): ExternalLibraryRecord {
  const file = slug.replace(/\//g, '_');
  return baseRecord('standardebooks', {
    id: `standardebooks:${slug}`,
    externalId: slug,
    title,
    author: author || 'Unknown Author',
    language: 'en',
    sourceUrl: `https://standardebooks.org/ebooks/${slug}`,
    coverImage,
    epubUrl: `https://standardebooks.org/ebooks/${slug}/downloads/${file}.epub`,
    downloadLinks: [`https://standardebooks.org/ebooks/${slug}/downloads/${file}.epub`],
    rights: RightsCategory.PUBLIC_DOMAIN,
    rightsNote: 'Standard Ebooks editions of public-domain works; production released under CC0. Official free EPUB download.',
    availability: 'provider-download',
    canImport: true,
    description: ''
  });
}

export class StandardEbooksConnector implements LibraryConnector {
  readonly source = 'standardebooks' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const html = await requestText(this.source, `https://standardebooks.org/ebooks?query=${encodeURIComponent(query.trim())}`);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      for (const li of html.matchAll(/<li typeof="schema:Book" about="\/ebooks\/([^"]+)">([\s\S]*?)<\/li>/g)) {
        const slug = li[1];
        if (seen.has(slug) || slug.split('/').length < 2) continue;
        seen.add(slug);
        const body = li[2];
        const title = decodeXml((body.match(/property="schema:name">([^<]+)<\/span>/)?.[1] || '').trim());
        if (!title) continue;
        const author = decodeXml((body.match(/class="author"[\s\S]*?property="schema:name">([^<]+)<\/span>/)?.[1] || '').trim());
        const cover = body.match(/srcset="([^"]*cover@2x\.jpg)/)?.[1]?.split(/\s+/)[0] || body.match(/<img[^>]+src="([^"]+cover[^"]*\.jpg)"/)?.[1];
        records.push(standardEbooksRecord(slug, title, author, cover ? `https://standardebooks.org${cover}` : undefined));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const slug = String(locator.externalId || locator.identifier || locator.id || locator.record?.externalId || '').replace(/^standardebooks:/, '').replace(/^\/?ebooks\//, '');
    if (!/^[a-z0-9-]+\/[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(slug)) return failed(new Error('Standard Ebooks requires an author/title slug'));
    try {
      const html = await requestText(this.source, `https://standardebooks.org/ebooks/${slug}`);
      const title = decodeXml((html.match(/property="schema:name">([^<]+)<\/span>/)?.[1] || locator.record?.title || '').trim());
      if (!title) return failed(new Error('Standard Ebooks record was not found'));
      const author = decodeXml((html.match(/class="author"[\s\S]*?property="schema:name">([^<]+)<\/span>/)?.[1] || locator.record?.author || '').trim());
      const cover = html.match(/<img[^>]+src="([^"]+cover@2x\.jpg)"/)?.[1] || locator.record?.coverImage;
      return ok(standardEbooksRecord(slug, title, author, cover && cover.startsWith('/') ? `https://standardebooks.org${cover}` : cover));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const result = await this.getBook(locator);
    if (result.status !== 'ok') return result;
    return ok({ read: 'provider-download', borrow: 'not-required-for-public-domain-items' });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Standard Ebooks full text is the official free EPUB; use the in-site EPUB import.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Standard Ebooks record.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Public website search (the OPDS feed requires a paid Patrons Circle login, so it is not used).',
      'Public-domain works, CC0 production, official free EPUB downloads with high-quality covers.'
    ]);
  }
}


// ---------------------------------------------------------------------------
// QuranGallery Shamela MCP (8,594+ classical Arabic works — zero-key JSON-RPC)
// ---------------------------------------------------------------------------
function parseQuranGalleryMarkdownBooks(md: string): Array<{ bookId: number; title: string; author: string; category: string; snippet: string }> {
  const sections = md.split(/\n(?=##\s+)/);
  const out: Array<{ bookId: number; title: string; author: string; category: string; snippet: string }> = [];
  for (const sec of sections) {
    const heading = sec.match(/^##\s+(.+?)\s+\(id=(\d+)\)/m);
    if (!heading) continue;
    const title = heading[1].replace(/\s+—\s+منزَّل.*$/u, "").trim();
    const bookId = Number(heading[2]);
    if (!title || !Number.isSafeInteger(bookId) || bookId < 1) continue;
    const authorMatch = sec.match(/^\*([^\n*]+)\*/m);
    const catMatch = sec.match(/^التصنيف:\s*([^\n]+)/m);
    const quoteMatch = sec.match(/^>\s*([^\n]+)/m);
    out.push({
      bookId,
      title,
      author: authorMatch ? authorMatch[1].trim() : "",
      category: catMatch ? catMatch[1].trim() : "",
      snippet: quoteMatch ? quoteMatch[1].replace(/<\/?mark>/gi, "").trim() : "",
    });
  }
  return out;
}

async function callQuranGalleryMcp(toolName: string, args: Record<string, unknown>, timeoutMs = 15_000): Promise<any> {
  const res = await fetch(SOURCE_CONFIG.qurangallery.api, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": userAgent(),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  if (!res.ok) throw new Error(`QuranGallery Shamela MCP HTTP ${res.status}`);
  return res.json();
}

export class QuranGalleryShamelaConnector implements LibraryConnector {
  readonly source = "qurangallery" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const env = await callQuranGalleryMcp("shamela_find", { query: q, kind: "book", limit: cap(limit) });
      const text = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "");
      const parsed = parseQuranGalleryMarkdownBooks(text);
      const records: ExternalLibraryRecord[] = parsed.slice(0, cap(limit)).map((b) =>
        baseRecord(this.source, {
          id: `qurangallery:${b.bookId}`,
          externalId: String(b.bookId),
          identifier: String(b.bookId),
          title: b.title,
          author: b.author || "مؤلف كلاسيكي",
          language: "ar",
          description: b.snippet.slice(0, 320),
          sourceUrl: `https://shamela.ws/book/${b.bookId}`,
          providerFullTextUrl: `https://shamela.ws/book/${b.bookId}`,
          textUrl: `https://qurangallery.com/mcp/shamela#book-${b.bookId}`,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "QuranGallery Shamela MCP classical catalog with verbatim in-app page reading.",
          availability: "open-access",
          canImport: true,
          metadata: { bookId: b.bookId, categories: b.category ? [b.category] : undefined },
        })
      );
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const raw = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^qurangallery:/, "").split(/[:/]/)[0];
    const bookId = Number(raw);
    if (!Number.isSafeInteger(bookId) || bookId < 1) return failed(new Error("Invalid QuranGallery Shamela book ID."));
    try {
      const env = await callQuranGalleryMcp("shamela_get_details", { book_id: bookId, include_cover: true });
      const sc = env?.result?.structuredContent || {};
      const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "");
      const title = String(sc.book_name || md.match(/^#\s+([^\n]+)/m)?.[1] || locator.record?.title || `كتاب ${bookId}`).trim();
      const author = String(
        sc.author_name ||
        md.match(/\*\*المؤلف\*\*:\s*([^\n]+)/)?.[1]?.replace(/\s*\(ت[^)]*\)/, "") ||
        locator.record?.author ||
        ""
      ).trim();
      const cover = typeof sc.cover_url === "string" && sc.cover_url.startsWith("https://") ? sc.cover_url : undefined;
      return ok(
        baseRecord(this.source, {
          id: `qurangallery:${bookId}`,
          externalId: String(bookId),
          identifier: String(bookId),
          title,
          author,
          language: "ar",
          coverImage: cover,
          sourceUrl: `https://shamela.ws/book/${bookId}`,
          providerFullTextUrl: `https://shamela.ws/book/${bookId}`,
          textUrl: `https://qurangallery.com/mcp/shamela#book-${bookId}`,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "QuranGallery Shamela MCP classical catalog with verbatim in-app page reading.",
          availability: "open-access",
          canImport: true,
          metadata: { bookId },
        })
      );
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" ? ok({ canImport: true, rights: RightsCategory.OPEN_ACCESS }) : propagateFailure<unknown>(r, "Unavailable");
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const bookRes = await this.getBook(locator);
    if (bookRes.status !== "ok" || !bookRes.data) return propagateFailure<FullText>(bookRes, "Could not resolve Shamela book.");
    const bookId = Number(bookRes.data.externalId);
    try {
      const env = await callQuranGalleryMcp("shamela_read", { book_id: bookId, start_page_id: 1, count: 14 }, 20_000);
      const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "").trim();
      if (!md || env?.result?.isError) return failed(new Error("QuranGallery Shamela returned empty text."));
      const sections = md.split(/\n(?=###\s+)/);
      const chapters: Array<{ title: string; content: string }> = [];
      let currentTitle = bookRes.data.title;
      let currentChunk = "";
      for (const part of sections) {
        const clean = part.replace(/^#[^\n]*\n/gm, "").replace(/^\*[^\n]+\*\n/gm, "").trim();
        if (!clean) continue;
        const heading = part.match(/^###\s+([^\n]+)/m)?.[1]?.trim();
        const body = part.replace(/^###\s+[^\n]+\n?/m, "").trim();
        if (!body) continue;
        if (currentChunk.length > 3500) {
          chapters.push({ title: currentTitle, content: currentChunk.trim() });
          currentTitle = heading || `القسم ${chapters.length + 1}`;
          currentChunk = body;
        } else {
          if (!currentChunk && heading) currentTitle = heading;
          currentChunk += (currentChunk ? "\n\n" : "") + (heading ? `【${heading}】\n` : "") + body;
        }
      }
      if (currentChunk.trim()) chapters.push({ title: currentTitle, content: currentChunk.trim() });
      if (chapters.length === 0) chapters.push({ title: bookRes.data.title, content: md });
      return ok({ title: bookRes.data.title, author: bookRes.data.author, chapters });
    } catch (error) {
      return failed(error);
    }
  }

  async getDownloadLinks() { return ok([]); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      "QuranGallery Shamela MCP (8,594+ classical Arabic books, zero-key JSON-RPC).",
      "Supports structured catalogue lookup, edition details, and verbatim in-app page reading.",
    ]);
  }
}

// ---------------------------------------------------------------------------
// NYU Arabic Collections Online (ACO) — 17,000+ Open public-domain Arabic books with official PDFs & covers
// ---------------------------------------------------------------------------
export class AcoConnector implements LibraryConnector {
  readonly source = "aco" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const url = `${SOURCE_CONFIG.aco.api}/search?q=${encodeURIComponent(q)}`;
      const html = await requestText(this.source, url, 12_000);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      for (const m of html.matchAll(/href="https:\/\/aco\.dlib\.nyu\.edu\/book\/([a-z0-9_]+)\/1\?lang=ar"[^>]*>([^<]{2,140})</gi)) {
        const id = m[1];
        const title = decodeXml(m[2]).trim();
        if (!title || seen.has(id)) continue;
        seen.add(id);
        records.push(
          baseRecord(this.source, {
            id: `aco:${id}`,
            externalId: id,
            identifier: id,
            title,
            author: "NYU Arabic Collections Online",
            language: "ar",
            coverImage: `https://sites.dlib.nyu.edu/viewer/api/image/books/${id}/1/full/!400,400/0/default.jpg`,
            sourceUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
            providerFullTextUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
            rights: RightsCategory.PUBLIC_DOMAIN,
            rightsNote: "Public-domain digitized Arabic volume from NYU Arabic Collections Online with official free PDF.",
            availability: "open-access",
            canImport: true,
            metadata: { acoId: id },
          })
        );
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^aco:/, "");
    if (!/^[a-z0-9_]{4,40}$/i.test(id)) return failed(new Error("Invalid NYU ACO book identifier."));
    try {
      const apiUrl = `https://sites.dlib.nyu.edu/viewer/api/v1/books/${encodeURIComponent(id)}?lang=ar`;
      const payload = JSON.parse(await requestText(this.source, apiUrl, 15_000));
      const meta = payload?.metadata || {};
      const pdfObj = meta?.pdf_file?.value || {};
      const loUri = typeof pdfObj?.lo?.uri === "string" ? pdfObj.lo.uri : "";
      const hiUri = typeof pdfObj?.hi?.uri === "string" ? pdfObj.hi.uri : "";
      // Prefer lower-bandwidth web PDF (usually 3-20 MB, well within 60 MB vault cap), fallback to hi if <= 55 MB
      const loSize = Number(pdfObj?.lo?.filesize || 0);
      const hiSize = Number(pdfObj?.hi?.filesize || 0);
      let pdfUrl = "";
      if (loUri && (loSize === 0 || loSize <= 58 * 1024 * 1024)) pdfUrl = loUri;
      else if (hiUri && (hiSize === 0 || hiSize <= 58 * 1024 * 1024)) pdfUrl = hiUri;
      else pdfUrl = loUri || hiUri;

      const authors = Array.isArray(meta?.author?.value) ? meta.author.value.filter((a: any) => typeof a === "string" && a.trim()) : [];
      const title = String(locator.record?.title || payload?.title || payload?.displayTitle || `NYU ACO ${id}`).trim();
      const thumb =
        typeof payload?.thumbnail === "string" && payload.thumbnail.startsWith("https://")
          ? payload.thumbnail
          : `https://sites.dlib.nyu.edu/viewer/api/image/books/${id}/1/full/!400,400/0/default.jpg`;

      return ok(
        baseRecord(this.source, {
          id: `aco:${id}`,
          externalId: id,
          identifier: id,
          title,
          author: authors.join("، ") || locator.record?.author || "NYU Arabic Collections Online",
          language: "ar",
          coverImage: thumb,
          pdfUrl: pdfUrl || undefined,
          downloadLinks: pdfUrl ? [pdfUrl] : [],
          sourceUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
          providerFullTextUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
          rights: RightsCategory.PUBLIC_DOMAIN,
          rightsNote: "Open public-domain Arabic volume from NYU Arabic Collections Online.",
          availability: pdfUrl ? "open-access" : "official-source-only",
          canImport: Boolean(pdfUrl),
        })
      );
    } catch (error) {
      return failed(error);
    }
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    if (r.status !== "ok" || !r.data) return propagateFailure<unknown>(r, "Could not verify NYU ACO book.");
    return ok({ rights: RightsCategory.PUBLIC_DOMAIN, pdfUrl: r.data.pdfUrl, canImport: r.data.canImport });
  }
  async getFullText() { return unsupported<FullText>("NYU ACO full text is its official public-domain PDF; import into the built-in PDF reader."); }
  async getDownloadLinks(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" && r.data ? ok(r.data.downloadLinks || []) : propagateFailure<string[]>(r, "Unavailable");
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      "NYU Arabic Collections Online (ACO) — 17,000+ public-domain Arabic books with official direct PDF downloads.",
    ]);
  }
}

// ---------------------------------------------------------------------------
// Waqfeya (waqfeya.net) — Open Arabic Book Catalog + Direct Official PDF Import
// ---------------------------------------------------------------------------
export class WaqfeyaConnector implements LibraryConnector {
  readonly source = "waqfeya" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const url = `https://waqfeya.net/books?q=${encodeURIComponent(q)}`;
      const html = await requestText(this.source, url, 12_000);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      const cardRe = /href="(\/books\/[^"?#]+)"[^>]*>[\s\S]{0,650}?<img[^>]+alt="([^"]{2,140})"[^>]+src="([^"]+)"/gi;
      for (const m of html.matchAll(cardRe)) {
        const slugPath = m[1];
        const title = decodeXml(m[2]).trim();
        const cover = m[3].startsWith("https://") ? m[3] : undefined;
        if (!title || seen.has(slugPath)) continue;
        seen.add(slugPath);
        records.push(
          baseRecord(this.source, {
            id: `waqfeya:${slugPath.replace(/^\/books\//, "")}`,
            externalId: slugPath.replace(/^\/books\//, ""),
            title,
            author: "",
            language: "ar",
            coverImage: cover,
            sourceUrl: `https://waqfeya.net${slugPath}`,
            providerFullTextUrl: `https://waqfeya.net${slugPath}`,
            rights: RightsCategory.OPEN_ACCESS,
            rightsNote: "Waqfeya open Arabic library with direct official PDF download.",
            availability: "open-access",
            canImport: true,
          })
        );
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const slug = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^waqfeya:/, "").replace(/^\/books\//, "");
    if (!slug || slug.includes("..") || slug.includes("?") || slug.includes("#")) {
      return failed(new Error("Invalid Waqfeya book slug."));
    }
    const pageUrl = `https://waqfeya.net/books/${encodeURI(slug)}`;
    try {
      const html = await requestText(this.source, pageUrl, 15_000);
      // Extract direct HTTPS PDF URLs from the official Waqfeya book page (typically archive.org/download/.../*.pdf)
      const allPdfs = [...new Set([...html.matchAll(/https:\/\/[^"'\s<>\\]+\.pdf(?:\?[^"'\s<>\\]*)?/gi)].map((m) => m[0]))];
      // Prefer main book PDF, skipping obvious cover/front-matter PDFs (00 / cover / ghilaf / waqfeya0)
      const rankedPdfs = allPdfs
        .filter((u) => {
          try {
            const parsed = new URL(u);
            const h = parsed.hostname.toLowerCase();
            return h === "archive.org" || h.endsWith(".archive.org") || h === "waqfeya.net" || h.endsWith(".waqfeya.net") || h.endsWith(".us.archive.org");
          } catch {
            return false;
          }
        })
        .sort((a, b) => {
          const score = (u: string) => {
            const low = u.toLowerCase();
            let s = 0;
            if (/(?:cover|ghilaf|wagheha|front|00_|_00\.pdf|fihris)/i.test(low)) s -= 10;
            if (/-pdf\.pdf$/i.test(low)) s += 3;
            if (/archive\.org\/download\//i.test(low)) s += 2;
            return s;
          };
          return score(b) - score(a);
        });
      const pdfUrl = rankedPdfs[0] || undefined;
      const titleMatch = html.match(/<h1[^>]*>([^<]{2,160})<\/h1>/i);
      const coverMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="(https:\/\/[^"]+)"/i);
      const title = decodeXml(titleMatch?.[1] || locator.record?.title || slug).trim();
      const cover = locator.record?.coverImage || (coverMatch?.[1] && coverMatch[1].startsWith("https://") ? coverMatch[1] : undefined);

      return ok(
        baseRecord(this.source, {
          id: `waqfeya:${slug}`,
          externalId: slug,
          title,
          author: locator.record?.author || "",
          language: "ar",
          coverImage: cover,
          pdfUrl,
          downloadLinks: rankedPdfs.slice(0, 6),
          sourceUrl: pageUrl,
          providerFullTextUrl: pageUrl,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "Waqfeya open Arabic library PDF.",
          availability: pdfUrl ? "open-access" : "official-source-only",
          canImport: Boolean(pdfUrl),
        })
      );
    } catch (error) {
      return failed(error);
    }
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    if (r.status !== "ok" || !r.data) return propagateFailure<unknown>(r, "Could not verify Waqfeya book.");
    return ok({ pdfUrl: r.data.pdfUrl, canImport: r.data.canImport });
  }
  async getFullText() { return unsupported<FullText>("Waqfeya full text is its official PDF; import into the built-in PDF reader."); }
  async getDownloadLinks(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" && r.data ? ok(r.data.downloadLinks || []) : propagateFailure<string[]>(r, "Unavailable");
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, ["Waqfeya open Arabic PDF library (waqfeya.net) with direct in-app PDF import."]);
  }
}

// ---------------------------------------------------------------------------
// Discovery Connectors: Alwaraq, Islamweb Library, Noor-Book, QDL, optional Qaf.ai MCP
// ---------------------------------------------------------------------------
class PortalDiscoveryConnector implements LibraryConnector {
  readonly source: LibrarySource;
  private readonly buildSearchUrl: (q: string) => string;
  private readonly note: string;

  constructor(source: LibrarySource, buildSearchUrl: (q: string) => string, note: string) {
    this.source = source;
    this.buildSearchUrl = buildSearchUrl;
    this.note = note;
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const searchUrl = this.buildSearchUrl(q);
      const html = await requestText(this.source, searchUrl, 12_000);
      const allowedHosts: Record<string, string[]> = {
        alwaraq: ["www.alwaraq.net", "alwaraq.net"],
        islamweb: ["www.islamweb.net", "islamweb.net"],
        noorbook: ["www.noor-book.com", "noor-book.com"],
        qdl: ["www.qdl.qa", "qdl.qa"],
      };
      const hosts = allowedHosts[this.source] || [];
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      const anchorRe = /<a\b([^>]*?)href\s*=\s*["']([^"'#]+)["']([^>]*)>([\s\S]{1,1800}?)<\/a>/gi;
      for (const match of html.matchAll(anchorRe)) {
        const attrs = `${match[1]} ${match[3]}`;
        const rawHref = match[2].replace(/&amp;/gi, "&");
        const labelHtml = match[4];
        const label = decodeXml(
          (attrs.match(/(?:title|aria-label)\s*=\s*["']([^"']{2,220})["']/i)?.[1] || labelHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "))
        ).replace(/\s+/g, " ").trim();
        if (label.length < 3 || label.length > 220) continue;
        let url: URL;
        try { url = new URL(rawHref, searchUrl); } catch { continue; }
        if (url.protocol !== "https:" || !hosts.includes(url.hostname.toLowerCase())) continue;
        if (url.href === searchUrl || url.pathname === "/" || /(?:login|register|contact|privacy|terms|facebook|twitter)/i.test(url.href)) continue;
        const pathLooksLikeRecord =
          this.source === "qdl"
            ? /\/(?:archive|item|record|collection|manuscript|catalogue|search)\//i.test(url.pathname)
            : this.source === "islamweb"
              ? /\/(?:ar\/library|library|fatwa|books?)\//i.test(url.pathname)
              : this.source === "noorbook"
                ? /\/(?:book|books|author|\d+)/i.test(url.pathname)
                : /(?:book|author|search|\.aspx|\.jsp)/i.test(url.pathname);
        if (!pathLooksLikeRecord || seen.has(url.href)) continue;
        seen.add(url.href);
        const description = labelHtml.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        const stableIdParameter = ['docid', 'id', 'nid'].find(key => /^[A-Za-z0-9_-]{1,80}$/.test(url.searchParams.get(key) || ''));
        const recordIdentity = stableIdParameter
          ? `${url.pathname}?${stableIdParameter}=${url.searchParams.get(stableIdParameter)}`
          : url.pathname;
        records.push(baseRecord(this.source, {
          id: `${this.source}:${recordIdentity}`,
          externalId: recordIdentity,
          title: label,
          author: "",
          language: "ar",
          description: decodeXml(description).slice(0, 500),
          sourceUrl: url.href,
          providerFullTextUrl: url.href,
          rights: RightsCategory.METADATA_ONLY,
          rightsNote: this.note + " Search results are discovery links; verify item-level rights on the provider site.",
          availability: "official-source-only",
          canImport: false,
        }));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }
  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = String(locator.record?.externalId || locator.id || "entry");
    const url = locator.record?.sourceUrl || this.buildSearchUrl(locator.record?.title || id);
    return ok(
      baseRecord(this.source, {
        id: `${this.source}:${id}`,
        externalId: id,
        title: locator.record?.title || SOURCE_NAMES[this.source],
        author: locator.record?.author || "",
        language: "ar",
        sourceUrl: url,
        providerFullTextUrl: url,
        rights: RightsCategory.METADATA_ONLY,
        rightsNote: this.note,
        availability: "official-source-only",
        canImport: false,
      })
    );
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability() { return unsupported("Official portal discovery only."); }
  async getFullText() { return unsupported<FullText>(this.note); }
  async getDownloadLinks() { return ok([]); }
  getSourceInformation() { return enabledSourceInformation(this.source, [this.note]); }
}

export class QafAiConnector implements LibraryConnector {
  readonly source = "qaf" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const apiKey = process.env.QAF_AI_API_KEY?.trim();
    if (!apiKey) return unsupported("Requires server-side QAF_AI_API_KEY.");
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const res = await fetch(SOURCE_CONFIG.qaf.api, {
        method: "POST",
        signal: AbortSignal.timeout(12_000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json, text/event-stream",
          "User-Agent": userAgent(),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: { name: "search", arguments: { query: q, limit: cap(limit) } },
        }),
      });
      if (!res.ok) return failed(new Error(`Qaf.ai MCP HTTP ${res.status}`));
      const data: any = await res.json();
      const items: any[] = Array.isArray(data?.result?.structuredContent?.results) ? data.result.structuredContent.results : [];
      return ok(
        items.slice(0, cap(limit)).map((item: any, idx: number) =>
          baseRecord(this.source, {
            id: `qaf:${item.id || idx}`,
            externalId: String(item.id || idx),
            title: String(item.title || "Qaf.ai Book"),
            author: String(item.author || ""),
            language: "ar",
            description: String(item.snippet || item.description || "").slice(0, 300),
            sourceUrl: typeof item.url === "string" && item.url.startsWith("https://") ? item.url : "https://qaf.ai/",
            rights: RightsCategory.METADATA_ONLY,
            rightsNote: "Qaf.ai MCP server-side integration.",
            availability: "official-source-only",
            canImport: false,
          })
        )
      );
    } catch (error) {
      return failed(error);
    }
  }
  async getBook(locator: BookLocator) { return unsupported<ExternalLibraryRecord>("Qaf.ai book detail requires an active QAF_AI_API_KEY session."); }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability() { return unsupported("Qaf.ai availability lookup is not exposed."); }
  async getFullText() { return unsupported<FullText>("Qaf.ai full text is accessed via qaf.ai."); }
  async getDownloadLinks() { return ok([]); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, ["Optional Qaf.ai MCP connector (enabled when QAF_AI_API_KEY is set on the server)."]);
  }
}


class UnpaywallConnector implements LibraryConnector {
  readonly source = "unpaywall" as const;
  async search(query: string): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const clean = query.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
    if (!/^10\.\d{4,9}\//.test(clean)) return ok([]);
    const oa = await resolveUnpaywallOpenAccess(clean);
    if (!oa || (!oa.pdfUrl && !oa.oaUrl)) return ok([]);
    const officialUrl = oa.oaUrl || oa.pdfUrl || `https://doi.org/${encodeURIComponent(clean)}`;
    return ok([
      baseRecord("unpaywall", {
        id: `unpaywall_${clean}`,
        externalId: clean,
        doi: clean,
        title: `Open Access DOI: ${clean}`,
        author: "Unpaywall Open Access",
        language: "en",
        description: "Open-access scholarly article / monograph resolved via Unpaywall.",
        sourceUrl: officialUrl,
        providerFullTextUrl: oa.pdfUrl || officialUrl,
        pdfUrl: oa.pdfUrl,
        downloadLinks: oa.pdfUrl ? [oa.pdfUrl] : [],
        rights: RightsCategory.OPEN_ACCESS,
        rightsNote: oa.license ? `Open access (${oa.license})` : "Open-access publication resolved via Unpaywall.",
        availability: oa.pdfUrl ? "open-access" : "official-source-only",
        canImport: Boolean(oa.pdfUrl),
      })
    ]);
  }
  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const doi = String(locator.doi || locator.externalId || locator.id || "").replace(/^unpaywall_/, "");
    if (!/^10\.\d{4,9}\//.test(doi)) return failed(new Error("Valid DOI required for Unpaywall."));
    const res = await this.search(doi);
    if (res.status !== "ok" || !res.data?.length) return failed(new Error("No open-access Unpaywall record found."));
    return ok(res.data[0]);
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) { return this.getBook(locator); }
  async getFullText() { return unsupported<FullText>("Unpaywall resolves official open-access PDFs."); }
  async getDownloadLinks(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" && r.data ? ok(r.data.downloadLinks || []) : ok([]);
  }
  getSourceInformation() { return enabledSourceInformation("unpaywall", ["Resolves open-access PDF editions for DOIs via Unpaywall."]); }
}


/**
 * OpenITI / KITAB historical Arabic corpus.
 *
 * This uses the same public metadata API as the official KITAB Explore client:
 * /{release}/version/all/?page=1&page_size=...&search=...
 * Search returns catalog metadata plus the original OpenITI GitHub provenance.
 * It deliberately does not mirror the underlying text files or infer reuse rights.
 */
export class OpenITIConnector implements LibraryConnector {
  readonly source = 'openiti' as const;

  private release(): string {
    const value = process.env.EARTH_ONE_LIBRARY_OPENITI_RELEASE?.trim() || '2025.1.9';
    if (!/^\d{4}\.\d{1,2}\.\d{1,2}$/.test(value)) {
      throw new Error('Invalid EARTH_ONE_LIBRARY_OPENITI_RELEASE; expected a release such as 2025.1.9.');
    }
    return value;
  }

  private officialRecordUrl(raw: unknown): string | undefined {
    const candidate = providerHttpUrl(raw);
    if (!candidate) return undefined;
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:') return undefined;
      const host = url.hostname.toLowerCase();
      if (host !== 'github.com' && host !== 'raw.githubusercontent.com') return undefined;
      if (!/^\/OpenITI(?:\/|$)/i.test(url.pathname)) return undefined;
      return url.toString();
    } catch {
      return undefined;
    }
  }

  private field(value: unknown): string {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
  }

  private displayIdentifier(value: string): string {
    // OpenITI's older flat catalogue stores machine identifiers such as
    // "0748AbdAlRahmanIbnKhaldun.KitabAlIbar"; remove the author/URI prefix
    // where possible and turn identifier separators into readable words.
    const tail = value.includes('.') ? value.slice(value.indexOf('.') + 1) : value;
    return tail
      .replace(/[._-]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim() || value;
  }

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const release = this.release();
      const url = new URL(`${release}/version/all/`, SOURCE_CONFIG[this.source].api);
      url.searchParams.set('page', '1');
      url.searchParams.set('page_size', String(cap(limit)));
      url.searchParams.set('search', q);
      const payload = JSON.parse(await requestText(this.source, url.toString(), 15_000));
      const rows = Array.isArray(payload?.results)
        ? payload.results
        : Array.isArray(payload?.data)
          ? payload.data
          : Array.isArray(payload)
            ? payload
            : undefined;
      if (!rows) throw new Error('OpenITI metadata API returned an unsupported response shape.');

      const seen = new Set<string>();
      const records: ExternalLibraryRecord[] = [];
      for (const candidate of rows) {
        if (!candidate || typeof candidate !== 'object') continue;
        const row = candidate as Record<string, any>;
        const text = row.text && typeof row.text === 'object' ? row.text : {};
        const manuscript = row.manuscript && typeof row.manuscript === 'object' ? row.manuscript : {};
        const releaseInfo = row.release_version && typeof row.release_version === 'object' ? row.release_version : {};
        const firstAuthor = Array.isArray(text.author) ? text.author.find((item: any) => item && typeof item === 'object') || {} : {};

        const manuscriptTitles = Array.isArray(manuscript.titles)
          ? manuscript.titles.map((item: any) => this.field(item?.title)).filter(Boolean)
          : [];
        const rawTitle = this.field(text.title_ar_prefered) ||
          this.field(text.title_lat_prefered) ||
          this.field(manuscript.shelfmark) ||
          manuscriptTitles[0] ||
          this.field(row.book_title) ||
          this.field(row.book) ||
          this.field(row.title) ||
          this.field(row.title_ar) ||
          this.field(row.title_ara) ||
          this.field(row.title_latin) ||
          this.field(row.name);
        if (!rawTitle) continue;

        const title = rawTitle === this.field(row.book) || rawTitle === this.field(row.book_title)
          ? this.displayIdentifier(rawTitle)
          : rawTitle;

        const rawAuthors = [
          this.field(firstAuthor.author_ar_prefered),
          this.field(firstAuthor.author_lat_prefered),
          this.field(row.author_name),
          this.field(row.author_ar),
          this.field(row.author_ara),
          this.field(row.author_full),
          this.field(row.author)
        ].filter(Boolean);
        const author = rawAuthors[0]
          ? (/^\d{3,4}(?:AH)?\./i.test(rawAuthors[0]) ? this.displayIdentifier(rawAuthors[0]) : rawAuthors[0])
          : 'Unknown Author';
        const authors = [...new Set(rawAuthors.map(value =>
          /^\d{3,4}(?:AH)?\./i.test(value) ? this.displayIdentifier(value) : value
        ))].slice(0, 5);

        const originalUrl = this.officialRecordUrl(releaseInfo.url) ||
          this.officialRecordUrl(row.url) ||
          this.officialRecordUrl(row.github_url) ||
          this.officialRecordUrl(row.text_url);
        const rawIdentity = this.field(row.version_code) ||
          this.field(row.version_uri) ||
          this.field(row.version_id) ||
          this.field(row.id) ||
          originalUrl ||
          `${rawTitle}|${author}`;
        const externalId = rawIdentity.slice(0, 240);
        const key = externalId.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        const rawYear = this.field(row.year) || this.field(row.edition_year);
        const tags = this.field(row.tags) ||
          this.field(releaseInfo.tags) ||
          this.field(row.genre) ||
          this.field(row.text_type);
        const textUrl = originalUrl && /\.(?:txt|md|mARkdown|markdown|ya?ml)(?:$|[?#])/i.test(originalUrl)
          ? originalUrl
          : undefined;
        const authorDeathDate = this.field(firstAuthor.date) || this.field(row.date);
        const language = this.field(row.language).split(',')[0]?.trim() || 'ar';

        records.push(baseRecord(this.source, {
          id: `openiti:${encodeURIComponent(externalId).slice(0, 240)}`,
          externalId,
          title,
          author,
          authors,
          language: language.toLowerCase() === 'ara' ? 'ar' : language,
          year: /^\d{3,4}$/.test(rawYear) ? rawYear : undefined,
          description: tags ? `OpenITI catalogue tags: ${tags.slice(0, 300)}` : '',
          sourceUrl: originalUrl || 'https://kitab-project.org/explore',
          providerFullTextUrl: textUrl,
          rights: RightsCategory.METADATA_ONLY,
          rightsNote: 'OpenITI / KITAB search returns scholarly corpus metadata and a source provenance link. The corpus record is not a per-book reuse license; verify the underlying text version and license before copying or importing.',
          availability: originalUrl ? 'official-source-only' : 'metadata-only',
          canImport: false,
          downloadLinks: [],
          metadata: {
            release,
            versionCode: this.field(row.version_code),
            versionUri: this.field(row.version_uri) || this.field(row.uri),
            textType: this.field(row.text_type) || this.field(releaseInfo.text_type),
            authorDeathDate: authorDeathDate || undefined,
            manuscriptShelfmark: this.field(manuscript.shelfmark) || undefined,
            tags: tags || undefined,
            recordId: this.field(row.id),
            analysisPriority: this.field(releaseInfo.analysis_priority) || undefined
          }
        }));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    if (locator.record?.source === this.source) return ok(locator.record);
    return unsupported<ExternalLibraryRecord>('OpenITI exposes a public metadata search API; reopen a result from unified search to retain its source record.');
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const result = await this.getBook(locator);
    return result.status === 'ok' && result.data
      ? ok({ rights: result.data.rights, canImport: false, sourceUrl: result.data.sourceUrl })
      : propagateFailure(result, 'OpenITI item rights must be verified from the original text version.');
  }
  async getFullText() {
    return unsupported<FullText>('OpenITI text files are hosted by the corpus maintainers; verify the individual text version and license at the official source before opening or importing.');
  }
  async getDownloadLinks() {
    return unsupported<string[]>('OpenITI metadata discovery does not itself authorize bulk download or local import.');
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the public KITAB Metadata API used by the official Explore frontend: /{release}/version/all/ with server-side pagination and search.',
      'Maps the official response fields (version_code, text.title_lat_prefered/title_ar_prefered, text.author, release_version.url) and the legacy flat OpenITI catalogue fields.',
      'The default release follows the official client default (2025.1.9) and can be overridden with EARTH_ONE_LIBRARY_OPENITI_RELEASE.',
      'Returns Arabic corpus metadata and validated OpenITI GitHub provenance links only. Rights are METADATA_ONLY until each text version is independently verified.'
    ]);
  }
}

/**
 * Asfar Arabic heritage corpus. The Hugging Face Dataset Viewer indexes its
 * Parquet shards and exposes a bounded full-text search API. Results are
 * page-level discoveries grouped by their source volume; the connector does
 * not download, mirror, or repackage the corpus.
 */
export class AsfarConnector implements LibraryConnector {
  readonly source = 'asfar' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const url = new URL(SOURCE_CONFIG[this.source].api);
      url.searchParams.set('dataset', 'HeshamHaroon/asfar');
      url.searchParams.set('config', 'default');
      url.searchParams.set('split', 'train');
      url.searchParams.set('query', q);
      const payload = JSON.parse(await requestText(this.source, url.toString(), 12_000));
      const rows = Array.isArray(payload?.rows) ? payload.rows : [];
      const seen = new Set<string>();
      const records: ExternalLibraryRecord[] = [];
      for (const entry of rows) {
        const row = entry?.row;
        if (!row || typeof row !== 'object') continue;
        const title = typeof row.book_title === 'string' ? row.book_title.trim() : '';
        const itemId = typeof row.item_id === 'string' ? row.item_id.trim() : '';
        const page = Number(row.page);
        if (!title || !/^[A-Za-z0-9._-]{1,120}$/.test(itemId) || !Number.isSafeInteger(page) || page < 1) continue;
        const id = `${itemId}:${page}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const archiveSourceUrl = (raw: unknown): string | undefined => {
          const candidate = providerHttpUrl(raw);
          if (!candidate) return undefined;
          try {
            const url = new URL(candidate);
            if (url.protocol !== 'https:' || !(url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org'))) return undefined;
            return url.toString();
          } catch {
            return undefined;
          }
        };
        const detailUrl = archiveSourceUrl(row.source_detail_url);
        const pdfUrl = archiveSourceUrl(row.pdf_url);
        const snippet = typeof row.text_norm === 'string' ? row.text_norm.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
        records.push(baseRecord(this.source, {
          id: `asfar:${id}`,
          externalId: id,
          title,
          author: typeof row.author === 'string' && row.author.trim() ? row.author.trim() : 'Unknown Author',
          language: 'ar',
          description: snippet,
          sourceUrl: detailUrl || 'https://huggingface.co/datasets/HeshamHaroon/asfar',
          providerFullTextUrl: detailUrl,
          rights: RightsCategory.METADATA_ONLY,
          rightsNote: 'The Asfar dataset normalization/metadata is CC BY 4.0, but that does not by itself grant rights to every underlying scan. Verify the original Archive.org item and book edition before reuse; ONE only exposes discovery metadata and short search snippets.',
          availability: pdfUrl ? 'official-source-only' : 'metadata-only',
          canImport: false,
          downloadLinks: [],
          metadata: { itemId, page, totalPages: row.total_pages, collection: row.collection, pdfFilename: row.pdf_filename, pdfUrl, bookTitleSource: row.book_title_source, corpusLicense: 'CC-BY-4.0' }
        }));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(_locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    return unsupported<ExternalLibraryRecord>('Asfar exposes page-level dataset search; full-volume detail is available from the original Archive.org item.');
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const result = await this.getBook(locator);
    return result.status === 'ok' && result.data
      ? ok({ rights: result.data.rights, canImport: false, providerFullTextUrl: result.data.providerFullTextUrl })
      : propagateFailure(result, 'Asfar availability lookup failed.');
  }
  async getFullText(_locator: BookLocator) {
    return unsupported<FullText>('Asfar is a page-level discovery corpus; use the original Archive.org item for the complete volume.');
  }
  async getDownloadLinks(_locator: BookLocator) {
    return unsupported<string[]>('Asfar does not authorize ONE to mirror or redistribute the source PDFs; open the original source item.');
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Uses the Hugging Face Dataset Viewer full-text search API over HeshamHaroon/asfar Parquet shards (123,062 page records).',
      'Search results are page-level records with book and Archive.org provenance. No source PDF is downloaded or imported by this connector.',
      'The dataset normalization/metadata is CC BY 4.0; that does not automatically license every underlying scan. Verify the individual original item. This connector classifies every result as metadata-only and never imports source PDFs.'
    ]);
  }
}

function validHindawiId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim();
  const urlMatch = value.match(/hindawi\.org\/books\/(\d{6,10})/i);
  const id = urlMatch?.[1] || value.replace(/^hindawi:/i, '');
  return /^\d{6,10}$/.test(id) ? id : undefined;
}

function hindawiRecord(id: string, title: string, author?: string): ExternalLibraryRecord {
  return baseRecord('hindawi', {
    id: `hindawi:${id}`,
    externalId: id,
    title: title.trim() || `Hindawi book ${id}`,
    author: author?.trim() || 'Unknown Author',
    language: 'ar',
    description: '',
    sourceUrl: `https://www.hindawi.org/books/${id}/`,
    pdfUrl: `https://downloads.hindawi.org/books/${id}.pdf`,
    epubUrl: `https://www.hindawi.org/books/${id}.epub`,
    rights: RightsCategory.OPEN_ACCESS,
    rightsNote: 'Hindawi Foundation publishes this book for free download (PDF/EPUB) under its publisher terms; per-book rights vary (public domain, CC, or author-approved free editions). In-site import keeps a personal reading copy of the official free PDF.',
    availability: 'provider-download',
    canImport: true,
    downloadLinks: [`https://downloads.hindawi.org/books/${id}.pdf`],
    metadata: { resourceType: 'book' }
  });
}

function parseHindawiSearchHtml(html: string, limit: number): ExternalLibraryRecord[] {
  const seen = new Set<string>();
  const records: ExternalLibraryRecord[] = [];
  const linkPattern = /<a\b[^>]*href=["'](?:https?:\/\/www\.hindawi\.org)?\/books\/(\d{6,10})\/?["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(linkPattern)) {
    const id = match[1];
    if (seen.has(id)) continue;
    const innerText = decodeXml(match[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const titleAttr = attr(match[0], 'title');
    const title = innerText.length >= 2 ? innerText : (titleAttr || '').trim();
    if (!title || /^(?:تحميل|قراءة|download|read)$/i.test(title)) continue;
    seen.add(id);
    records.push(hindawiRecord(id, title.slice(0, 300)));
    if (records.length >= cap(limit)) break;
  }
  return records;
}

export class HindawiConnector implements LibraryConnector {
  readonly source = 'hindawi' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const url = `${SOURCE_CONFIG[this.source].api}?q=${encodeURIComponent(query.trim())}`;
      const html = await requestText(this.source, url, 15_000);
      return ok(parseHindawiSearchHtml(html, limit));
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = validHindawiId(locator.record?.externalId || locator.identifier || locator.id);
    if (!id) return failed(new Error('Hindawi requires a numeric book ID from an official Hindawi book URL.'));
    const pageUrl = `https://www.hindawi.org/books/${id}/`;
    try {
      const html = await requestText(this.source, pageUrl, 15_000);
      const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1]
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1];
      const docTitle = xmlText(html, 'title');
      const metaAuthor = html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const byline = decodeXml(html.replace(/<[^>]+>/g, ' ')).match(/تأليف\s*[:：]?\s*([^\n\r<]{2,80})/)?.[1]?.trim();
      const title = decodeXml((ogTitle || docTitle || '').trim()).replace(/\s*\|\s*مؤسسة هنداوي.*$/u, '').trim();
      return ok(hindawiRecord(id, title || locator.record?.title || `Hindawi book ${id}`, metaAuthor ? decodeXml(metaAuthor.trim()) : byline));
    } catch {
      // The book page may be unreachable while the official download host is
      // up; verify the deterministic official PDF exists before importing.
      try {
        const head = await fetch(`https://downloads.hindawi.org/books/${id}.pdf`, {
          method: 'HEAD',
          headers: { 'User-Agent': userAgent() },
          signal: AbortSignal.timeout(10_000)
        });
        if (head.ok) return ok(hindawiRecord(id, locator.record?.title || `Hindawi book ${id}`, locator.record?.author));
      } catch { /* fall through to failure */ }
      return failed(new Error('Could not verify the Hindawi book page or its official PDF.'));
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Hindawi book.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'verify-publisher-terms', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Hindawi full text is the official free PDF/EPUB; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Hindawi book.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Hindawi Foundation (مؤسسة هنداوي) is a non-profit publisher offering its Arabic books as free official PDF/EPUB downloads; there is no public API, so search reads the official site search page and book pages only.',
      'PDF links use the official downloads.hindawi.org pattern. Per-book rights vary (public domain, CC, or author-approved free editions); in-site import keeps a personal reading copy.'
    ]);
  }
}

function turathRecord(bookId: number, title: string, author: string, description = ''): ExternalLibraryRecord {
  return baseRecord('turath', {
    id: `turath:${bookId}`,
    externalId: String(bookId),
    identifier: String(bookId),
    title: title.trim() || `Turath book ${bookId}`,
    author: author.trim() && author.trim() !== '-' ? author.trim() : 'Unknown Author',
    language: 'ar',
    description: description.slice(0, 400),
    sourceUrl: `https://turath.io/book/${bookId}`,
    providerFullTextUrl: `https://turath.io/book/${bookId}`,
    rights: RightsCategory.OPEN_LICENSE,
    rightsNote: 'Turath.io (Nuqayah) provides a free public API for classical Arabic texts; the underlying works are classical public-domain texts, while modern editorial additions remain their editors’ rights. In-site import keeps a personal reading copy.',
    availability: 'open-access',
    canImport: true,
    metadata: { resourceType: 'book', bookId }
  });
}

function stripTurathHtml(value: string): string {
  return decodeXml(value.replace(/<[^>]+>/g, '')).replace(/\s+\n/g, '\n').trim();
}

export class TurathConnector implements LibraryConnector {
  readonly source = 'turath' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return ok([]);
    if (!containsArabicScript(normalizedQuery)) {
      return unsupported('Turath.io search expects an Arabic query; this source was not queried for a non-Arabic search to avoid misleading matches.');
    }
    try {
      const url = `${SOURCE_CONFIG[this.source].api}/search?q=${encodeURIComponent(normalizedQuery)}&ver=3`;
      const payload = JSON.parse(await requestText(this.source, url, 12_000));
      const hits = Array.isArray(payload?.data) ? payload.data : [];
      const seenBooks = new Set<number>();
      const records: ExternalLibraryRecord[] = [];
      for (const hit of hits) {
        const bookId = Number(hit?.book_id);
        if (!Number.isSafeInteger(bookId) || bookId < 1 || seenBooks.has(bookId)) continue;
        let meta: any = {};
        try { meta = typeof hit?.meta === 'string' ? JSON.parse(hit.meta) : (hit?.meta || {}); } catch { meta = {}; }
        const title = typeof meta.book_name === 'string' ? meta.book_name : '';
        if (!title.trim()) continue;
        seenBooks.add(bookId);
        records.push(turathRecord(bookId, title, typeof meta.author_name === 'string' ? meta.author_name : ''));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.identifier || locator.id || '';
    const bookId = Number(String(rawId).replace(/^turath:/, ''));
    if (!Number.isSafeInteger(bookId) || bookId < 1) return failed(new Error('Turath requires a numeric book ID from an official Turath search result.'));
    try {
      const payload = JSON.parse(await requestText(this.source, `${SOURCE_CONFIG[this.source].api}/book?id=${bookId}&ver=3`, 12_000));
      const meta = payload?.meta || {};
      const name = typeof meta.name === 'string' ? meta.name : '';
      if (!name.trim()) return failed(new Error('Turath returned no book metadata for this ID.'));
      const info = typeof meta.info === 'string' ? meta.info : '';
      const authorMatch = info.match(/المؤلف\s*[:：]\s*([^\n\r]+)/u)?.[1]?.trim() || '';
      return ok(turathRecord(bookId, name, authorMatch || locator.record?.author || '', info));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the Turath book.');
    return ok({ rights: result.data.rights, reuse: 'free-public-api-classical-text', canImport: result.data.canImport });
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const bookResult = await this.getBook(locator);
    if (bookResult.status !== 'ok' || !bookResult.data) return propagateFailure<FullText>(bookResult, 'Could not verify the Turath book.');
    const bookId = Number(bookResult.data.externalId);
    const MAX_PAGES = 300;
    const CONCURRENCY = 8;
    const pageTexts: string[] = [];
    let exhausted = false;
    for (let start = 1; start <= MAX_PAGES && !exhausted; start += CONCURRENCY) {
      const batch = await Promise.all(Array.from({ length: CONCURRENCY }, async (_, offset) => {
        const pg = start + offset;
        if (pg > MAX_PAGES) return '';
        try {
          const res = await fetch(`${SOURCE_CONFIG[this.source].api}/page?book_id=${bookId}&pg=${pg}&ver=3`, {
            headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
            signal: AbortSignal.timeout(15_000)
          });
          if (!res.ok) return '';
          const payload: any = await res.json().catch(() => null);
          return typeof payload?.text === 'string' ? stripTurathHtml(payload.text) : '';
        } catch { return ''; }
      }));
      for (const text of batch) {
        if (!text) { exhausted = true; break; }
        pageTexts.push(text);
      }
    }
    if (pageTexts.length === 0) return failed(new Error('Turath returned no readable pages for this book.'));
    const chapters: Array<{ title: string; content: string }> = [];
    const PAGES_PER_CHAPTER = 20;
    for (let i = 0; i < pageTexts.length; i += PAGES_PER_CHAPTER) {
      chapters.push({ title: `الصفحات ${i + 1}–${Math.min(i + PAGES_PER_CHAPTER, pageTexts.length)}`, content: pageTexts.slice(i, i + PAGES_PER_CHAPTER).join('\n\n') });
    }
    return ok({ title: bookResult.data.title, author: bookResult.data.author, chapters });
  }

  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Turath book.');
    return ok([result.data.sourceUrl]);
  }

  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Turath.io (Nuqayah) offers a free, key-less public API over 8,500+ classical Arabic books with full-text search and per-page text.',
      'There is no official PDF; in-site reading uses the API text. Very long books import up to 300 pages per import.'
    ]);
  }
}

function islamHouseRecord(item: any): ExternalLibraryRecord | null {
  const id = Number(item?.id);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const title = String(item?.title || '').trim();
  if (!title) return null;
  const attachments = Array.isArray(item?.attachments) ? item.attachments : [];
  const pdfAtt = attachments.find((a: any) => String(a?.extension_type || '').toUpperCase() === 'PDF' && typeof a?.url === 'string' && a.url.startsWith('https://'));
  const authors = Array.isArray(item?.prepared_by)
    ? item.prepared_by.map((p: any) => String(p?.title || '').trim()).filter(Boolean).join(' · ')
    : '';
  const pdfUrl = pdfAtt ? String(pdfAtt.url) : undefined;
  return baseRecord('islamhouse', {
    id: `islamhouse:${id}`,
    externalId: String(id),
    identifier: String(id),
    title,
    author: authors || 'Unknown Author',
    language: typeof item?.source_language === 'string' ? item.source_language : 'ar',
    description: String(item?.description || '').trim().slice(0, 400),
    sourceUrl: `https://islamhouse.com/ar/books/${id}`,
    pdfUrl,
    downloadLinks: pdfUrl ? [pdfUrl] : [],
    rights: RightsCategory.OPEN_LICENSE,
    rightsNote: 'IslamHouse distributes these books free of charge through its official API and download host; per-item rights remain with their authors/publishers. In-site import keeps a personal reading copy.',
    availability: 'open-access',
    canImport: !!pdfUrl,
    metadata: { resourceType: 'book', islamHouseId: id, attachmentCount: attachments.length }
  });
}

export class IslamHouseConnector implements LibraryConnector {
  readonly source = 'islamhouse' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return ok([]);
    // The official API has no keyword-search endpoint; scan the Arabic books
    // category listing (newest first) and match title/author locally.
    try {
      const records: ExternalLibraryRecord[] = [];
      const needle = normalizedQuery.toLowerCase();
      for (let page = 1; page <= 4 && records.length < cap(limit); page += 1) {
        const url = `${SOURCE_CONFIG[this.source].api}/books/ar/ar/${page}/40/json`;
        const payload = JSON.parse(await requestText(this.source, url, 12_000));
        const rows = Array.isArray(payload?.data) ? payload.data : [];
        if (rows.length === 0) break;
        for (const row of rows) {
          const record = islamHouseRecord(row);
          if (!record) continue;
          if (`${record.title} ${record.author}`.toLowerCase().includes(needle)) records.push(record);
          if (records.length >= cap(limit)) break;
        }
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const rawId = locator.record?.externalId || locator.identifier || locator.id || '';
    const id = Number(String(rawId).replace(/^islamhouse:/, ''));
    if (!Number.isSafeInteger(id) || id < 1) return failed(new Error('IslamHouse requires a numeric item ID from an official IslamHouse result.'));
    try {
      const payload = JSON.parse(await requestText(this.source, `${SOURCE_CONFIG[this.source].api}/get-item/${id}/ar/json`, 12_000));
      const record = islamHouseRecord(payload);
      if (!record) return failed(new Error('IslamHouse returned no book record for this ID.'));
      return ok(record);
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator): Promise<ConnectorResponse<unknown>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<unknown>(result, 'Could not verify the IslamHouse book.');
    return ok({ rights: result.data.rights, pdfUrl: result.data.pdfUrl, reuse: 'free-official-distribution', canImport: result.data.canImport });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('IslamHouse full text is the official free PDF; use the in-site PDF import instead of text extraction.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the IslamHouse book.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'IslamHouse provides an official multilingual API; Arabic books carry official free PDF attachments on its download host.',
      'The API has no keyword-search endpoint, so search scans the Arabic books category listing and matches title/author; recall is limited to recent listings.'
    ]);
  }
}


// Standard Ebooks: OPDS feed requires Patrons Circle login (401, verified
// 2026-12-14), so search uses the public website search; downloads are the
// official free EPUB files. Works are public domain; SE production is CC0.
function standardEbooksRecord(slug: string, title: string, author: string, coverImage?: string): ExternalLibraryRecord {
  const file = slug.replace(/\//g, '_');
  return baseRecord('standardebooks', {
    id: `standardebooks:${slug}`,
    externalId: slug,
    title,
    author: author || 'Unknown Author',
    language: 'en',
    sourceUrl: `https://standardebooks.org/ebooks/${slug}`,
    coverImage,
    epubUrl: `https://standardebooks.org/ebooks/${slug}/downloads/${file}.epub`,
    downloadLinks: [`https://standardebooks.org/ebooks/${slug}/downloads/${file}.epub`],
    rights: RightsCategory.PUBLIC_DOMAIN,
    rightsNote: 'Standard Ebooks editions of public-domain works; production released under CC0. Official free EPUB download.',
    availability: 'provider-download',
    canImport: true,
    description: ''
  });
}

export class StandardEbooksConnector implements LibraryConnector {
  readonly source = 'standardebooks' as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    if (!query.trim()) return ok([]);
    try {
      const html = await requestText(this.source, `https://standardebooks.org/ebooks?query=${encodeURIComponent(query.trim())}`);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      for (const li of html.matchAll(/<li typeof="schema:Book" about="\/ebooks\/([^"]+)">([\s\S]*?)<\/li>/g)) {
        const slug = li[1];
        if (seen.has(slug) || slug.split('/').length < 2) continue;
        seen.add(slug);
        const body = li[2];
        const title = decodeXml((body.match(/property="schema:name">([^<]+)<\/span>/)?.[1] || '').trim());
        if (!title) continue;
        const author = decodeXml((body.match(/class="author"[\s\S]*?property="schema:name">([^<]+)<\/span>/)?.[1] || '').trim());
        const cover = body.match(/srcset="([^"]*cover@2x\.jpg)/)?.[1]?.split(/\s+/)[0] || body.match(/<img[^>]+src="([^"]+cover[^"]*\.jpg)"/)?.[1];
        records.push(standardEbooksRecord(slug, title, author, cover ? `https://standardebooks.org${cover}` : undefined));
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const slug = String(locator.externalId || locator.identifier || locator.id || locator.record?.externalId || '').replace(/^standardebooks:/, '').replace(/^\/?ebooks\//, '');
    if (!/^[a-z0-9-]+\/[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(slug)) return failed(new Error('Standard Ebooks requires an author/title slug'));
    try {
      const html = await requestText(this.source, `https://standardebooks.org/ebooks/${slug}`);
      const title = decodeXml((html.match(/property="schema:name">([^<]+)<\/span>/)?.[1] || locator.record?.title || '').trim());
      if (!title) return failed(new Error('Standard Ebooks record was not found'));
      const author = decodeXml((html.match(/class="author"[\s\S]*?property="schema:name">([^<]+)<\/span>/)?.[1] || locator.record?.author || '').trim());
      const cover = html.match(/<img[^>]+src="([^"]+cover@2x\.jpg)"/)?.[1] || locator.record?.coverImage;
      return ok(standardEbooksRecord(slug, title, author, cover && cover.startsWith('/') ? `https://standardebooks.org${cover}` : cover));
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const result = await this.getBook(locator);
    if (result.status !== 'ok') return result;
    return ok({ read: 'provider-download', borrow: 'not-required-for-public-domain-items' });
  }
  async getFullText(_locator: BookLocator) { return unsupported<FullText>('Standard Ebooks full text is the official free EPUB; use the in-site EPUB import.'); }
  async getDownloadLinks(locator: BookLocator): Promise<ConnectorResponse<string[]>> {
    const result = await this.getBook(locator);
    if (result.status !== 'ok' || !result.data) return propagateFailure<string[]>(result, 'Could not verify the Standard Ebooks record.');
    return ok(result.data.downloadLinks || []);
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      'Public website search (the OPDS feed requires a paid Patrons Circle login, so it is not used).',
      'Public-domain works, CC0 production, official free EPUB downloads with high-quality covers.'
    ]);
  }
}


// ---------------------------------------------------------------------------
// QuranGallery Shamela MCP (8,594+ classical Arabic works — zero-key JSON-RPC)
// ---------------------------------------------------------------------------
function parseQuranGalleryMarkdownBooks(md: string): Array<{ bookId: number; title: string; author: string; category: string; snippet: string }> {
  const sections = md.split(/\n(?=##\s+)/);
  const out: Array<{ bookId: number; title: string; author: string; category: string; snippet: string }> = [];
  for (const sec of sections) {
    const heading = sec.match(/^##\s+(.+?)\s+\(id=(\d+)\)/m);
    if (!heading) continue;
    const title = heading[1].replace(/\s+—\s+منزَّل.*$/u, "").trim();
    const bookId = Number(heading[2]);
    if (!title || !Number.isSafeInteger(bookId) || bookId < 1) continue;
    const authorMatch = sec.match(/^\*([^\n*]+)\*/m);
    const catMatch = sec.match(/^التصنيف:\s*([^\n]+)/m);
    const quoteMatch = sec.match(/^>\s*([^\n]+)/m);
    out.push({
      bookId,
      title,
      author: authorMatch ? authorMatch[1].trim() : "",
      category: catMatch ? catMatch[1].trim() : "",
      snippet: quoteMatch ? quoteMatch[1].replace(/<\/?mark>/gi, "").trim() : "",
    });
  }
  return out;
}

async function callQuranGalleryMcp(toolName: string, args: Record<string, unknown>, timeoutMs = 15_000): Promise<any> {
  const res = await fetch(SOURCE_CONFIG.qurangallery.api, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": userAgent(),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
  });
  if (!res.ok) throw new Error(`QuranGallery Shamela MCP HTTP ${res.status}`);
  return res.json();
}

export class QuranGalleryShamelaConnector implements LibraryConnector {
  readonly source = "qurangallery" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const env = await callQuranGalleryMcp("shamela_find", { query: q, kind: "book", limit: cap(limit) });
      const text = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "");
      const parsed = parseQuranGalleryMarkdownBooks(text);
      const records: ExternalLibraryRecord[] = parsed.slice(0, cap(limit)).map((b) =>
        baseRecord(this.source, {
          id: `qurangallery:${b.bookId}`,
          externalId: String(b.bookId),
          identifier: String(b.bookId),
          title: b.title,
          author: b.author || "مؤلف كلاسيكي",
          language: "ar",
          description: b.snippet.slice(0, 320),
          sourceUrl: `https://shamela.ws/book/${b.bookId}`,
          providerFullTextUrl: `https://shamela.ws/book/${b.bookId}`,
          textUrl: `https://qurangallery.com/mcp/shamela#book-${b.bookId}`,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "QuranGallery Shamela MCP classical catalog with verbatim in-app page reading.",
          availability: "open-access",
          canImport: true,
          metadata: { bookId: b.bookId, categories: b.category ? [b.category] : undefined },
        })
      );
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const raw = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^qurangallery:/, "").split(/[:/]/)[0];
    const bookId = Number(raw);
    if (!Number.isSafeInteger(bookId) || bookId < 1) return failed(new Error("Invalid QuranGallery Shamela book ID."));
    try {
      const env = await callQuranGalleryMcp("shamela_get_details", { book_id: bookId, include_cover: true });
      const sc = env?.result?.structuredContent || {};
      const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "");
      const title = String(sc.book_name || md.match(/^#\s+([^\n]+)/m)?.[1] || locator.record?.title || `كتاب ${bookId}`).trim();
      const author = String(
        sc.author_name ||
        md.match(/\*\*المؤلف\*\*:\s*([^\n]+)/)?.[1]?.replace(/\s*\(ت[^)]*\)/, "") ||
        locator.record?.author ||
        ""
      ).trim();
      const cover = typeof sc.cover_url === "string" && sc.cover_url.startsWith("https://") ? sc.cover_url : undefined;
      return ok(
        baseRecord(this.source, {
          id: `qurangallery:${bookId}`,
          externalId: String(bookId),
          identifier: String(bookId),
          title,
          author,
          language: "ar",
          coverImage: cover,
          sourceUrl: `https://shamela.ws/book/${bookId}`,
          providerFullTextUrl: `https://shamela.ws/book/${bookId}`,
          textUrl: `https://qurangallery.com/mcp/shamela#book-${bookId}`,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "QuranGallery Shamela MCP classical catalog with verbatim in-app page reading.",
          availability: "open-access",
          canImport: true,
          metadata: { bookId },
        })
      );
    } catch (error) {
      return failed(error);
    }
  }

  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" ? ok({ canImport: true, rights: RightsCategory.OPEN_ACCESS }) : propagateFailure<unknown>(r, "Unavailable");
  }

  async getFullText(locator: BookLocator): Promise<ConnectorResponse<FullText>> {
    const bookRes = await this.getBook(locator);
    if (bookRes.status !== "ok" || !bookRes.data) return propagateFailure<FullText>(bookRes, "Could not resolve Shamela book.");
    const bookId = Number(bookRes.data.externalId);
    try {
      const env = await callQuranGalleryMcp("shamela_read", { book_id: bookId, start_page_id: 1, count: 14 }, 20_000);
      const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "").trim();
      if (!md || env?.result?.isError) return failed(new Error("QuranGallery Shamela returned empty text."));
      const sections = md.split(/\n(?=###\s+)/);
      const chapters: Array<{ title: string; content: string }> = [];
      let currentTitle = bookRes.data.title;
      let currentChunk = "";
      for (const part of sections) {
        const clean = part.replace(/^#[^\n]*\n/gm, "").replace(/^\*[^\n]+\*\n/gm, "").trim();
        if (!clean) continue;
        const heading = part.match(/^###\s+([^\n]+)/m)?.[1]?.trim();
        const body = part.replace(/^###\s+[^\n]+\n?/m, "").trim();
        if (!body) continue;
        if (currentChunk.length > 3500) {
          chapters.push({ title: currentTitle, content: currentChunk.trim() });
          currentTitle = heading || `القسم ${chapters.length + 1}`;
          currentChunk = body;
        } else {
          if (!currentChunk && heading) currentTitle = heading;
          currentChunk += (currentChunk ? "\n\n" : "") + (heading ? `【${heading}】\n` : "") + body;
        }
      }
      if (currentChunk.trim()) chapters.push({ title: currentTitle, content: currentChunk.trim() });
      if (chapters.length === 0) chapters.push({ title: bookRes.data.title, content: md });
      return ok({ title: bookRes.data.title, author: bookRes.data.author, chapters });
    } catch (error) {
      return failed(error);
    }
  }

  async getDownloadLinks() { return ok([]); }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      "QuranGallery Shamela MCP (8,594+ classical Arabic books, zero-key JSON-RPC).",
      "Supports structured catalogue lookup, edition details, and verbatim in-app page reading.",
    ]);
  }
}

// ---------------------------------------------------------------------------
// NYU Arabic Collections Online (ACO) — 17,000+ Open public-domain Arabic books with official PDFs & covers
// ---------------------------------------------------------------------------
export class AcoConnector implements LibraryConnector {
  readonly source = "aco" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const url = `${SOURCE_CONFIG.aco.api}/search?q=${encodeURIComponent(q)}`;
      const html = await requestText(this.source, url, 12_000);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      for (const m of html.matchAll(/href="https:\/\/aco\.dlib\.nyu\.edu\/book\/([a-z0-9_]+)\/1\?lang=ar"[^>]*>([^<]{2,140})</gi)) {
        const id = m[1];
        const title = decodeXml(m[2]).trim();
        if (!title || seen.has(id)) continue;
        seen.add(id);
        records.push(
          baseRecord(this.source, {
            id: `aco:${id}`,
            externalId: id,
            identifier: id,
            title,
            author: "NYU Arabic Collections Online",
            language: "ar",
            coverImage: `https://sites.dlib.nyu.edu/viewer/api/image/books/${id}/1/full/!400,400/0/default.jpg`,
            sourceUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
            providerFullTextUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
            rights: RightsCategory.PUBLIC_DOMAIN,
            rightsNote: "Public-domain digitized Arabic volume from NYU Arabic Collections Online with official free PDF.",
            availability: "open-access",
            canImport: true,
            metadata: { acoId: id },
          })
        );
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const id = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^aco:/, "");
    if (!/^[a-z0-9_]{4,40}$/i.test(id)) return failed(new Error("Invalid NYU ACO book identifier."));
    try {
      const apiUrl = `https://sites.dlib.nyu.edu/viewer/api/v1/books/${encodeURIComponent(id)}?lang=ar`;
      const payload = JSON.parse(await requestText(this.source, apiUrl, 15_000));
      const meta = payload?.metadata || {};
      const pdfObj = meta?.pdf_file?.value || {};
      const loUri = typeof pdfObj?.lo?.uri === "string" ? pdfObj.lo.uri : "";
      const hiUri = typeof pdfObj?.hi?.uri === "string" ? pdfObj.hi.uri : "";
      // Prefer lower-bandwidth web PDF (usually 3-20 MB, well within 60 MB vault cap), fallback to hi if <= 55 MB
      const loSize = Number(pdfObj?.lo?.filesize || 0);
      const hiSize = Number(pdfObj?.hi?.filesize || 0);
      let pdfUrl = "";
      if (loUri && (loSize === 0 || loSize <= 58 * 1024 * 1024)) pdfUrl = loUri;
      else if (hiUri && (hiSize === 0 || hiSize <= 58 * 1024 * 1024)) pdfUrl = hiUri;
      else pdfUrl = loUri || hiUri;

      const authors = Array.isArray(meta?.author?.value) ? meta.author.value.filter((a: any) => typeof a === "string" && a.trim()) : [];
      const title = String(locator.record?.title || payload?.title || payload?.displayTitle || `NYU ACO ${id}`).trim();
      const thumb =
        typeof payload?.thumbnail === "string" && payload.thumbnail.startsWith("https://")
          ? payload.thumbnail
          : `https://sites.dlib.nyu.edu/viewer/api/image/books/${id}/1/full/!400,400/0/default.jpg`;

      return ok(
        baseRecord(this.source, {
          id: `aco:${id}`,
          externalId: id,
          identifier: id,
          title,
          author: authors.join("، ") || locator.record?.author || "NYU Arabic Collections Online",
          language: "ar",
          coverImage: thumb,
          pdfUrl: pdfUrl || undefined,
          downloadLinks: pdfUrl ? [pdfUrl] : [],
          sourceUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
          providerFullTextUrl: `https://aco.dlib.nyu.edu/book/${id}/1?lang=ar`,
          rights: RightsCategory.PUBLIC_DOMAIN,
          rightsNote: "Open public-domain Arabic volume from NYU Arabic Collections Online.",
          availability: pdfUrl ? "open-access" : "official-source-only",
          canImport: Boolean(pdfUrl),
        })
      );
    } catch (error) {
      return failed(error);
    }
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    if (r.status !== "ok" || !r.data) return propagateFailure<unknown>(r, "Could not verify NYU ACO book.");
    return ok({ rights: RightsCategory.PUBLIC_DOMAIN, pdfUrl: r.data.pdfUrl, canImport: r.data.canImport });
  }
  async getFullText() { return unsupported<FullText>("NYU ACO full text is its official public-domain PDF; import into the built-in PDF reader."); }
  async getDownloadLinks(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" && r.data ? ok(r.data.downloadLinks || []) : propagateFailure<string[]>(r, "Unavailable");
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, [
      "NYU Arabic Collections Online (ACO) — 17,000+ public-domain Arabic books with official direct PDF downloads.",
    ]);
  }
}

// ---------------------------------------------------------------------------
// Waqfeya (waqfeya.net) — Open Arabic Book Catalog + Direct Official PDF Import
// ---------------------------------------------------------------------------
export class WaqfeyaConnector implements LibraryConnector {
  readonly source = "waqfeya" as const;

  async search(query: string, limit = 10): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    const q = query.trim();
    if (!q) return ok([]);
    try {
      const url = `https://waqfeya.net/books?q=${encodeURIComponent(q)}`;
      const html = await requestText(this.source, url, 12_000);
      const records: ExternalLibraryRecord[] = [];
      const seen = new Set<string>();
      const cardRe = /href="(\/books\/[^"?#]+)"[^>]*>[\s\S]{0,650}?<img[^>]+alt="([^"]{2,140})"[^>]+src="([^"]+)"/gi;
      for (const m of html.matchAll(cardRe)) {
        const slugPath = m[1];
        const title = decodeXml(m[2]).trim();
        const cover = m[3].startsWith("https://") ? m[3] : undefined;
        if (!title || seen.has(slugPath)) continue;
        seen.add(slugPath);
        records.push(
          baseRecord(this.source, {
            id: `waqfeya:${slugPath.replace(/^\/books\//, "")}`,
            externalId: slugPath.replace(/^\/books\//, ""),
            title,
            author: "",
            language: "ar",
            coverImage: cover,
            sourceUrl: `https://waqfeya.net${slugPath}`,
            providerFullTextUrl: `https://waqfeya.net${slugPath}`,
            rights: RightsCategory.OPEN_ACCESS,
            rightsNote: "Waqfeya open Arabic library with direct official PDF download.",
            availability: "open-access",
            canImport: true,
          })
        );
        if (records.length >= cap(limit)) break;
      }
      return ok(records);
    } catch (error) {
      return failed(error);
    }
  }

  async getBook(locator: BookLocator): Promise<ConnectorResponse<ExternalLibraryRecord>> {
    const slug = String(locator.record?.externalId || locator.identifier || locator.id || "").replace(/^waqfeya:/, "").replace(/^\/books\//, "");
    if (!slug || slug.includes("..") || slug.includes("?") || slug.includes("#")) {
      return failed(new Error("Invalid Waqfeya book slug."));
    }
    const pageUrl = `https://waqfeya.net/books/${encodeURI(slug)}`;
    try {
      const html = await requestText(this.source, pageUrl, 15_000);
      // Extract direct HTTPS PDF URLs from the official Waqfeya book page (typically archive.org/download/.../*.pdf)
      const allPdfs = [...new Set([...html.matchAll(/https:\/\/[^"'\s<>\\]+\.pdf(?:\?[^"'\s<>\\]*)?/gi)].map((m) => m[0]))];
      // Prefer main book PDF, skipping obvious cover/front-matter PDFs (00 / cover / ghilaf / waqfeya0)
      const rankedPdfs = allPdfs
        .filter((u) => {
          try {
            const parsed = new URL(u);
            const h = parsed.hostname.toLowerCase();
            return h === "archive.org" || h.endsWith(".archive.org") || h === "waqfeya.net" || h.endsWith(".waqfeya.net") || h.endsWith(".us.archive.org");
          } catch {
            return false;
          }
        })
        .sort((a, b) => {
          const score = (u: string) => {
            const low = u.toLowerCase();
            let s = 0;
            if (/(?:cover|ghilaf|wagheha|front|00_|_00\.pdf|fihris)/i.test(low)) s -= 10;
            if (/-pdf\.pdf$/i.test(low)) s += 3;
            if (/archive\.org\/download\//i.test(low)) s += 2;
            return s;
          };
          return score(b) - score(a);
        });
      const pdfUrl = rankedPdfs[0] || undefined;
      const titleMatch = html.match(/<h1[^>]*>([^<]{2,160})<\/h1>/i);
      const coverMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="(https:\/\/[^"]+)"/i);
      const title = decodeXml(titleMatch?.[1] || locator.record?.title || slug).trim();
      const cover = locator.record?.coverImage || (coverMatch?.[1] && coverMatch[1].startsWith("https://") ? coverMatch[1] : undefined);

      return ok(
        baseRecord(this.source, {
          id: `waqfeya:${slug}`,
          externalId: slug,
          title,
          author: locator.record?.author || "",
          language: "ar",
          coverImage: cover,
          pdfUrl,
          downloadLinks: rankedPdfs.slice(0, 6),
          sourceUrl: pageUrl,
          providerFullTextUrl: pageUrl,
          rights: RightsCategory.OPEN_ACCESS,
          rightsNote: "Waqfeya open Arabic library PDF.",
          availability: pdfUrl ? "open-access" : "official-source-only",
          canImport: Boolean(pdfUrl),
        })
      );
    } catch (error) {
      return failed(error);
    }
  }
  getMetadata(locator: BookLocator) { return this.getBook(locator); }
  async getAvailability(locator: BookLocator) {
    const r = await this.getBook(locator);
    if (r.status !== "ok" || !r.data) return propagateFailure<unknown>(r, "Could not verify Waqfeya book.");
    return ok({ pdfUrl: r.data.pdfUrl, canImport: r.data.canImport });
  }
  async getFullText() { return unsupported<FullText>("Waqfeya full text is its official PDF; import into the built-in PDF reader."); }
  async getDownloadLinks(locator: BookLocator) {
    const r = await this.getBook(locator);
    return r.status === "ok" && r.data ? ok(r.data.downloadLinks || []) : propagateFailure<string[]>(r, "Unavailable");
  }
  getSourceInformation() {
    return enabledSourceInformation(this.source, ["Waqfeya open Arabic PDF library (waqfeya.net) with direct in-app PDF import."]);
  }
}

// ---------------------------------------------------------------------------
// Discovery Connectors: Alwaraq, Islamweb Library, Noor-Book, QDL, optional Qaf.ai MCP
// ---------------------------------------------------------------------------

/** iShamela：非官方阅读器 App，代码 MIT，书数据为第三方转存，不构成授权。
 * 适配器如实 unsupported；文本走 Shamela 官方 MCP。 */
export class IShamelaConnector implements LibraryConnector {
  readonly source = 'ishamela' as const;
  async search(): Promise<ConnectorResponse<ExternalLibraryRecord[]>> {
    return unsupported('iShamela 无对外搜索 API，书数据非官方授权；请用 Shamela 官方源。');
  }
  async getBook() { return unsupported<ExternalLibraryRecord>('iShamela 无官方书籍详情接口。'); }
  getMetadata(locator: BookLocator) { return this.getBook(); }
  async getAvailability() { return unsupported('iShamela 不提供书目可用性接口。'); }
  async getFullText() { return unsupported<FullText>('iShamela 文本非官方授权，不接入。'); }
  async getDownloadLinks() { return ok([]); }
  getSourceInformation() { return enabledSourceInformation('ishamela', ['非官方 App；代码 MIT，书数据不构成 Shamela 授权。']); }
}

export function createLibraryConnectors(): Record<LibrarySource, LibraryConnector> {
  const megaDeps = { RightsCategory, ok, unsupported, failed, requestText, baseRecord, enabledSourceInformation, cap };
  return {
    openlibrary: new OpenLibraryConnector(),
    archive: new InternetArchiveConnector(),
    gutenberg: new GutenbergConnector(),
    googlebooks: new GoogleBooksConnector(),
    europeana: new EuropeanaConnector(),
    wikisource: new WikisourceConnector(),
    ar_wikisource: new ArabicWikisourceConnector(),
    openalex: new OpenAlexConnector(),
    crossref: new CrossrefConnector(),
    arxiv: new ArxivConnector(),
    europepmc: new EuropePmcConnector(),
    pmc: new PmcConnector(),
    pubmed: new PubmedConnector(),
    shamela: new ShamelaConnector(),
    loc: new LocConnector(),
    doaj: new DoajConnector(),
    semanticscholar: new SemanticScholarConnector(),
    core: new CoreConnector(),
    hindawi: new HindawiConnector(),
    turath: new TurathConnector(),
    islamhouse: new IslamHouseConnector(),
    standardebooks: new StandardEbooksConnector(),
    qurangallery: new QuranGalleryShamelaConnector(),
    aco: new AcoConnector(),
    waqfeya: new WaqfeyaConnector(),
    alwaraq: new PortalDiscoveryConnector("alwaraq", (q) => `https://www.alwaraq.net/Core/SearchServlet/searchabsone?AllOffset=1&RangeOp=-1&WordForm=1&offset=1&option=1&searchtext=${Buffer.from(q, 'utf8').toString('base64')}`, "Alwaraq classical Arabic heritage portal."),
    islamweb: new PortalDiscoveryConnector("islamweb", (q) => `https://www.islamweb.net/ar/library/?q=${encodeURIComponent(q)}`, "Islamweb classical Islamic library portal."),
    noorbook: new PortalDiscoveryConnector("noorbook", (q) => `https://www.noor-book.com/?search_for=${encodeURIComponent(q)}`, "Noor Book Arabic digital library portal."),
    qdl: new PortalDiscoveryConnector("qdl", (q) => `https://www.qdl.qa/en/search/site/${encodeURIComponent(q)}`, "Qatar Digital Library historical manuscripts portal."),
    qaf: new QafAiConnector(),
    ctext: createCtextConnector(megaDeps),
    shuge: createShugeConnector(megaDeps),
    doab: createDoabConnector(megaDeps),
    gutendex: createGutendexConnector(megaDeps),
    unpaywall: new UnpaywallConnector(),
    planetebook: createPlanetEbookConnector(megaDeps),
    kanripo: createKanripoConnector(megaDeps),
    openiti: new OpenITIConnector(),
    asfar: new AsfarConnector(),
    ishamela: new IShamelaConnector()
  };
}

export const libraryConnectors: LibraryConnector[] = Object.values(createLibraryConnectors());

export function getLibraryConnector(id: LibrarySource): LibraryConnector | undefined {
  return libraryConnectors.find(connector => connector.source === id);
}

function normalizeIsbnIdentity(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.replace(/[^0-9Xx]/g, '').toUpperCase();
  if (/^\d{13}$/.test(value)) {
    const checksum = [...value].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
    return checksum % 10 === 0 ? value : undefined;
  }
  if (!/^\d{9}[\dX]$/.test(value)) return undefined;
  const checksum = [...value.slice(0, 9)].reduce((sum, digit, index) => sum + Number(digit) * (10 - index), 0) + (value[9] === 'X' ? 10 : Number(value[9]));
  if (checksum % 11 !== 0) return undefined;
  const isbn13Prefix = `978${value.slice(0, 9)}`;
  const checksum13 = [...isbn13Prefix].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return `${isbn13Prefix}${(10 - checksum13 % 10) % 10}`;
}

function recordSourceIdentity(record: ExternalLibraryRecord): string | undefined {
  const id = record.externalId?.trim() || record.id?.trim();
  return id ? `${record.source}:${id}` : undefined;
}

function dedupeByExactIdentifier(records: ExternalLibraryRecord[]): ExternalLibraryRecord[] {
  const output: ExternalLibraryRecord[] = [];
  const groups: Array<{
    primary: ExternalLibraryRecord;
    records: ExternalLibraryRecord[];
    dois: Set<string>;
    isbns: Set<string>;
    sourceIds: Set<string>;
  }> = [];
  for (const record of records) {
    const doi = normalizeAcademicDoi(record.doi);
    const isbns = new Set((record.isbn || []).map(normalizeIsbnIdentity).filter((value): value is string => !!value));
    const sourceId = recordSourceIdentity(record);
    const exactDoiGroup = doi ? groups.find(group => group.dois.has(doi) && (!isbns.size || !group.isbns.size || [...isbns].some(isbn => group.isbns.has(isbn)))) : undefined;
    let match = exactDoiGroup;

    if (!match && sourceId) {
      const sourceMatches = groups.filter(group => group.sourceIds.has(sourceId)
        && (!doi || [...group.dois].every(existingDoi => existingDoi === doi))
        && (!isbns.size || !group.isbns.size || [...isbns].some(isbn => group.isbns.has(isbn))));
      if (sourceMatches.length === 1) match = sourceMatches[0];
    }

    if (!match && isbns.size) {
      const isbnMatches = groups.filter(group => {
        const doiConflict = doi !== undefined && [...group.dois].some(existingDoi => existingDoi !== doi);
        return !doiConflict && [...isbns].some(isbn => group.isbns.has(isbn));
      });
      if (isbnMatches.length === 1) match = isbnMatches[0];
      else if (isbnMatches.length > 1) {
        const candidateDois = new Set(isbnMatches.flatMap(group => [...group.dois]));
        if (doi) candidateDois.add(doi);
        if (candidateDois.size <= 1) match = isbnMatches[0];
      }
    }

    if (!match) {
      output.push(record);
      groups.push({
        primary: record,
        records: [record],
        dois: new Set(doi ? [doi] : []),
        isbns,
        sourceIds: new Set(sourceId ? [sourceId] : [])
      });
      continue;
    }

    match.records.push(record);
    if (doi) match.dois.add(doi);
    for (const isbn of isbns) match.isbns.add(isbn);
    if (sourceId) match.sourceIds.add(sourceId);

    const existing = match.primary;
    existing.isbn = [...new Set([...(existing.isbn || []), ...(record.isbn || [])])];
    if (!existing.doi && doi) existing.doi = doi;
    if (!existing.identifier && record.identifier) existing.identifier = record.identifier;
    const alternateLinks = [
      ...(record.alternateSources || []),
      { source: record.source, name: record.sourceName, url: record.sourceUrl }
    ];
    existing.alternateSources ||= [];
    for (const alternate of alternateLinks) {
      if (alternate.source === existing.source && alternate.url === existing.sourceUrl) continue;
      if (!existing.alternateSources.some(source => source.source === alternate.source && source.url === alternate.url)) {
        existing.alternateSources.push(alternate);
      }
    }
  }
  return output;
}


/** 阿拉伯语拼写变体归一：去变音符号/ tatweel，统一 ة/ه、ي/ى、إأآ/ا、ؤ/و、ئ/ي。 */
export function normalizeArabicKey(value: string): string {
  return String(value || '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}
/** 跨源同书合并：归一书名+作者相同则合并，保留 alternateSources 显示真实来源。 */
function dedupeByTitleAuthor(records: ExternalLibraryRecord[]): ExternalLibraryRecord[] {
  const byKey = new Map<string, ExternalLibraryRecord>();
  const out: ExternalLibraryRecord[] = [];
  for (const r of records) {
    const key = `${normalizeArabicKey(r.title)}|${normalizeArabicKey(r.author)}`;
    if (!normalizeArabicKey(r.title)) { out.push(r); continue; }
    const existing = byKey.get(key);
    if (!existing) { byKey.set(key, r); out.push(r); continue; }
    existing.alternateSources ||= [];
    if (r.source !== existing.source && !existing.alternateSources.some(a => a.source === r.source && a.url === r.sourceUrl)) {
      existing.alternateSources.push({ source: r.source, name: r.sourceName, url: r.sourceUrl });
    }
    if (!existing.coverImage && r.coverImage) existing.coverImage = r.coverImage;
    if (!existing.pdfUrl && r.pdfUrl) existing.pdfUrl = r.pdfUrl;
    if (!existing.epubUrl && r.epubUrl) existing.epubUrl = r.epubUrl;
    if (!existing.textUrl && r.textUrl) existing.textUrl = r.textUrl;
  }
  return out;
}

export async function searchLibrary(query: string, options: LibrarySearchOptions = {}): Promise<{ results: ExternalLibraryRecord[]; sources: SourceSearchStatus[] }> {
  if (!isQueryCompliant(query)) {
    return { results: [], sources: [] };
  }
  const selectedIds = options.sources || ['openlibrary', 'archive', 'gutenberg', 'openalex', 'crossref', 'arxiv', 'europepmc', 'pmc', 'pubmed', 'googlebooks', 'europeana', 'wikisource', 'ar_wikisource', 'shamela', 'loc', 'doaj', 'semanticscholar', 'core', 'hindawi', 'turath', 'islamhouse', 'standardebooks', 'planetebook', 'kanripo', 'ctext', 'shuge', 'doab', 'gutendex'];
  const limit = cap(options.limit || 10);
  const selected = selectedIds.map(id => getLibraryConnector(id)).filter((connector): connector is LibraryConnector => !!connector);
  const enabled = selected.filter(connector => isLibraryConnectorEnabled(connector.source));
  const disabledStatuses: SourceSearchStatus[] = selected
    .filter(connector => !isLibraryConnectorEnabled(connector.source))
    .map(connector => ({ source: connector.source, name: SOURCE_NAMES[connector.source], status: 'disabled', count: 0, reason: disabledSourceReason(connector.source) }));

  const timeoutMs = Math.max(500, Math.min(15_000, Math.floor(options.timeoutMs ?? 2_800)));
  const settled = await Promise.all(enabled.map(async connector => {
    try {
      const response = await Promise.race([
        connector.search(query, limit),
        new Promise<ConnectorResponse<ExternalLibraryRecord[]>>(resolve => {
          setTimeout(() => resolve(failed<ExternalLibraryRecord[]>(new Error(`Source search timed out after ${timeoutMs}ms`))), timeoutMs);
        })
      ]);
      return { connector, response };
    } catch (error) {
      // A single adapter rejection must not fail the unified search for every source.
      return { connector, response: failed<ExternalLibraryRecord[]>(error) };
    }
  }));
  const results: ExternalLibraryRecord[] = [];
  const sources: SourceSearchStatus[] = [...disabledStatuses];
  for (const { connector, response } of settled) {
    const filteredData = response.status === 'ok'
      ? (response.data || []).filter(r => isBookCompliant(r) && (!options.coverOnly || hasVerifiedRealCover(r.coverImage)))
      : [];
    if (response.status === 'ok') results.push(...filteredData);
    sources.push({ source: connector.source, name: SOURCE_NAMES[connector.source], status: response.status, count: filteredData.length, reason: response.reason });
  }
  const deduped = dedupeByTitleAuthor(dedupeByExactIdentifier(results));
  deduped.sort((a, b) => Number(hasVerifiedRealCover(b.coverImage)) - Number(hasVerifiedRealCover(a.coverImage)));
  return { results: deduped, sources };
}

export function clearLibraryConnectorCache(): void {
  cache.clear();
  lastRequestBySource.clear();
  requestQueueBySource.clear();
}

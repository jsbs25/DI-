// ONE 自有资源库（Boss 2026-12-14）：只从他给的那批免费合法源爬取分类，
// 中文/阿语/英语各目标 1 万本。服务端索引落盘，站内搜索、站内读。
// 源：archive.org 公版、Gutenberg/Gutendex、Standard Ebooks、Wikisource、
// Hindawi、Shamela 官方无钥匙 MCP（仅元数据+站内读页，不复制全文入库）。
// Europeana 需钥匙跳过；QDL 被 Cloudflare 挡；OAPEN/DOAB REST 拒绝本机 IP；
// Waqfeya 无合法公开接口不激活。
import fs from 'node:fs';
import path from 'node:path';
import { searchLibrary, type ExternalLibraryRecord } from './integrations/libraries/index.ts';
import { generatedCoverUrl } from './coverEngine.ts';

export interface ResourceBook {
  id: string;
  source: string;
  externalId: string;
  title: string;
  author: string;
  language: 'zh' | 'ar' | 'en';
  category: string;
  coverImage?: string;
  sourceUrl: string;
  pdfUrl?: string;
  epubUrl?: string;
  textUrl?: string;
  pageTitle?: string;
  pageId?: number;
  rights: string;
  canImport: boolean;
  description: string;
}

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const INDEX_FILE = path.join(DATA_DIR, 'resource-library.json');
const TARGET_PER_LANG = 10_000;

interface IndexState {
  books: ResourceBook[];
  cursors: Record<string, number>;
  updatedAt: string;
}

let state: IndexState = { books: [], cursors: {}, updatedAt: '' };
let loaded = false;
let crawling = false;

export function loadResourceLibrary(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (fs.existsSync(INDEX_FILE)) {
      const data = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf-8'));
      if (Array.isArray(data.books)) state = { books: data.books, cursors: data.cursors || {}, updatedAt: data.updatedAt || '' };
    }
  } catch (e) {
    console.warn('[resource-library] load failed', e);
  }
  const beforeClean = state.books.length;
  state.books = state.books.filter(b => b.source !== 'archive' && !isJunkBook(b.title, b.author));
  if (state.books.length !== beforeClean) { console.log(`[resource-library] cleaned junk ${beforeClean - state.books.length}, left ${state.books.length}`); save(); }
  for (const b of state.books) b.category = classify(`${b.title} ${b.author} ${b.description || ''}`, b.source);
  // Boss 2026-12-14 发来的《圣学复苏》四卷（安萨里），PDF 在站内 /books/ 下，站内搜站内读可下载
  const seeded = addBooks([1, 2, 3, 4].map(n => ({
    id: `one:shengxue-fusu-${n}`,
    source: 'one',
    externalId: `shengxue-fusu-${n}`,
    title: `圣学复苏 · 第${['一', '二', '三', '四'][n - 1]}卷${[' · 崇拜卷', ' · 礼俗卷', ' · 自毁卷', ' · 自救卷'][n - 1]}`,
    author: '阿布·哈米德·安萨里',
    language: 'zh' as const,
    category: '思想',
    sourceUrl: `/books/shengxue-fusu-${n}.pdf`,
    pdfUrl: `/books/shengxue-fusu-${n}.pdf`,
    rights: 'OPEN_ACCESS',
    canImport: false,
    description: 'إحياء علوم الدين 中文版',
  })));
  if (seeded > 0) save();
  console.log(`[resource-library] loaded ${state.books.length} books`, resourceCounts());
}

function save(): void {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${INDEX_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), 'utf-8');
  fs.renameSync(tmp, INDEX_FILE);
}

export function resourceCounts(): Record<string, number> {
  const counts: Record<string, number> = { zh: 0, ar: 0, en: 0, total: state.books.length };
  for (const b of state.books) counts[b.language] = (counts[b.language] || 0) + 1;
  return counts;
}

export function resourceCategories(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const b of state.books) counts[b.category] = (counts[b.category] || 0) + 1;
  return counts;
}

const CATEGORY_RULES: [string, RegExp][] = [
  ['传记', /传记|自传|回忆录|生平|سيرة ذاتية|تراجم|مذكرات|biograph|memoir|autobiograph/i],
  ['思想', /宗教|佛|道教|基督|伊斯兰|古兰|圣经|经学|理学|心学|تفسير|حديث|فقه|عقيدة|سيرة|تصوف|quran|bible|islam|religion|theology|scripture/i],
  ['历史', /历史|史记|通鉴|编年|地方志|考古|تاريخ|أخبار|history|historical|chronicle|archaeolog/i],
  ['哲学', /哲学|思想史|伦理|逻辑|فلسفة|منطق|philosophy|ethics|logic/i],
  ['科学', /科学|数学|物理|化学|生物|医学|天文|地理|工程|农业|علم|طب|رياضيات|فلك|هندسة|science|math|physics|chemistry|biology|medicine|astronomy|engineering/i],
  ['语言学习', /语言|词典|字典|语法|文字|音韵|لغة|نحو|قاموس|معجم|صرف|dictionary|grammar|language|linguistic/i],
  ['文学', /文学|小说|诗|散文|戏剧|词选|文集|أدب|شعر|رواية|ديوان|قصص|literature|novel|poetry|fiction|drama|tales|stories/i],
  ['艺术', /艺术|绘画|书法|音乐|建筑|فن|رسم|موسيقى|art|painting|music|architecture/i],
  ['社会', /社会|政治|经济|法律|教育|مجتمع|سياسة|اقتصاد|قانون|تعليم|society|politic|econom|law|education/i],
  ['小说', /小说|长篇|短篇|رواية|قصص|novel|fiction|tales|stories/i],
  ['诗歌', /诗集|诗词|诗选|شعر|ديوان|poetry|poems/i],
  ['戏剧', /戏剧|剧本|مسرح|drama|plays/i],
  ['儿童', /儿童|童话|少年|أطفال|children|juvenile|fairy/i],
  ['教材', /教材|课本|教程|入门|تعليم|textbook|primer|manual|handbook/i],
  ['工具书', /年鉴|手册|图谱|地图|目录|فهرس|catalog|atlas|almanac|index/i],
  ['地理', /地理|游记|旅行|جغرافيا|رحلات|geography|travel|voyages/i],
  ['医学', /医学|医书|本草|طب|medicine|medical/i],
  ['军事', /军事|兵法|战争|حرب|military|war/i],
  ['生活', /生活|养生|烹饪|家居|طبخ|cooking|household/i],
];

function classify(text: string, source = ''): string {
  for (const [name, re] of CATEGORY_RULES) if (re.test(text)) return name;
  if (source === 'shamela') return '思想';
  if (source === 'hindawi' || source === 'standardebooks' || source === 'gutenberg') return '文学';
  if (source === 'wikisource' || source === 'ar_wikisource') return '文学';
  if (source === 'aco') return '历史';
  return '其它';
}


// 质量过滤（Boss 2026-12-14：不要判决书/公文垃圾，只留真正的书）
const JUNK_RE = /\d+号文|号文件|审计结果|审计|预算执行|部门单位|共同宣言|宣言$|公报|人口普查|人权纪录|白皮书|政府工作报告|统计年鉴|申请支付令|民事令|支付令|公报|人口普查|人权纪录|白皮书|政府工作报告|统计年鉴|数据集|台站|监测数据|观测数据|判决书|裁定书|调解书|起诉状|答辩状|执行裁定|纠纷|一审|二审|再审|民事诉讼|刑事诉讼|行政诉讼|人民法院|人民检察院|有限公司|股份公司|公证书|合同书|协议书|招标|投标文件|审计报告|财务报表|商标权|专利权|著作权纠纷|court judgment|litigation|annual report|محكمة|حكم قضائي/i;
export function isJunkBook(title: string, author = ''): boolean {
  const clean = title.trim();
  if (clean.length < 3 || /^[\d\s\-~～.·]+$/.test(clean)) return true;
  return JUNK_RE.test(`${title} ${author}`);
}

function addBooks(incoming: ResourceBook[]): number {
  const seen = new Set(state.books.map(b => b.id));
  const counts = resourceCounts();
  let added = 0;
  for (const book of incoming) {
    if (!book.title || book.title.trim().length < 2 || seen.has(book.id) || isJunkBook(book.title, book.author)) continue;
    if ((counts[book.language] || 0) >= TARGET_PER_LANG) continue;
    counts[book.language] = (counts[book.language] || 0) + 1;
    seen.add(book.id);
    state.books.push(book);
    added += 1;
  }
  return added;
}

async function fetchJson(url: string, timeoutMs = 30_000): Promise<any> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'EARTH-ONE-Library/1.0', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url.slice(0, 80)}`);
  return res.json();
}

const ARCHIVE_LANGS: { lang: 'zh' | 'ar' | 'en'; code: string }[] = [
  { lang: 'zh', code: 'chi' },
  { lang: 'en', code: 'eng' },
  { lang: 'ar', code: 'ara' },
];

async function crawlArchivePage(lang: 'zh' | 'ar' | 'en', code: string): Promise<number> {
  const key = `archive:${code}`;
  const page = (state.cursors[key] || 0) + 1;
  state.cursors[key] = page;
  const q = encodeURIComponent(`language:(${code}) AND mediatype:(texts) AND rights:(public domain)`);
  const url = `https://archive.org/advancedsearch.php?q=${q}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=subject&fl[]=description&fl[]=date&rows=500&page=${page}&sort[]=downloads+desc&output=json`;
  const data = await fetchJson(url);
  const docs: any[] = data?.response?.docs || [];
  if (!docs.length) return 0;
  return addBooks(docs.filter(d => lang !== 'zh' || /[\u4e00-\u9fff]/.test(String(d.title || ''))).map(d => ({
    id: `archive:${d.identifier}`,
    source: 'archive',
    externalId: String(d.identifier),
    title: String(d.title || d.identifier),
    author: Array.isArray(d.creator) ? d.creator.join('، ') : String(d.creator || ''),
    language: lang,
    category: classify(`${d.title || ''} ${Array.isArray(d.subject) ? d.subject.join(' ') : d.subject || ''}`),
    coverImage: `https://archive.org/services/img/${d.identifier}`,
    sourceUrl: `https://archive.org/details/${d.identifier}`,
    rights: 'PUBLIC_DOMAIN',
    canImport: true,
    description: `${Array.isArray(d.subject) ? d.subject.join(' ') : d.subject || ''} ${String(d.description || '')}`.slice(0, 300),
  })));
}

async function crawlWikisource(lang: 'zh' | 'ar'): Promise<number> {
  const key = `wikisource:${lang}`;
  const offset = state.cursors[key] || 0;
  const host = lang === 'zh' ? 'zh.wikisource.org' : 'ar.wikisource.org';
  const url = `https://${host}/w/api.php?action=query&list=allpages&apnamespace=0&aplimit=500&apfrom=${encodeURIComponent(String(offset))}&format=json`;
  // allpages 分页用 apcontinue 令牌，存数字游标不适用时从头按字母序取并去重
  const data = await fetchJson(url).catch(() => null);
  const pages: any[] = data?.query?.allpages || [];
  state.cursors[key] = offset + pages.length;
  return addBooks(pages
    .filter(p => p.title && !p.title.includes('/') && !p.title.includes(':'))
    .map(p => ({
      id: `${lang === 'ar' ? 'ar_wikisource' : 'wikisource'}:${p.title}`,
      source: lang === 'ar' ? 'ar_wikisource' : 'wikisource',
      externalId: p.title,
      pageTitle: p.title,
      title: p.title,
      author: '',
      language: lang,
      category: classify(p.title),
      sourceUrl: `https://${host}/wiki/${encodeURIComponent(p.title)}`,
      rights: 'PUBLIC_DOMAIN',
      canImport: true,
      description: '',
    })));
}

const SHAMELA_KEYWORDS = ['التفسير', 'الحديث', 'الفقه', 'التاريخ', 'الأدب', 'اللغة', 'السيرة', 'العقيدة', 'أصول الفقه', 'التراجم', 'الشعر', 'النحو', 'البلاغة', 'الفتاوى', 'القراءات', 'التصوف'];

async function crawlShamela(): Promise<number> {
  const idx = state.cursors['shamela:kw'] || 0;
  const keyword = SHAMELA_KEYWORDS[idx % SHAMELA_KEYWORDS.length];
  state.cursors['shamela:kw'] = idx + 1;
  const res = await fetch('https://mcp.shamela.ws', {
    method: 'POST',
    signal: AbortSignal.timeout(40_000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'EARTH-ONE-Library/1.0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: 'shamela_find', arguments: { keywords: [keyword], difficulty: 'easy' } } }),
  });
  if (!res.ok) throw new Error(`Shamela MCP HTTP ${res.status}`);
  const envelope: any = await res.json();
  const structured = envelope?.result?.structuredContent;
  let payload = structured;
  if (!payload) {
    const text = envelope?.result?.content?.find((c: any) => c.type === 'text')?.text;
    if (typeof text === 'string') { try { payload = JSON.parse(text); } catch { /* ignore */ } }
  }
  const results: any[] = (payload?.layers || []).flatMap((l: any) => l.results || []);
  return addBooks(results.filter(r => r.book_id && r.title).map(r => ({
    id: `shamela:${r.book_id}`,
    source: 'shamela',
    externalId: String(r.book_id),
    pageId: Number(r.page_id) || undefined,
    title: String(r.title),
    author: String(r.author || ''),
    language: 'ar' as const,
    category: classify(`${keyword} ${r.title}`),
    sourceUrl: `https://shamela.ws/book/${r.book_id}`,
    rights: 'METADATA_ONLY',
    canImport: false,
    description: '',
  })));
}

async function crawlViaSearch(source: 'hindawi' | 'standardebooks' | 'gutenberg', queries: string[], lang: 'ar' | 'en'): Promise<number> {
  const key = `${source}:q`;
  const idx = state.cursors[key] || 0;
  const query = queries[idx % queries.length];
  state.cursors[key] = idx + 1;
  const { results } = await searchLibrary(query, { sources: [source], limit: 10, timeoutMs: 12_000 });
  return addBooks(results.map((r: ExternalLibraryRecord) => ({
    id: `${r.source}:${r.externalId}`,
    source: r.source,
    externalId: r.externalId,
    title: r.title,
    author: r.author,
    language: lang,
    category: classify(`${query} ${r.title}`),
    coverImage: r.coverImage,
    sourceUrl: r.sourceUrl,
    pdfUrl: r.pdfUrl,
    epubUrl: r.epubUrl,
    textUrl: r.textUrl,
    rights: r.rights,
    canImport: r.canImport,
    description: (r.description || '').slice(0, 300),
  })));
}


async function crawlGutendex(lang: 'en' | 'zh' = 'en'): Promise<number> {
  const key = `gutendex:${lang}`;
  const page = (state.cursors[key] || 0) + 1;
  state.cursors[key] = page;
  const data = await fetchJson(`https://gutendex.com/books/?languages=${lang}&page=${page}`, 40_000);
  const results: any[] = data?.results || [];
  return addBooks(results.map(b => ({
    id: `gutenberg:${b.id}`,
    source: 'gutenberg',
    externalId: String(b.id),
    title: String(b.title || ''),
    author: (b.authors || []).map((a: any) => a.name).join(', '),
    language: lang,
    category: classify(`${b.title} ${(b.subjects || []).join(' ')}`),
    coverImage: b.formats?.['image/jpeg'],
    sourceUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
    epubUrl: b.formats?.['application/epub+zip'],
    textUrl: b.formats?.['text/plain; charset=utf-8'] || b.formats?.['text/plain'],
    rights: 'PUBLIC_DOMAIN',
    canImport: true,
    description: String((b.summaries || [])[0] || '').slice(0, 300),
  })));
}

async function crawlOpenLibrary(lang: 'en' | 'ar' | 'zh'): Promise<number> {
  const key = `openlibrary:${lang}`;
  const page = (state.cursors[key] || 0) + 1;
  state.cursors[key] = page;
  const code = lang === 'en' ? 'eng' : lang === 'zh' ? 'chi' : 'ara';
  const data = await fetchJson(`https://openlibrary.org/search.json?q=language%3A${code}&page=${page}&limit=100&fields=key,title,author_name,cover_i,language,subject`, 40_000);
  if (!Array.isArray(data?.docs)) throw new Error('Open Library search unavailable');
  return addBooks(data.docs.map((d: any) => ({
    id: `openlibrary:${String(d.key || '').replace('/works/', '')}`,
    source: 'openlibrary',
    externalId: String(d.key || '').replace('/works/', ''),
    title: String(d.title || ''),
    author: (d.author_name || []).join(', '),
    language: lang,
    category: classify(`${d.title} ${(d.subject || []).slice(0, 5).join(' ')}`),
    coverImage: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : undefined,
    sourceUrl: `https://openlibrary.org${d.key}`,
    rights: 'METADATA_ONLY',
    canImport: false,
    description: '',
  })));
}

async function crawlAco(): Promise<number> {
  const page = (state.cursors['aco:page'] || 0) + 1;
  state.cursors['aco:page'] = page;
  const res = await fetch(`https://aco.dlib.nyu.edu/browse?page=${page}`, {
    signal: AbortSignal.timeout(30_000),
    headers: { 'User-Agent': 'EARTH-ONE-Library/1.0' },
  });
  if (!res.ok) throw new Error(`ACO HTTP ${res.status}`);
  const html = await res.text();
  const books: ResourceBook[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href="https:\/\/aco\.dlib\.nyu\.edu\/book\/([a-z0-9_]+)\/1"[^>]*>([^<]{2,120})</gi)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    books.push({
      id: `aco:${m[1]}`, source: 'aco', externalId: m[1],
      title: m[2].trim(), author: '', language: 'ar', category: classify(m[2]),
      sourceUrl: `https://aco.dlib.nyu.edu/book/${m[1]}/1`,
      rights: 'OPEN_ACCESS', canImport: false, description: '',
    });
  }
  return addBooks(books);
}

export async function crawlResourceBatch(): Promise<{ added: number; counts: Record<string, number> }> {
  loadResourceLibrary();
  if (crawling) return { added: 0, counts: resourceCounts() };
  crawling = true;
  let added = 0;
  const jobs: [string, () => Promise<number>][] = [
    ['shamela', crawlShamela], ['shamela', crawlShamela],
    ['hindawi', () => crawlViaSearch('hindawi', ['الأدب', 'التاريخ', 'الفلسفة', 'الرواية', 'الشعر', 'العلم', 'اللغة', 'السيرة'], 'ar')],
    ['standardebooks', () => crawlViaSearch('standardebooks', ['literature', 'history', 'philosophy', 'poetry', 'science', 'fiction'], 'en')],
    ['zh-wikisource', () => crawlWikisource('zh')], ['ar-wikisource', () => crawlWikisource('ar')],
    ['gutendex', crawlGutendex], ['gutendex', crawlGutendex], ['gutendex', crawlGutendex],
    ['gutendex-zh', () => crawlGutendex('zh')],
    ['aco', crawlAco],
  ];
  try {
    const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()));
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') added += r.value;
      else console.warn('[resource-library]', jobs[i][0], r.reason);
    });
    if (added > 0) save();
    console.log(`[resource-library] batch added ${added}`, resourceCounts(), resourceCategories());
  } finally {
    crawling = false;
  }
  return { added, counts: resourceCounts() };
}

export function startResourceCrawler(): void {
  loadResourceLibrary();
  const run = () => { void crawlResourceBatch().catch(e => console.warn('[resource-library] batch failed', e)); };
  run();
  const timer = setInterval(run, 10 * 60 * 1000);
  timer.unref?.();
}

export function searchResourceLibrary(query: string, limit = 20): ResourceBook[] {
  loadResourceLibrary();
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { book: ResourceBook; score: number }[] = [];
  for (const book of state.books) {
    const title = book.title.toLowerCase();
    const author = book.author.toLowerCase();
    let score = 0;
    if (title === q) score = 100;
    else if (title.includes(q)) score = 60;
    else if (author.includes(q)) score = 40;
    else if (book.category.includes(q)) score = 10;
    if (score) scored.push({ book, score: score + (book.coverImage ? 5 : 0) + (book.canImport ? 3 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map(s => s.book);
}

export function isInSiteReadable(b: ResourceBook): boolean { return b.canImport || ['shamela','wikisource','ar_wikisource','one'].includes(b.source) || Boolean(b.pdfUrl || b.textUrl || b.epubUrl); }

export function rotatingResourceGroup(slot: number): ResourceBook[] {
  loadResourceLibrary();
  const take = (lang: 'zh' | 'ar' | 'en', n: number, offset: number) => {
    const native = lang === 'zh' ? /[\u4e00-\u9fff]/ : lang === 'ar' ? /[\u0600-\u06ff]/ : /[A-Za-z]/;
    const good = new Set(['文学','小说','历史','思想','哲学','诗歌','传记','科学','语言学习']);
    const list = state.books.filter(b => b.language === lang && isInSiteReadable(b) && !isJunkBook(b.title, b.author) && b.title.length <= 60)
      .sort((a, b) => Number(good.has(b.category)) - Number(good.has(a.category)) || Number(native.test(b.title)) - Number(native.test(a.title)) || Number(Boolean(b.coverImage)) - Number(Boolean(a.coverImage)) || a.title.localeCompare(b.title));
    if (!list.length) return [];
    const start = (slot * n + offset) % list.length;
    return Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(start + i) % list.length]);
  };
  return [...take('zh', 3, 0), ...take('ar', 3, 1), ...take('en', 2, 2)];
}

export function browseResourceLibrary(category: string, lang: string, slot: number, limit = 24): ResourceBook[] {
  loadResourceLibrary();
  let list = state.books.filter(b => isInSiteReadable(b) && !isJunkBook(b.title, b.author));
  if (category && category !== '全部') list = list.filter(b => b.category === category);
  if (lang && lang !== 'all') list = list.filter(b => b.language === lang);
  if (!list.length) return [];
  const start = (slot * limit) % list.length;
  return Array.from({ length: Math.min(limit, list.length) }, (_, i) => list[(start + i) % list.length]);
}

export function withCover<T extends ResourceBook>(book: T): T {
  return book.coverImage ? book : { ...book, coverImage: generatedCoverUrl(book) };
}

export function getResourceBook(id: string): ResourceBook | undefined {
  loadResourceLibrary();
  return state.books.find(b => b.id === id);
}

/** Shamela 站内读：官方无钥匙 MCP 打开书页文本，不复制全文入库。 */
export async function readShamelaPage(bookId: string, pageId?: number): Promise<{ title: string; text: string; sourceUrl: string }> {
  const res = await fetch('https://mcp.shamela.ws', {
    method: 'POST',
    signal: AbortSignal.timeout(40_000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'EARTH-ONE-Library/1.0' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: Date.now(), method: 'tools/call',
      params: { name: 'shamela_open', arguments: { book_id: Number(bookId), ...(pageId ? { page_id: pageId } : {}), max_chars: 12000 } },
    }),
  });
  if (!res.ok) throw new Error(`Shamela MCP HTTP ${res.status}`);
  const envelope: any = await res.json();
  const structured = envelope?.result?.structuredContent;
  let payload = structured;
  if (!payload) {
    const text = envelope?.result?.content?.find((c: any) => c.type === 'text')?.text;
    if (typeof text === 'string') { try { payload = JSON.parse(text); } catch { payload = { text }; } }
  }
  const text = String(payload?.text || payload?.content || payload?.page?.text || '');
  return {
    title: String(payload?.title || payload?.book?.title || ''),
    text,
    sourceUrl: `https://shamela.ws/book/${bookId}`,
  };
}

/** 实时搜到的免费书自动进自有资源库，下次站内直接搜到。内部保留来源，界面不显示。 */
export function absorbExternalRecords(records: ExternalLibraryRecord[]): number {
  loadResourceLibrary();
  const langOf = (r: ExternalLibraryRecord): 'zh' | 'ar' | 'en' =>
    r.language === 'zh' || r.language === 'chi' ? 'zh' : r.language === 'ar' || r.language === 'ara' ? 'ar' : 'en';
  const added = addBooks(records.filter(r => r.title && r.source !== 'archive' && (r.canImport || r.source === 'shamela' || r.pdfUrl || r.textUrl || r.epubUrl)).map(r => ({
    id: `${r.source}:${r.externalId}`,
    source: r.source,
    externalId: r.externalId,
    title: r.title,
    author: r.author || '',
    language: langOf(r),
    category: classify(`${r.title} ${r.author || ''} ${r.description || ''}`, r.source),
    coverImage: r.coverImage,
    sourceUrl: r.sourceUrl,
    pdfUrl: r.pdfUrl,
    epubUrl: r.epubUrl,
    textUrl: r.textUrl,
    pageTitle: r.pageTitle,
    rights: r.rights,
    canImport: r.canImport,
    description: (r.description || '').slice(0, 300),
  })));
  if (added > 0) save();
  return added;
}

import { createHash } from 'node:crypto';
export function publicBookToken(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 24);
}
export function getResourceBookByToken(token: string): ResourceBook | undefined {
  loadResourceLibrary();
  return state.books.find(b => publicBookToken(b.id) === token) || state.books.find(b => b.id === token);
}

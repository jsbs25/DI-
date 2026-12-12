// ONE ADAPTIVE WEB ENGINE（工程规格 M8）：通用管线先行，适配器按内容类型分发。
//
// 铁律：AI 生成代码不许直接进生产执行。
// - 适配器只能是仓库内静态注册：本文件 ADAPTER_REGISTRY 是冻结常量，
//   每条带 codeRef（仓库内路径）；运行时不接受外部/AI 下发的适配器代码、
//   不 eval、不动态 import 远程模块、不从数据库读代码执行。
// - 新增适配器必须走正常代码评审+测试+批准后随仓库发布；
//   validateAdapterDefinition 在启动/测试时校验登记完整性与 codeRef 合法性。
// - 兼容数据库 adapter_attempts 只记录成败/失败分类/诊断，不存代码。
//
// 真实现：static-html（通用抽取管线）、rss/atom、pdf（元数据+未压缩文本，
// 有限）、structured-data（JSON/JSON-LD）、document（纯文本）。
// 未实现如实标注：js-rendered/react/vue/news/academic —— 这些页面当前走
// static-html 通用管线（JS 重页面正文可能缺失），不假装有专用适配器。
import type { SearchDb } from '../storage/db.ts';
import type { ExtractedPage } from '../types.ts';
import { extractPage, decodeEntities, htmlToText } from '../extraction/extract.ts';
import { domainOf, normalizeUrl } from '../discovery/urlNormalize.ts';

export type AdapterKind =
  | 'static-html' | 'js-rendered' | 'react' | 'vue' | 'document'
  | 'news' | 'academic' | 'pdf' | 'rss' | 'structured-data';

export interface AdapterDefinition {
  id: string;
  kind: AdapterKind;
  version: string;
  implemented: boolean;
  /** 仓库内实现位置；未实现为 null（不许指向外部代码） */
  codeRef: string | null;
  /** 覆盖的测试名（tests/origin.test.ts / search.test.ts） */
  tests: string[];
  limits: string;
  security: string;
  rollback: string;
}

export const ADAPTER_REGISTRY: readonly AdapterDefinition[] = Object.freeze([
  {
    id: 'static-html', kind: 'static-html', version: '1.0.0', implemented: true,
    codeRef: 'server/search/extraction/extract.ts',
    tests: ['内容抽取：正文不含导航/广告，元数据齐全', '适配器分发：HTML 走 static-html'],
    limits: '正则/密度抽取；JS 渲染后才出现的内容抓不到；正文上限 100k 字。',
    security: '纯字符串处理，不执行页面脚本、不渲染；输入大小由抓取层钳制。',
    rollback: '停用 CRAWLER 系统（ONE_ORIGIN_CRAWLER=0）或回滚本文件版本；索引数据不受影响。',
  },
  {
    id: 'rss-feed', kind: 'rss', version: '1.0.0', implemented: true,
    codeRef: 'server/search/adaptive/registry.ts',
    tests: ['适配器分发：RSS 解析条目与链接'],
    limits: 'RSS 2.0/Atom 常用字段；条目上限 100；不跟随条目全文。',
    security: '正则解析 XML 文本，不解析外部实体（无 XXE 面）；链接经 URL 规范化。',
    rollback: '同 static-html；失败时条目不入索引，frontier 走正常退避。',
  },
  {
    id: 'pdf-metadata', kind: 'pdf', version: '1.0.0', implemented: true,
    codeRef: 'server/search/adaptive/registry.ts',
    tests: ['适配器分发：PDF 元数据与文本'],
    limits: '只读 Info 字典（标题/作者/日期）+ 未压缩内容流的 Tj 文本；压缩流/扫描件无正文时如实标 extractionLimited，不冒充全文。',
    security: '不执行 PDF 内嵌脚本/动作；只做字节级字符串扫描；大小由抓取层钳制。',
    rollback: '同 static-html；PDF 文档可经 takedown 单独移除。',
  },
  {
    id: 'structured-data', kind: 'structured-data', version: '1.0.0', implemented: true,
    codeRef: 'server/search/adaptive/registry.ts',
    tests: ['适配器分发：JSON 结构化数据'],
    limits: 'JSON/JSON-LD 扁平化字符串值；嵌套深度/总长钳制；非 JSON 结构化格式（微数据）走 static-html 的 JSON-LD 抽取。',
    security: 'JSON.parse 纯数据解析；不执行其中任何字段。',
    rollback: '同 static-html。',
  },
  {
    id: 'plain-document', kind: 'document', version: '1.0.0', implemented: true,
    codeRef: 'server/search/adaptive/registry.ts',
    tests: ['适配器分发：纯文本文档'],
    limits: 'text/plain 直读；无版式/表格结构还原。',
    security: '纯文本入库，展示层转义。',
    rollback: '同 static-html。',
  },
  {
    id: 'js-rendered', kind: 'js-rendered', version: '0.0.0', implemented: false,
    codeRef: null, tests: [],
    limits: '未实现：无浏览器渲染管线（1G 不常驻 Chromium）；JS 重页面走 static-html，正文可能缺失，兼容库会记 empty_content。',
    security: '未实现即不执行任何页面脚本。未来接入须隔离容器+限额+单独批准。',
    rollback: '不适用（未启用）。',
  },
  {
    id: 'react-spa', kind: 'react', version: '0.0.0', implemented: false,
    codeRef: null, tests: [],
    limits: '未实现：React SPA 走 static-html；服务端渲染/预渲染页可正常抽取，纯客户端渲染页正文缺失如实记录。',
    security: '同 js-rendered。',
    rollback: '不适用（未启用）。',
  },
  {
    id: 'vue-spa', kind: 'vue', version: '0.0.0', implemented: false,
    codeRef: null, tests: [],
    limits: '未实现：Vue SPA 走 static-html，边界同 react-spa。',
    security: '同 js-rendered。',
    rollback: '不适用（未启用）。',
  },
  {
    id: 'news-site', kind: 'news', version: '0.0.0', implemented: false,
    codeRef: null, tests: [],
    limits: '未实现专用适配器：新闻页走 static-html（article/OG/JSON-LD 元数据已覆盖标题作者日期）；不绕付费墙。',
    security: '401/403 如实失败，不绕访问控制。',
    rollback: '不适用（未启用）。',
  },
  {
    id: 'academic-site', kind: 'academic', version: '0.0.0', implemented: false,
    codeRef: null, tests: [],
    limits: '未实现专用适配器：学术页走 static-html + 结构化数据；元数据发现走 OpenAlex/Crossref/arXiv 公开 API（标注 external）。',
    security: '不绕付费墙/登录墙。',
    rollback: '不适用（未启用）。',
  },
]);

/** 登记校验：静态注册、字段齐全、已实现必须指向仓库内代码。 */
export function validateAdapterRegistry(
  registry: readonly AdapterDefinition[] = ADAPTER_REGISTRY,
): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const a of registry) {
    if (ids.has(a.id)) errors.push(`duplicate adapter id: ${a.id}`);
    ids.add(a.id);
    if (!/^\d+\.\d+\.\d+$/.test(a.version)) errors.push(`${a.id}: bad version`);
    if (!a.limits || !a.security || !a.rollback) errors.push(`${a.id}: missing limits/security/rollback`);
    if (a.implemented) {
      if (!a.codeRef || !a.codeRef.startsWith('server/search/')) {
        errors.push(`${a.id}: implemented adapter must reference in-repo code (server/search/**)`);
      }
      if (!a.tests.length) errors.push(`${a.id}: implemented adapter must list tests`);
    } else if (a.codeRef !== null) {
      errors.push(`${a.id}: unimplemented adapter must have codeRef=null`);
    }
  }
  return errors;
}

export interface AdaptInput {
  url: string;
  contentType: string;
  bodyText: string;
}

export interface AdaptOutcome {
  adapterId: string;
  adapterVersion: string;
  extracted: ExtractedPage;
  /** 抽取受限说明（如 PDF 压缩流无正文），如实标注不冒充全文 */
  extractionLimited?: string;
}

function emptyPage(url: string): ExtractedPage {
  return {
    title: '', description: '', mainContent: '', headings: [], author: null,
    publishedAt: null, modifiedAt: null, canonicalUrl: null, language: null,
    structuredData: [], internalLinks: [], externalLinks: [], images: [],
  };
}

function tagText(xml: string, tag: string): string {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  if (!m) return '';
  return decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
}

function adaptRss(input: AdaptInput): AdaptOutcome {
  const xml = input.bodyText;
  const isAtom = /<feed[\s>]/i.test(xml);
  const channelTitle = tagText(xml, 'title');
  const itemBlocks = isAtom
    ? [...xml.matchAll(/<entry[\s>]([\s\S]*?)<\/entry>/gi)].map((m) => m[1])
    : [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const lines: string[] = [];
  const links: string[] = [];
  let latest: string | null = null;
  for (const block of itemBlocks.slice(0, 100)) {
    const title = tagText(block, 'title');
    let link = tagText(block, 'link');
    if (!link) {
      const href = /<link[^>]*href=["']([^"']+)["']/i.exec(block);
      link = href ? decodeEntities(href[1]) : '';
    }
    const desc = htmlToText(tagText(block, 'description') || tagText(block, 'summary'));
    const dateRaw = tagText(block, 'pubDate') || tagText(block, 'published') || tagText(block, 'updated');
    const t = Date.parse(dateRaw);
    if (Number.isFinite(t) && (!latest || t > Date.parse(latest))) latest = new Date(t).toISOString();
    if (title) lines.push(desc ? `${title}\n${desc}` : title);
    const norm = link ? normalizeUrl(link, input.url) : null;
    if (norm) links.push(norm);
  }
  const page = emptyPage(input.url);
  page.title = channelTitle.slice(0, 300) || domainOf(input.url);
  page.mainContent = lines.join('\n\n').slice(0, 100_000);
  page.description = page.mainContent.replace(/\s+/g, ' ').slice(0, 500);
  page.publishedAt = latest;
  page.externalLinks = [...new Set(links)].slice(0, 100);
  page.structuredData = [{ '@type': 'Feed', itemCount: itemBlocks.length, format: isAtom ? 'atom' : 'rss' }];
  return { adapterId: 'rss-feed', adapterVersion: '1.0.0', extracted: page };
}

function pdfInfoString(raw: string, key: string): string | null {
  const m = new RegExp(`/${key}\\s*\\(((?:\\\\.|[^\\\\()])*)\\)`).exec(raw);
  if (!m) return null;
  return m[1].replace(/\\([()\\])/g, '$1').replace(/\\n/g, ' ').trim() || null;
}

function adaptPdf(input: AdaptInput): AdaptOutcome {
  const raw = input.bodyText;
  if (!raw.startsWith('%PDF-')) throw new Error('not_a_pdf');
  const title = pdfInfoString(raw, 'Title');
  const author = pdfInfoString(raw, 'Author');
  const dateRaw = pdfInfoString(raw, 'CreationDate');
  let publishedAt: string | null = null;
  const dm = dateRaw && /D:(\d{4})(\d{2})?(\d{2})?/.exec(dateRaw);
  if (dm) {
    const iso = `${dm[1]}-${dm[2] || '01'}-${dm[3] || '01'}T00:00:00Z`;
    if (Number.isFinite(Date.parse(iso))) publishedAt = new Date(iso).toISOString();
  }
  const pageCount = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
  // 未压缩内容流的 Tj 文本（压缩流在此读不到，如实标注受限）
  const texts: string[] = [];
  for (const m of raw.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj/g)) {
    const t = m[1].replace(/\\([()\\])/g, '$1').trim();
    if (t.length >= 2 && /[\p{L}\p{N}]/u.test(t)) texts.push(t);
    if (texts.join(' ').length > 50_000) break;
  }
  const bodyText = texts.join(' ').replace(/\s+/g, ' ').trim();
  const page = emptyPage(input.url);
  page.title = (title || domainOf(input.url)).slice(0, 300);
  page.author = author;
  page.publishedAt = publishedAt;
  page.mainContent = bodyText.slice(0, 100_000)
    || [title, author].filter(Boolean).join(' — ');
  page.description = page.mainContent.replace(/\s+/g, ' ').slice(0, 500);
  page.structuredData = [{ '@type': 'PDF', pageCount, textExtracted: bodyText.length > 0 }];
  return {
    adapterId: 'pdf-metadata', adapterVersion: '1.0.0', extracted: page,
    extractionLimited: bodyText ? undefined
      : 'PDF 正文在压缩流/扫描图中，未抽取全文，仅索引元数据（不冒充全文）',
  };
}

function adaptStructured(input: AdaptInput): AdaptOutcome {
  const parsed = JSON.parse(input.bodyText) as unknown;
  const root = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown> | null;
  const strings: string[] = [];
  const walk = (v: unknown, depth: number): void => {
    if (depth > 6 || strings.join(' ').length > 50_000) return;
    if (typeof v === 'string') { if (v.trim().length >= 2) strings.push(v.trim()); return; }
    if (Array.isArray(v)) { v.slice(0, 100).forEach((x) => walk(x, depth + 1)); return; }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 100)) {
        if (/^(url|@id|image|sameAs)$/i.test(k)) continue;
        walk(val, depth + 1);
      }
    }
  };
  walk(parsed, 0);
  const page = emptyPage(input.url);
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = root?.[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).name === 'string') {
        return String((v as Record<string, unknown>).name);
      }
    }
    return null;
  };
  page.title = (pick('headline', 'title', 'name') || domainOf(input.url)).slice(0, 300);
  page.author = pick('author');
  const dateRaw = pick('datePublished', 'publishedAt', 'date');
  page.publishedAt = dateRaw && Number.isFinite(Date.parse(dateRaw))
    ? new Date(dateRaw).toISOString() : null;
  page.description = (pick('description', 'abstract') || '').slice(0, 500);
  page.mainContent = strings.join('\n').slice(0, 100_000);
  if (!page.description) page.description = page.mainContent.replace(/\s+/g, ' ').slice(0, 500);
  page.structuredData = root && typeof root === 'object' ? [root] : [];
  return { adapterId: 'structured-data', adapterVersion: '1.0.0', extracted: page };
}

function adaptPlain(input: AdaptInput): AdaptOutcome {
  const page = emptyPage(input.url);
  const text = input.bodyText.replace(/\r\n/g, '\n').trim();
  page.title = (text.split('\n').find((l) => l.trim()) || domainOf(input.url)).trim().slice(0, 300);
  page.mainContent = text.slice(0, 100_000);
  page.description = text.replace(/\s+/g, ' ').slice(0, 500);
  return { adapterId: 'plain-document', adapterVersion: '1.0.0', extracted: page };
}

/** 按内容类型分发；未知类型回落通用 static-html 管线。 */
export function adaptContent(input: AdaptInput): AdaptOutcome {
  const ct = (input.contentType || '').toLowerCase();
  const path = (() => { try { return new URL(input.url).pathname.toLowerCase(); } catch { return ''; } })();
  const head = input.bodyText.slice(0, 512).trimStart();
  if (ct.includes('application/pdf') || path.endsWith('.pdf') || head.startsWith('%PDF-')) {
    return adaptPdf(input);
  }
  if (ct.includes('rss') || ct.includes('atom')
    || (ct.includes('xml') && /<(rss|feed)[\s>]/i.test(head))
    || /\.(rss|atom)$/.test(path)) {
    return adaptRss(input);
  }
  if (ct.includes('application/json') || ct.includes('ld+json')
    || (head.startsWith('{') && ct.includes('json'))) {
    return adaptStructured(input);
  }
  if (ct.includes('text/plain')) return adaptPlain(input);
  return {
    adapterId: 'static-html', adapterVersion: '1.0.0',
    extracted: extractPage(input.bodyText, input.url),
  };
}

export type AdapterFailureClass =
  | 'empty_content' | 'parse_error' | 'unsupported_mime' | 'not_implemented' | 'internal_error';

export function classifyAdapterFailure(err: unknown, outcome?: AdaptOutcome): AdapterFailureClass | null {
  if (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/json|parse|not_a_pdf|unexpected/i.test(msg)) return 'parse_error';
    return 'internal_error';
  }
  if (outcome && outcome.extracted.mainContent.trim().length < 20
    && !outcome.extracted.title.trim()) return 'empty_content';
  return null;
}

/** 兼容数据库记录（失败分类与诊断）；记录失败不阻断抓取。 */
export function recordAdapterAttempt(db: SearchDb, rec: {
  adapterId: string; adapterVersion: string; url: string; contentType: string;
  outcome: 'success' | 'failure' | 'skipped';
  failureClass?: AdapterFailureClass | null; diagnostic?: string;
  contentLength?: number; durationMs?: number;
}): void {
  try {
    db.prepare(
      `INSERT INTO adapter_attempts(adapter_id,adapter_version,url,domain,content_type,
        outcome,failure_class,diagnostic,content_length,duration_ms,at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(rec.adapterId, rec.adapterVersion, rec.url, domainOf(rec.url), rec.contentType.slice(0, 200),
      rec.outcome, rec.failureClass ?? null, rec.diagnostic?.slice(0, 500) ?? null,
      rec.contentLength ?? 0, rec.durationMs ?? 0, Date.now());
  } catch { /* 兼容记录失败不影响主流程 */ }
}

/** 注册表 + 真实成功率统计（Boss 可见）；无尝试记录时 successRate=null，不编造。 */
export function adapterStatus(db: SearchDb): Array<AdapterDefinition & {
  attempts: number; successes: number; successRate: number | null;
  recentFailures: Array<Record<string, unknown>>;
}> {
  return ADAPTER_REGISTRY.map((def) => {
    const row = db.prepare(
      `SELECT COUNT(*) AS attempts,
              SUM(CASE WHEN outcome='success' THEN 1 ELSE 0 END) AS successes
       FROM adapter_attempts WHERE adapter_id=?`,
    ).get(def.id) as { attempts: number; successes: number | null };
    const failures = db.prepare(
      `SELECT url,failure_class,diagnostic,at FROM adapter_attempts
       WHERE adapter_id=? AND outcome='failure' ORDER BY at DESC LIMIT 5`,
    ).all(def.id) as Array<Record<string, unknown>>;
    return {
      ...def,
      attempts: row.attempts,
      successes: row.successes ?? 0,
      successRate: row.attempts > 0 ? (row.successes ?? 0) / row.attempts : null,
      recentFailures: failures,
    };
  });
}

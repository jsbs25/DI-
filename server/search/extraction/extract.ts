// 内容抽取（M2-E）：自研轻量 Readability 式抽取，无新依赖。
// 去 script/style/nav/header/footer/aside/form/广告类容器后，按文本密度选正文块；
// 元数据：title/description/author/date/canonical/lang/OG/JSON-LD/层级/图片引用。
// 恶意 HTML 防护：纯正则/字符串处理，不执行、不渲染；长度上限由抓取层保证。
import type { ExtractedPage } from '../types.ts';
import { extractCanonical, extractLinks, normalizeUrl } from '../discovery/urlNormalize.ts';

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } });
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n');
}

function metaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const re = new RegExp(
      `<meta\\b[^>]*(?:name|property|itemprop)\\s*=\\s*["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`, 'i');
    const tag = re.exec(html);
    if (tag) {
      const c = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag[0]);
      if (c) {
        const v = decodeEntities(c[1] ?? c[2] ?? '').trim();
        if (v) return v;
      }
    }
    // content 在 name 之前的写法
    const re2 = new RegExp(
      `<meta\\b[^>]*\\bcontent\\s*=\\s*(?:"([^"]*)"|'([^']*)')[^>]*(?:name|property)\\s*=\\s*["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`, 'i');
    const tag2 = re2.exec(html);
    if (tag2) {
      const v = decodeEntities(tag2[1] ?? tag2[2] ?? '').trim();
      if (v) return v;
    }
  }
  return null;
}

const BOILERPLATE_RE = /<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi;
const AD_CLASS_RE = /<(div|section|span)\b[^>]*(?:class|id)\s*=\s*["'][^"']*(?:advert|adsbygoogle|cookie|popup|newsletter|sidebar|share-|social-|related-|recommend|breadcrumb|pagination|menu|toolbar)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi;

function extractMainContent(html: string): string {
  let body = html;
  const bodyMatch = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html);
  if (bodyMatch) body = bodyMatch[1];
  body = body.replace(BOILERPLATE_RE, ' ').replace(AD_CLASS_RE, ' ');
  // 优先 article/main
  for (const tag of ['article', 'main']) {
    const blocks = [...body.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))]
      .map((m) => htmlToText(m[1]))
      .filter((t) => t.length > 200)
      .sort((a, b) => b.length - a.length);
    if (blocks.length) return blocks[0].slice(0, 100_000);
  }
  // 段落密度：收集长段落
  const paras = [...body.matchAll(/<(p|blockquote|pre|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => htmlToText(m[2]))
    .filter((t) => t.length >= 40);
  const paraText = paras.join('\n');
  const fullText = htmlToText(body);
  // 段落文本占全文比例太低时用全文（列表页/文档页）
  const chosen = paraText.length > 300 && paraText.length > fullText.length * 0.25 ? paraText : fullText;
  return chosen.slice(0, 100_000);
}

function parseJsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const it of items) if (it && typeof it === 'object') out.push(it as Record<string, unknown>);
    } catch { /* 坏 JSON-LD 忽略 */ }
  }
  return out.slice(0, 10);
}

function pickDate(...candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (!c) continue;
    const t = Date.parse(c);
    if (Number.isFinite(t) && t > 0 && t < Date.now() + 86400_000) return new Date(t).toISOString();
  }
  return null;
}

export function extractPage(html: string, pageUrl: string): ExtractedPage {
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const ogTitle = metaContent(html, ['og:title', 'twitter:title']);
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const title = (ogTitle || (titleTag ? decodeEntities(titleTag[1]).trim() : '') || (h1 ? htmlToText(h1[1]) : ''))
    .replace(/\s+/g, ' ').slice(0, 300);

  const jsonLd = parseJsonLd(html);
  const ld = jsonLd.find((o) => o.headline || o.datePublished || o.author) || {};
  const ldAuthor = typeof ld.author === 'object' && ld.author
    ? String((ld.author as Record<string, unknown>).name || '')
    : String(ld.author || '');

  const description = (
    metaContent(html, ['description', 'og:description', 'twitter:description']) ||
    String(ld.description || '')
  ).replace(/\s+/g, ' ').slice(0, 500);

  const mainContent = extractMainContent(html);
  const headings = [...html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => htmlToText(m[2]).replace(/\s+/g, ' ').slice(0, 200))
    .filter(Boolean).slice(0, 50);

  const langAttr = /<html\b[^>]*\blang\s*=\s*["']([a-zA-Z-]{2,10})["']/i.exec(html);
  const links = extractLinks(html, pageUrl);
  const images = new Set<string>();
  for (const m of html.matchAll(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const src = (m[1] ?? m[2] ?? '').trim();
    if (!src || src.startsWith('data:')) continue;
    const norm = normalizeUrl(src.replace(/&amp;/g, '&'), pageUrl);
    if (norm) images.add(norm);
    if (images.size >= 50) break;
  }
  const ogImage = metaContent(html, ['og:image']);
  if (ogImage) {
    const norm = normalizeUrl(ogImage, pageUrl);
    if (norm) images.add(norm);
  }

  const timeTag = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(html);

  return {
    title,
    description: description || mainContent.replace(/\s+/g, ' ').slice(0, 300),
    mainContent,
    headings,
    author: metaContent(html, ['author', 'article:author']) || ldAuthor || null,
    publishedAt: pickDate(
      metaContent(html, ['article:published_time', 'datePublished', 'pubdate', 'date']),
      String(ld.datePublished || ''), timeTag?.[1]),
    modifiedAt: pickDate(
      metaContent(html, ['article:modified_time', 'dateModified', 'last-modified']),
      String(ld.dateModified || '')),
    canonicalUrl: extractCanonical(html, pageUrl),
    language: langAttr ? langAttr[1].toLowerCase().split('-')[0] : null,
    structuredData: jsonLd,
    internalLinks: links.internal,
    externalLinks: links.external,
    images: [...images],
  };
}

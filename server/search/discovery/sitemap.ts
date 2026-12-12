// sitemap / sitemap index 解析（M2-A）：loc + lastmod，大小与条数上限防滥用。

export interface SitemapEntry { url: string; lastmod: string | null }
export interface ParsedSitemap { entries: SitemapEntry[]; childSitemaps: string[]; isIndex: boolean }

const MAX_ENTRIES = 5000;

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

export function parseSitemap(xml: string): ParsedSitemap {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const entries: SitemapEntry[] = [];
  const childSitemaps: string[] = [];
  const blockRe = isIndex ? /<sitemap>([\s\S]*?)<\/sitemap>/gi : /<url>([\s\S]*?)<\/url>/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(xml)) !== null && entries.length + childSitemaps.length < MAX_ENTRIES) {
    const block = m[1];
    const loc = /<loc>\s*([\s\S]*?)\s*<\/loc>/i.exec(block);
    if (!loc) continue;
    const url = decodeXmlEntities(loc[1].trim());
    if (!/^https?:\/\//i.test(url)) continue;
    if (isIndex) {
      childSitemaps.push(url);
    } else {
      const lastmod = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/i.exec(block);
      entries.push({ url, lastmod: lastmod ? lastmod[1].trim() : null });
    }
  }
  // 无 url/sitemap 包裹的裸 loc 兜底
  if (!entries.length && !childSitemaps.length) {
    const locRe = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
    while ((m = locRe.exec(xml)) !== null && entries.length < MAX_ENTRIES) {
      const url = decodeXmlEntities(m[1].trim());
      if (/^https?:\/\//i.test(url)) entries.push({ url, lastmod: null });
    }
  }
  return { entries, childSitemaps, isIndex };
}

export type CatalogPortalLocale = 'zh' | 'en' | 'ar';

export interface OfficialCatalogPortalLink {
  id: 'noor' | 'waqfeya';
  label: string;
  href: string;
  description: string;
}

const PORTAL_COPY: Record<CatalogPortalLocale, {
  noor: string;
  waqfeya: string;
  description: string;
}> = {
  zh: {
    noor: 'مكتبة نور · 官方搜索',
    waqfeya: 'المكتبة الوقفية · 官方搜索',
    description: '在来源网站查看完整结果；阅读与下载权限以来源方对该书的说明为准。',
  },
  en: {
    noor: 'Noor Library · Official search',
    waqfeya: 'Waqfeya · Official search',
    description: 'Open the provider’s search results. Reading and download access depends on the provider’s item-level terms.',
  },
  ar: {
    noor: 'مكتبة نور · البحث الرسمي',
    waqfeya: 'المكتبة الوقفية · البحث الرسمي',
    description: 'افتح نتائج البحث لدى المصدر؛ وتخضع القراءة والتنزيل لشروط كل كتاب لدى الموقع الأصلي.',
  },
};

/**
 * Build user-initiated search links to official Arabic library websites.
 * We intentionally do not scrape Noor's catalogue or bypass its access controls.
 * Waqfeya is linked to its public search endpoint; results remain on Waqfeya.
 */
export function buildOfficialCatalogPortalLinks(
  query: string,
  locale: CatalogPortalLocale = 'zh',
): OfficialCatalogPortalLink[] {
  const normalized = String(query || '').trim();
  if (!normalized) return [];
  const encoded = encodeURIComponent(normalized);
  const copy = PORTAL_COPY[locale] || PORTAL_COPY.zh;
  return [
    {
      id: 'noor',
      label: copy.noor,
      href: `https://www.noor-book.com/?search_for=${encoded}`,
      description: copy.description,
    },
    {
      id: 'waqfeya',
      label: copy.waqfeya,
      href: `https://waqfeya.net/search.php?q=${encoded}&field=all`,
      description: copy.description,
    },
  ];
}

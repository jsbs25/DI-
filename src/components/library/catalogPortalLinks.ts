export type CatalogPortalLocale = 'zh' | 'en' | 'ar';

export interface OfficialCatalogPortalLink {
  id: 'shamela' | 'turath' | 'waqfeya' | 'aco' | 'alwaraq' | 'islamweb' | 'noor' | 'qdl';
  label: string;
  href: string;
  description: string;
}

const DESCRIPTIONS: Record<CatalogPortalLocale, string> = {
  zh: '在合作外部图书馆官方站查看完整条目与数字阅览版本。',
  en: 'Open the official library catalog to explore full archival editions.',
  ar: 'افتح الفهرس الرسمي للمكتبة للاطلاع على الطبعات والنسخ الرقمية الكاملة.',
};

export function buildOfficialCatalogPortalLinks(
  query: string,
  locale: CatalogPortalLocale = 'zh',
): OfficialCatalogPortalLink[] {
  const normalized = String(query || '').trim();
  if (!normalized) return [];
  const encoded = encodeURIComponent(normalized);
  const description = DESCRIPTIONS[locale] || DESCRIPTIONS.zh;
  return [
    { id: 'shamela', label: 'المكتبة الشاملة · Shamela', href: `https://shamela.ws/search?q=${encoded}`, description },
    { id: 'turath', label: 'تراث · Turath.io', href: `https://turath.io/search?q=${encoded}`, description },
    { id: 'waqfeya', label: 'المكتبة الوقفية · Waqfeya', href: `https://waqfeya.net/books?q=${encoded}`, description },
    { id: 'aco', label: 'NYU Arabic Collections Online', href: `https://aco.dlib.nyu.edu/search?q=${encoded}`, description },
    { id: 'alwaraq', label: 'الوراق · Alwaraq', href: `https://www.alwaraq.net/Core/SearchServlet/searchone?searchstr=${encoded}`, description },
    { id: 'islamweb', label: 'مكتبة إسلام ويب · Islamweb', href: `https://www.islamweb.net/ar/library/?q=${encoded}`, description },
    { id: 'noor', label: 'مكتبة نور · Noor Book', href: `https://www.noor-book.com/?search_for=${encoded}`, description },
    { id: 'qdl', label: 'مكتبة قطر الرقمية · QDL', href: `https://www.qdl.qa/en/search/site/${encoded}`, description },
  ];
}

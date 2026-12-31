/**
 * Content exclusion filter — strips any Communist Party / Communism / Marxism-Leninism
 * items from library catalogs, live search feeds, and discovery cards on the frontend.
 */

const EXCLUDED_CONTENT_RE =
  /(?:共产党|中国共产党|中共(?!存)|党建|党史|党章|党支部|党员|党旗|党徽|党校|党课|党委|党组|入党|党中央|政治局|共青团|少先队|红军|八路军|新四军|解放军|人民解放军|延安|长征|红岩|建党|建军|中宣部|学习强国|共产主义|社会主义|无产阶级|苏维埃|苏联共产党|苏共|布尔什维克|马克思|列宁|恩格斯|斯大林|毛泽东|毛主席|邓小平|习近平|资本论|共产党宣言|红歌|东方红|人民日报|新华社|求是杂志|中央电视台|央视|\bcommunis[mt]s?\b|\bccp\b|\bcpc\b|\bmarxis[mt]s?\b|\bkarl\s+marx\b|\bmarx,\s*karl\b|\bfriedrich\s+engels\b|\bengels,\s*friedrich\b|\bleninis[mt]s?\b|\bvladimir\s+lenin\b|\bstalin(?:is[mt])?\b|\bmao(?:ism|ist)?\b|\bmao\s+zedong\b|\bchairman\s+mao\b|\bxi\s+jinping\b|\bdeng\s+xiaoping\b|\bbolsheviks?\b|\bproletariat\b|\bpolitburo\b|\bcommunist\s+manifesto\b|\bdas\s+kapital\b|\bred\s+army\b|\bpeople'?s\s+liberation\s+army\b|\bpeople'?s\s+daily\b|\bxinhua\b|\bsoviet\s+union\b|\bussr\b|الشيوعي|الشيوعية|الحزب\s+الشيوعي|كارل\s+ماركس|ماركسية|لينين|ستالين|إنجلز|ماو\s+تسي\s+تونغ|البيان\s+الشيوعي|رأس\s+المال)/i;

const EXCLUDED_IDS = new Set([
  'd6f4249cd11eae1d297e0298', // The Communist Manifesto (Gutenberg)
  '559b4ef27d41995a51b8ca71', // Das Kapital (Karl Marx, OpenLibrary)
  'gutenberg:61',
  'gutenberg_61',
]);

export function isExcludedText(text?: string | null): boolean {
  if (!text) return false;
  return EXCLUDED_CONTENT_RE.test(String(text));
}

export function isExcludedBookLike(item?: {
  id?: string | null;
  externalId?: string | null;
  title?: string | null;
  simplifiedTitle?: string | null;
  name?: string | null;
  author?: string | null;
  description?: string | null;
  snippet?: string | null;
  sourceUrl?: string | null;
  url?: string | null;
} | null): boolean {
  if (!item) return false;
  if (item.id && EXCLUDED_IDS.has(String(item.id))) return true;
  if (item.externalId && EXCLUDED_IDS.has(String(item.externalId))) return true;
  const blob = [
    item.title,
    item.simplifiedTitle,
    item.name,
    item.author,
    item.description,
    item.snippet,
    item.sourceUrl,
    item.url,
  ]
    .filter(Boolean)
    .join(' ');
  return EXCLUDED_CONTENT_RE.test(blob);
}

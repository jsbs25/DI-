// 多语言规范化（M6）：阿语变音符号/字母变体、中文分词（Intl.Segmenter + bigram 兜底）、
// 英文轻量词干、语言识别、跨语言词典扩展（内置小词典，如实标边界：非机翻）。

/** 阿语规范化：去 تشكيل/تطويل，统一 إأآ→ا、ى→ي、ة→ه、ؤ→و、ئ→ي，去阿拉伯标点变体差异 */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[ً-ٰٟ]/g, '') // tanwin/harakat/shadda/sukun/superscript alef
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ء/g, '');
}

export function normalizeUnicode(text: string): string {
  return normalizeArabic(text.normalize('NFKC')).toLowerCase();
}

const CJK = /[㐀-鿿豈-﫿]/;
const ARABIC = /[؀-ۿݐ-ݿ]/;

export function detectLanguage(text: string): string {
  const sample = text.slice(0, 4000);
  let ar = 0, zh = 0, en = 0, other = 0;
  for (const ch of sample) {
    if (ARABIC.test(ch)) ar++;
    else if (CJK.test(ch)) zh++;
    else if (/[a-zA-Z]/.test(ch)) en++;
    else if (/\p{L}/u.test(ch)) other++;
  }
  const total = ar + zh + en + other;
  if (total === 0) return 'und';
  if (ar / total > 0.3) return 'ar';
  if (zh / total > 0.2) return 'zh';
  if (en / total > 0.5) return 'en';
  if (ar >= zh && ar >= en) return 'ar';
  if (zh >= en) return 'zh';
  return 'en';
}

/** 英文轻量词干（Porter-lite：常见后缀剥离，非完整 Porter） */
export function stemEnglish(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3).replace(/(.)\1$/, '$1');
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2).replace(/(.)\1$/, '$1');
  else if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ly')) w = w.slice(0, -2);
  return w;
}

let segmenter: Intl.Segmenter | null | undefined;
function getSegmenter(): Intl.Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  try {
    segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
  } catch {
    segmenter = null;
  }
  return segmenter;
}

/** 中文分词：Segmenter 词 + bigram 双通道，保证召回 */
export function tokenizeChinese(run: string): string[] {
  const out: string[] = [];
  const seg = getSegmenter();
  if (seg) {
    for (const part of seg.segment(run)) {
      if (part.isWordLike && part.segment.trim()) out.push(part.segment.trim());
    }
  }
  for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
  if (run.length === 1) out.push(run);
  return out;
}

/** 通用分词：阿语规范化词 / 中文词+bigram / 英文词干 / 其他 Unicode 词 */
export function tokenize(text: string): string[] {
  const norm = normalizeUnicode(text);
  const tokens: string[] = [];
  const runs = norm.match(/[؀-ۿݐ-ݿ]+|[㐀-鿿豈-﫿]+|[\p{L}\p{N}]+/gu) || [];
  for (const run of runs) {
    if (CJK.test(run[0])) tokens.push(...tokenizeChinese(run));
    else if (/^[a-z0-9]+$/.test(run)) tokens.push(stemEnglish(run));
    else tokens.push(run);
  }
  return tokens.filter((t) => t.length > 0);
}

/** 索引文本：规范化 token 流（空格连接），供 FTS5 unicode61 切分 */
export function indexText(text: string): string {
  return tokenize(text).join(' ');
}

// 内置三语小词典（跨语言查询扩展；边界：仅高频词，非机翻，未覆盖词不扩展）
const CROSS_LANG: Array<[string, string, string]> = [
  // [en, ar(规范化后), zh]
  ['book', 'كتاب', '书'], ['books', 'كتب', '书籍'], ['library', 'مكتبه', '图书馆'],
  ['language', 'لغه', '语言'], ['arabic', 'العربيه', '阿拉伯语'], ['chinese', 'الصينيه', '中文'],
  ['english', 'الانجليزيه', '英语'], ['history', 'تاريخ', '历史'], ['science', 'علم', '科学'],
  ['education', 'تعليم', '教育'], ['university', 'جامعه', '大学'], ['student', 'طالب', '学生'],
  ['teacher', 'معلم', '老师'], ['grammar', 'نحو', '语法'], ['dictionary', 'قاموس', '词典'],
  ['translation', 'ترجمه', '翻译'], ['poetry', 'شعر', '诗歌'], ['literature', 'ادب', '文学'],
  ['philosophy', 'فلسفه', '哲学'], ['medicine', 'طب', '医学'], ['health', 'صحه', '健康'],
  ['computer', 'حاسوب', '计算机'], ['technology', 'تقنيه', '技术'], ['news', 'اخبار', '新闻'],
  ['weather', 'طقس', '天气'], ['travel', 'سفر', '旅行'], ['food', 'طعام', '食物'],
  ['water', 'ماء', '水'], ['earth', 'ارض', '地球'], ['sun', 'شمس', '太阳'],
  ['moon', 'قمر', '月亮'], ['sea', 'بحر', '海'], ['mountain', 'جبل', '山'],
  ['city', 'مدينه', '城市'], ['country', 'بلد', '国家'], ['world', 'عالم', '世界'],
  ['people', 'ناس', '人们'], ['time', 'وقت', '时间'], ['day', 'يوم', '天'],
  ['night', 'ليل', '夜'], ['love', 'حب', '爱'], ['peace', 'سلام', '和平'],
  ['knowledge', 'معرفه', '知识'], ['research', 'بحث', '研究'], ['paper', 'ورقه', '论文'],
  ['author', 'مؤلف', '作者'], ['read', 'قراءه', '阅读'], ['write', 'كتابه', '写作'],
  ['learn', 'تعلم', '学习'], ['exam', 'امتحان', '考试'], ['question', 'سؤال', '问题'],
];

const crossMap = new Map<string, string[]>();
for (const triple of CROSS_LANG) {
  const norm = triple.map((w) => normalizeUnicode(w));
  for (const w of norm) {
    crossMap.set(w, norm.filter((x) => x !== w));
    // 中文词的 bigram/单字也挂上
    if (CJK.test(w)) for (const t of tokenizeChinese(w)) if (!crossMap.has(t)) crossMap.set(t, norm.filter((x) => x !== w));
  }
}

/** 跨语言扩展：返回扩展 token（不含原词），无词典命中返回 [] */
export function expandCrossLanguage(query: string): string[] {
  const out = new Set<string>();
  for (const tok of tokenize(query)) {
    for (const alt of crossMap.get(tok) || []) {
      for (const t of tokenize(alt)) out.add(t);
    }
  }
  return [...out];
}

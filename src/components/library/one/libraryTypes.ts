import type { Book, BookChapterOutline, BookSegmentItem, BookShelfItem, Language } from '../../../types/index.ts';
import { isRtlBook } from './readerCore.ts';

export type LibraryLocale = 'zh' | 'en' | 'ar';

export type LibraryNavSection = 'search' | 'home' | 'library' | 'modern_zh' | 'islamic' | 'notes' | 'explore' | 'history' | 'external' | 'intelligence';
export type ShelfFilterKey =
  | 'all'
  | 'want_to_read'
  | 'finished'
  | 'books_only'
  | 'pdf_only'
  | 'recent_read'
  | 'recent_added'
  | 'favorites'
  | `col:${string}`;
export type LibrarySortKey = 'recent' | 'added' | 'title' | 'author' | 'progress';
export type LibraryViewMode = 'grid' | 'list' | 'shelf';

export interface CustomCollection {
  id: string;
  name: string;
  createdAt: string;
}

export interface ShelfMetaFallback {
  isFavorite?: boolean;
  collections?: string[];
  updatedAt: string;
}

export interface OfflineBookCacheRecord {
  bookId: string;
  title: string;
  author: string;
  language?: string;
  outline: BookChapterOutline[];
  segments: BookSegmentItem[];
  cachedAt: string;
  totalChars: number;
}

export interface BookSearchMatch {
  segIndex: number;
  chapterIndex: number;
  chapterId: string;
  chapterTitle: string;
  snippet: string;
  matchStart: number;
  matchLength: number;
}

export interface LibraryCopy {
  brand: string;
  myLibrary: string;
  explore: string;
  history: string;
  externalSources: string;
  continueReading: string;
  continueBtn: string;
  startReading: string;
  myBookshelf: string;
  importBooks: string;
  searchPlaceholder: string;
  allBooks: string;
  recentlyRead: string;
  recentlyAdded: string;
  favorites: string;
  finished: string;
  collections: string;
  newCollection: string;
  newCollectionPlaceholder: string;
  create: string;
  cancel: string;
  sortRecent: string;
  sortAdded: string;
  sortTitle: string;
  sortAuthor: string;
  sortProgress: string;
  gridView: string;
  listView: string;
  shelfView: string;
  bookDetails: string;
  selectBookHint: string;
  chaptersCount: (n: number) => string;
  pagesCount: (n: number) => string;
  progressLabel: (pct: number) => string;
  offlineSaved: string;
  saveOffline: string;
  removeOffline: string;
  shareBook: string;
  copiedLink: string;
  downloadOriginal: string;
  addToCollection: string;
  favoriteAdd: string;
  favoriteRemove: string;
  toc: string;
  emptyShelfTitle: string;
  emptyShelfDesc: string;
  emptySearchTitle: string;
  emptySearchDesc: string;
  emptyHistoryTitle: string;
  emptyHistoryDesc: string;
  exploreSubtitle: string;
  externalSearchTitle: string;
  allCategories: string;
  allLanguages: string;
  allFormats: string;
  backToApp: string;
  appearance: string;
  dayMode: string;
  nightMode: string;
  paperMode: string;
  clearSearch: string;
  openBook: string;
  readAgain: string;
  lastReadAt: string;
  noSynopsis: string;
  formatLabel: string;
  languageLabel: string;
  publisherLabel: string;
  yearLabel: string;
  home: string;
  previouslyRead: string;
  readingGoal: string;
  readingGoalSubtitle: string;
  todayReadingProgress: string;
  goalTargetFormat: (mins: number) => string;
  wantToRead: string;
  booksOnly: string;
  pdfOnly: string;
  browseLibrary: string;
  bookTypeLabel: string;
}

export function resolveLibraryLocale(lang: Language | string | undefined): LibraryLocale {
  const l = String(lang || 'zh').toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('en')) return 'en';
  return 'zh';
}

export const LIBRARY_COPY: Record<LibraryLocale, LibraryCopy> = {
  zh: {
    brand: 'ONE Library',
    myLibrary: '书架',
    explore: '探索',
    history: '阅读记录',
    externalSources: 'ONE 书库',
    continueReading: '继续阅读',
    continueBtn: '继续阅读',
    startReading: '开始阅读',
    myBookshelf: '我的书架',
    importBooks: '导入书籍',
    searchPlaceholder: '搜索 ONE 书库…',
    allBooks: '全部书籍',
    recentlyRead: '最近阅读',
    recentlyAdded: '最近添加',
    favorites: '收藏',
    finished: '已读完',
    collections: '自定义书架',
    newCollection: '新建书架',
    newCollectionPlaceholder: '输入书架名称，例如：历史精读',
    create: '创建',
    cancel: '取消',
    sortRecent: '按最近阅读',
    sortAdded: '按最近添加',
    sortTitle: '按书名',
    sortAuthor: '按作者',
    sortProgress: '按阅读进度',
    gridView: '封面视图',
    listView: '列表视图',
    shelfView: '书架视图',
    bookDetails: '书籍详情',
    selectBookHint: '选择一本书查看简介、目录与阅读进度',
    chaptersCount: (n) => `${n} 章`,
    pagesCount: (n) => `${n} 页`,
    progressLabel: (pct) => (pct > 0 ? `已读 ${pct}%` : '尚未开始'),
    offlineSaved: '已离线缓存',
    saveOffline: '缓存离线阅读',
    removeOffline: '移除离线缓存',
    shareBook: '分享书籍与进度',
    copiedLink: '已复制阅读引用',
    downloadOriginal: '下载原文件',
    addToCollection: '加入书架分类',
    favoriteAdd: '加入收藏',
    favoriteRemove: '取消收藏',
    toc: '目录',
    emptyShelfTitle: '安静的书房正等待第一本书',
    emptyShelfDesc: '导入你的 EPUB 或 PDF 书籍，或前往探索发现馆藏典籍。',
    emptySearchTitle: '没有找到匹配的书籍',
    emptySearchDesc: '尝试更换关键词，或清空筛选条件。',
    emptyHistoryTitle: '还没有阅读记录',
    emptyHistoryDesc: '打开任意一本书开始阅读后，这里会安静记录你的足迹。',
    exploreSubtitle: '按主题与语言浏览馆藏典籍，安静发现下一本好书',
    externalSearchTitle: 'ONE 书库',
    allCategories: '全部分类',
    allLanguages: '全部语言',
    allFormats: '全部格式',
    backToApp: '返回 ONE',
    appearance: '外观',
    dayMode: '白天',
    nightMode: '夜间',
    paperMode: '纸张',
    clearSearch: '清除搜索',
    openBook: '打开阅读',
    readAgain: '重读',
    lastReadAt: '上次阅读',
    noSynopsis: '暂无书籍简介。打开即可直接进入安静的阅读界面。',
    formatLabel: '格式',
    languageLabel: '语言',
    publisherLabel: '出版方',
    yearLabel: '年份',
    home: '主页',
    previouslyRead: '之前读过',
    readingGoal: '阅读目标',
    readingGoalSubtitle: '找一本好书，设定一个目标，养成每天阅读的习惯。',
    todayReadingProgress: '今日阅读进度',
    goalTargetFormat: (mins) => `目标 ${mins} 分钟`,
    wantToRead: '欲读清单',
    booksOnly: '图书',
    pdfOnly: 'PDF',
    browseLibrary: '浏览书库',
    bookTypeLabel: '图书',
  },
  en: {
    brand: 'ONE Library',
    myLibrary: 'Library',
    explore: 'Explore',
    history: 'History',
    externalSources: 'ONE Library',
    continueReading: 'Continue Reading',
    continueBtn: 'Continue Reading',
    startReading: 'Start Reading',
    myBookshelf: 'My Bookshelf',
    importBooks: 'Import Books',
    searchPlaceholder: 'Search my shelf & open catalogs…',
    allBooks: 'All Books',
    recentlyRead: 'Recently Read',
    recentlyAdded: 'Recently Added',
    favorites: 'Favorites',
    finished: 'Finished',
    collections: 'Collections',
    newCollection: 'New Collection',
    newCollectionPlaceholder: 'Collection name, e.g. Philosophy',
    create: 'Create',
    cancel: 'Cancel',
    sortRecent: 'Recently Read',
    sortAdded: 'Recently Added',
    sortTitle: 'Title',
    sortAuthor: 'Author',
    sortProgress: 'Progress',
    gridView: 'Grid View',
    listView: 'List View',
    shelfView: 'Shelf View',
    bookDetails: 'Book Details',
    selectBookHint: 'Select a book to inspect its details, contents, and progress',
    chaptersCount: (n) => `${n} chapters`,
    pagesCount: (n) => `${n} pages`,
    progressLabel: (pct) => (pct > 0 ? `${pct}% read` : 'Not started'),
    offlineSaved: 'Available Offline',
    saveOffline: 'Save for Offline',
    removeOffline: 'Remove Offline Copy',
    shareBook: 'Share Position',
    copiedLink: 'Reading reference copied',
    downloadOriginal: 'Download Original',
    addToCollection: 'Collections',
    favoriteAdd: 'Favorite',
    favoriteRemove: 'Favorited',
    toc: 'Contents',
    emptyShelfTitle: 'A quiet shelf waiting for your first book',
    emptyShelfDesc: 'Import your EPUB or PDF files, or browse Explore to discover books.',
    emptySearchTitle: 'No matching books',
    emptySearchDesc: 'Try a different keyword or clear the active filters.',
    emptyHistoryTitle: 'No reading history yet',
    emptyHistoryDesc: 'Open any book to begin building your personal reading log.',
    exploreSubtitle: 'Browse curated works by subject and language',
    externalSearchTitle: 'ONE Library',
    allCategories: 'All Categories',
    allLanguages: 'All Languages',
    allFormats: 'All Formats',
    backToApp: 'Back to ONE',
    appearance: 'Appearance',
    dayMode: 'Light',
    nightMode: 'Dark',
    paperMode: 'Paper',
    clearSearch: 'Clear',
    openBook: 'Read',
    readAgain: 'Read Again',
    lastReadAt: 'Last read',
    noSynopsis: 'No synopsis provided yet. Open the book to begin reading.',
    formatLabel: 'Format',
    languageLabel: 'Language',
    publisherLabel: 'Publisher',
    yearLabel: 'Year',
    home: 'Home',
    previouslyRead: 'Recently Read',
    readingGoal: 'Reading Goals',
    readingGoalSubtitle: 'Find a great book, set a daily goal, and build a calm reading habit.',
    todayReadingProgress: "Today's Reading",
    goalTargetFormat: (mins) => `Goal ${mins} min`,
    wantToRead: 'Want to Read',
    booksOnly: 'Books',
    pdfOnly: 'PDF',
    browseLibrary: 'Browse Library',
    bookTypeLabel: 'Book',
  },
  ar: {
    brand: 'مكتبة ONE',
    myLibrary: 'المكتبة',
    explore: 'استكشاف',
    history: 'سجل القراءة',
    externalSources: 'مكتبة ONE',
    continueReading: 'متابعة القراءة',
    continueBtn: 'متابعة القراءة',
    startReading: 'ابدأ القراءة',
    myBookshelf: 'رفّ كتبي',
    importBooks: 'استيراد كتب',
    searchPlaceholder: 'ابحث في رفّي والفهارس المفتوحة…',
    allBooks: 'جميع الكتب',
    recentlyRead: 'قُرئت مؤخراً',
    recentlyAdded: 'أُضيفت مؤخراً',
    favorites: 'المفضلة',
    finished: 'المكتملة',
    collections: 'المجموعات',
    newCollection: 'مجموعة جديدة',
    newCollectionPlaceholder: 'اسم المجموعة، مثل: التاريخ والفكر',
    create: 'إنشاء',
    cancel: 'إلغاء',
    sortRecent: 'الأحدث قراءة',
    sortAdded: 'الأحدث إضافة',
    sortTitle: 'العنوان',
    sortAuthor: 'المؤلف',
    sortProgress: 'نسبة التقدم',
    gridView: 'عرض الأغلفة',
    listView: 'عرض القائمة',
    shelfView: 'عرض الرف',
    bookDetails: 'تفاصيل الكتاب',
    selectBookHint: 'اختر كتاباً لعرض الملخص والفهرس وتقدم القراءة',
    chaptersCount: (n) => `${n} فصول`,
    pagesCount: (n) => `${n} صفحة`,
    progressLabel: (pct) => (pct > 0 ? `تمت قراءة ${pct}%` : 'لم تبدأ بعد'),
    offlineSaved: 'متاح دون اتصال',
    saveOffline: 'حفظ للقراءة دون اتصال',
    removeOffline: 'إزالة النسخة المحلية',
    shareBook: 'مشاركة الموضع',
    copiedLink: 'تم نسخ مرجع القراءة',
    downloadOriginal: 'تنزيل الملف الأصلي',
    addToCollection: 'المجموعات',
    favoriteAdd: 'إضافة للمفضلة',
    favoriteRemove: 'في المفضلة',
    toc: 'الفهرس',
    emptyShelfTitle: 'مساحة هادئة بانتظار كتابك الأول',
    emptyShelfDesc: 'استورد ملفات EPUB أو PDF الخاصة بك، أو تصفح قسم الاستكشاف.',
    emptySearchTitle: 'لا توجد كتب مطابقة',
    emptySearchDesc: 'جرّب كلمة بحث أخرى أو امسح عوامل التصفية.',
    emptyHistoryTitle: 'لا يوجد سجل قراءة بعد',
    emptyHistoryDesc: 'افتح أي كتاب للبدء، وسيظهر تقدمك هنا بهدوء.',
    exploreSubtitle: 'تصفح الكتب المتاحة حسب الموضوع واللغة',
    externalSearchTitle: 'مكتبة ONE',
    allCategories: 'كل التصنيفات',
    allLanguages: 'كل اللغات',
    allFormats: 'كل الصيغ',
    backToApp: 'العودة إلى ONE',
    appearance: 'المظهر',
    dayMode: 'نهاري',
    nightMode: 'ليلي',
    paperMode: 'ورقي',
    clearSearch: 'مسح',
    openBook: 'قراءة',
    readAgain: 'إعادة القراءة',
    lastReadAt: 'آخر قراءة',
    noSynopsis: 'لا يتوفر ملخص لهذا الكتاب حالياً. افتحه لبدء القراءة.',
    formatLabel: 'الصيغة',
    languageLabel: 'اللغة',
    publisherLabel: 'الناشر',
    yearLabel: 'السنة',
    home: 'الرئيسية',
    previouslyRead: 'قُرئت سابقاً',
    readingGoal: 'هدف القراءة',
    readingGoalSubtitle: 'اختر كتاباً جيداً وحدد هدفاً يومياً لبناء عادة قراءة هادئة.',
    todayReadingProgress: 'تقدم القراءة اليوم',
    goalTargetFormat: (mins) => `الهدف ${mins} د`,
    wantToRead: 'قائمة القراءة',
    booksOnly: 'الكتب',
    pdfOnly: 'PDF',
    browseLibrary: 'تصفح المكتبة',
    bookTypeLabel: 'كتاب',
  },
};

export function formatBookFormat(book: Book): 'EPUB' | 'PDF' | 'TEXT' {
  if (book.formatType === 'pdf' || /\.pdf(\?|$)/i.test(book.externalReadUrl || '')) return 'PDF';
  if (book.formatType === 'epub' || Boolean(book.epubUrl) || /\.epub(\?|$)/i.test(book.externalReadUrl || '')) return 'EPUB';
  return 'TEXT';
}

export function isPdfBook(book: Book): boolean {
  return formatBookFormat(book) === 'PDF';
}

export function isEpubBook(book: Book): boolean {
  return formatBookFormat(book) === 'EPUB';
}

export function isBookRtl(book: Pick<Book, 'language' | 'title' | 'description'>): boolean {
  return isRtlBook(book.language, `${book.title || ''} ${book.description || ''}`);
}

export function formatLanguageLabel(code: string | undefined, locale: LibraryLocale): string {
  const c = String(code || '').toLowerCase();
  if (c.startsWith('ar')) return locale === 'ar' ? 'العربية' : locale === 'en' ? 'Arabic' : '阿拉伯语';
  if (c.startsWith('zh')) return locale === 'ar' ? 'الصينية' : locale === 'en' ? 'Chinese' : '中文';
  if (c.startsWith('en')) return locale === 'ar' ? 'الإنجليزية' : locale === 'en' ? 'English' : '英文';
  if (c.startsWith('fr')) return locale === 'ar' ? 'الفرنسية' : locale === 'en' ? 'French' : '法语';
  if (c.startsWith('es')) return locale === 'ar' ? 'الإسبانية' : locale === 'en' ? 'Spanish' : '西班牙语';
  if (c.startsWith('ja')) return locale === 'ar' ? 'اليابانية' : locale === 'en' ? 'Japanese' : '日语';
  return code ? code.toUpperCase() : locale === 'en' ? 'Multi' : locale === 'ar' ? 'متعدد' : '多语';
}

export function formatCategoryLabel(category: string | undefined, locale: LibraryLocale): string {
  const map: Record<string, Record<LibraryLocale, string>> = {
    literature: { zh: '文学', en: 'Literature', ar: 'الأدب' },
    history: { zh: '历史', en: 'History', ar: 'التاريخ' },
    philosophy: { zh: '哲学', en: 'Philosophy', ar: 'الفلسفة' },
    science: { zh: '科学', en: 'Science', ar: 'العلوم' },
    religion: { zh: '宗教与经典', en: 'Classics & Faith', ar: 'الدين والتراث' },
    islamic_studies: { zh: '伊斯兰研究', en: 'Islamic Studies', ar: 'الدراسات الإسلامية' },
    education: { zh: '教育与语言', en: 'Education', ar: 'التعليم' },
    computer_science: { zh: '计算机与技术', en: 'Technology', ar: 'التقنية' },
  };
  const key = String(category || 'literature').toLowerCase();
  return map[key]?.[locale] || (locale === 'en' ? 'General' : locale === 'ar' ? 'عام' : '综合');
}

export function formatRelativeDate(iso: string | undefined, locale: LibraryLocale): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMs = Date.now() - ts;
  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 2) return locale === 'en' ? 'Just now' : locale === 'ar' ? 'الآن' : '刚刚';
  if (mins < 60) return locale === 'en' ? `${mins}m ago` : locale === 'ar' ? `منذ ${mins} د` : `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return locale === 'en' ? `${hours}h ago` : locale === 'ar' ? `منذ ${hours} س` : `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return locale === 'en' ? `${days}d ago` : locale === 'ar' ? `منذ ${days} أيام` : `${days} 天前`;
  try {
    return new Date(ts).toLocaleDateString(locale === 'ar' ? 'ar' : locale === 'en' ? 'en-US' : 'zh-CN', {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

/**
 * Normalize Arabic diacritics (tashkeel) for forgiving Arabic full-text search
 * while preserving original offsets for highlighting.
 */
const ARABIC_DIACRITIC_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_DIACRITIC_CHAR_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/;

export function stripArabicDiacritics(input: string): string {
  return input.replace(ARABIC_DIACRITIC_RE, '');
}

/**
 * Find all case-insensitive and Arabic-diacritics-insensitive match ranges
 * in `text` for `query`, returning exact `[start, end)` offsets in `text`.
 */
export function findTextMatchRanges(text: string, rawQuery: string): Array<{ start: number; end: number }> {
  const q = rawQuery.trim();
  if (!q || !text) return [];
  const normQ = stripArabicDiacritics(q).toLowerCase();
  if (!normQ) return [];

  const ranges: Array<{ start: number; end: number }> = [];
  if (!/[\u0600-\u06FF]/.test(q) && !/[\u064B-\u065F\u0670\u06D6-\u06ED]/.test(text)) {
    const lowerText = text.toLowerCase();
    let pos = 0;
    while (pos < lowerText.length) {
      const idx = lowerText.indexOf(normQ, pos);
      if (idx < 0) break;
      ranges.push({ start: idx, end: idx + normQ.length });
      pos = idx + Math.max(1, normQ.length);
    }
    return ranges;
  }

  // Build mapping from stripped character index -> original string index
  const strippedChars: string[] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!ARABIC_DIACRITIC_CHAR_RE.test(ch)) {
      strippedChars.push(ch.toLowerCase());
      origIndices.push(i);
    }
  }
  const strippedText = strippedChars.join('');
  let pos = 0;
  while (pos < strippedText.length) {
    const sIdx = strippedText.indexOf(normQ, pos);
    if (sIdx < 0) break;
    const origStart = origIndices[sIdx];
    const lastCharOrigIdx = origIndices[sIdx + normQ.length - 1];
    let origEnd = lastCharOrigIdx + 1;
    // Include trailing diacritics attached to the final matched base character
    while (origEnd < text.length && ARABIC_DIACRITIC_CHAR_RE.test(text[origEnd])) {
      origEnd += 1;
    }
    ranges.push({ start: origStart, end: origEnd });
    pos = sIdx + Math.max(1, normQ.length);
  }
  return ranges;
}

/**
 * Pure, unit-testable in-book full-text search across loaded segments (ZH / EN / AR).
 */
export function searchBookSegments(
  segments: Iterable<BookSegmentItem>,
  rawQuery: string,
  maxMatches = 60
): BookSearchMatch[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const normQ = stripArabicDiacritics(q).toLowerCase();
  if (!normQ) return [];

  const matches: BookSearchMatch[] = [];
  for (const seg of segments) {
    if (matches.length >= maxMatches) break;
    const text = seg.text || '';
    if (!text) continue;

    const hitRanges = findTextMatchRanges(text, q);
    if (hitRanges.length > 0) {
      const first = hitRanges[0];
      const idx = first.start;
      const matchLen = Math.max(1, first.end - first.start);
      const start = Math.max(0, idx - 36);
      const end = Math.min(text.length, idx + matchLen + 56);
      const prefix = start > 0 ? '…' : '';
      const suffix = end < text.length ? '…' : '';
      const snippet = `${prefix}${text.slice(start, end)}${suffix}`;
      matches.push({
        segIndex: seg.index,
        chapterIndex: seg.chapterIndex,
        chapterId: seg.chapterId,
        chapterTitle: seg.chapterTitle,
        snippet,
        matchStart: idx - start + prefix.length,
        matchLength: matchLen,
      });
    }
  }
  return matches;
}

export function resolveEffectiveProgress(
  book: Book,
  shelfItem: BookShelfItem | undefined,
  localProgressPct?: number
): number {
  const candidates = [
    typeof shelfItem?.progress === 'number' ? shelfItem.progress : 0,
    typeof localProgressPct === 'number' ? localProgressPct : 0,
    typeof book.readProgress === 'number' ? book.readProgress : 0,
  ].filter((n) => Number.isFinite(n) && n >= 0);
  return Math.min(100, Math.max(0, Math.round(Math.max(...candidates, 0))));
}

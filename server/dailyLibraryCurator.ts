import fs from 'fs';
import path from 'path';
import type { Book } from '../src/types/index.ts';
import { runUnifiedAiTurn } from './ai/unifiedAiCore.ts';
import { CONFIDENTIALITY_LOCK_PROMPT_EN, scrubStructuredStrings } from './ai/confidentialityLock.ts';
import {
  ARCHIVE_FORMAL_BOOK_EXCLUSION,
  cleanFormalBookTitle,
  isFormalArchivePdfFile,
  isFormalPublishedBook,
  scoreFormalBookQuality,
} from './library/formalBookFilter.ts';

export type DisciplineId =
  | 'romance'
  | 'modern_fiction'
  | 'literature'
  | 'history'
  | 'philosophy'
  | 'science'
  | 'religion'
  | 'islamic_studies'
  | 'education'
  | 'computer_science';

export type ExhibitionId =
  | 'exhibition_civilizations'
  | 'exhibition_arabic_silkroad'
  | 'exhibition_science_frontier'
  | 'exhibition_world_aesthetics';

export interface DailyCuratedBookItem {
  id: string;
  title: string;
  author: string;
  category: DisciplineId;
  language: string;
  year?: string;
  coverImage: string;
  description: string;
  source: string;
  sourceUrl: string;
  pdfUrl: string;
  embedUrl?: string;
  textUrl?: string;
  epubUrl?: string;
  identifier?: string;
  externalId?: string;
  connectorId?: string;
  canImport?: boolean;
  dailyThemeTag?: string;
  dailyDateKey: string;
}

export interface DailyDisciplineCatalog {
  category: DisciplineId;
  label: string;
  dailyTheme: string;
  count: number;
  books: DailyCuratedBookItem[];
}

export interface DailyExhibitionCatalog {
  id: ExhibitionId;
  title: string;
  subtitle: string;
  curatorialNote: string;
  bannerKey: 'grand_reading_room' | 'manuscripts' | 'scholarly_atlas' | 'world_aesthetics';
  dailyDateKey: string;
  count: number;
  books: DailyCuratedBookItem[];
}

export interface DailyLibraryCatalogSnapshot {
  version: number;
  dateKey: string;
  generatedAt: string;
  aiCurated: boolean;
  aiDigest: string;
  disciplines: Record<DisciplineId, DailyDisciplineCatalog>;
  exhibitions: Record<ExhibitionId, DailyExhibitionCatalog>;
}

const DAILY_CATALOG_PATH = path.resolve(process.cwd(), 'data', 'daily_library_catalog.json');
const CATALOG_VERSION = 6;
export const MIN_BOOKS_PER_DISCIPLINE = 50;
export const TARGET_BOOKS_PER_DISCIPLINE = 54;
export const TARGET_BOOKS_PER_EXHIBITION = 24;
const MAX_ENGLISH_PER_DISCIPLINE = 4;
const MAX_ENGLISH_PER_EXHIBITION = 2;

const PDF_FORMAT_FILTER = `format:("Text PDF" OR "Additional Text PDF" OR "Image Container PDF") AND mediatype:(texts) AND -access-restricted-item:true AND item_size:[40000 TO 45000000] AND ${ARCHIVE_FORMAL_BOOK_EXCLUSION}`;
const AR_LANG_FILTER = 'language:(Arabic OR ara)';
const ZH_LANG_FILTER = 'language:(Chinese OR chi OR zho)';

interface DisciplineSpec {
  id: DisciplineId;
  label: string;
  arQueries: string[];
  zhQueries: string[];
  enQueries: string[];
  defaultThemes: string[];
}

const DISCIPLINE_SPECS: DisciplineSpec[] = [
  {
    id: 'romance',
    label: '现代言情',
    arQueries: [
      'title:(رواية حب OR رواية رومانسية OR قصة حب OR رومانسية)',
      'subject:(romance fiction OR love stories OR روايات رومانسية)',
      'title:(العشق OR قلب OR رواية)',
    ],
    zhQueries: [
      'title:(言情小说 OR 爱情小说 OR 浪漫小说 OR 恋情 OR 爱恋)',
      'title:(现代小说 OR 都市小说 OR 情感小说 OR 青春小说 OR 情书)',
      'title:(简爱 OR 傲慢与偏见 OR 呼啸山庄 OR 小妇人 OR 琼瑶 OR 张爱玲)',
    ],
    enQueries: ['subject:(romance novels love stories fiction) AND format:("Text PDF")'],
    defaultThemes: ['现代言情与浪漫爱情正规出版小说精选', '心动邂逅与细腻情感长篇小说典藏', '世界浪漫言情经典全本精读'],
  },
  {
    id: 'modern_fiction',
    label: '现代小说',
    arQueries: [
      'title:(رواية حديثة OR قصص قصيرة OR رواية OR أدب حديث)',
      'subject:(modern fiction OR contemporary novels OR روايات عربية)',
      'title:(نجيب محفوظ OR طه حسين OR رواية معاصرة)',
    ],
    zhQueries: [
      'title:(现代小说 OR 长篇小说 OR 中篇小说 OR 短篇小说集 OR 畅销小说)',
      'title:(都市文学 OR 成长小说 OR 治愈小说 OR 悬疑小说 OR 科幻小说)',
      'title:(盖茨比 OR 小王子 OR 绿山墙 OR 挪威 OR 鲁迅小说 OR 郁达夫)',
    ],
    enQueries: ['subject:(modern fiction novels 20th century) AND format:("Text PDF")'],
    defaultThemes: ['现当代高分长篇与成长治愈小说精粹', '都市叙事、青春成长与世界现代文学全本', '正规出版现代畅销小说直读馆藏'],
  },
  {
    id: 'literature',
    label: '文学与艺术',
    arQueries: [
      'title:(أدب OR شعر OR رواية OR ديوان OR قصص OR بيان OR كتاب)',
      'subject:(Arabic literature OR Arabic poetry OR الأدب العربي OR الشعر)',
      'title:(البلاغة OR المقامات OR ألف ليلة OR الأدب)',
    ],
    zhQueries: [
      'title:(现代文学 OR 小说精选 OR 散文集 OR 诗歌 OR 随笔 OR 传记)',
      'title:(美学 OR 艺术 OR 电影文学 OR 戏剧 OR 世界名著 OR 文学赏析)',
      'title:(诗集 OR 名著 OR 散文 OR 杂文 OR 艺术史 OR 传记文学)',
    ],
    enQueries: ['subject:(world literature classics) AND format:("Text PDF")'],
    defaultThemes: ['现当代散文、小说与世界文学名著精萃', '东西方叙事文学与书画美学典藏书单', '跨语种诗学、散文与经典文艺原典'],
  },
  {
    id: 'history',
    label: '历史与文明',
    arQueries: [
      'title:(تاريخ OR حضارة OR سيرة OR دول OR ملوك OR فتح OR بغداد OR الأندلس)',
      'subject:(Islamic history OR Arab history OR تاريخ العرب OR الحضارة)',
      'title:(أخبار OR رحلة OR معجم البلدان OR طبقات)',
    ],
    zhQueries: [
      'title:(历史 OR 史记 OR 通史 OR 文明 OR 朝代 OR 传记 OR 汉书 OR 资治)',
      'title:(考古 OR 丝绸之路 OR 文化史 OR 世界史 OR 春秋 OR 左传)',
      'title:(中国史 OR 断代史 OR 编年 OR 史料 OR 民国 OR 唐史 OR 明史)',
    ],
    enQueries: ['subject:(world history civilization) AND format:("Text PDF")'],
    defaultThemes: ['二十四史、中华编年史与世界文明互鉴', '丝绸之路城市史与古代帝国兴衰典籍', '世界历史原典与跨文明史料汉语精选'],
  },
  {
    id: 'philosophy',
    label: '哲学与思想',
    arQueries: [
      'title:(فلسفة OR منطق OR فكر OR أخلاق OR ابن سينا OR ابن رشد OR الغزالي OR الفارابي)',
      'subject:(Arabic philosophy OR Islamic philosophy OR فلسفة OR منطق)',
      'title:(العقل OR الحكمة OR النفس OR المعرفة)',
    ],
    zhQueries: [
      'title:(哲学 OR 道德经 OR 庄子 OR 论语 OR 孟子 OR 易经 OR 理学 OR 思想)',
      'title:(伦理学 OR 逻辑学 OR 形而上学 OR 儒家 OR 道家 OR 荀子 OR 墨子)',
      'title:(心学 OR 阳明 OR 思想史 OR 诸子 OR 美学思想 OR 辩证法)',
    ],
    enQueries: ['subject:(classical philosophy ethics) AND format:("Text PDF")'],
    defaultThemes: ['先秦诸子、宋明理学与中外哲学对话', '理性、伦理学与东西方古典形而上学', '认识论、逻辑与人文思辨中文典籍'],
  },
  {
    id: 'science',
    label: '科学与技术',
    arQueries: [
      'title:(الفيزياء OR الرياضيات OR الكيمياء OR الطب OR الفلك OR علم OR الهندسة OR الأحياء)',
      'subject:(science OR mathematics OR medicine OR physics OR astronomy)',
      'title:(العلوم OR الطبيعة OR الخوارزمي OR المناظر OR الجبر)',
    ],
    zhQueries: [
      'title:(科学 OR 物理 OR 数学 OR 化学 OR 天文 OR 生物 OR 医学 OR 几何)',
      'title:(自然科学 OR 工程 OR 相对论 OR 量子 OR 力学 OR 微积分)',
      'title:(本草 OR 农书 OR 天工 OR 历算 OR 光学 OR 电磁 OR 植物)',
    ],
    enQueries: ['subject:(astronomy physics mathematics) AND format:("Text PDF")'],
    defaultThemes: ['中国古典科技典籍与现代自然科学全书', '天文、物理、医学与数理公理中文PDF典藏', '科学革命文献与实验方法论总汇'],
  },
  {
    id: 'religion',
    label: '古代典籍与人文',
    arQueries: [
      'title:(الحضارة OR التراث OR الفكر OR الأساطير OR الإنسان OR الثقافة OR الأديان)',
      'subject:(civilization OR heritage OR culture OR comparative humanities)',
      'title:(الموسوعة OR المعرفة OR الاجتماع OR العمران)',
    ],
    zhQueries: [
      'title:(古代 OR 古典 OR 神话 OR 礼记 OR 传统 OR 民俗 OR 文化 OR 人文)',
      'title:(经传 OR 注疏 OR 训诂 OR 典籍 OR 诗经 OR 楚辞 OR 山海经)',
      'title:(古籍 OR 国学 OR 四书 OR 五经 OR 礼仪 OR 宗族 OR 人类学)',
    ],
    enQueries: ['subject:(comparative mythology classical studies) AND format:("Text PDF")'],
    defaultThemes: ['中华古代典籍、古籍注疏与比较人文总录', '礼俗典章、神话学与文化人类学中文精选', '古典人文遗产与中国古籍校注汇览'],
  },
  {
    id: 'islamic_studies',
    label: '阿拉伯语古典文献',
    arQueries: [
      'title:(معجم OR قاموس OR لسان العرب OR شرح OR كتاب OR رسالة OR مقدمة)',
      'title:(نحو OR صرف OR سيبويه OR البخاري OR الطبري OR الجاحظ)',
      'title:(تفسير OR حديث OR فقه OR أصول)',
    ],
    zhQueries: [
      'title:(阿拉伯 OR 伊斯兰 OR 回族 OR 丝绸之路 OR 古兰 OR 西域 OR 波斯)',
      'title:(敦煌 OR 吐鲁番 OR 中亚 OR 泉州 OR 海上丝路 OR 回教)',
      'title:(中东 OR 西亚 OR 阿语 OR 天方 OR 郑和 OR 波斯语)',
    ],
    enQueries: ['title:(Arabic grammar lexicon) AND format:("Text PDF")'],
    defaultThemes: ['汉阿丝路文明交流与西域古典文献全卷', '阿拉伯古典辞书、文法与中阿历史典藏', '中阿双语经典文献原版扫描精选'],
  },
  {
    id: 'education',
    label: '教育与语言',
    arQueries: [
      'title:(تعليم OR لغة OR نحو OR تربية OR معجم OR قواعد OR إملاء OR قراءة)',
      'subject:(Arabic language OR grammar OR education OR تربية OR تعليم)',
      'title:(تعلّم OR اللغة العربية OR الصرف OR الألفية)',
    ],
    zhQueries: [
      'title:(现代教育 OR 语言学 OR 语法 OR 词典 OR 辞典 OR 外语学习 OR 教材)',
      'title:(心理学 OR 写作技巧 OR 修辞 OR 沟通 OR 英语学习 OR 阿拉伯语)',
      'title:(现代汉语 OR 教学 OR 翻译学 OR 语音学 OR 文学史)',
    ],
    enQueries: ['subject:(education linguistics rhetoric) AND format:("Text PDF")'],
    defaultThemes: ['现代语言学、外语学习与博雅教育全书', '辞书文法、修辞写作与跨文化交流精选', '双语学习与现代实用工具书典藏'],
  },
  {
    id: 'computer_science',
    label: '计算与 AI',
    arQueries: [
      'title:(برمجة OR حاسوب OR كمبيوتر OR ذكاء OR خوارزميات OR شبكات OR معلوماتية OR بايثون)',
      'subject:(computer OR programming OR software OR technology)',
      'title:(الأمن السيبراني OR قواعد البيانات OR الحاسبات OR الإلكترونيات)',
    ],
    zhQueries: [
      'title:(计算机 OR 编程 OR 算法 OR 人工智能 OR 软件 OR 数据库 OR 网络 OR Python)',
      'title:(深度学习 OR 机器学习 OR 微型计算机 OR 程序设计 OR 操作系统 OR 编译)',
      'title:(数据结构 OR 信息 OR 电子 OR 数字 OR 智能 OR 信息学 OR 软件工程)',
    ],
    enQueries: ['subject:(computer science artificial intelligence) AND format:("Text PDF")'],
    defaultThemes: ['中文计算机科学、算法与人工智能原版教程', '系统架构、编程语言与数据科学PDF精选', '机器学习、控制论与数字技术中文典藏'],
  },
];

interface ExhibitionSpec {
  id: ExhibitionId;
  title: string;
  subtitle: string;
  bannerKey: DailyExhibitionCatalog['bannerKey'];
  arQuery: string;
  zhQuery: string;
  enQuery: string;
  category: DisciplineId;
  defaultNote: string;
}

const EXHIBITION_SPECS: ExhibitionSpec[] = [
  {
    id: 'exhibition_civilizations',
    title: '东西方文明与思想史典藏',
    subtitle: '先秦诸子、中华史籍与世界文明思想原版 PDF 展厅',
    bannerKey: 'grand_reading_room',
    arQuery: 'title:(مقدمة OR حضارة OR فلسفة OR تاريخ الفكر)',
    zhQuery: 'title:(道德经 OR 论语 OR 庄子 OR 史记 OR 文明 OR 哲学 OR 通史)',
    enQuery: 'subject:(political philosophy civilization) AND format:("Text PDF")',
    category: 'philosophy',
    defaultNote: '今日聚焦中文思想史与东西方文明对话原版 PDF，辅以阿拉伯与世界经典，均可一键直读全本 PDF。',
  },
  {
    id: 'exhibition_arabic_silkroad',
    title: '丝路文明与跨语种古典写本特展',
    subtitle: '西域敦煌史料、中阿交流典籍与丝路古典 PDF 专馆',
    bannerKey: 'manuscripts',
    arQuery: 'title:(لسان OR ديوان OR الجاحظ OR الأندلس OR رحلة)',
    zhQuery: 'title:(丝绸之路 OR 西域 OR 敦煌 OR 阿拉伯 OR 中亚 OR 波斯 OR 西行)',
    enQuery: 'subject:(silk road manuscripts) AND format:("Text PDF")',
    category: 'islamic_studies',
    defaultNote: '以中文丝路西域史料与中阿跨文明写本为主轴，每日轮换不同时期与地域馆藏。',
  },
  {
    id: 'exhibition_science_frontier',
    title: '科学星图与前沿探索特展',
    subtitle: '数理天文、计算智能与现代工程技术中文 PDF 特展',
    bannerKey: 'scholarly_atlas',
    arQuery: 'title:(الفيزياء OR الرياضيات OR الفلك OR البرمجة OR الحاسوب)',
    zhQuery: 'title:(物理 OR 数学 OR 天文 OR 计算机 OR 人工智能 OR 算法 OR 科学)',
    enQuery: 'subject:(astronomy artificial intelligence) AND format:("Text PDF")',
    category: 'science',
    defaultNote: '精选中文数理科学典籍、天文学与计算智能原版 PDF，兼具历史深度与前沿视野。',
  },
  {
    id: 'exhibition_world_aesthetics',
    title: '现代言情与浪漫小说精装馆',
    subtitle: '正规出版现代言情、浪漫爱情与成长治愈小说专馆',
    bannerKey: 'world_aesthetics',
    arQuery: 'title:(رواية حب OR رومانسية OR قصة حب OR رواية)',
    zhQuery: 'title:(言情小说 OR 爱情小说 OR 现代小说 OR 青春小说 OR 浪漫 OR 都市小说)',
    enQuery: 'subject:(romance novels modern fiction) AND format:("Text PDF")',
    category: 'romance',
    defaultNote: '精选正规出版渠道的现代言情与浪漫小说全本，搭配精装封面与精准中文译读，点开即读。',
  },
];

export function getTodayDateKey(date = new Date()): string {
  const shanghaiMs = date.getTime() + 8 * 60 * 60 * 1000;
  return new Date(shanghaiMs).toISOString().slice(0, 10);
}

function getDaySeed(dateKey: string): number {
  let h = 0;
  for (let i = 0; i < dateKey.length; i++) {
    h = (h * 33 + dateKey.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function normalizeCoverUrl(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/images\.unsplash\.com|source\.unsplash\.com/i.test(s)) return '';
  if (s.startsWith('http://')) return `https://${s.slice(7)}`;
  if (s.startsWith('https://') || s.startsWith('/assets/') || s.startsWith('/api/')) return s;
  return '';
}

function dedupeTitleKey(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/[《》「」『』"'.,:;!?()[\]\-—·_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function isReadableTitle(title: string): boolean {
  const t = String(title || '').trim();
  if (t.length < 2) return false;
  if (/^[\d\s._\-/()]+$/.test(t)) return false;
  if (/^(untitled|test|book|pdf|file|document)$/i.test(t)) return false;
  return true;
}

function detectDocLanguage(title: string, rawLang?: unknown, forcedHint?: 'ar' | 'zh' | 'en'): 'ar' | 'zh' | 'en' {
  if (/[\u0600-\u06FF]/.test(title)) return 'ar';
  if (/[\u4e00-\u9fff]/.test(title)) return 'zh';
  const langNorm = String(Array.isArray(rawLang) ? rawLang[0] : rawLang || '').toLowerCase();
  if (/arab|ara/.test(langNorm)) return 'ar';
  if (/chin|chi|zho/.test(langNorm)) return 'zh';
  return forcedHint || 'en';
}

export function buildIaPdfStreamUrl(identifier: string, file?: string, title?: string): string {
  const qs = new URLSearchParams();
  qs.set('identifier', identifier);
  if (file) qs.set('file', file);
  if (title) qs.set('title', title.slice(0, 80));
  return `/api/library/ia-pdf-stream?${qs.toString()}`;
}

// Cache resolved Archive.org PDF filenames in memory so repeat stream calls respond immediately
const resolvedIaPdfFileCache = new Map<string, string>();
const RESOLVED_IA_PDF_CACHE_MAX = 1000;
const COVER_LOOKUP_CACHE_MAX = 1000;
// 审查第 5 批④：缓存条数上限（超限淘汰最旧条目，Map 按插入序）
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (!map.has(key) && map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}


function selectBestPdfFilename(files: any[]): string | null {
  const allPdfs = files.filter((f) => isFormalArchivePdfFile(f));
  if (allPdfs.length === 0) return null;

  const maxPdfSize = Math.max(...allPdfs.map((f) => Number(f.size || 0)));
  const contentPdfs = allPdfs.filter((f) => {
    if (maxPdfSize > 2.5 * 1024 * 1024 && Number(f.size || 0) < 600 * 1024) return false;
    return true;
  });

  const candidates = contentPdfs.length > 0 ? contentPdfs : allPdfs;
  const nonDupText = candidates.filter((f) => !/_text\.pdf$/i.test(String(f.name || '')));
  const pool = nonDupText.length > 0 ? nonDupText : candidates;
  pool.sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' })
  );

  const fastStreamPdfs = pool.filter((f) => Number(f.size || 0) <= 45 * 1024 * 1024);
  const sizePool = fastStreamPdfs.length > 0 ? fastStreamPdfs : pool;

  const hasNumberedVolumes =
    sizePool.length > 1 &&
    sizePool.some((f) => /^(0?1|vol|juz|part|p0?1)[_\-.\s]/i.test(String(f.name || '').split('/').pop() || ''));

  const chosen = hasNumberedVolumes
    ? sizePool[0]
    : [...sizePool].sort((a, b) => Number(b.size || 0) - Number(a.size || 0))[0];

  return chosen?.name ? String(chosen.name) : null;
}

export async function resolveBestArchivePdfFile(identifier: string): Promise<string | null> {
  if (true as boolean) return null; // 2026-12-14 定版：Internet Archive 已撤
  const id = String(identifier || '').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(id)) return null;
  if (resolvedIaPdfFileCache.has(id)) {
    return resolvedIaPdfFileCache.get(id) || null;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 350));
      const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(id)}/files`, {
        headers: { 'User-Agent': 'EarthOne/1.0 (world-library-curator)' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 429 || res.status >= 500) continue;
      if (!res.ok) {
        setBoundedCache(resolvedIaPdfFileCache, id, '', RESOLVED_IA_PDF_CACHE_MAX);
        return null;
      }
      const data: any = await res.json();
      const files: any[] = Array.isArray(data?.result) ? data.result : [];
      const best = selectBestPdfFilename(files);
      setBoundedCache(resolvedIaPdfFileCache, id, best || '', RESOLVED_IA_PDF_CACHE_MAX);
      return best;
    } catch {
      // retry transient timeout/network error
    }
  }
  return null;
}

async function fetchArchivePdfCandidates(
  fullQuery: string,
  rows: number,
  page: number,
  sortMode: string,
  category: DisciplineId,
  dateKey: string,
  forcedLang?: 'ar' | 'zh' | 'en',
  dailyThemeTag?: string
): Promise<DailyCuratedBookItem[]> {
  if (true as boolean) return []; // 2026-12-14 定版：Internet Archive 已撤，策展只用馆内已有书目
  try {
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(fullQuery)}&fl[]=identifier,title,creator,year,language,description,subject,collection&sort[]=${encodeURIComponent(sortMode)}&rows=${Math.min(80, rows)}&page=${Math.max(1, page)}&output=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'EarthOne/1.0 (world-library-curator)', Accept: 'application/json' },
      signal: AbortSignal.timeout(11000),
    });
    if (!res.ok) return [];
    const data: any = await res.json();
    const docs: any[] = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    const scoredOut: Array<{ item: DailyCuratedBookItem; quality: number }> = [];
    for (const d of docs) {
      const identifier = String(d?.identifier || '').trim();
      if (!/^[A-Za-z0-9._-]+$/.test(identifier)) continue;
      const rawTitle = Array.isArray(d?.title) ? d.title[0] : d?.title;
      const title = cleanFormalBookTitle(String(rawTitle || '').trim());
      if (!isReadableTitle(title)) continue;

      const authorRaw = Array.isArray(d?.creator) ? d.creator[0] : d?.creator;
      const descRaw = Array.isArray(d?.description) ? d.description[0] : d?.description;
      const cleanDesc = descRaw ? String(descRaw).replace(/<[^>]+>/g, '').trim() : '';

      // Enforce strict formal published-book gate (reject magazines, journals, newspapers, theses, exams, flyers, raw files)
      if (
        !isFormalPublishedBook({
          title,
          author: authorRaw ? String(authorRaw) : '',
          description: cleanDesc,
          subject: d?.subject,
          collection: d?.collection,
          source: 'archive',
        })
      ) {
        continue;
      }

      const detectedLang = detectDocLanguage(title, d?.language, forcedLang);
      if (forcedLang === 'ar' && detectedLang !== 'ar' && !/[\u0600-\u06FF]/.test(title)) {
        const rawL = String(Array.isArray(d?.language) ? d.language[0] : d?.language || '').toLowerCase();
        if (!/arab|ara/.test(rawL)) continue;
      }
      if (forcedLang === 'zh' && detectedLang !== 'zh' && !/[\u4e00-\u9fff]/.test(title)) {
        const rawL = String(Array.isArray(d?.language) ? d.language[0] : d?.language || '').toLowerCase();
        if (!/chin|chi|zho/.test(rawL)) continue;
      }

      const coverImage = `https://archive.org/services/img/${encodeURIComponent(identifier)}`;
      const subj = Array.isArray(d?.subject)
        ? d.subject.slice(0, 3).join(' · ')
        : typeof d?.subject === 'string'
          ? d.subject.slice(0, 90)
          : '';
      const resolvedAuthor = authorRaw
        ? String(authorRaw).trim()
        : detectedLang === 'ar'
          ? 'مكتبة العالم الرقمية'
          : detectedLang === 'zh'
            ? '世界数字图书馆藏'
            : 'Internet Archive';

      const quality = scoreFormalBookQuality({
        title,
        author: resolvedAuthor,
        source: 'archive',
      });

      scoredOut.push({
        quality,
        item: {
          id: `daily_ia_${identifier}`,
          title,
          author: resolvedAuthor,
          category,
          language: detectedLang,
          year: d?.year ? String(d.year).slice(0, 12) : undefined,
          coverImage,
          description: cleanDesc
            ? cleanDesc.slice(0, 180)
            : subj
              ? `主题：${subj}`
              : '原版出版书籍 PDF 全本，支持站内精准排版阅读与逐页精确翻译。',
          source: 'Internet Archive',
          sourceUrl: `https://archive.org/details/${encodeURIComponent(identifier)}`,
          pdfUrl: buildIaPdfStreamUrl(identifier, undefined, title),
          embedUrl: `https://archive.org/embed/${encodeURIComponent(identifier)}`,
          identifier,
          externalId: identifier,
          connectorId: 'archive',
          canImport: true,
          dailyThemeTag,
          dailyDateKey: dateKey,
        },
      });
    }
    scoredOut.sort((a, b) => b.quality - a.quality);
    return scoredOut.map((x) => x.item);
  } catch {
    return [];
  }
}

/** Batch-verify up to N items in bounded concurrency so every kept item has an exact real non-encrypted .pdf file */
async function verifyItemsHaveRealPdf(
  candidates: DailyCuratedBookItem[],
  maxDesired: number,
  concurrency = 20
): Promise<DailyCuratedBookItem[]> {
  const verified: DailyCuratedBookItem[] = [];
  let cursor = 0;

  const worker = async () => {
    while (cursor < candidates.length && verified.length < maxDesired) {
      const idx = cursor++;
      const item = candidates[idx];
      if (!item) break;
      if (!item.identifier) {
        if (item.pdfUrl) verified.push(item);
        continue;
      }
      const bestFile = await resolveBestArchivePdfFile(item.identifier);
      if (!bestFile) continue;
      verified.push({
        ...item,
        pdfUrl: buildIaPdfStreamUrl(item.identifier, bestFile, item.title),
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, candidates.length)) }, () => worker()));
  return verified.slice(0, maxDesired);
}

interface AiCurationPlan {
  aiCurated: boolean;
  aiDigest: string;
  disciplineQueries: Partial<Record<DisciplineId, { theme: string; arQuery: string; zhQuery: string }>>;
  exhibitionNotes: Partial<Record<ExhibitionId, { note: string }>>;
}

async function generateDailyAiCurationPlan(dateKey: string): Promise<AiCurationPlan> {
  const daySeed = getDaySeed(dateKey);
  const fallback: AiCurationPlan = {
    aiCurated: false,
    aiDigest: `世界图书馆今日（${dateKey}）以中文典籍与原版 PDF 为核心主体（80%+ 中文书目，少量阿/英精选）完成每日轮换，8 大学科均配备 50+ 部真实封面直读典籍。`,
    disciplineQueries: {},
    exhibitionNotes: {},
  };

  try {
    const prompt = [
      `今天日期是 ${dateKey}（轮换种子 ${daySeed % 997}）。你是世界数字图书馆的首席 AI 编目与策展专家。`,
      `本馆以“汉语（zh）原版 PDF 与中华/世界中文典籍”为绝对主体（约 80% 以上），搭配少量阿拉伯语（ar）与极少英语书（en）。`,
      `请为 8 个学科（literature, history, philosophy, science, religion, islamic_studies, education, computer_science）和 4 个特藏展厅（exhibition_civilizations, exhibition_arabic_silkroad, exhibition_science_frontier, exhibition_world_aesthetics）生成今日主题名与简短汉语/阿语关键词。`,
      `严格输出合法 JSON（不要 markdown 代码块），格式：`,
      `{"aiDigest":"一句话说明今日以中文书目为主体的每日轮换亮点","disciplines":{"literature":{"theme":"中文今日主题","zhQuery":"2个中文关键词用OR连接","arQuery":"1-2个阿拉伯语关键词用OR连接"},...},"exhibitions":{"exhibition_civilizations":{"note":"中文策展导语"},...}}`,
    ].join('\n');

    const res = await Promise.race([
      runUnifiedAiTurn({
        prompt,
        systemInstruction: `Return strict JSON only. No markdown fences. ${CONFIDENTIALITY_LOCK_PROMPT_EN}`,
        maxTokens: 1100,
        speed: 'fast',
        mode: 'library-fast',
        subjectKey: 'system:daily-library-curator',
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500)),
    ]);

    if (!res || !res.success || !res.content) return fallback;
    const raw = res.content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return fallback;
    // 保密锁（2026-12-01）：策展 JSON 字段交付前深层清洗
    const parsed = scrubStructuredStrings(JSON.parse(match[0]));

    const disciplineQueries: AiCurationPlan['disciplineQueries'] = {};
    if (parsed?.disciplines && typeof parsed.disciplines === 'object') {
      for (const spec of DISCIPLINE_SPECS) {
        const entry = parsed.disciplines[spec.id];
        if (entry && typeof entry === 'object') {
          disciplineQueries[spec.id] = {
            theme: String(entry.theme || '').trim().slice(0, 60),
            arQuery: String(entry.arQuery || '').trim().slice(0, 50),
            zhQuery: String(entry.zhQuery || '').trim().slice(0, 50),
          };
        }
      }
    }

    const exhibitionNotes: AiCurationPlan['exhibitionNotes'] = {};
    if (parsed?.exhibitions && typeof parsed.exhibitions === 'object') {
      for (const spec of EXHIBITION_SPECS) {
        const entry = parsed.exhibitions[spec.id];
        if (entry && typeof entry === 'object') {
          exhibitionNotes[spec.id] = {
            note: String(entry.note || '').trim().slice(0, 160),
          };
        }
      }
    }

    return {
      aiCurated: true,
      aiDigest: String(parsed?.aiDigest || fallback.aiDigest).trim().slice(0, 180),
      disciplineQueries,
      exhibitionNotes,
    };
  } catch {
    return fallback;
  }
}

async function curateSingleDiscipline(
  spec: DisciplineSpec,
  dateKey: string,
  daySeed: number,
  aiPlan: AiCurationPlan,
  storeBooks: Book[],
  usedAcrossDisciplines?: Set<string>,
  specIndex = 0
): Promise<DailyDisciplineCatalog> {
  const aiEntry = aiPlan.disciplineQueries[spec.id];
  const dailyTheme =
    (aiEntry?.theme && aiEntry.theme.length >= 4 ? aiEntry.theme : '') ||
    spec.defaultThemes[daySeed % spec.defaultThemes.length];

  const iaSortModes = ['downloads desc', 'week desc', 'avg_rating desc', 'month desc'];
  const sortMode = iaSortModes[daySeed % iaSortModes.length];
  const zhPage = (daySeed % 2) + 1;
  const arPage = (daySeed % 2) + 1;

  const arPrimary = aiEntry?.arQuery && /[\u0600-\u06FF]/.test(aiEntry.arQuery)
    ? `title:(${aiEntry.arQuery})`
    : spec.arQueries[daySeed % spec.arQueries.length];

  const zhPrimary = aiEntry?.zhQuery && /[\u4e00-\u9fff]/.test(aiEntry.zhQuery)
    ? `title:(${aiEntry.zhQuery})`
    : spec.zhQueries[daySeed % spec.zhQueries.length];
  const zhBackup = spec.zhQueries[(daySeed + 1) % spec.zhQueries.length];
  const zhThird = spec.zhQueries[(daySeed + 2) % spec.zhQueries.length];
  const enPrimary = spec.enQueries[0];

  const targetZhCount = spec.id === 'islamic_studies' ? 38 : 44;
  const targetArCount = spec.id === 'islamic_studies' ? 14 : 6;
  const targetEnCount = spec.id === 'islamic_studies' ? 2 : MAX_ENGLISH_PER_DISCIPLINE;

  // Fetch Chinese-heavy candidates in parallel + small Arabic & English quotas
  const [zhList1, zhList2, zhList3, arList1, enList] = await Promise.all([
    fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${zhPrimary} AND ${PDF_FORMAT_FILTER}`, 55, zhPage, sortMode, spec.id, dateKey, 'zh', dailyTheme),
    fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${zhBackup} AND ${PDF_FORMAT_FILTER}`, 50, 1, 'downloads desc', spec.id, dateKey, 'zh', dailyTheme),
    fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${zhThird} AND ${PDF_FORMAT_FILTER}`, 45, 1, 'avg_rating desc', spec.id, dateKey, 'zh', dailyTheme),
    fetchArchivePdfCandidates(`${AR_LANG_FILTER} AND ${arPrimary} AND ${PDF_FORMAT_FILTER}`, 20, arPage, sortMode, spec.id, dateKey, 'ar', dailyTheme),
    fetchArchivePdfCandidates(`${enPrimary} AND mediatype:(texts)`, 8, 1, 'downloads desc', spec.id, dateKey, 'en', dailyTheme),
  ]);

  const seenKeys = new Set<string>();
  const dedupeFilter = (items: DailyCuratedBookItem[], limit: number, allowCrossRepeat = false): DailyCuratedBookItem[] => {
    const out: DailyCuratedBookItem[] = [];
    for (const item of items) {
      const cover = normalizeCoverUrl(item.coverImage);
      const tKey = dedupeTitleKey(item.title);
      if (!cover || !tKey || seenKeys.has(tKey) || seenKeys.has(item.id)) continue;
      if (!allowCrossRepeat && usedAcrossDisciplines && (usedAcrossDisciplines.has(tKey) || usedAcrossDisciplines.has(item.id))) {
        continue;
      }
      seenKeys.add(tKey);
      seenKeys.add(item.id);
      out.push({ ...item, coverImage: cover });
      if (out.length >= limit) break;
    }
    return out;
  };

  // Verify real .pdf files exist on Archive.org sequentially per pool with polite concurrency (prevents Archive.org 429)
  const rawZhPool = dedupeFilter([...zhList1, ...zhList2, ...zhList3], 68);
  const rawArPool = dedupeFilter(arList1, 18);
  const rawEnPool = dedupeFilter(enList, targetEnCount + 2);

  const verifiedZh = await verifyItemsHaveRealPdf(rawZhPool, targetZhCount, 6);
  const verifiedAr = await verifyItemsHaveRealPdf(rawArPool, targetArCount, 4);
  const verifiedEn = await verifyItemsHaveRealPdf(rawEnPool, targetEnCount, 3);

  const collected: DailyCuratedBookItem[] = [];
  const finalSeen = new Set<string>();
  const pushFinal = (item: DailyCuratedBookItem) => {
    const tKey = dedupeTitleKey(item.title);
    if (!tKey || finalSeen.has(tKey) || finalSeen.has(item.id)) return;
    finalSeen.add(tKey);
    finalSeen.add(item.id);
    usedAcrossDisciplines?.add(tKey);
    usedAcrossDisciplines?.add(item.id);
    collected.push(item);
  };

  // Local store classics: Chinese first, strict cap of at most 1 English store book per discipline
  const matchingStoreBooks = storeBooks
    .filter((b) => b.category === spec.id && normalizeCoverUrl(b.coverImage))
    .sort((a, b) => {
      const aZh = (a.language || '').startsWith('zh') || /[\u4e00-\u9fff]/.test(a.title) ? 0 : 1;
      const bZh = (b.language || '').startsWith('zh') || /[\u4e00-\u9fff]/.test(b.title) ? 0 : 1;
      return aZh - bZh;
    });

  let storeEnCount = 0;
  for (const b of matchingStoreBooks) {
    const cover = normalizeCoverUrl(b.coverImage);
    if (!cover) continue;
    const isEn = (b.language || '').toLowerCase().startsWith('en') && !/[\u4e00-\u9fff\u0600-\u06FF]/.test(b.title);
    if (isEn) {
      if (storeEnCount >= 1) continue;
      storeEnCount++;
    }
    pushFinal({
      id: b.id,
      title: b.title,
      author: b.author || '馆藏作者',
      category: spec.id,
      language: b.language || 'zh',
      year: b.year,
      coverImage: cover,
      description: String(b.description || '').slice(0, 180),
      source: b.source || '世界图书馆典藏',
      sourceUrl: b.sourceUrl || '',
      pdfUrl: b.formatType === 'pdf' && b.externalReadUrl
        ? b.externalReadUrl
        : `/api/library/books/${encodeURIComponent(b.id)}/pdf`,
      epubUrl: b.epubUrl,
      dailyThemeTag: dailyTheme,
      dailyDateKey: dateKey,
    });
  }

  // Place Chinese verified books first, followed by Arabic, and tiny English quota
  for (const zh of verifiedZh) {
    if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE - 4) break;
    pushFinal(zh);
  }
  for (const ar of verifiedAr) {
    if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE - 2) break;
    pushFinal(ar);
  }
  const maxAllowedEn = Math.max(0, targetEnCount - storeEnCount);
  let enAdded = 0;
  for (const en of verifiedEn) {
    if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE || enAdded >= maxAllowedEn) break;
    pushFinal(en);
    enAdded++;
  }

  // Safety top-up using broad Chinese Archive PDF pool (760,293 items) with distinct page per discipline
  if (collected.length < MIN_BOOKS_PER_DISCIPLINE) {
    const broadZhPage = ((daySeed + specIndex * 3) % 25) + 1;
    const [broadZh, broadAr] = await Promise.all([
      fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${PDF_FORMAT_FILTER}`, 75, broadZhPage, 'downloads desc', spec.id, dateKey, 'zh', dailyTheme),
      fetchArchivePdfCandidates(`${AR_LANG_FILTER} AND ${PDF_FORMAT_FILTER}`, 15, ((arPage + specIndex) % 8) + 1, 'downloads desc', spec.id, dateKey, 'ar', dailyTheme),
    ]);
    const freshExtra = dedupeFilter([...broadZh, ...broadAr], 65, false);
    const deficit = Math.max(0, MIN_BOOKS_PER_DISCIPLINE - collected.length + 6 - freshExtra.length);
    const crossFallback = deficit > 0
      ? dedupeFilter([...broadZh, ...zhList1, ...zhList2, ...broadAr], deficit + 8, true)
      : [];
    const extraPool = [...freshExtra, ...crossFallback];
    const verifiedExtra = await verifyItemsHaveRealPdf(extraPool, MIN_BOOKS_PER_DISCIPLINE - collected.length + 6, 8);
    for (const item of verifiedExtra) {
      pushFinal(item);
      if (collected.length >= TARGET_BOOKS_PER_DISCIPLINE) break;
    }
  }

  const finalBooks = collected.slice(0, Math.max(TARGET_BOOKS_PER_DISCIPLINE, MIN_BOOKS_PER_DISCIPLINE));
  return {
    category: spec.id,
    label: spec.label,
    dailyTheme,
    count: finalBooks.length,
    books: finalBooks,
  };
}

async function curateSingleExhibition(
  spec: ExhibitionSpec,
  dateKey: string,
  daySeed: number,
  aiPlan: AiCurationPlan,
  usedAcrossExhibitions: Set<string>,
  exIndex = 0
): Promise<DailyExhibitionCatalog> {
  const aiEntry = aiPlan.exhibitionNotes[spec.id];
  const curatorialNote =
    (aiEntry?.note && aiEntry.note.length >= 10 ? aiEntry.note : '') || spec.defaultNote;

  const pageOffset = (daySeed % 2) + 1;
  const sortMode = daySeed % 2 === 0 ? 'downloads desc' : 'avg_rating desc';

  const targetZh = spec.id === 'exhibition_arabic_silkroad' ? 17 : 20;
  const targetAr = spec.id === 'exhibition_arabic_silkroad' ? 5 : 2;
  const targetEn = MAX_ENGLISH_PER_EXHIBITION;

  const [zhRaw, zhBroad, arRaw, enRaw] = await Promise.all([
    fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${spec.zhQuery} AND ${PDF_FORMAT_FILTER}`, 48, pageOffset, sortMode, spec.category, dateKey, 'zh', spec.title),
    fetchArchivePdfCandidates(`${ZH_LANG_FILTER} AND ${PDF_FORMAT_FILTER}`, 40, ((daySeed + exIndex * 5) % 20) + 1, 'downloads desc', spec.category, dateKey, 'zh', spec.title),
    fetchArchivePdfCandidates(`${AR_LANG_FILTER} AND ${spec.arQuery} AND ${PDF_FORMAT_FILTER}`, 16, 1, sortMode, spec.category, dateKey, 'ar', spec.title),
    fetchArchivePdfCandidates(`${spec.enQuery} AND mediatype:(texts)`, 6, 1, 'downloads desc', spec.category, dateKey, 'en', spec.title),
  ]);

  const pickUnused = (list: DailyCuratedBookItem[], cap: number) => {
    const res: DailyCuratedBookItem[] = [];
    const localSeen = new Set<string>();
    for (const item of list) {
      const cover = normalizeCoverUrl(item.coverImage);
      const tKey = dedupeTitleKey(item.title);
      if (!cover || !tKey || localSeen.has(tKey) || usedAcrossExhibitions.has(tKey) || usedAcrossExhibitions.has(item.id)) continue;
      localSeen.add(tKey);
      res.push({ ...item, coverImage: cover });
      if (res.length >= cap) break;
    }
    return res;
  };

  const verZh = await verifyItemsHaveRealPdf(pickUnused([...zhRaw, ...zhBroad], 38), targetZh, 6);
  const verAr = await verifyItemsHaveRealPdf(pickUnused(arRaw, 12), targetAr, 4);
  const verEn = await verifyItemsHaveRealPdf(pickUnused(enRaw, targetEn + 2), targetEn, 3);

  const books: DailyCuratedBookItem[] = [];
  const pushHallBook = (item: DailyCuratedBookItem) => {
    const tKey = dedupeTitleKey(item.title);
    if (!tKey || usedAcrossExhibitions.has(tKey) || usedAcrossExhibitions.has(item.id)) return false;
    usedAcrossExhibitions.add(tKey);
    usedAcrossExhibitions.add(item.id);
    books.push(item);
    return true;
  };

  // Lead with Chinese exhibitions (~80%), then Arabic and tiny English selection
  for (const zh of verZh) {
    if (books.length >= TARGET_BOOKS_PER_EXHIBITION - (verAr.length > 0 ? 3 : 0)) break;
    pushHallBook(zh);
  }
  for (const ar of verAr) {
    if (books.length >= TARGET_BOOKS_PER_EXHIBITION - 1) break;
    pushHallBook(ar);
  }
  for (const en of verEn) {
    if (books.length >= TARGET_BOOKS_PER_EXHIBITION) break;
    pushHallBook(en);
  }
  for (const zh of verZh) {
    if (books.length >= TARGET_BOOKS_PER_EXHIBITION) break;
    pushHallBook(zh);
  }

  return {
    id: spec.id,
    title: spec.title,
    subtitle: spec.subtitle,
    curatorialNote,
    bannerKey: spec.bannerKey,
    dailyDateKey: dateKey,
    count: books.length,
    books,
  };
}

let inMemoryCatalog: DailyLibraryCatalogSnapshot | null = null;
let activeRefreshPromise: Promise<DailyLibraryCatalogSnapshot> | null = null;

function isSnapshotComplete(snap: DailyLibraryCatalogSnapshot | null): boolean {
  if (!snap || snap.version !== CATALOG_VERSION) return false;
  for (const spec of DISCIPLINE_SPECS) {
    const d = snap.disciplines?.[spec.id];
    if (!d || !Array.isArray(d.books) || d.books.length < MIN_BOOKS_PER_DISCIPLINE) return false;
    if (d.books.some((b) => !b.pdfUrl)) return false;
  }
  for (const spec of EXHIBITION_SPECS) {
    const e = snap.exhibitions?.[spec.id];
    if (!e || !Array.isArray(e.books) || e.books.length < 12) return false;
    if (e.books.some((b) => !b.pdfUrl)) return false;
  }
  return true;
}

export function loadDailyLibraryCatalogFromDisk(): DailyLibraryCatalogSnapshot | null {
  if (inMemoryCatalog && inMemoryCatalog.version === CATALOG_VERSION) return inMemoryCatalog;
  try {
    if (!fs.existsSync(DAILY_CATALOG_PATH)) return null;
    const raw = fs.readFileSync(DAILY_CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as DailyLibraryCatalogSnapshot;
    if (parsed && parsed.version === CATALOG_VERSION && parsed.disciplines && parsed.exhibitions) {
      inMemoryCatalog = parsed;
      return parsed;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

export function loadAnyDailyLibraryCatalogFromDisk(): DailyLibraryCatalogSnapshot | null {
  if (inMemoryCatalog && inMemoryCatalog.disciplines && inMemoryCatalog.exhibitions) {
    return inMemoryCatalog;
  }
  try {
    if (!fs.existsSync(DAILY_CATALOG_PATH)) return null;
    const raw = fs.readFileSync(DAILY_CATALOG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as DailyLibraryCatalogSnapshot;
    if (parsed && parsed.disciplines && parsed.exhibitions && Object.keys(parsed.disciplines).length > 0) {
      return parsed;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function saveDailyCatalogToDisk(snapshot: DailyLibraryCatalogSnapshot): void {
  try {
    fs.mkdirSync(path.dirname(DAILY_CATALOG_PATH), { recursive: true });
    fs.writeFileSync(DAILY_CATALOG_PATH, JSON.stringify(snapshot, null, 2), 'utf8');
  } catch (err) {
    console.warn('[DailyLibraryCurator] failed to persist snapshot:', err);
  }
}

export async function refreshDailyLibraryCatalog(
  store: { books: Book[]; saveToDisk?: () => void },
  force = false
): Promise<DailyLibraryCatalogSnapshot> {
  const dateKey = getTodayDateKey();
  const existing = loadDailyLibraryCatalogFromDisk();
  if (!force && existing && existing.dateKey === dateKey && isSnapshotComplete(existing)) {
    return existing;
  }

  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    try {
      const effectiveDateKey = force ? `${dateKey}#r${Date.now().toString(36)}` : dateKey;
      const daySeed = getDaySeed(effectiveDateKey);
      const aiPlan = await generateDailyAiCurationPlan(dateKey);

      const disciplines = {} as Record<DisciplineId, DailyDisciplineCatalog>;
      const usedAcrossDisciplines = new Set<string>();
      for (let i = 0; i < DISCIPLINE_SPECS.length; i += 2) {
        if (i > 0) await new Promise((r) => setTimeout(r, 300));
        const pair = DISCIPLINE_SPECS.slice(i, i + 2);
        const results = await Promise.all(
          pair.map((spec, offset) =>
            curateSingleDiscipline(spec, dateKey, daySeed, aiPlan, store.books, usedAcrossDisciplines, i + offset)
          )
        );
        for (const r of results) {
          disciplines[r.category] = r;
        }
      }

      const exhibitions = {} as Record<ExhibitionId, DailyExhibitionCatalog>;
      const usedAcrossExhibitions = new Set<string>();
      for (let exIdx = 0; exIdx < EXHIBITION_SPECS.length; exIdx++) {
        if (exIdx > 0) await new Promise((r) => setTimeout(r, 250));
        const spec = EXHIBITION_SPECS[exIdx];
        const exCatalog = await curateSingleExhibition(
          spec,
          dateKey,
          daySeed,
          aiPlan,
          usedAcrossExhibitions,
          exIdx
        );
        exhibitions[exCatalog.id] = exCatalog;
      }

      const snapshot: DailyLibraryCatalogSnapshot = {
        version: CATALOG_VERSION,
        dateKey,
        generatedAt: new Date().toISOString(),
        aiCurated: aiPlan.aiCurated,
        aiDigest: aiPlan.aiDigest,
        disciplines,
        exhibitions,
      };
      inMemoryCatalog = snapshot;
      saveDailyCatalogToDisk(snapshot);
      const countsSummary = DISCIPLINE_SPECS.map((s) => `${s.id}:${disciplines[s.id]?.books.length || 0}`).join(', ');
      console.log(`[DailyLibraryCurator] Rotated ZH-first PDF catalog (${dateKey}, ai=${aiPlan.aiCurated}): ${countsSummary}`);
      return snapshot;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

// ---------------------------------------------------------------------------
// Real Cover Lookup & Store Cover Enrichment
// ---------------------------------------------------------------------------
const coverLookupCache = new Map<string, string>();

const CLASSICAL_COVER_QUERY_ALIASES: Array<[RegExp, string]> = [
  [/孙子兵法|art of war/i, 'Art of War Sun Tzu'],
  [/庄子|zhuangzi|chuang tzu/i, 'Zhuangzi'],
  [/历史绪论|المقدمة|muqaddimah/i, 'Muqaddimah Ibn Khaldun'],
  [/道德经|tao te ching/i, 'Tao Te Ching'],
  [/论语|analects/i, 'Analects Confucius'],
  [/史记|grand historian/i, 'Records of the Grand Historian'],
  [/物种起源|origin of species/i, 'On the Origin of Species'],
  [/理想国|republic/i, 'Republic Plato'],
  [/沉思录|meditations/i, 'Meditations Marcus Aurelius'],
  [/唐诗三百首/i, 'Three Hundred Tang Poems'],
  [/千家诗/i, '千家詩'],
  [/宋词三百首/i, '宋词'],
  [/声律启蒙/i, '聲律'],
  [/增广贤文/i, '增廣'],
  [/茶经/i, 'Classic of Tea'],
  [/三字经/i, 'Three Character Classic'],
  [/弟子规/i, '弟子規'],
  [/千字文/i, 'Thousand Character Classic'],
  [/百家姓/i, 'Hundred Family Surnames'],
  [/朱子治家格言|朱子家训/i, 'Chinese Proverbs Confucian'],
];

export async function resolveRealBookCoverUrl(title: string, author?: string): Promise<string> {
  if (true as boolean) return ''; // 2026-12-14 定版：封面补全不再查 Internet Archive / Open Library
  const cleanTitle = String(title || '')
    .replace(/[《》「」『』]/g, '')
    .split(/[·|｜]/)[0]
    .trim();
  if (!cleanTitle) return '';
  const cacheKey = `${cleanTitle.toLowerCase()}::${String(author || '').toLowerCase()}`;
  if (coverLookupCache.has(cacheKey)) {
    return coverLookupCache.get(cacheKey) || '';
  }

  const parts = String(title || '').split(/[·|｜]/).map((s) => s.trim()).filter(Boolean);
  const latinPart = parts.find((p) => /[a-zA-Z]{3,}/.test(p));
  const aliasMatch = CLASSICAL_COVER_QUERY_ALIASES.find(([re]) => re.test(title));
  const candidateTitles = Array.from(
    new Set([aliasMatch?.[1], latinPart, cleanTitle].filter((x): x is string => Boolean(x && x.trim())))
  );
  const cleanAuthor = String(author || '').split(/[·|｜,]/)[0].trim();

  const tryInternetArchive = async (qStr: string): Promise<string> => {
    try {
      const iaRes = await fetch(
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qStr)}&fl[]=identifier&sort[]=downloads+desc&rows=3&output=json`,
        { headers: { 'User-Agent': 'EarthOne/1.0' }, signal: AbortSignal.timeout(5000) }
      );
      if (iaRes.ok) {
        const iaJson: any = await iaRes.json();
        const firstId = iaJson?.response?.docs?.[0]?.identifier;
        if (firstId) {
          return `https://archive.org/services/img/${encodeURIComponent(String(firstId))}`;
        }
      }
    } catch {}
    return '';
  };

  for (const qt of candidateTitles) {
    if (cleanAuthor && /[a-zA-Z]{3,}/.test(cleanAuthor)) {
      const hitWithAuthor = await tryInternetArchive(`title:(${qt}) AND creator:(${cleanAuthor}) AND mediatype:(texts)`);
      if (hitWithAuthor) {
        setBoundedCache(coverLookupCache, cacheKey, hitWithAuthor, COVER_LOOKUP_CACHE_MAX);
        return hitWithAuthor;
      }
    }
    const hitTitleField = await tryInternetArchive(`title:(${qt}) AND mediatype:(texts)`);
    if (hitTitleField) {
      setBoundedCache(coverLookupCache, cacheKey, hitTitleField, COVER_LOOKUP_CACHE_MAX);
      return hitTitleField;
    }
  }

  for (const qt of candidateTitles) {
    try {
      const olUrl = `https://openlibrary.org/search.json?title=${encodeURIComponent(qt)}&limit=3&fields=cover_i,ia`;
      const olRes = await fetch(olUrl, {
        headers: { 'User-Agent': 'EarthOne/1.0' },
        signal: AbortSignal.timeout(5000),
      });
      if (olRes.ok) {
        const olJson: any = await olRes.json();
        const docs: any[] = Array.isArray(olJson?.docs) ? olJson.docs : [];
        for (const d of docs) {
          if (d?.cover_i) {
            const url = `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg?default=false`;
            setBoundedCache(coverLookupCache, cacheKey, url, COVER_LOOKUP_CACHE_MAX);
            return url;
          }
          if (Array.isArray(d?.ia) && d.ia[0]) {
            const url = `https://archive.org/services/img/${encodeURIComponent(String(d.ia[0]))}`;
            setBoundedCache(coverLookupCache, cacheKey, url, COVER_LOOKUP_CACHE_MAX);
            return url;
          }
        }
      }
    } catch {}
  }

  setBoundedCache(coverLookupCache, cacheKey, '', COVER_LOOKUP_CACHE_MAX);
  return '';
}

export async function enrichBooksWithRealCovers<
  T extends { title: string; author?: string; coverImage?: string }
>(items: T[], maxLookups = 8): Promise<T[]> {
  let remaining = maxLookups;
  const tasks = items.map(async (item) => {
    const existing = normalizeCoverUrl(item.coverImage);
    if (existing) {
      return existing === item.coverImage ? item : { ...item, coverImage: existing };
    }
    if (remaining <= 0) return item;
    remaining -= 1;
    const found = await resolveRealBookCoverUrl(item.title, item.author);
    return found ? { ...item, coverImage: found } : item;
  });
  return Promise.all(tasks);
}

export async function enrichMissingStoreBookCovers(store: {
  books: Book[];
  saveToDisk?: () => void;
}): Promise<number> {
  let updated = 0;
  const targets = store.books.filter((book) => !normalizeCoverUrl(book.coverImage));
  for (const book of targets) {
    const found = await resolveRealBookCoverUrl(book.title, book.author);
    if (found) {
      book.coverImage = found;
      updated += 1;
    }
  }
  if (updated > 0) {
    store.saveToDisk?.();
    console.log(`[DailyLibraryCurator] Enriched ${updated} store books with real covers.`);
  }
  return updated;
}

export function startDailyLibraryCuratorDaemon(store: {
  books: Book[];
  saveToDisk?: () => void;
}): void {
  const bootRun = async () => {
    try {
      await enrichMissingStoreBookCovers(store);
    } catch (err) {
      console.warn('[DailyLibraryCurator] store cover enrichment warning:', err);
    }
    try {
      await refreshDailyLibraryCatalog(store, false);
    } catch (err) {
      console.warn('[DailyLibraryCurator] initial daily rotation warning:', err);
    }
  };
  void bootRun();

  const timer = setInterval(() => {
    const snap = loadDailyLibraryCatalogFromDisk();
    if (!snap || snap.dateKey !== getTodayDateKey() || !isSnapshotComplete(snap)) {
      void refreshDailyLibraryCatalog(store, false).catch((err) => {
        console.warn('[DailyLibraryCurator] scheduled refresh failed (non-fatal):', err);
      });
    }
  }, 30 * 60 * 1000);
  timer.unref?.();
}

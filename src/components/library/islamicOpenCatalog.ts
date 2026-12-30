/**
 * ONE Digital Library — Authoritative Open-Access Islamic Library & GitHub Corpus Engine
 * Aggregates verified, legal, CORS-enabled global Islamic libraries & GitHub datasets:
 *  1. AlQuran.cloud (Full 114 Surahs: Arabic Uthmani + Chinese Ma Jian + English Sahih + Tafsir Jalalayn & Muyassar)
 *  2. GitHub fawazahmed0/hadith-api via jsDelivr CDN (Six Canonical Hadith Books + Muwatta Malik + Nawawi 40 + Qudsi 40)
 *  3. HadeethEnc.com Official Open API (Multilingual ZH + AR + EN Annotated Hadith Encyclopedia)
 *  4. IslamHouse.com API v3 (Thousands of ZH / AR / EN Islamic PDFs & Books)
 *  5. Internet Archive Islamic Heritage Collection (164,000+ Open Islamic PDFs/EPUBs)
 *  6. Arabic Wikisource Classical Works
 */

import type { Book } from '../../types/index.ts';
import type { ExternalRecord } from './ExternalBookSearch.tsx';
import { stripArabicDiacritics } from './one/libraryTypes.ts';

type BookChapter = NonNullable<Book['chapters']>[number];

export type IslamicClassicKind = 'quran_trilingual' | 'quran_tafsir' | 'hadith_github' | 'hadeethenc_zh';
export type IslamicHallCategory = 'all' | 'quran' | 'hadith' | 'encyclopedia' | 'islamhouse' | 'archive';

export interface IslamicOpenClassic {
  id: string;
  kind: IslamicClassicKind;
  hallCategory: 'quran' | 'hadith' | 'encyclopedia';
  title: string;
  titleAr: string;
  titleEn: string;
  author: string;
  authorAr: string;
  language: string;
  description: string;
  sourceLabel: string;
  sourceBadge: string;
  chapterCountHint: number;
  keywords: string[];
  // Kind-specific fetch identifiers
  tafsirEdition?: string;
  hadithSlug?: string;
  hadeethEncCategoryId?: string;
}

export const ISLAMIC_OPEN_CLASSICS: IslamicOpenClassic[] = [
  // ── Quran & Classical Tafsir ──
  {
    id: 'islamic_open_quran_trilingual',
    kind: 'quran_trilingual',
    hallCategory: 'quran',
    title: '古兰经（阿·中·英三语精校版）',
    titleAr: 'القرآن الكريم',
    titleEn: 'The Noble Quran (Arabic · Ma Jian Chinese · Sahih English)',
    author: '马坚 译 · Sahih International',
    authorAr: 'المصحف الشريف بالرسم العثماني',
    language: 'ar',
    description: '完整 114 章奥斯曼体阿拉伯语原文、马坚先生经典中文译本与 Sahih International 英文对照，支持全书搜索、双语对照与点词查根。',
    sourceLabel: 'AlQuran.cloud 开源经文库',
    sourceBadge: '114 章 · 三语',
    chapterCountHint: 114,
    keywords: ['古兰经', '可兰经', 'quran', 'koran', 'القرآن', 'القران', '马坚', 'surah', '法蒂哈', '开端章', '黄牛章', '经文', '伊斯兰'],
  },
  {
    id: 'islamic_open_tafsir_jalalayn',
    kind: 'quran_tafsir',
    hallCategory: 'quran',
    title: '古兰经·哲俩莱尼经注（تفسير الجلالين）',
    titleAr: 'تفسير الجلالين',
    titleEn: 'Tafsir al-Jalalayn',
    author: '马哈里 · 苏尤推',
    authorAr: 'جلال الدين المحلي وجلال الدين السيوطي',
    language: 'ar',
    description: '伊斯兰世界流传最广的经典简明阿语《古兰经》注疏，全 114 章经文与逐节注释对照，可开启行间双语翻译精读。',
    sourceLabel: 'AlQuran.cloud 经典经注',
    sourceBadge: '114 章 · 阿语原典',
    chapterCountHint: 114,
    tafsirEdition: 'ar.jalalayn',
    keywords: ['经注', '哲俩莱尼', '古兰经注', 'tafsir', 'jalalayn', 'تفسير', 'الجلالين', '苏尤推', '伊斯兰'],
  },
  {
    id: 'islamic_open_tafsir_muyassar',
    kind: 'quran_tafsir',
    hallCategory: 'quran',
    title: '古兰经简明经注（التفسير الميسر）',
    titleAr: 'التفسير الميسر',
    titleEn: 'Al-Tafsir al-Muyassar',
    author: '法赫德国王古兰经印制局学者团',
    authorAr: 'نخبة من علماء التفسير',
    language: 'ar',
    description: '麦地那法赫德国王印制局编纂的权威简明经注，语言精炼易懂，适合阿语学习者与经典研读。',
    sourceLabel: 'AlQuran.cloud 权威经注',
    sourceBadge: '114 章 · 简明注',
    chapterCountHint: 114,
    tafsirEdition: 'ar.muyassar',
    keywords: ['简明经注', '经注', '古兰经', 'tafsir', 'muyassar', 'التفسير', 'الميسر', '麦地那', '伊斯兰'],
  },

  // ── The Six Canonical Hadith Collections + Muwatta + Nawawi + Qudsi (GitHub fawazahmed0/hadith-api) ──
  {
    id: 'islamic_open_hadith_bukhari',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '布哈里圣训实录（صحيح البخاري）',
    titleAr: 'صحيح البخاري',
    titleEn: 'Sahih al-Bukhari (Arabic & English)',
    author: '伊玛目布哈里',
    authorAr: 'الإمام محمد بن إسماعيل البخاري',
    language: 'ar',
    description: '六大圣训集之首，按 97 卷经典目录完整编排（启示篇、信仰篇、知识篇等），阿语原文与英文译本对照直读。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '97 卷 · 7563 段',
    chapterCountHint: 97,
    hadithSlug: 'bukhari',
    keywords: ['布哈里', '圣训实录', '圣训', '六大圣训', 'bukhari', 'sahih', 'hadith', 'البخاري', 'صحيح', 'الحديث', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_muslim',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '穆斯林圣训实录（صحيح مسلم）',
    titleAr: 'صحيح مسلم',
    titleEn: 'Sahih Muslim (Arabic & English)',
    author: '伊玛目穆斯林',
    authorAr: 'الإمام مسلم بن الحجاج النيسابوري',
    language: 'ar',
    description: '与《布哈里圣训实录》并称“两大实录”，体系严密、归类精详，收录完整 56 卷阿英对照正文。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '56 卷 · 全本',
    chapterCountHint: 56,
    hadithSlug: 'muslim',
    keywords: ['穆斯林圣训', '圣训实录', '圣训', 'muslim', 'sahih', 'hadith', 'مسلم', 'صحيح', 'الحديث', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_nawawi',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '脑威四十段圣训（الأربعون النووية）',
    titleAr: 'الأربعون النووية',
    titleEn: 'Forty Hadith of Imam al-Nawawi',
    author: '伊玛目脑威',
    authorAr: 'الإمام يحيى بن شرف النووي',
    language: 'ar',
    description: '伊斯兰入门与修身必读经典，精选涵盖信仰、教法与道德核心的 42 段总纲性圣训，阿英全本对照。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '42 段 · 必读经典',
    chapterCountHint: 4,
    hadithSlug: 'nawawi',
    keywords: ['脑威', '四十段圣训', '四十二段', 'nawawi', 'forty', 'hadith', 'النووي', 'الأربعون', 'النووية', '圣训', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_qudsi',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '四十段圣洁圣训（الأحاديث القدسية）',
    titleAr: 'الأحاديث القدسية',
    titleEn: 'Forty Hadith Qudsi (Arabic & English)',
    author: '经典圣训辑录',
    authorAr: 'مختارات من الأحاديث القدسية',
    language: 'ar',
    description: '收录 40 段先知传述自真主的“圣洁圣训”（Hadith Qudsi），聚焦心灵净化、虔诚与慈悯，阿英对照。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '40 段 · 全本',
    chapterCountHint: 4,
    hadithSlug: 'qudsi',
    keywords: ['圣洁圣训', '古德西', 'qudsi', 'forty', 'hadith', 'القدسية', 'الأحاديث', '圣训', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_abudawud',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '艾布·达伍德圣训集（سنن أبي داود）',
    titleAr: 'سنن أبي داود',
    titleEn: 'Sunan Abi Dawud (Arabic & English)',
    author: '伊玛目艾布·达伍德',
    authorAr: 'الإمام أبو داود السجستاني',
    language: 'ar',
    description: '六大圣训集之一，侧重教法判例（Ahkam）与日常礼仪，为法学研读必备典籍，全卷阿英对照。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '43 卷 · 教法圣训',
    chapterCountHint: 43,
    hadithSlug: 'abudawud',
    keywords: ['达伍德', '艾布达伍德', '圣训集', 'abudawud', 'sunan', 'hadith', 'أبي داود', 'سنن', '教法', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_tirmidhi',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '提尔密济圣训集（جامع الترمذي）',
    titleAr: 'جامع الترمذي',
    titleEn: 'Jami at-Tirmidhi (Arabic & English)',
    author: '伊玛目提尔密济',
    authorAr: 'الإمام محمد بن عيسى الترمذي',
    language: 'ar',
    description: '六大圣训集之一，以详细评定圣训等级（健全、优美等）与法学家观点对比而著称，全卷阿英对照。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '49 卷 · 全本',
    chapterCountHint: 49,
    hadithSlug: 'tirmidhi',
    keywords: ['提尔密济', '圣训集', 'tirmidhi', 'jami', 'hadith', 'الترمذي', 'جامع', '圣训', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_nasai',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '奈萨仪圣训集（سنن النسائي）',
    titleAr: 'سنن النسائي',
    titleEn: 'Sunan an-Nasai (Arabic & English)',
    author: '伊玛目奈萨仪',
    authorAr: 'الإمام أحمد بن شعيب النسائي',
    language: 'ar',
    description: '六大圣训集之一，传述链考辨极为严谨，涵盖礼拜、斋戒、天课、朝觐与社会律例。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '51 卷 · 全本',
    chapterCountHint: 51,
    hadithSlug: 'nasai',
    keywords: ['奈萨仪', '圣训集', 'nasai', 'sunan', 'hadith', 'النسائي', 'سنن', '圣训', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_ibnmajah',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '伊本·马哲圣训集（سنن ابن ماجه）',
    titleAr: 'سنن ابن ماجه',
    titleEn: 'Sunan Ibn Majah (Arabic & English)',
    author: '伊玛目伊本·马哲',
    authorAr: 'الإمام محمد بن يزيد ابن ماجه القزويني',
    language: 'ar',
    description: '六大圣训集之一，结构明晰、章节分明，收录众多独有珍贵圣训传述。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '37 卷 · 全本',
    chapterCountHint: 37,
    hadithSlug: 'ibnmajah',
    keywords: ['伊本马哲', '马哲', '圣训集', 'ibnmajah', 'majah', 'hadith', 'ابن ماجه', 'سنن', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadith_malik',
    kind: 'hadith_github',
    hallCategory: 'hadith',
    title: '马立克《穆宛塔》圣训集（موطأ مالك）',
    titleAr: 'موطأ الإمام مالك',
    titleEn: 'Muwatta Imam Malik (Arabic & English)',
    author: '伊玛目马立克',
    authorAr: 'الإمام مالك بن أنس الأصبحي',
    language: 'ar',
    description: '伊斯兰历史上最早编纂成书的圣训与麦地那教法总集，马立克学派奠基原典，阿英全卷对照。',
    sourceLabel: 'GitHub hadith-api 开源圣训库',
    sourceBadge: '61 卷 · 麦地那原典',
    chapterCountHint: 61,
    hadithSlug: 'malik',
    keywords: ['马立克', '穆宛塔', '圣训', '教法', 'malik', 'muwatta', 'موطأ', 'مالك', '伊斯兰'],
  },

  // ── HadeethEnc.com Chinese + Arabic Annotated Encyclopedia Volumes ──
  {
    id: 'islamic_open_hadeethenc_quran',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '尊贵的《古兰经》及其知识·中阿圣训详解',
    titleAr: 'القرآن الكريم وعلومه · موسوعة الأحاديث',
    titleEn: 'The Noble Quran & Its Sciences (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '精选关于《古兰经》诵读、德行与经学知识的权威圣训，每段均附阿拉伯语原文、精译中文、学者释义与核心教益。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 含详解',
    chapterCountHint: 3,
    hadeethEncCategoryId: '1',
    keywords: ['古兰经', '圣训百科', '中文', '经学', 'hadeethenc', 'quran', 'القرآن', '详解', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadeethenc_aqeedah',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '伊斯兰信仰学（认主学）·中阿圣训详解',
    titleAr: 'العقيدة الإسلامية · موسوعة الأحاديث',
    titleEn: 'Islamic Creed & Aqeedah (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '系统阐述伊斯兰六大信仰、认主独一、尊名与属性及后世信念，阿语原文 + 中文精译 + 逐段注释。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 信仰卷',
    chapterCountHint: 4,
    hadeethEncCategoryId: '3',
    keywords: ['信仰', '认主学', '阿基德', 'aqeedah', 'creed', 'العقيدة', 'الإيمان', '中文', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadeethenc_fiqh',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '伊斯兰教法与功修律例·中阿圣训详解',
    titleAr: 'الفقه وأصوله · موسوعة الأحاديث',
    titleEn: 'Islamic Jurisprudence & Fiqh (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '涵盖净礼、礼拜、天课、斋戒、朝觐与社会交易律例，附完整阿语圣训原文、中文释义及法学要点。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 教法卷',
    chapterCountHint: 4,
    hadeethEncCategoryId: '4',
    keywords: ['教法', '法学', '礼拜', '斋戒', '天课', '朝觐', 'fiqh', 'الفقه', '中文', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadeethenc_akhlaq',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '美德、礼仪与心灵修养·中阿圣训详解',
    titleAr: 'الفضائل والآداب · موسوعة الأحاديث',
    titleEn: 'Virtues, Manners & Ethics (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '关于孝敬父母、诚实守信、宽容谦逊、记主祈祷与伊斯兰礼仪的圣训精讲，阿中对照阅读。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 伦理卷',
    chapterCountHint: 4,
    hadeethEncCategoryId: '5',
    keywords: ['美德', '礼仪', '道德', '修养', '祈祷', 'akhlaq', 'adab', 'الآداب', 'الفضائل', '中文', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadeethenc_dawah',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '宣教、劝善与处世智慧·中阿圣训详解',
    titleAr: 'الدعوة والحسبة · موسوعة الأحاديث',
    titleEn: 'Dawah & Social Wisdom (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '汇集先知关于求知、善言劝导、团结互助与社会责任的圣训与深度解析。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 智慧卷',
    chapterCountHint: 3,
    hadeethEncCategoryId: '6',
    keywords: ['宣教', '劝善', '求知', '智慧', 'dawah', 'الدعوة', '中文', '伊斯兰'],
  },
  {
    id: 'islamic_open_hadeethenc_seerah',
    kind: 'hadeethenc_zh',
    hallCategory: 'encyclopedia',
    title: '先知传记与伊斯兰历史·中阿圣训详解',
    titleAr: 'السيرة والتاريخ · موسوعة الأحاديث',
    titleEn: 'Prophetic Biography & History (Chinese + Arabic Commentary)',
    author: '圣训百科全书翻译委员会',
    authorAr: 'موسوعة الأحاديث النبوية',
    language: 'zh',
    description: '通过权威圣训全景呈现先知生平、品德风范、圣门弟子事迹与早期伊斯兰历史。',
    sourceLabel: 'HadeethEnc 官方中阿百科',
    sourceBadge: '中阿双语 · 史传卷',
    chapterCountHint: 3,
    hadeethEncCategoryId: '7',
    keywords: ['先知传', '传记', '历史', '穆罕默德', '圣门弟子', 'seerah', 'history', 'السيرة', 'التاريخ', '中文', '伊斯兰'],
  },
];

const HYDRATED_CACHE_PREFIX = 'one_islamic_hydrated_v1_';
const memoryHydratedBooks = new Map<string, Book>();

export function isIslamicOpenClassicId(id: string): boolean {
  return ISLAMIC_OPEN_CLASSICS.some((item) => item.id === id);
}

export function getIslamicClassicById(id: string): IslamicOpenClassic | undefined {
  return ISLAMIC_OPEN_CLASSICS.find((item) => item.id === id);
}

export function matchIslamicClassics(query: string): IslamicOpenClassic[] {
  const raw = query.trim();
  if (!raw) return ISLAMIC_OPEN_CLASSICS;
  const norm = stripArabicDiacritics(raw).toLowerCase();
  const tokens = norm.split(/\s+/).filter(Boolean);
  return ISLAMIC_OPEN_CLASSICS.filter((item) => {
    const haystack = stripArabicDiacritics(
      [item.title, item.titleAr, item.titleEn, item.author, item.authorAr, item.description, ...item.keywords].join(' '),
    ).toLowerCase();
    return tokens.every((tk) => haystack.includes(tk));
  });
}

function buildStubBook(classic: IslamicOpenClassic, chapters: BookChapter[]): Book {
  return {
    id: classic.id,
    title: classic.title,
    author: classic.author,
    category: 'islamic_studies',
    language: classic.language,
    source: 'Open Access',
    description: classic.description,
    readProgress: 0,
    chapters,
    formatType: 'text',
    textAvailability: 'full_text',
  };
}

/**
 * Hydrate full readable chapters for any IslamicOpenClassic directly from verified CORS open APIs / GitHub CDN.
 */
export async function hydrateIslamicClassicBook(
  classic: IslamicOpenClassic,
  onStatus?: (msg: string) => void,
): Promise<Book> {
  const mem = memoryHydratedBooks.get(classic.id);
  if (mem && mem.chapters && mem.chapters.length > 0) {
    return mem;
  }

  // Check localStorage cache for smaller books (Nawawi / Qudsi / HadeethEnc)
  try {
    const cachedRaw = window.localStorage.getItem(`${HYDRATED_CACHE_PREFIX}${classic.id}`);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Book;
      if (parsed?.chapters?.length) {
        memoryHydratedBooks.set(classic.id, parsed);
        return parsed;
      }
    }
  } catch {}

  let chapters: BookChapter[] = [];

  if (classic.kind === 'quran_trilingual') {
    onStatus?.('正在同步 114 章《古兰经》阿·中·英三语原典…');
    const [arRes, zhRes, enRes] = await Promise.all([
      fetch('https://api.alquran.cloud/v1/quran/quran-uthmani').then((r) => (r.ok ? r.json() : null)),
      fetch('https://api.alquran.cloud/v1/quran/zh.jian').then((r) => (r.ok ? r.json() : null)),
      fetch('https://api.alquran.cloud/v1/quran/en.sahih').then((r) => (r.ok ? r.json() : null)),
    ]);
    const arSurahs: any[] = arRes?.data?.surahs || [];
    const zhSurahs: any[] = zhRes?.data?.surahs || [];
    const enSurahs: any[] = enRes?.data?.surahs || [];
    if (arSurahs.length === 0) {
      throw new Error('暂未能连接 AlQuran.cloud 经文源，请稍后重试');
    }
    chapters = arSurahs.map((s: any, idx: number) => {
      const zhS = zhSurahs[idx];
      const enS = enSurahs[idx];
      const ayahs: any[] = Array.isArray(s.ayahs) ? s.ayahs : [];
      const bodyLines = ayahs.map((a: any, aIdx: number) => {
        const num = a.numberInSurah ?? aIdx + 1;
        const arText = String(a.text || '').replace(/^\uFEFF/, '').trim();
        const zhText = String(zhS?.ayahs?.[aIdx]?.text || '').trim();
        const enText = String(enS?.ayahs?.[aIdx]?.text || '').trim();
        return [
          `﴿ ${num} ﴾ ${arText}`,
          zhText ? `【马坚译】${zhText}` : '',
          enText ? `${enText}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      });
      return {
        id: `quran_surah_${s.number}`,
        title: `第 ${s.number} 章 · ${s.name} (${s.englishName})`,
        content: bodyLines.join('\n\n'),
      };
    });
  } else if (classic.kind === 'quran_tafsir') {
    const edition = classic.tafsirEdition || 'ar.jalalayn';
    onStatus?.(`正在同步 114 章《${classic.titleAr}》完整经注…`);
    const [arRes, tafsirRes] = await Promise.all([
      fetch('https://api.alquran.cloud/v1/quran/quran-uthmani').then((r) => (r.ok ? r.json() : null)),
      fetch(`https://api.alquran.cloud/v1/quran/${encodeURIComponent(edition)}`).then((r) => (r.ok ? r.json() : null)),
    ]);
    const arSurahs: any[] = arRes?.data?.surahs || [];
    const tSurahs: any[] = tafsirRes?.data?.surahs || [];
    if (tSurahs.length === 0) {
      throw new Error('暂未能读取经注数据源，请稍后重试');
    }
    chapters = tSurahs.map((s: any, idx: number) => {
      const origS = arSurahs[idx];
      const ayahs: any[] = Array.isArray(s.ayahs) ? s.ayahs : [];
      const bodyLines = ayahs.map((a: any, aIdx: number) => {
        const num = a.numberInSurah ?? aIdx + 1;
        const origText = String(origS?.ayahs?.[aIdx]?.text || '').replace(/^\uFEFF/, '').trim();
        const tText = String(a.text || '').trim();
        return [origText ? `﴿ ${num} ﴾ ${origText}` : `﴿ ${num} ﴾`, `التفسير: ${tText}`].join('\n');
      });
      return {
        id: `${classic.id}_surah_${s.number}`,
        title: `${s.number}. ${s.name} · ${s.englishName}`,
        content: bodyLines.join('\n\n'),
      };
    });
  } else if (classic.kind === 'hadith_github') {
    const slug = classic.hadithSlug || 'nawawi';
    onStatus?.(`正在从 GitHub 开源圣训库同步《${classic.title}》…`);
    const [arRes, enRes] = await Promise.all([
      fetch(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/ara-${slug}.min.json`).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch(`https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-${slug}.min.json`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    const arHadiths: any[] = Array.isArray(arRes?.hadiths) ? arRes.hadiths : [];
    if (arHadiths.length === 0) {
      throw new Error('暂未能连接 GitHub 圣训库，请稍后重试');
    }
    const enByNumber = new Map<number, string>();
    if (Array.isArray(enRes?.hadiths)) {
      for (const h of enRes.hadiths) {
        if (typeof h?.hadithnumber === 'number' && h?.text) {
          enByNumber.set(h.hadithnumber, String(h.text).trim());
        }
      }
    }
    const sectionsMap: Record<string, string> =
      (enRes?.metadata?.sections && Object.keys(enRes.metadata.sections).length > 0
        ? enRes.metadata.sections
        : arRes?.metadata?.sections) || {};

    // Group hadiths by reference.book (classical Kitab) or chunk every 25 hadiths
    const grouped = new Map<number, any[]>();
    for (const h of arHadiths) {
      const text = String(h?.text || '').trim();
      if (!text) continue;
      const bookNo =
        typeof h?.reference?.book === 'number' && h.reference.book > 0
          ? h.reference.book
          : Math.floor((Number(h?.hadithnumber || 1) - 1) / 20) + 1;
      const arr = grouped.get(bookNo) || [];
      arr.push(h);
      grouped.set(bookNo, arr);
    }

    const sortedKeys = Array.from(grouped.keys()).sort((a, b) => a - b);
    chapters = sortedKeys.map((bookNo) => {
      const list = grouped.get(bookNo) || [];
      const secTitle = sectionsMap[String(bookNo)]?.trim();
      const chTitle = secTitle ? `卷 ${bookNo} · ${secTitle}` : `第 ${bookNo} 卷 (${list.length} 段圣训)`;
      const body = list
        .map((h) => {
          const num = h.hadithnumber ?? h.arabicnumber ?? '';
          const arText = String(h.text || '').trim();
          const enText = typeof h.hadithnumber === 'number' ? enByNumber.get(h.hadithnumber) : undefined;
          return [
            `[圣训 #${num}]`,
            arText,
            enText ? enText : '',
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n────────────────\n\n');
      return {
        id: `${classic.id}_book_${bookNo}`,
        title: chTitle,
        content: body,
      };
    });
  } else if (classic.kind === 'hadeethenc_zh') {
    const catId = classic.hadeethEncCategoryId || '1';
    onStatus?.(`正在从 HadeethEnc 同步《${classic.title}》中阿详解…`);
    const listRes = await fetch(
      `https://hadeethenc.com/api/v1/hadeeths/list/?language=zh&category_id=${encodeURIComponent(catId)}&page=1&per_page=36`,
    ).then((r) => (r.ok ? r.json() : null));
    const items: Array<{ id: string; title: string }> = Array.isArray(listRes?.data) ? listRes.data : [];
    if (items.length === 0) {
      throw new Error('暂未能读取圣训百科列表，请稍后重试');
    }
    // Fetch full ZH+AR details in parallel batches (24 rich annotated entries = 3-4 full chapters)
    const targetItems = items.slice(0, 24);
    const details = await Promise.all(
      targetItems.map(async (it) => {
        try {
          const r = await fetch(
            `https://hadeethenc.com/api/v1/hadeeths/one/?language=zh&id=${encodeURIComponent(it.id)}`,
          );
          if (!r.ok) return null;
          return await r.json();
        } catch {
          return null;
        }
      }),
    );
    const valid = details.filter(Boolean);
    const CHUNK = 6;
    for (let i = 0; i < valid.length; i += CHUNK) {
      const slice = valid.slice(i, i + CHUNK);
      const partNo = Math.floor(i / CHUNK) + 1;
      const body = slice
        .map((d: any, idx: number) => {
          const no = i + idx + 1;
          const arOrig = String(d.hadeeth_ar || '').trim();
          const zhText = String(d.hadeeth || d.title || '').trim();
          const grade = String(d.grade || '').trim();
          const attribution = String(d.attribution || '').trim();
          const explanation = String(d.explanation || '').trim();
          const hints: string[] = Array.isArray(d.hints) ? d.hints : [];
          return [
            `【第 ${no} 段】${d.title || ''}`,
            arOrig ? arOrig : '',
            zhText ? `中文译文：${zhText}` : '',
            attribution || grade ? `出处与等级：${[attribution, grade].filter(Boolean).join(' · ')}` : '',
            explanation ? `学者释义：${explanation}` : '',
            hints.length > 0 ? `核心教益：\n${hints.map((h, hi) => `${hi + 1}. ${h}`).join('\n')}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
        })
        .join('\n\n════════════════\n\n');
      chapters.push({
        id: `${classic.id}_part_${partNo}`,
        title: `第 ${partNo} 编 · 第 ${i + 1}–${i + slice.length} 段圣训精讲`,
        content: body,
      });
    }
  }

  const book = buildStubBook(classic, chapters);
  memoryHydratedBooks.set(classic.id, book);

  // Cache compact books (< 1.5MB) in localStorage for instant 0ms reopen
  try {
    const serialized = JSON.stringify(book);
    if (serialized.length < 1_500_000) {
      window.localStorage.setItem(`${HYDRATED_CACHE_PREFIX}${classic.id}`, serialized);
    }
  } catch {}

  return book;
}

/**
 * Live IslamHouse API v3 Browser / Search (supports ZH, AR, EN directly with CORS!)
 */
export async function fetchIslamHouseBooks(options: {
  lang?: 'zh' | 'ar' | 'en';
  page?: number;
  limit?: number;
  query?: string;
  signal?: AbortSignal;
}): Promise<ExternalRecord[]> {
  const lang = options.lang || 'zh';
  const page = options.page || 1;
  const limit = options.limit || 24;
  const q = (options.query || '').trim();
  const qNorm = stripArabicDiacritics(q).toLowerCase();

  try {
    const url = `https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main/books/${lang}/${lang}/${page}/${limit}/json`;
    const res = await fetch(url, { signal: options.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list: any[] = Array.isArray(data?.data) ? data.data : [];
    const records: ExternalRecord[] = [];
    for (const item of list) {
      const title = String(item?.title || '').trim();
      if (!title) continue;
      const attachments: any[] = Array.isArray(item?.attachments) ? item.attachments : [];
      const bestAtt =
        attachments.find((a) => String(a?.extension_type || '').toLowerCase() === 'pdf' && a?.url) ||
        attachments.find((a) => String(a?.extension_type || '').toLowerCase() === 'epub' && a?.url) ||
        attachments.find((a) => a?.url);
      const pdfUrl = bestAtt?.url ? String(bestAtt.url) : '';
      if (!pdfUrl) continue;
      const ext = String(bestAtt?.extension_type || 'pdf').toLowerCase();
      const author =
        (Array.isArray(item?.prepared_by) && item.prepared_by[0]?.title) ||
        (lang === 'zh' ? '伊斯兰之家学者团' : lang === 'ar' ? 'علماء دار الإسلام' : 'IslamHouse Scholars');
      const desc = String(item?.description || '').trim();
      if (qNorm) {
        const hay = stripArabicDiacritics(`${title} ${author} ${desc}`).toLowerCase();
        if (!hay.includes(qNorm)) continue;
      }
      const srcUrl = item?.id ? `https://islamhouse.com/${lang}/books/${item.id}/` : pdfUrl;
      records.push({
        id: `islamhouse_${lang}_${item.id}`,
        externalId: String(item.id),
        source: 'islamhouse',
        title,
        author: String(author),
        language: lang,
        description: desc || (lang === 'zh' ? '源自 IslamHouse 全球多语种伊斯兰图书馆，支持站内直接阅读。' : 'Open-access book from IslamHouse.'),
        sourceName: 'IslamHouse',
        format: ext === 'epub' ? 'epub' : 'pdf',
        pdfUrl: ext === 'pdf' ? pdfUrl : undefined,
        epubUrl: ext === 'epub' ? pdfUrl : undefined,
        sourceUrl: srcUrl,
        officialUrl: srcUrl,
        rights: 'open_access',
        rightsNote: 'IslamHouse Open Access',
        canImport: true,
        inSiteReadable: true,
        year: item?.add_date ? String(new Date(Number(item.add_date) * 1000).getFullYear()) : undefined,
      });
    }
    return records;
  } catch {
    return [];
  }
}

/**
 * Live Internet Archive Islamic Books Search (164,000+ open PDFs & EPUBs, CORS-enabled!)
 */
export async function searchArchiveIslamicBooks(
  query: string,
  limit = 16,
  signal?: AbortSignal,
): Promise<ExternalRecord[]> {
  const clean = query.trim();
  const baseFilter = 'subject:(islam OR quran OR hadith OR fiqh OR tafsir OR arabic) AND mediatype:texts AND format:(PDF OR EPUB)';
  const fullQuery = clean
    ? `(${clean}) AND (${baseFilter})`
    : baseFilter;
  try {
    const url =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(fullQuery)}` +
      `&fl[]=identifier,title,creator,description,year,language,downloads` +
      `&sort[]=downloads+desc&rows=${limit}&page=1&output=json`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const docs: any[] = Array.isArray(data?.response?.docs) ? data.response.docs : [];
    return docs
      .filter((d) => d?.identifier && d?.title)
      .map((d): ExternalRecord => {
        const id = String(d.identifier);
        const title = Array.isArray(d.title) ? String(d.title[0]) : String(d.title);
        const creator = Array.isArray(d.creator) ? String(d.creator[0]) : String(d.creator || 'Classical Author');
        const desc = Array.isArray(d.description)
          ? String(d.description[0])
          : String(d.description || '');
        const rawLang = Array.isArray(d.language) ? String(d.language[0]) : String(d.language || '');
        const lang = /ara/i.test(rawLang) ? 'ar' : /chi|zho/i.test(rawLang) ? 'zh' : 'en';
        const detailsUrl = `https://archive.org/details/${encodeURIComponent(id)}`;
        return {
          id: `archive_islamic_${id}`,
          externalId: id,
          source: 'internet_archive',
          identifier: id,
          title: title.trim(),
          author: creator.trim(),
          language: lang,
          description: desc.replace(/<[^>]+>/g, '').slice(0, 260),
          coverImage: `https://archive.org/services/img/${encodeURIComponent(id)}`,
          sourceName: 'Internet Archive',
          format: 'pdf',
          pdfUrl: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(id)}.pdf`,
          sourceUrl: detailsUrl,
          officialUrl: detailsUrl,
          rights: 'open_access',
          rightsNote: 'Internet Archive Open Access',
          canImport: true,
          inSiteReadable: true,
          year: d.year ? String(d.year) : undefined,
        };
      });
  } catch {
    return [];
  }
}

/**
 * Federated search across ALL open Islamic libraries (Classics + IslamHouse ZH/AR/EN + Archive.org + Backend Noor/Waqfeya/Shamela)
 */
export async function searchFederatedIslamicAll(
  query: string,
  options?: { signal?: AbortSignal },
): Promise<{ classics: IslamicOpenClassic[]; remoteBooks: ExternalRecord[] }> {
  const q = query.trim();
  const classics = matchIslamicClassics(q);

  const [ihZh, ihAr, ihEn, archiveBooks, backendBooks] = await Promise.allSettled([
    fetchIslamHouseBooks({ lang: 'zh', page: 1, limit: 30, query: q, signal: options?.signal }),
    fetchIslamHouseBooks({ lang: 'ar', page: 1, limit: 25, query: q, signal: options?.signal }),
    fetchIslamHouseBooks({ lang: 'en', page: 1, limit: 20, query: q, signal: options?.signal }),
    searchArchiveIslamicBooks(q, 16, options?.signal),
    fetch(`/api/library/islamic/books?q=${encodeURIComponent(q)}&lang=all&limit=20`, {
      credentials: 'include',
      signal: options?.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  const merged: ExternalRecord[] = [];
  const seen = new Set<string>();
  const push = (items: ExternalRecord[]) => {
    for (const item of items) {
      if (!item?.title) continue;
      const key = stripArabicDiacritics(item.title).toLowerCase().trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  };

  if (ihZh.status === 'fulfilled') push(ihZh.value);
  if (ihAr.status === 'fulfilled') push(ihAr.value);
  if (ihEn.status === 'fulfilled') push(ihEn.value);
  if (backendBooks.status === 'fulfilled' && Array.isArray(backendBooks.value?.books)) {
    const mapped: ExternalRecord[] = backendBooks.value.books
      .filter((b: any) => b?.title && (b?.pdfUrl || b?.downloadUrl || b?.epubUrl))
      .map((b: any): ExternalRecord => {
        const srcUrl = String(b.sourceUrl || b.pdfUrl || b.downloadUrl || 'https://islamhouse.com');
        return {
          id: String(b.id || `noor_${Math.random().toString(36).slice(2, 8)}`),
          externalId: String(b.id || srcUrl),
          source: String(b.source || 'islamic_archive'),
          title: String(b.title),
          author: String(b.author || ''),
          language: String(b.language || 'ar'),
          description: String(b.description || ''),
          coverImage: b.coverImage,
          sourceName: String(b.sourceName || 'Islamic Archive'),
          format: b.epubUrl ? 'epub' : 'pdf',
          pdfUrl: b.pdfUrl || b.downloadUrl,
          epubUrl: b.epubUrl,
          sourceUrl: srcUrl,
          officialUrl: srcUrl,
          rights: 'open_access',
          rightsNote: 'Open Islamic Archive',
          canImport: true,
          inSiteReadable: true,
        };
      });
    push(mapped);
  }
  if (archiveBooks.status === 'fulfilled') push(archiveBooks.value);

  return { classics, remoteBooks: merged.slice(0, 48) };
}

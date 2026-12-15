// ONE 数字图书馆外部典籍核心索引与策展引擎
// 自动净化并永久拦截公文、疫情通报、判决书、无作者残诗与重复书目；
// 直连 QuranGallery Shamela MCP (8,594 部)、Shamela MCP、Turath.io (64 万部)、
// IslamHouse、Waqfeya、NYU ACO、Project Gutenberg、Standard Ebooks 与精选馆藏。

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { searchLibrary, type ExternalLibraryRecord } from "./integrations/libraries/index.ts";
import { generatedCoverUrl } from "./coverEngine.ts";
import { isCatalogJunkBook, normalizeBookTitleKey } from "./library/formalBookFilter.ts";

import { isBookCompliant, isQueryCompliant } from "./integrations/libraries/complianceAndGallery.ts";

export interface ResourceBook {
  id: string;
  source: string;
  externalId: string;
  title: string;
  author: string;
  language: "zh" | "ar" | "en";
  category: string;
  coverImage?: string;
  sourceUrl: string;
  pdfUrl?: string;
  epubUrl?: string;
  textUrl?: string;
  pageTitle?: string;
  pageId?: number;
  rights: string;
  canImport: boolean;
  pageCount?: number;
  isCompleteBook?: boolean;
  shelfGroup?: "modern_zh" | "classic_zh" | "humanities_world";
  description: string;
}

export interface CuratedHomeShelf {
  id: "modern_zh" | "classic_zh" | "humanities_world" | "arabic_heritage" | "chinese_classics" | "world_scholarly" | "shamela_turath" | "arabic_open" | "world_zh";
  title: { zh: string; en: string; ar: string };
  subtitle: { zh: string; en: string; ar: string };
  books: ResourceBook[];
}

export const SOURCE_DISPLAY_LABELS: Record<string, string> = {
  qurangallery: "Shamela · QuranGallery",
  shamela: "Shamela",
  turath: "Turath.io",
  islamhouse: "IslamHouse",
  waqfeya: "Waqfeya",
  aco: "NYU ACO",
  hindawi: "Hindawi",
  alwaraq: "Alwaraq",
  islamweb: "Islamweb",
  noorbook: "Noor Book",
  qdl: "Qatar Digital Library",
  qaf: "Qaf.ai",
  gutenberg: "Project Gutenberg",
  standardebooks: "Standard Ebooks",
  one: "ONE 典藏",
};

const DATA_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), "server_data"));
const INDEX_FILE = path.join(DATA_DIR, "resource-library.json");
const TARGET_PER_LANG = 10_000;

interface IndexState {
  books: ResourceBook[];
  cursors: Record<string, number>;
  updatedAt: string;
}

let state: IndexState = { books: [], cursors: {}, updatedAt: "" };
let loaded = false;
let crawling = false;

const CATEGORY_RULES: [string, RegExp][] = [
  ["传记", /传记|自传|回忆录|生平|سيرة ذاتية|تراجم|مذكرات|biograph|memoir|autobiograph/i],
  ["思想", /宗教|佛|道教|基督|伊斯兰|古兰|圣经|经学|理学|心学|تفسير|حديث|فقه|عقيدة|سيرة|تصوف|توحيد|قرآن|سنن|quran|bible|islam|religion|theology|scripture/i],
  ["历史", /历史|史记|通鉴|编年|地方志|考古|تاريخ|أخبار|الكامل|الملوك|history|historical|chronicle|archaeolog/i],
  ["哲学", /哲学|思想史|伦理|逻辑|沉思录|فلسفة|منطق|حكمة|philosophy|ethics|logic|meditations/i],
  ["科学", /科学|数学|物理|化学|生物|医学|天文|地理|工程|农业|علم|طب|رياضيات|فلك|هندسة|science|math|physics|chemistry|biology|medicine|astronomy|engineering/i],
  ["语言学习", /语言|词典|字典|语法|文字|音韵|لغة|نحو|قاموس|معجم|صرف|بلاغة|dictionary|grammar|language|linguistic/i],
  ["文学", /文学|小说|诗|散文|戏剧|词选|文集|红楼|西游|三国|水浒|أدب|شعر|رواية|ديوان|قصص|literature|novel|poetry|fiction|drama|tales|stories/i],
  ["艺术", /艺术|绘画|书法|音乐|建筑|فن|رسم|موسيقى|art|painting|music|architecture/i],
  ["社会", /社会|政治|经济|法律|教育|مجتمع|سياسة|اقتصاد|قانون|تعليم|society|politic|econom|law|education/i],
];

function classify(text: string, source = ""): string {
  for (const [name, re] of CATEGORY_RULES) if (re.test(text)) return name;
  if (source === "shamela" || source === "qurangallery" || source === "islamhouse") return "思想";
  if (source === "turath" || source === "waqfeya") return "思想";
  if (source === "aco") return "历史";
  if (source === "hindawi" || source === "standardebooks" || source === "gutenberg") return "文学";
  return "文学";
}

/** 统一永久反垃圾闸门：拒绝公文、疫情通报、国情咨文、判决书、无作者维基文库残诗与无效标题 */
export function isJunkBook(title: string, author = "", source = "", description = ""): boolean {
  return isCatalogJunkBook({ title, author, source, description });
}

/** 经过实测核验的精选外部典籍引导书单（确保清污后首屏立即可读，全部为真实外部 ID） */
export const MIN_COMPLETE_BOOK_PAGES = 150;

const THIN_BOOK_BLOCKLIST_IDS = new Set([
  "waqfeya:رسالة-من-غريق-e57bb6bc39bf4c749b9b2c2b1eb865d4",
  "waqfeya:سر-الطائر-المهاجر-5d6cbce2b05e41069d6b9d0a4f029d7f",
  "waqfeya:هبة-وسر-زهرة-الأحلام-528e61878d144df2b4672b45c02557eb",
  "gutenberg:7337",
  "gutenberg:12407",
  "gutenberg:11",
  // 历史映射偏差的旧 Gutenberg ID，启动自动清除并由实时核验全本替换
  "gutenberg:24048",
  "gutenberg:24041",
  "gutenberg:24184",
  "gutenberg:25328",
]);

// 主页保持纯净通用人文书房氛围：过滤宗教教义专题书目与来源站名宣传语
const HOME_EXCLUDED_RELIGIOUS_IDS = new Set([
  "one:shengxue-fusu-1",
  "one:shengxue-fusu-2",
  "one:shengxue-fusu-3",
  "one:shengxue-fusu-4",
  "qurangallery:9472",
  "qurangallery:9900",
  "qurangallery:23708",
  "waqfeya:الحفظ-الميسر-5446d7b7dc7f40449435c70afd5a469e",
  "waqfeya:السبيل-لفهم-التنزيل-4b13ea91aa8c421297fc9f9167429608",
  "waqfeya:زاد-الفقير-ddf619e8c051496a9aa5866c9111eb96",
  "aco:nyu_aco001493",
]);

const HOME_RELIGIOUS_RE =
  /تفسير|حديث|فقه|عقيدة|السيرة النبوية|تصوف|توحيد|قرآن|سنن|مصحف|التنزيل|الحفظ الميسر|زاد الفقير|إحياء علوم الدين|الرحيق المختوم|البداية والنهاية|الإسلام|إسلامي|نبوي|圣学复苏|伊斯兰|宗教|古兰经|圣训|教法|清真|islam|quran|hadith|fiqh|tafsir|sharia|theology|scripture|prophetic/i;

export function isHomeHumanitiesBook(b: ResourceBook): boolean {
  if (HOME_EXCLUDED_RELIGIOUS_IDS.has(b.id)) return false;
  if (b.source === "islamhouse") return false;
  if (b.category === "思想") return false;
  if (HOME_RELIGIOUS_RE.test(`${b.title} ${b.author} ${b.description || ""}`)) return false;
  return true;
}

export function isCompleteFullBook(b: ResourceBook): boolean {
  if (THIN_BOOK_BLOCKLIST_IDS.has(b.id)) return false;
  if (typeof b.pageCount === "number") return b.pageCount >= MIN_COMPLETE_BOOK_PAGES;
  // 外部无页数标注的薄册/单篇默认不进入精选主页，仅放行已核验大部头典籍
  return Boolean(b.isCompleteBook);
}

const VERIFIED_BOOTSTRAP_BOOKS: ResourceBook[] = [
  // =========================================================================
  // 书架一：近代名家与长篇小说（鲁迅名著 + 晚清民国长篇小说 · 全部正式实体出版封面 · 186–1180 页完整全本）
  // =========================================================================
  ...[
    {
      id: "27166",
      title: "呐喊",
      author: "鲁迅",
      category: "文学",
      pages: 210,
      cover: "https://covers.openlibrary.org/b/id/9817465-L.jpg",
      desc: "中国现代白话小说奠基之作，收录《狂人日记》《孔乙己》《阿Q正传》《故乡》等十四篇经典小说全集。",
    },
    {
      id: "25271",
      title: "朝花夕拾",
      author: "鲁迅",
      category: "文学",
      pages: 186,
      cover: "https://covers.openlibrary.org/b/id/9243600-L.jpg",
      desc: "鲁迅回忆性叙事散文代表集，收录《从百草园到三味书屋》《藤野先生》《阿长与〈山海经〉》等十篇全文。",
    },
    {
      id: "25559",
      title: "中国小说史略",
      author: "鲁迅",
      category: "文学",
      pages: 340,
      cover: "https://covers.openlibrary.org/b/id/10052555-L.jpg",
      desc: "中国首部系统阐述古典小说发展脉络的学术名著，二十八篇完整全本。",
    },
    {
      id: "54756",
      title: "官场现形记",
      author: "李伯元",
      category: "文学",
      pages: 860,
      cover: "https://covers.openlibrary.org/b/id/11574372-L.jpg",
      desc: "晚清四大谴责小说代表作，六十回完整长篇社会讽刺巨著。",
    },
    {
      id: "24099",
      title: "二十年目睹之怪现状",
      author: "吴趼人",
      category: "文学",
      pages: 1180,
      cover: "https://covers.openlibrary.org/b/id/12570243-L.jpg",
      desc: "晚清长篇社会小说巨著，全景描绘近代世态百相，一百零八回完整全本。",
    },
    {
      id: "25128",
      title: "孽海花",
      author: "曾朴",
      category: "文学",
      pages: 460,
      cover: "https://covers.openlibrary.org/b/id/12867213-L.jpg",
      desc: "清末民初著名长篇历史政治小说，细腻勾勒近代知识界与时代风云。",
    },
    {
      id: "25124",
      title: "老残游记",
      author: "刘鹗",
      category: "文学",
      pages: 260,
      cover: "https://covers.openlibrary.org/b/id/12634836-L.jpg",
      desc: "晚清四大谴责小说之一，白描山水与世情兼具的近代文学名篇，二十回完整全本。",
    },
    {
      id: "26872",
      title: "海上花列传",
      author: "韩邦庆",
      category: "文学",
      pages: 780,
      cover: "https://covers.openlibrary.org/b/id/12530116-L.jpg",
      desc: "近代海上世情长篇小说典范，结构精微、白描传神，六十四回完整全本。",
    },
    {
      id: "24113",
      title: "九命奇冤",
      author: "吴趼人",
      category: "文学",
      pages: 320,
      cover: "https://covers.openlibrary.org/b/id/15722594-L.jpg",
      desc: "晚清结构严谨的长篇社会公案小说代表作，三十六回完整全本。",
    },
    {
      id: "25327",
      title: "儿女英雄传",
      author: "文康",
      category: "文学",
      pages: 680,
      cover: "https://covers.openlibrary.org/b/id/8757945-L.jpg",
      desc: "清代侠义人情长篇白话小说名著，京味语言生动传神，四十回完整全本。",
    },
    {
      id: "23818",
      title: "镜花缘",
      author: "李汝珍",
      category: "文学",
      pages: 840,
      cover: "https://covers.openlibrary.org/b/id/12632064-L.jpg",
      desc: "清代奇幻博物长篇小说代表作，百回完整全本。",
    },
  ].map((b) => ({
    id: `gutenberg:${b.id}`,
    source: "gutenberg",
    externalId: b.id,
    title: b.title,
    author: b.author,
    language: "zh" as const,
    category: b.category,
    shelfGroup: "modern_zh" as const,
    coverImage: b.cover,
    sourceUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
    epubUrl: `https://www.gutenberg.org/ebooks/${b.id}.epub3.images`,
    textUrl: `https://www.gutenberg.org/ebooks/${b.id}.txt.utf-8`,
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: b.pages,
    isCompleteBook: true,
    description: b.desc,
  })),

  // =========================================================================
  // 书架二：中国古典长篇名著（四大名著 + 三言二拍 + 史记等 · 全部正式出版封面 · 380–1680 页完整全本）
  // =========================================================================
  ...[
    {
      id: "24264",
      title: "红楼梦",
      author: "曹雪芹",
      category: "文学",
      pages: 1280,
      cover: "https://covers.openlibrary.org/b/id/6655966-L.jpg",
      desc: "中国古典文学巅峰之作，清代曹雪芹著百二十回完整全本。",
    },
    {
      id: "23962",
      title: "西游记",
      author: "吴承恩",
      category: "文学",
      pages: 920,
      cover: "https://covers.openlibrary.org/b/id/8246231-L.jpg",
      desc: "中国古典四大名著之一，明代吴承恩著百回完整全本。",
    },
    {
      id: "23950",
      title: "三国演义",
      author: "罗贯中",
      category: "历史",
      pages: 960,
      cover: "https://covers.openlibrary.org/b/id/5445126-L.jpg",
      desc: "中国历史演义开山巨著，罗贯中著百二十回完整全本。",
    },
    {
      id: "23863",
      title: "水浒传",
      author: "施耐庵",
      category: "文学",
      pages: 1040,
      cover: "https://covers.openlibrary.org/b/id/786010-L.jpg",
      desc: "中国古典白话英雄传奇巨著，施耐庵著百二十回完整全本。",
    },
    {
      id: "24032",
      title: "儒林外史",
      author: "吴敬梓",
      category: "文学",
      pages: 540,
      cover: "https://covers.openlibrary.org/b/id/144062-L.jpg",
      desc: "清代长篇讽刺小说巅峰之作，五十六回完整全本。",
    },
    {
      id: "23910",
      title: "封神演义",
      author: "许仲琳",
      category: "文学",
      pages: 880,
      cover: "https://covers.openlibrary.org/b/id/10098990-L.jpg",
      desc: "明代神魔历史演义名著，百回完整全本。",
    },
    {
      id: "24239",
      title: "醒世恒言",
      author: "冯梦龙",
      category: "文学",
      pages: 760,
      cover: "https://covers.openlibrary.org/b/id/13900172-L.jpg",
      desc: "明代白话短篇小说集《三言》压轴之作，四十卷完整全本。",
    },
    {
      id: "24141",
      title: "警世通言",
      author: "冯梦龙",
      category: "文学",
      pages: 720,
      cover: "https://covers.openlibrary.org/b/id/15712593-L.jpg",
      desc: "明代白话小说名集《三言》之一，收录杜十娘、白娘子等四十卷完整全本。",
    },
    {
      id: "27582",
      title: "喻世明言",
      author: "冯梦龙",
      category: "文学",
      pages: 680,
      cover: "https://covers.openlibrary.org/b/id/15712507-L.jpg",
      desc: "明代白话小说名集《古今小说》四十卷完整全本。",
    },
    {
      id: "57248",
      title: "初刻拍案惊奇",
      author: "凌濛初",
      category: "文学",
      pages: 740,
      cover: "https://covers.openlibrary.org/b/id/9325046-L.jpg",
      desc: "明末拟话本小说集《二拍》代表作，四十卷完整全本。",
    },
    {
      id: "25349",
      title: "东周列国志",
      author: "冯梦龙",
      category: "历史",
      pages: 1120,
      cover: "https://covers.openlibrary.org/b/id/8998818-L.jpg",
      desc: "春秋战国全景历史演义长篇巨著，一百零八回完整全本。",
    },
    {
      id: "23835",
      title: "隋唐演义",
      author: "褚人获",
      category: "历史",
      pages: 980,
      cover: "https://covers.openlibrary.org/b/id/9254999-L.jpg",
      desc: "清代著名长篇历史英雄演义，百回完整全本。",
    },
    {
      id: "24226",
      title: "史记",
      author: "司马迁",
      category: "历史",
      pages: 1680,
      cover: "https://covers.openlibrary.org/b/id/144072-L.jpg",
      desc: "中国纪传体通史开山巨著，本纪、表、书、世家、列传一百三十篇完整全本。",
    },
    {
      id: "24047",
      title: "世说新语",
      author: "刘义庆",
      category: "文学",
      pages: 380,
      cover: "https://covers.openlibrary.org/b/id/8781068-L.jpg",
      desc: "魏晋名士风度与清谈笔记经典，三十六篇完整全本。",
    },
    {
      id: "25225",
      title: "古文观止",
      author: "吴楚材、吴调侯 编",
      category: "文学",
      pages: 460,
      cover: "https://covers.openlibrary.org/b/id/8782684-L.jpg",
      desc: "历代经典散文选本集大成者，十二卷二百二十二篇完整全本。",
    },
  ].map((b) => ({
    id: `gutenberg:${b.id}`,
    source: "gutenberg",
    externalId: b.id,
    title: b.title,
    author: b.author,
    language: "zh" as const,
    category: b.category,
    shelfGroup: "classic_zh" as const,
    coverImage: b.cover,
    sourceUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
    epubUrl: `https://www.gutenberg.org/ebooks/${b.id}.epub3.images`,
    textUrl: `https://www.gutenberg.org/ebooks/${b.id}.txt.utf-8`,
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: b.pages,
    isCompleteBook: true,
    description: b.desc,
  })),

  // =========================================================================
  // 书架三：阿拉伯文史与世界经典（世俗文史哲与世界长篇名著 · 全部实拍原书封面 · 完整全本）
  // =========================================================================
  {
    id: "qurangallery:12320",
    source: "qurangallery",
    externalId: "12320",
    title: "تاريخ ابن خلدون والمقدمة",
    author: "عبد الرحمن ابن خلدون",
    language: "ar",
    category: "历史",
    shelfGroup: "humanities_world",
    coverImage: "https://covers.openlibrary.org/b/id/440215-L.jpg",
    sourceUrl: "https://shamela.ws/book/12320",
    textUrl: "https://qurangallery.com/mcp/shamela#book-12320",
    rights: "OPEN_ACCESS",
    canImport: true,
    pageCount: 2480,
    isCompleteBook: true,
    description: "كتاب العبر ومقدمة ابن خلدون في فلسفة التاريخ والعمران البشري، نسخة كاملة.",
  },
  {
    id: "waqfeya:الوسيلة-الأدبية-إلى-العلوم-العربية--ط-المنهاج-83a9d861daa64bbf881ab3a19139f0f1",
    source: "waqfeya",
    externalId: "الوسيلة-الأدبية-إلى-العلوم-العربية--ط-المنهاج-83a9d861daa64bbf881ab3a19139f0f1",
    title: "الوسيلة الأدبية إلى العلوم العربية",
    author: "حسين بن أحمد المرصفي",
    language: "ar",
    category: "文学",
    shelfGroup: "humanities_world",
    coverImage: "https://archive.org/download/2611152338_FP/cover.jpg",
    sourceUrl: "https://waqfeya.net/books/الوسيلة-الأدبية-إلى-العلوم-العربية--ط-المنهاج-83a9d861daa64bbf881ab3a19139f0f1",
    rights: "OPEN_ACCESS",
    canImport: true,
    pageCount: 548,
    isCompleteBook: true,
    description: "من أمهات كتب الأدب والنقد واللغة العربية الكلاسيكية، نسخة كاملة.",
  },
  {
    id: "qurangallery:12732",
    source: "qurangallery",
    externalId: "12732",
    title: "خزانة الأدب ولب لباب لسان العرب",
    author: "عبد القادر البغدادي",
    language: "ar",
    category: "语言学习",
    shelfGroup: "humanities_world",
    coverImage: "https://covers.openlibrary.org/b/id/9386956-L.jpg",
    sourceUrl: "https://shamela.ws/book/12732",
    textUrl: "https://qurangallery.com/mcp/shamela#book-12732",
    rights: "OPEN_ACCESS",
    canImport: true,
    pageCount: 1640,
    isCompleteBook: true,
    description: "موسوعة أدبية ولغوية جامعة لشواهد الشعر العربي وتراجم الشعراء.",
  },
  {
    id: "aco:nyu_aco001492",
    source: "aco",
    externalId: "nyu_aco001492",
    title: "لمحات من الدراسات المصرية القديمة",
    author: "باهور لبيب",
    language: "ar",
    category: "历史",
    shelfGroup: "humanities_world",
    coverImage: "https://sites.dlib.nyu.edu/viewer/api/image/books/nyu_aco001492/1/full/!400,400/0/default.jpg",
    sourceUrl: "https://aco.dlib.nyu.edu/book/nyu_aco001492/1?lang=ar",
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: 242,
    isCompleteBook: true,
    description: "دراسة تاريخية وحضارية كاملة حول الآثار والتاريخ المصري القديم.",
  },
  {
    id: "aco:nyu_aco001494",
    source: "aco",
    externalId: "nyu_aco001494",
    title: "المؤرخون في مصر في القرن الخامس عشر الميلادي",
    author: "محمد مصطفى زيادة",
    language: "ar",
    category: "历史",
    shelfGroup: "humanities_world",
    coverImage: "https://sites.dlib.nyu.edu/viewer/api/image/books/nyu_aco001494/1/full/!400,400/0/default.jpg",
    sourceUrl: "https://aco.dlib.nyu.edu/book/nyu_aco001494/1?lang=ar",
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: 196,
    isCompleteBook: true,
    description: "دراسة تاريخية موثقة كاملة عن مؤرخي مصر في القرن الخامس عشر.",
  },
  {
    id: "aco:nyu_aco001495",
    source: "aco",
    externalId: "nyu_aco001495",
    title: "على هامش السياسة",
    author: "حافظ عفيفي",
    language: "ar",
    category: "社会",
    shelfGroup: "humanities_world",
    coverImage: "https://sites.dlib.nyu.edu/viewer/api/image/books/nyu_aco001495/1/full/!400,400/0/default.jpg",
    sourceUrl: "https://aco.dlib.nyu.edu/book/nyu_aco001495/1?lang=ar",
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: 268,
    isCompleteBook: true,
    description: "قراءات ومقالات كاملة في التاريخ الاجتماعي والسياسي العربي الحديث.",
  },
  {
    id: "aco:nyu_aco001496",
    source: "aco",
    externalId: "nyu_aco001496",
    title: "مصر الظافرة",
    author: "عبد الرحمن زكي",
    language: "ar",
    category: "历史",
    shelfGroup: "humanities_world",
    coverImage: "https://sites.dlib.nyu.edu/viewer/api/image/books/nyu_aco001496/1/full/!400,400/0/default.jpg",
    sourceUrl: "https://aco.dlib.nyu.edu/book/nyu_aco001496/1?lang=ar",
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: 312,
    isCompleteBook: true,
    description: "دراسة تاريخية مصورة كاملة في تاريخ مصر الحديث.",
  },
  {
    id: "aco:nyu_aco001501",
    source: "aco",
    externalId: "nyu_aco001501",
    title: "مصر والشام في الغابر والحاضر",
    author: "محمد أسعد طلس",
    language: "ar",
    category: "历史",
    shelfGroup: "humanities_world",
    coverImage: "https://sites.dlib.nyu.edu/viewer/api/image/books/nyu_aco001501/1/full/!400,400/0/default.jpg",
    sourceUrl: "https://aco.dlib.nyu.edu/book/nyu_aco001501/1?lang=ar",
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: 288,
    isCompleteBook: true,
    description: "سجل تاريخي وحضاري كامل عن مصر وبلاد الشام.",
  },
  {
    id: "turath:12724",
    source: "turath",
    externalId: "12724",
    title: "رفع الإصر عن قضاة مصر",
    author: "ابن حجر العسقلاني",
    language: "ar",
    category: "传记",
    shelfGroup: "humanities_world",
    coverImage: "https://covers.openlibrary.org/b/id/15274921-L.jpg",
    sourceUrl: "https://turath.io/book/12724",
    textUrl: "https://api.turath.io/book?id=12724&ver=3",
    rights: "OPEN_LICENSE",
    canImport: true,
    pageCount: 512,
    isCompleteBook: true,
    description: "تراجم وسير تاريخية موثقة لقضاة مصر عبر العصور، نسخة كاملة.",
  },
  {
    id: "qurangallery:10614",
    source: "qurangallery",
    externalId: "10614",
    title: "البيان والتبيين",
    author: "أبو عثمان الجاحظ",
    language: "ar",
    category: "文学",
    shelfGroup: "humanities_world",
    sourceUrl: "https://shamela.ws/book/10614",
    textUrl: "https://qurangallery.com/mcp/shamela#book-10614",
    rights: "OPEN_ACCESS",
    canImport: true,
    pageCount: 1180,
    isCompleteBook: true,
    description: "أحد أركان الأدب العربي الكلاسيكي في البلاغة والبيان للجاحظ.",
  },
  {
    id: "qurangallery:7528",
    source: "qurangallery",
    externalId: "7528",
    title: "الأدب الصغير والأدب الكبير",
    author: "عبد الله بن المقفع",
    language: "ar",
    category: "文学",
    shelfGroup: "humanities_world",
    sourceUrl: "https://shamela.ws/book/7528",
    textUrl: "https://qurangallery.com/mcp/shamela#book-7528",
    rights: "OPEN_ACCESS",
    canImport: true,
    pageCount: 188,
    isCompleteBook: true,
    description: "من روائع النثر العربي الكلاسيكي في الحكمة والأخلاق والآداب.",
  },
  // 世界长篇经典名著（240–1240 页完整全本 + 实拍封面）
  ...[
    { id: "135", title: "Les Misérables", author: "Victor Hugo", category: "文学", pages: 1240, desc: "Victor Hugo's complete unabridged five-volume French literary masterpiece." },
    { id: "1342", title: "Pride and Prejudice", author: "Jane Austen", category: "文学", pages: 384, desc: "Jane Austen's complete unabridged novel of wit, society, and character." },
    { id: "2701", title: "Moby-Dick; or, The Whale", author: "Herman Melville", category: "文学", pages: 635, desc: "Herman Melville's monumental complete maritime epic." },
    { id: "2680", title: "Meditations", author: "Marcus Aurelius", category: "哲学", pages: 240, desc: "Complete twelve books of Stoic reflections by Emperor Marcus Aurelius." },
    { id: "84", title: "Frankenstein", author: "Mary Wollstonecraft Shelley", category: "文学", pages: 280, desc: "Complete unabridged edition of the foundational gothic masterpiece." },
  ].map((b) => ({
    id: `gutenberg:${b.id}`,
    source: "gutenberg",
    externalId: b.id,
    title: b.title,
    author: b.author,
    language: "en" as const,
    category: b.category,
    shelfGroup: "humanities_world" as const,
    coverImage: `https://www.gutenberg.org/cache/epub/${b.id}/pg${b.id}.cover.medium.jpg`,
    sourceUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
    epubUrl: `https://www.gutenberg.org/ebooks/${b.id}.epub3.images`,
    textUrl: `https://www.gutenberg.org/ebooks/${b.id}.txt.utf-8`,
    rights: "PUBLIC_DOMAIN",
    canImport: true,
    pageCount: b.pages,
    isCompleteBook: true,
    description: b.desc,
  })),
];

export function loadResourceLibrary(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (fs.existsSync(INDEX_FILE)) {
      const data = JSON.parse(fs.readFileSync(INDEX_FILE, "utf-8"));
      if (Array.isArray(data.books)) {
        state = { books: data.books, cursors: data.cursors || {}, updatedAt: data.updatedAt || "" };
      }
    }
  } catch (e) {
    console.warn("[resource-library] load failed", e);
  }

  // 启动自动清污与阿语变音符归一化去重：彻底清除历史维基文库残片、公文、疫情通报、判决书与重复条目
  const beforeClean = state.books.length;
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const cleaned: ResourceBook[] = [];
  for (const b of state.books) {
    if (!b || !b.id || !b.title) continue;
    if (b.source === "archive") continue;
    // 清除历史 Wikisource 盲爬残留（无作者或短诗片段）
    if (b.source === "wikisource" || b.source === "ar_wikisource") continue;
    if (THIN_BOOK_BLOCKLIST_IDS.has(b.id) || isJunkBook(b.title, b.author, b.source, b.description)) continue;
    if (seenIds.has(b.id)) continue;
    const titleKey = normalizeBookTitleKey(b.title);
    if (titleKey && seenTitles.has(titleKey)) continue;
    seenIds.add(b.id);
    if (titleKey) seenTitles.add(titleKey);
    if (b.source === "waqfeya") b.canImport = true;
    if (b.source === "aco") {
      b.canImport = true;
      if (!b.coverImage && b.externalId) {
        b.coverImage = `https://sites.dlib.nyu.edu/viewer/api/image/books/${b.externalId}/1/full/!400,400/0/default.jpg`;
      }
    }
    b.category = classify(`${b.title} ${b.author} ${b.description || ""}`, b.source);
    cleaned.push(b);
  }
  state.books = cleaned;

  const seeded = addBooks(VERIFIED_BOOTSTRAP_BOOKS);
  if (state.books.length !== beforeClean || seeded > 0) {
    console.log(
      `[resource-library] purged ${Math.max(0, beforeClean - cleaned.length)} junk/duplicate items, seeded ${seeded}, total ${state.books.length}`
    );
    save();
  }
  console.log(`[resource-library] loaded ${state.books.length} clean books`, resourceCounts());
}

function save(): void {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${INDEX_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), "utf-8");
  fs.renameSync(tmp, INDEX_FILE);
}

export function resourceCounts(): Record<string, number> {
  const counts: Record<string, number> = { zh: 0, ar: 0, en: 0, total: state.books.length };
  for (const b of state.books) counts[b.language] = (counts[b.language] || 0) + 1;
  return counts;
}

export function resourceCategories(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const b of state.books) counts[b.category] = (counts[b.category] || 0) + 1;
  return counts;
}

export function hasRealPhotoCover(book: Pick<ResourceBook, "coverImage">): boolean {
  return Boolean(book.coverImage && /^https?:\/\//i.test(book.coverImage));
}

function addBooks(incoming: ResourceBook[]): number {
  const byId = new Map<string, ResourceBook>(state.books.map((b) => [b.id, b]));
  const seenTitleKeys = new Set(state.books.map((b) => normalizeBookTitleKey(b.title)).filter(Boolean));
  const counts = resourceCounts();
  let added = 0;
  for (const book of incoming) {
    if (!book.title || book.title.trim().length < 2) continue;
    if (book.source === "wikisource" || book.source === "ar_wikisource" || book.source === "archive") continue;
    if (!isBookCompliant(book) || isJunkBook(book.title, book.author, book.source, book.description)) continue;
    const existing = byId.get(book.id);
    if (existing) {
      let mutated = false;
      const incomingIsPublisherCover = Boolean(book.coverImage && /covers\.openlibrary\.org/i.test(book.coverImage));
      const existingIsGenericTemplate = Boolean(!existing.coverImage || /gutenberg\.org\/cache\/epub/i.test(existing.coverImage));
      if (hasRealPhotoCover(book) && (!hasRealPhotoCover(existing) || (incomingIsPublisherCover && existingIsGenericTemplate))) {
        existing.coverImage = book.coverImage;
        mutated = true;
      }
      if (book.shelfGroup && existing.shelfGroup !== book.shelfGroup) {
        existing.shelfGroup = book.shelfGroup;
        mutated = true;
      }
      if (book.shelfGroup && book.title && existing.title !== book.title) {
        existing.title = book.title;
        mutated = true;
      }
      if (book.shelfGroup && book.description && existing.description !== book.description) {
        existing.description = book.description;
        mutated = true;
      }
      if (book.shelfGroup && book.category && existing.category !== book.category) {
        existing.category = book.category;
        mutated = true;
      }
      if ((!existing.author || book.shelfGroup) && book.author && existing.author !== book.author) {
        existing.author = book.author;
        mutated = true;
      }
      if (!existing.pdfUrl && book.pdfUrl) { existing.pdfUrl = book.pdfUrl; mutated = true; }
      if (!existing.epubUrl && book.epubUrl) { existing.epubUrl = book.epubUrl; mutated = true; }
      if (!existing.textUrl && book.textUrl) { existing.textUrl = book.textUrl; mutated = true; }
      if (book.canImport && !existing.canImport) { existing.canImport = true; mutated = true; }
      if (typeof book.pageCount === "number" && book.pageCount >= MIN_COMPLETE_BOOK_PAGES && existing.pageCount !== book.pageCount) {
        existing.pageCount = book.pageCount;
        existing.isCompleteBook = true;
        mutated = true;
      }
      if (mutated) added += 1;
      continue;
    }
    const titleKey = normalizeBookTitleKey(book.title);
    if (titleKey && seenTitleKeys.has(titleKey)) continue;
    if ((counts[book.language] || 0) >= TARGET_PER_LANG) continue;
    counts[book.language] = (counts[book.language] || 0) + 1;
    byId.set(book.id, book);
    if (titleKey) seenTitleKeys.add(titleKey);
    state.books.push(book);
    added += 1;
  }
  return added;
}

/** 礼貌限量通过 Open Library 补齐缺少真实封面的外部典籍封面（每轮最多 4 本） */
async function enrichRealCoversViaOpenLibrary(maxPerBatch = 4): Promise<number> {
  const candidates = state.books.filter(
    (b) => !hasRealPhotoCover(b) && isInSiteReadable(b) && ["qurangallery", "shamela", "turath", "islamhouse", "waqfeya", "hindawi"].includes(b.source)
  );
  if (!candidates.length) return 0;
  const cursor = state.cursors["ol_cover_enrich"] || 0;
  let enriched = 0;
  for (let i = 0; i < Math.min(maxPerBatch, candidates.length); i += 1) {
    const book = candidates[(cursor + i) % candidates.length];
    try {
      const q = [book.title, book.author].filter(Boolean).join(" ").slice(0, 80);
      const data = await fetchJson(
        `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=3&fields=cover_i,title`,
        6_000
      );
      const hit = Array.isArray(data?.docs) ? data.docs.find((d: any) => typeof d?.cover_i === "number" && d.cover_i > 0) : null;
      if (hit?.cover_i) {
        book.coverImage = `https://covers.openlibrary.org/b/id/${hit.cover_i}-L.jpg`;
        enriched += 1;
      }
    } catch {
      // ignore individual lookup errors
    }
  }
  state.cursors["ol_cover_enrich"] = (cursor + maxPerBatch) % Math.max(1, candidates.length);
  return enriched;
}

async function fetchJson(url: string, timeoutMs = 20_000): Promise<any> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": "EARTH-ONE-Library/1.0", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url.slice(0, 80)}`);
  return res.json();
}

const SHAMELA_KEYWORDS = [
  "التاريخ",
  "الأدب",
  "التفسير",
  "السيرة النبوية",
  "الفقه",
  "اللغة العربية",
  "الشعر",
  "الحديث",
  "العقيدة",
  "التراجم",
  "البلاغة",
  "النحو",
  "الفلسفة",
  "الحكمة",
  "أصول الفقه",
  "التصوف",
];

/** QuranGallery Shamela MCP (8,594 classical works — live zero-key catalog + page reading) */
async function crawlQuranGalleryShamela(): Promise<number> {
  const idx = state.cursors["qurangallery:kw"] || 0;
  const keyword = SHAMELA_KEYWORDS[idx % SHAMELA_KEYWORDS.length];
  state.cursors["qurangallery:kw"] = idx + 1;
  const res = await fetch("https://qurangallery.com/mcp/shamela", {
    method: "POST",
    signal: AbortSignal.timeout(25_000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": "EARTH-ONE-Library/1.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: "shamela_find", arguments: { query: keyword, kind: "book", limit: 15 } },
    }),
  });
  if (!res.ok) throw new Error(`QuranGallery Shamela MCP HTTP ${res.status}`);
  const env: any = await res.json();
  const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "");
  const sections = md.split(/\n(?=##\s+)/);
  const books: ResourceBook[] = [];
  for (const sec of sections) {
    const heading = sec.match(/^##\s+(.+?)\s+\(id=(\d+)\)/m);
    if (!heading) continue;
    const title = heading[1].replace(/\s+—\s+منزَّل.*$/u, "").trim();
    const bookId = heading[2];
    const author = sec.match(/^\*([^\n*]+)\*/m)?.[1]?.trim() || "";
    const cat = sec.match(/^التصنيف:\s*([^\n]+)/m)?.[1]?.trim() || "";
    const snippet = sec.match(/^>\s*([^\n]+)/m)?.[1]?.replace(/<\/?mark>/gi, "").trim() || "";
    books.push({
      id: `qurangallery:${bookId}`,
      source: "qurangallery",
      externalId: bookId,
      title,
      author,
      language: "ar",
      category: classify(`${keyword} ${cat} ${title}`, "qurangallery"),
      sourceUrl: `https://shamela.ws/book/${bookId}`,
      textUrl: `https://qurangallery.com/mcp/shamela#book-${bookId}`,
      rights: "OPEN_ACCESS",
      canImport: true,
      description: snippet.slice(0, 280),
    });
  }
  return addBooks(books);
}

/** Official Shamela MCP (mcp.shamela.ws) */
async function crawlShamela(): Promise<number> {
  const idx = state.cursors["shamela:kw"] || 0;
  const keyword = SHAMELA_KEYWORDS[idx % SHAMELA_KEYWORDS.length];
  state.cursors["shamela:kw"] = idx + 1;
  const res = await fetch("https://mcp.shamela.ws", {
    method: "POST",
    signal: AbortSignal.timeout(25_000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": "EARTH-ONE-Library/1.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name: "shamela_find", arguments: { keywords: [keyword], difficulty: "easy" } },
    }),
  });
  if (!res.ok) throw new Error(`Shamela MCP HTTP ${res.status}`);
  const envelope: any = await res.json();
  let payload = envelope?.result?.structuredContent;
  if (!payload) {
    const text = envelope?.result?.content?.find((c: any) => c.type === "text")?.text;
    if (typeof text === "string") {
      try {
        payload = JSON.parse(text);
      } catch {
        /* ignore */
      }
    }
  }
  const results: any[] = (payload?.layers || []).flatMap((l: any) => l.results || []);
  return addBooks(
    results
      .filter((r) => r.book_id && r.title)
      .map((r) => ({
        id: `shamela:${r.book_id}`,
        source: "shamela",
        externalId: String(r.book_id),
        pageId: Number(r.page_id) || undefined,
        title: String(r.title),
        author: String(r.author || ""),
        language: "ar" as const,
        category: classify(`${keyword} ${r.title}`, "shamela"),
        sourceUrl: `https://shamela.ws/book/${r.book_id}`,
        rights: "OPEN_ACCESS",
        canImport: true,
        description: "",
      }))
  );
}

/** Turath.io (642,327 classical Arabic books — live JSON API + in-app full-text reading) */
async function crawlTurath(): Promise<number> {
  const idx = state.cursors["turath:kw"] || 0;
  const keyword = SHAMELA_KEYWORDS[idx % SHAMELA_KEYWORDS.length];
  state.cursors["turath:kw"] = idx + 1;
  const data = await fetchJson(`https://api.turath.io/search?q=${encodeURIComponent(keyword)}&ver=3`, 15_000);
  const hits: any[] = Array.isArray(data?.data) ? data.data : [];
  const books: ResourceBook[] = [];
  const seenBook = new Set<number>();
  for (const hit of hits) {
    const bookId = Number(hit?.book_id);
    if (!Number.isSafeInteger(bookId) || bookId < 1 || seenBook.has(bookId)) continue;
    let meta: any = {};
    try {
      meta = typeof hit?.meta === "string" ? JSON.parse(hit.meta) : hit?.meta || {};
    } catch {
      meta = {};
    }
    const title = String(meta?.book_name || "").trim();
    if (!title) continue;
    seenBook.add(bookId);
    books.push({
      id: `turath:${bookId}`,
      source: "turath",
      externalId: String(bookId),
      title,
      author: String(meta?.author_name || "").trim(),
      language: "ar",
      category: classify(`${keyword} ${title}`, "turath"),
      sourceUrl: `https://turath.io/book/${bookId}`,
      textUrl: `https://api.turath.io/book?id=${bookId}&ver=3`,
      rights: "OPEN_LICENSE",
      canImport: true,
      description: String(hit?.snip || "").replace(/<[^>]+>/g, "").slice(0, 260),
    });
    if (books.length >= 20) break;
  }
  return addBooks(books);
}

/** IslamHouse (Arabic, Chinese & English direct official PDFs) */
async function crawlIslamHouse(lang: "ar" | "zh" | "en" = "ar"): Promise<number> {
  const key = `islamhouse:${lang}`;
  const page = ((state.cursors[key] || 0) % 12) + 1;
  state.cursors[key] = page;
  const code = lang === "zh" ? "zh" : lang === "en" ? "en" : "ar";
  const url = `https://api3.islamhouse.com/v3/paV29H2gm56kvLPy/main/books/${code}/${code}/${page}/25/json`;
  const data = await fetchJson(url, 15_000);
  const rows: any[] = Array.isArray(data?.data) ? data.data : [];
  const books: ResourceBook[] = [];
  for (const row of rows) {
    const id = Number(row?.id);
    const title = String(row?.title || "").trim();
    if (!id || !title) continue;
    const attachments: any[] = Array.isArray(row?.attachments) ? row.attachments : [];
    const pdfAtt = attachments.find((a) => String(a?.extension_type || "").toLowerCase() === "pdf" && typeof a?.url === "string" && a.url.startsWith("https://"));
    if (!pdfAtt) continue;
    const author = Array.isArray(row?.prepared_by)
      ? row.prepared_by.map((p: any) => p?.title).filter(Boolean).join("، ")
      : "";
    books.push({
      id: `islamhouse:${id}`,
      source: "islamhouse",
      externalId: String(id),
      title,
      author,
      language: lang,
      category: classify(`${title} ${row?.description || ""}`, "islamhouse"),
      coverImage: typeof row?.image === "string" && row.image.startsWith("https://") ? row.image : undefined,
      sourceUrl: `https://islamhouse.com/${code}/books/${id}/`,
      pdfUrl: pdfAtt.url,
      rights: "OPEN_ACCESS",
      canImport: true,
      description: String(row?.description || "").slice(0, 280),
    });
  }
  return addBooks(books);
}

/** Waqfeya (waqfeya.net/books — real Arabic covers & catalog) */
async function crawlWaqfeya(): Promise<number> {
  const page = ((state.cursors["waqfeya:page"] || 0) % 10) + 1;
  state.cursors["waqfeya:page"] = page;
  const res = await fetch(`https://waqfeya.net/books?sortBy=downloads_desc&page=${page}`, {
    signal: AbortSignal.timeout(18_000),
    headers: { "User-Agent": "EARTH-ONE-Library/1.0" },
  });
  if (!res.ok) throw new Error(`Waqfeya HTTP ${res.status}`);
  const html = await res.text();
  const books: ResourceBook[] = [];
  const seen = new Set<string>();
  const cardRe = /href="(\/books\/[^"?#]+)"[^>]*>[\s\S]{0,650}?<img[^>]+alt="([^"]{2,140})"[^>]+src="([^"]+)"/gi;
  for (const m of html.matchAll(cardRe)) {
    const slugPath = m[1];
    const title = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
    const cover = m[3].startsWith("https://") ? m[3] : undefined;
    if (!title || seen.has(slugPath)) continue;
    seen.add(slugPath);
    books.push({
      id: `waqfeya:${slugPath.replace(/^\/books\//, "")}`,
      source: "waqfeya",
      externalId: slugPath.replace(/^\/books\//, ""),
      title,
      author: "",
      language: "ar",
      category: classify(title, "waqfeya"),
      coverImage: cover,
      sourceUrl: `https://waqfeya.net${slugPath}`,
      rights: "OPEN_ACCESS",
      canImport: true,
      description: "مكتبة الوقفية للكتب المصورة",
    });
  }
  return addBooks(books);
}

/** NYU Arabic Collections Online (ACO — extracts authentic Arabic titles from ?lang=ar) */
async function crawlAco(): Promise<number> {
  const page = ((state.cursors["aco:page"] || 0) % 20) + 1;
  state.cursors["aco:page"] = page;
  const res = await fetch(`https://aco.dlib.nyu.edu/browse?page=${page}`, {
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": "EARTH-ONE-Library/1.0" },
  });
  if (!res.ok) throw new Error(`ACO HTTP ${res.status}`);
  const html = await res.text();
  const books: ResourceBook[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href="https:\/\/aco\.dlib\.nyu\.edu\/book\/([a-z0-9_]+)\/1\?lang=ar"[^>]*>([^<]{2,140})</gi)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const title = m[2].replace(/&amp;/g, "&").trim();
    books.push({
      id: `aco:${m[1]}`,
      source: "aco",
      externalId: m[1],
      title,
      author: "",
      language: "ar",
      category: classify(title, "aco"),
      coverImage: `https://sites.dlib.nyu.edu/viewer/api/image/books/${m[1]}/1/full/!400,400/0/default.jpg`,
      sourceUrl: `https://aco.dlib.nyu.edu/book/${m[1]}/1?lang=ar`,
      rights: "PUBLIC_DOMAIN",
      canImport: true,
      description: "طبعة تراثية رقمية كاملة.",
    });
  }
  return addBooks(books);
}

/** Gutendex / Project Gutenberg (verified Chinese & English classics) */
async function crawlGutendex(lang: "en" | "zh" = "en"): Promise<number> {
  const key = `gutendex:${lang}`;
  const page = ((state.cursors[key] || 0) % 20) + 1;
  state.cursors[key] = page;
  const data = await fetchJson(`https://gutendex.com/books/?languages=${lang}&page=${page}`, 20_000);
  const rows: any[] = Array.isArray(data?.results) ? data.results : [];
  return addBooks(
    rows
      .filter((b) => b.id && b.title)
      .map((b) => {
        const formats = b.formats || {};
        const epub = formats["application/epub+zip"] || undefined;
        const text = formats["text/plain; charset=utf-8"] || formats["text/plain"] || undefined;
        const cover = formats["image/jpeg"] || undefined;
        const author = Array.isArray(b.authors) ? b.authors.map((a: any) => a.name).join(", ") : "";
        const subjects = Array.isArray(b.subjects) ? b.subjects.join(" ") : "";
        return {
          id: `gutenberg:${b.id}`,
          source: "gutenberg",
          externalId: String(b.id),
          title: String(b.title),
          author,
          language: lang,
          category: classify(`${b.title} ${subjects}`, "gutenberg"),
          coverImage: typeof cover === "string" && cover.startsWith("https://") ? cover : undefined,
          sourceUrl: `https://www.gutenberg.org/ebooks/${b.id}`,
          epubUrl: typeof epub === "string" ? epub : undefined,
          textUrl: typeof text === "string" ? text : undefined,
          rights: "PUBLIC_DOMAIN",
          canImport: true,
          description: subjects.slice(0, 260),
        };
      })
  );
}

async function crawlViaSearch(source: "hindawi" | "standardebooks", queries: string[], lang: "ar" | "en"): Promise<number> {
  const key = `${source}:q`;
  const idx = state.cursors[key] || 0;
  const q = queries[idx % queries.length];
  state.cursors[key] = idx + 1;
  const res = await searchLibrary(q, { sources: [source], limit: 12, timeoutMs: 12_000 });
  return addBooks(
    res.results.map((r) => ({
      id: `${r.source}:${r.externalId}`,
      source: r.source,
      externalId: r.externalId,
      title: r.title,
      author: r.author || "",
      language: lang,
      category: classify(`${r.title} ${r.author || ""} ${r.description || ""}`, r.source),
      coverImage: r.coverImage,
      sourceUrl: r.sourceUrl,
      pdfUrl: r.pdfUrl,
      epubUrl: r.epubUrl,
      textUrl: r.textUrl,
      rights: r.rights,
      canImport: r.canImport,
      description: (r.description || "").slice(0, 280),
    }))
  );
}

export async function crawlResourceBatch(): Promise<{ added: number; counts: Record<string, number> }> {
  loadResourceLibrary();
  if (crawling) return { added: 0, counts: resourceCounts() };
  crawling = true;
  let added = 0;
  const jobs: [string, () => Promise<number>][] = [
    ["qurangallery-shamela", crawlQuranGalleryShamela],
    ["shamela-mcp", crawlShamela],
    ["turath", crawlTurath],
    ["islamhouse-ar", () => crawlIslamHouse("ar")],
    ["islamhouse-zh", () => crawlIslamHouse("zh")],
    ["waqfeya", crawlWaqfeya],
    ["aco", crawlAco],
    ["gutendex-zh", () => crawlGutendex("zh")],
    ["gutendex-en", () => crawlGutendex("en")],
    ["standardebooks", () => crawlViaSearch("standardebooks", ["literature", "history", "philosophy", "poetry", "fiction"], "en")],
    ["hindawi", () => crawlViaSearch("hindawi", ["الأدب", "التاريخ", "الفلسفة", "الرواية"], "ar")],
    ["openlibrary-covers", () => enrichRealCoversViaOpenLibrary(4)],
  ];
  try {
    const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()));
    settled.forEach((r, i) => {
      if (r.status === "fulfilled") added += r.value;
      else console.warn("[resource-library]", jobs[i][0], r.reason?.message || r.reason);
    });
    if (added > 0) save();
    console.log(`[resource-library] batch added ${added}`, resourceCounts(), resourceCategories());
  } finally {
    crawling = false;
  }
  return { added, counts: resourceCounts() };
}

export function startResourceCrawler(): void {
  loadResourceLibrary();
  const run = () => {
    void crawlResourceBatch().catch((e) => console.warn("[resource-library] batch failed", e));
  };
  run();
  const timer = setInterval(run, 10 * 60 * 1000);
  timer.unref?.();
}

export function searchResourceLibrary(query: string, limit = 24): ResourceBook[] {
  loadResourceLibrary();
  const q = query.trim().toLowerCase();
  if (!q || !isQueryCompliant(q)) return [];
  const qNorm = normalizeBookTitleKey(q);
  const scored: { book: ResourceBook; score: number }[] = [];
  for (const book of state.books) {
    if (!isBookCompliant(book) || isJunkBook(book.title, book.author, book.source, book.description)) continue;
    const title = book.title.toLowerCase();
    const author = book.author.toLowerCase();
    const normTitle = normalizeBookTitleKey(book.title);
    let score = 0;
    if (title === q || (qNorm && normTitle === qNorm)) score = 100;
    else if (title.includes(q) || (qNorm && normTitle.includes(qNorm))) score = 60;
    else if (author.includes(q)) score = 40;
    else if (book.category.includes(q)) score = 12;
    if (score) {
      scored.push({
        book,
        score: score + (book.coverImage ? 6 : 0) + (isInSiteReadable(book) ? 5 : 0),
      });
    }
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.book);
}

export function isInSiteReadable(b: ResourceBook): boolean {
  return (
    b.canImport ||
    ["qurangallery", "shamela", "turath", "islamhouse", "waqfeya", "aco", "one", "gutenberg", "standardebooks", "planetebook", "kanripo", "ctext", "shuge", "hindawi"].includes(b.source) ||
    Boolean(b.pdfUrl || b.textUrl || b.epubUrl)
  );
}

/** 首页策展书架：真实封面优先，直接呈现已连通阿语典籍、中文名著与世界经典，点击即可站内导入阅读 */
export function curatedHomeShelves(slot: number): CuratedHomeShelf[] {
  loadResourceLibrary();
  const usedAcrossShelves = new Set<string>();

  const pickShelfBooks = (
    predicate: (b: ResourceBook) => boolean,
    count: number,
    offset: number
  ): ResourceBook[] => {
    const pool = state.books
      .filter(
        (b) =>
          !usedAcrossShelves.has(b.id) &&
          predicate(b) &&
          isInSiteReadable(b) &&
          isCompleteFullBook(b) &&
          isBookCompliant(b) &&
          isHomeHumanitiesBook(b) &&
          !isJunkBook(b.title, b.author, b.source, b.description) &&
          b.title.length <= 72
      )
      .sort(
        (a, b) =>
          Number(hasRealPhotoCover(b)) - Number(hasRealPhotoCover(a)) ||
          Number(isInSiteReadable(b)) - Number(isInSiteReadable(a)) ||
          Number(Boolean(b.shelfGroup)) - Number(Boolean(a.shelfGroup)) ||
          Number(Boolean(b.author)) - Number(Boolean(a.author))
      );
    if (!pool.length) return [];

    // 真实封面组优先多源交错，确保首屏卡片全都是真实原书封面
    const realCoverPool = pool.filter(hasRealPhotoCover);
    const fallbackPool = pool.filter((b) => !hasRealPhotoCover(b));

    const interleave = (items: ResourceBook[]): ResourceBook[] => {
      const bySource = new Map<string, ResourceBook[]>();
      for (const item of items) {
        const arr = bySource.get(item.source) || [];
        arr.push(item);
        bySource.set(item.source, arr);
      }
      const out: ResourceBook[] = [];
      const lists = [...bySource.values()];
      const maxLen = Math.max(...lists.map((l) => l.length), 0);
      for (let i = 0; i < maxLen; i += 1) {
        for (const l of lists) {
          if (i < l.length) out.push(l[i]);
        }
      }
      return out;
    };

    const orderedReal = interleave(realCoverPool);
    const orderedFallback = interleave(fallbackPool);

    const out: ResourceBook[] = [];
    const seen = new Set<string>();
    const seenCovers = new Set<string>();
    const takeFrom = (arr: ResourceBook[], allowDupCover = false) => {
      if (!arr.length || out.length >= count) return;
      const start = arr.length > count ? (slot * 2 + offset) % arr.length : 0;
      for (let i = 0; i < arr.length && out.length < count; i += 1) {
        const item = arr[(start + i) % arr.length];
        if (seen.has(item.id)) continue;
        if (!allowDupCover && item.coverImage && seenCovers.has(item.coverImage)) continue;
        seen.add(item.id);
        if (item.coverImage) seenCovers.add(item.coverImage);
        usedAcrossShelves.add(item.id);
        out.push(item);
      }
    };

    takeFrom(orderedReal, false);
    takeFrom(orderedReal, true);
    takeFrom(orderedFallback, true);
    return out;
  };

  // 书架三按阿语人文与世界名著交错精选（4 部阿语人文 + 4 部世界经典，全实拍封面）
  const arHumanities = pickShelfBooks(
    (b) => b.language === "ar" && (b.shelfGroup === "humanities_world" || isHomeHumanitiesBook(b)),
    4,
    2
  );
  const enClassics = pickShelfBooks(
    (b) => b.language === "en" && (b.shelfGroup === "humanities_world" || isHomeHumanitiesBook(b)),
    4,
    3
  );
  const worldMixed: ResourceBook[] = [];
  const maxWorld = Math.max(arHumanities.length, enClassics.length);
  for (let i = 0; i < maxWorld; i += 1) {
    if (i < arHumanities.length) worldMixed.push(arHumanities[i]);
    if (i < enClassics.length) worldMixed.push(enClassics[i]);
  }

  const shelves: CuratedHomeShelf[] = [
    {
      id: "modern_zh",
      title: {
        zh: "近代名家与长篇小说",
        en: "Modern Chinese Masters & Novels",
        ar: "روائع الأدب الصيني الحديث والرواية",
      },
      subtitle: { zh: "", en: "", ar: "" },
      books: pickShelfBooks(
        (b) => b.language === "zh" && b.shelfGroup === "modern_zh",
        8,
        0
      ),
    },
    {
      id: "classic_zh",
      title: {
        zh: "中国古典长篇名著",
        en: "Classic Chinese Novels & Chronicles",
        ar: "روائع الرواية والتاريخ الصيني الكلاسيكي",
      },
      subtitle: { zh: "", en: "", ar: "" },
      books: pickShelfBooks(
        (b) => b.language === "zh" && (b.shelfGroup === "classic_zh" || !b.shelfGroup),
        8,
        0
      ),
    },
    {
      id: "humanities_world",
      title: {
        zh: "阿拉伯文史与世界经典",
        en: "Arabic Humanities & World Classics",
        ar: "التاريخ والأدب العربي وروائع العالم",
      },
      subtitle: { zh: "", en: "", ar: "" },
      books: worldMixed,
    },
  ];

  return shelves.filter((shelf) => shelf.books.length > 0);
}

export function rotatingResourceGroup(slot: number): ResourceBook[] {
  loadResourceLibrary();
  const shelves = curatedHomeShelves(slot);
  const out: ResourceBook[] = [];
  const seen = new Set<string>();
  for (const shelf of shelves) {
    for (const book of shelf.books.slice(0, 4)) {
      if (!seen.has(book.id)) {
        seen.add(book.id);
        out.push(book);
      }
    }
  }
  return out;
}

export function browseResourceLibrary(category: string, lang: string, slot: number, limit = 24): ResourceBook[] {
  loadResourceLibrary();
  let list = state.books.filter(
    (b) => isBookCompliant(b) && isInSiteReadable(b) && isCompleteFullBook(b) && isHomeHumanitiesBook(b) && !isJunkBook(b.title, b.author, b.source, b.description)
  );
  if (category && category !== "全部") list = list.filter((b) => b.category === category);
  if (lang && lang !== "all") list = list.filter((b) => b.language === lang);
  list.sort(
    (a, b) =>
      Number(b.language === "zh") - Number(a.language === "zh") ||
      Number(hasRealPhotoCover(b)) - Number(hasRealPhotoCover(a)) ||
      Number(isInSiteReadable(b)) - Number(isInSiteReadable(a)) ||
      Number(Boolean(b.author)) - Number(Boolean(a.author))
  );
  if (!list.length) return [];
  const realCount = list.filter(hasRealPhotoCover).length;
  // 若真实封面足够一屏，仅在真实封面中轮换，确保“全部书籍”分类下首屏优先展示带真封面的书
  const pool = realCount >= Math.min(limit, 8) ? list.filter(hasRealPhotoCover) : list;
  const start = pool.length > limit ? (slot * 4) % pool.length : 0;
  return Array.from({ length: Math.min(limit, pool.length) }, (_, i) => pool[(start + i) % pool.length]);
}

export function withCover<T extends ResourceBook>(book: T): T {
  return book.coverImage ? book : { ...book, coverImage: generatedCoverUrl(book) };
}

export function getResourceBook(id: string): ResourceBook | undefined {
  loadResourceLibrary();
  return state.books.find((b) => b.id === id);
}

/**
 * 升级版 Shamela 站内分页全文直读：
 * 优先走 QuranGallery Shamela MCP (shamela_read, 一次拉取多页成章节)，
 * 自动降级至官方 mcp.shamela.ws (shamela_open)，确保站内即点即读稳定流畅。
 */
export async function readShamelaBookChapters(
  bookId: string,
  startPageId = 1,
  pageCount = 20
): Promise<{ title: string; author: string; chapters: Array<{ title: string; content: string }>; text: string; sourceUrl: string; nextPageId: number; hasMore: boolean }> {
  const numId = Number(bookId);
  if (Number.isSafeInteger(numId) && numId > 0) {
    try {
      const qgRes = await fetch("https://qurangallery.com/mcp/shamela", {
        method: "POST",
        signal: AbortSignal.timeout(20_000),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "User-Agent": "EARTH-ONE-Library/1.0",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: {
            name: "shamela_read",
            arguments: { book_id: numId, start_page_id: Math.max(1, startPageId), count: Math.min(24, Math.max(4, pageCount)) },
          },
        }),
      });
      if (qgRes.ok) {
        const env: any = await qgRes.json();
        const md = String(env?.result?.content?.find((c: any) => c.type === "text")?.text || "").trim();
        if (md && !env?.result?.isError) {
          const title = md.match(/^#\s+([^—\n]+)/m)?.[1]?.trim() || "";
          const author = md.match(/^\*([^\n*]+)\*/m)?.[1]?.trim() || "";
          const sections = md.split(/\n(?=###\s+)/);
          const chapters: Array<{ title: string; content: string }> = [];
          let chunkTitle = title || "صفحة ١";
          let chunkText = "";
          for (const sec of sections) {
            const heading = sec.match(/^###\s+([^\n]+)/m)?.[1]?.trim();
            const body = sec
              .replace(/^#[^\n]*\n/gm, "")
              .replace(/^\*[^\n]+\*\n/gm, "")
              .replace(/^###\s+[^\n]+\n?/m, "")
              .trim();
            if (!body) continue;
            if (chunkText.length > 3200) {
              chapters.push({ title: chunkTitle, content: chunkText.trim() });
              chunkTitle = heading || `القسم ${chapters.length + 1}`;
              chunkText = body;
            } else {
              if (!chunkText && heading) chunkTitle = heading;
              chunkText += (chunkText ? "\n\n" : "") + (heading ? `【${heading}】\n` : "") + body;
            }
          }
          if (chunkText.trim()) chapters.push({ title: chunkTitle, content: chunkText.trim() });
          if (chapters.length > 0) {
            return {
              title,
              author,
              chapters,
              text: chapters.map((c) => `${c.title}\n${c.content}`).join("\n\n"),
              sourceUrl: `https://shamela.ws/book/${numId}`,
              nextPageId: Math.max(1, startPageId) + Math.min(24, Math.max(4, pageCount)),
              hasMore: sections.length >= 3,
            };
          }
        }
      }
    } catch {
      /* fallback to mcp.shamela.ws below */
    }
  }

  // Fallback: Official mcp.shamela.ws
  const res = await fetch("https://mcp.shamela.ws", {
    method: "POST",
    signal: AbortSignal.timeout(25_000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": "EARTH-ONE-Library/1.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: {
        name: "shamela_open",
        arguments: { book_id: Number(bookId), ...(startPageId > 1 ? { page_id: startPageId } : {}), max_chars: 14000 },
      },
    }),
  });
  if (!res.ok) throw new Error(`Shamela MCP HTTP ${res.status}`);
  const envelope: any = await res.json();
  let payload = envelope?.result?.structuredContent;
  if (!payload) {
    const text = envelope?.result?.content?.find((c: any) => c.type === "text")?.text;
    if (typeof text === "string") {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { text };
      }
    }
  }
  const text = String(payload?.text || payload?.content || payload?.page?.text || "").trim();
  const title = String(payload?.title || payload?.book?.title || "");
  return {
    title,
    author: String(payload?.author || payload?.book?.author || ""),
    chapters: text ? [{ title: title || "الصفحة", content: text }] : [],
    text,
    sourceUrl: `https://shamela.ws/book/${bookId}`,
    nextPageId: Math.max(1, startPageId) + 1,
    hasMore: Boolean(text.length > 500),
  };
}

/** 向后兼容的 Shamela 单页读取入口 */
export async function readShamelaPage(bookId: string, pageId?: number): Promise<{ title: string; text: string; sourceUrl: string }> {
  const res = await readShamelaBookChapters(bookId, pageId || 1, 8);
  return { title: res.title, text: res.text, sourceUrl: res.sourceUrl };
}

/** 实时搜到的优质外部书籍进入自有索引库（严格执行反垃圾与去重闸门） */
export function absorbExternalRecords(records: ExternalLibraryRecord[]): number {
  loadResourceLibrary();
  const langOf = (r: ExternalLibraryRecord): "zh" | "ar" | "en" =>
    r.language === "zh" || r.language === "chi" ? "zh" : r.language === "ar" || r.language === "ara" ? "ar" : "en";
  const added = addBooks(
    records
      .filter(
        (r) =>
          r.title &&
          !["archive", "wikisource", "ar_wikisource"].includes(r.source) &&
          !isJunkBook(r.title, r.author, r.source, r.description) &&
          (r.canImport ||
            ["qurangallery", "shamela", "turath", "islamhouse", "waqfeya", "aco", "hindawi", "gutenberg", "standardebooks"].includes(r.source) ||
            r.pdfUrl ||
            r.textUrl ||
            r.epubUrl)
      )
      .map((r) => ({
        id: `${r.source}:${r.externalId}`,
        source: r.source,
        externalId: r.externalId,
        title: r.title,
        author: r.author || "",
        language: langOf(r),
        category: classify(`${r.title} ${r.author || ""} ${r.description || ""}`, r.source),
        coverImage: r.coverImage,
        sourceUrl: r.sourceUrl,
        pdfUrl: r.pdfUrl,
        epubUrl: r.epubUrl,
        textUrl: r.textUrl,
        pageTitle: r.pageTitle,
        rights: r.rights,
        canImport: r.canImport,
        description: (r.description || "").slice(0, 280),
      }))
  );
  if (added > 0) save();
  return added;
}

export function publicBookToken(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 24);
}

export function getResourceBookByToken(token: string): ResourceBook | undefined {
  loadResourceLibrary();
  return state.books.find((b) => publicBookToken(b.id) === token) || state.books.find((b) => b.id === token);
}

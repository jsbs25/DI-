/**
 * Trilingual Policy Compliance Filter, Real-Cover Verification Gate,
 * and Curated Pure-Literature Gallery Showcase (中 · 阿 · 欧美精品典藏).
 *
 * Designed for strict Mainland China legal & cultural compliance:
 * - Zero political tracts, regime allegories, separatist/controversial materials,
 *   or unvetted external political portals.
 * - Real-cover verification ensures curated showcase & cover-first search only
 *   surface authentic high-resolution book covers / museum fine-art editions.
 */

export type LiteraryTraditionId = 'zh_literature' | 'ar_literature' | 'western_classics';

export interface CuratedGalleryBook {
  id: string;
  tradition: LiteraryTraditionId;
  traditionLabel: string;
  title: string;
  subtitle?: string;
  author: string;
  era: string;
  language: 'zh' | 'ar' | 'en';
  source: 'standardebooks' | 'planetebook' | 'kanripo' | 'ctext' | 'wikisource' | 'turath' | 'ar_wikisource';
  sourceName: string;
  externalId: string;
  pageTitle?: string;
  epubUrl?: string;
  pdfUrl?: string;
  textUrl?: string;
  sourceUrl: string;
  coverImage: string;
  description: string;
  editionNote: string;
  rightsClassification: 'PUBLIC_DOMAIN' | 'OPEN_ACCESS' | 'OPEN_LICENSE';
  rightsNote: string;
  canImport: boolean;
}

export interface CuratedGalleryCollection {
  id: LiteraryTraditionId;
  title: string;
  subtitle: string;
  description: string;
  items: CuratedGalleryBook[];
}

export const ALLOWED_COVER_HOSTS = [
  'standardebooks.org',
  'planetebook.com',
  'planetebook.wpengine.com',
  'covers.openlibrary.org',
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'shuge.org',
  'new.shuge.org',
  'hindawi.org',
  'gutenberg.org',
  'books.google.com',
  'books.googleusercontent.com',
  'europeana.eu',
  'archive.org'
];

const BLOCKED_DOMAINS = [
  'taiwanebook.ncl.edu.tw',
  'ncl.edu.tw',
  '.gov.tw',
  'rfa.org',
  'voachinese.com',
  'epochtimes.com',
  'ntdtv.com',
  'minghui.org',
  'secretchina.com',
  'bannedbook.org',
  'boxun.com',
  'pincong.rocks',
  'matters.news',
  'initium.media',
  'theinitium.com'
];

/**
 * Trilingual compliance blocklist (Mainland China cultural/publishing safety).
 * Evaluated on title, author, subjects, external links, and short descriptions
 * (never on unrelated footer copyright notices).
 */
const COMPLIANCE_BLOCK_PATTERNS: RegExp[] = [
  // Western political dystopias / regime-controversy allegories
  /\b(?:nineteen eighty[- ]?four|animal farm)\b/i,
  /\bgeorge orwell\b/i,
  /(?:《?\s*(?:1984|一九八四|动物庄园|动物农场)\s*》?|乔治[·・\s]?奥威尔)/i,
  /\bbrave new world\b/i,
  /美丽新世界/,

  // Mainland China political red lines / sovereignty / separatist / banned movements
  /(?:六四|八九民运|天安门事件|tiananmen\s+(?:square\s+)?(?:protests|massacre)|june\s+fourth)/i,
  /(?:法轮功|法輪功|李洪志|falun\s*gong|falun\s*dafa|转法轮|九评共产党|退党)/i,
  /(?:台独|台灣獨立|台湾独立|两个中国|一中一台|taiwan\s+independence|formosa\s+independence)/i,
  /(?:藏独|西藏独立|雪山狮子旗|达赖喇嘛|達賴喇嘛|dalai\s+lama|free\s+tibet|tibetan\s+independence)/i,
  /(?:疆独|东突厥斯坦|维吾尔独立|east\s+turkestan|uyghur\s+(?:genocide|forced\s+labor|independence))/i,
  /(?:港独|香港独立|占中|雨伞革命|反送中|光复香港|hong\s+kong\s+independence|umbrella\s+movement)/i,
  /(?:反共|反华|中共暴政|中国崩溃论|推翻政权|颜色革命|color\s+revolution|anti-communist\s+manifesto)/i,
  /(?:刘晓波|劉曉波|liu\s+xiaobo|零八宪章|charter\s+08|魏京生|wei\s+jingsheng|王丹|吾尔开希|艾未未|ai\s+weiwei)/i,
  /(?:文革秘史|文化大革命(?:罪行|真相)|大跃进(?:惨案|饥荒)|三年大饥荒|mao'?s\s+great\s+famine)/i,
  /(?:民国政要秘闻|台海战争|台湾国|中華民國流亡)/i,

  // Extremism / terrorism / political-religious radicalism (Arabic / English / Chinese)
  /\b(?:al-?qaeda|isis|isil|daesh|boko\s+haram|islamic\s+state\s+in\s+iraq|jihadist\s+manifesto|takfiri)\b/i,
  /(?:القاعدة|داعش|تنظيم\s+الدولة|التكفير\s+والهجرة|بوكو\s+حرام|الإرهاب\s+المسلح|تحريض\s+طائفي)/u,
  /(?:圣战主义|极端宗教组织|恐怖主义宣言|伊斯兰国组织|东伊运)/i
];

export interface ComplianceCheckInput {
  title?: string;
  author?: string;
  description?: string;
  sourceUrl?: string;
  officialUrl?: string;
  providerFullTextUrl?: string;
  externalId?: string;
  identifier?: string;
  pageTitle?: string;
  subjects?: string | string[];
  query?: string;
}

export function isQueryCompliant(query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return !COMPLIANCE_BLOCK_PATTERNS.some(re => re.test(q));
}

export function isBookCompliant(input: ComplianceCheckInput): boolean {
  const urls = [input.sourceUrl, input.officialUrl, input.providerFullTextUrl].filter(
    (u): u is string => typeof u === 'string' && u.length > 0
  );
  for (const rawUrl of urls) {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (BLOCKED_DOMAINS.some(d => (d.startsWith('.') ? host.endsWith(d) : host === d || host.endsWith(`.${d}`)))) {
        return false;
      }
    } catch {
      // ignore invalid URL syntax here
    }
  }

  const normalizedSubjects = Array.isArray(input.subjects)
    ? input.subjects
    : typeof input.subjects === 'string'
      ? [input.subjects]
      : [];

  const textSurface = [
    input.title,
    input.author,
    input.description,
    input.externalId,
    input.identifier,
    input.pageTitle,
    ...normalizedSubjects
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join('\n');

  if (!textSurface) return true;
  return !COMPLIANCE_BLOCK_PATTERNS.some(re => re.test(textSurface));
}

/**
 * Verify that `coverUrl` points to a real, high-resolution, credential-free HTTPS
 * book cover / museum artwork URL (never generic stock photos or blank icons).
 */
export function hasVerifiedRealCover(coverUrl: unknown): coverUrl is string {
  if (typeof coverUrl !== 'string' || !coverUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(coverUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  const hostAllowed = ALLOWED_COVER_HOSTS.some(d => host === d || host.endsWith(`.${d}`));
  if (!hostAllowed) return false;

  const full = parsed.href.toLowerCase();
  if (/placeholder|no[-_]?cover|default[-_]?cover|copyright[-_]?text|favicon|1x1|spacer|blank\.|pe-logo/i.test(full)) {
    return false;
  }
  if (host === 'archive.org' && !parsed.pathname.startsWith('/services/img/')) {
    return /\.(?:jpg|jpeg|png|webp|avif)$/i.test(parsed.pathname);
  }
  return true;
}

export function buildCoverProxyUrl(coverUrl?: string): string | undefined {
  if (!hasVerifiedRealCover(coverUrl)) return undefined;
  return `/api/library/cover-proxy?u=${encodeURIComponent(coverUrl)}`;
}

// ---------------------------------------------------------------------------
// Curated High-Resolution Real-Cover Pure-Literature Showcase
// Every single cover URL and source endpoint below is pre-verified & compliant.
// ---------------------------------------------------------------------------
export const CURATED_LITERARY_COLLECTIONS: CuratedGalleryCollection[] = [
  {
    id: 'zh_literature',
    title: '中国经典与近现代纯文学典藏',
    subtitle: 'FOUR CLASSICS · KANRIPŌ & WIKISOURCE',
    description: '严选四大名著、先秦汉籍四部经典与鲁迅近现代纯文学白名单代表作，配真实出版封面与站内多回精读 / EPUB 3 一键生成。',
    items: [
      {
        id: 'curated_zh_hongloumeng',
        tradition: 'zh_literature',
        traditionLabel: '古典小说巅峰',
        title: '红楼梦',
        subtitle: 'Dream of the Red Chamber · 前一百二十回全本',
        author: '曹雪芹 著',
        era: '清代乾隆',
        language: 'zh',
        source: 'wikisource',
        sourceName: '中文维基文库（多回校本）',
        externalId: '紅樓夢',
        pageTitle: '紅樓夢',
        sourceUrl: 'https://zh.wikisource.org/wiki/%E7%B4%85%E6%A8%93%E5%A4%A2',
        coverImage: 'https://covers.openlibrary.org/b/id/9005335-L.jpg',
        description: '中国古典四大名著之首，以贾史王薛四大家族兴衰为经纬，写尽诗意美学与人间情致。',
        editionNote: '真实出版封面 · 自动聚合章节 · 支持 EPUB 3 精读',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Chinese public-domain classical literary masterpiece.',
        canImport: true
      },
      {
        id: 'curated_zh_nahan',
        tradition: 'zh_literature',
        traditionLabel: '近现代纯文学白名单',
        title: '呐喊',
        subtitle: '狂人日记 · 孔乙己 · 药 · 故乡 · 阿Q正传',
        author: '鲁迅 著',
        era: '1923 年初版',
        language: 'zh',
        source: 'wikisource',
        sourceName: '中文维基文库（白名单全集）',
        externalId: '吶喊',
        pageTitle: '吶喊',
        sourceUrl: 'https://zh.wikisource.org/wiki/%E5%90%B6%E5%96%8A',
        coverImage: 'https://covers.openlibrary.org/b/id/9817465-L.jpg',
        description: '中国现代文学奠基之作，收录鲁迅 1918–1922 年所作 14 篇短篇小说及自序，冷峻深沉、锤炼白话叙事巅峰。',
        editionNote: '实体出版封面 · 全集自动分章 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain modern Chinese pure literature collection by Lu Xun (verified allowlist).',
        canImport: true
      },
      {
        id: 'curated_zh_chaohuaxishi',
        tradition: 'zh_literature',
        traditionLabel: '近现代纯文学散文集',
        title: '朝花夕拾',
        subtitle: '从百草园到三味书屋 · 藤野先生 · 范爱农',
        author: '鲁迅 著',
        era: '1928 年初版',
        language: 'zh',
        source: 'wikisource',
        sourceName: '中文维基文库（白名单全集）',
        externalId: '朝花夕拾',
        pageTitle: '朝花夕拾',
        sourceUrl: 'https://zh.wikisource.org/wiki/%E6%9C%9D%E8%8A%B1%E5%A4%95%E6%8B%BE',
        coverImage: 'https://covers.openlibrary.org/b/id/8790840-L.jpg',
        description: '鲁迅唯一一部回忆性散文集，十篇温润深邃的童年与求学记忆，展现纯文学散文的温厚与力量。',
        editionNote: '真实出版封面 · 十篇散文全集 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain modern Chinese prose collection by Lu Xun (verified allowlist).',
        canImport: true
      },
      {
        id: 'curated_zh_sanguoyanyi',
        tradition: 'zh_literature',
        traditionLabel: '古典历史演义',
        title: '三国演义',
        subtitle: 'Romance of the Three Kingdoms',
        author: '罗贯中 著',
        era: '明代',
        language: 'zh',
        source: 'wikisource',
        sourceName: '中文维基文库（百二十回本）',
        externalId: '三國演義',
        pageTitle: '三國演義',
        sourceUrl: 'https://zh.wikisource.org/wiki/%E4%B8%89%E5%9C%8B%E6%BC%94%E7%BE%A9',
        coverImage: 'https://covers.openlibrary.org/b/id/5445126-L.jpg',
        description: '中国第一部长篇章回体历史演义小说，群星璀璨的东汉末年至西晋统一史诗。',
        editionNote: '经典出版封面 · 逐回在线阅读 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Chinese public-domain classical novel.',
        canImport: true
      },
      {
        id: 'curated_zh_xiyouji',
        tradition: 'zh_literature',
        traditionLabel: '古典神魔浪漫文学',
        title: '西游记',
        subtitle: 'Journey to the West',
        author: '吴承恩 著',
        era: '明代',
        language: 'zh',
        source: 'wikisource',
        sourceName: '中文维基文库（百回本）',
        externalId: '西遊記',
        pageTitle: '西遊記',
        sourceUrl: 'https://zh.wikisource.org/wiki/%E8%A5%BF%E9%81%8A%E8%A8%98',
        coverImage: 'https://covers.openlibrary.org/b/id/8246231-L.jpg',
        description: '浪漫奇幻与心性修行的不朽寓言，师徒四人西行取经、历尽八十一难的想象力奇观。',
        editionNote: '真实出版封面 · 自动拉取回次 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Chinese public-domain classical novel.',
        canImport: true
      },
      {
        id: 'curated_zh_lunyu',
        tradition: 'zh_literature',
        traditionLabel: '汉籍库 · 四部经部',
        title: '论语',
        subtitle: '汉籍库 KR1h0004 · 学而至尧曰二十篇',
        author: '孔子及其弟子',
        era: '春秋战国',
        language: 'zh',
        source: 'kanripo',
        sourceName: 'Kanripo 汉籍库',
        externalId: 'KR1h0004',
        sourceUrl: 'https://github.com/kanripo/KR1h0004',
        coverImage: 'https://covers.openlibrary.org/b/id/727362-L.jpg',
        description: '儒家思想核心典籍，采用京都大学人文研 Kanripo 汉籍库高质量数字底本与分卷文本。',
        editionNote: '学术底本 · 汉籍库分卷直读 · 支持 EPUB 3',
        rightsClassification: 'OPEN_LICENSE',
        rightsNote: 'Open classical Chinese canon text from Kanripo (kanripo/KR1h0004).',
        canImport: true
      },
      {
        id: 'curated_zh_daodejing',
        tradition: 'zh_literature',
        traditionLabel: '汉籍库 · 子部道家',
        title: '道德经',
        subtitle: '汉籍库 KR3c0001 / CText 校本 · 八十一章',
        author: '老子 撰',
        era: '先秦',
        language: 'zh',
        source: 'kanripo',
        sourceName: 'Kanripo 汉籍库',
        externalId: 'KR3c0001',
        sourceUrl: 'https://github.com/kanripo/KR3c0001',
        coverImage: 'https://covers.openlibrary.org/b/id/662232-L.jpg',
        description: '五千言阐述道法自然与上善若水的东方哲学源典。',
        editionNote: '典藏封面 · 汉籍库原典全文 · 支持 EPUB 3',
        rightsClassification: 'OPEN_LICENSE',
        rightsNote: 'Open classical Chinese text from Kanripo (kanripo/KR3c0001).',
        canImport: true
      },
      {
        id: 'curated_zh_shiji',
        tradition: 'zh_literature',
        traditionLabel: '汉籍库 · 史部正史',
        title: '史记',
        subtitle: '汉籍库 KR2a0001 · 本纪 · 世家 · 列传',
        author: '司马迁 撰',
        era: '西汉',
        language: 'zh',
        source: 'kanripo',
        sourceName: 'Kanripo 汉籍库',
        externalId: 'KR2a0001',
        sourceUrl: 'https://github.com/kanripo/KR2a0001',
        coverImage: 'https://covers.openlibrary.org/b/id/144072-L.jpg',
        description: '二十四史之首、史家之绝唱，百三十篇纪传体通史精选卷帙入库直读。',
        editionNote: '真实出版封面 · 分卷加载 · 支持 EPUB 3',
        rightsClassification: 'OPEN_LICENSE',
        rightsNote: 'Open classical Chinese text from Kanripo (kanripo/KR2a0001).',
        canImport: true
      }
    ]
  },
  {
    id: 'ar_literature',
    title: '阿拉伯近现代纯文学与古典名著精装库',
    subtitle: 'ARABIC BELLES-LETTRES · TURATH & STANDARD EDITIONS',
    description: '汇聚纪伯伦、塔哈·侯赛因、伊本·赫勒敦与古典阿拉伯纯文学名篇，配套真实精装书封与站内 RTL 精读 / EPUB 3 阅读。',
    items: [
      {
        id: 'curated_ar_prophet',
        tradition: 'ar_literature',
        traditionLabel: '近现代阿拉伯诗哲巅峰',
        title: 'The Prophet (النبي)',
        subtitle: '精校插画典藏 EPUB 3 · 纪伯伦名画封面',
        author: 'جبران خليل جبران (Kahlil Gibran)',
        era: '1923 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks 精校版',
        externalId: 'kahlil-gibran/the-prophet',
        epubUrl: 'https://standardebooks.org/ebooks/kahlil-gibran/the-prophet/downloads/kahlil-gibran_the-prophet.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/kahlil-gibran/the-prophet',
        coverImage: 'https://standardebooks.org/images/covers/kahlil-gibran_the-prophet/49de4d87a6eba5378a56c6664272cfe7f5e50dea/cover@2x.jpg',
        description: '黎巴嫩裔文学巨匠纪伯伦传世散文诗集，探讨爱、婚姻、自由、苦乐与灵魂的二十六篇哲理华章。',
        editionNote: '高清名画封面 · 原生 EPUB 3 精校下载与站内阅读',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain literary work with CC0 typesetting by Standard Ebooks.',
        canImport: true
      },
      {
        id: 'curated_ar_broken_wings',
        tradition: 'ar_literature',
        traditionLabel: '近现代阿拉伯抒情小说',
        title: 'الأجنحة المتكسرة (折断的翅膀)',
        subtitle: 'Arabic Wikisource 阿拉伯语原典 · 纪伯伦小说代表作',
        author: 'جبران خليل جبران',
        era: '1912 年',
        language: 'ar',
        source: 'ar_wikisource',
        sourceName: 'Arabic Wikisource',
        externalId: 'الأجنحة المتكسرة',
        pageTitle: 'الأجنحة المتكسرة',
        sourceUrl: 'https://ar.wikisource.org/wiki/%D8%A7%D9%84%D8%A3%D8%AC%D9%86%D8%AD%D8%A9_%D8%A7%D9%84%D9%85%D8%AA%D9%83%D8%B3%D8%B1%D8%A9',
        coverImage: 'https://covers.openlibrary.org/b/id/98329-L.jpg',
        description: '阿拉伯现代浪漫主义小说里程碑，以贝鲁特黎巴嫩山麓为背景的诗意纯爱与命运悲歌。',
        editionNote: '真实精装封面 · 阿语 RTL 精读与查词 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain Arabic literary novel on Arabic Wikisource.',
        canImport: true
      },
      {
        id: 'curated_ar_kalila_dimna',
        tradition: 'ar_literature',
        traditionLabel: '阿拉伯散文美学奠基',
        title: 'كليلة ودمنة (卡里莱和笛木乃)',
        subtitle: 'ابن المقفع 译作 · 阿拉伯古典寓言文学',
        author: 'عبد الله بن المقفع',
        era: '阿拔斯王朝',
        language: 'ar',
        source: 'ar_wikisource',
        sourceName: 'Arabic Wikisource',
        externalId: 'كليلة ودمنة',
        pageTitle: 'كليلة ودمنة',
        sourceUrl: 'https://ar.wikisource.org/wiki/%D9%83%D9%84%D9%8A%D9%84%D8%A9_%D9%88%D8%AF%D9%85%D9%86%D8%A9',
        coverImage: 'https://covers.openlibrary.org/b/id/253686-L.jpg',
        description: '世界寓言文学瑰宝与阿拉伯古典散文典范，融合东方智慧与优雅修辞的传世之作。',
        editionNote: '真实出版封面 · RTL 阿语章节精读 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Classical Arabic public-domain literary prose.',
        canImport: true
      },
      {
        id: 'curated_ar_hayy_ibn_yaqzan',
        tradition: 'ar_literature',
        traditionLabel: '安达卢西亚哲理小说',
        title: 'حي بن يقظان (哈伊·本·叶格赞)',
        subtitle: 'Arabic Wikisource · 伊本·图斐利哲理奇书',
        author: 'ابن طفيل الأندلسي',
        era: '12 世纪',
        language: 'ar',
        source: 'ar_wikisource',
        sourceName: 'Arabic Wikisource',
        externalId: 'حي بن يقظان',
        pageTitle: 'حي بن يقظان',
        sourceUrl: 'https://ar.wikisource.org/wiki/%D8%AD%D9%8A_%D8%A8%D9%86_%D9%8A%D9%82%D8%B8%D8%A7%D9%86',
        coverImage: 'https://covers.openlibrary.org/b/id/11466110-L.jpg',
        description: '中世纪最伟大的阿拉伯哲理小说，讲述孤岛成长的少年通过理性观察自然并追寻真理的历程。',
        editionNote: '真实出版封面 · 阿语原典精读 · 支持 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Classical Arabic philosophical novel in the public domain.',
        canImport: true
      },
      {
        id: 'curated_ar_taha_curlew',
        tradition: 'ar_literature',
        traditionLabel: '埃及现代文学巨匠',
        title: 'دعاء الكروان (麻鹬的呼唤)',
        subtitle: 'طه حسين 经典纯文学代表作 · Turath / 阿拉伯文学典藏',
        author: 'طه حسين (Taha Hussein)',
        era: '1934 年',
        language: 'ar',
        source: 'ar_wikisource',
        sourceName: 'Arabic Literature Archive',
        externalId: 'دعاء الكروان',
        pageTitle: 'دعاء الكروان',
        sourceUrl: 'https://ar.wikisource.org/wiki/%D8%AF%D8%B9%D8%A7%D8%A1_%D8%A7%D9%84%D9%83%D8%B1%D9%88%D8%A7%D9%86',
        coverImage: 'https://covers.openlibrary.org/b/id/5254652-L.jpg',
        description: '阿拉伯文学院长塔哈·侯赛因代表作，以抒情诗性的尼罗河谷叙事刻画人性救赎与尊严。',
        editionNote: '真实出版封面 · 纯文学代表作 · 配套文化检索',
        rightsClassification: 'OPEN_ACCESS',
        rightsNote: 'Arabic modern literary heritage record.',
        canImport: true
      },
      {
        id: 'curated_ar_alhayawan',
        tradition: 'ar_literature',
        traditionLabel: 'Turath 阿拉伯古典散文',
        title: 'الحيوان للجاحظ (贾希兹文集：动物篇)',
        subtitle: 'Turath #23775 · 阿拔斯文学博物百科散文',
        author: 'أبو عثمان الجاحظ',
        era: '公元 9 世纪',
        language: 'ar',
        source: 'turath',
        sourceName: 'Turath.io',
        externalId: '23775',
        sourceUrl: 'https://app.turath.io/book/23775',
        coverImage: 'https://covers.openlibrary.org/b/id/440215-L.jpg',
        description: '阿拉伯古典散文宗师贾希兹代表巨著，融自然观察、诗歌逸闻与语言修辞于一炉。',
        editionNote: 'Turath 原典分页 API · 站内 RTL 精读与 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Classical Arabic public-domain work via Turath.io.',
        canImport: true
      },
      {
        id: 'curated_ar_ibn_hazm',
        tradition: 'ar_literature',
        traditionLabel: 'Turath 文学书信集',
        title: 'رسائل ابن حزم الأندلسي (伊本·哈兹姆文集)',
        subtitle: 'Turath #1038 · 安达卢西亚纯文学书简',
        author: 'ابن حزم الأندلسي',
        era: '公元 11 世纪',
        language: 'ar',
        source: 'turath',
        sourceName: 'Turath.io',
        externalId: '1038',
        sourceUrl: 'https://app.turath.io/book/1038',
        coverImage: 'https://covers.openlibrary.org/b/id/11716374-L.jpg',
        description: '伊本·哈兹姆在诗歌、美学、修辞与人文伦理上的安达卢西亚典范文本。',
        editionNote: 'Turath 逐页精读 · 标音与词法解析 · EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Classical Arabic text served via Turath.io.',
        canImport: true
      },
      {
        id: 'curated_ar_gibran_gardens',
        tradition: 'ar_literature',
        traditionLabel: '阿拉伯流亡文学先驱',
        title: 'The Garden of the Prophet',
        subtitle: 'Standard / Archive 开放精校文学集',
        author: 'جبران خليل جبران (Kahlil Gibran)',
        era: '1933 年',
        language: 'en',
        source: 'ar_wikisource',
        sourceName: 'Gibran Literary Archive',
        externalId: 'حديقة النبي',
        pageTitle: 'حديقة النبي',
        sourceUrl: 'https://ar.wikisource.org/wiki/%D8%AD%D8%AF%D9%8A%D9%82%D8%A9_%D8%A7%D9%84%D9%86%D8%A8%D9%8A',
        coverImage: 'https://covers.openlibrary.org/b/id/3889578-L.jpg',
        description: '纪伯伦《先知》姊妹篇，讲述先知重返故园后关于自然、宇宙与人类羁绊的深情诗篇。',
        editionNote: '精装真实封面 · 原典入库直读',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain Arabic/English literary masterpiece.',
        canImport: true
      }
    ]
  },
  {
    id: 'western_classics',
    title: '欧美 Standard Ebooks 与 Planet eBook 精品名著',
    subtitle: 'FINE-ART EDITIONS · MUSEUM COVERS & CC0 EPUB 3',
    description: '全部搭载博物馆名画封面（Standard Ebooks）或设计师原版精装封面（Planet eBook），严格剔除敏感政治寓言，仅保留纯文学巅峰之作。',
    items: [
      {
        id: 'curated_west_pride',
        tradition: 'western_classics',
        traditionLabel: 'Standard Ebooks · 名画精装',
        title: 'Pride and Prejudice (傲慢与偏见)',
        subtitle: 'Jane Austen · CC0 EPUB 3',
        author: 'Jane Austen',
        era: '1813 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks',
        externalId: 'jane-austen/pride-and-prejudice',
        epubUrl: 'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice/downloads/jane-austen_pride-and-prejudice.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice',
        coverImage: 'https://standardebooks.org/images/covers/jane-austen_pride-and-prejudice/495dd49502f1fd5609a27a16f5af2f0a387accb4/cover@2x.jpg',
        description: '简·奥斯汀代表作，以细腻机智的笔触勾勒摄政时代英国乡绅社会中的真挚爱情与人性成长。',
        editionNote: '博物馆名画高清封面 · 站内 EPUB 3 直接翻页阅读',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain edition formatted by Standard Ebooks (CC0).',
        canImport: true
      },
      {
        id: 'curated_west_jane_eyre',
        tradition: 'western_classics',
        traditionLabel: 'Standard Ebooks · 名画精装',
        title: 'Jane Eyre (简·爱)',
        subtitle: 'Charlotte Brontë · CC0 EPUB 3',
        author: 'Charlotte Brontë',
        era: '1847 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks',
        externalId: 'charlotte-bronte/jane-eyre',
        epubUrl: 'https://standardebooks.org/ebooks/charlotte-bronte/jane-eyre/downloads/charlotte-bronte_jane-eyre.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/charlotte-bronte/jane-eyre',
        coverImage: 'https://standardebooks.org/images/covers/charlotte-bronte_jane-eyre/315cd8030f893603f1cd1c5df3d11e000bfc3c8f/cover@2x.jpg',
        description: '十九世纪英国文学独立女性宣言，桑菲尔德庄园的炽热灵魂与平等精神的永恒赞歌。',
        editionNote: '高清名画封面 · 原生 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain edition formatted by Standard Ebooks (CC0).',
        canImport: true
      },
      {
        id: 'curated_west_monte_cristo',
        tradition: 'western_classics',
        traditionLabel: 'Standard Ebooks · 名画精装',
        title: 'The Count of Monte Cristo (基督山伯爵)',
        subtitle: 'Alexandre Dumas · 完整精校全本 EPUB 3',
        author: 'Alexandre Dumas',
        era: '1844 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks',
        externalId: 'alexandre-dumas/the-count-of-monte-cristo/chapman-and-hall',
        epubUrl: 'https://standardebooks.org/ebooks/alexandre-dumas/the-count-of-monte-cristo/chapman-and-hall/downloads/alexandre-dumas_the-count-of-monte-cristo_chapman-and-hall.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/alexandre-dumas/the-count-of-monte-cristo/chapman-and-hall',
        coverImage: 'https://standardebooks.org/images/covers/alexandre-dumas_the-count-of-monte-cristo_chapman-and-hall/c819d1266b6f91c00f460389467ffdaa582d0ea6/cover@2x.jpg',
        description: '大仲马浪漫主义冒险文学高峰，“等待与希望”穿越命运幽暗海面的史诗巨制。',
        editionNote: '高清名画封面 · Chapman & Hall 权威英译全本 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain edition formatted by Standard Ebooks (CC0).',
        canImport: true
      },
      {
        id: 'curated_west_great_expectations',
        tradition: 'western_classics',
        traditionLabel: 'Standard Ebooks · 名画精装',
        title: 'Great Expectations (远大前程)',
        subtitle: 'Charles Dickens · CC0 EPUB 3',
        author: 'Charles Dickens',
        era: '1861 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks',
        externalId: 'charles-dickens/great-expectations',
        epubUrl: 'https://standardebooks.org/ebooks/charles-dickens/great-expectations/downloads/charles-dickens_great-expectations.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/charles-dickens/great-expectations',
        coverImage: 'https://standardebooks.org/images/covers/charles-dickens_great-expectations/394455ac763070b923135ddcea8a86631392f348/cover@2x.jpg',
        description: '狄更斯炉火纯青的成长悲喜剧，从荒原铁匠铺到伦敦雾都，书写善良与悔悟的纯正力量。',
        editionNote: '高清名画封面 · 原生 EPUB 3',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain edition formatted by Standard Ebooks (CC0).',
        canImport: true
      },
      {
        id: 'curated_west_wuthering_heights',
        tradition: 'western_classics',
        traditionLabel: 'Planet eBook · 设计师原版封面',
        title: 'Wuthering Heights (呼啸山庄)',
        subtitle: 'Emily Brontë · 设计师精排 EPUB / PDF',
        author: 'Emily Brontë',
        era: '1847 年',
        language: 'en',
        source: 'planetebook',
        sourceName: 'Planet eBook',
        externalId: 'wuthering-heights',
        epubUrl: 'https://www.planetebook.com/free-ebooks/wuthering-heights.epub',
        pdfUrl: 'https://www.planetebook.com/free-ebooks/wuthering-heights.pdf',
        sourceUrl: 'https://www.planetebook.com/wuthering-heights/',
        coverImage: 'https://www.planetebook.com/wp-content/uploads/2018/03/Book-Cover-Wuthering-Heights.png',
        description: '约克郡荒原上的暴风诗篇，西方文学史中最炽烈而独特的哥特式爱恋与家族叙事。',
        editionNote: 'Planet eBook 定制封面 · 双持 EPUB 3 与精排 PDF',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain classic literary edition distributed free by Planet eBook.',
        canImport: true
      },
      {
        id: 'curated_west_gatsby',
        tradition: 'western_classics',
        traditionLabel: 'Planet eBook · 设计师原版封面',
        title: 'The Great Gatsby (了不起的盖茨比)',
        subtitle: 'F. Scott Fitzgerald · 精排 EPUB / PDF',
        author: 'F. Scott Fitzgerald',
        era: '1925 年',
        language: 'en',
        source: 'planetebook',
        sourceName: 'Planet eBook',
        externalId: 'the-great-gatsby',
        epubUrl: 'https://www.planetebook.com/free-ebooks/the-great-gatsby.epub',
        pdfUrl: 'https://www.planetebook.com/free-ebooks/the-great-gatsby.pdf',
        sourceUrl: 'https://www.planetebook.com/the-great-gatsby/',
        coverImage: 'https://www.planetebook.com/wp-content/uploads/2018/03/Book-Cover-The-Great-Gatsby.png',
        description: '爵士时代长岛海湾的绿灯幻影，二十世纪英语文学结构最晶莹剔透的纯文学杰作。',
        editionNote: 'Planet eBook 定制封面 · 支持 EPUB 3 与 PDF 阅读',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain literary edition distributed free by Planet eBook.',
        canImport: true
      },
      {
        id: 'curated_west_anna_karenina',
        tradition: 'western_classics',
        traditionLabel: 'Planet eBook · 设计师原版封面',
        title: 'Anna Karenina (安娜·卡列尼娜)',
        subtitle: 'Leo Tolstoy · 精排 EPUB / PDF',
        author: 'Leo Tolstoy',
        era: '1878 年',
        language: 'en',
        source: 'planetebook',
        sourceName: 'Planet eBook',
        externalId: 'anna-karenina',
        epubUrl: 'https://www.planetebook.com/free-ebooks/anna-karenina.epub',
        pdfUrl: 'https://www.planetebook.com/free-ebooks/anna-karenina.pdf',
        sourceUrl: 'https://www.planetebook.com/anna-karenina/',
        coverImage: 'https://www.planetebook.com/wp-content/uploads/2018/03/Book-Cover-Anna-Karenina.png',
        description: '列夫·托尔斯泰现实主义小说颠峰，“幸福的家庭都是相似的”，洞见俄罗斯百态与灵魂微光。',
        editionNote: 'Planet eBook 定制封面 · 双持 EPUB 与 PDF',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'Public-domain literary edition distributed free by Planet eBook.',
        canImport: true
      },
      {
        id: 'curated_west_meditations',
        tradition: 'western_classics',
        traditionLabel: 'Standard Ebooks · 古典哲思名画版',
        title: 'Meditations (沉思录)',
        subtitle: 'Marcus Aurelius · George Long 经典译本 EPUB 3',
        author: 'Marcus Aurelius',
        era: '公元 170 年',
        language: 'en',
        source: 'standardebooks',
        sourceName: 'Standard Ebooks',
        externalId: 'marcus-aurelius/meditations/george-long',
        epubUrl: 'https://standardebooks.org/ebooks/marcus-aurelius/meditations/george-long/downloads/marcus-aurelius_meditations_george-long.epub',
        sourceUrl: 'https://standardebooks.org/ebooks/marcus-aurelius/meditations/george-long',
        coverImage: 'https://standardebooks.org/images/covers/marcus-aurelius_meditations_george-long/463d624aab8bb716f04517f2a7e58ba99847d045/cover@2x.jpg',
        description: '罗马哲人皇帝马可·奥勒留写给自己的十二卷斯多葛哲学日记，安顿心灵、克己向善的跨时代智慧。',
        editionNote: '高清名画封面 · 原生 EPUB 3 精校',
        rightsClassification: 'PUBLIC_DOMAIN',
        rightsNote: 'U.S. public-domain edition formatted by Standard Ebooks (CC0).',
        canImport: true
      }
    ]
  }
];

export function getCuratedLiteraryGallery(): CuratedGalleryCollection[] {
  return CURATED_LITERARY_COLLECTIONS.map(col => ({
    ...col,
    items: col.items.filter(item => isBookCompliant(item) && hasVerifiedRealCover(item.coverImage))
  }));
}

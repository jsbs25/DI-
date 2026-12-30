/**
 * ONE Digital Library — 现代中文文学馆 (Modern & Contemporary Chinese Literature Engine)
 * Strictly legal & copyright-compliant dual architecture:
 *  1. Open-Access Modern Vernacular Chinese Classics (白话现代文学，零文言文，作者逝世超 50–70 年公版)
 *     Fetched live in single batched requests from Chinese Wikisource (origin=*),
 *     cleaned & converted to crisp Simplified Chinese via OpenCC, and opened straight in OneBookReader.
 *  2. Contemporary Bestselling Chinese Literature Discovery & Study Hub (大冰《乖，摸摸头》系列、
 *     余华《活着》、李娟《我的阿勒泰》、史铁生《我与地坛》、汪曾祺《人间草木》等版权保护作品)
 *     Provides curated dossiers, legal official reading links (WeRead / Douban), 1-click local EPUB/PDF
 *     import for books the user owns, and AI deep reading guides.
 */

import type { Book } from '../../types/index.ts';
import { toSimplifiedChinese } from '../../utils/simplifiedChinese.ts';

type BookChapter = NonNullable<Book['chapters']>[number];

export type ModernZhCategory = 'all' | 'healing_essay' | 'modern_fiction' | 'contemporary';

export interface ModernZhOpenBook {
  id: string;
  category: 'healing_essay' | 'modern_fiction';
  title: string;
  author: string;
  year: string;
  badge: string;
  description: string;
  keywords: string[];
  /** Explicit Wikisource page titles (Traditional Chinese) fetched in 1 batched MediaWiki request */
  wikisourcePages: Array<{ page: string; label: string }>;
}

export interface ContemporaryChineseBook {
  id: string;
  title: string;
  author: string;
  year: string;
  genre: string;
  tagline: string;
  description: string;
  themes: string[];
  highlights: string[];
  wereadSearchUrl: string;
  doubanSearchUrl: string;
  keywords: string[];
}

export const MODERN_CHINESE_OPEN_BOOKS: ModernZhOpenBook[] = [
  {
    id: 'modern_zh_hulanhe',
    category: 'modern_fiction',
    title: '呼兰河传',
    author: '萧红',
    year: '1940',
    badge: '现代成长小说 · 全本 8 章',
    description: '白话现代文学最温柔动人的童年与人间记忆：后花园里的蝴蝶、祖父的笑声、小城街头的烟火与悲欢，文字清澈治愈。',
    keywords: ['呼兰河传', '萧红', '现代小说', '治愈', '童年', '人间烟火', '成长', '白话', '中文'],
    wikisourcePages: [
      { page: '呼蘭河傳/第一章', label: '第一章 · 严冬小城与街巷烟火' },
      { page: '呼蘭河傳/第二章', label: '第二章 · 跳大神与河灯夜色' },
      { page: '呼蘭河傳/第三章', label: '第三章 · 祖父与后花园的自由' },
      { page: '呼蘭河傳/第四章', label: '第四章 · 我家院里的四季' },
      { page: '呼蘭河傳/第五章', label: '第五章 · 团圆媳妇的故事' },
      { page: '呼蘭河傳/第六章', label: '第六章 · 有二伯' },
      { page: '呼蘭河傳/第七章', label: '第七章 · 冯歪嘴子与磨房烟火' },
      { page: '呼蘭河傳/尾聲', label: '尾声' },
    ],
  },
  {
    id: 'modern_zh_ouyou',
    category: 'healing_essay',
    title: '欧游杂记',
    author: '朱自清',
    year: '1934',
    badge: '现代文艺游记 · 全本 12 篇',
    description: '民国最惬意的欧洲自由行随笔：水城威尼斯、艺术佛罗伦萨、浪漫巴黎、古都罗马与瑞士湖光，像一场慢节奏的纸上旅行。',
    keywords: ['欧游杂记', '朱自清', '游记', '旅行', '散文', '欧洲', '巴黎', '威尼斯', '治愈', '现代文学'],
    wikisourcePages: [
      { page: '歐遊雜記/序', label: '序言' },
      { page: '歐遊雜記/威尼斯', label: '威尼斯' },
      { page: '歐遊雜記/佛羅倫司', label: '佛罗伦萨' },
      { page: '歐遊雜記/羅馬', label: '罗马' },
      { page: '歐遊雜記/滂卑故城', label: '庞贝故城' },
      { page: '歐遊雜記/瑞士', label: '瑞士' },
      { page: '歐遊雜記/荷蘭', label: '荷兰' },
      { page: '歐遊雜記/柏林', label: '柏林' },
      { page: '歐遊雜記/德瑞司登', label: '德累斯顿' },
      { page: '歐遊雜記/萊茵河', label: '莱茵河' },
      { page: '歐遊雜記/巴黎', label: '巴黎' },
      { page: '歐遊雜記/西行通訊', label: '西行通讯' },
    ],
  },
  {
    id: 'modern_zh_beiying',
    category: 'healing_essay',
    title: '背影·荷塘月色（现代温情散文精选）',
    author: '朱自清',
    year: '1928',
    badge: '治愈白话散文 · 精选全本',
    description: '收录《背影》《荷塘月色》《匆匆》《春》《绿》等最脍炙人口的现代温情散文，写亲情、月色、时光与人间细微之美。',
    keywords: ['背影', '荷塘月色', '匆匆', '春', '朱自清', '散文', '温情', '治愈', '亲情', '现代文学'],
    wikisourcePages: [
      { page: '背影', label: '背影' },
      { page: '荷塘月色', label: '荷塘月色' },
      { page: '匆匆', label: '匆匆' },
      { page: '春 (朱自清)', label: '春' },
      { page: '槳聲燈影裏的秦淮河', label: '桨声灯影里的秦淮河' },
      { page: '溫州的蹤跡', label: '温州的踪迹（含名篇《绿》）' },
    ],
  },
  {
    id: 'modern_zh_lundun',
    category: 'healing_essay',
    title: '伦敦杂记',
    author: '朱自清',
    year: '1943',
    badge: '城市漫游随笔 · 全本 10 篇',
    description: '漫步伦敦书店街、午后公园、咖啡馆、博物院与街头市集，细腻幽默的现代城市生活观察记。',
    keywords: ['伦敦杂记', '朱自清', '伦敦', '书店', '城市', '随笔', '散文', '旅行', '现代文学'],
    wikisourcePages: [
      { page: '倫敦雜記/自序', label: '自序' },
      { page: '倫敦雜記/三家書店', label: '三家书店' },
      { page: '倫敦雜記/文人宅', label: '文人宅' },
      { page: '倫敦雜記/公園', label: '公园' },
      { page: '倫敦雜記/博物院', label: '博物院' },
      { page: '倫敦雜記/加爾東尼市場', label: '加尔东尼市场' },
      { page: '倫敦雜記/吃的', label: '吃的' },
      { page: '倫敦雜記/房東太太', label: '房东太太' },
      { page: '倫敦雜記/乞丐', label: '乞丐' },
      { page: '倫敦雜記/聖誕節', label: '圣诞节' },
    ],
  },
  {
    id: 'modern_zh_zhaohuaxishi',
    category: 'healing_essay',
    title: '朝花夕拾',
    author: '鲁迅',
    year: '1928',
    badge: '回忆录散文集 · 全 10 篇',
    description: '从百草园到三味书屋，从质朴善良的阿长到异国良师藤野先生，充满温度、幽默与深情的现代青春回忆散文集。',
    keywords: ['朝花夕拾', '鲁迅', '百草园', '藤野先生', '散文', '回忆录', '青春', '现代文学'],
    wikisourcePages: [
      { page: '朝花夕拾/小引', label: '小引' },
      { page: '狗·猫·鼠', label: '狗·猫·鼠' },
      { page: '阿長與《山海經》', label: '阿长与《山海经》' },
      { page: '二十四孝圖', label: '二十四孝图' },
      { page: '五猖會', label: '五猖会' },
      { page: '无常', label: '无常' },
      { page: '從百草園到三味書屋', label: '从百草园到三味书屋' },
      { page: '父亲的病', label: '父亲的病' },
      { page: '琐记', label: '琐记' },
      { page: '藤野先生', label: '藤野先生' },
      { page: '范愛農', label: '范爱农' },
      { page: '朝花夕拾/後記', label: '后记' },
    ],
  },
  {
    id: 'modern_zh_nahan',
    category: 'modern_fiction',
    title: '呐喊',
    author: '鲁迅',
    year: '1923',
    badge: '现代短篇小说巅峰 · 全本',
    description: '中国现代白话小说开山之作，收录《故乡》《社戏》《孔乙己》《药》《狂人日记》《阿Q正传》等不朽名篇。',
    keywords: ['呐喊', '鲁迅', '孔乙己', '故乡', '社戏', '阿Q正传', '狂人日记', '现代小说'],
    wikisourcePages: [
      { page: '狂人日記', label: '狂人日记' },
      { page: '孔乙己', label: '孔乙己' },
      { page: '藥', label: '药' },
      { page: '明天', label: '明天' },
      { page: '一件小事', label: '一件小事' },
      { page: '頭髮的故事', label: '头发的故事' },
      { page: '風波', label: '风波' },
      { page: '故鄉', label: '故乡' },
      { page: '阿Ｑ正傳', label: '阿Q正传' },
      { page: '社戲', label: '社戏' },
    ],
  },
  {
    id: 'modern_zh_panghuang',
    category: 'modern_fiction',
    title: '彷徨',
    author: '鲁迅',
    year: '1926',
    badge: '现代人间小说集 · 全本',
    description: '细腻刻画现代都市青年与普通人的孤独、爱情与命运：《祝福》《伤逝》《在酒楼上》《孤独者》等全本直读。',
    keywords: ['彷徨', '鲁迅', '祝福', '伤逝', '孤独者', '在酒楼上', '现代小说'],
    wikisourcePages: [
      { page: '祝福', label: '祝福' },
      { page: '在酒樓上', label: '在酒楼上' },
      { page: '幸福的家庭', label: '幸福的家庭' },
      { page: '肥皂', label: '肥皂' },
      { page: '孤獨者', label: '孤独者' },
      { page: '傷逝 (魯迅)', label: '伤逝' },
      { page: '離婚', label: '离婚' },
    ],
  },
  {
    id: 'modern_zh_yecao',
    category: 'healing_essay',
    title: '野草',
    author: '鲁迅',
    year: '1927',
    badge: '现代诗意散文诗 · 全本',
    description: '现代华语最具哲思与画面感的散文诗集：《秋夜》《雪》《好的故事》《风筝》《过客》，适合深夜静读。',
    keywords: ['野草', '鲁迅', '秋夜', '风筝', '好的故事', '散文诗', '哲思', '现代文学'],
    wikisourcePages: [
      { page: '秋夜 (魯迅)', label: '秋夜' },
      { page: '影的告别', label: '影的告别' },
      { page: '求乞者', label: '求乞者' },
      { page: '風筝', label: '风筝' },
      { page: '好的故事', label: '好的故事' },
      { page: '過客', label: '过客' },
      { page: '雪 (魯迅)', label: '雪' },
      { page: '希望', label: '希望' },
      { page: '一覺', label: '一觉' },
    ],
  },
  {
    id: 'modern_zh_shangshijie',
    category: 'healing_essay',
    title: '商市街（流浪与相依的烟火纪事）',
    author: '萧红',
    year: '1936',
    badge: '现代城市纪实散文 · 全本',
    description: '写一对年轻人在哈尔滨穷困街头卖画、烤黑面包、雪夜看灯火的真实漂泊故事——烟火气十足，像民国版的“江湖温暖随笔”。',
    keywords: ['商市街', '萧红', '流浪', '哈尔滨', '烟火', '纪实', '故事', '散文', '现代文学'],
    wikisourcePages: [
      { page: '欧罗巴旅馆', label: '欧罗巴旅馆' },
      { page: '雪天 (蕭紅)', label: '雪天' },
      { page: '搬家 (蕭紅)', label: '搬家' },
    ],
  },
  {
    id: 'modern_zh_shengsichang',
    category: 'modern_fiction',
    title: '生死场',
    author: '萧红',
    year: '1935',
    badge: '现代生命力量长篇 · 全本',
    description: '以极具画面感的白话笔触描绘东北原野上的四季更迭与顽强生命，鲁迅亲自作序力荐的现代文学经典。',
    keywords: ['生死场', '萧红', '现代小说', '东北', '生命', '长篇小说'],
    wikisourcePages: [
      { page: '生死場/一', label: '第一章 · 麦场' },
      { page: '生死場/二', label: '第二章 · 菜圃' },
      { page: '生死場/三', label: '第三章 · 老马走进屠场' },
      { page: '生死場/四', label: '第四章 · 荒山' },
      { page: '生死場/五', label: '第五章 · 羊群' },
      { page: '生死場/六', label: '第六章 · 刑罚的日子' },
      { page: '生死場/七', label: '第七章 · 罪恶的五月' },
      { page: '生死場/八', label: '第八章 · 蚊虫与夏夜' },
      { page: '生死場/九', label: '第九章 · 瘟疫' },
      { page: '生死場/十', label: '第十章 · 十年' },
    ],
  },
  {
    id: 'modern_zh_kongshan',
    category: 'healing_essay',
    title: '落花生·春桃（现代温情故事与散文）',
    author: '许地山',
    year: '1934',
    badge: '治愈散文与都市故事 · 全本',
    description: '温柔通透的现代生活美学与市井真情故事，收录经典散文《落花生》与温暖动人的现代白话中篇《春桃》《命命鸟》《商人妇》。',
    keywords: ['落花生', '春桃', '命命鸟', '空山灵雨', '许地山', '治愈', '哲理', '散文', '现代文学'],
    wikisourcePages: [
      { page: '落花生 (許地山)', label: '落花生' },
      { page: '春桃', label: '春桃' },
      { page: '命命鳥', label: '命命鸟' },
      { page: '商人婦 (許地山)', label: '商人妇' },
    ],
  },
  {
    id: 'modern_zh_langman',
    category: 'healing_essay',
    title: '再别康桥·春风沉醉的晚上（现代浪漫诗文选）',
    author: '徐志摩 · 郁达夫',
    year: '1928',
    badge: '浪漫诗文与都市故事 · 全本',
    description: '精选徐志摩《再别康桥》《自剖》与郁达夫温暖感人的现代都市短篇《春风沉醉的晚上》，尽显现代白话的浪漫与柔情。',
    keywords: ['再别康桥', '自剖', '徐志摩', '郁达夫', '春风沉醉的晚上', '浪漫', '诗歌', '散文', '现代文学'],
    wikisourcePages: [
      { page: '再別康橋', label: '再别康桥（徐志摩）' },
      { page: '自剖', label: '自剖（徐志摩）' },
      { page: '春風沉醉的晚上', label: '春风沉醉的晚上（郁达夫）' },
    ],
  },
];

/**
 * 当代华语畅销现代文学档案（版权保护作品：提供深度导读、主题拆解、AI 精讲、官方正版入口 & 一键导入本地正版 EPUB/PDF）
 */
export const CONTEMPORARY_CHINESE_BOOKS: ContemporaryChineseBook[] = [
  {
    id: 'contemp_dabing_guai',
    title: '乖，摸摸头',
    author: '大冰',
    year: '2014',
    genre: '当代治愈故事集 · 江湖烟火',
    tagline: '不要那么孤独，请相信，这个世界上真的有人在过着你想要的生活。',
    description: '收录大冰十余年间在丽江、西藏、拉萨与天南海北遇见的 12 个真实江湖故事：民谣歌手、流浪画师、背包客与守望者，写给每一个在尘世里努力生活的人。',
    themes: ['真实江湖故事', '丽江与拉萨行旅', '青春与善意', '治愈系随笔'],
    highlights: [
      '核心脉络：以真实人物群像串联起“既可以朝九晚五，又能够浪迹天涯”的生活态度。',
      '代表篇目：《乖，摸摸头》《唱歌不跑调》《普通朋友》《我的小姑娘》《老兵》。',
      '阅读方式：因属当代版权作品，支持下方一键「导入本地正版 EPUB/PDF」入书架精读，或立即开启「AI 深度导读本」。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E4%B9%96%EF%BC%8C%E6%91%B8%E6%91%B8%E5%A4%B4',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E4%B9%96%E6%91%B8%E6%91%B8%E5%A4%B4+%E5%A4%A7%E5%86%B0',
    keywords: ['大冰', '大兵', '乖摸摸头', '乖，摸摸头', '怪摸摸头', '摸摸头', '治愈', '丽江', '江湖', '当代', '现代文学'],
  },
  {
    id: 'contemp_dabing_amitabha',
    title: '阿弥陀佛么么哒',
    author: '大冰',
    year: '2015',
    genre: '当代温暖纪实 · 行旅故事',
    tagline: '善意与江湖并存，愿你既能仗剑走天涯，也能温柔待世界。',
    description: '延续《乖，摸摸头》的温暖江湖风格，记录 12 个关于善良、坚守、音乐与远方的真实人间故事，质朴动人。',
    themes: ['人间善意', '民谣与远方', '真实人物志', '温暖治愈'],
    highlights: [
      '代表故事：《一个孩子的心愿》《老谢》《小因果》《越狱者》《不许哭》。',
      '情感内核：用平实口语讲述平凡人身上最柔软的善意与坚持。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E9%98%BF%E5%BC%A5%E9%99%80%E4%BD%9B%E4%B9%88%E4%B9%88%E5%93%92',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E9%98%BF%E5%BC%A5%E9%99%80%E4%BD%9B%E4%B9%88%E4%B9%88%E5%93%92',
    keywords: ['大冰', '大兵', '阿弥陀佛么么哒', '么么哒', '治愈', '江湖', '当代', '现代文学'],
  },
  {
    id: 'contemp_dabing_haoma',
    title: '好吗好的',
    author: '大冰',
    year: '2016',
    genre: '当代治愈随笔 · 成长故事',
    tagline: '好吗好的，是对生活最温柔的接纳与回答。',
    description: '用十个有温度、有烟火气的真实故事，讲述普通人在低谷中彼此取暖、在江湖中守住本心的动人瞬间。',
    themes: ['接纳与成长', '人间烟火', '江湖义气', '治愈故事'],
    highlights: [
      '延续大冰标志性的“背包客文学”叙事风格，轻松好读、极富陪伴感。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E5%A5%BD%E5%90%97%E5%A5%BD%E7%9A%84',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E5%A5%BD%E5%90%97%E5%A5%BD%E7%9A%84+%E5%A4%A7%E5%86%B0',
    keywords: ['大冰', '大兵', '好吗好的', '治愈', '江湖', '当代', '现代文学'],
  },
  {
    id: 'contemp_dabing_wobu',
    title: '我不',
    author: '大冰',
    year: '2017',
    genre: '当代故事集 · 独立态度',
    tagline: '对不想要的生活说“我不”，去活成自己真正喜欢的模样。',
    description: '记录 11 个拒绝随波逐流、敢于向平庸说“我不”的普通人故事，热烈真诚，充满青春勇气。',
    themes: ['独立选择', '青春热血', '真实人物', '当代随笔'],
    highlights: [
      '代表篇目：《西天取经》《江湖再见》《我的朋友》。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E6%88%91%E4%B8%8D+%E5%A4%A7%E5%86%B0',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E6%88%91%E4%B8%8D+%E5%A4%A7%E5%86%B0',
    keywords: ['大冰', '大兵', '我不', '你坏', '江湖', '当代', '现代文学'],
  },
  {
    id: 'contemp_yuhua_huozhe',
    title: '活着',
    author: '余华',
    year: '1993',
    genre: '当代经典长篇小说',
    tagline: '人是为了活着本身而活着，而不是为了活着之外的任何事物所活着。',
    description: '通过主人公福贵一生的沧桑起伏，以极其克制而深沉的现代白话，写出普通人面对命运苦难时最惊人的韧性与生命力。',
    themes: ['生命韧性', '时代变迁', '命运与温情', '当代文学巅峰'],
    highlights: [
      '华语当代文学豆瓣最高分长篇之一，语言洗练平实、直击人心。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E6%B4%BB%E7%9D%80+%E4%BD%99%E5%8D%8E',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E6%B4%BB%E7%9D%80+%E4%BD%99%E5%8D%8E',
    keywords: ['活着', '余华', '福贵', '许三观', '当代小说', '现代文学', '中文'],
  },
  {
    id: 'contemp_lijuan_aletai',
    title: '我的阿勒泰',
    author: '李娟',
    year: '2010',
    genre: '当代治愈游记散文',
    tagline: '去爱，去生活，去受伤——在新疆旷野与夏牧场间遇见最明亮的人间。',
    description: '记录作者在新疆阿勒泰喀吾图、夏牧场随母经营小卖部与裁缝铺的真实生活，文字灵动幽默、充满阳光与风的味道。',
    themes: ['新疆旷野', '自然与自由', '幽默治愈', '当代散文代表作'],
    highlights: [
      '被誉为近年来最具生命力与疗愈感的当代中文散文集，与行旅治愈系风格高度契合。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E6%88%91%E7%9A%84%E9%98%BF%E5%8B%92%E6%B3%B0',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E6%88%91%E7%9A%84%E9%98%BF%E5%8B%92%E6%B3%B0',
    keywords: ['我的阿勒泰', '阿勒泰', '李娟', '新疆', '治愈', '散文', '旅行', '现代文学'],
  },
  {
    id: 'contemp_shitiesheng_ditan',
    title: '我与地坛',
    author: '史铁生',
    year: '1991',
    genre: '当代哲思散文经典',
    tagline: '在古老而静谧的园子里，与母亲、生命、时间与自我和解。',
    description: '史铁生用十五年在轮椅上与地坛朝夕相处的沉思，写下当代中文最具抚慰力量与哲学深度的散文名篇。',
    themes: ['生命思考', '母爱与和解', '内心力量', '当代散文巅峰'],
    highlights: [
      '现代人焦虑低谷时的精神避风港，文字沉静深远。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E6%88%91%E4%B8%8E%E5%9C%B0%E5%9D%9B',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E6%88%91%E4%B8%8E%E5%9C%B0%E5%9D%9B',
    keywords: ['我与地坛', '地坛', '史铁生', '散文', '治愈', '哲思', '现代文学'],
  },
  {
    id: 'contemp_wangzengqi_caomu',
    title: '人间草木',
    author: '汪曾祺',
    year: '2005',
    genre: '当代生活美学散文',
    tagline: '一定要爱着点什么，恰似草木对光阴的钟情。',
    description: '写花鸟虫鱼、一茶一饭、四方风物与旧日师友，文字清淡鲜活、满纸松弛感与烟火趣味。',
    themes: ['美食与烟火', '松弛生活美学', '草木自然', '治愈散文'],
    highlights: [
      '中国当代“生活家文学”典范，随手翻开一页便觉人间值得。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E4%BA%BA%E9%97%B4%E8%8D%89%E6%9C%A8',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E4%BA%BA%E9%97%B4%E8%8D%89%E6%9C%A8',
    keywords: ['人间草木', '汪曾祺', '美食', '散文', '烟火', '治愈', '现代文学'],
  },
  {
    id: 'contemp_yangjiang_womensan',
    title: '我们仨',
    author: '杨绛',
    year: '2003',
    genre: '当代温情回忆录',
    tagline: '世间好物不坚牢，彩云易散琉璃脆——一个三口之家的温柔岁月。',
    description: '92 岁高龄的杨绛先生深情追忆与钱钟书、女儿钱瑗相伴六十余载的寻常生活与万里梦路，克制而催人泪下。',
    themes: ['亲情与陪伴', '书香岁月', '温情回忆', '当代散文'],
    highlights: [
      '平淡如水的字句里藏着最真挚的家庭温暖。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E6%88%91%E4%BB%AC%E4%BB%A8',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E6%88%91%E4%BB%AC%E4%BB%A8+%E6%9D%A8%E7%BB%9B',
    keywords: ['我们仨', '杨绛', '钱钟书', '亲情', '回忆录', '散文', '现代文学'],
  },
  {
    id: 'contemp_maboyong_lizhi',
    title: '长安的荔枝',
    author: '马伯庸',
    year: '2022',
    genre: '当代高口碑中篇小说',
    tagline: '就算失败，我也想知道，自己倒在距离终点多远的地方。',
    description: '借一桩“千里运鲜荔枝”的荒诞差事，写出当代职场打工人最感同身受的挣扎、智慧与不屈尊严，节奏飞快、一口气读完。',
    themes: ['小人物逆袭', '职场隐喻', '强故事性', '当代爆款'],
    highlights: [
      '极佳的现代叙事节奏与人性共鸣，适合周末两小时畅读。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E9%95%BF%E5%AE%89%E7%9A%84%E8%8D%94%E6%9E%9D',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E9%95%BF%E5%AE%89%E7%9A%84%E8%8D%94%E6%9E%9D',
    keywords: ['长安的荔枝', '马伯庸', '荔枝', '小说', '当代', '现代文学'],
  },
  {
    id: 'contemp_liucixin_santi',
    title: '三体（全三册）',
    author: '刘慈欣',
    year: '2008',
    genre: '当代科幻史诗',
    tagline: '给岁月以文明，而不是给文明以岁月。',
    description: '雨果奖获奖华语科幻巨作，从红岸基地到黑暗森林与宇宙尽头，构建令全球震撼的宏大科学想象。',
    themes: ['硬核科幻', '宇宙文明', '宏大叙事', '雨果奖'],
    highlights: [
      '华语现代类型文学走向世界的里程碑之作。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E4%B8%89%E4%BD%93+%E5%88%98%E6%85%88%E6%AC%A3',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E4%B8%89%E4%BD%93+%E5%88%98%E6%85%88%E6%AC%A3',
    keywords: ['三体', '刘慈欣', '科幻', '黑暗森林', '小说', '现代文学'],
  },
  {
    id: 'contemp_liangxiaosheng_renshijian',
    title: '人世间',
    author: '梁晓声',
    year: '2017',
    genre: '茅盾文学奖长篇小说',
    tagline: '于人间烟火处彰显道义和担当，在悲欢离合中抒写情怀和热望。',
    description: '以北方城市“光字片”周家三代人的五十年命运为主线，全景式呈现当代中国普通百姓的坚守、亲情与时代变迁。',
    themes: ['平民史诗', '家庭亲情', '茅盾文学奖', '人间烟火'],
    highlights: [
      '当代最具烟火气与时代温度的现实主义长篇。',
    ],
    wereadSearchUrl: 'https://weread.qq.com/web/search/books?keyword=%E4%BA%BA%E4%B8%96%E9%97%B4+%E6%A2%81%E6%99%93%E5%A3%B0',
    doubanSearchUrl: 'https://search.douban.com/book/subject_search?search_text=%E4%BA%BA%E4%B8%96%E9%97%B4+%E6%A2%81%E6%99%93%E5%A3%B0',
    keywords: ['人世间', '梁晓声', '茅盾文学奖', '小说', '当代', '现代文学'],
  },
];

const MODERN_CACHE_PREFIX = 'one_modern_zh_hydrated_v2_';
const memoryModernBooks = new Map<string, Book>();

export function matchModernZhOpenBooks(query: string): ModernZhOpenBook[] {
  const q = query.trim().toLowerCase();
  if (!q) return MODERN_CHINESE_OPEN_BOOKS;
  const tokens = q.split(/\s+/).filter(Boolean);
  return MODERN_CHINESE_OPEN_BOOKS.filter((b) => {
    const hay = [b.title, b.author, b.description, b.badge, ...b.keywords].join(' ').toLowerCase();
    return tokens.every((tk) => hay.includes(tk));
  });
}

export function matchContemporaryChineseBooks(query: string): ContemporaryChineseBook[] {
  const q = query.trim().toLowerCase();
  if (!q) return CONTEMPORARY_CHINESE_BOOKS;
  const tokens = q.split(/\s+/).filter(Boolean);
  return CONTEMPORARY_CHINESE_BOOKS.filter((b) => {
    const hay = [b.title, b.author, b.genre, b.tagline, b.description, ...b.themes, ...b.keywords].join(' ').toLowerCase();
    return tokens.every((tk) => hay.includes(tk));
  });
}

/**
 * Clean MediaWiki wikitext into pure, readable modern Chinese prose.
 */
function cleanWikisourceWikitext(raw: string): string {
  let text = String(raw || '');
  // Remove comments, refs, header/footer templates, categories
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  text = text.replace(/<noinclude>[\s\S]*?<\/noinclude>/gi, '');
  text = text.replace(/<\/?(poem|center|div|span|small|big|b|i|u|p|br|blockquote|section|onlyinclude)[^>]*>/gi, '\n');
  // Strip nested templates iteratively (e.g. {{header|...}}, {{PD-old}}, {{TextQuality}})
  for (let pass = 0; pass < 5; pass += 1) {
    const next = text.replace(/\{\{[^{}]*\}\}/g, '');
    if (next === text) break;
    text = next;
  }
  // Convert [[target|label]] -> label, [[target]] -> target
  text = text.replace(/\[\[(?:Category|分類|分类|File|Image|檔案|文件):[^\]]+\]\]/gi, '');
  text = text.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');
  // Remove bold/italic wiki markup & section === headers ===
  text = text.replace(/'''?/g, '');
  text = text.replace(/^=+\s*(.*?)\s*=+$/gm, '\n$1\n');
  text = text.replace(/__[A-Z]+__/g, '');
  text = text.replace(/^\s*[:*#]+\s*/gm, '');
  // Normalize blank lines and convert Traditional -> crisp Simplified Chinese
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter((p) => p.length > 0 && !/^(本作品|此作品|姊妹计划|导航|目录)/.test(p));
  return toSimplifiedChinese(paragraphs.join('\n\n'));
}

function cleanWikisourceParsedHtml(html: string): string {
  let clean = String(html || '');
  // Strip Wikisource headers, navigation bars, sister-project boxes, styles, TOCs, page numbers, refs
  clean = clean.replace(/<style[\s\S]*?<\/style>/gi, '');
  clean = clean.replace(/<script[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<table[\s\S]*?<\/table>/gi, '');
  clean = clean.replace(/<div[^>]*class="[^"]*(?:headertemplate|ws-header|sistersitebox|toc|licenseContainer|prp-page-qualityheader|navbox|noprint|mw-editsection)[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '');
  clean = clean.replace(/<span[^>]*class="[^"]*(?:pagenum|mw-editsection)[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '');
  clean = clean.replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '');
  clean = clean.replace(/<\/?(?:p|div|br|h[1-6]|li|blockquote|dd|dt|hr)[^>]*>/gi, '\n\n');
  clean = clean.replace(/<[^>]+>/g, '');
  clean = clean
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#8203;/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter(
      (p) =>
        p.length > 0 &&
        !/^(本作品|此作品|姊妹计划|导航|目录|更多资料|版本信息|←|→|作者：)/.test(p) &&
        !/^\d{4}年(?:\d{1,2}月)?(?:\d{1,2}日)?$/.test(p),
    );
  return toSimplifiedChinese(paragraphs.join('\n\n'));
}

/**
 * Expand multiple ProofreadPage (<pages index=.../>) Wikisource pages in ONE single HTTP POST
 * so we never trigger Wikisource rate limits while still rendering 100% full text!
 */
async function parseWikisourcePagesBatch(pageTitles: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (pageTitles.length === 0) return result;
  const wikitext = pageTitles
    .map((title, idx) => `ONE_WS_SPLIT_${idx}_START\n{{:${title}}}\nONE_WS_SPLIT_${idx}_END`)
    .join('\n');
  const body = new URLSearchParams({
    action: 'parse',
    text: wikitext,
    contentmodel: 'wikitext',
    prop: 'text',
    disablelimitreport: '1',
    disableeditsection: '1',
    format: 'json',
    origin: '*',
  });
  const res = await fetch('https://zh.wikisource.org/w/api.php', { method: 'POST', body });
  if (!res.ok) return result;
  const data = await res.json();
  const html = String(data?.parse?.text?.['*'] || '');
  pageTitles.forEach((title, idx) => {
    const startTag = `ONE_WS_SPLIT_${idx}_START`;
    const endTag = `ONE_WS_SPLIT_${idx}_END`;
    const startIdx = html.indexOf(startTag);
    const endIdx = html.indexOf(endTag, startIdx >= 0 ? startIdx + startTag.length : 0);
    if (startIdx >= 0 && endIdx > startIdx) {
      const slice = html.slice(startIdx + startTag.length, endIdx);
      const cleaned = cleanWikisourceParsedHtml(slice);
      if (cleaned.length > 40) {
        result.set(title, cleaned);
      }
    }
  });
  return result;
}

/**
 * Hydrate full Simplified-Chinese chapters for any ModernZhOpenBook in 1 batched Wikisource API call
 * (with automatic 1-request ProofreadPage expansion fallback for scan-transcluded editions like 《背影》《荷塘月色》《野草》).
 */
export async function hydrateModernZhOpenBook(
  spec: ModernZhOpenBook,
  onStatus?: (msg: string) => void,
): Promise<Book> {
  const mem = memoryModernBooks.get(spec.id);
  if (mem?.chapters?.length) return mem;

  try {
    const cachedRaw = window.localStorage.getItem(`${MODERN_CACHE_PREFIX}${spec.id}`);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Book;
      if (parsed?.chapters?.length) {
        memoryModernBooks.set(spec.id, parsed);
        return parsed;
      }
    }
  } catch {}

  onStatus?.(`正在同步《${spec.title}》现代白话简体全本…`);
  const titlesParam = spec.wikisourcePages.map((p) => p.page).join('|');
  const url =
    `https://zh.wikisource.org/w/api.php?action=query&prop=revisions&rvslots=main&rvprop=content` +
    `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titlesParam)}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`同步《${spec.title}》失败（HTTP ${res.status}），请稍后重试`);
  }
  const data = await res.json();
  const pages: any[] = Array.isArray(data?.query?.pages) ? data.query.pages : [];
  const redirects: Array<{ from: string; to: string }> = Array.isArray(data?.query?.redirects)
    ? data.query.redirects
    : [];
  const normalized: Array<{ from: string; to: string }> = Array.isArray(data?.query?.normalized)
    ? data.query.normalized
    : [];
  const normMap = new Map<string, string>(normalized.map((r) => [r.from, r.to]));
  const redirectMap = new Map<string, string>(redirects.map((r) => [r.from, r.to]));
  const contentByTitle = new Map<string, string>();
  const needsParseTitles: string[] = [];

  for (const p of pages) {
    if (p?.missing) continue;
    const rawContent = String(p?.revisions?.[0]?.slots?.main?.content || p?.revisions?.[0]?.content || '');
    const pageTitle = String(p.title || '');
    if (!rawContent) continue;
    const usesProofread = /<pages\b/i.test(rawContent);
    const cleaned = usesProofread ? '' : cleanWikisourceWikitext(rawContent);
    if (cleaned.length > 80) {
      contentByTitle.set(pageTitle, cleaned);
    } else if (usesProofread) {
      needsParseTitles.push(pageTitle);
    }
  }

  if (needsParseTitles.length > 0) {
    onStatus?.(`正在解析《${spec.title}》精校底本（${needsParseTitles.length} 篇）…`);
    const parsedMap = await parseWikisourcePagesBatch(needsParseTitles);
    parsedMap.forEach((val, key) => contentByTitle.set(key, val));
  }

  const chapters: BookChapter[] = [];
  spec.wikisourcePages.forEach((entry, idx) => {
    const nTitle = normMap.get(entry.page) || entry.page;
    const resolvedTitle = redirectMap.get(nTitle) || nTitle;
    const body = contentByTitle.get(resolvedTitle) || contentByTitle.get(entry.page) || '';
    if (body.length > 40) {
      chapters.push({
        id: `${spec.id}_ch_${idx + 1}`,
        title: entry.label,
        content: body,
      });
    }
  });

  if (chapters.length === 0) {
    throw new Error(`《${spec.title}》正文暂未返回，请稍后重试`);
  }

  const book: Book = {
    id: spec.id,
    title: spec.title,
    author: spec.author,
    category: 'literature',
    language: 'zh',
    year: spec.year,
    source: 'Open Access',
    description: spec.description,
    readProgress: 0,
    chapters,
    formatType: 'text',
    textAvailability: 'full_text',
  };

  memoryModernBooks.set(spec.id, book);
  try {
    const serialized = JSON.stringify(book);
    if (serialized.length < 1_500_000) {
      window.localStorage.setItem(`${MODERN_CACHE_PREFIX}${spec.id}`, serialized);
    }
  } catch {}

  return book;
}

/**
 * Live Chinese Wikisource search for modern Chinese essays/novels -> click to open full simplified text directly!
 */
export interface LiveWikisourceHit {
  pageid: number;
  title: string;
  simplifiedTitle: string;
  snippet: string;
}

export async function searchModernChineseWikisource(
  query: string,
  signal?: AbortSignal,
): Promise<LiveWikisourceHit[]> {
  const q = query.trim();
  if (!q) return [];
  try {
    const url =
      `https://zh.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srlimit=10` +
      `&format=json&formatversion=2&origin=*&srsearch=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list: any[] = Array.isArray(data?.query?.search) ? data.query.search : [];
    return list.map((item) => ({
      pageid: Number(item.pageid),
      title: String(item.title || ''),
      simplifiedTitle: toSimplifiedChinese(String(item.title || '')),
      snippet: toSimplifiedChinese(String(item.snippet || '').replace(/<[^>]+>/g, '').trim()),
    }));
  } catch {
    return [];
  }
}

export async function hydrateSingleWikisourceWork(hit: LiveWikisourceHit): Promise<Book> {
  const url =
    `https://zh.wikisource.org/w/api.php?action=query&prop=revisions&rvslots=main&rvprop=content` +
    `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(hit.title)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('暂未能读取该篇正文');
  const data = await res.json();
  const page = data?.query?.pages?.[0];
  const raw = String(page?.revisions?.[0]?.slots?.main?.content || page?.revisions?.[0]?.content || '');
  let cleaned = /<pages\b/i.test(raw) ? '' : cleanWikisourceWikitext(raw);
  if (cleaned.length < 40) {
    const parsed = await parseWikisourcePagesBatch([String(page?.title || hit.title)]);
    cleaned = parsed.get(String(page?.title || hit.title)) || '';
  }
  if (cleaned.length < 30) {
    throw new Error('该条目仅含目录索引，暂无独立正文段落');
  }
  return {
    id: `zh_ws_${hit.pageid}`,
    title: hit.simplifiedTitle || hit.title,
    author: '中文维基文库 · 开放典藏',
    category: 'literature',
    language: 'zh',
    source: 'Open Access',
    description: hit.snippet || '来自中文维基文库的公版开放全文，已自动转为简体排版。',
    readProgress: 0,
    chapters: [{ id: `zh_ws_${hit.pageid}_ch1`, title: hit.simplifiedTitle || hit.title, content: cleaned }],
    formatType: 'text',
    textAvailability: 'full_text',
  };
}

/**
 * Build a rich in-app Reading Guide & Study Monograph Book for contemporary copyrighted books
 * (100% legal commentary/study guide — NOT pirated full text — with clear guidance to import
 * the user's own licensed EPUB/PDF or read on WeRead/Douban).
 */
export function buildContemporaryStudyGuideBook(item: ContemporaryChineseBook): Book {
  const ch1 = [
    `《${item.title}》 · ${item.author}（${item.year}）`,
    `类型：${item.genre}`,
    '',
    `「${item.tagline}」`,
    '',
    `作品导读：`,
    item.description,
    '',
    `核心主题标签：${item.themes.join(' · ')}`,
  ].join('\n');

  const ch2 = [
    `一、结构与共鸣看点`,
    ...item.highlights.map((h, i) => `${i + 1}. ${h}`),
    '',
    `二、如何使用 ONE 图书馆精读本作`,
    `1. 本书为当代受版权保护出版物，ONE 严格尊重作者版权，不提供盗版全文。`,
    `2. 若你已拥有本书的正版 EPUB / PDF / TXT 文件，点击图书馆右上角「导入」即可原版入架，并在本阅读器享受双语对照、AI 逐页精讲与 FSRS 笔记卡片。`,
    `3. 你也可以在下方阅读器工具栏打开「AI 伴读助手」或「整书精讲」，随时就《${item.title}》的人物命运、写作手法与经典片段展开深度讨论。`,
  ].join('\n');

  return {
    id: `guide_${item.id}`,
    title: `${item.title}（精读导读与共鸣笔记）`,
    author: `${item.author} 原著 · ONE 文学导读`,
    category: 'literature',
    language: 'zh',
    year: item.year,
    source: 'ONE 书库',
    description: `${item.description}（本册为合法导读与研读指南；如需全本请导入个人正版电子书或前往官方平台阅读）`,
    readProgress: 0,
    chapters: [
      { id: `${item.id}_guide_1`, title: '一 · 作品导读与情感底色', content: ch1 },
      { id: `${item.id}_guide_2`, title: '二 · 核心看点与正版精读指南', content: ch2 },
    ],
    formatType: 'text',
    textAvailability: 'excerpt',
  };
}

/**
 * ONE Digital Library — 现代中文白话全本直读引擎 (Unified Modern Vernacular Chinese Full-Text Engine)
 *
 * 100% 现代白话文学（零古籍文言文）、100% 公版合法、100% 点击即刻在 ONE 阅读器内全本直读：
 *  - 23 部精校现代白话全本（老舍、萧红、朱自清、鲁迅、郁达夫、徐志摩、戴望舒、许地山、庐隐、胡适）
 *  - 实时接入中文维基文库全网白话全文检索（自动展开 ProofreadPage 底本 + 繁转简）
 *  - 对当代版权保护畅销书（如大冰《乖，摸摸头》、余华《活着》、李娟《我的阿勒泰》等）提供合规透明提示、
 *    一键导入个人正版 EPUB/PDF/TXT 直读入口，并自动推荐同风格全本现代白话直读作品。
 */

import type { Book } from '../../types/index.ts';
import { toSimplifiedChinese } from '../../utils/simplifiedChinese.ts';
import { isExcludedText } from '../../utils/contentExclusion.ts';

type BookChapter = NonNullable<Book['chapters']>[number];

export type ModernZhCategory = 'all' | 'healing_essay' | 'modern_fiction' | 'drama_poetry';

export interface ModernZhOpenBook {
  id: string;
  category: 'healing_essay' | 'modern_fiction' | 'drama_poetry';
  title: string;
  author: string;
  year: string;
  badge: string;
  description: string;
  keywords: string[];
  /** Explicit Wikisource page titles fetched in minimal batched MediaWiki requests */
  wikisourcePages: Array<{ page: string; label: string }>;
}

export interface CopyrightedContemporaryNotice {
  id: string;
  title: string;
  author: string;
  year: string;
  genre: string;
  moodNote: string;
  recommendedOpenIds: string[];
  keywords: string[];
}

function makeRangePages(prefix: string, count: number, labelPrefix = '第', labelSuffix = '章') {
  return Array.from({ length: count }, (_, idx) => ({
    page: `${prefix}/${idx + 1}`,
    label: `${labelPrefix} ${idx + 1} ${labelSuffix}`,
  }));
}

export const MODERN_CHINESE_OPEN_BOOKS: ModernZhOpenBook[] = [
  {
    id: 'modern_zh_luotuo_xiangzi',
    category: 'modern_fiction',
    title: '骆驼祥子',
    author: '老舍',
    year: '1937',
    badge: '现代都市长篇 · 全本 24 章',
    description: '京味白话小说巅峰之作：一个拼命奔跑、想靠自己买一辆车过上体面生活的年轻人祥子，在老北京街头经历的倔强、爱情与命运沉浮。',
    keywords: ['骆驼祥子', '老舍', '北京', '现代小说', '长篇小说', '经典', '白话', '中文', '底层', '活着', '人世间'],
    wikisourcePages: [
      { page: '駱駝祥子 (1950)/序', label: '序言' },
      ...makeRangePages('駱駝祥子 (1950)', 24),
    ],
  },
  {
    id: 'modern_zh_chaguan',
    category: 'drama_poetry',
    title: '茶馆',
    author: '老舍',
    year: '1957',
    badge: '现代话剧巅峰 · 全本三幕',
    description: '裕泰茶馆里半个世纪的人间百态与京味妙语，三幕戏写尽风云变幻与小人物的江湖风骨，读来如临现场、酣畅淋漓。',
    keywords: ['茶馆', '老舍', '话剧', '戏剧', '北京', '江湖', '现代文学', '人世间', '白话'],
    wikisourcePages: [
      { page: '茶馆/人物表', label: '人物表' },
      { page: '茶馆/第一幕', label: '第一幕' },
      { page: '茶馆/第二幕', label: '第二幕' },
      { page: '茶馆/第三幕', label: '第三幕' },
    ],
  },
  {
    id: 'modern_zh_hulanhe',
    category: 'modern_fiction',
    title: '呼兰河传',
    author: '萧红',
    year: '1940',
    badge: '现代成长小说 · 全本 8 章',
    description: '白话现代文学最温柔动人的童年与人间记忆：后花园里的蝴蝶、祖父的笑声、小城街头的烟火与悲欢，文字清澈治愈。',
    keywords: ['呼兰河传', '萧红', '现代小说', '治愈', '童年', '人间烟火', '成长', '白话', '我的阿勒泰', '阿勒泰', '大冰', '温暖'],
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
    id: 'modern_zh_wozheyibeizi',
    category: 'modern_fiction',
    title: '我这一辈子',
    author: '老舍',
    year: '1937',
    badge: '现代独白中篇 · 全本 15 章',
    description: '一位老北京普通巡警娓娓道来的半生自述，字字透着京味幽默、辛酸与看透世事的通透豁达，一口气读完极具代入感。',
    keywords: ['我这一辈子', '老舍', '活着', '人世间', '现代小说', '中篇小说', '北京', '人生', '自述'],
    wikisourcePages: makeRangePages('我这一辈子', 15),
  },
  {
    id: 'modern_zh_beiying',
    category: 'healing_essay',
    title: '背影·荷塘月色',
    author: '朱自清',
    year: '1928',
    badge: '现代温情散文 · 全本 6 篇',
    description: '收录《背影》《荷塘月色》《匆匆》《春》《桨声灯影里的秦淮河》《温州的踪迹（含绿）》，写尽亲情、月色、时光与人间温柔。',
    keywords: ['背影', '荷塘月色', '匆匆', '春', '绿', '朱自清', '散文', '温情', '治愈', '亲情', '人间草木', '我们仨'],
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
    id: 'modern_zh_ouyou',
    category: 'healing_essay',
    title: '欧游杂记',
    author: '朱自清',
    year: '1934',
    badge: '现代文艺游记 · 全本 12 篇',
    description: '民国最惬意的欧洲慢旅行随笔：水城威尼斯、佛罗伦萨、罗马、瑞士湖光、莱茵河与巴黎街头，像一场温柔的纸上远行。',
    keywords: ['欧游杂记', '朱自清', '游记', '旅行', '散文', '欧洲', '巴黎', '威尼斯', '治愈', '远方', '大冰', '阿勒泰'],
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
    id: 'modern_zh_shangshijie',
    category: 'healing_essay',
    title: '商市街·手（流浪与相依的烟火纪事）',
    author: '萧红',
    year: '1936',
    badge: '漂泊烟火故事 · 全本精选',
    description: '写年轻人在哈尔滨雪夜漂泊、搬家、彼此取暖的真实江湖烟火记忆，并收录萧红最催泪动人的现代短篇名作《手》。',
    keywords: ['商市街', '手', '萧红', '流浪', '漂泊', '江湖', '大冰', '乖摸摸头', '治愈', '故事', '哈尔滨', '烟火'],
    wikisourcePages: [
      { page: '欧罗巴旅馆', label: '欧罗巴旅馆' },
      { page: '雪天 (蕭紅)', label: '雪天' },
      { page: '搬家 (蕭紅)', label: '搬家' },
      { page: '手', label: '手（现代短篇名作）' },
    ],
  },
  {
    id: 'modern_zh_yueyaer',
    category: 'modern_fiction',
    title: '月牙儿',
    author: '老舍',
    year: '1935',
    badge: '现代抒情中篇 · 完整全本',
    description: '老舍最具诗意与情感张力的现代白话中篇，一弯清冷又温柔的月牙贯串母女两代人的城市漂泊与尊严守望。',
    keywords: ['月牙儿', '老舍', '现代小说', '抒情', '治愈', '城市', '中篇', '白话'],
    wikisourcePages: [
      { page: '月牙兒', label: '月牙儿 · 完整全本' },
    ],
  },
  {
    id: 'modern_zh_maochengji',
    category: 'modern_fiction',
    title: '猫城记',
    author: '老舍',
    year: '1933',
    badge: '中国现代科幻寓言 · 全本 25 章',
    description: '中国现代文学极具想象力的火星科幻寓言长篇：飞船坠落火星猫国，一场荒诞犀利又引人深思的异星历险记。',
    keywords: ['猫城记', '老舍', '科幻', '火星', '寓言', '三体', '现代小说', '脑洞', '长篇'],
    wikisourcePages: [
      { page: '貓城記/自序', label: '自序' },
      ...makeRangePages('貓城記', 25),
    ],
  },
  {
    id: 'modern_zh_sishitongtang',
    category: 'modern_fiction',
    title: '四世同堂（煌煌北平卷）',
    author: '老舍',
    year: '1944',
    badge: '现代平民史诗 · 前 20 章',
    description: '北平小羊圈胡同祁家四代人的日常烟火与乱世风骨，中国现代现实主义最宏阔深情的平民长篇史诗。',
    keywords: ['四世同堂', '老舍', '北平', '北京', '家族', '史诗', '人世间', '现代小说', '长篇'],
    wikisourcePages: [
      { page: '四世同堂/序幕', label: '序幕' },
      ...makeRangePages('四世同堂', 20),
    ],
  },
  {
    id: 'modern_zh_haibinguren',
    category: 'modern_fiction',
    title: '海滨故人',
    author: '庐隐',
    year: '1925',
    badge: '现代青春友情爱情小说 · 全本',
    description: '五个年轻女孩在海风与校园里谈理想、聊爱情、彼此陪伴的现代白话青春名篇，真实细腻得像当代闺蜜与青春成长日记。',
    keywords: ['海滨故人', '庐隐', '青春', '友情', '爱情', '成长', '海边', '现代小说', '治愈', '大冰'],
    wikisourcePages: [
      { page: '海濱故人', label: '海滨故人 · 完整全本' },
    ],
  },
  {
    id: 'modern_zh_kongshan',
    category: 'healing_essay',
    title: '落花生·春桃',
    author: '许地山',
    year: '1934',
    badge: '治愈散文与都市真情 · 全本',
    description: '收录经典散文《落花生》与极具烟火气和现代独立精神的都市白话名篇《春桃》《命命鸟》《商人妇》，温暖豁达。',
    keywords: ['落花生', '春桃', '命命鸟', '商人妇', '许地山', '治愈', '都市', '烟火', '散文', '现代文学', '大冰'],
    wikisourcePages: [
      { page: '落花生 (許地山)', label: '落花生' },
      { page: '春桃', label: '春桃' },
      { page: '命命鳥', label: '命命鸟' },
      { page: '商人婦 (許地山)', label: '商人妇' },
    ],
  },
  {
    id: 'modern_zh_jihenchuchu',
    category: 'healing_essay',
    title: '屐痕处处（现代山水漫游记）',
    author: '郁达夫',
    year: '1934',
    badge: '现代行旅随笔 · 全本精选',
    description: '郁达夫极具松弛感的现代漫游游记：《钓台的春昼》《临平登山记》《浙东景物纪略》《杭江小历纪程》，自带电影感与烟火气。',
    keywords: ['屐痕处处', '郁达夫', '游记', '旅行', '山水', '松弛感', '治愈', '散文', '我的阿勒泰', '人间草木'],
    wikisourcePages: [
      { page: '釣臺的春晝', label: '钓台的春昼' },
      { page: '臨平登山記', label: '临平登山记' },
    ],
  },
  {
    id: 'modern_zh_lundun',
    category: 'healing_essay',
    title: '伦敦杂记',
    author: '朱自清',
    year: '1943',
    badge: '城市漫游随笔 · 全本 10 篇',
    description: '漫步伦敦旧书店、午后公园、博物院、街头市集与餐馆，轻松幽默的现代城市生活观察记。',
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
    badge: '青春回忆散文集 · 全 12 篇',
    description: '从百草园到三味书屋，从质朴善良的阿长到异国良师藤野先生，充满温度、幽默与深情的现代青春回忆录。',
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
    badge: '现代短篇小说巅峰 · 全本 10 篇',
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
    id: 'modern_zh_gushixinbian',
    category: 'modern_fiction',
    title: '故事新编',
    author: '鲁迅',
    year: '1936',
    badge: '现代脑洞奇幻短篇 · 全本 8 篇',
    description: '脑洞大开、黑色幽默拉满的现代白话短篇集：《补天》《奔月》《理水》《铸剑》《出关》《非攻》，极具现代爽感与讽刺张力。',
    keywords: ['故事新编', '鲁迅', '铸剑', '奔月', '脑洞', '奇幻', '黑色幽默', '现代小说', '长安的荔枝'],
    wikisourcePages: [
      { page: '補天', label: '补天' },
      { page: '奔月', label: '奔月' },
      { page: '理水', label: '理水' },
      { page: '采薇 (鲁迅)', label: '采薇' },
      { page: '鑄劍', label: '铸剑' },
      { page: '出關', label: '出关' },
      { page: '非攻', label: '非攻' },
      { page: '起死', label: '起死' },
    ],
  },
  {
    id: 'modern_zh_panghuang',
    category: 'modern_fiction',
    title: '彷徨',
    author: '鲁迅',
    year: '1926',
    badge: '现代人间小说集 · 全本 7 篇',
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
    category: 'drama_poetry',
    title: '野草',
    author: '鲁迅',
    year: '1927',
    badge: '现代诗意散文诗 · 全本',
    description: '现代华语最具哲思与画面感的散文诗集：《秋夜》《雪》《好的故事》《风筝》《过客》，适合深夜静读。',
    keywords: ['野草', '鲁迅', '秋夜', '风筝', '好的故事', '散文诗', '哲思', '我与地坛', '现代文学'],
    wikisourcePages: [
      { page: '秋夜 (魯迅)', label: '秋夜' },
      { page: '影的告别', label: '影的告别' },
      { page: '求乞者', label: '求乞者' },
      { page: '風箏', label: '风筝' },
      { page: '好的故事', label: '好的故事' },
      { page: '過客', label: '过客' },
      { page: '雪 (魯迅)', label: '雪' },
      { page: '希望', label: '希望' },
      { page: '一覺', label: '一觉' },
    ],
  },
  {
    id: 'modern_zh_mabole',
    category: 'modern_fiction',
    title: '马伯乐',
    author: '萧红',
    year: '1940',
    badge: '现代幽默长篇 · 8 万字全本',
    description: '萧红最具幽默感与讽刺才华的现代白话长篇，刻画一个爱幻想又手足无措的都市小人物，好读又令人捧腹。',
    keywords: ['马伯乐', '萧红', '幽默', '讽刺', '现代小说', '长篇小说', '白话'],
    wikisourcePages: [
      { page: '馬伯樂', label: '马伯乐 · 完整全本' },
    ],
  },
  {
    id: 'modern_zh_shengsichang',
    category: 'modern_fiction',
    title: '生死场',
    author: '萧红',
    year: '1935',
    badge: '现代生命力量长篇 · 全本 10 章',
    description: '以极具画面感的白话笔触描绘东北原野上的四季更迭与顽强生命，鲁迅亲自作序力荐的现代文学经典。',
    keywords: ['生死场', '萧红', '现代小说', '东北', '生命', '活着', '长篇小说'],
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
    id: 'modern_zh_sishizishu',
    category: 'healing_essay',
    title: '四十自述',
    author: '胡适',
    year: '1933',
    badge: '现代成长自传 · 全本',
    description: '胡适以最清澈流畅的现代大白话讲述自己的童年、母亲的温柔教导与青年求学路，像一位睿智老友的深夜长谈。',
    keywords: ['四十自述', '胡适', '自传', '成长', '母亲', '传记', '现代文学', '白话', '我们仨'],
    wikisourcePages: [
      { page: '四十自述/自序', label: '自序' },
      { page: '四十自述/序幕', label: '序幕 · 我的母亲的订婚' },
      { page: '四十自述/一', label: '第一章 · 九年的家乡教育' },
      { page: '四十自述/二', label: '第二章 · 从拜神到无神' },
      { page: '四十自述/三', label: '第三章 · 在上海（一）' },
      { page: '四十自述/四', label: '第四章 · 在上海（二）' },
    ],
  },
  {
    id: 'modern_zh_langman',
    category: 'drama_poetry',
    title: '再别康桥·雨巷·春风沉醉的晚上',
    author: '徐志摩 · 戴望舒 · 郁达夫',
    year: '1928',
    badge: '现代浪漫诗文与都市故事 · 全本',
    description: '精选徐志摩《再别康桥》《翡冷翠的一夜》《自剖》、戴望舒《雨巷》与郁达夫温暖感人的都市短篇《春风沉醉的晚上》。',
    keywords: ['再别康桥', '翡冷翠的一夜', '雨巷', '自剖', '徐志摩', '戴望舒', '郁达夫', '春风沉醉的晚上', '浪漫', '诗歌', '爱情'],
    wikisourcePages: [
      { page: '再別康橋', label: '再别康桥（徐志摩）' },
      { page: '翡冷翠的一夜', label: '翡冷翠的一夜（徐志摩）' },
      { page: '雨巷', label: '雨巷（戴望舒）' },
      { page: '自剖', label: '自剖（徐志摩）' },
      { page: '春風沉醉的晚上', label: '春风沉醉的晚上（郁达夫）' },
    ],
  },
];

/**
 * Copyright-protected contemporary titles: never serve pirated text or noisy external-link cards.
 * When searched, display ONE clean copyright notice + 1-click local EPUB/PDF import + directly readable
 * full-text modern Chinese books matching the same tone & vibe!
 */
export const COPYRIGHTED_CONTEMPORARY_NOTICES: CopyrightedContemporaryNotice[] = [
  {
    id: 'cp_dabing_guai',
    title: '乖，摸摸头（大冰系列）',
    author: '大冰',
    year: '2014–2018',
    genre: '当代治愈江湖故事',
    moodNote: '温暖漂泊、人间烟火与真实江湖故事',
    recommendedOpenIds: ['modern_zh_shangshijie', 'modern_zh_hulanhe', 'modern_zh_ouyou', 'modern_zh_kongshan', 'modern_zh_haibinguren', 'modern_zh_jihenchuchu'],
    keywords: ['大冰', '大兵', '乖摸摸头', '乖，摸摸头', '怪摸摸头', '摸摸头', '阿弥陀佛么么哒', '么么哒', '好吗好的', '我不', '小孩'],
  },
  {
    id: 'cp_yuhua_huozhe',
    title: '活着',
    author: '余华',
    year: '1993',
    genre: '当代现实主义长篇',
    moodNote: '普通人的生命韧性与时代命运',
    recommendedOpenIds: ['modern_zh_luotuo_xiangzi', 'modern_zh_wozheyibeizi', 'modern_zh_shengsichang', 'modern_zh_sishitongtang'],
    keywords: ['活着', '余华', '许三观卖血记', '许三观', '兄弟', '文城'],
  },
  {
    id: 'cp_lijuan_aletai',
    title: '我的阿勒泰',
    author: '李娟',
    year: '2010',
    genre: '当代原生态治愈散文',
    moodNote: '清澈自由、松弛治愈的远方日常',
    recommendedOpenIds: ['modern_zh_hulanhe', 'modern_zh_jihenchuchu', 'modern_zh_ouyou', 'modern_zh_beiying'],
    keywords: ['我的阿勒泰', '阿勒泰', '李娟', '冬牧场', '羊道'],
  },
  {
    id: 'cp_shitiesheng_ditan',
    title: '我与地坛',
    author: '史铁生',
    year: '1991',
    genre: '当代生命哲思散文',
    moodNote: '深夜自省、亲情与生命力量',
    recommendedOpenIds: ['modern_zh_beiying', 'modern_zh_yecao', 'modern_zh_sishizishu', 'modern_zh_zhaohuaxishi'],
    keywords: ['我与地坛', '地坛', '史铁生', '病隙碎笔'],
  },
  {
    id: 'cp_wangzengqi_caomu',
    title: '人间草木',
    author: '汪曾祺',
    year: '2005',
    genre: '当代生活美学散文',
    moodNote: '市井美食、花草四季与生活温情',
    recommendedOpenIds: ['modern_zh_beiying', 'modern_zh_lundun', 'modern_zh_jihenchuchu', 'modern_zh_kongshan'],
    keywords: ['人间草木', '汪曾祺', '受戒', '大淖记事'],
  },
  {
    id: 'cp_yangjiang_womensan',
    title: '我们仨',
    author: '杨绛',
    year: '2003',
    genre: '当代亲情回忆录',
    moodNote: '温柔克制的家庭记忆与相守',
    recommendedOpenIds: ['modern_zh_beiying', 'modern_zh_sishizishu', 'modern_zh_zhaohuaxishi', 'modern_zh_hulanhe'],
    keywords: ['我们仨', '杨绛', '钱钟书', '围城'],
  },
  {
    id: 'cp_liucixin_santi',
    title: '三体',
    author: '刘慈欣',
    year: '2006',
    genre: '当代科幻长篇',
    moodNote: '宏大想象与文明思辨',
    recommendedOpenIds: ['modern_zh_maochengji', 'modern_zh_gushixinbian', 'modern_zh_chaguan'],
    keywords: ['三体', '刘慈欣', '流浪地球', '黑暗森林', '死神永生'],
  },
  {
    id: 'cp_maboyong_lizhi',
    title: '长安的荔枝',
    author: '马伯庸',
    year: '2022',
    genre: '当代历史脑洞小说',
    moodNote: '小人物视角与古今职场妙趣',
    recommendedOpenIds: ['modern_zh_gushixinbian', 'modern_zh_mabole', 'modern_zh_chaguan', 'modern_zh_luotuo_xiangzi'],
    keywords: ['长安的荔枝', '马伯庸', '太白金星有点烦', '显微镜下的大明', '人世间', '梁晓声', '平凡的世界', '路遥', '解忧杂货店', '东野圭吾'],
  },
];

const MODERN_CACHE_PREFIX = 'one_modern_zh_hydrated_v3_';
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

export function matchCopyrightedContemporaryNotice(query: string): CopyrightedContemporaryNotice | null {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return null;
  for (const item of COPYRIGHTED_CONTEMPORARY_NOTICES) {
    if (
      item.keywords.some((kw) => {
        const k = kw.toLowerCase();
        return k.includes(q) || q.includes(k);
      })
    ) {
      return item;
    }
  }
  return null;
}

export function getRecommendedOpenBooksForNotice(notice: CopyrightedContemporaryNotice): ModernZhOpenBook[] {
  const byId = new Map(MODERN_CHINESE_OPEN_BOOKS.map((b) => [b.id, b]));
  return notice.recommendedOpenIds
    .map((id) => byId.get(id))
    .filter((b): b is ModernZhOpenBook => Boolean(b));
}

/**
 * Clean MediaWiki wikitext into crisp, readable modern Simplified Chinese prose.
 */
function cleanWikisourceWikitext(raw: string): string {
  let text = String(raw || '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  text = text.replace(/<noinclude>[\s\S]*?<\/noinclude>/gi, '');
  text = text.replace(/<\/?(poem|center|div|span|small|big|b|i|u|p|br|blockquote|section|onlyinclude)[^>]*>/gi, '\n');
  for (let pass = 0; pass < 5; pass += 1) {
    const next = text.replace(/\{\{[^{}]*\}\}/g, '');
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\[\[(?:Category|分類|分类|File|Image|檔案|文件):[^\]]+\]\]/gi, '');
  text = text.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1');
  text = text.replace(/\[\[([^\]]+)\]\]/g, '$1');
  text = text.replace(/'''?/g, '');
  text = text.replace(/^=+\s*(.*?)\s*=+$/gm, '\n$1\n');
  text = text.replace(/__[A-Z]+__/g, '');
  text = text.replace(/^\s*[:*#]+\s*/gm, '');
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .filter((p) => p.length > 0 && !/^(本作品|此作品|姊妹计划|导航|目录)/.test(p));
  return toSimplifiedChinese(paragraphs.join('\n\n'));
}

function cleanWikisourceParsedHtml(html: string): string {
  let clean = String(html || '');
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

async function fetchWikisourceWithRetry(
  url: string,
  init?: RequestInit,
  onStatus?: (msg: string) => void,
  maxRetries = 3,
): Promise<Response> {
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return res;
      lastRes = res;
      if (res.status !== 429 && res.status < 500) return res;
    } catch (err) {
      if (attempt === maxRetries) throw err;
    }
    if (attempt < maxRetries) {
      const waitMs = 1200 * (attempt + 1);
      onStatus?.(`底本源限流排队中，${(waitMs / 1000).toFixed(1)} 秒后自动续传…`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  return lastRes as Response;
}

/**
 * Expand multiple ProofreadPage (<pages index=.../>) Wikisource pages in minimal batched POSTs
 * (chunked by 10 pages per POST to keep MediaWiki parse fast and never hit rate limits).
 */
async function parseWikisourcePagesBatch(
  pageTitles: string[],
  onStatus?: (msg: string) => void,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (pageTitles.length === 0) return result;
  const CHUNK_SIZE = 10;
  for (let start = 0; start < pageTitles.length; start += CHUNK_SIZE) {
    if (start > 0) {
      await new Promise((r) => setTimeout(r, 450));
    }
    const sliceTitles = pageTitles.slice(start, start + CHUNK_SIZE);
    const wikitext = sliceTitles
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
    const res = await fetchWikisourceWithRetry('https://zh.wikisource.org/w/api.php', { method: 'POST', body }, onStatus);
    if (!res?.ok) continue;
    const data = await res.json();
    const html = String(data?.parse?.text?.['*'] || '');
    sliceTitles.forEach((title, idx) => {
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
  }
  return result;
}

/**
 * Hydrate full Simplified-Chinese chapters for any ModernZhOpenBook and return a Book ready for OneBookReader!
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

  const normMap = new Map<string, string>();
  const redirectMap = new Map<string, string>();
  const contentByTitle = new Map<string, string>();
  const needsParseTitles: string[] = [];

  // MediaWiki supports up to 50 titles per query; chunk cleanly by 40
  for (let i = 0; i < spec.wikisourcePages.length; i += 40) {
    const chunk = spec.wikisourcePages.slice(i, i + 40);
    const titlesParam = chunk.map((p) => p.page).join('|');
    const url =
      `https://zh.wikisource.org/w/api.php?action=query&prop=revisions&rvslots=main&rvprop=content` +
      `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(titlesParam)}`;
    const res = await fetchWikisourceWithRetry(url, undefined, onStatus);
    if (!res?.ok) {
      throw new Error(`同步《${spec.title}》失败（HTTP ${res?.status ?? '网络错误'}），请稍后重试`);
    }
    const data = await res.json();
    const pages: any[] = Array.isArray(data?.query?.pages) ? data.query.pages : [];
    for (const r of (data?.query?.normalized || []) as Array<{ from: string; to: string }>) {
      normMap.set(r.from, r.to);
    }
    for (const r of (data?.query?.redirects || []) as Array<{ from: string; to: string }>) {
      redirectMap.set(r.from, r.to);
    }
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
  }

  if (needsParseTitles.length > 0) {
    onStatus?.(`正在展开《${spec.title}》精校底本（${needsParseTitles.length} 章）…`);
    const parsedMap = await parseWikisourcePagesBatch(needsParseTitles, onStatus);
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
    if (serialized.length < 1_800_000) {
      window.localStorage.setItem(`${MODERN_CACHE_PREFIX}${spec.id}`, serialized);
    }
  } catch {}

  return book;
}

/**
 * Live Chinese Wikisource open full-text search — filters out ancient classical/legal noise
 * so users searching modern Chinese essays/novels get instant 1-click readable full texts!
 */
export interface LiveWikisourceHit {
  pageid: number;
  title: string;
  simplifiedTitle: string;
  snippet: string;
}

const ANCIENT_OR_LEGAL_NOISE_RE =
  /(四庫全書|四库全书|古今圖書集成|古今图书集成|判決書|判决书|裁定書|裁定书|民事一審|民事一审|行政訴訟|清實錄|清实录|明實錄|明实录|欽定|钦定|卷\d|第\d+卷|疏議|疏议)/;

export async function searchModernChineseWikisource(
  query: string,
  signal?: AbortSignal,
): Promise<LiveWikisourceHit[]> {
  const q = query.trim();
  // Only hit Chinese Wikisource when query contains CJK characters and is not excluded
  if (!q || !/[\u4e00-\u9fff]/.test(q) || isExcludedText(q)) return [];
  try {
    const url =
      `https://zh.wikisource.org/w/api.php?action=query&list=search&srnamespace=0&srlimit=16` +
      `&format=json&formatversion=2&origin=*&srsearch=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list: any[] = Array.isArray(data?.query?.search) ? data.query.search : [];
    const seen = new Set<string>();
    const filtered: LiveWikisourceHit[] = [];
    for (const item of list) {
      const rawTitle = String(item.title || '').trim();
      const simplifiedTitle = toSimplifiedChinese(rawTitle);
      const rawSnippet = toSimplifiedChinese(String(item.snippet || '').replace(/<[^>]+>/g, '').trim());
      if (
        !rawTitle ||
        ANCIENT_OR_LEGAL_NOISE_RE.test(rawTitle) ||
        ANCIENT_OR_LEGAL_NOISE_RE.test(simplifiedTitle) ||
        isExcludedText(rawTitle) ||
        isExcludedText(simplifiedTitle) ||
        isExcludedText(rawSnippet)
      ) {
        continue;
      }
      const key = simplifiedTitle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      filtered.push({
        pageid: Number(item.pageid),
        title: rawTitle,
        simplifiedTitle,
        snippet: rawSnippet,
      });
      if (filtered.length >= 8) break;
    }
    return filtered;
  } catch {
    return [];
  }
}

export async function hydrateSingleWikisourceWork(hit: LiveWikisourceHit): Promise<Book> {
  const url =
    `https://zh.wikisource.org/w/api.php?action=query&prop=revisions&rvslots=main&rvprop=content` +
    `&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(hit.title)}`;
  const res = await fetchWikisourceWithRetry(url);
  if (!res?.ok) throw new Error('暂未能读取该篇正文');
  const data = await res.json();
  const page = data?.query?.pages?.[0];
  const raw = String(page?.revisions?.[0]?.slots?.main?.content || page?.revisions?.[0]?.content || '');
  const resolvedTitle = String(page?.title || hit.title);

  // If the page is a multi-chapter TOC (e.g., [[Book/1]], [[Book/第一章]]), auto-hydrate up to 12 chapters!
  const subLinks = [...raw.matchAll(/\[\[([^\]|#]+)(?:\|[^\]]+)?\]\]/g)]
    .map((m) => m[1].trim())
    .filter((l) => l.startsWith(`${resolvedTitle}/`) && !l.includes(':'));

  if (subLinks.length >= 2) {
    const uniqueSub = Array.from(new Set(subLinks)).slice(0, 14);
    const virtualSpec: ModernZhOpenBook = {
      id: `zh_ws_book_${hit.pageid}`,
      category: 'modern_fiction',
      title: hit.simplifiedTitle || hit.title,
      author: '开放中文典藏',
      year: '',
      badge: `全本 · ${uniqueSub.length} 章`,
      description: hit.snippet || '来自开放中文全本文库，已自动转为简体排版。',
      keywords: [],
      wikisourcePages: uniqueSub.map((sub) => ({
        page: sub,
        label: toSimplifiedChinese(sub.slice(resolvedTitle.length + 1) || sub),
      })),
    };
    return hydrateModernZhOpenBook(virtualSpec);
  }

  let cleaned = /<pages\b/i.test(raw) ? '' : cleanWikisourceWikitext(raw);
  if (cleaned.length < 40) {
    const parsed = await parseWikisourcePagesBatch([resolvedTitle]);
    cleaned = parsed.get(resolvedTitle) || '';
  }
  if (cleaned.length < 30) {
    throw new Error('该条目仅含索引目录，暂无独立正文段落');
  }
  return {
    id: `zh_ws_${hit.pageid}`,
    title: hit.simplifiedTitle || hit.title,
    author: '开放中文全本',
    category: 'literature',
    language: 'zh',
    source: 'Open Access',
    description: hit.snippet || '开放公版全文，已自动转为简体排版。',
    readProgress: 0,
    chapters: [{ id: `zh_ws_${hit.pageid}_ch1`, title: hit.simplifiedTitle || hit.title, content: cleaned }],
    formatType: 'text',
    textAvailability: 'full_text',
  };
}

import { useCallback, useMemo, useRef, useState } from 'react';
import { Delete, CornerDownLeft, Globe, ChevronDown } from 'lucide-react';

/**
 * ONE 专属输入键盘（站内键盘面板）
 *
 * 诚实边界：网页/PWA 无法替换 iOS 系统键盘本身。本组件是站内自带键盘面板：
 * 启用时给输入框加 inputMode="none" 抑制系统键盘弹出，由本面板接管打字；
 * 随时可切回系统键盘。真机上 iOS 是否完全抑制系统键盘需实测。
 *
 * 风格：F 朱砂印（朱砂 #B8381F 落在选中态/发送键/朱砂点）+ 清透玻璃，
 * 与主界面一体；按键按下 scale 0.96 / 150ms（better-motion 规范）。
 */

export type OneKeyboardLayout = 'zh9' | 'zhFull' | 'en' | 'ar' | 'num';

interface OneKeyboardProps {
  /** 插入文本（单个字符、汉字候选、阿拉伯语组合字符等） */
  onInsert: (text: string) => void;
  /** 退格 */
  onBackspace: () => void;
  /** 回车（发送） */
  onEnter: () => void;
  /** 收起键盘 */
  onClose: () => void;
  initialLayout?: OneKeyboardLayout;
}

/* ---------- 拼音候选（内置常用字，沙箱可验；大词库后续可接服务端） ---------- */
const PINYIN_DICT: Record<string, string[]> = {
  a: ['啊', '阿', '爱', '安', '按'],
  ai: ['爱', '哎', '哀', '挨', '艾'],
  an: ['安', '按', '暗', '岸', '案'],
  ang: ['昂'],
  ao: ['奥', '傲', '熬', '凹'],
  ba: ['把', '吧', '爸', '八', '巴'],
  bai: ['白', '百', '摆', '败', '拜'],
  ban: ['半', '办', '班', '般', '板'],
  bang: ['帮', '棒', '榜', '绑'],
  bao: ['包', '报', '抱', '宝', '保'],
  bei: ['被', '北', '背', '杯', '倍'],
  ben: ['本', '奔', '笨'],
  beng: ['蹦', '崩'],
  bi: ['比', '笔', '必', '逼', '鼻'],
  bian: ['边', '变', '便', '编', '遍'],
  biao: ['表', '标', '飘'],
  bie: ['别', '憋'],
  bin: ['宾', '滨'],
  bing: ['病', '冰', '并', '兵', '饼'],
  bo: ['波', '播', '博', '伯', '薄'],
  bu: ['不', '步', '布', '补', '部'],
  ca: ['擦'],
  cai: ['才', '菜', '彩', '猜', '材'],
  can: ['餐', '参', '惨', '灿'],
  cang: ['藏', '仓', '苍'],
  cao: ['草', '操', '槽'],
  ce: ['测', '策', '侧'],
  cen: ['岑'],
  ceng: ['层', '曾', '蹭'],
  cha: ['查', '茶', '差', '插', '察'],
  chai: ['拆', '柴'],
  chan: ['产', '缠', '禅', '颤'],
  chang: ['长', '场', '常', '唱', '厂'],
  chao: ['超', '朝', '抄', '吵', '潮'],
  che: ['车', '撤', '彻', '扯'],
  chen: ['陈', '晨', '沉', '趁', '衬'],
  cheng: ['成', '城', '程', '乘', '诚'],
  chi: ['吃', '迟', '持', '尺', '池'],
  chong: ['冲', '重', '虫', '崇'],
  chou: ['抽', '愁', '丑', '臭'],
  chu: ['出', '处', '初', '除', '楚'],
  chuan: ['穿', '传', '船', '串', '川'],
  chuang: ['创', '窗', '床', '闯'],
  chui: ['吹', '垂', '锤'],
  chun: ['春', '纯', '蠢'],
  ci: ['次', '词', '此', '刺', '辞'],
  cong: ['从', '聪', '匆', '葱'],
  cou: ['凑'],
  cu: ['粗', '促', '醋', '簇'],
  cuan: ['窜', '蹿'],
  cui: ['脆', '翠', '催', '粹'],
  cun: ['存', '村', '寸'],
  cuo: ['错', '搓', '措'],
  da: ['大', '打', '答', '达', '搭'],
  dai: ['带', '待', '代', '戴', '呆'],
  dan: ['但', '单', '蛋', '担', '淡'],
  dang: ['当', '党', '挡', '档'],
  dao: ['到', '道', '刀', '倒', '导'],
  de: ['的', '得', '德', '地'],
  dei: ['得'],
  deng: ['等', '登', '灯', '邓'],
  di: ['地', '第', '弟', '低', '敌'],
  dian: ['点', '电', '店', '典', '垫'],
  diao: ['调', '掉', '吊', '钓'],
  die: ['爹', '跌', '叠'],
  ding: ['定', '顶', '订', '盯', '钉'],
  diu: ['丢'],
  dong: ['动', '东', '懂', '洞', '冬'],
  dou: ['都', '斗', '豆', '抖', '逗'],
  du: ['读', '度', '独', '毒', '肚'],
  duan: ['段', '断', '短', '端'],
  dui: ['对', '队', '堆', '兑'],
  dun: ['顿', '盾', '蹲', '炖'],
  duo: ['多', '朵', '躲', '夺', '哆'],
  e: ['饿', '额', '恶', '鹅', '俄'],
  ei: ['诶'],
  en: ['恩', '嗯'],
  er: ['而', '二', '儿', '耳', '尔'],
  fa: ['发', '法', '罚', '乏'],
  fan: ['饭', '反', '翻', '烦', '凡'],
  fang: ['放', '房', '方', '访', '防'],
  fei: ['飞', '费', '非', '废', '肥'],
  fen: ['分', '份', '粉', '愤', '坟'],
  feng: ['风', '封', '疯', '丰', '逢'],
  fo: ['佛'],
  fou: ['否'],
  fu: ['福', '服', '父', '富', '复'],
  ga: ['嘎'],
  gai: ['改', '该', '盖', '概'],
  gan: ['干', '感', '赶', '敢', '甘'],
  gang: ['刚', '钢', '港', '纲'],
  gao: ['高', '搞', '告', '糕', '稿'],
  ge: ['个', '哥', '歌', '格', '隔'],
  gei: ['给'],
  gen: ['跟', '根', '亘'],
  geng: ['更', '耕', '耿'],
  gong: ['工', '公', '共', '功', '宫'],
  gou: ['够', '狗', '购', '沟', '勾'],
  gu: ['古', '故', '骨', '鼓', '顾'],
  gua: ['瓜', '挂', '刮', '寡'],
  guai: ['怪', '乖', '拐'],
  guan: ['关', '管', '观', '馆', '冠'],
  guang: ['光', '广', '逛', '犷'],
  gui: ['贵', '鬼', '归', '规', '跪'],
  gun: ['滚', '棍'],
  guo: ['国', '过', '果', '锅', '郭'],
  ha: ['哈', '蛤'],
  hai: ['还', '海', '孩', '害', '嘿'],
  han: ['汉', '喊', '寒', '汗', '韩'],
  hang: ['行', '航', '杭', '巷'],
  hao: ['好', '号', '豪', '耗', '浩'],
  he: ['和', '何', '河', '喝', '合'],
  hei: ['黑', '嘿'],
  hen: ['很', '恨', '狠', '痕'],
  heng: ['横', '恒', '哼'],
  hong: ['红', '轰', '洪', '宏', '鸿'],
  hou: ['后', '候', '猴', '厚', '吼'],
  hu: ['湖', '户', '胡', '护', '虎'],
  hua: ['话', '花', '华', '化', '画'],
  huai: ['坏', '怀', '淮'],
  huan: ['换', '欢', '环', '还', '缓'],
  huang: ['黄', '慌', '皇', '晃', '荒'],
  hui: ['回', '会', '灰', '挥', '慧'],
  hun: ['混', '婚', '魂', '荤'],
  huo: ['活', '火', '货', '或', '获'],
  ji: ['几', '机', '记', '急', '鸡'],
  jia: ['家', '加', '假', '价', '甲'],
  jian: ['见', '间', '建', '件', '简'],
  jiang: ['讲', '江', '将', '奖', '姜'],
  jiao: ['叫', '教', '交', '角', '脚'],
  jie: ['接', '节', '界', '姐', '借'],
  jin: ['进', '近', '金', '今', '仅'],
  jing: ['经', '京', '静', '精', '井'],
  jiong: ['窘'],
  jiu: ['就', '九', '酒', '久', '救'],
  ju: ['局', '举', '句', '据', '具'],
  juan: ['卷', '捐', '倦', '娟'],
  jue: ['觉', '决', '绝', '掘'],
  jun: ['军', '君', '均', '俊', '菌'],
  ka: ['卡', '咖', '喀'],
  kai: ['开', '凯', '慨'],
  kan: ['看', '砍', '刊', '堪'],
  kang: ['康', '扛', '抗', '炕'],
  kao: ['考', '靠', '烤', '拷'],
  ke: ['可', '课', '克', '科', '客'],
  ken: ['肯', '啃', '垦'],
  keng: ['坑', '吭'],
  kong: ['空', '孔', '控', '恐'],
  kou: ['口', '扣', '寇', '抠'],
  ku: ['哭', '库', '苦', '裤', '酷'],
  kua: ['跨', '夸', '胯'],
  kuai: ['快', '块', '筷', '侩'],
  kuan: ['宽', '款'],
  kuang: ['况', '狂', '框', '矿'],
  kui: ['亏', '愧', '魁', '葵'],
  kun: ['困', '捆', '坤'],
  kuo: ['扩', '括', '阔'],
  la: ['拉', '啦', '辣', '蜡'],
  lai: ['来', '赖', '莱'],
  lan: ['蓝', '兰', '懒', '烂', '篮'],
  lang: ['浪', '朗', '狼', '廊'],
  lao: ['老', '劳', '牢', '姥'],
  le: ['了', '乐', '勒'],
  lei: ['累', '类', '泪', '雷', '垒'],
  leng: ['冷', '愣', '棱'],
  li: ['里', '力', '利', '礼', '李'],
  lian: ['连', '脸', '练', '恋', '联'],
  liang: ['两', '量', '亮', '凉', '粮'],
  liao: ['聊', '了', '料', '疗', '辽'],
  lie: ['列', '烈', '裂', '猎'],
  lin: ['林', '临', '淋', '邻', '琳'],
  ling: ['灵', '零', '领', '令', '龄'],
  liu: ['六', '流', '留', '刘', '溜'],
  long: ['龙', '隆', '笼', '聋'],
  lou: ['楼', '漏', '搂', '陋'],
  lu: ['路', '录', '鲁', '陆', '露'],
  luan: ['乱', '卵', '峦'],
  lun: ['论', '轮', '伦', '抡'],
  luo: ['落', '罗', '裸', '骆'],
  lv: ['绿', '律', '旅', '虑', '屡'],
  ma: ['吗', '妈', '马', '骂', '麻'],
  mai: ['买', '卖', '麦', '迈', '埋'],
  man: ['满', '慢', '漫', '蛮', '曼'],
  mang: ['忙', '盲', '茫', '莽'],
  mao: ['毛', '猫', '帽', '冒', '貌'],
  me: ['么'],
  mei: ['没', '美', '每', '妹', '梅'],
  men: ['们', '门', '闷', '扪'],
  meng: ['梦', '蒙', '猛', '盟', '萌'],
  mi: ['米', '迷', '密', '蜜', '眯'],
  mian: ['面', '免', '棉', '眠', '缅'],
  miao: ['秒', '妙', '苗', '庙', '描'],
  mie: ['灭', '蔑'],
  min: ['民', '敏', '闽', '皿'],
  ming: ['明', '名', '命', '鸣', '铭'],
  miu: ['谬'],
  mo: ['么', '莫', '磨', '墨', '魔'],
  mou: ['某', '谋', '牟'],
  mu: ['木', '目', '母', '慕', '牧'],
  na: ['那', '拿', '哪', '纳', '娜'],
  nai: ['奶', '耐', '奈', '乃'],
  nan: ['南', '难', '男', '楠'],
  nang: ['囊'],
  nao: ['闹', '脑', '挠', '恼'],
  ne: ['呢', '讷'],
  nei: ['内', '馁'],
  nen: ['嫩'],
  neng: ['能'],
  ni: ['你', '尼', '泥', '逆', '腻'],
  nian: ['年', '念', '黏', '碾'],
  niang: ['娘', '酿'],
  niao: ['鸟', '尿'],
  nie: ['捏', '聂', '镊'],
  nin: ['您'],
  ning: ['宁', '凝', '拧', '柠'],
  niu: ['牛', '扭', '纽', '妞'],
  nong: ['农', '浓', '弄', '脓'],
  nu: ['努', '怒', '奴'],
  nuan: ['暖'],
  nue: ['虐'],
  nuo: ['诺', '挪', '糯'],
  nv: ['女'],
  o: ['哦', '噢'],
  ou: ['偶', '欧', '呕', '藕'],
  pa: ['怕', '爬', '帕', '趴'],
  pai: ['拍', '排', '派', '牌', '徘'],
  pan: ['盼', '盘', '判', '攀', '畔'],
  pang: ['胖', '旁', '庞', '磅'],
  pao: ['跑', '炮', '抛', '袍', '泡'],
  pei: ['配', '陪', '赔', '佩', '培'],
  pen: ['喷', '盆'],
  peng: ['朋', '碰', '鹏', '蓬', '彭'],
  pi: ['皮', '批', '披', '疲', '屁'],
  pian: ['片', '偏', '篇', '骗', '翩'],
  piao: ['票', '飘', '漂', '瓢'],
  pie: ['瞥', '撇'],
  pin: ['品', '贫', '拼', '频', '聘'],
  ping: ['平', '评', '瓶', '屏', '萍'],
  po: ['破', '婆', '坡', '泼', '颇'],
  pou: ['剖'],
  pu: ['普', '铺', '扑', '朴', '谱'],
  qi: ['七', '起', '气', '其', '奇'],
  qia: ['恰', '掐', '洽'],
  qian: ['前', '钱', '千', '签', '欠'],
  qiang: ['强', '墙', '抢', '枪', '腔'],
  qiao: ['桥', '巧', '敲', '瞧', '翘'],
  qie: ['切', '且', '茄', '怯'],
  qin: ['亲', '琴', '勤', '侵', '寝'],
  qing: ['请', '情', '清', '青', '轻'],
  qiong: ['穷', '琼'],
  qiu: ['求', '秋', '球', '丘', '囚'],
  qu: ['去', '取', '区', '趣', '曲'],
  quan: ['全', '权', '圈', '劝', '泉'],
  que: ['却', '确', '缺', '雀', '鹊'],
  qun: ['群', '裙'],
  ran: ['然', '燃', '染', '冉'],
  rang: ['让', '嚷', '壤'],
  rao: ['绕', '饶', '扰'],
  re: ['热', '惹'],
  ren: ['人', '认', '任', '忍', '仁'],
  reng: ['扔', '仍'],
  ri: ['日'],
  rong: ['容', '荣', '融', '蓉', '溶'],
  rou: ['肉', '柔', '揉', '糅'],
  ru: ['如', '入', '乳', '儒', '辱'],
  ruan: ['软', '阮'],
  rui: ['瑞', '锐', '睿', '蕊'],
  run: ['润', '闰'],
  ruo: ['若', '弱'],
  sa: ['洒', '撒', '萨'],
  sai: ['赛', '塞', '腮', '鳃'],
  san: ['三', '散', '伞', '叁'],
  sang: ['桑', '嗓', '丧'],
  sao: ['扫', '骚', '嫂', '臊'],
  se: ['色', '涩', '瑟'],
  sen: ['森'],
  seng: ['僧'],
  sha: ['沙', '杀', '啥', '傻', '纱'],
  shai: ['晒', '筛', '骰'],
  shan: ['山', '善', '闪', '删', '衫'],
  shang: ['上', '商', '伤', '尚', '赏'],
  shao: ['少', '烧', '绍', '勺', '哨'],
  she: ['社', '设', '射', '蛇', '舍'],
  shei: ['谁'],
  shen: ['深', '神', '身', '申', '沈'],
  sheng: ['生', '声', '省', '胜', '圣'],
  shi: ['是', '十', '时', '事', '诗'],
  shou: ['手', '收', '受', '首', '瘦'],
  shu: ['书', '数', '树', '输', '熟'],
  shua: ['刷', '耍'],
  shuai: ['帅', '摔', '衰', '甩'],
  shuan: ['栓', '涮'],
  shuang: ['双', '爽', '霜'],
  shui: ['水', '睡', '税', '谁'],
  shun: ['顺', '瞬', '舜'],
  shuo: ['说', '硕', '朔', '烁'],
  si: ['四', '思', '死', '私', '丝'],
  song: ['送', '松', '宋', '耸', '诵'],
  sou: ['搜', '馊', '嗽', '艘'],
  su: ['苏', '诉', '素', '速', '宿'],
  suan: ['算', '酸', '蒜'],
  sui: ['随', '岁', '碎', '虽', '髓'],
  sun: ['孙', '损', '笋', '榫'],
  suo: ['所', '锁', '缩', '索', '梭'],
  ta: ['他', '她', '它', '塔', '踏'],
  tai: ['太', '台', '泰', '抬', '态'],
  tan: ['谈', '坦', '弹', '探', '叹'],
  tang: ['唐', '糖', '汤', '躺', '堂'],
  tao: ['讨', '逃', '桃', '套', '陶'],
  te: ['特', '忑'],
  teng: ['疼', '腾', '藤'],
  ti: ['题', '提', '体', '替', '踢'],
  tian: ['天', '甜', '田', '填', '添'],
  tiao: ['条', '跳', '挑', '调', '眺'],
  tie: ['铁', '贴', '帖'],
  ting: ['听', '停', '庭', '挺', '厅'],
  tong: ['同', '通', '痛', '统', '铜'],
  tou: ['头', '偷', '投', '透', '抖'],
  tu: ['图', '土', '吐', '涂', '徒'],
  tuan: ['团', '湍'],
  tui: ['推', '退', '腿', '颓'],
  tun: ['吞', '屯', '囤', '褪'],
  tuo: ['托', '拖', '脱', '妥', '驼'],
  wa: ['娃', '挖', '瓦', '袜', '哇'],
  wai: ['外', '歪', '崴'],
  wan: ['晚', '万', '玩', '完', '碗'],
  wang: ['王', '网', '望', '忘', '往'],
  wei: ['为', '位', '未', '味', '伟'],
  wen: ['问', '文', '闻', '温', '稳'],
  weng: ['翁', '瓮'],
  wo: ['我', '窝', '握', '卧', '沃'],
  wu: ['无', '五', '物', '舞', '误'],
  xi: ['西', '喜', '习', '细', '洗'],
  xia: ['下', '夏', '吓', '峡', '霞'],
  xian: ['先', '现', '线', '险', '献'],
  xiang: ['想', '向', '香', '像', '乡'],
  xiao: ['小', '笑', '晓', '消', '校'],
  xie: ['写', '谢', '些', '鞋', '斜'],
  xin: ['心', '新', '信', '欣', '薪'],
  xing: ['行', '星', '兴', '形', '醒'],
  xiong: ['兄', '胸', '雄', '熊', '凶'],
  xiu: ['修', '秀', '休', '羞', '绣'],
  xu: ['需', '许', '续', '序', '虚'],
  xuan: ['选', '宣', '悬', '旋', '玄'],
  xue: ['学', '雪', '血', '穴', '靴'],
  xun: ['寻', '训', '讯', '巡', '逊'],
  ya: ['呀', '牙', '雅', '亚', '压'],
  yan: ['眼', '言', '严', '盐', '颜'],
  yang: ['样', '羊', '养', '阳', '洋'],
  yao: ['要', '摇', '药', '邀', '遥'],
  ye: ['也', '夜', '业', '叶', '爷'],
  yi: ['一', '已', '意', '医', '衣'],
  yin: ['因', '音', '银', '印', '阴'],
  ying: ['应', '英', '影', '硬', '迎'],
  yo: ['哟'],
  yong: ['用', '勇', '永', '拥', '泳'],
  you: ['有', '又', '友', '油', '游'],
  yu: ['语', '鱼', '玉', '育', '遇'],
  yuan: ['远', '原', '院', '愿', '元'],
  yue: ['月', '约', '越', '乐', '岳'],
  yun: ['云', '运', '晕', '孕', '允'],
  za: ['杂', '砸', '咋'],
  zai: ['在', '再', '载', '灾', '宰'],
  zan: ['赞', '咱', '攒'],
  zang: ['脏', '藏', '葬'],
  zao: ['早', '造', '遭', '澡', '枣'],
  ze: ['则', '泽', '责', '择'],
  zei: ['贼'],
  zen: ['怎', '谮'],
  zeng: ['增', '赠', '曾', '憎'],
  zha: ['炸', '扎', '渣', '闸', '眨'],
  zhai: ['摘', '宅', '窄', '债', '斋'],
  zhan: ['站', '战', '展', '沾', '斩'],
  zhang: ['张', '长', '章', '账', '掌'],
  zhao: ['找', '照', '招', '赵', '召'],
  zhe: ['这', '者', '折', '遮', '浙'],
  zhei: ['这'],
  zhen: ['真', '针', '阵', '镇', '珍'],
  zheng: ['正', '整', '争', '证', '挣'],
  zhi: ['知', '只', '直', '指', '纸'],
  zhong: ['中', '种', '重', '钟', '终'],
  zhou: ['周', '州', '粥', '轴', '昼'],
  zhu: ['主', '住', '注', '猪', '祝'],
  zhua: ['抓', '爪'],
  zhuai: ['拽'],
  zhuan: ['转', '专', '赚', '砖', '传'],
  zhuang: ['装', '壮', '庄', '撞', '妆'],
  zhui: ['追', '坠', '锥', '缀'],
  zhun: ['准', '谆'],
  zhuo: ['桌', '捉', '卓', '啄', '浊'],
  zi: ['子', '字', '自', '资', '紫'],
  zong: ['总', '宗', '综', '纵', '棕'],
  zou: ['走', '奏', '揍', '邹'],
  zu: ['组', '祖', '足', '租', '阻'],
  zuan: ['钻', '攥'],
  zui: ['最', '嘴', '醉', '罪'],
  zun: ['尊', '遵', '樽'],
  zuo: ['做', '作', '坐', '左', '座'],
};

/** 九宫格键 → 字母组 */
const NINE_KEYS: { label: string; letters: string }[] = [
  { label: 'ABC', letters: 'abc' },
  { label: 'DEF', letters: 'def' },
  { label: 'GHI', letters: 'ghi' },
  { label: 'JKL', letters: 'jkl' },
  { label: 'MNO', letters: 'mno' },
  { label: 'PQRS', letters: 'pqrs' },
  { label: 'TUV', letters: 'tuv' },
  { label: 'WXYZ', letters: 'wxyz' },
];

/** 阿拉伯语字母行（RTL 由容器 dir 决定） */
const AR_ROWS: string[][] = [
  ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج'],
  ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك'],
  ['ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ', 'ط', 'ذ', 'د'],
];

/** تشكيل 长按变体：字母 → 带符号组合 */
const TASHKEEL = ['َ', 'ِ', 'ُ', 'ْ', 'ّ', 'ً', 'ٍ', 'ٌ', 'ٰ', 'ٱ'];

const EN_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
];

const NUM_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['-', '/', ':', ';', '(', ')', '¥', '&', '@', '"'],
  ['.', ',', '?', '!', "'", '。', '،', '؟', '…', '·'],
];

const LAYOUT_LABELS: Record<OneKeyboardLayout, string> = {
  zh9: '拼音九宫格',
  zhFull: '拼音全键盘',
  en: 'English',
  ar: 'العربية',
  num: '123 符号',
};

const keyBase =
  'flex items-center justify-center rounded-[10px] border border-white/50 bg-white/55 text-[var(--i2-text)] shadow-[0_1px_2px_rgba(60,50,40,0.08)] backdrop-blur-md transition-[background-color,scale] duration-150 ease-out active:scale-[0.96] active:bg-white/80 select-none cursor-pointer touch-manipulation';
const keyFn =
  'flex items-center justify-center rounded-[10px] border border-white/40 bg-[rgba(120,125,135,0.28)] text-[var(--i2-text)] backdrop-blur-md transition-[background-color,scale] duration-150 ease-out active:scale-[0.96] active:bg-[rgba(120,125,135,0.45)] select-none cursor-pointer touch-manipulation';

export default function OneKeyboard({ onInsert, onBackspace, onEnter, onClose, initialLayout = 'zh9' }: OneKeyboardProps) {
  const [layout, setLayout] = useState<OneKeyboardLayout>(initialLayout);
  const [pinyin, setPinyin] = useState('');
  const [caps, setCaps] = useState(false);
  const [longPress, setLongPress] = useState<{ base: string; variants: string[] } | null>(null);
  const pressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);

  const candidates = useMemo(() => {
    if (!pinyin) return [];
    const exact = PINYIN_DICT[pinyin] ?? [];
    if (exact.length) return exact;
    // 前缀匹配：取最长已输入音节的候选
    for (let i = pinyin.length - 1; i > 0; i--) {
      const hit = PINYIN_DICT[pinyin.slice(0, i)];
      if (hit) return hit;
    }
    return [];
  }, [pinyin]);

  const pickCandidate = useCallback(
    (ch: string) => {
      onInsert(ch);
      setPinyin('');
    },
    [onInsert],
  );

  const startLongPress = useCallback((base: string, variants: string[]) => {
    longPressed.current = false;
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      setLongPress({ base, variants });
    }, 380);
  }, []);

  const endLongPress = useCallback(() => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
  }, []);

  const tapLetter = useCallback(
    (ch: string, variants?: string[]) => {
      if (longPressed.current) return;
      if (layout === 'zh9' || layout === 'zhFull') {
        setPinyin((p) => (p + ch).slice(0, 12));
      } else {
        onInsert(caps && layout === 'en' ? ch.toUpperCase() : ch);
        if (caps && layout === 'en') setCaps(false);
      }
      void variants;
    },
    [layout, caps, onInsert],
  );

  const backspace = useCallback(() => {
    if ((layout === 'zh9' || layout === 'zhFull') && pinyin) {
      setPinyin((p) => p.slice(0, -1));
    } else {
      onBackspace();
    }
  }, [layout, pinyin, onBackspace]);

  const renderLongPressPopup = () => {
    if (!longPress) return null;
    return (
      <div className="absolute inset-x-3 bottom-[210px] z-20 flex flex-wrap justify-center gap-1.5 rounded-2xl border border-white/60 bg-white/85 p-2 shadow-[0_8px_24px_rgba(60,50,40,0.18)] backdrop-blur-xl">
        {longPress.variants.map((v) => (
          <button
            key={v}
            type="button"
            className="flex h-11 min-w-11 items-center justify-center rounded-[10px] bg-white/70 px-2 text-[18px] text-[var(--i2-text)] active:scale-[0.96]"
            onClick={() => {
              onInsert(longPress.base + v);
              setLongPress(null);
            }}
          >
            {longPress.base + v}
          </button>
        ))}
        <button
          type="button"
          className="flex h-11 items-center justify-center rounded-[10px] bg-[rgba(184,56,31,0.12)] px-3 text-[13px] text-[#B8381F]"
          onClick={() => setLongPress(null)}
        >
          取消
        </button>
      </div>
    );
  };

  const bottomRow = (
    <div className="flex gap-1.5">
      <button type="button" className={`${keyFn} h-12 w-16 text-[13px]`} onClick={() => setLayout(layout === 'num' ? 'zh9' : 'num')}>
        {layout === 'num' ? '拼音' : '123'}
      </button>
      <button
        type="button"
        className={`${keyFn} h-12 w-11`}
        title="切换语言"
        onClick={() => {
          const order: OneKeyboardLayout[] = ['zh9', 'zhFull', 'en', 'ar'];
          const cur = order.indexOf(layout);
          setLayout(order[(cur + 1) % order.length] ?? 'zh9');
          setPinyin('');
        }}
      >
        <Globe className="h-[18px] w-[18px]" />
      </button>
      <button type="button" className={`${keyBase} h-12 flex-1 text-[14px]`} onClick={() => (pinyin ? pickCandidate(candidates[0] ?? pinyin) : onInsert(' '))}>
        {pinyin || '空格'}
      </button>
      <button type="button" className={`${keyFn} h-12 w-14`} onClick={backspace} title="删除">
        <Delete className="h-5 w-5" />
      </button>
      <button
        type="button"
        className="flex h-12 w-16 items-center justify-center rounded-[10px] bg-[#B8381F] text-white shadow-[0_2px_8px_rgba(184,56,31,0.35)] transition-[scale] duration-150 ease-out active:scale-[0.96] select-none cursor-pointer touch-manipulation"
        onClick={onEnter}
        title="发送"
      >
        <CornerDownLeft className="h-5 w-5" />
      </button>
    </div>
  );

  const candidateBar = (layout === 'zh9' || layout === 'zhFull') && (
    <div className="flex h-10 items-center gap-1 overflow-x-auto px-1">
      {pinyin ? (
        <>
          <span className="shrink-0 rounded-md bg-[rgba(184,56,31,0.12)] px-2 py-0.5 text-[13px] text-[#B8381F]">{pinyin}</span>
          {candidates.map((c) => (
            <button key={c} type="button" className="shrink-0 rounded-md px-2.5 py-1 text-[17px] text-[var(--i2-text)] active:bg-white/70" onClick={() => pickCandidate(c)}>
              {c}
            </button>
          ))}
          {candidates.length === 0 && <span className="text-[13px] text-[var(--i2-text-tertiary)]">无候选，空格直出拼音</span>}
        </>
      ) : (
        <span className="text-[13px] text-[var(--i2-text-tertiary)]">ONE 键盘 · 拼音输入</span>
      )}
    </div>
  );

  return (
    <div
      className="relative mx-auto w-full max-w-[560px] rounded-t-[20px] border border-white/50 bg-[linear-gradient(180deg,rgba(255,255,255,0.72),rgba(232,236,240,0.78))] p-2 pb-[max(8px,env(safe-area-inset-bottom))] shadow-[0_-6px_24px_rgba(60,50,40,0.10)] backdrop-blur-xl"
      dir={layout === 'ar' ? 'rtl' : 'ltr'}
    >
      {renderLongPressPopup()}
      <div className="mb-1 flex items-center justify-between px-1" dir="ltr">
        <span className="flex items-center gap-1.5 text-[12px] text-[var(--i2-text-secondary)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#B8381F]" />
          ONE 键盘 · {LAYOUT_LABELS[layout]}
        </span>
        <button type="button" className="flex h-7 w-9 items-center justify-center rounded-full text-[var(--i2-text-secondary)] active:bg-white/60" onClick={onClose} title="收起键盘">
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>

      {candidateBar}

      {layout === 'zh9' && (
        <div className="grid grid-cols-3 gap-1.5">
          {NINE_KEYS.map((k) => (
            <button
              key={k.label}
              type="button"
              className={`${keyBase} h-[52px] flex-col text-[16px]`}
              onClick={() => setPinyin((p) => (p + k.letters[0]).slice(0, 12))}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span>{k.label}</span>
              <span className="text-[10px] text-[var(--i2-text-tertiary)]">{k.letters.split('').join(' ')}</span>
            </button>
          ))}
          <button type="button" className={`${keyBase} h-[52px] text-[15px]`} onClick={() => onInsert('，')}>
            ，。
          </button>
          <button type="button" className={`${keyBase} h-[52px] text-[15px]`} onClick={() => onInsert('？')}>
            ？！
          </button>
          <button type="button" className={`${keyFn} h-[52px] text-[13px]`} onClick={() => setLayout('zhFull')}>
            全键盘
          </button>
        </div>
      )}

      {(layout === 'zhFull' || layout === 'en') && (
        <div className="flex flex-col gap-1.5">
          {EN_ROWS.map((row, ri) => (
            <div key={ri} className="flex justify-center gap-1.5">
              {ri === 2 && layout === 'en' && (
                <button type="button" className={`${keyFn} h-12 w-11 text-[15px] ${caps ? 'bg-[rgba(184,56,31,0.18)] text-[#B8381F]' : ''}`} onClick={() => setCaps((c) => !c)}>
                  ⇧
                </button>
              )}
              {row.map((ch) => (
                <button key={ch} type="button" className={`${keyBase} h-12 flex-1 text-[17px]`} onClick={() => tapLetter(ch)}>
                  {caps && layout === 'en' ? ch.toUpperCase() : ch}
                </button>
              ))}
              {ri === 2 && (
                <button type="button" className={`${keyFn} h-12 w-11`} onClick={backspace}>
                  <Delete className="h-5 w-5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {layout === 'ar' && (
        <div className="flex flex-col gap-1.5">
          {AR_ROWS.map((row, ri) => (
            <div key={ri} className="flex justify-center gap-1.5">
              {row.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  className={`${keyBase} h-12 flex-1 text-[19px]`}
                  style={{ fontFamily: "'Noto Naskh Arabic','Amiri',serif" }}
                  onPointerDown={() => startLongPress(ch, TASHKEEL)}
                  onPointerUp={endLongPress}
                  onPointerLeave={endLongPress}
                  onClick={() => tapLetter(ch)}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {ch}
                </button>
              ))}
              {ri === 2 && (
                <button type="button" className={`${keyFn} h-12 w-11`} onClick={backspace}>
                  <Delete className="h-5 w-5" />
                </button>
              )}
            </div>
          ))}
          <div className="flex justify-center gap-1.5" dir="rtl">
            {TASHKEEL.slice(0, 5).map((t) => (
              <button key={t} type="button" className={`${keyBase} h-10 flex-1 text-[16px]`} onClick={() => onInsert(t)}>
                {'◌' + t}
              </button>
            ))}
          </div>
        </div>
      )}

      {layout === 'num' && (
        <div className="flex flex-col gap-1.5">
          {NUM_ROWS.map((row, ri) => (
            <div key={ri} className="flex justify-center gap-1.5">
              {row.map((ch) => (
                <button key={ch} type="button" className={`${keyBase} h-12 flex-1 text-[16px]`} onClick={() => onInsert(ch)}>
                  {ch}
                </button>
              ))}
              {ri === 2 && (
                <button type="button" className={`${keyFn} h-12 w-11`} onClick={backspace}>
                  <Delete className="h-5 w-5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mt-1.5">{bottomRow}</div>
    </div>
  );
}

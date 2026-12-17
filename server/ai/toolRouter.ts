/**
 * ONE 自主智能体执行核心 · 工具路由（token 降耗，2026-11-30）
 *
 * 背景：主聊天三处 runAgentTask 调用不传 allowedTools，决策轮次每轮把
 * 全部工具 schema（基础 33 个、开关全开约 46 个，约 8–13K token/轮）
 * 全量发给模型，约占输入 60–75%。访客单问一次天气实测 71,022 token
 * （4 轮 × 约 16–18K），日额度 250K 约 3.5 次同类提问即耗尽
 * （测量见 ~/workspace/one-token-diet-plan-2026-11-30.md）。
 *
 * 本模块按问句意图把工具分组下发：命中 1–2 个分组 → 只声明该组工具；
 * 命中 0 个或 ≥3 个分组（不确定/多领域）→ 回退全量，能力不丢。
 * 执行引擎侧另有自愈：模型点名子集外真实工具或出现 unknown_tool 时，
 * 下一轮自动放宽为全量（见 agentExecutor.ts）。
 *
 * 开关 ONE_AI_TOOL_ROUTER（oneAiSwitches.ts 登记，默认开）：
 * env=0 关 → 行为与改动前一致（每轮全量）。
 */
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

export interface ToolGroup {
  name: string;
  tools: string[];
  pattern: RegExp;
}

/** 工具分组：名字以 toolRegistry 登记为准；分组外工具只在全量时出现。 */
export const TOOL_GROUPS: ToolGroup[] = [
  {
    name: 'image_generation',
    tools: ['generate_image_file'],
    pattern: /(画一只|画一幅|画一张|画个|帮我画|给我画|绘制一张|画出来|生成图片|生成一张图|生成海报|生成壁纸|画一幅画|ai\s*绘画|ai\s*画图|文生图|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image|create\s+(?:an?\s+)?illustration|make\s+(?:an?\s+)?(?:image|poster|wallpaper|artwork))/i,
  },
  {
    name: 'weather',
    tools: ['get_weather', 'lookup_live_knowledge', 'web_research'],
    pattern: /(天气|气温|温度|下雨|下雪|刮风|天气预报|冷不冷|热不热|weather|temperature|forecast|rain|snow)/i,
  },
  {
    name: 'library',
    tools: [
      'search_library',
      'ask_book',
      'read_section',
      'make_study_cards',
      'start_research',
      'library_progress',
      'open_book_action',
      'search_open_catalog',
      'import_book_to_shelf',
      'get_learning_loop_status',
      'send_library_word_to_language',
      'generate_review_papers',
    ],
    pattern: /(图书馆|书库|找书|搜书|找.{0,8}书|搜.{0,8}书|一本书|看书|读书|这本书|书里|书中|章节|阅读进度|读到哪|导入.{0,6}书|放到书架|上书架|开放馆藏|复习卷|book|library|chapter)/i,
  },
  {
    name: 'language',
    tools: [
      'language_learning_status',
      'language_arrange_review',
      'language_analyze_writing',
      'language_explain_grammar',
      'language_create_study_task',
      'language_progress_report',
      'language_from_book',
      'dictionary_lookup',
      'translate_text',
      'save_word_to_vocab',
      'get_learning_loop_status',
      'generate_review_papers',
      'send_library_word_to_language',
      'configure_review_schedule',
    ],
    pattern: /(阿拉伯|英语|单词|生词|语法|写作|复习|复习卷|测试卷|测验|考考我|出卷|出题|定时出卷|学习闭环|学语言|语言学习|查词|什么意思|怎么读|词根|近义词|反义词|翻译|译成|存.{0,4}生词|生词本|arabic|english|grammar|vocabulary|writing|translate|meaning|quiz|review paper|test me)/i,
  },
  {
    name: 'browser_vps',
    tools: [
      'browser_session',
      'vps_run_command',
      'vps_net_diag',
      'vps_browser_act',
      'open_browser',
      'close_browser',
      'browser_and_search',
      'control_browser',
      'control_youtube',
    ],
    pattern: /(云端电脑|容器|终端|真浏览器|云端浏览器|浏览器|标签页|截图|点击|填表|运行.{0,8}命令|执行.{0,8}命令|打开.{0,12}(网页|网站|链接|页面)|(打开|访问|查|看|进).{0,16}[a-z0-9][a-z0-9-]*\.[a-z]{2,}|ipify|公网\s*IP|出口\s*IP|我的\s*IP|IP\s*地址|(查|看|看看).{0,6}IP|IP\s*是多少|date|uname|browser|screenshot|navigate|click|tab|terminal|command|https?:\/\/)/i,
  },
  {
    name: 'container_dev',
    tools: [
      'workspace_exec',
      'workspace_project',
      'workspace_files',
      'vps_run_command',
      'github_read',
      'github_write',
    ],
    pattern: /(写.{0,8}(脚本|代码|程序|测试)|运行.{0,8}(脚本|代码|测试|node|python|npm|构建)|执行.{0,8}(脚本|代码|测试)|工作区|编辑文件|搜索代码|跑测试|编译|python3?|node\.?js|script|workspace|run\s+test|run\s+code|execute|build|lint|edit\s+file|container)/i,
  },
  {
    name: 'memory',
    tools: ['recall_or_save_memory', 'memory_search'],
    pattern: /(记住|记下来|别忘了|回忆|之前(说|聊|提)|上次(说|聊)|remember|memory)/i,
  },
  {
    name: 'couple',
    tools: ['check_partner_activity', 'send_to_partner', 'respond_to_partner_share'],
    pattern: /(老婆|老公|对方在干嘛|伙伴在干嘛|传话|告诉我老婆|告诉我老公|wife|husband|partner)/i,
  },
  {
    name: 'files_github',
    tools: ['workspace_project', 'workspace_files', 'github_read', 'github_write', 'create_file', 'download_file', 'read_workspace_document'],
    pattern: /(文件|仓库|提交代码|开\s*pr|写.{0,6}(报告|文档)|保存到|下载下来|读.{0,6}(文件|文档|pdf|docx)|github|repo|file|document)/i,
  },
  {
    name: 'research',
    tools: ['web_research', 'lookup_live_knowledge', 'recent_trends', 'fetch_page_text', 'browser_session', 'news_live'],
    pattern: /(查一下|查查|搜一下|帮我查|帮我搜|搜索|最新|新闻|价格|多少钱|汇率|金价|油价|最近|动态|趋势|热搜|热点|读一下.{0,6}(网页|文章|链接)|search|news|latest|price|trending|recent|research|cite|sources)/i,
  },
  {
    name: 'flight',
    tools: ['flight_lookup'],
    pattern: /(航班|飞机|航班号|飞到哪|飞到哪里|航班动态|机场.{0,6}(飞机|航班)|flight|airplane|plane\s+status)/i,
  },
  {
    name: 'earthquake',
    tools: ['earthquake_lookup'],
    pattern: /(地震|震级|余震|earthquake|quake|seismic)/i,
  },
  {
    name: 'news_live',
    tools: ['news_live', 'open_browser', 'control_youtube'],
    pattern: /(新闻直播|直播.{0,6}(新闻|电视台)|半岛电视台|半岛台|france\s*24|sky\s*news\s*arabia|天空新闻|看新闻|新闻台|live\s*news|news\s*live)/i,
  },
  {
    name: 'weather_radar',
    tools: ['weather_radar', 'get_weather'],
    pattern: /(天气雷达|雷达图|雨云|会下雨吗|下雨吗|雨势|weather\s*radar|rain\s*radar)/i,
  },
  {
    name: 'public_camera',
    tools: ['public_camera'],
    pattern: /(摄像头|实景|路口.{0,4}(画面|实况)|traffic\s*camera|webcam|cctv)/i,
  },
  {
    name: 'satellite',
    tools: ['satellite_pass'],
    pattern: /(卫星|空间站|过境|哈勃|satellite|iss|space\s*station)/i,
  },
  {
    name: 'conflict',
    tools: ['conflict_map'],
    pattern: /(打仗|冲突区|冲突热点|战争|战况|conflict|war\s*zone)/i,
  },
  {
    name: 'transit',
    tools: ['transit_arrivals'],
    pattern: /(下一班|到站|地铁.{0,6}(几点|什么时候|下一班)|公交.{0,6}(几点|什么时候|下一班)|火车.{0,6}(几点|下一班)|班次|departure|arrival|next\s*(train|bus|metro))/i,
  },
  {
    name: 'prayer',
    tools: ['prayer_times'],
    pattern: /(礼拜|晨礼|晌礼|晡礼|昏礼|宵礼|prayer\s*time|fajr|maghrib|isha)/i,
  },
  {
    name: 'parcel',
    tools: ['parcel_lookup'],
    pattern: /(快递|包裹|物流|单号|parcel|tracking\s*number|shipment)/i,
  },
  {
    name: 'nearby',
    tools: ['nearby_places'],
    pattern: /(附近|周边.{0,6}(有|哪)|哪有|nearest|nearby|closest)/i,
  },
  {
    name: 'flight_price',
    tools: ['flight_price', 'open_browser'],
    pattern: /(机票|票价|机票多少钱|flight\s*price|cheap\s*flight|airfare)/i,
  },
  {
    name: 'quran',
    tools: ['quran_lookup'],
    pattern: /(古兰经|经文|宝座经文|开端章|雅辛|quran|qur'?an|ayah|surah)/i,
  },
  {
    name: 'fx_gold',
    tools: ['fx_convert', 'gold_price'],
    pattern: /(汇率|换多少|换成|兑换|金价|黄金.{0,4}(多少|价格|一克)|一克金|fx|exchange\s*rate|gold\s*price)/i,
  },
  {
    name: 'air_sun',
    tools: ['air_quality', 'sun_times'],
    pattern: /(空气质量|空气怎么样|pm2\.?5|aqi|雾霾|日出|日落|几点天黑|air\s*quality|sunrise|sunset)/i,
  },
  {
    name: 'clock_unit',
    tools: ['world_clock', 'unit_convert'],
    pattern: /(现在几点|时差|北京时间|时区|换算|华氏|摄氏|英里.{0,4}公里|公里.{0,4}英里|多少斤|多少公斤|time\s*zone|convert)/i,
  },
  {
    name: 'arabic_conjugation',
    tools: ['arabic_conjugation', 'dictionary_lookup'],
    pattern: /(变位|动词变位|conjugation|conjugate)/i,
  },
  {
    name: 'etymology',
    tools: ['etymology_lookup', 'dictionary_lookup'],
    pattern: /(词源|etymology|origin\s*of\s*the\s*word)/i,
  },
  {
    name: 'recipe',
    tools: ['recipe_lookup'],
    pattern: /(菜谱|做法|怎么做.{0,4}(菜|鸡|牛|羊|鱼|饭|面)|今晚吃|随机一道|recipe|how\s*to\s*cook)/i,
  },
  {
    name: 'space_weather',
    tools: ['space_weather'],
    pattern: /(地磁暴|太空天气|kp\s*指数|太阳风暴|geomagnetic|space\s*weather)/i,
  },
  {
    name: 'crypto',
    tools: ['crypto_price'],
    pattern: /(比特币|以太坊|加密货币|狗狗币|bitcoin|ethereum|btc|eth|crypto)/i,
  },
  {
    name: 'vuln',
    tools: ['vuln_intel'],
    pattern: /(漏洞|cve[-\s]?\d|vulnerabilit|exploit)/i,
  },
  {
    name: 'sanctions',
    tools: ['sanctions_lookup'],
    pattern: /(制裁名单|制裁|sanction|ofac|sdn)/i,
  },
  {
    name: 'fire',
    tools: ['fire_hotspots'],
    pattern: /(火灾|火点|野火|山火|fire\s*hotspot|wildfire)/i,
  },
  {
    name: 'live_media',
    tools: ['open_live_media'],
    pattern: /(我想看.{1,40}|我要看.{1,40}|想看.{1,40}|播放.{1,32}|看电视|打开电视|看直播|我要看直播|4k|4\\s*k|ultra[-\\s]?hd|超高清|4k专区|阿拉伯语新闻|阿语新闻|阿拉伯新闻|直播新闻|arabic(?:[-\\s]+language)?\\s+news|live\\s+arabic\\s+news|watch\\s+(?:live\\s+)?tv|turn\\s+on\\s+(?:the\\s+)?tv|television|bbc earth|bbc arabic|bbc news arabic|dw arabic|dw عربية|france ?24 arabic|france24_ar|فرانس 24 عربي|دويتشه فيله عربية|بي بي سي عربي)/i,
  },
  {
    name: 'cinema',
    tools: ['cinema_listings'],
    pattern: /(电影排片|排片|影院.{0,4}(场次|电影)|看电影|cinema|showtime)/i,
  },
  {
    name: 'hotel',
    tools: ['hotel_search'],
    pattern: /(酒店|住宿|订房|hotel)/i,
  },
  {
    name: 'fuel',
    tools: ['jordan_fuel_price'],
    pattern: /(油价|汽油.{0,4}(多少|价格)|柴油.{0,4}(多少|价格)|fuel\s*price|gas\s*price)/i,
  },
  {
    name: 'stock',
    tools: ['stock_quote'],
    pattern: /(股价|股票|stock|share\s*price)/i,
  },
  {
    name: 'route',
    tools: ['route_planner'],
    pattern: /(怎么走|路线|导航|从.{1,12}到.{1,12}(怎么|路线|多远)|route|directions)/i,
  },
  {
    name: 'satellite_view',
    tools: ['satellite_view'],
    pattern: /(卫星图|卫星地图|satellite\s*(view|image|map))/i,
  },
  {
    name: 'map_explorer',
    tools: ['map_explorer', 'nearby_places'],
    pattern: /(地图|找地方|map|where\s*is)/i,
  },
  {
    name: 'comms',
    tools: ['messaging_and_calls'],
    pattern: /(发消息|发帖|打电话|拨个电话|语音通话|视频通话|叫一下|喊一声|call|message)/i,
  },
  {
    name: 'system_runtime',
    tools: ['background_task', 'tool_catalog', 'set_reminder', 'device_action'],
    pattern: /(后台任务|任务队列|取消任务|可用工具|工具列表|工具目录|提醒我|设个闹钟|闹钟|日历|background\s+task|task\s+queue|tool\s+catalog|available\s+tools|reminder|alarm|calendar)/i,
  },
  {
    name: 'appearance_nav',
    tools: ['control_appearance', 'navigate_to_space'],
    pattern: /(深色|浅色|夜间模式|暗黑|外观|切换到|去(语言中心|图书馆|书库|音乐馆|通讯中心|主页|首页|影院|视频中心|设置|个人中心)|dark\s*mode|light\s*mode|switch\s+to|go\s+to)/i,
  },
];

/** 子集工具数上限：并集达到此数视为不值得裁剪，回退全量。 */
const MAX_ROUTED_TOOLS = 20;

/** 开关：默认开（oneAiSwitches 登记），env ONE_AI_TOOL_ROUTER=0 关回全量。 */
export function isToolRouterEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_TOOL_ROUTER');
}

/**
 * 按问句算工具子集。
 * 返回 string[] = 只声明这些工具；返回 null = 回退全量（不确定/多领域/并集过大）。
 */
export function routeToolsForPrompt(prompt: string): string[] | null {
  const text = String(prompt || '');
  if (!text.trim()) return null;
  const matched = TOOL_GROUPS.filter((g) => g.pattern.test(text));
  if (matched.length === 0 || matched.length >= 3) return null;
  const tools = [...new Set(matched.flatMap((g) => g.tools))];
  if (tools.length === 0 || tools.length >= MAX_ROUTED_TOOLS) return null;
  return tools;
}

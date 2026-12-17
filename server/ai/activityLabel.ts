/**
 * ONE AI 实时动态标签（2026-12-01 Boss 定版）：活体形态/「ONE AI」名字下面那一行
 * 实时显示 AI 正在干什么——查天气显示正在查哪个城市的天气、打开网页显示哪个站、
 * 查词显示哪个词。标签由工具执行事件驱动（开始/完成/失败各发一次），与真实执行
 * 同步，不许假装在查；只输出人话，绝不露内部工具名与动作标记原文。
 *
 * 用法：agentExecutor 的 agent_step started 事件、toolExecutor 的 tool_activity
 * 事件共用本函数，保证文字/语音两条通道口径一致。
 */

function cleanText(value: unknown, max = 40): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function hostOf(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return url.hostname.replace(/^www\./, '');
  } catch {
    return cleanText(text.replace(/^https?:\/\//i, '').split('/')[0], 40);
  }
}

function firstArg(args: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = args?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

/** 工具名 → 兜底人话（无具体参数时用）。与 agentExecutor.TOOL_LABELS_ZH 同口径并补全。 */
export const ACTIVITY_TOOL_LABELS: Record<string, string> = {
  get_weather: '查天气',
  web_research: '上网查资料',
  lookup_live_knowledge: '查实时资料',
  recent_trends: '看最近的动态',
  flight_lookup: '查航班',
  earthquake_lookup: '查地震',
  news_live: '找新闻直播',
  weather_radar: '看天气雷达',
  public_camera: '看公开摄像头',
  satellite_pass: '查卫星过境',
  conflict_map: '看冲突热点',
  transit_arrivals: '查实时到站',
  prayer_times: '查礼拜时间',
  parcel_lookup: '查快递',
  nearby_places: '找附近的地点',
  flight_price: '查机票价格',
  quran_lookup: '查古兰经经文',
  fx_convert: '查汇率',
  gold_price: '查金价',
  air_quality: '查空气质量',
  sun_times: '查日出日落',
  world_clock: '查世界时钟',
  unit_convert: '换算单位',
  arabic_conjugation: '查动词变位',
  etymology_lookup: '查词源',
  recipe_lookup: '查菜谱',
  space_weather: '查太空天气',
  crypto_price: '查加密货币价格',
  vuln_intel: '查漏洞情报',
  sanctions_lookup: '查制裁名单',
  fire_hotspots: '查火灾热点',
  cinema_listings: '找电影排片',
  open_live_media: '准备画面',
  hotel_search: '找酒店',
  jordan_fuel_price: '查约旦油价',
  stock_quote: '找股票行情',
  route_planner: '查路线',
  satellite_view: '看卫星图',
  map_explorer: '看地图找地方',
  fetch_page_text: '读网页',
  read_workspace_document: '读文件',
  vps_browser_act: '用真浏览器办事',
  vps_run_command: '云端电脑运行命令',
  vps_net_diag: '检查云端网络',
  dictionary_lookup: '查词',
  translate_text: '翻译',
  search_open_catalog: '开放馆藏搜书',
  import_book_to_shelf: '把书放上书架',
  save_word_to_vocab: '存生词',
  search_music: '找歌',
  get_learning_loop_status: '查看图书馆与语言学习闭环',
  generate_review_papers: '生成综合复习卷',
  send_library_word_to_language: '把图书馆生词送入语言中心',
  configure_review_schedule: '设置定时复习卷计划',
  search_library: '书库里找书',
  ask_book: '问书里的内容',
  read_section: '读书里的章节',
  make_study_cards: '做学习卡片',
  start_research: '做专题研究',
  library_progress: '看阅读进度',
  language_learning_status: '看学习进度',
  language_arrange_review: '安排复习',
  language_analyze_writing: '分析作文',
  language_explain_grammar: '讲语法',
  language_create_study_task: '布置学习任务',
  language_progress_report: '汇总学习报告',
  language_from_book: '从书里提炼学习点',
  recall_or_save_memory: '翻记忆',
  memory_search: '翻记忆',
  memory_manage: '整理记忆',
  check_partner_activity: '看对方在忙什么',
  send_to_partner: '给对方传话',
  create_file: '写文件',
  workspace_files: '整理文件',
  github_read: '看代码仓库',
  github_write: '改代码仓库',
  download_file: '下载文件',
  generate_image: '画图',
  generate_image_file: '画图',
  set_companion_emotion: '调整状态',
  set_companion_avatar: '换形象',
  set_reminder: '设提醒',
  search_movies: '找影视',
  control_music_player: '放音乐',
  open_book_action: '打开书',
  browser_and_search: '上网查资料',
  open_browser: '打开浏览器',
  control_browser: '操作浏览器',
  close_browser: '关浏览器',
  control_youtube: '找视频',
  watch_cinema_video: '找影视',
  start_language_studio: '开语言练习',
  language_rescue_hint: '想提示词',
  make_video: '做视频',
  device_action: '操作设备',
  interact_with_page: '操作页面',
  navigate_to_space: '切换页面',
  control_appearance: '换外观',
  control_earth_globe: '转地球',
  social_and_community: '看社区动态',
  messaging_and_calls: '处理消息通话',
  respond_to_partner_share: '回复对方分享',
};

/**
 * (toolName, args) → 具体人话动态。带上真实参数（城市/词/网址/书名），
 * 让用户看清「去了哪个网站、查了哪个词」。查不到参数时退回兜底人话。
 */
export function activityLabelForTool(
  toolName: string,
  args: Record<string, unknown> = {},
  lang: 'zh' | 'en' = 'zh'
): string {
  const name = String(toolName || '');
  const zh = lang !== 'en';
  const wrap = (s: string) => (zh ? `正在${s}…` : `Working on ${s}…`);

  switch (name) {
    case 'get_weather': {
      const city = cleanText(firstArg(args, ['city', 'location', 'place', 'query']), 20);
      return city ? wrap(zh ? `查${city}的天气` : `the weather in ${city}`) : wrap(zh ? '查天气' : 'the weather');
    }
    case 'dictionary_lookup': {
      const word = cleanText(firstArg(args, ['word', 'text', 'query']), 30);
      return word ? wrap(zh ? `查「${word}」` : `looking up “${word}”`) : wrap(zh ? '查词' : 'a word');
    }
    case 'translate_text': {
      const text = cleanText(firstArg(args, ['text', 'content']), 24);
      return text ? wrap(zh ? `翻译「${text}」` : `translating “${text}”`) : wrap(zh ? '翻译' : 'a translation');
    }
    case 'search_open_catalog': {
      const q = cleanText(firstArg(args, ['query', 'q', 'title']), 30);
      return q ? wrap(zh ? `开放馆藏里搜「${q}」` : `searching the open catalog for “${q}”`) : wrap(zh ? '开放馆藏搜书' : 'a book search');
    }
    case 'import_book_to_shelf': {
      const title = cleanText(firstArg(args, ['title', 'pageTitle']), 30);
      return title ? wrap(zh ? `把《${title}》放上书架` : `shelving “${title}”`) : wrap(zh ? '把书放上书架' : 'shelving a book');
    }
    case 'save_word_to_vocab': {
      const word = cleanText(firstArg(args, ['word']), 30);
      return word ? wrap(zh ? `把「${word}」存进生词本` : `saving “${word}” to vocabulary`) : wrap(zh ? '存生词' : 'saving a word');
    }
    case 'search_music': {
      const q = cleanText(firstArg(args, ['query', 'q', 'title']), 30);
      return q ? wrap(zh ? `找「${q}」` : `finding “${q}”`) : wrap(zh ? '找歌' : 'music');
    }
    case 'get_learning_loop_status':
      return wrap(zh ? '查看图书馆阅读与语言学习闭环状态' : 'checking your Library & Language learning loop');
    case 'generate_review_papers': {
      const c = Number(args.count ?? args.paperCount ?? 3);
      return wrap(zh ? `为你生成 ${Number.isFinite(c) ? c : 3} 套综合复习卷` : `generating review test papers`);
    }
    case 'send_library_word_to_language': {
      const w = cleanText(firstArg(args, ['word', 'text']), 30);
      return w
        ? wrap(zh ? `把「${w}」送入语言中心复习` : `sending “${w}” to Language Center`)
        : wrap(zh ? '把生词送入语言中心' : 'sending a word to Language Center');
    }
    case 'configure_review_schedule':
      return wrap(zh ? '更新定时复习卷推送计划' : 'updating your review paper schedule');
    case 'search_library': {
      const q = cleanText(firstArg(args, ['query', 'q', 'title']), 30);
      return q ? wrap(zh ? `书库里找「${q}」` : `searching your library for “${q}”`) : wrap(zh ? '书库里找书' : 'your library');
    }
    case 'ask_book': {
      const q = cleanText(firstArg(args, ['question', 'query']), 30);
      return q ? wrap(zh ? `书里找「${q}」的答案` : `looking in the book for “${q}”`) : wrap(zh ? '问书里的内容' : 'the book');
    }
    case 'read_section': {
      const sec = cleanText(firstArg(args, ['section', 'chapter', 'title']), 30);
      return sec ? wrap(zh ? `读「${sec}」` : `reading “${sec}”`) : wrap(zh ? '读章节' : 'a section');
    }
    case 'web_research':
    case 'lookup_live_knowledge':
    case 'recent_trends':
    case 'browser_and_search': {
      const q = cleanText(firstArg(args, ['query', 'q', 'topic', 'question']), 36);
      return q ? wrap(zh ? `上网查「${q}」` : `researching “${q}”`) : wrap(zh ? '上网查资料' : 'research');
    }
    case 'vps_browser_act': {
      const host = hostOf(firstArg(args, ['url', 'targetUrl', 'href']));
      const action = cleanText(firstArg(args, ['action', 'op']), 16);
      if (host) return wrap(zh ? `用真浏览器打开 ${host}` : `opening ${host} in the real browser`);
      if (action) return wrap(zh ? `用真浏览器${action}` : `using the real browser (${action})`);
      return wrap(zh ? '用真浏览器办事' : 'the real browser');
    }
    case 'fetch_page_text': {
      const host = hostOf(firstArg(args, ['url', 'targetUrl', 'href']));
      return host ? wrap(zh ? `读 ${host} 上的内容` : `reading ${host}`) : wrap(zh ? '读网页' : 'a web page');
    }
    case 'flight_lookup': {
      const q = cleanText(firstArg(args, ['callsign', 'flightNumber', 'airport']), 20);
      return q ? wrap(zh ? `查航班 ${q}` : `checking flight ${q}`) : wrap(zh ? '查航班' : 'a flight');
    }
    case 'earthquake_lookup': {
      const q = cleanText(firstArg(args, ['region']), 20);
      return q ? wrap(zh ? `查${q}的地震` : `checking earthquakes in ${q}`) : wrap(zh ? '查地震' : 'earthquakes');
    }
    case 'news_live': {
      const q = cleanText(firstArg(args, ['channel', 'language']), 24);
      return q ? wrap(zh ? `找${q}的直播` : `finding live news (${q})`) : wrap(zh ? '找新闻直播' : 'live news');
    }
    case 'weather_radar': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `看${q}的天气雷达` : `checking weather radar for ${q}`) : wrap(zh ? '看天气雷达' : 'weather radar');
    }
    case 'public_camera': {
      const q = cleanText(firstArg(args, ['city', 'place']), 20);
      return q ? wrap(zh ? `看${q}的公开摄像头` : `checking public cameras in ${q}`) : wrap(zh ? '看公开摄像头' : 'public cameras');
    }
    case 'satellite_pass': {
      const q = cleanText(firstArg(args, ['satellite', 'place']), 20);
      return q ? wrap(zh ? `查${q}的过境` : `checking satellite pass (${q})`) : wrap(zh ? '查卫星过境' : 'satellite pass');
    }
    case 'conflict_map': {
      return wrap(zh ? '看冲突热点' : 'conflict hotspots');
    }
    case 'transit_arrivals': {
      const q = cleanText(firstArg(args, ['station', 'line']), 24);
      return q ? wrap(zh ? `查${q}的到站` : `checking arrivals at ${q}`) : wrap(zh ? '查实时到站' : 'live arrivals');
    }
    case 'prayer_times': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `查${q}的礼拜时间` : `checking prayer times for ${q}`) : wrap(zh ? '查礼拜时间' : 'prayer times');
    }
    case 'parcel_lookup': {
      return wrap(zh ? '查快递' : 'tracking a parcel');
    }
    case 'nearby_places': {
      const q = cleanText(firstArg(args, ['category']), 16);
      const p = cleanText(firstArg(args, ['place', 'city']), 16);
      return wrap(zh ? `找${p ? `${p}附近的` : '附近的'}${q || '地点'}` : `finding nearby ${q || 'places'}`);
    }
    case 'flight_price': {
      const f = cleanText(firstArg(args, ['from', 'origin']), 16);
      const t = cleanText(firstArg(args, ['to', 'destination']), 16);
      return f && t ? wrap(zh ? `查${f}到${t}的机票` : `checking flights ${f} → ${t}`) : wrap(zh ? '查机票价格' : 'flight prices');
    }
    case 'quran_lookup': {
      const q = cleanText(firstArg(args, ['ref', 'keyword']), 20);
      return q ? wrap(zh ? `查经文 ${q}` : `looking up Quran ${q}`) : wrap(zh ? '查古兰经经文' : 'Quran verses');
    }
    case 'fx_convert': {
      const f = cleanText(firstArg(args, ['from']), 10);
      const t = cleanText(firstArg(args, ['to']), 10);
      return f && t ? wrap(zh ? `查${f}换${t}的汇率` : `checking ${f} → ${t} rate`) : wrap(zh ? '查汇率' : 'exchange rates');
    }
    case 'gold_price': {
      return wrap(zh ? '查今日金价' : 'gold price');
    }
    case 'air_quality': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `查${q}的空气质量` : `checking air quality in ${q}`) : wrap(zh ? '查空气质量' : 'air quality');
    }
    case 'sun_times': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `查${q}的日出日落` : `checking sunrise/sunset for ${q}`) : wrap(zh ? '查日出日落' : 'sunrise/sunset');
    }
    case 'world_clock': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `查${q}现在几点` : `checking time in ${q}`) : wrap(zh ? '查世界时钟' : 'world clock');
    }
    case 'unit_convert': {
      return wrap(zh ? '换算单位' : 'converting units');
    }
    case 'arabic_conjugation': {
      const q = cleanText(firstArg(args, ['root', 'verb']), 12);
      return q ? wrap(zh ? `查 ${q} 的变位表` : `conjugating ${q}`) : wrap(zh ? '查动词变位' : 'verb conjugation');
    }
    case 'etymology_lookup': {
      const q = cleanText(firstArg(args, ['word']), 20);
      return q ? wrap(zh ? `查「${q}」的词源` : `checking etymology of ${q}`) : wrap(zh ? '查词源' : 'etymology');
    }
    case 'recipe_lookup': {
      const q = cleanText(firstArg(args, ['query']), 20);
      return q ? wrap(zh ? `查${q}的做法` : `finding a recipe for ${q}`) : wrap(zh ? '查菜谱' : 'recipes');
    }
    case 'space_weather': {
      return wrap(zh ? '查太空天气' : 'space weather');
    }
    case 'crypto_price': {
      const q = cleanText(firstArg(args, ['coin', 'symbol']), 12);
      return q ? wrap(zh ? `查${q}的价格` : `checking ${q} price`) : wrap(zh ? '查加密货币价格' : 'crypto prices');
    }
    case 'vuln_intel': {
      const q = cleanText(firstArg(args, ['query']), 24);
      return q ? wrap(zh ? `查漏洞 ${q}` : `checking vulnerability ${q}`) : wrap(zh ? '查漏洞情报' : 'vulnerability intel');
    }
    case 'sanctions_lookup': {
      const q = cleanText(firstArg(args, ['name']), 24);
      return q ? wrap(zh ? `查制裁名单「${q}」` : `checking sanctions list for ${q}`) : wrap(zh ? '查制裁名单' : 'sanctions list');
    }
    case 'fire_hotspots': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `查${q}附近的火点` : `checking fire hotspots near ${q}`) : wrap(zh ? '查火灾热点' : 'fire hotspots');
    }
    case 'open_live_media':
      return wrap(zh ? '准备画面' : 'preparing the view');
    case 'cinema_listings': {
      const q = cleanText(firstArg(args, ['city', 'place']), 20);
      return q ? wrap(zh ? `找${q}的电影排片` : `finding cinema listings in ${q}`) : wrap(zh ? '找电影排片' : 'cinema listings');
    }
    case 'hotel_search': {
      const q = cleanText(firstArg(args, ['city', 'place']), 20);
      return q ? wrap(zh ? `找${q}的酒店` : `finding hotels in ${q}`) : wrap(zh ? '找酒店' : 'hotels');
    }
    case 'jordan_fuel_price': {
      return wrap(zh ? '查约旦油价' : 'Jordan fuel prices');
    }
    case 'stock_quote': {
      const q = cleanText(firstArg(args, ['symbol']), 12);
      return q ? wrap(zh ? `找 ${q} 的行情` : `finding ${q} quote`) : wrap(zh ? '找股票行情' : 'stock quotes');
    }
    case 'route_planner': {
      const f = cleanText(firstArg(args, ['from']), 16);
      const t = cleanText(firstArg(args, ['to']), 16);
      return f && t ? wrap(zh ? `查${f}到${t}的路线` : `routing ${f} → ${t}`) : wrap(zh ? '查路线' : 'routes');
    }
    case 'satellite_view': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `看${q}的卫星图` : `satellite view of ${q}`) : wrap(zh ? '看卫星图' : 'satellite view');
    }
    case 'map_explorer': {
      const q = cleanText(firstArg(args, ['place', 'city']), 20);
      return q ? wrap(zh ? `看${q}的地图` : `map of ${q}`) : wrap(zh ? '看地图找地方' : 'maps');
    }
    case 'vps_run_command': {
      const cmd = cleanText(firstArg(args, ['command', 'cmd']), 36);
      return cmd ? wrap(zh ? `云端电脑运行 ${cmd}` : `running ${cmd} on the cloud machine`) : wrap(zh ? '云端电脑运行命令' : 'a command');
    }
    case 'read_workspace_document': {
      const file = cleanText(firstArg(args, ['path', 'fileName', 'name']), 36);
      return file ? wrap(zh ? `读「${file}」` : `reading “${file}”`) : wrap(zh ? '读文件' : 'a document');
    }
    case 'workspace_files': {
      const action = cleanText(firstArg(args, ['action', 'op']), 16);
      const file = cleanText(firstArg(args, ['path', 'fileName', 'name']), 36);
      if (file) return wrap(zh ? `处理「${file}」` : `handling “${file}”`);
      if (action) return wrap(zh ? `整理文件（${action}）` : `files (${action})`);
      return wrap(zh ? '整理文件' : 'files');
    }
    case 'create_file': {
      const file = cleanText(firstArg(args, ['fileName', 'name', 'path', 'title']), 36);
      return file ? wrap(zh ? `写「${file}」` : `writing “${file}”`) : wrap(zh ? '写文件' : 'a file');
    }
    case 'github_read':
    case 'github_write': {
      const path = cleanText(firstArg(args, ['path', 'filePath']), 40);
      const verb = name === 'github_write' ? (zh ? '改' : 'editing') : (zh ? '看' : 'reading');
      return path ? wrap(zh ? `${verb}代码「${path}」` : `${verb} “${path}”`) : wrap(zh ? `${verb}代码仓库` : 'the repo');
    }
    case 'generate_image':
    case 'generate_image_file': {
      const p = cleanText(firstArg(args, ['prompt', 'description']), 36);
      return p ? wrap(zh ? `画「${p}」` : `drawing “${p}”`) : wrap(zh ? '画图' : 'an image');
    }
    case 'search_movies': {
      const q = cleanText(firstArg(args, ['query', 'q', 'title']), 30);
      return q ? wrap(zh ? `找「${q}」` : `finding “${q}”`) : wrap(zh ? '找影视' : 'movies');
    }
    case 'memory_search':
    case 'recall_or_save_memory': {
      const q = cleanText(firstArg(args, ['query', 'q', 'text']), 30);
      return q ? wrap(zh ? `翻记忆里「${q}」` : `recalling “${q}”`) : wrap(zh ? '翻记忆' : 'memory');
    }
    case 'language_explain_grammar': {
      const topic = cleanText(firstArg(args, ['topic', 'grammar', 'query']), 30);
      return topic ? wrap(zh ? `讲「${topic}」` : `explaining “${topic}”`) : wrap(zh ? '讲语法' : 'grammar');
    }
    case 'control_music_player': {
      const q = cleanText(firstArg(args, ['query', 'title', 'song']), 30);
      return q ? wrap(zh ? `放「${q}」` : `playing “${q}”`) : wrap(zh ? '放音乐' : 'music');
    }
    default: {
      const base = ACTIVITY_TOOL_LABELS[name];
      if (base) return wrap(zh ? base : base);
      return zh ? '正在处理…' : 'Working on it…';
    }
  }
}

/** 工具结束标签（完成/没成功），与 started 同口径的人话。 */
export function activityDoneLabelForTool(toolName: string, ok: boolean, lang: 'zh' | 'en' = 'zh'): string {
  const base = ACTIVITY_TOOL_LABELS[String(toolName || '')];
  if (lang === 'en') return ok ? 'Done' : 'That step did not work';
  if (!base) return ok ? '处理好了' : '这步没成功';
  return ok ? `${base}好了` : `${base}没成功`;
}

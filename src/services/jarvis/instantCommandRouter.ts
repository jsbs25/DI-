/**
 * J.A.R.V.I.S. (贾维斯) — Canonical Wake-Word Matcher & Sub-30ms Universal Local Command Router
 *
 * 1. Recognizes canonical name "贾维斯 / J.A.R.V.I.S." plus common Mandarin/English ASR homophones
 *    (乔威斯 / 嘉维斯 / 加维斯 / 假维斯 / 贾卫斯 / 小贾 / Hey Jarvis / OK Jarvis).
 * 2. Executes deterministic site navigation & module dispatch in <30ms right on the client
 *    with natural, flexible phrasing (never brittle exact-string anchors!).
 */

export interface WakePhraseMatch {
  matched: boolean;
  wakeWord: string;
  trailingCommand: string;
}

export interface InstantJarvisPlan {
  actions: Array<Record<string, unknown>>;
  ackZh: string;
  ackEn: string;
}

const WAKE_WORD_RE =
  /(?:^|[\s,，。！？、；：])((?:嘿|嗨|喂|你好|您好|hey|hi|ok|okay)?\s*(?:贾维斯|嘉维斯|加维斯|假维斯|乔威斯|乔维斯|贾卫斯|贾伟斯|小贾|j\.?a\.?r\.?v\.?i\.?s\.?))[\s,，。！？、；：]*(.*)$/i;

const SLEEP_PHRASE_RE =
  /^(?:好了|行了|可以了|先这样|先退下|退下吧?|休眠吧?|待命吧?|去待命|闭嘴|安静|不用了|没事了|谢谢(?:你)?(?:贾维斯)?|再见(?:贾维斯)?|拜拜(?:贾维斯)?|standby|go to sleep|sleep jarvis|goodbye jarvis|bye jarvis|that'?s all)[。！？!.,\s]*$/i;

export function matchJarvisWakePhrase(rawTranscript: string): WakePhraseMatch {
  const clean = String(rawTranscript || '').trim();
  if (!clean) return { matched: false, wakeWord: '', trailingCommand: '' };
  const m = clean.match(WAKE_WORD_RE);
  if (!m) return { matched: false, wakeWord: '', trailingCommand: '' };
  return {
    matched: true,
    wakeWord: (m[1] || '').trim(),
    trailingCommand: (m[2] || '').trim(),
  };
}

export function isJarvisSleepPhrase(rawTranscript: string): boolean {
  const clean = String(rawTranscript || '').trim();
  if (!clean || clean.length > 26) return false;
  return SLEEP_PHRASE_RE.test(clean);
}

function detectLangCode(text: string): string | undefined {
  if (/阿拉伯|阿语|arabic/i.test(text)) return 'ar';
  if (/英文|英语|english/i.test(text)) return 'en';
  if (/中文|汉语|普通话|chinese/i.test(text)) return 'zh';
  if (/法语|法文|french/i.test(text)) return 'fr';
  if (/日语|日文|japanese/i.test(text)) return 'ja';
  if (/韩语|韩文|korean/i.test(text)) return 'ko';
  if (/西班牙|西语|spanish/i.test(text)) return 'es';
  if (/德语|德文|german/i.test(text)) return 'de';
  if (/俄语|俄文|russian/i.test(text)) return 'ru';
  return undefined;
}

/**
 * Instant (<30ms) client-side command classifier for crisp zero-wait execution.
 * Covers natural colloquial phrasings like "打开AI执行", "打开AI", "去AI中心帮我...",
 * "画一幅...", "打开图书馆", "打开中阿实时翻译", "复习单词", "回首页", etc.
 */
export function parseInstantJarvisCommand(rawCommand: string): InstantJarvisPlan | null {
  const cmd = String(rawCommand || '')
    .replace(
      /^(?:嘿|嗨|喂|你好|您好|hey|hi|ok|okay)?\s*(?:贾维斯|嘉维斯|加维斯|假维斯|乔威斯|乔维斯|贾卫斯|贾伟斯|小贾|j\.?a\.?r\.?v\.?i\.?s\.?)[\s,，。！？、；：]*/i,
      '',
    )
    .trim();
  if (cmd.length < 2) return null;

  // 0. Screen Vision ("看我屏幕" / "我现在在哪个页面") & Multi-Step Autonomous Computer Tasks!
  if (/(?:看.*屏幕|屏幕.*(?:是什么|在干嘛|什么页面)|我现在在哪个页面|当前在哪个应用|你看到我屏幕)/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'observe_computer', args: { includeScreenshot: true } }],
      ackZh: '正在查看您的电脑屏幕与当前应用',
      ackEn: 'Looking at your Mac screen',
    };
  }
  // 000. WeChat Direct Message on Mac ("打开微信给老婆发消息说..." / "给老婆发微信...")
  const wechatMsgMatch = cmd.match(
    /(?:(?:打开|在|用)?(?:微信|wechat)(?:里面|里)?(?:然后|并)?)?(?:给|向|对)(?:我的)?([^\s，,。！？:：]{1,14}?)(?:发(?:一?条)?(?:微信)?(?:消息|信息)?)(?:说|内容是|发|[:：])?(.*)$/i,
  );
  if (wechatMsgMatch && /(?:微信|wechat|给.*发(?:一?条)?消息)/i.test(cmd)) {
    const contact = (wechatMsgMatch[1] || '').trim();
    const message = (wechatMsgMatch[2] || '').replace(/^[，,。！？\s]*(?:说|内容是|[:：])?\s*/, '').trim();
    if (contact) {
      return {
        actions: [
          {
            type: 'desktop_bridge',
            desktopAction: 'send_wechat_message',
            args: { contact, message, autoSend: Boolean(message) },
          },
        ],
        ackZh: message ? `正在微信给「${contact}」发送消息` : `正在微信打开「${contact}」的聊天窗口`,
        ackEn: `Opening WeChat for ${contact}`,
      };
    }
  }

  if (/清理后台|关闭后台|退出闲置|关掉后台/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'cleanup_background_apps', args: {} }],
      ackZh: '正在为您安全清理后台闲置软件',
      ackEn: 'Cleaning up idle background apps',
    };
  }
  if (
    /(?:网易云|qq音乐|酷狗|spotify|音乐).*(?:听|放|播|搜).+/i.test(cmd) ||
    /(?:想听|帮我放|给我放|播放)一?首/i.test(cmd) ||
    /(?:整理成|生成|做成)\s*pdf/i.test(cmd) ||
    /(?:微信公众号|公众号|小红书|知乎|微博|今日头条|b站|bilibili|youtube|油管).*(?:写|发|搜|看|播|打开|创作|排版|排班)/i.test(cmd) ||
    (/(?:打开|去).*(?:然后|再|并|顺便|帮我写|帮我搜|帮我放|帮我播|排版|整理)/.test(cmd) && !/ai中心|图书馆|实时翻译|语言中心/i.test(cmd))
  ) {
    return {
      actions: [{ type: 'autonomous_desktop_task', goal: cmd }],
      ackZh: '正在为您启动全自动多步执行',
      ackEn: 'Starting autonomous step-by-step task',
    };
  }

  // 0a. Real Chrome Browser Book Search/Download + Local Book Import + Computer Control (via Silent Local Mac Bridge)
  if (/(?:导入刚下载|导入下载|导入本地|下载目录).*(?:书|pdf|epub|文件)/i.test(cmd)) {
    const q = cmd.replace(/.*(?:导入|上传)(?:刚下载的?|本地的?|下载目录的?)?/, '').replace(/(?:到?网站|图书馆|书架|的?书)/g, '').trim();
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'import_local_book', args: { query: q } }],
      ackZh: '正在从电脑下载目录导入书籍到网站图书馆',
      ackEn: 'Importing local book into Library',
    };
  }
  if (/(?:真浏览器|谷歌浏览器|浏览器里?|谷歌|chrome).*(?:搜|找|下载).*(?:书|电子书|pdf|epub|导入)/i.test(cmd)) {
    const bookMatch = cmd.match(/[《「『]([^》」』]+)[》」』]/) || cmd.match(/(?:搜|找|下载)(?:一本|一下)?\s*([^\s，,。！？]{2,22})/);
    const query = bookMatch?.[1]?.replace(/(?:电子书|下载|导入.*|到网站.*|图书馆.*)$/g, '').trim() || cmd;
    return {
      actions: [
        {
          type: 'desktop_bridge',
          desktopAction: 'real_browser_book_import',
          args: { query },
          fallbackQuery: query,
        },
      ],
      ackZh: `正在真实 Chrome 浏览器搜书下载《${query}》并导入图书馆`,
      ackEn: `Downloading "${query}" in real Chrome`,
    };
  }
  const chromeSearchMatch = cmd.match(
    /(?:去|在|用|打开)?(?:谷歌浏览器|google\s*chrome|chrome|谷歌|真浏览器)(?:里面|里|中)?(?:帮我|给我)?(?:实时)?(?:搜索|查找|搜|查|找)(?:一下)?\s*(.+)$/i,
  );
  if (chromeSearchMatch && chromeSearchMatch[1]?.trim()) {
    return {
      actions: [
        {
          type: 'desktop_bridge',
          desktopAction: 'real_browser_search',
          args: { query: chromeSearchMatch[1].trim(), engine: 'google' },
        },
      ],
      ackZh: `正在您的谷歌浏览器实时搜索「${chromeSearchMatch[1].trim()}」`,
      ackEn: `Searching "${chromeSearchMatch[1].trim()}" in Chrome`,
    };
  }
  if (/(?:缓存|垃圾文件|cache)/i.test(cmd) && /(?:检查|查|看|检测|统计|扫描|多少|情况|大小|清理)/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'system_diagnostics', args: { scope: 'cache' } }],
      ackZh: '正在深度检查您电脑的缓存情况',
      ackEn: 'Checking Mac cache status',
    };
  }
  if (/(?:硬盘|磁盘|存储空间|磁盘空间|还剩多少空间)/i.test(cmd) && /(?:检查|查|看|多少|情况|剩)/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'system_diagnostics', args: { scope: 'disk' } }],
      ackZh: '正在检查您电脑的硬盘存储空间',
      ackEn: 'Checking Mac disk space',
    };
  }
  if (/(?:内存|cpu|处理器|进程|卡不卡|负载)/i.test(cmd) && /(?:检查|查|看|占用|情况|多少)/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'system_diagnostics', args: { scope: 'memory' } }],
      ackZh: '正在检查您电脑的内存与 CPU 占用',
      ackEn: 'Checking Mac RAM and CPU',
    };
  }
  if (/(?:电池|电量|还有多少电)/i.test(cmd) && /(?:检查|查|看|多少|情况|剩)/i.test(cmd)) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'system_diagnostics', args: { scope: 'battery' } }],
      ackZh: '正在检查电脑电量',
      ackEn: 'Checking battery',
    };
  }
  const volMatch = cmd.match(/(?:电脑)?音量.*?(?:调到|设为|调成|设成|到)\s*(\d{1,3})/);
  if (volMatch) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'system_control', args: { command: 'volume_set', value: volMatch[1] } }],
      ackZh: `已将电脑音量调至 ${volMatch[1]}%`,
      ackEn: `Setting volume to ${volMatch[1]}%`,
    };
  }
  const macAppMatch = cmd.match(
    /(?:帮我|给我|在电脑上|请)?(?:打开|启动)(?:一下|那个|我的)?\s*(照片|相册|图库|photos|预览|preview|微信|wechat|备忘录|notes|访达|finder|终端|terminal|音乐|music|日历|calendar|提醒事项|reminders|系统设置|设置|邮件|mail|信息|短信|facetime|地图|天气|时钟|计算器|图书|播客|语音备忘录|快捷指令|活动监视器|磁盘工具|应用商店|app\s*store|钉钉|飞书|腾讯会议|微信读书|剪映|网易云音乐|qq音乐|qq|safari|谷歌浏览器|chrome|google\s*chrome|vscode|cursor|xcode|docker|notion|obsidian|slack|discord|word|excel|ppt|wps|pages|numbers|keynote|spotify|telegram|whatsapp)(?:软件|应用|app|程序)?[。！？\s]*$/i,
  );
  if (macAppMatch) {
    return {
      actions: [{ type: 'desktop_bridge', desktopAction: 'open_app', args: { appName: macAppMatch[1] } }],
      ackZh: `正在为您打开电脑上的「${macAppMatch[1]}」`,
      ackEn: `Opening ${macAppMatch[1]}`,
    };
  }

  // 0b. Instant headless music playback controls (pause / stop / resume / next / previous)
  if (/^(?:暂停音乐|把音乐暂停|音乐暂停|暂停播放)[。！？\s]*$/i.test(cmd)) {
    return { actions: [{ type: 'play_music', control: 'pause' }], ackZh: '已暂停背景音乐', ackEn: 'Paused music' };
  }
  if (/^(?:停止播放|关闭音乐|关掉音乐|停止音乐|别放歌了|别放音乐了)[。！？\s]*$/i.test(cmd)) {
    return { actions: [{ type: 'play_music', control: 'stop' }], ackZh: '已关闭背景音乐', ackEn: 'Stopped music' };
  }
  if (/^(?:继续播放|继续放歌|恢复播放|恢复音乐)[。！？\s]*$/i.test(cmd)) {
    return { actions: [{ type: 'play_music', control: 'resume' }], ackZh: '已恢复音乐播放', ackEn: 'Resumed music' };
  }
  if (/^(?:下一首|切歌|换一首|换首歌|切下一首|next\s+song|skip\s+track)[。！？\s]*$/i.test(cmd)) {
    return { actions: [{ type: 'play_music', control: 'next' }], ackZh: '已切至下一首', ackEn: 'Skipped to next track' };
  }
  if (/^(?:上一首|前一首|回上一首|previous\s+song)[。！？\s]*$/i.test(cmd)) {
    return { actions: [{ type: 'play_music', control: 'previous' }], ackZh: '已切回上一首', ackEn: 'Previous track' };
  }

  // 1. Painting / Drawing / Code / Hidden AI Center Powers -> dispatch straight to AI Center
  if (/(?:帮我|给我|请)?(?:画一?[幅张个副只]|生图|生成一?[幅张个]?图|画个|画只|画幅|draw\s+|paint\s+|generate\s+(?:an?\s+)?image)/i.test(cmd)) {
    return {
      actions: [{ type: 'dispatch_to_ai_center', prompt: cmd, taskType: 'image' }],
      ackZh: '已切至 AI 中心立即为您起笔作画',
      ackEn: 'Opening AI Center to paint right away',
    };
  }
  if (/(?:写一?个|做一?个|开发一?个|构建一?个|生成一?个).*(?:网页|网站|应用|小程序|代码|工具|游戏|页面|番茄钟|计算器)/i.test(cmd)) {
    return {
      actions: [{ type: 'dispatch_to_ai_center', prompt: cmd, taskType: 'code' }],
      ackZh: '已切至 AI 中心立即为您编写代码',
      ackEn: 'Opening AI Center to build it now',
    };
  }
  if (/(?:议会辩论|未来推演|记忆星图|认知星图|智核群落|深度研究|深度分析)/i.test(cmd)) {
    return {
      actions: [{ type: 'dispatch_to_ai_center', prompt: cmd, taskType: 'research' }],
      ackZh: '已为您在 AI 中心唤醒深度引擎',
      ackEn: 'Launching deep studio in AI Center',
    };
  }

  // 2. Open AI Center / "打开AI执行" / "去AI中心帮我..." / "让AI..."
  const aiNavMatch = cmd.match(
    /(?:打开|去|进入|切到|切换到|跳转到?|启动|唤醒|帮我打开|给我打开|open|go\s+to|launch)\s*(?:那个|一下|我的)?\s*(?:ai\s*(?:中心|执行|助手|聊天|对话|工作台)?|人工智能(?:中心)?|聊天中心)(.*)$/i,
  );
  if (aiNavMatch) {
    const rest = (aiNavMatch[1] || '').replace(/^[，,。！？\s]*(?:去|来|帮我|给我|执行|一下|吧|啊|呢)*[，,。！？\s]*/g, '').trim();
    if (rest.length >= 4 && !/^(?:页面|界面|功能|模式|模块)[。！？\s]*$/.test(rest)) {
      return {
        actions: [{ type: 'dispatch_to_ai_center', prompt: rest, taskType: 'chat' }],
        ackZh: '已切至 AI 中心立即执行',
        ackEn: 'Dispatched to AI Center',
      };
    }
    return {
      actions: [{ type: 'navigate_tab', tab: 'aihub' }],
      ackZh: '已为您打开 AI 中心',
      ackEn: 'Opened AI Center',
    };
  }
  const askAiMatch = cmd.match(/(?:让|叫|交给|派给)\s*ai\s*(?:中心)?\s*(?:去|来|帮我|给我|执行)?\s*(.+)$/i);
  if (askAiMatch && (askAiMatch[1] || '').trim().length >= 3) {
    return {
      actions: [{ type: 'dispatch_to_ai_center', prompt: askAiMatch[1].trim(), taskType: 'chat' }],
      ackZh: '已派发至 AI 中心执行',
      ackEn: 'Dispatched to AI Center',
    };
  }

  // 3. Real-Time Interpreter (with smart language pair & mode parsing)
  if (/(?:实时翻译|同声传译|同传|口译|翻译模式|打开翻译|开始翻译|双语翻译|翻译工作台|realtime\s+translat|interpreter)/i.test(cmd)) {
    const pairMatch = cmd.match(/(中|英|阿|法|日|韩|西|德|俄)[文语]?(?:翻|译|转|到|和|与)?([中英阿法日韩西德俄])[文语]?(?:实时)?(?:翻译|同传|口译)?/);
    const charToCode: Record<string, string> = {
      中: 'zh',
      英: 'en',
      阿: 'ar',
      法: 'fr',
      日: 'ja',
      韩: 'ko',
      西: 'es',
      德: 'de',
      俄: 'ru',
    };
    const sourceLang = pairMatch ? charToCode[pairMatch[1]] : 'auto';
    const targetLang = pairMatch ? charToCode[pairMatch[2]] : detectLangCode(cmd) || undefined;
    const classroom = /课堂|教学|讲课|classroom/i.test(cmd);
    const earbudMode = /耳机|双耳|earbud|headphone/i.test(cmd);
    const bidirectional = /双向|对话|互译|bidirectional/i.test(cmd);
    return {
      actions: [
        {
          type: 'open_interpreter',
          mode: classroom ? 'classroom' : 'realtime',
          sourceLang,
          ...(targetLang ? { targetLang } : {}),
          ...(bidirectional ? { bidirectional: true } : {}),
          ...(earbudMode ? { earbudMode: true } : {}),
          autoStart: /开始|启动|直接|立刻|马上|start/i.test(cmd),
        },
      ],
      ackZh: '已切至实时翻译工作台',
      ackEn: 'Opened Real-Time Interpreter',
    };
  }

  // 4. Language Center (including hidden sub-tabs: flashcards, dictionary, exam, roots, English)
  if (/(?:语言中心|学阿拉伯语|学阿语|学英语|学英文|(?:复习|背|练).*?(?:单词|词汇)|单词卡|闪卡|词根|查词典|阿语词典|语言考试|多邻国|language\s+center)/i.test(cmd)) {
    const isEn = /英语|英文|english/i.test(cmd);
    let tab: string = isEn ? 'english' : 'practice';
    if (/(?:复习|背|练).*?(?:单词|词汇)|闪卡|单词卡|flashcard/i.test(cmd)) tab = 'flashcards';
    else if (/词典|查词|dictionary/i.test(cmd)) tab = 'dictionary';
    else if (/考试|测验|测试|exam/i.test(cmd)) tab = 'exam';
    else if (/词根|roots/i.test(cmd)) tab = 'roots_plan';
    else if (/多邻国|闯关|duolingo/i.test(cmd)) tab = 'duolingo_platform';
    return {
      actions: [{ type: 'open_language_lesson', language: isEn ? 'en' : 'ar', tab }],
      ackZh: '已为您打开语言中心',
      ackEn: 'Opened Language Center',
    };
  }

  // 5. Digital Library navigation (specific book search/download runs in parallel via Server Super-Brain!)
  if (/(?:打开|去|进入|切到|切换到|跳转|open|go\s+to).*(?:数字)?(?:图书馆|书阁|书库|书架|library)/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'library' }],
      ackZh: '已为您打开数字图书馆',
      ackEn: 'Opened Digital Library',
    };
  }

  // 6. Home / Messages / Calls / Browser / Profile / Command Palette / UI Language
  if (/(?:回|返回|打开|去|进入|切回).*(?:首页|主页|地球|主界面|home)/i.test(cmd) && cmd.length <= 18) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'globe' }],
      ackZh: '已返回主界面',
      ackEn: 'Returned home',
    };
  }
  if (/(?:打开|去|进入|查看|切到).*(?:消息|聊天记录|通讯录?|私信|messages)/i.test(cmd)) {
    return {
      actions: [{ type: 'open_messages' }],
      ackZh: '已打开通讯消息',
      ackEn: 'Opened Messages',
    };
  }
  if (/(?:打|拨打|发起|开启).*(?:视频通话|视频电话|video\s+call)/i.test(cmd)) {
    return {
      actions: [{ type: 'quick_call', kind: 'video' }],
      ackZh: '已发起视频通话',
      ackEn: 'Starting video call',
    };
  }
  if (/(?:打|拨打|发起|开启).*(?:语音通话|语音电话|voice\s+call|audio\s+call)/i.test(cmd)) {
    return {
      actions: [{ type: 'quick_call', kind: 'audio' }],
      ackZh: '已发起语音通话',
      ackEn: 'Starting voice call',
    };
  }
  if (/(?:打开|去|进入).*(?:站内)?(?:浏览器|browser)/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'one-web' }],
      ackZh: '已打开站内浏览器',
      ackEn: 'Opened Browser',
    };
  }
  if (/(?:打开|去|进入|查看).*(?:个人中心|我的主页|我的资料|profile)/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'profile' }],
      ackZh: '已打开个人中心',
      ackEn: 'Opened Profile',
    };
  }
  if (/(?:打开|弹出).*(?:全站搜索|命令面板|搜索面板|command\s+palette)/i.test(cmd)) {
    return {
      actions: [{ type: 'open_command_palette' }],
      ackZh: '已打开全站搜索面板',
      ackEn: 'Opened command palette',
    };
  }
  if (/(?:切换|改|换|调).*(?:界面|语言|成|为).*(?:中文|简体中文)|(?:把界面|界面).*(?:中文|简体中文)/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'zh' }],
      ackZh: '界面已切换为中文',
      ackEn: 'Switched UI to Chinese',
    };
  }
  if (/(?:切换|改|换|调).*(?:界面|语言|成|为).*(?:英文|英语)|(?:把界面|界面).*(?:英文|英语)|switch\s+(?:ui\s+)?to\s+english/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'en' }],
      ackZh: '界面已切换为英文',
      ackEn: 'Switched UI to English',
    };
  }
  if (/(?:切换|改|换|调).*(?:界面|语言|成|为).*(?:阿拉伯语|阿语)|(?:把界面|界面).*(?:阿拉伯语|阿语)/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'ar' }],
      ackZh: '界面已切换为阿拉伯语',
      ackEn: 'Switched UI to Arabic',
    };
  }

  return null;
}

/**
 * J.A.R.V.I.S. (贾维斯) — Canonical Wake-Word Matcher & Sub-50ms Instant Local Command Router
 *
 * 1. Recognizes canonical name "贾维斯 / J.A.R.V.I.S." plus common Mandarin/English ASR homophones
 *    (乔威斯 / 嘉维斯 / 加维斯 / 假维斯 / 贾卫斯 / 小贾 / Hey Jarvis / OK Jarvis).
 * 2. Executes deterministic site navigation & module dispatch in <50ms right on the client
 *    while live Gemini full-duplex voice connects in parallel to confirm & continue dialogue.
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
 * Instant (<50ms) client-side command classifier for crisp zero-wait execution.
 * Returns null for open-ended questions, web search, weather, math, or book downloads
 * (which route straight to Gemini Live + Jarvis server tools).
 */
export function parseInstantJarvisCommand(rawCommand: string): InstantJarvisPlan | null {
  const cmd = String(rawCommand || '').trim();
  if (cmd.length < 2) return null;

  // 1. Painting / Drawing / Code / Hidden AI Center Powers -> dispatch straight to AI Center
  if (/(?:帮我|给我|请)?(?:画一?[幅张个副]|生图|生成一?[幅张]图|画个|画只|画幅|draw\s+|paint\s+|generate\s+an?\s+image)/i.test(cmd)) {
    return {
      actions: [{ type: 'dispatch_to_ai_center', prompt: cmd, taskType: 'image' }],
      ackZh: '已切至 AI 中心立即为您起笔作画',
      ackEn: 'Opening AI Center to paint right away',
    };
  }
  if (/(?:写一?个|做一?个|开发一?个|构建一?个).*(?:网页|网站|应用|小程序|代码|工具|游戏|页面|番茄钟|计算器)/i.test(cmd)) {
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

  // 2. Real-Time Interpreter (with smart language pair & mode parsing)
  if (/(?:实时翻译|同声传译|同传|口译|翻译模式|打开翻译|开始翻译|realtime\s+translat|interpreter)/i.test(cmd)) {
    const pairMatch = cmd.match(/(中|英|阿|法|日|韩|西|德|俄)[文语]?(?:翻|译|转|到|和|与)([中英阿法日韩西德俄])[文语]?/);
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

  // 3. Language Center (including hidden sub-tabs: flashcards, dictionary, exam, roots, English)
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

  // 4. Digital Library (pure navigation; specific book downloads still flow to Gemini find_download_and_open_book)
  if (/^(?:打开|去|进入|切换到?)?(?:数字)?图书馆[。！？\s]*$/i.test(cmd) || /^(?:open|go to)\s+(?:the\s+)?library$/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'library' }],
      ackZh: '已为您打开数字图书馆',
      ackEn: 'Opened Digital Library',
    };
  }

  // 5. AI Center navigation
  if (/^(?:打开|去|进入|切换到?)?(?:ai\s*中心|人工智能中心|聊天中心)[。！？\s]*$/i.test(cmd) || /^(?:open|go to)\s+ai\s*(?:hub|center)$/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'aihub' }],
      ackZh: '已为您切至 AI 中心',
      ackEn: 'Opened AI Center',
    };
  }

  // 6. Home / Messages / Browser / Command Palette / UI Language
  if (/^(?:回|返回|打开|去|进入)?(?:首页|主页|地球|主界面)[。！？\s]*$/i.test(cmd) || /^(?:go\s+)?home$/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'globe' }],
      ackZh: '已返回主界面',
      ackEn: 'Returned home',
    };
  }
  if (/^(?:打开|去|进入|查看)?(?:消息|聊天记录|通讯录?|私信)[。！？\s]*$/i.test(cmd) || /^open\s+messages$/i.test(cmd)) {
    return {
      actions: [{ type: 'open_messages' }],
      ackZh: '已打开通讯消息',
      ackEn: 'Opened Messages',
    };
  }
  if (/^(?:打开|去|进入)?(?:站内)?浏览器[。！？\s]*$/i.test(cmd) || /^open\s+browser$/i.test(cmd)) {
    return {
      actions: [{ type: 'navigate_tab', tab: 'one-web' }],
      ackZh: '已打开站内浏览器',
      ackEn: 'Opened Browser',
    };
  }
  if (/^(?:打开)?(?:全站搜索|命令面板|搜索面板)[。！？\s]*$/i.test(cmd)) {
    return {
      actions: [{ type: 'open_command_palette' }],
      ackZh: '已打开全站搜索面板',
      ackEn: 'Opened command palette',
    };
  }
  if (/^(?:把界面|切换界面|界面)?(?:切换|改|换)成?(?:中文|简体中文)[。！？\s]*$/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'zh' }],
      ackZh: '界面已切换为中文',
      ackEn: 'Switched UI to Chinese',
    };
  }
  if (/^(?:把界面|切换界面|界面)?(?:切换|改|换)成?(?:英文|英语)[。！？\s]*$/i.test(cmd) || /^switch\s+(?:ui\s+)?to\s+english$/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'en' }],
      ackZh: '界面已切换为英文',
      ackEn: 'Switched UI to English',
    };
  }
  if (/^(?:把界面|切换界面|界面)?(?:切换|改|换)成?(?:阿拉伯语|阿语)[。！？\s]*$/i.test(cmd)) {
    return {
      actions: [{ type: 'set_language', lang: 'ar' }],
      ackZh: '界面已切换为阿拉伯语',
      ackEn: 'Switched UI to Arabic',
    };
  }

  return null;
}

/**
 * ONE AI — Natural Human-Like Speech Formatter & Full-Platform Voice Intent Router
 *
 * 1. `formatForHumanSpeech`: Transforms written AI Markdown replies into warm, natural spoken
 *    language with zero "AI taste" (strips headings, bold markers, bullets, URLs, citation tags,
 *    code blocks, tables, emojis, and robotic boilerplate openers; preserves natural breath pauses;
 *    auto-detects actual reply language so English/Arabic replies are never misread with Chinese TTS).
 * 2. `resolveQuickPlatformVoiceIntent`: 0ms client-side router allowing AI Center Voice Chat
 *    to directly control every core EARTH ONE feature (Real-Time Interpreter, Digital Library,
 *    Language Learning Center, Messages & Calls, Search, Browser, Music, Appearance, Home).
 */

export interface FormattedHumanSpeech {
  text: string;
  lang: 'zh' | 'en' | 'ar' | 'ja' | 'ko' | 'fr' | 'es' | 'de' | 'ru';
  locale: string;
}

export interface QuickPlatformVoiceIntent {
  action: Record<string, unknown>;
  spokenAck: string;
  displayAck: string;
}

const AI_ROBOTIC_OPENERS_ZH = [
  /^(?:好的|当然|没问题|明白了)[！!，,。.\s]*(?:以下是|下面|我来)(?:为[您你]|给[您你])?[^。！？\n：:]{0,20}[：:，,。\s]*/u,
  /^(?:以下是|下面为你|下面为您)(?:整理|介绍|解答|说明|总结|提供)?[^。！？\n：:]{0,16}[：:，,。\s]*/u,
  /^(?:作为一个?\s*(?:AI|人工智能|语言模型|智能助手)[^。！？\n]{0,30}[，,。！？\s]*)/iu,
  /^(?:很(?:高兴|荣幸)为(?:您|你)(?:解答|服务|介绍)[^。！？\n]{0,20}[。！？\s]*)/u,
];

const AI_ROBOTIC_OPENERS_EN = [
  /^(?:certainly|sure|of course|absolutely)[!.,\s]+(?:here(?:'s| is| are)\s+(?:a|the|an|your)\s+[^:\n]{0,45}[:.]\s*)/i,
  /^(?:as an ai(?: language model| assistant)?[^.!?\n]{0,45}[.!?\s]+)/i,
];

export function detectSpokenReplyLang(text: string, fallback: 'zh' | 'en' = 'zh'): {
  lang: FormattedHumanSpeech['lang'];
  locale: string;
} {
  const sample = String(text || '');
  const ar = (sample.match(/[\u0600-\u06FF]/g) || []).length;
  const zh = (sample.match(/[\u4E00-\u9FFF]/g) || []).length;
  const ja = (sample.match(/[\u3040-\u30FF]/g) || []).length;
  const ko = (sample.match(/[\uAC00-\uD7AF]/g) || []).length;
  const ru = (sample.match(/[\u0400-\u04FF]/g) || []).length;
  const latin = (sample.match(/[A-Za-z]/g) || []).length;

  if (ja >= 3) return { lang: 'ja', locale: 'ja-JP' };
  if (ko >= 3) return { lang: 'ko', locale: 'ko-KR' };
  if (ar >= 4 && ar >= zh) return { lang: 'ar', locale: 'ar-SA' };
  if (zh >= 2 && zh * 2.4 >= latin) return { lang: 'zh', locale: 'zh-CN' };
  if (ru >= 5) return { lang: 'ru', locale: 'ru-RU' };
  if (latin >= 6) return { lang: 'en', locale: 'en-US' };
  return fallback === 'en' ? { lang: 'en', locale: 'en-US' } : { lang: 'zh', locale: 'zh-CN' };
}

/**
 * Converts structured AI output into natural, human-like conversational speech with zero AI/markdown artifacts.
 */
export function formatForHumanSpeech(
  rawText: string,
  fallbackLang: 'zh' | 'en' = 'zh',
  maxLen = 850,
): FormattedHumanSpeech {
  let s = String(rawText || '');

  // Remove hidden system tags & thinking blocks
  s = s
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/\[\[(?:EMO|EMOTION|ACTION|ONE_FIG):[\s\S]*?\]\]/gi, ' ');

  const detected = detectSpokenReplyLang(s, fallbackLang);
  const isZh = detected.lang === 'zh';

  // Replace fenced code blocks with a brief natural spoken cue
  s = s.replace(/```[\s\S]*?```/g, isZh ? '，具体代码我已经写在屏幕上了。' : '. I put the code right on the screen for you. ');

  // Replace Markdown tables with natural pause
  s = s.replace(/(?:^|\n)\|[^\n]+\|\n\|[\s:|-]+\|(?:\n\|[^\n]+\|)*/g, isZh ? '，详细对照表已经整理在页面里了。' : '. The comparison table is displayed on screen. ');

  // Remove Markdown images & unwrap Markdown links [label](url) -> label
  s = s
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/https?:\/\/[^\s<>)\]]+/gi, isZh ? '相关链接' : 'the link');

  // Remove inline citation markers [1], [2, 3], 【1】
  s = s.replace(/\[[\d,\s]+\]|【\d+】/g, '');

  // Strip Markdown headings, quotes, horizontal rules, emphasis, inline code
  s = s
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*_]{3,}\s*$/gm, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?;:，。！？]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1');

  // Convert stiff list prefixes ("1. ", "- ", "• ") into smooth spoken flow with natural pauses
  s = s
    .replace(/^\s*(?:[-*•·]|\d+[.)、])\s+/gm, isZh ? '，' : ', ')
    .replace(/\n{2,}/g, isZh ? '。' : '. ')
    .replace(/\n+/g, isZh ? '，' : ', ');

  // Remove emojis & decorative symbols so TTS never spells them out awkwardly
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '');

  // Trim robotic AI opener clichés
  s = s.trim();
  for (const re of isZh ? AI_ROBOTIC_OPENERS_ZH : AI_ROBOTIC_OPENERS_EN) {
    s = s.replace(re, '').trim();
  }

  // Clean duplicate punctuation & spaces while preserving natural breath stops
  s = s
    .replace(/[，,]{2,}/g, isZh ? '，' : ', ')
    .replace(/[。\.]{2,}/g, isZh ? '。' : '. ')
    .replace(/^[，,。.;；:：\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Truncate gracefully at a sentence boundary so speech never cuts off mid-word
  if (s.length > maxLen) {
    const slice = s.slice(0, maxLen);
    const lastStop = Math.max(
      slice.lastIndexOf('。'),
      slice.lastIndexOf('！'),
      slice.lastIndexOf('？'),
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('؟'),
    );
    s = lastStop >= maxLen * 0.45 ? slice.slice(0, lastStop + 1).trim() : `${slice.trim()}…`;
  }

  return {
    text: s,
    lang: detected.lang,
    locale: detected.locale,
  };
}

/**
 * 0ms deterministic voice command router connecting AI Center Voice directly to ALL EARTH ONE modules.
 * Returns null for general questions/conversations so they flow through the full AI Hub ReAct orchestrator.
 */
export function resolveQuickPlatformVoiceIntent(
  rawTranscript: string,
  isZh = true,
): QuickPlatformVoiceIntent | null {
  const t = String(rawTranscript || '').trim();
  if (!t || t.length > 64) return null;

  // 1. Real-Time Interpreter / Simultaneous Translation (with mode, language, earbud, bidirectional & offline params!)
  if (/(打开|进入|启动|开启|切换到?|去|用)(?:一下)?.*(?:实时翻译|同声传译|同传|双向翻译|翻译模式|语音翻译|课堂翻译|会议翻译)/i.test(t) ||
      /\b(open|start|launch|go to)\b.*\b(interpreter|live translation|simultaneous translation|translator)\b/i.test(t)) {
    const mode = /(课堂|听课|会议|开会|classroom|meeting)/i.test(t) ? 'classroom' : 'realtime';
    const earbudMode = /(耳机|蓝牙|earbud|headphone)/i.test(t) ? true : undefined;
    const earbudStereoSplit = /(左右耳|声道分离|共享耳机|stereo split)/i.test(t) ? true : undefined;
    const bidirectional = /(单向|unidirectional)/i.test(t) ? false : /(双向|互译|bidirectional)/i.test(t) ? true : undefined;
    const offlineMode = /(离线|断网|offline)/i.test(t) ? true : undefined;
    const autoStart = /(开始|启动|立刻|马上|start|listen)/i.test(t);

    let sourceLang: string | undefined;
    let targetLang: string | undefined;
    if (/阿语?转中|阿译中|阿拉伯语?转中/i.test(t)) { sourceLang = 'ar'; targetLang = 'zh'; }
    else if (/中转阿|中译阿|中文转阿拉伯/i.test(t)) { sourceLang = 'zh'; targetLang = 'ar'; }
    else if (/英转中|英译中|英语转中/i.test(t)) { sourceLang = 'en'; targetLang = 'zh'; }
    else if (/中转英|中译英|中文转英/i.test(t)) { sourceLang = 'zh'; targetLang = 'en'; }

    const spokenAck = isZh
      ? `好呀，马上帮你打开${mode === 'classroom' ? '课堂会议同传' : '实时同声传译'}${earbudMode ? '，顺便把耳机全双工模式也打开了' : ''}${offlineMode ? '，已切到离线本地模式' : ''}${autoStart ? '，现在就可以直接说话啦。' : '。'}`
      : `Opening ${mode === 'classroom' ? 'classroom' : 'real-time'} interpretation${earbudMode ? ' with headphone full-duplex mode' : ''}${autoStart ? ' — go ahead and speak anytime.' : '.'}`;

    return {
      action: {
        type: 'open_interpreter',
        mode,
        sourceLang,
        targetLang,
        bidirectional,
        earbudMode,
        earbudStereoSplit,
        offlineMode,
        autoStart,
      },
      spokenAck,
      displayAck: spokenAck,
    };
  }

  // 2. Digital Library / Books
  const bookMatch =
    t.match(/(?:打开|去|进入|在)?(?:书库|图书馆)(?:里)?(?:帮我)?(?:找|搜|搜索|看|读|打开)?(?:一下)?[《「]?([^》」\s，。！？]{1,30})[》」]?/) ||
    t.match(/(?:帮我)?(?:找|搜|看|读|打开)一?本[《「]?([^》」\s，。！？]{1,30})[》」]?/);
  if (bookMatch) {
    const query = (bookMatch[1] || '').replace(/^(?:书|书籍|图书|吧|呢|啊)$/, '').trim();
    if (query) {
      const ack = isZh ? `好，这就带你去书库找《${query}》。` : `Opening the library to find ${query}.`;
      return { action: { type: 'open_book', query }, spokenAck: ack, displayAck: ack };
    }
    const ack = isZh ? '好，马上带你进书库。' : 'Opening the Digital Library.';
    return { action: { type: 'navigate_tab', tab: 'library' }, spokenAck: ack, displayAck: ack };
  }
  if (/^(?:打开|去|进入)(?:一下)?(?:书库|图书馆|独一图书馆)$/i.test(t) || /\b(open|go to)\s+(the\s+)?library\b/i.test(t)) {
    const ack = isZh ? '好，马上帮你打开书库。' : 'Opening the library now.';
    return { action: { type: 'navigate_tab', tab: 'library' }, spokenAck: ack, displayAck: ack };
  }

  // 3. Language Learning Center (Arabic / English)
  if (/(打开|去|进入|开始)(?:一下)?.*(?:语言中心|语言学习|学阿语|学阿拉伯语|练阿语|学英语|背单词|练口语)/i.test(t) ||
      /\b(open|go to|start)\b.*\b(language center|arabic learning|english learning)\b/i.test(t)) {
    const language = /(英语|英文|english)/i.test(t) ? 'en' : 'ar';
    const tab = language === 'en' ? 'english' : /(字母|发音|alphabet)/i.test(t) ? 'alphabet' : 'practice';
    const ack = isZh
      ? `好呀，这就带你进语言中心${language === 'en' ? '练习英语' : '学习阿拉伯语'}。`
      : `Taking you to the Language Center for ${language === 'en' ? 'English' : 'Arabic'}.`;
    return {
      action: { type: 'open_language_lesson', language, tab },
      spokenAck: ack,
      displayAck: ack,
    };
  }

  // 4. Messages & Voice/Video Calls
  if (/(打开|去|进入|看看)(?:一下)?(?:通讯中心|消息|聊天列表|私信)/i.test(t) || /\b(open|check)\s+(messages|chat|messenger)\b/i.test(t)) {
    const ack = isZh ? '好，帮你打开通讯中心。' : 'Opening Messages now.';
    return { action: { type: 'open_messages' }, spokenAck: ack, displayAck: ack };
  }
  if (/(发起|打个|拨打)(?:语音|视频)通话/i.test(t)) {
    const isVideo = /视频/.test(t);
    const ack = isZh ? `好，马上为你打开${isVideo ? '视频' : '语音'}通话。` : `Opening ${isVideo ? 'video' : 'voice'} call.`;
    return { action: { type: 'quick_call', kind: isVideo ? 'video' : 'audio' }, spokenAck: ack, displayAck: ack };
  }

  // 5. Music Control
  const musicMatch = t.match(/(?:放|播放|来一?首|听一?首|搜一?首)(.+)/);
  if (musicMatch && musicMatch[1] && !/翻译|同传|录音|视频/.test(musicMatch[1])) {
    const query = musicMatch[1].replace(/(?:的歌|音乐|吧|呀)$/, '').trim();
    if (query.length >= 1 && query.length <= 28) {
      const ack = isZh ? `好呀，马上为你播放${query}。` : `Playing ${query} for you.`;
      return { action: { type: 'play_music', query }, spokenAck: ack, displayAck: ack };
    }
  }
  if (/^(?:暂停音乐|停止音乐|下一首歌?|切歌|继续播放音乐)$/i.test(t)) {
    const control = /暂停|停止/.test(t) ? 'pause' : /下一|切/.test(t) ? 'next' : 'resume';
    const ack = isZh ? (control === 'pause' ? '好，音乐已经暂停了。' : control === 'next' ? '好，帮你切到下一首。' : '好，继续播放。') : 'Done.';
    return { action: { type: 'play_music', control }, spokenAck: ack, displayAck: ack };
  }

  // 6. Theme & Appearance
  if (/(切换|换成|打开|开启)(?:一下)?(?:深色模式|暗黑模式|夜间模式|黑夜模式)/i.test(t) || /\b(dark mode|night mode)\b/i.test(t)) {
    const ack = isZh ? '好，已经帮你切成深色模式了，眼睛会舒服些。' : 'Switched to dark mode.';
    return { action: { type: 'set_theme', theme: 'dark' }, spokenAck: ack, displayAck: ack };
  }
  if (/(切换|换成|打开|开启)(?:一下)?(?:浅色模式|亮色模式|白天模式|日间模式)/i.test(t) || /\b(light mode|day mode)\b/i.test(t)) {
    const ack = isZh ? '好，已经帮你切回浅色纸感模式了。' : 'Switched to light mode.';
    return { action: { type: 'set_theme', theme: 'light' }, spokenAck: ack, displayAck: ack };
  }

  // 7. Home / Search / Browser / Settings / Profile
  if (/^(?:回首页|返回首页|回到主页|去首页|去庭院)$/i.test(t) || /\b(go home|back to home)\b/i.test(t)) {
    const ack = isZh ? '好，带你回主页。' : 'Heading back home.';
    return { action: { type: 'navigate_tab', tab: 'globe' }, spokenAck: ack, displayAck: ack };
  }
  if (/^(?:打开|去|进入)(?:全网搜索|搜索引擎|搜索页)$/i.test(t)) {
    const ack = isZh ? '好，马上打开搜索中心。' : 'Opening Search.';
    return { action: { type: 'navigate_tab', tab: 'one-search' }, spokenAck: ack, displayAck: ack };
  }
  if (/^(?:打开|去|进入)(?:浏览器|网页浏览器)$/i.test(t)) {
    const ack = isZh ? '好，帮你打开站内浏览器。' : 'Opening the built-in browser.';
    return { action: { type: 'navigate_tab', tab: 'one-web' }, spokenAck: ack, displayAck: ack };
  }
  if (/^(?:打开|进入)(?:系统设置|设置|个人中心|我的资料)$/i.test(t)) {
    const tab = /个人|资料/.test(t) ? 'profile' : 'settings';
    const ack = isZh ? `好，这就打开${tab === 'profile' ? '个人中心' : '设置'}。` : `Opening ${tab}.`;
    return { action: { type: 'navigate_tab', tab }, spokenAck: ack, displayAck: ack };
  }

  return null;
}

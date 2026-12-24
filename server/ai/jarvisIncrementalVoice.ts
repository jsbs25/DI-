/**
 * J.A.R.V.I.S. progressive voice intent parser.
 *
 * It only extracts a narrow, reversible YouTube workflow from the rolling
 * transcript. It never infers a destructive action and never treats an
 * unfinished search phrase as executable.
 */

export type YoutubeProgressiveStep =
  | { kind: 'open_result'; index: number }
  | { kind: 'fullscreen' }
  | { kind: 'skip_ad' }
  | { kind: 'max_quality' };

export interface YoutubeProgressivePlan {
  mentionedYoutube: boolean;
  openYoutube: boolean;
  searchQuery: string | null;
  followupSteps: YoutubeProgressiveStep[];
  suppressFullBrain: boolean;
}

const WAKE_WORD_RE =
  /^(?:嘿|嗨|喂|你好|您好|hey|hi|ok|okay)?\s*(?:贾维斯|嘉维斯|加维斯|假维斯|乔威斯|乔维斯|贾卫斯|贾伟斯|小贾|j\.?a\.?r\.?v\.?i\.?s\.?)[\s,，。！？、；：]*/i;

const UNSUPPORTED_SIDE_EFFECT_RE =
  /(?:微信|wechat|短信|消息|发给|发送|邮件|email|删除|移除|清空|覆盖|购买|付款|支付|转账|上传|下载|保存到|导出|分享|发布|评论|点赞|订阅|登录|密码|账户|文件夹|文件|翻译|字幕|总结|剪辑)/i;

function cleanTranscript(raw: string): string {
  return String(raw || '')
    .replace(WAKE_WORD_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYoutubeSearchQuery(text: string, hasYoutubeContext: boolean): string | null {
  if (!hasYoutubeContext) return null;
  const match = text.match(/(?:在)?(?:youtube|油管)?(?:里面|里|上)?\s*(?:然后是|然后|再)?\s*(?:搜索(?:一下)?|搜一搜(?:一下)?|搜一下|搜|找一下|查一下|search(?:\s+for)?)\s*[:：]?\s*(.+)$/i);
  if (!match || typeof match.index !== 'number') return null;

  let query = String(match[1] || '');
  query = query.split(/(?:然后|再帮我|接下来|接着|并且|随后)(?=\s*(?:打开|点开|点击|点|看|播放|全屏|弄成|跳过|略过|把画质|画质|清晰度))/i)[0];
  query = query
    .replace(/[，,。！？!?；;：:\s]+$/g, '')
    .replace(/^(?:一搜|一下|一条|一个|视频|内容)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (query.length < 3) return null;
  if (/(?:然后|再|并|和|的|把|帮我|一下|什么|怎么|如何|那种|这种|这样|那样)$/i.test(query)) return null;
  if (/^(?:一下|一下子|一会儿|什么|怎么|如何)$/i.test(query)) return null;
  return query;
}

const YOUTUBE_WATCH_VERB_RE =
  /(?:我想要|我想|我要|我希望|我准备|想要|想|要|帮我|给我|请|i\s+(?:want|would\s+like)\s+to)?\s*(?:在|去)?\s*(?:看|播放|找|点播|打开|watch|play|find|show\s+me)(?:一下|一个|一段|一些)?/i;

function extractYoutubeWatchQuery(text: string): string | null {
  const match = text.match(
    /(?:我想要|我想|我要|我希望|我准备|想要|想|要|帮我|给我|请|i\s+(?:want|would\s+like)\s+to)?\s*(?:在|去)?\s*(?:看|播放|找|点播|打开|watch|play|find|show\s+me)(?:一下|一个|一段|一些)?\s*(.+)$/i,
  );
  if (!match) return null;

  let query = String(match[1] || '')
    .split(/[，,。！？!?；;]/)[0]
    .split(/(?:然后|再帮我|接下来|接着|并且|随后|and then|and)(?=\s*(?:打开|点开|播放|把画质|画质|清晰度|open|play|set|it\s+(?:will|automatically)))/i)[0]
    .split(/(?:它(?:会|自动)?|it\s+(?:will|automatically))(?=\s*(?:打开|点开|播放|选择|把画质|画质|清晰度|调到|设置|open|play|set))/i)[0]
    .replace(/(?:youtube|油管)/gi, '')
    .replace(/^\s*(?:当中的|当中|里面的|里面|里边|之中的|之中|上面的|上面|在上|上的|里|中|上|在|的|in|on)\s*/i, '')
    .replace(/^(?:(?:一个|一些|一段|一条|那种|这种)\s*|(?:some|an|a|the)\b\s*)/i, '')
    .replace(/\b(?:in|on)\s*$/i, '')
    .replace(/的(?=视频|影片)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (query.length < 3) return null;
  if (/(?:的|把|帮我|一下|然后|再|那个|一|在|and|to)$/i.test(query)) return null;
  if (/^(?:一下|一会儿|什么|怎么|如何|视频|影片)$/i.test(query)) return null;
  return query;
}

export function parseYoutubeProgressiveIntent(
  rawTranscript: string,
  hasRecentYoutubeContext = false,
): YoutubeProgressivePlan {
  const text = cleanTranscript(rawTranscript);
  const mentionedYoutube = /youtube|油管/i.test(text);
  const negatedOpen = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:打开|启动|去|进入|切到|切回)\s*(?:youtube|油管)/i.test(text);
  const negatedWatch = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:(?:want|wanna)\s+to\s*)?(?:再)?(?:看|播放|找|点播|watch|play|find).{0,28}(?:youtube|油管)/i.test(text);
  const openYoutube =
    !negatedOpen &&
    /(?:打开|启动|去|进入|切到|切回)(?:一下|那个|我的)?\s*(?:youtube|油管)(?=$|[\s，,。！？、；：]|然后|再|并|搜索|搜)/i.test(text);
  const hasYoutubeContext = mentionedYoutube || openYoutube || hasRecentYoutubeContext;

  const negatedSearch = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:搜索|搜一下|搜|找一下|search)/i.test(text);
  const watchIntent =
    mentionedYoutube &&
    !negatedOpen &&
    !negatedWatch &&
    YOUTUBE_WATCH_VERB_RE.test(text);
  const explicitSearchQuery = extractYoutubeSearchQuery(text, hasYoutubeContext);
  const watchQuery = watchIntent ? extractYoutubeWatchQuery(text) : null;
  const searchQuery = negatedOpen || negatedWatch || negatedSearch
    ? null
    : explicitSearchQuery || watchQuery;
  const followupSteps: YoutubeProgressiveStep[] = [];

  const negatedOpenResult = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:打开|点开|点击|点|播放|选择|看)/i.test(text);
  const resultMatch = negatedOpen || negatedOpenResult
    ? null
    : text.match(/(?:打开|点开|点击|点|播放|选择|看|放|播)(?:一下)?\s*(?:搜索结果中的?|当前(?:页面|界面)?(?:里|中)?的?|上面(?:的)?|这个|那个)?\s*(?:第)\s*(一|二|三|四|五|1|2|3|4|5)\s*(?:个|条)?(?:个)?(?:视频|结果|项)?/i) ||
      text.match(/(?:打开|点开|播放|选择)(?:一下)?\s*(?:搜索结果中的?)?(?:第)?(一|二|三|四|五|1|2|3|4|5)(?:个|条)?(?:个)?(?:视频|结果)/i);
  if (hasYoutubeContext && resultMatch) {
    const numeral = String(resultMatch[1] || '');
    const indexMap: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };
    const index = indexMap[numeral] || Number(numeral);
    if (Number.isInteger(index) && index >= 1 && index <= 5) {
      followupSteps.push({ kind: 'open_result', index });
    }
  }

  // “I want to watch an 8K video on YouTube” already asks for a video to be
  // played. Search first, then open the first ordinary video result. An
  // explicitly numbered result below still takes priority.
  if (watchIntent && watchQuery && !followupSteps.some((step) => step.kind === 'open_result')) {
    followupSteps.push({ kind: 'open_result', index: 1 });
  }

  const negatedFullscreen = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:进入|弄成|切到)?\s*(?:全屏|fullscreen)/i.test(text);
  if (hasYoutubeContext && !negatedOpen && !negatedFullscreen && /(?:全屏|fullscreen)/i.test(text)) {
    followupSteps.push({ kind: 'fullscreen' });
  }
  const negatedSkipAd = /(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:跳过|略过|点掉|关掉).*广告/i.test(text);
  if (!negatedOpen && !negatedSkipAd && /(?:跳过|略过|点掉)(?:一下)?(?:当前|这个|视频中的?)?广告|skip\s+ads?/i.test(text)) {
    followupSteps.push({ kind: 'skip_ad' });
  }
  const negatedQuality = /(?:不要|别|不想|不用|无需|取消|停止).{0,8}(?:最高|最好|最高清|超清|2160p|4k|8k)/i.test(text);
  const requestsHighestQuality =
    /(?:画质|清晰度).{0,14}(?:最高|最好|最高清|超清|2160p|4k|8k)|(?:最高|最好|最高清|超清|2160p|4k|8k).{0,14}(?:画质|清晰度)/i.test(text) ||
    (watchIntent && /(?:^|\b)(?:8k|4k|2160p|1440p|超清|高清)(?:\b|$)/i.test(watchQuery || ''));
  if (
    hasYoutubeContext &&
    !negatedOpen &&
    !negatedWatch &&
    !negatedQuality &&
    requestsHighestQuality
  ) {
    followupSteps.push({ kind: 'max_quality' });
  }

  const hasIncrementalYoutubeWork = Boolean(searchQuery || followupSteps.length > 0);
  const hasExplicitNegativeYoutubeIntent =
    negatedOpen || negatedWatch || negatedSearch || negatedOpenResult || negatedFullscreen || negatedSkipAd || negatedQuality;
  // Opening YouTube is already dispatched by the instant safe-open lane;
  // suppress broad planning for this narrow intent to avoid a duplicate launch.
  // Negative-only YouTube utterances are also consumed here so the broad planner
  // cannot reinterpret "don't open/skip/search" as a positive action.
  const suppressFullBrain =
    (openYoutube || hasIncrementalYoutubeWork || hasExplicitNegativeYoutubeIntent) &&
    !UNSUPPORTED_SIDE_EFFECT_RE.test(text);

  return {
    mentionedYoutube,
    openYoutube,
    searchQuery,
    followupSteps,
    suppressFullBrain,
  };
}

export function stripNegatedYoutubeInstructions(rawTranscript: string): string {
  let text = cleanTranscript(rawTranscript);
  text = text
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:打开|启动|去|进入|切到|切回)\s*(?:youtube|油管)/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:(?:want|wanna)\s+to\s*)?(?:再)?(?:看|播放|找|点播|watch|play|find)(?:一下|一个|一段|一些)?\s*(?:youtube|油管)(?:里面|里边|当中|之中|上|里|中)?(?:的)?(?:视频|影片|video)?/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:搜索|搜一下|搜|找一下|search(?:\s+for)?)\s*.*?(?=(?:然后|再帮我|接下来|并且|随后|但是|不过|而且|但)|[，,。！？!?；;]|$)/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:打开|点开|播放|选择)(?:一下)?\s*(?:搜索结果中的?)?(?:第)?(?:一|二|三|四|五|1|2|3|4|5)(?:个|条)?(?:个)?(?:视频|结果)/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:进入|弄成|切到)?\s*(?:全屏|fullscreen)/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:跳过|略过)[^，,。！？!?；;]*?广告/gi, ' ')
    .replace(/(?:不要|别|不想|不用|无需|取消|停止|do not|don't|never)\s*(?:再)?(?:把)?(?:画质|清晰度)[^，,。！？!?；;]*/gi, ' ')
    .replace(/[，,、]{2,}/g, '，')
    .replace(/^[，,、。！？!?；;\s]+|[，,、。！？!?；;\s]+$/g, '')
    .trim();
  return text;
}

export function buildYoutubeFollowupGoal(steps: YoutubeProgressiveStep[]): string {
  const tasks: string[] = [];
  for (const step of steps) {
    if (step.kind === 'open_result') {
      tasks.push(
        `在当前 YouTube 搜索结果中打开第 ${step.index} 个非广告视频结果；先核实列表顺序，只能选择视频内容，不要点广告卡片。`,
      );
    } else if (step.kind === 'fullscreen') {
      tasks.push('视频打开后进入全屏，并核实播放器已经处于全屏状态。');
    } else if (step.kind === 'skip_ad') {
      tasks.push(
        '如果当前出现可跳过广告，只点击 YouTube 播放器官方“跳过广告 / Skip ads”按钮；绝不点击广告正文、广告链接或“了解更多”。若广告不可跳过或当前没有广告，如实说明，不要绕过限制。',
      );
    } else if (step.kind === 'max_quality') {
      tasks.push(
        '打开 YouTube 播放器设置中的画质菜单，选择当前视频实际提供的最高分辨率，并回读核实所选画质；不可声称选择了不存在的分辨率。',
      );
    }
  }
  return tasks.join(' ');
}

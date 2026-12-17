/**
 * 纯聊天快速通道判定（2026-11-29 回复速度修复）。
 *
 * 背景：文字聊天默认走自主执行引擎（runAgentTask），决策轮次是非流式调用，
 * 回复攒完整段才发给前端，用户在「正在思考…」上等完整轮模型调用+可能的故障转移。
 * 实测生产访客问候首字 3–5 秒（登录用户提示词更大、免费端点排队时更久）。
 *
 * 本模块只回答一个问题：这一轮是不是「纯对话」（问候/闲聊/简单问答/情绪聊天），
 * 是 → 调用方跳过执行引擎，直接走既有真流式通道（Gemini 流式），首字大幅提前；
 * 否 → 行为与改动前完全一致（执行引擎+全部守卫）。
 *
 * 判定必须保守：凡是像「要真正动手执行」或「要上网查实时资料」的输入一律不走快速通道，
 * 宁可慢一点走引擎，也不能让该调工具的请求变成只动嘴。防编造守卫与工具能力不受影响。
 */
import type { DialogueIntentKind } from './intentAnalyzer.ts';
import { classifyFactPrompt, TOOL_REQUIRED_CATEGORIES } from './factGate.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

/** 动作/工具类请求：命中任一 → 不走快速通道（必须进执行引擎真执行） */
const ACTION_LIKE_RE =
  /(画一只|画一幅|画一张|画个|帮我画|给我画|绘制一张|画出来|生成海报|生成壁纸|文生图|draw\s+(?:a|an|me|the)|paint\s+(?:a|an|the)|generate\s+(?:an?\s+)?image)|((放|播放|来一首|听).{0,8}(歌|音乐))|(画.{0,10}(图|画))|(生成.{0,6}(图|图片|视频))|(做.{0,6}(短视频|视频))|(查一下|查查|搜一下|帮我查|帮我搜|帮我找|找一下|搜索|上网查|查.{0,6}天气|天气怎么样|天气预报|多少度|几度|温度|热不热|冷不冷|热吗|冷吗|下雨|下雪)|(记住|记下来|别忘了我)|(存.{0,4}(文件|下来)|建.{0,4}文件|写.{0,6}(文件|脚本|代码|程序|报告|文档)|保存到|下载下来)|(删掉|删除|删了|清空.{0,6}(文件|记录|记忆|聊天))|(分.{0,4}步|先.{1,20}再.{1,20}(最后|然后))|((运行|执行).{0,12}(命令|脚本|代码|测试|date|uname|ls|cat|node|python|npm|git))|((云端电脑|容器|终端|工作区).{0,12}(运行|执行|跑|命令|文件|打开|访问))|((真浏览器|云端浏览器|云端真浏览器|你的浏览器).{0,20}(打开|访问|查|看|转))|((打开|访问).{0,24}(把|并把).{0,20}(原样|发给我|告诉我))|(打开|切换|跳转|进入|点开|点击|滚动|回主页|返回主页|暂停|停止播放|下一首|上一首|切歌|音量|静音|看书|找书|搜书|读书|看.{0,2}(电影|电视剧|剧|视频)|我想看.{1,40}|我要看.{1,40}|想看.{1,40}|播放.{1,32}|看电视|看直播|打开电视|看电影|纪录片|影院|搜剧|找片|找电影|找电视剧|飞到|定位到|深色|浅色|夜间模式|暗黑|语言切|切换语言|发消息|发帖|写文章|打电话|拨个电话|语音通话|视频通话|叫一下|喊一声|分享给|发给我老婆|发给我老公|告诉我老婆|告诉我老公|老婆在干嘛|老公在干嘛|提醒我|设个闹钟|日历|登录|提交表单|填表|截图|拍照|github|仓库|提交代码|开\s*pr|合并|带我去|我要去.{0,8}(中心|馆|库|主页|首页|影院|设置)|去(语言中心|图书馆|书库|音乐馆|音乐空间|通讯中心|主页|首页|影院|视频中心|设置|个人中心)|后台任务|工具目录|可用工具|open\s+|navigate\s+|browse\s+|extract\s+|screenshot|run\s+(code|script|test|command|node|python)|execute\s+|write\s+a?\s*(file|script)|edit\s+file|search\s+files|workspace|container|tool\s+catalog|available\s+tools|background\s+task|switch\s+to|go\s+to|play\s+|pause|resume|stop\s+music|next\s+song|volume|mute|dark\s+mode|light\s+mode|fly\s+to|remember\s+that|call\s+|message\s+)/i;

/** 实时资料类请求：命中 → 不走快速通道（要走执行引擎的查资料工具拿真实来源） */
const RESEARCH_LIKE_RE =
  /(最新|新闻|今天(几号|星期|天气|新闻|价格|多少钱|汇率|金价|油价|有什么)|现在.*(价格|多少钱|天气|几点|几号)|官网|调研|查一下|查一查|帮我查|搜一下|帮我搜|搜索|上网|打开浏览器|浏览器|看看这个链接|这个链接|在哪里打开|在哪打开|你查|查查|搜搜|search\s+the\s+web|web\s+search|latest\s+|look\s+up|find\s+sources|cite\s+sources|https?:\/\/)/i;

/**
 * 实时公开数据类请求（2026-12-03 快道放宽时补的收紧项）：OSIRIS 三工具（航班/地震/新闻直播）
 * 与后续公开数据工具（卫星/摄像头/冲突区/礼拜时间/快递/机票/附近查）都必须进引擎真查，
 * 旧正则认不出「安曼上空有哪些飞机」这类裸问，会误放进快道让模型凭空答。命中 → 不走快速通道。
 * 这一项与放宽无关、恒生效（只收紧不放宽），不受 ONE_AI_FASTLANE_WIDEN 开关影响。
 */
const LIVE_DATA_RE =
  /(飞机|航班|地震|直播|卫星|空间站|摄像头|冲突区|冲突|礼拜时间|快递|机票|金价|汇率|换算|空气质量|日落|日出|油价|比特币|以太坊|加密货币|火灾|火点|经文|古兰经|变位|词源|菜谱|地磁暴|太空天气|漏洞|制裁|路线|怎么走|卫星图|股价|股票|电影排片|排片|酒店|附近(有|哪里|哪儿|的)?(清真寺|药店|医院|充电桩|加油站|超市|餐厅|咖啡馆|银行)|flight|earthquake|satellite|livestream|live\s*stream)/i;

/**
 * 生成类「任务」措辞（2026-12-03 快道放宽）：intentAnalyzer 把带「帮我/给我」的句子一律判
 * task_control 并被快道排除，但「给我讲讲伊斯兰教的历史」「帮我写个作文」这类纯生成、
 * 无需调工具的句子进引擎只会多绕一轮决策。命中生成类措辞且其余守卫全过 → 可走快道。
 */
const GENERATIVE_TASK_RE =
  /(讲讲|讲一讲|介绍一下|解释一下|说说|聊聊|写一首|写个|写一篇|写段|编个|编一|续写|改写|润色|翻译一下|总结一下|概括一下|列举|举个例子|举例)/;

/** 深度复杂度下仍可走快道的意图种类（2026-12-03 放宽）：纯讨论/续聊/玩笑/情绪类不因长度被误判深度 */
const DEEP_OK_KINDS = new Set<DialogueIntentKind>([
  'brainstorm_or_discussion',
  'follow_up_continuation',
  'humor_or_banter',
  'emotional_vent',
  'disagreement_or_correction',
]);

/** 快速通道的意图白名单之外的意图种类（深度分析/任务控制/记忆管理不走快速通道） */
const NON_FASTLANE_KINDS = new Set<DialogueIntentKind>([
  'deep_analysis_request',
  'task_control',
  'memory_management',
]);

export interface PlainChatFastLaneInput {
  prompt: string;
  intentKind?: DialogueIntentKind | string;
  complexity?: 'simple' | 'medium' | 'deep' | string;
}

/** 明确表示「接着做刚才那个任务」的短句：有未完成任务时这类话必须回引擎续跑，不能走快道只动嘴 */
const TASK_CONTINUATION_RE =
  /^(继续|接着|然后呢|做完了吗|做完没|好了吗|好了没|接着做|继续做|往下做|做下去|continue|go on|keep going)[。！？!?.\s]*$/i;
const TASK_CONTINUATION_PHRASE_RE =
  /(接着做|继续做|往下做|把.{0,10}做完|做完.{0,6}(了吗|没)|刚才那个.{0,8}(继续|接着|做完))/;

export function looksLikeTaskContinuation(prompt: string): boolean {
  const p = String(prompt || '').trim();
  if (!p) return false;
  if (TASK_CONTINUATION_RE.test(p)) return true;
  if (p.length <= 40 && TASK_CONTINUATION_PHRASE_RE.test(p)) return true;
  return false;
}

/**
 * 未完成任务是否应挡住快道（2026-12-03 打字慢根治）。
 * 旧口径：只要有可续跑任务（running/paused/failed/waiting_confirm/pending），所有消息
 * 一律进引擎——任务一旦 paused/failed，前端每轮都带着同一个 taskId，用户之后每一句
 * 普通聊天都被引擎当续跑吞掉（实测同句重播、长时间无回复），用户感知为「打字不会回」。
 * 新口径：只有「等用户确认」（waiting_confirm）或用户明确说继续时才挡；其余纯聊天照走
 * 快道，任务本体保留可续跑（任务摘要仍注入提示词）。开关 ONE_AI_FASTLANE_RESUMABLE_OK=0
 * 回滚旧口径。
 */
export function taskBlocksFastLane(
  task: { status?: string } | null | undefined,
  prompt: string
): boolean {
  if (!task) return false;
  if (!isOneAiSwitchOn('ONE_AI_FASTLANE_RESUMABLE_OK')) return true;
  if (task.status === 'waiting_confirm') return true;
  return looksLikeTaskContinuation(prompt);
}

/**
 * 是否纯对话快速通道。保守判定：长度、复杂度、意图种类、动作/资料模式任一不合 → false。
 * 调用方还需叠加各自的硬条件（无附件、无续跑任务、无确定性工具命中、无预取资料上下文等）。
 */
export function isPlainConversationalTurn(input: PlainChatFastLaneInput): boolean {
  const prompt = String(input.prompt || '').trim();
  if (!prompt) return false;
  // 长输入多半是复杂任务/粘贴材料，走引擎更稳
  if (prompt.length > 400) return false;
  // 快道放宽总开关（2026-12-03 Boss 反馈「语音秒回，打字回得很慢」）：
  // env ONE_AI_FASTLANE_WIDEN=0 时行为与放宽前完全一致（仅保留 LIVE_DATA 收紧项）。
  const widen = isOneAiSwitchOn('ONE_AI_FASTLANE_WIDEN');
  const kind = input.intentKind as DialogueIntentKind | undefined;
  if (input.complexity === 'deep') {
    // 放宽③：讨论/续聊/玩笑/情绪类句子常因长度或会话话题被标 deep，其实仍是纯对话；
    // 200 字以内且意图种类在白名单 → 不因 deep 挡快道。deep_analysis_request 不在此列。
    if (!widen || !kind || !DEEP_OK_KINDS.has(kind) || prompt.length > 200) return false;
  }
  if (kind && NON_FASTLANE_KINDS.has(kind)) {
    // 放宽②：task_control 里纯生成措辞（讲讲/介绍一下/写个作文/翻译一下…）无需调工具，
    // 其余守卫（动作/资料/事实门）在下方照常执行，命中任一仍回引擎。
    const generativeTask = widen && kind === 'task_control' && GENERATIVE_TASK_RE.test(prompt);
    if (!generativeTask) return false;
  }
  if (ACTION_LIKE_RE.test(prompt)) return false;
  // 实时公开数据（航班/地震/直播/卫星/摄像头/冲突区/礼拜时间/快递/机票/附近查）恒收紧：
  // 必须进引擎真查，任何开关状态下都不进快道。
  if (LIVE_DATA_RE.test(prompt)) return false;
  // 事实门（2026-12-01 驯服）：事实类问句（天气/价格/新闻/书库内容/用户数据/网页内容，
  // 含「安曼天气」「比特币多少钱」这类无动作词的裸问）一律不走快道——必须进引擎
  // 调工具真查，查完才开口。日期时间有注入时钟背书、记忆回忆有记忆注入，不在此列。
  const factCategory = classifyFactPrompt(prompt);
  if (factCategory && TOOL_REQUIRED_CATEGORIES.has(factCategory)) return false;
  if (RESEARCH_LIKE_RE.test(prompt)) {
    // 放宽①：纯日期时间问句（今天几号/星期几/现在几点）有提示词注入的真实时钟背书，
    // 旧 RESEARCH 正则把「今天几号」也挡去引擎白绕一圈。仅当事实门分类为 datetime
    // （说明没有天气/价格/新闻等其他实时诉求）时放行，其余实时资料仍回引擎。
    if (!widen || factCategory !== 'datetime') return false;
  }
  return true;
}

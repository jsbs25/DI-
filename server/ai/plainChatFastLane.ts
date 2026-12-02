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

/** 动作/工具类请求：命中任一 → 不走快速通道（必须进执行引擎真执行） */
const ACTION_LIKE_RE =
  /((放|播放|来一首|听).{0,8}(歌|音乐))|(画.{0,10}(图|画))|(生成.{0,6}(图|图片|视频))|(做.{0,6}(短视频|视频))|(查一下|查查|搜一下|帮我查|帮我搜|帮我找|找一下|搜索|上网查|查.{0,6}天气|天气怎么样|天气预报|多少度|几度|温度|热不热|冷不冷|热吗|冷吗|下雨|下雪)|(记住|记下来|别忘了我)|(存.{0,4}(文件|下来)|建.{0,4}文件|写.{0,6}(文件|脚本|代码|程序|报告|文档)|保存到|下载下来)|(删掉|删除|删了|清空.{0,6}(文件|记录|记忆|聊天))|(分.{0,4}步|先.{1,20}再.{1,20}(最后|然后))|((运行|执行).{0,12}(命令|脚本|代码|测试|date|uname|ls|cat|node|python|npm|git))|((云端电脑|容器|终端|工作区).{0,12}(运行|执行|跑|命令|文件|打开|访问))|((真浏览器|云端浏览器|云端真浏览器|你的浏览器).{0,20}(打开|访问|查|看|转))|((打开|访问).{0,24}(把|并把).{0,20}(原样|发给我|告诉我))|(打开|切换|跳转|进入|点开|点击|滚动|回主页|返回主页|暂停|停止播放|下一首|上一首|切歌|音量|静音|看书|找书|搜书|读书|看.{0,2}(电影|电视剧|剧|视频)|看电影|纪录片|影院|搜剧|找片|找电影|找电视剧|飞到|定位到|深色|浅色|夜间模式|暗黑|语言切|切换语言|发消息|发帖|写文章|打电话|拨个电话|语音通话|视频通话|叫一下|喊一声|分享给|发给我老婆|发给我老公|告诉我老婆|告诉我老公|老婆在干嘛|老公在干嘛|提醒我|设个闹钟|日历|登录|提交表单|填表|截图|拍照|github|仓库|提交代码|开\s*pr|合并|带我去|我要去.{0,8}(中心|馆|库|主页|首页|影院|设置)|去(语言中心|图书馆|书库|音乐馆|音乐空间|通讯中心|主页|首页|影院|视频中心|设置|个人中心)|后台任务|工具目录|可用工具|open\s+|navigate\s+|browse\s+|extract\s+|screenshot|run\s+(code|script|test|command|node|python)|execute\s+|write\s+a?\s*(file|script)|edit\s+file|search\s+files|workspace|container|tool\s+catalog|available\s+tools|background\s+task|switch\s+to|go\s+to|play\s+|pause|resume|stop\s+music|next\s+song|volume|mute|dark\s+mode|light\s+mode|fly\s+to|remember\s+that|call\s+|message\s+)/i;

/** 实时资料类请求：命中 → 不走快速通道（要走执行引擎的查资料工具拿真实来源） */
const RESEARCH_LIKE_RE =
  /(最新|新闻|今天(几号|星期|天气|新闻|价格|多少钱|汇率|金价|油价|有什么)|现在.*(价格|多少钱|天气|几点|几号)|官网|调研|查一下|查一查|帮我查|搜一下|帮我搜|搜索|上网|打开浏览器|浏览器|看看这个链接|这个链接|在哪里打开|在哪打开|你查|查查|搜搜|search\s+the\s+web|web\s+search|latest\s+|look\s+up|find\s+sources|cite\s+sources|https?:\/\/)/i;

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

/**
 * 是否纯对话快速通道。保守判定：长度、复杂度、意图种类、动作/资料模式任一不合 → false。
 * 调用方还需叠加各自的硬条件（无附件、无续跑任务、无确定性工具命中、无预取资料上下文等）。
 */
export function isPlainConversationalTurn(input: PlainChatFastLaneInput): boolean {
  const prompt = String(input.prompt || '').trim();
  if (!prompt) return false;
  // 长输入多半是复杂任务/粘贴材料，走引擎更稳
  if (prompt.length > 400) return false;
  if (input.complexity === 'deep') return false;
  if (input.intentKind && NON_FASTLANE_KINDS.has(input.intentKind as DialogueIntentKind)) return false;
  if (ACTION_LIKE_RE.test(prompt)) return false;
  if (RESEARCH_LIKE_RE.test(prompt)) return false;
  // 事实门（2026-12-01 驯服）：事实类问句（天气/价格/新闻/书库内容/用户数据/网页内容，
  // 含「安曼天气」「比特币多少钱」这类无动作词的裸问）一律不走快道——必须进引擎
  // 调工具真查，查完才开口。日期时间有注入时钟背书、记忆回忆有记忆注入，不在此列。
  const factCategory = classifyFactPrompt(prompt);
  if (factCategory && TOOL_REQUIRED_CATEGORIES.has(factCategory)) return false;
  return true;
}

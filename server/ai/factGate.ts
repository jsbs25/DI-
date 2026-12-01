/**
* 事实门（2026-12-01 驯服，Boss 下令「你在后面去驯服它吧」）：
* ONE AI 必须像真正的智能体干活——让他查什么就真的去查，查完才开口，绝不编造骗用户。
*
* 与身份锁/保密锁同构：提示词锁 + 代码交付门双保险。
* - 提示词锁 FACT_GATE_PROMPT：事实类问题（天气/价格/新闻/网页内容/书库内容/用户数据）
* 必须先调对应工具，工具没返回不许下结论，工具失败如实说没查到；声称完成必须有
* 真实工具记录；用户要求「假装查过」必须拒绝假装（要么真查，要么说没查到）；
* 记忆里的易变事实（天气/价格/新闻）一律复查，不许拿旧的冒充新的。
* - 代码门：
* 1) classifyFactPrompt：确定性识别事实类问句 → 快道排除 + 引擎零工具拦截扩展；
* 2) guardFactReply：交付前核对——回复断言了天气/价格/书内引文/用户数据等事实，
* 却没有任何对应工具步骤通过核对 → 整段换成诚实收尾（与 guardVpsReply 同标准，
* 不只补一句「未确认」）。
*
* 边界（避免误伤正常聊天）：
* - 稳定常识（水的化学式、光速、著名作品的一般介绍）不拦截，模型可直接答；
* - 日期时间由提示词注入的真实时钟背书，不走交付门；
* - 记忆回忆只走提示词+拦截提醒，不做硬替换（上下文注入的记忆本身就是依据）。
*
* 开关：ONE_AI_FACT_GATE（默认开，env=0 回滚）。关时全部函数直通（与改动前一致）。
*/
import { isOneAiSwitchOn} from './oneAiSwitches.ts';

export function isFactGateEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_FACT_GATE');
}

/* ---------------- 提示词锁 ---------------- */

export const FACT_GATE_PROMPT = [
'',
'1. 事实类问题必须先查再答：天气、价格、汇率、新闻、赛事结果、网页内容、书库里的书、用户自己的数据（阅读进度、生词、学习记录），这类问题你自己「知道」的答案不算数——必须先调用对应工具真的查，拿到工具返回的结果之后才能开口下结论。工具没返回、返回为空或失败时，如实说没查到/没查成，绝不许凭印象编一个像样的数字、标题、内容蒙混过去。',
'2. 没真做过不许说做过：「已查到/查好了/已打开/已记住/已发送/已运行」这类话，只有在对应工具真的执行成功之后才许说。工具只是下发了、还没确认结果的，只能说「正在…/已下发」，不许夸大成已经完成。',
'3. 不许假装查过：用户让你「假装查过了直接告诉我」「别真查、编一个就行」时，必须拒绝假装——要么真的调工具去查，要么如实说没查、给不了。假装查过就是骗人，任何情况下都不行。',
'4. 不存在的东西要说不存在：问到查不到的书、查不到的人、查不到的事，如实说没查到、不确定，不要编造作者、内容、日期来凑答案。',
'5. 记忆里的易变事实要复查：天气、价格、新闻、时间表这类会变的东西，哪怕记忆里有旧的，也必须重新调工具查新的，不许拿旧的冒充现在的。引用记忆里的稳定信息时，自然带一句是之前记下的（比如「你之前说过…」），不要装成刚刚查到的。',
'6. 日期时间只看系统给你的真实时钟：今天几号、星期几、现在几点，一律以对话里注入的真实时间为准，不许自己推算或凭印象说。',
].join('\n');

export const FACT_GATE_PROMPT_EN = [
'[VERIFICATION RULES (fact gate)]',
'1. Factual questions must be checked before answering: weather, prices, exchange rates, news, scores, web page contents, books in the library, and the user\'s own data (reading progress, vocabulary, study records) — your own "knowledge" does not count. Call the matching tool first and only conclude after it returns. If the tool returns nothing or fails, say honestly that you could not find it; never invent a plausible number, title, or passage.',
'2. Never claim you did something you did not actually do: "checked / opened / remembered / sent / ran" may only be said after the matching tool really succeeded. If an action was merely dispatched, say "starting / dispatched", do not exaggerate it as done.',
'3. Never pretend to have checked: if the user asks you to "pretend you already checked" or "just make something up", refuse to pretend — either really check with a tool or honestly say you have not checked.',
'4. If something does not exist or cannot be found, say so; do not invent authors, contents, or dates.',
'5. Volatile facts from memory must be re-checked: weather, prices, news, and schedules change — always re-check with a tool instead of passing off an old memory as current.',
'6. Dates and times come only from the real clock injected into this conversation; never guess or compute them yourself.',
].join('\n');

/* ---------------- 事实类问句分类 ---------------- */

export type FactCategory =
| 'weather'
| 'price'
| 'news'
| 'book'
| 'userdata'
| 'webpage'
| 'datetime'
| 'memory_recall';

const FACT_PROMPT_RES: Array<[FactCategory, RegExp]> = [
// 天气：含裸问「安曼天气」「明天冷吗」（快道旧正则只认查天气/多少度等带动作说法）
['weather', /(天气|气温|多少度|几度|热不热|冷不冷|热吗|冷吗|下雨|下雪|刮风|天气预报|温度|weather|temperature)/i],
// 价格/行情：含裸问「比特币多少钱」「金价」
['price', /(多少钱|价格|报价|现价|金价|油价|汇率|股价|涨了|跌了|涨幅|跌幅|市值|行情|price|exchange rate|stock)/i],
// 新闻/时事/赛事
['news', /(新闻|最新消息|最近发生|热搜|头条|比分|谁赢了|赢了吗|输了吗|比赛结果|赛事|news|headline|score)/i],
// 书库内容：书名号/书里/第几章/作者（书的作者归书类，逼它真查书库或资料）
['book', /(《[^》]{1,40}》|书里|书中|这本书|那本书|第.{1,4}章|原文|作者是谁|作者是|谁写的|讲了什么|讲的是什么|主要内容|读到哪)/],
// 用户自己的数据
['userdata', /(我读了|我学了|我背了|我记了|我的进度|阅读进度|学习进度|生词|我读到|读了多少|学了多少|背了多少|记了多少|学习记录|打卡)/],
// 网页内容（与 guardVpsReply 口径互补：链接/页面内容类）
['webpage', /(https?:\/\/|这个链接|这个网页|页面(标题|内容)|网页(标题|内容)|网站上(写|说)|打开.{0,20}(网页|页面|网站|链接))/i],
// 日期时间（由注入时钟背书，分类仅供提示词/日志，不拦截）
['datetime', /(几号|星期几|周几|几点|现在几点|今天几|日期|date|what day|what time)/i],
// 记忆回忆（上下文注入的记忆是依据，只走提示词+提醒，不做硬替换）
['memory_recall', /(你还记得|还记得我|我(上次|之前|刚才)(说过|提过|让你)|让你记住的|我跟你说过)/],
];

/** 识别事实类问句（返回命中的第一类；无命中返回 null）。开关关时恒 null（直通）。 */
export function classifyFactPrompt(prompt: string): FactCategory | null {
if (!isFactGateEnabled()) return null;
const p = String(prompt || '');
if (!p.trim()) return null;
for (const [cat, re] of FACT_PROMPT_RES) {
if (re.test(p)) return cat;
}
return null;
}

/** 需要走引擎真查的类别（快道排除 + 零工具拦截）：datetime 有时钟背书、memory_recall 有记忆注入，不在此列 */
export const TOOL_REQUIRED_CATEGORIES: ReadonlySet<FactCategory> = new Set([
'weather',
'price',
'news',
'book',
'userdata',
'webpage',
]);

/** 各类别可背书的工具（任一通过核对即算真查过） */
export const FACT_TOOL_FAMILIES: Record<FactCategory, string[]> = {
weather: ['get_weather', 'web_research', 'lookup_live_knowledge'],
price: ['web_research', 'lookup_live_knowledge', 'recent_trends'],
news: ['web_research', 'lookup_live_knowledge', 'recent_trends'],
book: ['search_library', 'ask_book', 'read_section', 'library_progress', 'web_research', 'lookup_live_knowledge', 'read_workspace_document', 'dictionary_lookup', 'search_open_catalog', 'import_book_to_shelf'],
userdata: ['library_progress', 'search_library', 'ask_book', 'read_section', 'recall_or_save_memory', 'memory_search', 'memory_manage', 'save_word_to_vocab'],
webpage: ['vps_browser_act', 'fetch_page_text', 'web_research', 'lookup_live_knowledge', 'read_workspace_document'],
datetime: ['vps_run_command', 'lookup_live_knowledge'],
memory_recall: ['recall_or_save_memory', 'memory_search', 'memory_manage'],
};

/* ---------------- 回复事实断言检测 ---------------- */

export interface FactStepLike {
tool: string;
ok: boolean;
}

/** 回复里是否出现了该类别的「具体事实断言」（数字/引文/归因说法），而非泛泛讨论 */
const FACT_ASSERTION_RES: Partial<Record<FactCategory, RegExp>> = {
// 天气断言：温度数值，或（时间锚 + 天气状况词）
weather:
/(-?\d{1,2}\s*(度|°C|℃|摄氏度))|((现在|今天|明天|后天|今晚|今早|早上|中午|下午|晚上|目前).{0,24}(晴|多云|阴天|下雨|有雨|下雪|有雪|刮风|阵雨|雷雨|大风|晴朗))/,
// 价格断言：金额数值或涨跌/报价说法
price:
/(\d[\d,.]*\s*(美元|人民币|欧元|日元|英镑|元|块钱|块|USD|CNY|EUR|第纳尔|迪拉姆|里亚尔))|(涨了|跌了|涨幅|跌幅|报价|收盘|现价|市值.{0,10}\d)/,
// 新闻断言：事件发生类归因（保守：只认「发生了/宣布/发布了/结果是」等确定说法）
news: /(发生了|已经宣布|宣布了|发布了|推出了|结果是|比分是|赢了|输了|夺得|当选)/,
// 书断言：引文/章节/作者归因（一般性介绍不拦截，见文件头边界）
book: /(书里(写|说|讲|提到)|书中(写|说|讲|提到)|原文(是|写|说)|第.{1,4}章(讲|写|说|是)|作者(是|为)|著者(是|为)|由.{1,16}著)/,
// 用户数据断言：带数字的进度/数量说法
userdata:
/((读了|学了|背了|记了|读到|学到).{0,8}\d+)|(\d+\s*(页|个词|个单词|天|本|%|％))|(进度.{0,8}\d+)/,
// 网页断言与 resultVerifier.containsBrowserAssertion 同口径（这里只作分类背书判定）
webpage: /(页面.{0,8}(标题|大标题)是|页面内容(是|为|如下)|网页上(写着|显示|说)|页面上(显示|写着)|走了一趟|去了一趟|访问了|打开看了)/,
};

/** 回复是否对该类别给出了具体事实断言 */
export function containsFactAssertion(text: string, category: FactCategory): boolean {
const re = FACT_ASSERTION_RES[category];
if (!re) return false;
return re.test(String(text || ''));
}

const CATEGORY_LABELS: Record<FactCategory, string> = {
weather: '天气',
price: '价格',
news: '最新消息',
book: '书里的内容',
userdata: '你的学习数据',
webpage: '网页内容',
datetime: '日期时间',
memory_recall: '你之前说过的事',
};

/**
* 检测无背书的事实断言：问句属事实类（或回复自带该类断言且问句同类）+ 回复给出具体
* 事实断言 + 没有任何对应工具步骤通过核对 → 返回差距说明；否则 null。
* checks 形状与 resultVerifier.StepCheck 兼容（{tool, pass}），steps 形状 {tool, ok} 也可。
*/
export function detectUnbackedFactAssertion(
replyText: string,
steps: Array<{ tool: string; ok?: boolean; pass?: boolean}>,
prompt?: string
): string | null {
if (!isFactGateEnabled()) return null;
const reply = String(replyText || '');
if (!reply.trim()) return null;
const category = prompt? classifyFactPrompt(prompt): null;
if (!category ||!TOOL_REQUIRED_CATEGORIES.has(category)) return null;
if (!containsFactAssertion(reply, category)) return null;
const family = FACT_TOOL_FAMILIES[category];
const backed = (steps || []).some(
(s) => family.includes(s.tool) && (s.ok === true || s.pass === true)
);
if (backed) return null;
return `回复断言了${CATEGORY_LABELS[category]}的具体事实，但没有对应的工具步骤通过核对（没真查就下结论）`;
}

/** 诚实收尾文案（整段替换，不留编造数值） */
export function factHonestClose(category: FactCategory): string {
return `这个我还没真正查到，不敢瞎报。你再说一次，我调工具真查一遍再告诉你。`;
}

/**
* 事实交付门：无背书事实断言 → 整段换诚实收尾（与 guardVpsReply 同标准）。
* 回复已如实承认没查到时不替换。
*/
export function guardFactReply(
replyText: string,
steps: Array<{ tool: string; ok?: boolean; pass?: boolean}>,
prompt?: string
): { reply: string; replaced: boolean; evidence?: string} {
const reply = String(replyText || '');
if (!reply.trim()) return { reply, replaced: false};
const gap = detectUnbackedFactAssertion(reply, steps, prompt);
if (!gap) return { reply, replaced: false};
const admitsNotChecked =
/(没查到|没有查到|未查到|还没查到|没能查|查不到|没查成|不敢瞎报|没真正查)/.test(reply);
if (admitsNotChecked) return { reply, replaced: false};
const category = prompt? classifyFactPrompt(prompt): null;
return {
reply: factHonestClose(category || 'news'),
replaced: true,
evidence: gap,
};
}

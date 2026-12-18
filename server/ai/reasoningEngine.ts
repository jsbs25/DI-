/**
* ONE 自主智能体执行核心 · 里程碑② 推理引擎（ReasoningEngine）
*
* 决策轮次封装：拼决策上下文（目标/计划/已执行步摘要/可用工具）、
* 调 oneAiRouter.executeUnifiedTurn（带 tools）、解析文本或 toolCall、
* 参数 schema 预校验、工具结果截断（单步上限 4000 字）与步骤摘要压缩。
*
* 开关与里程碑①一致：环境变量 === '1' 才开，默认关。
* - ONE_AI_TEXT_TOOLS：文字侧执行引擎（含本推理引擎）
* - ONE_AI_PLANNER：深度任务显式规划（taskPlanner.ts）
*
* 工具调用双通道：优先模型原生 function calling（router 透传 toolCalls）；
* 原生不支持的免费模型可输出文本协议 [[TOOL:{...}]]，本引擎解析兜底。
* 定版不动：ONE AI 自称、免费额度（路由层付费硬过滤）、自问自答防护均不触碰。
*/
import { oneAiRouter, type RouteAttemptEvent} from '../oneAi/router.ts';
import type { UnifiedMessage, UnifiedToolSpec, UserTier} from '../oneAi/types.ts';
import type { AIConversationMessage} from '../aiConversation.ts';
import {
getToolDef,
probeToolAvailability,
validateToolArgs,
type ToolDef,
} from './toolRegistry.ts';
import { isFixedMember} from '../partnerPresence.ts';
import { isOneAiSwitchOn} from './oneAiSwitches.ts';
import { FACT_GATE_PROMPT} from './factGate.ts';
import { isLibraryIntelEnabled} from '../libraryIntel/db.ts';
import { LIBRARY_INTEL_TOOL_NAMES} from '../libraryIntel/tools.ts';
import { isLanguageIntelEnabled } from '../languageIntel/db.ts';
import { LANGUAGE_INTEL_TOOL_NAMES } from '../languageIntel/tools.ts';
import { LIVE_MEDIA_TOOL_NAMES, isLiveMediaEnabled } from './liveMedia.ts';
import {
  markerActionToAgentToolCall,
  parseActionMarkers,
  stripInternalMarkers,
} from './internalMarkers.ts';
import { sanitizeToolResultForModel } from '../agentSecurity/sentinel.ts';

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。开 → /api/ai/chat 与 companion-turn 走执行引擎；关 → 现有链路一行不改。 */
export function isTextToolsEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_TEXT_TOOLS');
}

/** 开关：2026-11-28 起默认开，环境变量 =0 可关。开 → 深度任务先显式规划；关 → 全部隐式规划（边想边做）。 */
export function isPlannerEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_PLANNER');
}

/** 多步循环步数上限：默认 6，环境变量可调（1..12）。 */
export function getAgentMaxSteps(): number {
const raw = Number(process.env.ONE_AI_AGENT_MAX_STEPS || '');
if (Number.isFinite(raw) && raw >= 1) return Math.min(12, Math.floor(raw));
return 6;
}

/** 单任务总时限：默认 90 秒，环境变量可调（10s..300s）。 */
export function getAgentDeadlineMs(): number {
const raw = Number(process.env.ONE_AI_AGENT_DEADLINE_MS || '');
if (Number.isFinite(raw) && raw >= 10_000) return Math.min(300_000, Math.floor(raw));
return 90_000;
}

/** 里程碑⑤ 新增工具名（仅 ONE_AI_TEACHER_DISTILL 开启时出现在文字侧清单，默认关） */
export const TEACHER_DISTILL_TOOL_NAMES: string[] = ['github_read', 'workspace_files', 'memory_search'];
/** GitHub 写入工具名（仅 ONE_GITHUB_WRITE 开启时出现在文字侧清单，默认开） */
export const GITHUB_WRITE_TOOL_NAMES: string[] = ['github_write'];
// VPS 远程容器工具（随 ONE_AGENT_WORKSPACE 开关出现，默认开）
export const VPS_TOOL_NAMES: string[] = ['vps_net_diag', 'vps_browser_act', 'vps_run_command'];

/** 工具中心补齐工具名（仅 ONE_AI_TOOLBOX 开启时出现在文字侧清单，默认关） */
export const TOOLBOX_TOOL_NAMES: string[] = ['generate_image_file', 'set_companion_avatar', 'set_reminder', 'download_file'];

/** 开源技能接入工具名（2026-12-01；仅 ONE_AI_OSS_TOOLS 开启时出现在文字侧清单，默认开） */
export const OSS_TOOL_NAMES: string[] = ['recent_trends', 'fetch_page_text', 'read_workspace_document'];

/** 站内工具接入工具名（2026-12-01；仅 ONE_AI_SITE_TOOLS 开启时出现在文字侧清单，默认开） */
export const SITE_TOOL_NAMES: string[] = [
  'dictionary_lookup', 'translate_text', 'search_open_catalog',
  'import_book_to_shelf', 'save_word_to_vocab', 'search_music',
  'get_learning_loop_status', 'generate_review_papers',
  'send_library_word_to_language', 'configure_review_schedule',
];

/** OSIRIS 风格公开数据三工具名（2026-12-03；仅 ONE_AI_OSIRIS_TOOLS 开启时出现在文字侧清单，默认开） */
export const OSIRIS_TOOL_NAMES: string[] = ['flight_lookup', 'earthquake_lookup', 'news_live'];

/** OSIRIS 第二批九工具名（2026-12-03；每工具一个开关，listTextAgentTools 按开关过滤） */
export const OSIRIS2_TOOL_NAMES: string[] = [
  'weather_radar', 'public_camera', 'satellite_pass', 'conflict_map', 'transit_arrivals',
  'prayer_times', 'parcel_lookup', 'nearby_places', 'flight_price',
];

const OSIRIS2_TOOL_SWITCH: Record<string, string> = {
  weather_radar: 'ONE_AI_WEATHER_RADAR',
  public_camera: 'ONE_AI_PUBLIC_CAMERA',
  satellite_pass: 'ONE_AI_SATELLITE_PASS',
  conflict_map: 'ONE_AI_CONFLICT_MAP',
  transit_arrivals: 'ONE_AI_TRANSIT_ARRIVALS',
  prayer_times: 'ONE_AI_PRAYER_TIMES',
  parcel_lookup: 'ONE_AI_PARCEL_LOOKUP',
  nearby_places: 'ONE_AI_NEARBY_PLACES',
  flight_price: 'ONE_AI_FLIGHT_PRICE',
};

/** 公开数据第三批 22 工具名（2026-12-03；每工具一个开关，listTextAgentTools 按开关过滤） */
export const OSIRIS3_TOOL_NAMES: string[] = [
  'quran_lookup', 'fx_convert', 'gold_price', 'air_quality', 'sun_times', 'world_clock',
  'unit_convert', 'arabic_conjugation', 'etymology_lookup', 'recipe_lookup', 'space_weather',
  'crypto_price', 'vuln_intel', 'sanctions_lookup', 'fire_hotspots', 'cinema_listings',
  'hotel_search', 'jordan_fuel_price', 'stock_quote', 'route_planner', 'satellite_view',
  'map_explorer',
];

const OSIRIS3_TOOL_SWITCH: Record<string, string> = {
  quran_lookup: 'ONE_AI_QURAN_LOOKUP',
  fx_convert: 'ONE_AI_FX_CONVERT',
  gold_price: 'ONE_AI_GOLD_PRICE',
  air_quality: 'ONE_AI_AIR_QUALITY',
  sun_times: 'ONE_AI_SUN_TIMES',
  world_clock: 'ONE_AI_WORLD_CLOCK',
  unit_convert: 'ONE_AI_UNIT_CONVERT',
  arabic_conjugation: 'ONE_AI_ARABIC_CONJUGATION',
  etymology_lookup: 'ONE_AI_ETYMOLOGY',
  recipe_lookup: 'ONE_AI_RECIPE',
  space_weather: 'ONE_AI_SPACE_WEATHER',
  crypto_price: 'ONE_AI_CRYPTO_PRICE',
  vuln_intel: 'ONE_AI_VULN_INTEL',
  sanctions_lookup: 'ONE_AI_SANCTIONS_LOOKUP',
  fire_hotspots: 'ONE_AI_FIRE_HOTSPOTS',
  cinema_listings: 'ONE_AI_CINEMA_LISTINGS',
  hotel_search: 'ONE_AI_HOTEL_SEARCH',
  jordan_fuel_price: 'ONE_AI_JORDAN_FUEL_PRICE',
  stock_quote: 'ONE_AI_STOCK_QUOTE',
  route_planner: 'ONE_AI_ROUTE_PLANNER',
  satellite_view: 'ONE_AI_SATELLITE_VIEW',
  map_explorer: 'ONE_AI_MAP_EXPLORER',
};

/** ONE AI CENTER 2.0 核心执行工具（持久化真浏览器、隔离工作区执行与项目管理、后台任务、工具目录） */
export const AGENT_V2_TOOL_NAMES: string[] = [
  'browser_session',
  'workspace_exec',
  'workspace_project',
  'background_task',
  'tool_catalog',
];

/** 开关：2026-11-28 起默认开，环境变量 =0 可关。开 → 工具中心补齐的四个工具进文字侧清单；关 → 清单与改动前一致。 */
export function isToolboxEnabled(): boolean {
return isOneAiSwitchOn('ONE_AI_TOOLBOX');
}

/** 文字侧智能体可用工具（名字以 toolRegistry 登记为准；语音专属的情绪/语言陪练工具不进文字侧） */
export const TEXT_AGENT_TOOL_NAMES: string[] = [
// 服务端真执行（handler 在 toolExecutor.ts）
'web_research',
'lookup_live_knowledge',
'get_weather',
'create_file',
'recall_or_save_memory',
'check_partner_activity',
'send_to_partner',
// ONE AI CENTER 2.0 统一运行时工具
...AGENT_V2_TOOL_NAMES,
// 里程碑⑤ 新增（开关默认关，listTextAgentTools 按开关过滤）
'github_read',
'workspace_files',
'memory_search',
// GitHub 写入（ONE_GITHUB_WRITE 开关控制，listTextAgentTools 按开关过滤）
'github_write',
// 工具中心补齐（ONE_AI_TOOLBOX 开关默认关，listTextAgentTools 按开关过滤）
'generate_image_file',
'set_companion_avatar',
'set_reminder',
'download_file',
// VPS 远程容器工具（ONE_AGENT_WORKSPACE 开关控制，listTextAgentTools 按开关过滤）
...VPS_TOOL_NAMES,
// 开源技能接入（ONE_AI_OSS_TOOLS 开关控制，listTextAgentTools 按开关过滤）
...OSS_TOOL_NAMES,
// 站内工具接入（ONE_AI_SITE_TOOLS 开关控制，listTextAgentTools 按开关过滤）
...SITE_TOOL_NAMES,
// OSIRIS 风格公开数据三工具（ONE_AI_OSIRIS_TOOLS 开关控制，listTextAgentTools 按开关过滤）
...OSIRIS_TOOL_NAMES,
// OSIRIS 第二批九工具（每工具一个开关，listTextAgentTools 按开关过滤）
...OSIRIS2_TOOL_NAMES,
// 公开数据第三批 22 工具（每工具一个开关，listTextAgentTools 按开关过滤）
...OSIRIS3_TOOL_NAMES,
// ONE LIBRARY INTELLIGENCE 图书馆工具（ONE_LIBRARY_INTEL 开关控制，listTextAgentTools 按开关过滤）
...LIBRARY_INTEL_TOOL_NAMES,
// ONE LANGUAGE INTELLIGENCE 语言工具（ONE_LANGUAGE_INTEL 开关控制，listTextAgentTools 按开关过滤）
...LANGUAGE_INTEL_TOOL_NAMES,
// Quiet live media playback stays internal to the AI Center conversation.
...LIVE_MEDIA_TOOL_NAMES,
// 客户端动作（下发前端执行）
'navigate_to_space',
'open_book_action',
'browser_and_search',
'open_browser',
'close_browser',
'control_browser',
'control_appearance',
'device_action',
'messaging_and_calls',
'respond_to_partner_share',
];

export function listTextAgentTools(memberNumber?: string | null, allowedTools?: string[] | null): ToolDef[] {
const fixed = isFixedMember(memberNumber || undefined);
// 里程碑⑤：新工具随 ONE_AI_TEACHER_DISTILL 开关出现（默认关，清单与改动前一致）
const distillOn = isOneAiSwitchOn('ONE_AI_TEACHER_DISTILL');
// GitHub 写入工具：随 ONE_GITHUB_WRITE 开关出现（默认开）
const githubWriteOn = isOneAiSwitchOn('ONE_GITHUB_WRITE');
// 工具中心补齐：随 ONE_AI_TOOLBOX 开关出现（默认关，清单与改动前一致）
const toolboxOn = isToolboxEnabled();
// ONE LIBRARY INTELLIGENCE：图书馆工具随 ONE_LIBRARY_INTEL 开关出现（关时清单与改动前一致）
const libraryIntelOn = isLibraryIntelEnabled();
// ONE LANGUAGE INTELLIGENCE：语言工具随 ONE_LANGUAGE_INTEL 开关出现（关时清单与改动前一致）
const languageIntelOn = isLanguageIntelEnabled();
const liveMediaOn = isLiveMediaEnabled();
// VPS 远程容器工具：随 ONE_AGENT_WORKSPACE 开关出现（默认开）
const vpsOn = isOneAiSwitchOn('ONE_AGENT_WORKSPACE');
// 开源技能接入：随 ONE_AI_OSS_TOOLS 开关出现（默认开）
const ossOn = isOneAiSwitchOn('ONE_AI_OSS_TOOLS');
// 站内工具接入：随 ONE_AI_SITE_TOOLS 开关出现（默认开）
const siteToolsOn = isOneAiSwitchOn('ONE_AI_SITE_TOOLS');
// OSIRIS 风格公开数据三工具：随 ONE_AI_OSIRIS_TOOLS 开关出现（默认开）
const osirisOn = isOneAiSwitchOn('ONE_AI_OSIRIS_TOOLS');
// 编排器角色工具子集（代码级硬过滤）：allowedTools 为数组时只保留名单内工具
// （空数组 = 不给任何工具）；undefined/null = 不限制（与改动前一致）。
const allowSet = Array.isArray(allowedTools) ? new Set(allowedTools) : null;
return TEXT_AGENT_TOOL_NAMES.map((n) => getToolDef(n))
.filter((d): d is ToolDef => Boolean(d && d.enabled))
.filter((d) =>!d.coupleOnly || fixed)
.filter((d) => distillOn || !TEACHER_DISTILL_TOOL_NAMES.includes(d.name))
.filter((d) => githubWriteOn || !GITHUB_WRITE_TOOL_NAMES.includes(d.name))
.filter((d) => toolboxOn || !TOOLBOX_TOOL_NAMES.includes(d.name))
.filter((d) => libraryIntelOn || !(LIBRARY_INTEL_TOOL_NAMES as readonly string[]).includes(d.name))
.filter((d) => languageIntelOn || !(LANGUAGE_INTEL_TOOL_NAMES as readonly string[]).includes(d.name))
.filter((d) => liveMediaOn || !(LIVE_MEDIA_TOOL_NAMES as readonly string[]).includes(d.name))
.filter((d) => vpsOn || !VPS_TOOL_NAMES.includes(d.name))
.filter((d) => ossOn || !OSS_TOOL_NAMES.includes(d.name))
.filter((d) => siteToolsOn || !SITE_TOOL_NAMES.includes(d.name))
.filter((d) => osirisOn || !OSIRIS_TOOL_NAMES.includes(d.name))
.filter((d) => !OSIRIS2_TOOL_SWITCH[d.name] || isOneAiSwitchOn(OSIRIS2_TOOL_SWITCH[d.name]))
.filter((d) => !OSIRIS3_TOOL_SWITCH[d.name] || isOneAiSwitchOn(OSIRIS3_TOOL_SWITCH[d.name]))
.filter((d) => !allowSet || allowSet.has(d.name))
.map((d) => {
  // 把浏览器/VPS/容器的真实运行状态直接交给模型，避免“注册了工具”被误判为“此刻可用”。
  const runtimeSensitive = new Set([
    'browser_session', 'workspace_exec', 'workspace_project',
    'vps_browser_act', 'vps_run_command', 'vps_net_diag',
  ]);
  if (!runtimeSensitive.has(d.name)) return d;
  const availability = probeToolAvailability(d);
  const stateText = availability.available
    ? `运行时状态：可用（后端：${availability.backend || 'server'}）。`
    : availability.status === 'degraded'
      ? `运行时状态：正在探测/暂时降级；${availability.reason}失败后不要重复调用。`
      : `运行时状态：当前不可用；${availability.reason}不要调用该工具或反复重试。`;
  return { ...d, description: `${d.description}\\n\\n[ONE 实时能力状态] ${stateText}` };
});
}

export function toUnifiedToolSpecs(defs: ToolDef[]): UnifiedToolSpec[] {
return defs.map((d) => ({
name: d.name,
description: d.description,
parameters: (d.paramsSchema || { type: 'object', properties: {}}) as Record<string, unknown>,
}));
}

export interface AgentToolCall {
id: string;
name: string;
args: Record<string, unknown>;
}

export interface InvalidToolCall {
name: string;
errors: string[];
}

export interface DecisionResult {
success: boolean;
/** 模型本轮文本（无工具调用时即最终答复；有工具调用时为附带说明，已剥离文本协议标记） */
text: string;
toolCalls: AgentToolCall[];
invalidCalls: InvalidToolCall[];
endpointId: string | null;
totalTokens: number;
errorMessage?: string;
}

const TOOL_RESULT_MAX_CHARS = 4000;

/** 历史单条上限（2026-11-30 token 降耗）：长粘贴文本每轮原样重发会膨胀输入，
 * 超限时保头保尾截断。 */
const HISTORY_MESSAGE_MAX_CHARS = 1500;

export function truncateHistoryContent(text: string, maxChars = HISTORY_MESSAGE_MAX_CHARS): string {
const t = String(text || '');
if (t.length <= maxChars) return t;
const head = Math.floor(maxChars * 2 / 3);
const tail = maxChars - head;
return `${t.slice(0, head)}…（中间省略，原文共 ${t.length} 字）…${t.slice(-tail)}`;
}

export function truncateToolResultText(text: string, maxChars = TOOL_RESULT_MAX_CHARS): string {
const t = String(text || '');
if (t.length <= maxChars) return t;
return `${t.slice(0, maxChars)}…（结果过长已截断，原文共 ${t.length} 字）`;
}

/** 把工具原始结果压成喂回模型的摘要（单步上限 4000 字，防上下文爆炸）。
优先抽取可读内容（正文摘录/答案/来源），不能只给 JSON 头——模型看不到实质内容会反复重试。 */
export function summarizeToolResultForModel(toolName: string, result: unknown): string {
if (typeof result === 'string') {
return truncateToolResultText(`工具 ${toolName} 的执行结果：${result}`);
}
const r = (result || {}) as Record<string, unknown>;
const parts: string[] = [`工具 ${toolName} 的执行结果（${r.ok === true ? '成功' : '未成功'}）：`];
if (typeof r.error === 'string' && r.error) parts.push(`错误：${r.error}`);
if (typeof r.answer === 'string' && r.answer.trim()) parts.push(`答案：${r.answer.trim()}`);
if (typeof r.summary === 'string' && r.summary.trim()) parts.push(r.summary.trim());
if (typeof r.pageText === 'string' && r.pageText.trim()) {
parts.push(`正文摘录：${r.pageText.trim().slice(0, 900)}`);
}
if (typeof r.title === 'string' && r.title.trim()) parts.push(`页面标题：${r.title.trim()}`);
if (typeof r.finalUrl === 'string' && r.finalUrl.trim()) parts.push(`最终网址：${r.finalUrl.trim()}`);
if (Array.isArray(r.results)) {
const items = r.results as Array<Record<string, unknown>>;
// 真浏览器动作结果（vps_browser_act）：extractText 的 text 是页面真实文本，必须喂回模型原样引用，
// 否则模型拿不到页面内容只能编造（2026-11-29 假 IP 事件根因之一）
const extractedTexts = items
.filter((h) => typeof h?.text === 'string' && String(h.text).trim())
.map((h) => String(h.text).trim().slice(0, 1500));
if (extractedTexts.length > 0) {
parts.push(`页面提取文本（真实内容，引用时必须原样）：\n${extractedTexts.join('\n---\n')}`);
}
// 图书馆检索结果（search_library）：quote 是书中原文引用，必须喂回模型，否则只剩一句「找到 N 段」
const libraryQuotes = items
.filter((h) => typeof h?.quote === 'string' && String(h.quote).trim())
.map((h) => `《${String(h.docTitle || '')}》${h.chapterTitle ? ` ${String(h.chapterTitle)}` : ''}${h.page ? ` p.${String(h.page)}` : ''}：「${String(h.quote).trim().slice(0, 300)}」`);
if (libraryQuotes.length > 0) {
parts.push(`书中原文引用：\n${libraryQuotes.slice(0, 4).join('\n')}`);
}
const failedActions = items.filter((h) => h?.ok === false && typeof h?.error === 'string');
if (failedActions.length > 0) {
parts.push(`失败的动作：${failedActions.map((h) => `${String(h.type || '动作')}（${String(h.error).slice(0, 120)}）`).join('；')}`);
}
const isSearchShape = items.some((h) => typeof h?.url === 'string' && h.url);
if (isSearchShape) {
if (items.length === 0) {
parts.push('搜索结果为空：没有搜到任何网页。');
} else {
const lines = items
.slice(0, 4)
.map((h, i) => `${i + 1}. ${String(h.title || '')} ${String(h.url || '')}${h.snippet ? ` — ${String(h.snippet).slice(0, 120)}` : ''}`);
parts.push(`来源列表：\n${lines.join('\n')}`);
}
} else if (items.length === 0) {
parts.push('搜索结果为空：没有搜到任何网页。');
}
}
if (Array.isArray(r.movies) && r.movies.length > 0) {
const lines = (r.movies as Array<Record<string, unknown>>)
.slice(0, 6)
.map((m, i) => `${i + 1}.《${String(m.title || '')}》(${String(m.year || '年份未知')})`);
parts.push(`影视结果：\n${lines.join('\n')}`);
}
if (typeof r.fileName === 'string' && r.fileName) parts.push(`文件已创建：${r.fileName}`);
if (typeof r.note === 'string' && r.note) parts.push(r.note);
// 文件正文（workspace_files read / github_read file）：模型看不到正文就会盲改/编造，必须喂回（截断保命）
if (typeof r.content === 'string' && r.content.trim()) {
parts.push(`文件正文（真实内容${r.truncated === true ? '，过长已截断' : ''}）：\n${r.content.trim().slice(0, 2000)}`);
}
// 云端命令真实输出（vps_run_command）：summary 已带截断版，这里再给足量原文供原样引用
if (typeof r.stdout === 'string' && r.stdout.trim()) {
parts.push(`命令 stdout（真实输出，引用必须原样）：\n${r.stdout.trim().slice(0, 1500)}`);
}
if (typeof r.stderr === 'string' && r.stderr.trim()) {
parts.push(`命令 stderr：${r.stderr.trim().slice(0, 400)}`);
}
if (typeof r.downloadUrl === 'string' && r.downloadUrl) parts.push(`下载链接：${r.downloadUrl}`);
// 图书馆章节原文（read_section）与学习卡片（make_study_cards）与引用出处（ask_book citations）
if (Array.isArray(r.sections) && r.sections.length > 0) {
const secs = (r.sections as Array<Record<string, unknown>>)
.map((s) => `${s.chapterTitle ? `【${String(s.chapterTitle)}】` : ''}${String(s.text || '').trim().slice(0, 600)}`)
.filter(Boolean);
if (secs.length > 0) parts.push(`章节原文：\n${secs.join('\n---\n').slice(0, 1800)}`);
}
if (Array.isArray(r.cards) && r.cards.length > 0) {
const cards = (r.cards as Array<Record<string, unknown>>)
.slice(0, 6)
.map((c, i) => `${i + 1}. ${String(c.front || '').slice(0, 120)} → ${String(c.back || '').slice(0, 160)}`);
parts.push(`学习卡片（共 ${String(r.cardCount ?? r.cards.length)} 张）：\n${cards.join('\n')}`);
}
if (Array.isArray(r.citations) && r.citations.length > 0) {
const cites = (r.citations as Array<Record<string, unknown>>)
.slice(0, 4)
.map((c) => `《${String(c.docTitle || '')}》${c.chapterTitle ? ` ${String(c.chapterTitle)}` : ''}${c.page ? ` p.${String(c.page)}` : ''}${c.quote ? `：「${String(c.quote).trim().slice(0, 200)}」` : ''}`);
parts.push(`引用出处：\n${cites.join('\n')}`);
}
// 语言工具结构化结果显式提取（第2批①）：写作批改/语法讲解/生词/任务别只剩兜底 JSON
if (r.scores && typeof r.scores === 'object') {
const sc = r.scores as Record<string, unknown>;
const dims = ['spelling', 'grammar', 'vocabulary', 'structure', 'naturalness']
.filter((k) => typeof sc[k] === 'number')
.map((k) => `${k} ${String(sc[k])}`)
.join('、');
parts.push(`写作评分：综合 ${String(sc.overall ?? '?')} 分${dims ? `（${dims}）` : ''}`);
}
if (Array.isArray(r.issues) && r.issues.length > 0) {
const lines = (r.issues as Array<Record<string, unknown>>)
.slice(0, 6)
.map((i, n) => `${n + 1}. 「${String(i.original || '').slice(0, 80)}」→「${String(i.corrected || '').slice(0, 80)}」${i.reasonZh ? `（${String(i.reasonZh).slice(0, 100)}）` : ''}`);
parts.push(`写作问题（共 ${r.issues.length} 处）：\n${lines.join('\n')}`);
}
if (typeof r.revisedText === 'string' && r.revisedText.trim()) {
parts.push(`修改后全文：${r.revisedText.trim().slice(0, 800)}`);
}
if (typeof r.overallAdviceZh === 'string' && r.overallAdviceZh.trim()) parts.push(`总评建议：${r.overallAdviceZh.trim().slice(0, 300)}`);
if (typeof r.explanationZh === 'string' && r.explanationZh.trim()) {
parts.push(`语法讲解：${r.explanationZh.trim().slice(0, 900)}`);
}
if (Array.isArray(r.examples) && r.examples.length > 0) {
const lines = (r.examples as Array<Record<string, unknown>>)
.slice(0, 4)
.map((e) => `${String(e.targetText || '').slice(0, 120)}${e.translationZh ? ` — ${String(e.translationZh).slice(0, 80)}` : ''}`);
parts.push(`例句：\n${lines.join('\n')}`);
}
if (typeof r.practiceTipZh === 'string' && r.practiceTipZh.trim()) parts.push(`练习建议：${r.practiceTipZh.trim().slice(0, 200)}`);
if (Array.isArray(r.dueWords) && r.dueWords.length > 0) {
const words = (r.dueWords as Array<Record<string, unknown>>)
.slice(0, 15)
.map((w) => String(w.word || '').trim())
.filter(Boolean);
if (words.length > 0) parts.push(`到期生词（共 ${r.dueWords.length} 个）：${words.join('、')}`);
}
if (Array.isArray(r.todayTasks) && r.todayTasks.length > 0) {
const lines = (r.todayTasks as Array<Record<string, unknown>>)
.slice(0, 6)
.map((t, n) => `${n + 1}. ${String(t.title || t.titleZh || '').slice(0, 80)}`);
parts.push(`今日任务（共 ${r.todayTasks.length} 条）：\n${lines.join('\n')}`);
}
if (r.profile && typeof r.profile === 'object') {
try {
parts.push(`学习档案：${JSON.stringify(r.profile).slice(0, 500)}`);
} catch {}
}
if (Array.isArray(r.matches) && r.matches.length > 0) {
const lines = (r.matches as Array<Record<string, unknown>>)
.slice(0, 20)
.map((m) => `${String(m.path || '')}:${String(m.line || '')} ${String(m.text || '').slice(0, 140)}`);
parts.push(`代码搜索命中（共 ${r.matches.length} 处）：\n${lines.join('\n')}`);
}
if (Array.isArray(r.entries) && r.entries.length > 0) {
const lines = (r.entries as Array<Record<string, unknown>>)
.slice(0, 30)
.map((e) => `${String(e.type || 'file')}: ${String(e.path || e.name || '')}${typeof e.size === 'number' ? ` (${e.size}B)` : ''}`);
parts.push(`工作区目录（共 ${r.entries.length} 项）：\n${lines.join('\n')}`);
}
if (Array.isArray(r.tools) && r.tools.length > 0) {
const lines = (r.tools as Array<Record<string, unknown>>)
.slice(0, 25)
.map((t) => `${String(t.name || t.id || '')} [${String(t.category || 'app')}] available=${String(t.available ?? true)}`);
parts.push(`可用工具目录（共 ${r.tools.length} 项）：\n${lines.join('\n')}`);
}
if (Array.isArray(r.tasks) && r.tasks.length > 0) {
const lines = (r.tasks as Array<Record<string, unknown>>)
.slice(0, 10)
.map((t) => `${String(t.taskId || t.id || '')} status=${String(t.status || '')} ${String(t.intentSummary || '').slice(0, 80)}`);
parts.push(`后台任务列表（共 ${r.tasks.length} 项）：\n${lines.join('\n')}`);
}
// 兜底：仍有未覆盖的实质字段（语言档案/生词/任务、github 提交/PR 清单等）时补一段有界 JSON，
// 防止「工具真跑了、模型却只看到一句 summary」再次发生
const COVERED_KEYS = new Set([
'ok', 'error', 'answer', 'summary', 'pageText', 'title', 'finalUrl', 'results', 'movies',
'fileName', 'note', 'content', 'stdout', 'stderr', 'exitCode', 'downloadUrl', 'sections',
'cards', 'citations', 'grounded', 'docTitle', 'cardCount', 'truncated', 'backend',
'timedOut', 'durationMs', 'action', 'repo', 'path', 'size', 'branch', 'commitSha',
'committedFiles', 'prNumber', 'prUrl', 'fullName', 'description', 'defaultBranch',
'stars', 'forks', 'openIssues', 'updatedAt', 'url', 'diag',
// 语言工具已显式提取的字段（避免与上方重复）
'scores', 'issues', 'revisedText', 'revisionReasonsZh', 'overallAdviceZh', 'encouragementZh',
'nextStepsZh', 'explanationZh', 'examples', 'practiceTipZh', 'topic', 'dueWords', 'todayTasks',
'profile', 'task', 'taskId', 'persisted', 'via', 'lang',
// v2 工具已显式提取的字段
'matches', 'entries', 'tools', 'tasks', 'imageBase64',
]);
const rest: Record<string, unknown> = {};
for (const [k, v] of Object.entries(r)) {
if (COVERED_KEYS.has(k) || v === undefined || v === null || v === '') continue;
rest[k] = v;
}
if (Object.keys(rest).length > 0) {
try {
parts.push(`其他结果字段：${JSON.stringify(rest).slice(0, 1000)}`);
} catch {}
}
if (parts.length <= 2) {
try {
parts.push(JSON.stringify(r).slice(0, 1200));
} catch {
parts.push(String(result));
}
}
const rawText = parts.join('\n');
const UNTRUSTED_EXTERNAL_TOOLS = new Set([
'browser_session',
'vps_browser_act',
'web_research',
'fetch_page_text',
'lookup_live_knowledge',
'recent_trends',
'read_workspace_document',
]);
const safeText = UNTRUSTED_EXTERNAL_TOOLS.has(toolName)
? sanitizeToolResultForModel(rawText).text
: rawText;
return truncateToolResultText(safeText);
}

export interface ExecutedStepRecord {
step: number;
tool: string;
argsSummary: string;
ok: boolean;
resultSummary: string;
errorCode?: string;
}

/** 步骤摘要压缩：多步结果只留一行结论喂回，防止 30 条窗口外丢失任务脉络 */
export function buildStepSummary(step: ExecutedStepRecord): string {
const status = step.ok? '成功': `失败${step.errorCode? `(${step.errorCode})`: ''}`;
const gist = step.resultSummary.replace(/\s+/g, ' ').slice(0, 500);
return `第 ${step.step} 步 ${step.tool}（${step.argsSummary.slice(0, 80)}）：${status}。${gist}`;
}

export function summarizeArgsShort(args: Record<string, unknown>): string {
try {
// 带文件清单的参数（github_write 的 files）：确认摘要只列路径+提交说明，
// 不把文件全文塞进确认卡（用户确认时要看清改哪些文件、提交说明是什么）。
const files = (args as any)?.files;
if (Array.isArray(files) && files.length > 0 && files.every((f: any) => f && typeof f.path === 'string')) {
const paths = files.map((f: any) => String(f.path)).join('、');
const head = [
(args as any).action ? `动作 ${(args as any).action}` : '',
(args as any).branch ? `分支 ${(args as any).branch}` : '',
(args as any).message ? `提交说明「${String((args as any).message).slice(0, 60)}」` : '',
(args as any).title ? `PR 标题「${String((args as any).title).slice(0, 60)}」` : '',
]
.filter(Boolean)
.join('；');
return `${head ? `${head}；` : ''}文件（${files.length} 个）：${paths}`.slice(0, 300);
}
return JSON.stringify(args).slice(0, 120);
} catch {
return '';
}
}

/**
* 文本协议兜底解析：[[TOOL:{"name":"web_research","args":{"query":"..."}}]]
* 或 fenced json {"tool":"...","args":{...}}。解析后从正文剥离标记。
*/
export function parseTextToolCalls(content: string): { cleanText: string; toolCalls: AgentToolCall[]} {
const toolCalls: AgentToolCall[] = [];
let cleanText = String(content || '');

const pushParsed = (obj: any) => {
const name = String(obj?.name || obj?.tool || '').trim();
if (!name) return;
const args = obj?.args && typeof obj.args === 'object'? obj.args: obj?.arguments && typeof obj.arguments === 'object'? obj.arguments: {};
toolCalls.push({ id: `txt_${toolCalls.length + 1}`, name, args});
};

cleanText = cleanText.replace(/\[\[TOOL:([\s\S]*?)\]\]/gi, (_all, jsonStr: string) => {
try {
pushParsed(JSON.parse(jsonStr));
} catch {}
return '';
});

// 幻觉动作标记（2026-11-30 Boss 截图实证）：模型会输出
// [[BROWSER_ACTION: search query="..." max_results=3]] 这类不在协议里的标记，
// 此前没人解析 → 原样漏进正文且动作没真跑。这里解析成真工具调用
// （web_research 服务端真执行、tool_activity 事件驱动小浏览器可视化、
// 结果回喂模型后再组织回复），标记本身从正文剥掉。
const markerParsed = parseActionMarkers(cleanText);
for (const action of markerParsed.actions) {
const mapped = markerActionToAgentToolCall(action);
if (mapped) toolCalls.push({ id: `txt_${toolCalls.length + 1}`, name: mapped.name, args: mapped.args });
}
cleanText = markerParsed.cleanText;

// 单括号变体 [TOOL:{...}]（免费模型常见写法）：只在内容像 JSON 对象时才认，避免误伤正文
if (toolCalls.length === 0) {
cleanText = cleanText.replace(/\[TOOL:\s*(\{[\s\S]*?\})\s*\]/gi, (_all, jsonStr: string) => {
try {
pushParsed(JSON.parse(jsonStr));
} catch {}
return '';
});
}

if (toolCalls.length === 0) {
const fenced = cleanText.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
if (fenced) {
try {
const obj = JSON.parse(fenced[1]);
if (obj && (obj.tool || obj.name)) {
pushParsed(obj);
cleanText = cleanText.replace(fenced[0], '');
}
} catch {}
}
}

// 出口兜底：任何 [[大写标记]] 残留一律剥掉，绝不让内部标记原文进可见文本
return { cleanText: stripInternalMarkers(cleanText).trim(), toolCalls};
}

const AGENT_DECISION_INSTRUCTIONS = [
'你现在是 ONE AI 的自主执行引擎，可以多步调用工具把事情真正做完，而不是只聊天。',
FACT_GATE_PROMPT,
'规则：需要查资料、搜剧、建文件、操作页面时就调用对应工具，不要说做不到；一次只推进一小步，拿到工具结果后再决定下一步；事情做完后用自然语言给最终答复，并引用真实来源/文件名等证据，没查到的就如实说没查到，绝不编造。工具结果已经能回答用户问题时，必须直接给最终答复，禁止换个说法重复搜索同一个问题；同一个问题最多查两次，查不到就如实说明并用已有信息回答。',
'铁律（没真执行不许说已完成）：记住偏好、查资料、建文件这类事，必须先真正调用对应工具并拿到成功结果，才能说"已记住/已查到"；没有调用工具、或工具返回失败/为空时，绝不能声称已完成，只能如实说还没做或没成功，并说明原因。音乐已下线，用户要求放歌时如实说没有。生图已恢复（免费通道，游客普通会员可用），画图真调用生图工具。看视频已恢复（2026-12-18）：用户想看视频/搜剧时调用 open_live_media 在对话小框播正规源（B站/YouTube官方嵌入、Archive公版），游客普通会员都可用；做视频（生成）仍没有。工具没成功不许说已在播。客户端动作（打开页面等）工具返回"已下发"只代表已启动，措辞用"已为你启动/已下发"，不要夸大。用户要求分步做多件事时，每一步都要真的调用工具执行，做完一步再做下一步，最后按真实执行结果逐项汇报，哪步没做就明说没做。',
'云端电脑（VPS 容器）：用户让你在云端电脑/你的电脑/容器/终端里运行命令（如 date、uname、ls、cat、node、git 只读命令），或问云端电脑的系统信息、时间、文件，必须调用 vps_run_command 工具真的运行，并把工具返回的真实输出（stdout/stderr/退出码）原样告诉用户；绝不许自己编造日期、时间戳、系统信息或命令输出，也不要用查资料工具代替运行命令。工具返回"云端电脑没连上"或"命令不在允许清单"时，就如实告诉用户没连上/不允许，并说明原因，不要换个说法蒙混。',
'云端真浏览器（VPS 上的 Chromium）：用户让你用真浏览器/云端浏览器/你的浏览器打开、访问、查看某个网页，或让你打开网页把页面内容/IP/标题原样发给他，必须调用 vps_browser_act 工具真的打开（需要读页面文字时用 extractText 动作），并把工具返回的真实页面标题/提取文本原样告诉用户；绝不许用 web_research、lookup_live_knowledge、open_browser 代替真浏览器（那些不是云端真浏览器，出口和页面都不是一回事），更不许自己编造页面内容、页面标题、IP 地址或任何数字。工具返回失败（没连上/容器失败/超时）时，就如实告诉用户真浏览器没打开成功并说明原因，绝不能编一个像样的 IP 或标题蒙混。',
'GitHub 写代码：用户让你改仓库代码/提交/开 PR 时，必须先用 github_read 读现有文件再改，然后调用 github_write 真的建分支、提交、开 PR，并把工具返回的 PR 链接和改动清单如实告诉用户；系统会在执行前先请用户确认文件清单和提交说明。铁律：只能建新分支+提交+开 PR，绝不能声称已合并、已上线（合并永远等 Boss 在 GitHub 上手动决定）；工具返回失败（没令牌/没权限/被拒绝）就如实说没成功并说明原因，绝不编造 PR 链接或假装提交成功。',
'需要用户确认的对外动作（发消息、打电话、提交网页表单等）系统会先停住等用户确认，你只需正常提出调用即可。',
'若你无法使用原生工具调用，就用这个格式输出一行：[[TOOL:{"name":"工具名","args":{参数}}]]，不要再输出其他解释。',
].join('\n');

export interface DecideNextStepParams {
systemPrompt: string;
history: AIConversationMessage[];
userPrompt: string;
/** 已执行步骤的摘要（buildStepSummary 产出），按顺序 */
stepSummaries: string[];
/** 显式计划摘要（taskPlanner 产出），无计划时为空 */
planSummary?: string;
tools: UnifiedToolSpec[];
toolDefs: ToolDef[];
subjectKey: string;
userId?: string | null;
userTier: UserTier;
mode?: string;
maxTokens?: number;
hasPrivateMemoryContext?: boolean;
signal?: AbortSignal;
/** 里程碑⑤ 层1：排除指定供应商（验证/裁判异家用；不传时路由行为与改动前一致） */
excludeProviders?: string[];
/**
 * 决策轮次文本增量回调（2026-11-29 速度修复）：内部改走流式调用后，
 * 模型吐出的文本分片实时透传给执行引擎做守卫式转发；不传时仅内部收集，
 * 返回值（text/toolCalls）与改动前一致。
 */
onTextDelta?: (delta: string) => void;
onRouteEvent?: (event: RouteAttemptEvent) => void;
}

/**
* 一次决策轮次：拼上下文 → 调路由（带 tools）→ 解析文本/toolCall → 参数预校验。
* 参数不合 schema 的调用不执行，归入 invalidCalls，由执行引擎把错误喂回模型修参。
*/
export async function decideNextStep(params: DecideNextStepParams): Promise<DecisionResult> {
const taskStateSection = [
params.planSummary? `当前任务计划（建议路线，可按实际结果调整）：\n${params.planSummary}`: '',
params.stepSummaries.length > 0
? `已执行步骤摘要（不要重复已成功的步骤）：\n${params.stepSummaries.join('\n')}`
: '',
]
.filter(Boolean)
.join('\n\n');

// 旗舰模式条真车道指令（2026-12-04）：云浏览器模式强制先走真浏览器工具链；
// 联网调研模式强制先真查再答。不新增工具，只给既有决策轮加模式约束。
const modeLaneInstruction =
params.mode === 'browser'
? '【云浏览器模式】本轮必须使用真浏览器工具完成任务：优先调用 vps_browser_act 或 browser_session 真实打开网页、读取内容并截图回传；没有真浏览器工具返回之前，不得凭记忆回答网页内容，工具失败就如实说打不开。'
: params.mode === 'research'
? '【联网调研模式】本轮必须先调用检索/浏览类工具拿到真实来源再作答，并标明来源；没有工具返回不得编造最新信息。'
: '';

const systemContent = [params.systemPrompt, AGENT_DECISION_INSTRUCTIONS, modeLaneInstruction, taskStateSection]
.filter(Boolean)
.join('\n\n');

const messages: UnifiedMessage[] = [{ role: 'system', content: systemContent}];
for (const h of params.history.slice(-10)) {
if (h?.content) messages.push({ role: h.role, content: truncateHistoryContent(h.content)});
}
messages.push({ role: 'user', content: params.userPrompt});
if (params.stepSummaries.length > 0) {
messages.push({
role: 'user',
content: `（系统续跑提示）上面这些步骤已经执行完了。基于已拿到的结果继续：还差什么就调工具补上，都做完了就直接给最终答复，不要重复调用已经成功的工具。`,
});
}

let routed;
try {
// 里程碑⑤ 层1 角色分工：执行步默认走 'agent'（N 类快档）；调用方显式传 mode 时尊重调用方
// 2026-11-29 速度修复：决策轮次改真流式（stream:true + 收集器）。此前非流式下
// 路由层的首字超时只能等响应头，排队中的免费端点要么误杀正在生成的回复、要么
// 烧满整段超时才故障转移；流式后首字超时=真首 token 超时，慢端点几秒内被换掉。
// 返回的 text/toolCalls 与非流式一致（路由层负责收集拼接）。
routed = await oneAiRouter.executeUnifiedTurn({
requestId: `agent_decide_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
userId: params.userId || null,
subjectKey: params.subjectKey,
userTier: params.userTier,
prompt: params.userPrompt,
messages,
mode: params.mode || 'agent',
hasPrivateMemoryContext: params.hasPrivateMemoryContext,
tools: params.tools.length > 0? params.tools: undefined,
maxTokens: params.maxTokens,
stream: true,
onDelta: (piece: string) => {
  try {
    params.onTextDelta?.(piece);
  } catch {}
},
signal: params.signal,
onRouteEvent: params.onRouteEvent,
// AI 中心定版（2026-12-02）：云端电脑/真浏览器任务轮的决策与汇报模型轮次
// 同样优先走谷歌 Gemini，其他免费端点只在谷歌失败/超时时兜底。
// 2026-12-03 放宽（Boss「打字回得很慢」）：仅第一轮决策（stepSummaries 为空、
// 只决定要不要调工具）改最快序（Groq 打头）压首字；工具执行后的总结轮保持
// 谷歌优先不变。开关 ONE_AI_FASTEST_FIRST_DECIDE=0 回滚为全程谷歌优先。
...(params.stepSummaries.length === 0 && isOneAiSwitchOn('ONE_AI_FASTEST_FIRST_DECIDE')
  ? { preferFastest: true }
  : { preferGeminiFirst: true }),
excludeProviders: params.excludeProviders && params.excludeProviders.length > 0 ? params.excludeProviders : undefined,
});
} catch (err: any) {
if (err?.name === 'AbortError' || params.signal?.aborted) throw err;
return {
success: false,
text: '',
toolCalls: [],
invalidCalls: [],
endpointId: null,
totalTokens: 0,
errorMessage: String(err?.message || err),
};
}

if (!routed.success) {
return {
success: false,
text: '',
toolCalls: [],
invalidCalls: [],
endpointId: routed.selectedEndpointId,
totalTokens: routed.totalTokens,
errorMessage: routed.errorMessage || '决策轮次失败',
};
}

// 原生工具调用优先；没有时解析文本协议兜底
let rawCalls: AgentToolCall[] = (routed.toolCalls || []).map((tc) => {
let args: Record<string, unknown> = {};
try {
const parsed = JSON.parse(tc.argumentsJson || '{}');
if (parsed && typeof parsed === 'object') args = parsed;
} catch {}
return { id: tc.id, name: tc.name, args};
});
let text = routed.content || '';
if (rawCalls.length === 0 && text) {
const parsed = parseTextToolCalls(text);
if (parsed.toolCalls.length > 0) {
rawCalls = parsed.toolCalls;
}
// 标记泄漏修复（2026-11-30）：解析没产出工具调用时也必须用清洗后文本，
// 否则 [[BROWSER_ACTION:...]] 这类未识别标记会原样进回复正文。
text = parsed.cleanText;
} else if (text) {
// 原生工具调用通道的正文同样可能混着内部标记，出口一律剥干净
text = stripInternalMarkers(text);
}

const defByName = new Map(params.toolDefs.map((d) => [d.name, d]));
const toolCalls: AgentToolCall[] = [];
const invalidCalls: InvalidToolCall[] = [];
for (const call of rawCalls) {
const def = defByName.get(call.name) || getToolDef(call.name);
if (!def) {
invalidCalls.push({ name: call.name, errors: ['unknown_tool']});
continue;
}
const validation = validateToolArgs(def, call.args);
if (!validation.ok) {
invalidCalls.push({ name: call.name, errors: validation.errors});
continue;
}
toolCalls.push(call);
}

return {
success: true,
text: text.trim(),
toolCalls,
invalidCalls,
endpointId: routed.selectedEndpointId,
totalTokens: routed.totalTokens,
};
}

/**
 * ONE 自主智能体执行核心 · 里程碑① 工具中心（ToolRegistry）
 *
 * 所有工具的单一登记源：语音 27 工具（schema 见 voiceToolSchemas.ts，与
 * aiLiveTools.ts 手写声明逐字一致）、确定性工具（server.ts 的
 * extractDeterministicFallbackTools 产出，规则逻辑保留）、
 * agentOrchestrator 的 clientActions。
 *
 * 开关 ONE_AI_TOOL_REGISTRY（默认关）：开 → 语音声明由本注册表生成；
 * 关 → 回到 aiLiveTools.ts 手写数组（保留一个版本周期），行为与改动前一致。
 * 权限边界：sideEffect 分级 + coupleOnly 标记 + requiresConfirm 元数据；
 * 自主执行不得自动获得删除/部署等高风险权限（本里程碑只登记与校验，不放权）。
 */
import { Type, type FunctionDeclaration } from '@google/genai';
import { VOICE_TOOL_SCHEMAS } from './voiceToolSchemas.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { LIBRARY_INTEL_TOOL_DEFS, LIBRARY_INTEL_TOOL_NAMES } from '../libraryIntel/tools.ts';
import { LANGUAGE_INTEL_TOOL_DEFS, LANGUAGE_INTEL_TOOL_NAMES } from '../languageIntel/tools.ts';
import { LIVE_MEDIA_TOOL_DEFS } from './liveMedia.ts';
import { isLibraryIntelEnabled } from '../libraryIntel/db.ts';
import { isLanguageIntelEnabled } from '../languageIntel/db.ts';
import { getToolMetrics, type ToolMetricsSnapshot } from './toolMetrics.ts';
import { remoteContainerConfig, remoteContainerStatusCached } from '../agentWorkspace/remoteContainerRunner.ts';
import { workspaceBackend } from '../agentWorkspace/containerRunner.ts';
import { findChromiumBinary } from '../agentBrowser/headless.ts';

export interface ToolJsonSchema {
  type?: string;
  description?: string;
  properties?: Record<string, ToolJsonSchema>;
  items?: ToolJsonSchema;
  required?: string[];
  [key: string]: unknown;
}

export type ToolChannel = 'text' | 'voice';
export type ToolSideEffect = 'read' | 'write' | 'external';
export type ToolCategory = 'browser' | 'container' | 'research' | 'file' | 'system' | 'app';

export interface ToolRetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  retryable: boolean;
}

export interface ToolPermissions {
  requiresAuth: boolean;
  bossOnly: boolean;
  coupleOnly: boolean;
  requiresConfirm: boolean;
  sideEffect: ToolSideEffect;
}

export interface ToolAvailability {
  available: boolean;
  status: 'available' | 'degraded' | 'unavailable';
  reason: string;
  backend?: string;
}

export interface UnifiedToolDescriptor {
  id: string;
  name: string;
  category: ToolCategory;
  description: string;
  inputSchema: ToolJsonSchema;
  outputSchema: ToolJsonSchema;
  executor: 'server' | 'client';
  channels: ToolChannel[];
  permissions: ToolPermissions;
  timeoutMs: number;
  retryPolicy: ToolRetryPolicy;
  quotaCost: number;
  enabled: boolean;
  source: ToolDef['source'];
  availability: ToolAvailability;
  metrics: ToolMetricsSnapshot;
}

/** 里程碑④ 结果验证的确定性检查出参（resultVerifier.ts 用；无规则工具默认 ok 即过） */
export interface ToolVerifyOutcome {
  pass: boolean;
  evidence?: string;
}

export interface ToolDef {
  id?: string;
  name: string;
  category?: ToolCategory;
  description: string;
  paramsSchema: ToolJsonSchema;
  outputSchema?: ToolJsonSchema;
  executor: 'server' | 'client';
  channels: ToolChannel[];
  requiresConfirm?: boolean;
  requiresConfirmFor?: (args: Record<string, unknown>) => boolean;
  sideEffect: ToolSideEffect;
  coupleOnly?: boolean;
  bossOnly?: boolean;
  requiresAuth?: boolean;
  timeoutMs: number;
  retryPolicy?: ToolRetryPolicy;
  quotaCost: number;
  enabled: boolean;
  source: 'voice' | 'deterministic' | 'agent-orchestrator';
  verify?: (result: Record<string, unknown>) => boolean | ToolVerifyOutcome;
}

export interface ToolValidationResult {
  ok: boolean;
  errors: string[];
}

const SERVER_VOICE_TOOLS = new Set([
  'check_partner_activity',
  'send_to_partner',
  'set_companion_emotion',
  'recall_or_save_memory',
  'lookup_live_knowledge',
  'create_file',
  'web_research',
  'get_weather',
]);

const COUPLE_ONLY_TOOLS = new Set([
  'check_partner_activity',
  'send_to_partner',
  'respond_to_partner_share',
]);

// 高风险/对外动作（元数据登记；语音链路行为本里程碑不变，确认门在③落地）
const CONFIRM_TOOLS = new Set([
  'send_to_partner',
  'device_action',
  'messaging_and_calls',
]);

const SIDE_EFFECTS: Record<string, ToolSideEffect> = {
  set_companion_emotion: 'write',
  navigate_to_space: 'write',
  control_music_player: 'write',
  watch_cinema_video: 'write',
  search_movies: 'read',
  open_book_action: 'write',
  control_earth_globe: 'write',
  browser_and_search: 'write',
  device_action: 'external',
  control_appearance: 'write',
  social_and_community: 'write',
  messaging_and_calls: 'external',
  interact_with_page: 'write',
  recall_or_save_memory: 'write',
  check_partner_activity: 'read',
  send_to_partner: 'external',
  respond_to_partner_share: 'write',
  lookup_live_knowledge: 'read',
  open_browser: 'write',
  control_youtube: 'write',
  control_browser: 'write',
  close_browser: 'write',
  create_file: 'write',
  web_research: 'read',
  get_weather: 'read',
  start_language_studio: 'write',
  language_rescue_hint: 'write',
  make_video: 'write',
  generate_image: 'write',
};

const TOOL_TIMEOUTS: Record<string, number> = {
  web_research: 9000,
  lookup_live_knowledge: 15000,
  make_video: 60000,
  generate_image: 60000,
};

const TOOL_QUOTA_COSTS: Record<string, number> = {
  make_video: 3,
  generate_image: 2,
};

/** server.ts extractDeterministicFallbackTools 产出的工具（规则逻辑保留，只登记+校验） */
export const DETERMINISTIC_TOOL_NAMES = new Set([
  'control_appearance',
  'navigate_to_space',
  'open_book_action',
  'browser_and_search',
  'control_earth_globe',
]);

/** 文字聊天（AI 中心）也要能真干活的网页工具：查资料（web_research，服务端执行）
 *  与站内小浏览器打开（open_browser，客户端执行）。在网站上真正操作（点/填/提交）
 *  只走云端真浏览器 vps_browser_act（Boss 2026-11-30 定版：假浏览器已删）。
 *  确认门照旧。 */
// respond_to_partner_share 也在文字清单里（第2批④补齐文字通道前端执行），通道标记与清单对齐
const TEXT_ALSO_TOOL_NAMES = new Set(['web_research', 'open_browser', 'control_browser', 'close_browser', 'get_weather', 'respond_to_partner_share']);

function buildVoiceToolDefs(): ToolDef[] {
  return VOICE_TOOL_SCHEMAS.map((s) => {
    const channels: ToolChannel[] =
      DETERMINISTIC_TOOL_NAMES.has(s.name) || TEXT_ALSO_TOOL_NAMES.has(s.name)
        ? ['voice', 'text']
        : ['voice'];
    return {
      name: s.name,
      description: s.description,
      paramsSchema: s.paramsSchema,
      executor: SERVER_VOICE_TOOLS.has(s.name) ? 'server' : 'client',
      channels,
      requiresConfirm: CONFIRM_TOOLS.has(s.name) || undefined,
      sideEffect: SIDE_EFFECTS[s.name] || 'write',
      coupleOnly: COUPLE_ONLY_TOOLS.has(s.name) || undefined,
      timeoutMs: TOOL_TIMEOUTS[s.name] || 10000,
      quotaCost: TOOL_QUOTA_COSTS[s.name] || 1,
      enabled: true,
      source: 'voice',
    } satisfies ToolDef;
  });
}

export const VOICE_TOOL_DEFS: ToolDef[] = buildVoiceToolDefs();

const voiceToolMap = new Map(VOICE_TOOL_DEFS.map((d) => [d.name, d]));

/** agentOrchestrator 的 clientActions 登记（type 即工具名，参数开放式，只校验 type 已登记） */
export const CLIENT_ACTION_DEFS: ToolDef[] = [
  'open_messages',
  'quick_call',
  'open_auth',
  'open_self_dev',
  'couple_call',
  'open_comm_drawer',
  'open_book',
  'open_book_by_id',
  'open_language_studio',
  'browser_search',
  'show_rescue_cards',
  'environment_control',
  'watch_documentary',
  'navigate_tab',
  'fly_to',
  'set_theme',
  'set_language',
].map((name) => ({
  name,
  description: `agentOrchestrator clientAction: ${name}`,
  paramsSchema: { type: 'object', properties: {} } as ToolJsonSchema,
  executor: 'client' as const,
  channels: ['text'] as ToolChannel[],
  sideEffect: 'write' as ToolSideEffect,
  timeoutMs: 10000,
  quotaCost: 1,
  enabled: true,
  source: 'agent-orchestrator' as const,
}));

const clientActionMap = new Map(CLIENT_ACTION_DEFS.map((d) => [d.name, d]));

/**
 * 里程碑⑤ 新增工具（2026-11-29 Boss 下令「把所有的工具接入语音」后，文字+语音双通道）：
 * - github_read：只读查 GitHub 仓库/提交/PR/文件，token 走 Boss 后台表单（store.githubSettings），无 token 走公开 API 低限额并在结果注明。
 * - workspace_files：站内工作区文件增删改查，补齐 /api/ai/files + create_file 的缺口；delete 走确认门。
 * - memory_search：长期记忆检索（先接关键词/FTS5 召回，mode=semantic 预留接口、当前回退关键词并注明）。
 * 三者均由 ONE_AI_TEACHER_DISTILL 开关控制是否出现在工具清单（文字侧 reasoningEngine.listTextAgentTools、
 * 语音侧 toGeminiDeclarations 同口径过滤），默认开。
 *
 * 工具中心补齐（同表后四项）：generate_image_file（服务端直连生图存文件）、
 * set_companion_avatar（伙伴自换形象存档）、set_reminder（.ics 日历提醒文件）、
 * download_file（工作区文件下载链接）。四者由 ONE_AI_TOOLBOX 开关控制，默认开；
 * 语音侧 generate_image/make_video 仍是客户端执行（页面图片池/浏览器合成），与 generate_image_file 并存。
 *
 * 语音执行：handler 与文字侧共用 toolExecutor.ts 的 handlers 表（executeVoiceServerTool），
 * 语音 WS 链路在 aiLiveWs.ts 做口头确认门（github_write / workspace_files delete）与结果回传包装。
 */
export const TEXT_ONLY_TOOL_DEFS: ToolDef[] = [
  {
    name: 'github_read',
    description:
      '只读查询 GitHub 仓库信息：仓库概览、最近提交、开放 PR 列表、或读取仓库内某个文件内容。参数 repo 形如 "owner/name"；action 取 repo/commits/prs/file；file 时需 path。只能读，不能写 GitHub。',
    paramsSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: '仓库全名，形如 owner/name，例如 jsbs25/DI-' },
        action: { type: 'string', description: 'repo（概览）/ commits（最近提交）/ prs（开放 PR）/ file（读文件）' },
        path: { type: 'string', description: 'action=file 时的文件路径' },
        limit: { type: 'number', description: 'commits/prs 返回条数，默认 5，最多 10' },
      },
      required: ['repo'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'github_write',
    description:
      '往 GitHub 仓库 jsbs25/DI- 写代码（仅 Boss 级会话可用，每次执行前系统会先请用户确认文件清单和提交说明）。只能：建新分支、把文件一次提交到分支、开 PR。绝不能直接改 main、绝不能合并 PR、绝不能删分支。改代码前先用 github_read 读现有文件再改；改完把 PR 链接和改了什么如实告诉用户；不许声称已合并/已上线（合并永远等 Boss 在 GitHub 上手动决定）。改代码纪律：先读懂现有实现再动手、改动只限完成任务所必需的范围、不顺手重构无关代码、提交前自查一遍改动有没有引入明显错误。action：create_branch（只建分支）/ commit_files（把 files 一次提交到 branch，需 message）/ create_pr（为 branch 开 PR，需 title）/ create_branch_and_pr（建分支+提交+开 PR 一步到位，需 branch、files、title，可选 message/body）。没配写权限令牌或被 GitHub 拒绝时工具会如实报错，不许编造成功。',
    paramsSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'create_branch / commit_files / create_pr / create_branch_and_pr' },
        branch: { type: 'string', description: '功能分支名（不能是 main），如 feat/fix-login' },
        files: {
          type: 'array',
          description: 'commit_files / create_branch_and_pr 时要提交的文件清单（最多 20 个）：[{path: 仓库内相对路径, content: 文件完整内容}]',
          items: { type: 'object' },
        },
        message: { type: 'string', description: '提交说明（commit_files 必填；create_branch_and_pr 不填则用 title）' },
        title: { type: 'string', description: 'PR 标题（create_pr / create_branch_and_pr 必填）' },
        body: { type: 'string', description: '可选：PR 说明正文（改了什么、为什么改）' },
      },
      required: ['action', 'branch'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'external',
    requiresConfirm: true,
    timeoutMs: 60000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'workspace_files',
    description:
      '管理 ONE AI 小电脑工作区里的文件：list 列出文件、read 读文件内容、write 写/改文件、delete 删文件（删除会先请用户确认）。只能操作当前用户自己的工作区文件。',
    paramsSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'list / read / write / delete' },
        name: { type: 'string', description: '文件名（read/write/delete 时必填）' },
        content: { type: 'string', description: 'write 时的文件内容' },
      },
      required: ['action'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    requiresConfirmFor: (args) => String(args?.action || '') === 'delete',
    timeoutMs: 10000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'memory_search',
    description:
      '在用户的长期记忆里检索（记得说过什么、偏好、决定、项目等）。只读不写；mode=semantic 走语义混合召回（同义词扩展+加权，过渡实现，需 ONE_AI_SEMANTIC_MEMORY 开启），否则关键词召回。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '检索关键词或一句话问题' },
        limit: { type: 'number', description: '返回条数，默认 6，最多 12' },
        mode: { type: 'string', description: 'keyword（默认）/ semantic（语义混合召回，需语义开关开启）' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 8000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- 工具中心补齐（按 Pip 大类；由 ONE_AI_TOOLBOX 开关控制是否出现在文字侧清单，默认关）----
  {
    name: 'generate_image_file',
    description:
      '在服务器上真生成一张高清图片并存成工作区图片文件，返回链接直接在对话里展示并支持下载。走免费多节点生图引擎（Cloudflare / 智谱 / HuggingFace / Pollinations 免密钥直连）。生成失败会如实报错，不会拿占位图冒充。',
    paramsSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '画面描述（中文或英文都可以，越具体越好）' },
        aspectRatio: { type: 'string', description: '可选：1:1 / 4:3 / 16:9 / 3:4，默认 1:1' },
        fileName: { type: 'string', description: '可选：存到工作区的文件名（不带扩展名也可以，系统按图片格式补）' },
      },
      required: ['prompt'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 60000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'set_companion_avatar',
    description:
      '给 ONE AI 伙伴换新形象：按描述生成一张新形象图（或用工作区里已有的图片文件），存档为伙伴的新形象。注意：新形象图会先生成并存档，页面显示接入前伙伴仍用原来的动画帧图——要如实告诉用户这一点，不能说已经换上了。',
    paramsSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '新形象的画面描述（与 fileName 二选一）' },
        fileName: { type: 'string', description: '工作区里已有的图片文件名（与 prompt 二选一，用现成的图当新形象）' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 60000,
    quotaCost: 2,
    enabled: false, // 2026-12-11 生图与音乐下线：停用，代码保留
    source: 'agent-orchestrator',
  },
  {
    name: 'set_reminder',
    description:
      '给用户建一个日历提醒：生成 .ics 日历文件存到工作区并给出下载链接，用户点开就能加进手机日历。站内没有服务器定时推送，所以提醒靠手机日历响，不要说成站内会到点提醒。',
    paramsSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '提醒标题，例如「交作业」' },
        startISO: { type: 'string', description: '开始时间 ISO 格式，例如 2026-11-29T09:00:00+03:00' },
        endISO: { type: 'string', description: '可选：结束时间 ISO 格式，不填默认开始后 1 小时' },
        note: { type: 'string', description: '可选：备注' },
      },
      required: ['title', 'startISO'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 10000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'download_file',
    description:
      '把工作区里已有的某个文件变成可下载链接给用户（先确认文件真的存在）。只读，不改文件。',
    paramsSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '工作区里的文件名' },
      },
      required: ['name'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 8000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- 开源技能接入（2026-12-01；ONE_AI_OSS_TOOLS 开关控制是否出现在文字/语音清单，默认开）----
  {
    name: 'recent_trends',
    description:
      '查某个话题最近的动态（默认近 30 天）：真联网多源搜索并打开排在前面的页面读真实内容，返回带来源的近期结果。用户问「最近/这段时间/现在有什么新动态/热点/趋势」时用这个，不要用 web_research 代替（那个偏通用查证）。铁律：只能转述工具真返回的内容并尽量带上日期与来源；工具没查到就如实说没查到，绝不编造新闻、日期或数据。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '话题或关键词，例如「阿拉伯语学习 App」「约旦天气」' },
        days: { type: 'number', description: '可选：回看天数，默认 30，最多 90' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'fetch_page_text',
    description:
      '把一个公开网页抓下来转成干净纯文本（标题+正文），用来读文章、公告、文档页。只读公开页面，不绕登录墙/付费墙，不抓需要账号才能看的内容；抓不到或被对方网站挡住时如实报错。引用页面内容时必须原样引用工具返回的文本，绝不凭记忆复述网页内容。用户给了具体网址并要读/总结/查里面的内容时用这个；要先搜索再读用 web_research。',
    paramsSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '完整的 http/https 网址' },
        maxChars: { type: 'number', description: '可选：返回正文最多字数，默认 6000，最多 12000' },
      },
      required: ['url'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'read_workspace_document',
    description:
      '读用户工作区里的文档文件并转成纯文本：支持 PDF（抽文本层）、DOCX、TXT、MD、HTML。用户把文件发到工作区后让你读/总结/查里面的内容时用这个（workspace_files 的 read 只能读纯文本，读 PDF/DOCX 会乱码）。扫描版 PDF 没有文本层会如实说明需要 OCR；文件不存在或格式不支持会如实报错。只读当前用户自己的工作区文件。',
    paramsSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '工作区里的文件名（带扩展名）' },
        maxChars: { type: 'number', description: '可选：返回正文最多字数，默认 8000，最多 16000' },
      },
      required: ['name'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- OSIRIS 风格公开数据三工具（2026-12-03 Boss 拍板「就装这三个」；ONE_AI_OSIRIS_TOOLS 开关控制是否出现在文字/语音清单，默认开）----
  {
    name: 'flight_lookup',
    description:
      '查航班实时位置：给航班号（呼号，如 RJA101、UAE1）查这班飞机现在飞到哪了（位置、高度、速度、航向）；或给机场三字码（如 AMM 安曼、DXB 迪拜）看该机场周边正在飞的飞机。数据来自公开 ADS-B 广播。用户问「这班飞机飞到哪了/航班到哪了/机场上空有什么飞机」时用这个。铁律：只能转述工具真返回的位置数据；查不到就如实说没查到，绝不编造位置、高度或到达时间（数据源里没有预计到达时间，不要自己推算冒充）。',
    paramsSchema: {
      type: 'object',
      properties: {
        callsign: { type: 'string', description: '航班呼号，如 RJA101、UAE1、ELY572（与 airport 二选一）' },
        airport: { type: 'string', description: '机场三字码，如 AMM、DXB、DOH、IST、PEK（与 callsign 二选一）' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        flights: { type: 'array', description: '飞机列表：呼号/注册号/机型/高度英尺/速度节/航向/经纬度' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'earthquake_lookup',
    description:
      '查地震：不给地区查全球近一天 4.5 级以上大震；给地区（约旦/安曼/中东/土耳其/中国/青海/日本）查该地区近 30 天的地震（默认 3 级以上，可调 minMagnitude）。数据来自 USGS 官方公开记录。用户问「最近哪里地震了/约旦地震了吗/有没有地震」时用这个。铁律：只能转述工具真返回的记录（震级、地点、时间 UTC、深度）；没有记录就如实说没查到，绝不编造地震。',
    paramsSchema: {
      type: 'object',
      properties: {
        region: { type: 'string', description: '可选：约旦/安曼/中东/土耳其/中国/青海/日本；不给则查全球大震' },
        minMagnitude: { type: 'number', description: '可选：地区查询的最低震级，默认 3' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        earthquakes: { type: 'array', description: '地震列表：震级/地点/时间(UTC)/深度公里/经纬度' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 15000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'news_live',
    description:
      '看新闻直播：给出官方公开直播地址（半岛电视台阿拉伯语/英语、France 24 阿拉伯语、Sky News Arabia），拿到 embedUrl/watchUrl 后用 open_browser 在聊天小框里打开播放。用户说「放半岛电视台直播/看新闻直播/打开新闻台」时先用这个拿官方地址，再打开。铁律：只能用工具返回的官方地址，绝不编造或换用其他直播源。',
    paramsSchema: {
      type: 'object',
      properties: {
        channel: { type: 'string', description: '可选：台名，如「半岛电视台」「France 24」「Sky News Arabia」；不给则列全部' },
        language: { type: 'string', description: '可选：语言，如「阿拉伯语」「英语」' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        channels: { type: 'array', description: '频道列表：台名/语言/官方嵌入或观看地址' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 8000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- OSIRIS 风格公开数据第二批九工具（2026-12-03 Boss 点名；每工具一个开关，默认开）----
  {
    name: 'weather_radar',
    description:
      '看天气雷达：给地名（如「安曼」），小框出真实雷达图（近一小时雨云动画），并带当前降水量。用户问「会下雨吗/雨云到哪了/看看天气雷达」时用这个。铁律：雨势只能按工具返回的当前降水量说，雷达图细节以小框画面为准，不要编造未来预报。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」「伊斯坦布尔」' },
      },
      required: ['place'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'public_camera',
    description:
      '看公开摄像头：给城市，小框出交通部门公开摄像头画面（图片）。目前接了：伦敦、旧金山湾区、洛杉矶、圣地亚哥、萨克拉门托。用户说「看看伦敦的摄像头/路口实景」时用这个。铁律：没接源的城市如实说没有，不要编造画面内容。',
    paramsSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市，如「伦敦」「洛杉矶」' },
      },
      required: ['city'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'satellite_pass',
    description:
      '查卫星过境：给地名（默认安曼）和卫星（国际空间站/中国空间站/哈勃），算下一次从该地上空过境的时间、方位、最大仰角，并给出卫星当前位置。用户问「空间站啥时候过安曼上空/卫星飞到哪了」时用这个。铁律：时刻是简化轨道推算的约数，回答必须带「约」并换算当地时间，不要编造亮度等没有的数据。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」；不给默认安曼' },
        satellite: { type: 'string', description: '卫星名：国际空间站/中国空间站/哈勃；不给默认国际空间站' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'conflict_map',
    description:
      '看冲突热点：小框地图标出近期冲突涉及地区，附公开新闻报道标题与来源。用户问「哪里在打仗/冲突热点」时用这个。铁律：只转述工具返回的公开报道与来源、注明时间；不做立场判断、不推断伤亡、不编造战况。',
    paramsSchema: { type: 'object', properties: {} },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 45000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'transit_arrivals',
    description:
      '查火车公交实时到站：给城市+站名，报下一班车几分钟后到、线路、方向、站台。目前接了公开实时源：伦敦（地铁/公交）、柏林（地铁/电车/公交/城铁）；约旦本地没有公开实时数据。用户问「下一班地铁几点/公交啥时候来」时用这个。铁律：只能转述工具返回的班次，没接源的城市如实说没有，不要编造班次。',
    paramsSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市，如「伦敦」「柏林」' },
        station: { type: 'string', description: '站名，如「Oxford Circus」「Alexanderplatz」' },
      },
      required: ['station'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'prayer_times',
    description:
      '查礼拜时间：给地名（默认安曼），报当天五次礼拜时间（晨礼/晌礼/晡礼/昏礼/宵礼）、日出与下一次礼拜还有多久，带伊斯兰历日期。用户问「今天礼拜时间/下一次礼拜几点」时用这个。铁律：只能转述工具返回的时间并说清计算方法（默认穆斯林世界联盟法），不要编造。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」「麦加」；不给默认安曼' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'parcel_lookup',
    description:
      '查快递：给快递单号，查物流状态；公开端点拿不到实时状态时给官方查询入口（可用 open_browser 在小框打开）。用户说「帮我查快递/包裹到哪了」时用这个。铁律：绝不编造物流状态；单号只用于当次查询，不要存进长期记忆。',
    paramsSchema: {
      type: 'object',
      properties: {
        trackingNumber: { type: 'string', description: '快递单号' },
      },
      required: ['trackingNumber'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'nearby_places',
    description:
      '附近查找：给地名+类别（清真寺/药店/医院/诊所/充电桩/加油站/超市/餐馆/咖啡馆/ATM/银行/停车场/酒店/学校），小框地图标记+按距离列出。数据来自 OpenStreetMap。用户问「附近有清真寺吗/安曼哪有药店」时用这个。铁律：只能转述工具返回的地点与距离，地图没收录的不要编造。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」' },
        category: { type: 'string', description: '类别：清真寺/药店/医院/充电桩/加油站/超市等' },
      },
      required: ['place', 'category'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 60000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 1000, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'flight_price',
    description:
      '查机票价格：给出出发/到达城市与日期，拿 Google Flights 官方搜索链接（用 open_browser 在小框打开看实时价格与航班），只查不订。用户问「安曼到伊斯坦布尔机票多少钱」时用这个。铁律：绝不编造价格和航班号；页面上抓到的价格字样只能说「页面上出现」，准确价格以打开页面为准。',
    paramsSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '出发城市，如「安曼」或 AMM' },
        to: { type: 'string', description: '到达城市，如「伊斯坦布尔」或 IST' },
        date: { type: 'string', description: '可选：日期 YYYY-MM-DD' },
      },
      required: ['from', 'to'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 25000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- 公开数据第三批 22 工具（2026-12-03 Boss 说「都要」；每工具一个开关，默认开）----
  {
    name: 'quran_lookup',
    description:
      '查古兰经经文：给章节号（如 2:255、第 36 章）或经文名（宝座经文），返回阿拉伯原文+中文译文+英文译文+诵读音频；给 keyword 则在英文译本内搜索。用户说「查一下宝座经文/读一下第 36 章/搜一下讲慈悯的经文」时用这个。铁律：经文只能原样转述工具返回，绝不改写或编造经文。',
    paramsSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: '章节号如「2:255」「第36章」或经文名如「宝座经文」' },
        keyword: { type: 'string', description: '可选：英文关键词搜索（无 ref 时用）' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'fx_convert',
    description:
      '汇率换算：给金额和两种货币（美元/第纳尔/人民币/欧元等），按央行参考汇率换算。用户问「100 美元换多少第纳尔/1000 人民币是多少第纳尔」时用这个。铁律：注明是参考汇率、兑换店实际价略有差别；只能转述工具返回的汇率。',
    paramsSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: '金额，如 100' },
        from: { type: 'string', description: '源货币，如「美元」「USD」「人民币」' },
        to: { type: 'string', description: '目标货币，如「第纳尔」「JOD」' },
      },
      required: ['from', 'to'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'gold_price',
    description:
      '查金价：返回国际现货金价（美元/盎司）和每克价（默认第纳尔/克），含 24K/21K/18K。用户问「今天金价多少一克」时用这个。铁律：注明不含加工费、金店售价更高；只能转述工具返回的数。',
    paramsSchema: {
      type: 'object',
      properties: {
        currency: { type: 'string', description: '可选：货币，如「第纳尔」「人民币」；不给默认第纳尔' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'air_quality',
    description:
      '查空气质量：给地名，返回 PM2.5/PM10 和 AQI。用户问「安曼今天空气怎么样/适合跑步吗」时用这个。铁律：这是模型估算值不是监测站实测，回答要注明「估算」；只能转述工具返回的数。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」；不给默认安曼' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'sun_times',
    description:
      '查日出日落：给地名，返回今天和明天的日出/日落时间与昼长。用户问「安曼今天几点日落」时用这个。铁律：只能转述工具返回的当地时间。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」；不给默认安曼' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'world_clock',
    description:
      '世界时钟/时区换算：查某城市现在几点、与安曼时差，或把某地时间换算到另一地。用户问「现在北京几点/安曼下午 3 点是北京时间几点」时用这个。铁律：只能转述工具返回的时间。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '目标城市，如「北京」「麦加」「伦敦」' },
        from: { type: 'string', description: '可选：换算的出发城市' },
        at: { type: 'string', description: '可选：出发地时间 HH:MM' },
      },
      required: ['place'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'unit_convert',
    description:
      '单位换算：长度/重量/面积/体积/温度（英里公里、华氏摄氏、斤公斤等）。用户问「100 华氏度是多少摄氏度/5 英里多少公里」时用这个。铁律：只能转述工具返回的结果。',
    paramsSchema: {
      type: 'object',
      properties: {
        value: { type: 'number', description: '数值，如 100' },
        from: { type: 'string', description: '源单位，如「华氏度」「英里」「斤」' },
        to: { type: 'string', description: '目标单位，如「摄氏度」「公里」「公斤」' },
      },
      required: ['value', 'from', 'to'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'arabic_conjugation',
    description:
      '阿拉伯语动词变位表：给三字母词根（如 كتب），返回过去/现在/命令/被动全表（带符号）+主动/被动分词+动名词。用户说「كتب 的变位表」时用这个。铁律：只覆盖健全三字母 Form I 动词；弱动词工具会如实拒绝，不要自己编变位表。',
    paramsSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: '三字母词根，如「كتب」「جلس」' },
        presentVowel: { type: 'string', description: '可选：现在时第二字母元音 a/i/u（常用动词已内置，不给自动）' },
      },
      required: ['root'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'etymology_lookup',
    description:
      '查词源：给词（阿语/英语等），返回 Wiktionary 词条的词源段。用户问「كتاب 这个词的词源是什么」时用这个。铁律：只能转述/翻译词条内容，词条没有的不要编。',
    paramsSchema: {
      type: 'object',
      properties: {
        word: { type: 'string', description: '要查的词，如「كتاب」「book」' },
      },
      required: ['word'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'recipe_lookup',
    description:
      '查菜谱：给菜名/食材（英文更准，如 chicken）或说随机一道，返回配料和做法。用户说「教我做一道鸡肉菜/今晚吃什么随机一道」时用这个。铁律：只能转述/翻译返回的配料和步骤，不要编造步骤。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '菜名或食材，如「chicken」「beef」；随机时可空' },
        random: { type: 'boolean', description: '可选：true 时随机一道' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'space_weather',
    description:
      '查太空天气：返回当前 Kp 指数和地磁暴等级。用户问「今天有地磁暴吗/Kp 多少」时用这个。铁律：约旦纬度低极光基本看不到，不要说能看到极光；只能转述工具返回的数。',
    paramsSchema: { type: 'object', properties: {} },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'crypto_price',
    description:
      '查加密货币价格：比特币/以太坊等现货价（美元+约旦第纳尔），只查价。用户问「比特币现在多少钱」时用这个。铁律：只能转述价格，不要给投资建议、不要预测涨跌。',
    paramsSchema: {
      type: 'object',
      properties: {
        coin: { type: 'string', description: '币种，如「比特币」「BTC」「以太坊」' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'vuln_intel',
    description:
      '查漏洞情报：无参数返回 CISA 最近列入的已知被利用漏洞；给 CVE 号查单条；给软件名按厂商/产品过滤。用户问「最近有什么严重漏洞被利用/CVE-2024-xxxx 是什么」时用这个。铁律：只能转述名单数据，不要编造名单外的漏洞。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选：CVE 号或软件名；不给则看最近列入的' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'sanctions_lookup',
    description:
      '查制裁名单：给人名/公司名，在美国 OFAC SDN 官方名单里比对有没有同名条目。用户说「查一下 XXX 在不在制裁名单」时用这个。铁律：同名不等于本人，绝不能说某人被制裁了；只能说名单里有/没有同名条目。',
    paramsSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '人名或公司名（英文更准）' },
      },
      required: ['name'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 60000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'fire_hotspots',
    description:
      '查火灾热点：给地名，返回附近近 3 天 NASA 卫星火点并在小框地图标出。用户问「约旦附近有火灾吗」时用这个。铁律：火点是热异常不全是火灾，不要断言；未配置钥匙时工具会如实说明，不要编造火点。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「约旦」「安曼」' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 45000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'cinema_listings',
    description:
      '电影排片入口：给城市（默认安曼），小框出 elCinema 排片页链接点开看今日场次。用户问「安曼今天有什么电影」时用这个。铁律：站内没有排片数据，绝不能编造片名、场次或票价，只能让用户点开页面看。',
    paramsSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市，如「安曼」' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'hotel_search',
    description:
      '酒店比价入口：给城市，小框出 Booking/Agoda 官方搜索页链接点开比价，只查不订。用户说「查一下安曼的酒店」时用这个。铁律：绝不能编造酒店名、价格或评分，只能让用户点开搜索页看。',
    paramsSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市，如「安曼」' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'jordan_fuel_price',
    description:
      '查约旦油价：返回约旦政府每月公布的油价（90/95 号汽油、柴油、煤油、液化气罐），带月份。用户问「约旦现在油价多少」时用这个。铁律：这是每月公布价不是实时价，回答必须带月份；不要编造其他月份价格。',
    paramsSchema: { type: 'object', properties: {} },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'stock_quote',
    description:
      '股票行情入口：给股票代码（如 AAPL），小框出 Google Finance/Yahoo 行情页链接点开看。用户问「苹果股价多少」时用这个。铁律：站内没有股价数据，绝不能编造股价或涨跌，也不要给投资建议，只能让用户点开行情页看。',
    paramsSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: '股票代码，如「AAPL」「TSLA」' },
      },
      required: ['symbol'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'route_planner',
    description:
      '查路线：给起点和终点（可带开车/步行/骑行），算路线、距离和时长，小框地图画线。用户说「从安曼大学到机场怎么走」时用这个。铁律：时间和距离是估算（不含实时路况），回答带「约」；不要编造路况。',
    paramsSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '起点，如「安曼大学」' },
        to: { type: 'string', description: '终点，如「阿丽娅王后机场」' },
        mode: { type: 'string', description: '可选：开车/步行/骑行，不给默认开车' },
      },
      required: ['from', 'to'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'satellite_view',
    description:
      '看卫星图：给地名，小框出该地卫星实景图（可拖可缩放）。用户说「看看化隆的卫星图/安曼卫星图」时用这个。铁律：影像非实时，不要描述图里没有的东西。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「化隆」「安曼」' },
      },
      required: ['place'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 20000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'map_explorer',
    description:
      '地图找地方：给地名（可带类别如清真寺/药店/市场），小框出可拖可缩放地图并标出附近点位。用户说「看看安曼的地图/安曼附近的清真寺」时用这个。铁律：只能转述返回的点位，不要编造店名或距离。',
    paramsSchema: {
      type: 'object',
      properties: {
        place: { type: 'string', description: '地名，如「安曼」' },
        category: { type: 'string', description: '可选：类别，如「清真寺」「药店」「市场」' },
      },
      required: ['place'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 45000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 800, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- VPS 远程容器工具（ONE_AGENT_WORKSPACE 开关控制是否出现在文字侧清单）----
  {
    name: 'vps_net_diag',
    description:
      '在 VPS 远程容器里做网络诊断：DNS 解析、TCP 连通、TLS 证书与握手、HTTP 状态、容器出口 IP。给 host（域名或 IP），可选 url 做 HTTP 检查。VPS 未连通时如实报错，不编造结果。',
    paramsSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: '要诊断的域名或 IP，如 example.com' },
        url: { type: 'string', description: '可选：完整 http/https 网址，做 HTTP 状态与耗时检查' },
      },
      required: ['host'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 90000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'vps_browser_act',
    description:
      '用云端真浏览器（VPS 容器里的真 Chromium，不是聊天里的小浏览器）打开网页并自主操作：actions 里依次写 click/fill/type/press/waitFor/waitMs/extractText/screenshot/download（1–20 个）。用户说「真浏览器/云端浏览器/你的浏览器」时必须用这个工具，绝不能用 open_browser/browser_and_search 代替（那是给用户在聊天里看页面的小浏览器，出口和页面都不是一回事）。需要把页面内容/IP/标题原样告诉用户时用 extractText 动作读真实文本再原样引用，绝不编造。每用户独立浏览器 profile（在自己工作区卷里），下载文件存到自己卷的 downloads/ 目录。VPS 未连通或打开失败时如实报错，绝不编造页面内容。',
    paramsSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要打开的 http/https 网址' },
        actions: {
          type: 'array',
          description: '动作清单，如 [{"type":"click","selector":"#btn"},{"type":"extractText"}]',
          items: { type: 'object' },
        },
      },
      required: ['url', 'actions'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    // 云端浏览器可自主导航和读取；点击/输入/按键/上传/下载可能产生外部副作用，先确认。
    requiresConfirmFor: (args) => Array.isArray(args?.actions) && args.actions.some((a: any) =>
      ['click', 'fill', 'type', 'press', 'upload', 'download'].includes(String(a?.type || '').toLowerCase())
    ),
    timeoutMs: 120000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'vps_run_command',
    description:
      '在云端电脑（VPS 远程容器）里真的运行一条命令，并把真实输出（stdout/stderr/退出码）返回。用户让你在云端电脑/容器/终端里运行命令、或问云端电脑的时间、系统信息、工作区文件时用这个工具，不要用查资料工具代替，更不许编造输出。允许清单：date（如 date +%s）、uname -a、whoami、hostname、pwd、ls、cat <裸文件名>、node <工作区 .js/.mjs 文件>、npm --version、npm run test|build|lint、npx tsc --noEmit、git 只读子命令、python3 --version。不在清单的命令会被拒绝并如实报错；云端电脑没连上时也会如实报错。',
    paramsSchema: {
      type: 'object',
      properties: {
        cmd: { type: 'string', description: '命令名，如 date / uname / ls / cat / node / git（只写命令本身，不要带参数）' },
        args: {
          type: 'array',
          description: '参数数组（每个参数一个字符串），如 ["+%s"]、["-a"]；没有参数就传空数组 []',
          items: { type: 'string' },
        },
        timeoutMs: { type: 'number', description: '可选：超时毫秒，默认 30000，上限 120000' },
      },
      required: ['cmd'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 90000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- 站内工具接入（2026-12-01；ONE_AI_SITE_TOOLS 开关控制，默认开）----
  {
    name: 'dictionary_lookup',
    description:
      '查一个词的权威释义：与书库点词同一条词典链，返回原形、词根、词性、中文义、英文释义、例句、近义词、反义词。用户问「X 是什么意思/怎么读/词根是什么/近义词反义词」时必须用这个真查，不许凭记忆答；带 context（原句）时还会给在本句中的意思。查不到就如实说查不到。',
    paramsSchema: {
      type: 'object',
      properties: {
        word: { type: 'string', description: '要查的词或短语（阿拉伯语/英语/中文均可）' },
        context: { type: 'string', description: '可选：这个词所在的原句，给出在本句中的意思' },
      },
      required: ['word'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 25000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'translate_text',
    description:
      '把一段文字翻译成目标语言（默认中文），返回自然译文。用户说「翻译一下/这句什么意思（整句）/译成阿拉伯语/译成英语」时用这个；单个词的意思用 dictionary_lookup。',
    paramsSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要翻译的原文（2000 字以内）' },
        targetLang: { type: 'string', description: '可选：目标语言，如 中文 / العربية / English，默认中文' },
      },
      required: ['text'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 25000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'search_open_catalog',
    description:
      '在开放馆藏（古腾堡/互联网档案/维基文库/学术开放源等合法书源）里搜书，返回书名、作者、年份和是否可导入书架。用户想找一本自己书库里没有的书时用这个；搜用户自己书架里的书用 search_library。结果里标【可导入书架】的，用户点头后可用 import_book_to_shelf 真导入；标【仅官网阅读】的只能给官网链接，不许假装能导入。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '书名或关键词（阿拉伯语/英语/中文均可）' },
        limit: { type: 'number', description: '可选：最多返回条数，默认 8，最多 10' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 35000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'import_book_to_shelf',
    description:
      '把开放馆藏里的一本书真的导入到用户书架（服务端复核官方记录与版权，只有公版/开放许可的官方 PDF 或全文能进站内）。必须先用 search_open_catalog 搜到、且那条结果标了可导入，再把它的 source 与 externalId/identifier/pageTitle/doi 原样带上。用户没点头别导入；导入失败（版权没确认/只有官网阅读/下载失败）如实告诉用户原因，绝不假装导入成功。要登录。',
    paramsSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: '搜索结果里的 source，如 gutenberg / archive / turath / arxiv' },
        externalId: { type: 'string', description: '搜索结果里的 externalId（多数源用这个定位）' },
        identifier: { type: 'string', description: '搜索结果里的 identifier（如有）' },
        pageTitle: { type: 'string', description: '搜索结果里的 pageTitle（维基文库类用）' },
        doi: { type: 'string', description: '搜索结果里的 doi（学术源如有）' },
        language: { type: 'string', description: '可选：语言，如 ar / en / zh' },
      },
      required: ['source'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 120000,
    quotaCost: 2,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'save_word_to_vocab',
    description:
      '把一个词存进用户的生词本（进语言中心的 FSRS 复习排期，到期会回来复习）。用户说「存一下/记住这个词/加到生词本」时用；查词后用户想记住也用这个。可带 definition（中文义）与 context（原句）。要登录。',
    paramsSchema: {
      type: 'object',
      properties: {
        word: { type: 'string', description: '要存的词或短语' },
        lang: { type: 'string', description: '语言代码：ar 阿拉伯语 / en 英语 / zh 中文，默认 ar' },
        definition: { type: 'string', description: '可选：中文义' },
        context: { type: 'string', description: '可选：这个词所在的原句' },
      },
      required: ['word'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 15000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'search_music',
    description:
      '在音乐中心的多源曲库里搜歌，返回歌名与歌手。用户问「有没有 X 的歌/找一首 X」时先用这个确认真有；要真的放出来用 control_music_player。没搜到就如实说没找到，别编歌名。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '歌名、歌手或关键词' },
        limit: { type: 'number', description: '可选：最多返回首数，默认 8，最多 15' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 25000,
    quotaCost: 1,
    enabled: false, // 2026-12-11 生图与音乐下线：停用，代码保留
    source: 'agent-orchestrator',
  },
  // ---- ONE LEARNING LOOP 跨模块闭环工具（图书馆 ↔ 语言中心 ↔ AI 中心）----
  {
    name: 'get_learning_loop_status',
    description:
      '查看用户在「图书馆」近期阅读的书目/章节/高亮笔记、「语言中心」的生词总数/到期复习数/错题，以及「AI 中心」待完成复习卷与定时出卷计划。当用户问「我最近读了什么书/语言中心有多少词要复习/我有几套复习卷/看看我的学习闭环」时必须先调本工具真查。',
    paramsSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    timeoutMs: 12000,
    quotaCost: 0,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'generate_review_papers',
    description:
      '根据用户在图书馆读过的内容与语言中心收藏的生词/错题，立即在服务端生成 1 到 3 套结构化复习卷（默认 3 套：词汇精测卷、书库阅读理解卷、综合实战卷），持久化保存并推送到「动态与复习卷」面板供用户在线作答与自动批改。当用户说「给我出几套复习卷/考考我最近学的/生成测试卷」时调用。要登录。',
    paramsSchema: {
      type: 'object',
      properties: {
        count: { type: 'number', description: '可选：生成套数，1 到 3 套，默认 3 套' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 45000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'send_library_word_to_language',
    description:
      '把用户在图书馆或阅读中遇到的不认识的词直接送入语言中心（FSRS 间隔复习队列）并绑定所属书名与原句语境，同步纳入 AI 中心后续复习卷素材。要登录。',
    paramsSchema: {
      type: 'object',
      properties: {
        word: { type: 'string', description: '要加入语言中心的生词或短语' },
        lang: { type: 'string', description: '可选：语言代码如 ar / en / zh / fr / ja，不传则自动识别' },
        bookTitle: { type: 'string', description: '可选：来源书名' },
        chapterTitle: { type: 'string', description: '可选：来源章节' },
        context: { type: 'string', description: '可选：该词在书中的原句语境' },
        definition: { type: 'string', description: '可选：中文释义' },
      },
      required: ['word'],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 20000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'configure_review_schedule',
    description:
      '修改服务端自动定时出卷计划（开启或暂停、出卷周期、推送时间、每次发几套复习卷）。当用户说「每天晚上8点给我发2套复习卷」「每周给我出一套测试」「暂停自动发复习卷」时调用。要登录。',
    paramsSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: '可选：true 开启，false 暂停' },
        cadence: {
          type: 'string',
          description: '可选：周期 daily（每天）/ every_2_days（每2天）/ every_3_days（每3天）/ weekly（每周）',
        },
        hourOfDay: { type: 'number', description: '可选：推送小时 0 到 23（如晚上 8 点传 20）' },
        papersPerBatch: { type: 'number', description: '可选：每次推送套数 1 到 3' },
      },
      required: [],
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    timeoutMs: 12000,
    quotaCost: 0,
    enabled: true,
    source: 'agent-orchestrator',
  },
  // ---- ONE LIBRARY INTELLIGENCE 图书馆工具（ONE_LIBRARY_INTEL 开关控制是否出现在文字侧清单）----
  ...LIBRARY_INTEL_TOOL_DEFS,
  // ---- ONE LANGUAGE INTELLIGENCE 语言工具（ONE_LANGUAGE_INTEL 开关控制是否出现在文字侧清单）----
  ...LANGUAGE_INTEL_TOOL_DEFS,
  // Quiet media playback: internal-only tool, no user-facing tool menu.
  ...LIVE_MEDIA_TOOL_DEFS,
  // ---- ONE AI CENTER 2.0 统一运行时工具（真浏览器池、隔离工作区代码与命令、后台任务队列、工具目录自省）----
  {
    name: 'browser_session',
    category: 'browser',
    description:
      '控制持久化真 Chromium 浏览器会话（支持多标签页 newTab/switchTab/closeTab/listTabs、跳转 goto、点击 click、输入 fill/type、按键 press、滚动 scroll、等待 waitFor、正文提取 extractText、截图 screenshot、下载 download、上传 upload、后退 goBack、刷新 reload）。同一 sessionId 连续调用自动复用已打开的浏览器上下文与 Cookie，速度比冷启动快 5 倍以上。',
    paramsSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '可选：会话 ID（默认 default），同 ID 复用同一浏览器上下文与标签页' },
        url: { type: 'string', description: '可选：快捷打开的 http/https 网址（若未传 actions 将自动打开并提取文本）' },
        actions: {
          type: 'array',
          description: '动作数组，每项含 type（goto/click/fill/type/press/scroll/waitFor/waitMs/extractText/screenshot/accessibility/download/upload/newTab/switchTab/closeTab/listTabs/goBack/reload）及对应参数',
          items: { type: 'object' },
        },
        closeAfter: { type: 'boolean', description: '可选：执行后关闭会话释放资源（默认 false 保持会话复用）' },
        timeoutMs: { type: 'number', description: '可选：超时毫秒数（2000–60000，默认 30000）' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        backend: { type: 'string' },
        sessionId: { type: 'string' },
        reusedSession: { type: 'boolean' },
        httpStatus: { type: 'number' },
        title: { type: 'string' },
        finalUrl: { type: 'string' },
        results: { type: 'array' },
        tabs: { type: 'array' },
        imageBase64: { type: 'string' },
        durationMs: { type: 'number' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    // 纯导航/阅读可自主执行；可能提交页面动作或传输文件的行为先确认。
    requiresConfirmFor: (args) => Array.isArray(args?.actions) && args.actions.some((a: any) =>
      ['click', 'fill', 'type', 'press', 'upload', 'download'].includes(String(a?.type || '').toLowerCase())
    ),
    requiresAuth: false,
    timeoutMs: 45000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 300, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'workspace_exec',
    category: 'container',
    description:
      '在用户隔离工作区（或 Docker/VPS 加固容器）内执行受控白名单命令：运行工作区内 node <script.js/.mjs>、python3 <script.py>、npm run test/build/lint、npx tsc --noEmit、git status/log/diff/branch、date/uname/whoami/ls/cat 等。支持 command 字符串或 cmd+args 形式，返回真实退出码、脱敏 stdout/stderr、耗时与执行后端。',
    paramsSchema: {
      type: 'object',
      properties: {
        cmd: { type: 'string', description: '白名单命令名（如 node / python3 / npm / npx / git / date / ls / cat）' },
        args: { type: 'array', items: { type: 'string' }, description: '参数数组（不经 shell 拼接）' },
        command: { type: 'string', description: '可选：简写命令字符串（如 "python3 analyze.py"），会自动拆分为 cmd+args 并走同一白名单校验' },
        timeoutMs: { type: 'number', description: '可选：超时毫秒数（1000–120000，默认 30000）' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        exitCode: { type: 'number' },
        stdout: { type: 'string' },
        stderr: { type: 'string' },
        backend: { type: 'string' },
        aborted: { type: 'boolean' },
        durationMs: { type: 'number' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    requiresAuth: true,
    timeoutMs: 60000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'workspace_project',
    category: 'container',
    description:
      '管理用户隔离项目工作区内的文件与目录：list（列文件）、read（读文件）、write（写/建文件）、edit（精准查找替换编辑）、search（全文搜索代码/文档）、mkdir（建目录）、usage（查用量）、delete（删除，需确认）。路径严格围栏在当前用户工作区内，禁止穿越和 .env 访问。',
    paramsSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: '操作：list | read | write | edit | search | mkdir | usage | delete' },
        path: { type: 'string', description: '工作区内相对路径（list/usage/search 可省略）' },
        content: { type: 'string', description: 'write 时的文件内容' },
        find: { type: 'string', description: 'edit 时要查找的原始片段' },
        replace: { type: 'string', description: 'edit 时替换后的新片段' },
        replaceAll: { type: 'boolean', description: 'edit 时是否替换全部匹配项' },
        query: { type: 'string', description: 'search 时的搜索关键词' },
        recursive: { type: 'boolean', description: 'list 时是否递归列出子目录' },
      },
      required: ['action'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        action: { type: 'string' },
        path: { type: 'string' },
        entries: { type: 'array' },
        content: { type: 'string' },
        matches: { type: 'array' },
        replacements: { type: 'number' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    requiresAuth: true,
    requiresConfirmFor: (args) => String(args?.action || '').trim().toLowerCase() === 'delete',
    timeoutMs: 15000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 200, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'background_task',
    category: 'system',
    description:
      '查看、提交、查询或取消 ONE 后台任务队列中的异步任务（list 列出当前用户的后台任务、status 查询某任务详情、enqueue 提交新的后台任务、cancel 取消运行中/排队中的任务）。',
    paramsSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: '操作：list | status | enqueue | cancel' },
        taskId: { type: 'string', description: 'status 或 cancel 时的任务 ID' },
        goal: { type: 'string', description: 'enqueue 时的任务目标说明' },
        kind: { type: 'string', description: 'enqueue 时的任务类型（默认 general）' },
        limit: { type: 'number', description: 'list 时返回数量上限（默认 15）' },
      },
      required: ['action'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        action: { type: 'string' },
        task: { type: 'object' },
        tasks: { type: 'array' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'write',
    requiresAuth: true,
    timeoutMs: 15000,
    retryPolicy: { maxRetries: 1, baseDelayMs: 200, retryable: true },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'tool_catalog',
    category: 'system',
    description:
      '查询 ONE AI Center 统一工具注册表：按分类（browser/container/research/file/system/app）列出所有真实可用工具、当前后端可用状态、权限要求与实时 P50/P95 延迟统计。',
    paramsSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: '可选：按分类筛选 browser | container | research | file | system | app' },
        onlyAvailable: { type: 'boolean', description: '可选：仅返回当前环境立即可用的工具' },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        total: { type: 'number' },
        availableCount: { type: 'number' },
        tools: { type: 'array' },
      },
    },
    executor: 'server',
    channels: ['text', 'voice'],
    sideEffect: 'read',
    requiresAuth: false,
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

const textOnlyToolMap = new Map(TEXT_ONLY_TOOL_DEFS.map((d) => [d.name, d]));

export function getToolDef(name: string): ToolDef | undefined {
  return voiceToolMap.get(name) || textOnlyToolMap.get(name) || clientActionMap.get(name);
}

export function isServerVoiceTool(name: string): boolean {
  const def = voiceToolMap.get(name) || textOnlyToolMap.get(name);
  return Boolean(def && def.executor === 'server' && def.enabled && def.channels.includes('voice'));
}

const VOICE_TEACHER_DISTILL_TOOLS = new Set(['github_read', 'workspace_files', 'memory_search']);
const VOICE_TOOLBOX_TOOLS = new Set(['generate_image_file', 'set_reminder', 'download_file']);
const VOICE_VPS_TOOLS = new Set(['vps_net_diag', 'vps_browser_act', 'vps_run_command']);
const VOICE_OSS_TOOLS = new Set(['recent_trends', 'fetch_page_text', 'read_workspace_document']);
const VOICE_SITE_TOOLS = new Set([
  'dictionary_lookup', 'translate_text', 'search_open_catalog',
  'import_book_to_shelf', 'save_word_to_vocab', 'search_music',
  'get_learning_loop_status', 'generate_review_papers',
  'send_library_word_to_language', 'configure_review_schedule',
]);
const VOICE_OSIRIS_TOOLS = new Set(['flight_lookup', 'earthquake_lookup', 'news_live']);
// OSIRIS 第二批九工具：每工具一个中央开关（默认开）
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

// 公开数据第三批 22 工具：每工具一个中央开关（默认开）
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

export function isAlignedToolSwitchOn(name: string): boolean {
  if (VOICE_TEACHER_DISTILL_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AI_TEACHER_DISTILL');
  if (name === 'github_write') return isOneAiSwitchOn('ONE_GITHUB_WRITE');
  if (VOICE_TOOLBOX_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AI_TOOLBOX');
  if (VOICE_VPS_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AGENT_WORKSPACE');
  if (VOICE_OSS_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AI_OSS_TOOLS');
  if (VOICE_SITE_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AI_SITE_TOOLS');
  if (VOICE_OSIRIS_TOOLS.has(name)) return isOneAiSwitchOn('ONE_AI_OSIRIS_TOOLS');
  if (OSIRIS2_TOOL_SWITCH[name]) return isOneAiSwitchOn(OSIRIS2_TOOL_SWITCH[name]);
  if (OSIRIS3_TOOL_SWITCH[name]) return isOneAiSwitchOn(OSIRIS3_TOOL_SWITCH[name]);
  if ((LIBRARY_INTEL_TOOL_NAMES as readonly string[]).includes(name)) return isLibraryIntelEnabled();
  if ((LANGUAGE_INTEL_TOOL_NAMES as readonly string[]).includes(name)) return isLanguageIntelEnabled();
  return true;
}

// O(1) deduped tool list cache (Phase 7: eliminates repeated registry scans)
let cachedDedupedTools: ToolDef[] | null = null;
let cachedTextChannelTools: ToolDef[] | null = null;
let cachedVoiceChannelTools: ToolDef[] | null = null;

// 2026-12-11 用户定版：生图、音乐与视频功能下线（代码保留、只停用）。
// 下线工具：generate_image（客户端生图）、generate_image_file（服务端直连生图）、
// set_companion_avatar（换形象也要生图）、search_music、control_music_player、play_music、show_generated_image、
// watch_cinema_video、search_movies、control_youtube、make_video（视频：看视频/搜剧/播控/做视频）。
export const DISABLED_TOOL_NAMES = new Set([
  'generate_image',
  'set_companion_avatar',
  'search_music',
  'control_music_player',
  'play_music',
  'show_generated_image',
  'watch_cinema_video',
  'search_movies',
  'control_youtube',
  'make_video',
]);

function buildDedupedTools(): ToolDef[] {
  if (cachedDedupedTools) return cachedDedupedTools;
  const seen = new Set<string>();
  const all: ToolDef[] = [];
  for (const d of [...VOICE_TOOL_DEFS, ...TEXT_ONLY_TOOL_DEFS, ...CLIENT_ACTION_DEFS]) {
    if (seen.has(d.name)) continue;
    if (DISABLED_TOOL_NAMES.has(d.name)) continue; // 2026-12-11 生图与音乐下线
    seen.add(d.name);
    all.push(d);
  }
  cachedDedupedTools = all;
  cachedTextChannelTools = all.filter((d) => d.channels.includes('text'));
  cachedVoiceChannelTools = all.filter((d) => d.channels.includes('voice'));
  return all;
}

export function listTools(channel?: ToolChannel): ToolDef[] {
  const all = buildDedupedTools();
  if (channel === 'text') return cachedTextChannelTools || [];
  if (channel === 'voice') return cachedVoiceChannelTools || [];
  return all;
}

const BROWSER_CATEGORY_SET = new Set([
  'browser_session', 'vps_browser_act', 'open_browser', 'close_browser',
  'browser_and_search', 'control_browser', 'control_youtube', 'interact_with_page',
]);
const CONTAINER_CATEGORY_SET = new Set([
  'workspace_exec', 'workspace_project', 'vps_run_command', 'vps_net_diag', 'github_write',
]);
const RESEARCH_CATEGORY_SET = new Set([
  'web_research', 'lookup_live_knowledge', 'recent_trends', 'fetch_page_text', 'github_read', 'start_research',
  'flight_lookup', 'earthquake_lookup', 'news_live',
  'weather_radar', 'public_camera', 'satellite_pass', 'conflict_map', 'transit_arrivals',
  'prayer_times', 'parcel_lookup', 'nearby_places', 'flight_price',
  'quran_lookup', 'fx_convert', 'gold_price', 'air_quality', 'sun_times', 'world_clock',
  'unit_convert', 'arabic_conjugation', 'etymology_lookup', 'recipe_lookup', 'space_weather',
  'crypto_price', 'vuln_intel', 'sanctions_lookup', 'fire_hotspots', 'cinema_listings',
  'hotel_search', 'jordan_fuel_price', 'stock_quote', 'route_planner', 'satellite_view',
  'map_explorer',
]);
const FILE_CATEGORY_SET = new Set([
  'workspace_files', 'create_file', 'download_file', 'read_workspace_document',
]);
const SYSTEM_CATEGORY_SET = new Set([
  'background_task', 'tool_catalog', 'recall_or_save_memory', 'memory_search',
  'set_reminder', 'device_action', 'control_appearance', 'navigate_to_space',
]);

export function inferToolCategory(def: ToolDef): ToolCategory {
  if (def.category) return def.category;
  if (BROWSER_CATEGORY_SET.has(def.name)) return 'browser';
  if (CONTAINER_CATEGORY_SET.has(def.name)) return 'container';
  if (RESEARCH_CATEGORY_SET.has(def.name)) return 'research';
  if (FILE_CATEGORY_SET.has(def.name)) return 'file';
  if (SYSTEM_CATEGORY_SET.has(def.name)) return 'system';
  return 'app';
}

export function resolveToolRetryPolicy(def: ToolDef): ToolRetryPolicy {
  if (def.retryPolicy) return def.retryPolicy;
  if (def.sideEffect === 'read') {
    return { maxRetries: 2, baseDelayMs: 250, retryable: true };
  }
  if (def.sideEffect === 'external' || def.requiresConfirm) {
    return { maxRetries: 0, baseDelayMs: 0, retryable: false };
  }
  return { maxRetries: 1, baseDelayMs: 200, retryable: true };
}

export function probeToolAvailability(def: ToolDef): ToolAvailability {
  if (!def.enabled) {
    return { available: false, status: 'unavailable', reason: '工具当前已关闭（enabled=false）。' };
  }
  if (VOICE_VPS_TOOLS.has(def.name)) {
    const vps = remoteContainerStatusCached();
    if (vps?.available) {
      return { available: true, status: 'available', reason: 'VPS 远程容器服务在线。', backend: 'remote-vps' };
    }
    if (!vps && remoteContainerConfig().configured) {
      return { available: false, status: 'degraded', reason: 'VPS 连接状态正在探测；本轮最多尝试一次，失败后请停止重试。', backend: 'remote-vps' };
    }
    return {
      available: false,
      status: 'unavailable',
      reason: vps?.reason || 'VPS 容器服务未配置。',
      backend: 'remote-vps',
    };
  }
  if (def.name === 'browser_session') {
    const cdp = (process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim();
    if (cdp) {
      return { available: true, status: 'available', reason: 'CDP 真浏览器已配置。', backend: 'cdp' };
    }
    const bin = findChromiumBinary();
    if (bin) {
      return { available: true, status: 'available', reason: '本机 Playwright Chromium 池已就绪。', backend: 'local-playwright' };
    }
    const vps = remoteContainerStatusCached();
    if (vps?.available) {
      return { available: true, status: 'available', reason: 'VPS 远程真浏览器在线。', backend: 'remote-vps' };
    }
    if (!vps && remoteContainerConfig().configured) {
      return { available: false, status: 'degraded', reason: '本机 Chromium 不可用，VPS 连接状态正在探测；本轮最多尝试一次。', backend: 'remote-vps' };
    }
    return { available: false, status: 'unavailable', reason: vps?.reason || '未检测到可用 Chromium 浏览器二进制或 VPS 远程浏览器。' };
  }
  if (def.name === 'workspace_exec') {
    const b = workspaceBackend();
    return {
      available: true,
      status: 'available',
      reason: b === 'remote' ? 'VPS 远程加固容器可用。' : b === 'container' ? '本机 Docker 容器可用。' : '本机隔离工作区进程围栏可用。',
      backend: b,
    };
  }
  return {
    available: true,
    status: 'available',
    reason: def.executor === 'client' ? '前端客户端动作通道已注册。' : '服务端执行器已就绪。',
    backend: def.executor,
  };
}

export function listUnifiedToolCatalog(opts?: {
  channel?: ToolChannel;
  category?: ToolCategory;
  onlyAvailable?: boolean;
}): UnifiedToolDescriptor[] {
  const defs = listTools(opts?.channel);
  const out: UnifiedToolDescriptor[] = [];
  for (const d of defs) {
    const category = inferToolCategory(d);
    if (opts?.category && category !== opts.category) continue;
    const availability = probeToolAvailability(d);
    if (opts?.onlyAvailable && !availability.available) continue;
    const defaultOutputSchema: ToolJsonSchema = d.outputSchema || {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        summary: { type: 'string' },
        error: { type: 'string' },
      },
    };
    out.push({
      id: d.id || `one.${category}.${d.name}`,
      name: d.name,
      category,
      description: d.description,
      inputSchema: d.paramsSchema,
      outputSchema: defaultOutputSchema,
      executor: d.executor,
      channels: d.channels,
      permissions: {
        requiresAuth: Boolean(d.requiresAuth),
        bossOnly: Boolean(d.bossOnly || d.name === 'github_write'),
        coupleOnly: Boolean(d.coupleOnly),
        requiresConfirm: Boolean(d.requiresConfirm || typeof d.requiresConfirmFor === 'function'),
        sideEffect: d.sideEffect,
      },
      timeoutMs: d.timeoutMs,
      retryPolicy: resolveToolRetryPolicy(d),
      quotaCost: d.quotaCost,
      enabled: d.enabled,
      source: d.source,
      availability,
      metrics: getToolMetrics(d.name),
    });
  }
  return out;
}

/** 开关：2026-11-28 起默认开（见 oneAiSwitches.ts），环境变量 =0 可关。开 → 语音声明由注册表生成；关 → aiLiveTools 手写数组。 */
export function isToolRegistryEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_TOOL_REGISTRY');
}

const JSON_TYPE_TO_GEMINI: Record<string, Type> = {
  object: Type.OBJECT,
  string: Type.STRING,
  number: Type.NUMBER,
  integer: Type.INTEGER,
  boolean: Type.BOOLEAN,
  array: Type.ARRAY,
  null: Type.NULL,
};

function toGeminiSchema(schema: ToolJsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type') {
      out.type = JSON_TYPE_TO_GEMINI[String(value).toLowerCase()] || Type.STRING;
    } else if (key === 'properties' && value && typeof value === 'object') {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(value as Record<string, ToolJsonSchema>)) {
        props[pk] = toGeminiSchema(pv);
      }
      out.properties = props;
    } else if (key === 'items' && value && typeof value === 'object') {
      out.items = toGeminiSchema(value as ToolJsonSchema);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * 由注册表生成 Gemini FunctionDeclaration[]。
 * 原 31 个语音工具与手写数组逐字一致（verify 脚本 diff 核对）；2026-11-29 起
 * 语音通道再并入 TEXT_ONLY_TOOL_DEFS 里 channels 含 voice 的服务端工具
 * （vps 三工具、github_read/write、workspace_files、memory_search、工具中心四件、
 * 图书馆 6、语言 7），按与文字侧同口径的开关过滤（isAlignedToolSwitchOn）。
 * 同名去重：语音 def 优先（与 getToolDef 优先级一致）。
 */
export function toGeminiDeclarations(channel: ToolChannel = 'voice'): FunctionDeclaration[] {
  const seen = new Set<string>();
  const defs: ToolDef[] = [];
  for (const d of [...VOICE_TOOL_DEFS, ...TEXT_ONLY_TOOL_DEFS]) {
    if (seen.has(d.name)) continue;
    if (DISABLED_TOOL_NAMES.has(d.name)) continue; // 2026-12-11 生图与音乐下线
    if (!d.enabled || !d.channels.includes(channel)) continue;
    if (channel === 'voice' && !voiceToolMap.has(d.name) && !isAlignedToolSwitchOn(d.name)) continue;
    seen.add(d.name);
    defs.push(d);
  }
  return defs.map(
    (d) =>
      ({
        name: d.name,
        description: d.description,
        parameters: toGeminiSchema(d.paramsSchema),
      }) as unknown as FunctionDeclaration
  );
}

function primitiveTypeOk(expected: string, value: unknown): boolean {
  switch (expected) {
    case 'string':
      return typeof value === 'string';
    case 'number':
    case 'integer':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    default:
      return true;
  }
}

/**
 * 参数校验：required 字段必须存在且非空、已声明字段的原始类型须匹配。
 * 额外字段放行（现状有额外字段的合法产出，如 open_book_action 的 action），
 * 不校验枚举字面值（描述文本即约定，现状有 mode:'search' 等历史值）。
 */
export function validateToolArgs(
  def: ToolDef | undefined,
  args: Record<string, unknown> | undefined | null
): ToolValidationResult {
  if (!def) return { ok: false, errors: ['unknown_tool'] };
  const errors: string[] = [];
  const a = args || {};
  const schema = def.paramsSchema || {};
  const props = schema.properties || {};
  for (const req of schema.required || []) {
    const v = a[req];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      errors.push(`missing_required:${req}`);
    }
  }
  for (const [key, propSchema] of Object.entries(props)) {
    const v = a[key];
    if (v === undefined || v === null) continue;
    const expected = String(propSchema?.type || '').toLowerCase();
    if (expected && !primitiveTypeOk(expected, v)) {
      errors.push(`type_mismatch:${key}:${expected}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateToolCallByName(
  name: string,
  args: Record<string, unknown> | undefined | null
): ToolValidationResult {
  return validateToolArgs(getToolDef(name), args);
}

/**
 * clientActions 校验过滤：type 必须已登记；未登记的丢弃（防前端收到未知动作）。
 * 现有产出类型已全部登记，正常路径行为不变。
 */
export function filterValidClientActions<T extends { type?: unknown }>(actions: T[]): T[] {
  if (!Array.isArray(actions)) return [];
  return actions.filter((a) => typeof a?.type === 'string' && clientActionMap.has(a.type));
}

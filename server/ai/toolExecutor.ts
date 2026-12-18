/**
 * ONE 自主智能体执行核心 · 里程碑① 工具执行器（ToolExecutor）
 *
 * 语音侧 9 个服务端工具的 handler 从 aiLiveWs.ts 大分支原样迁移到这里，
 * 逻辑与回包形状与迁移前逐字一致；执行器统一做参数校验（记录不拦截，
 * 保持旧链路行为）、计时与 ai_tool_audit 审计写入（只写，失败不影响执行）。
 * 客户端工具仍由 aiLiveWs 下发 tool_call 事件，本执行器不接管。
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { aiMemoryStore } from './memoryStore.ts';
import { memoryService } from '../agentMemory/memoryService.ts';
import { store, isBossUser } from '../store.ts';
import { guardToolExecution, isSentinelEnabled } from '../agentSecurity/sentinel.ts';
import {
  getPartnerPresence,
  isFixedMember,
  isPartnerOnline,
  partnerLabelFor,
  sendPartnerDelivery,
} from '../partnerPresence.ts';
import { answerWithLiveKnowledge } from '../liveKnowledge.ts';
import {
  detectRemoteContainerBackend,
  remoteBrowserAct,
  remoteContainerConfig,
  remoteContainerStatusCached,
  remoteNetDiag,
  type RemoteBrowserAction,
} from '../agentWorkspace/remoteContainerRunner.ts';
import { ALLOWED_COMMANDS_SUMMARY, runCommand } from '../agentWorkspace/commandRunner.ts';
import {
  WorkspaceError,
  deleteFile as wsDeleteFile,
  editFile as wsEditFile,
  listFiles as wsListFiles,
  mkdir as wsMkdir,
  readFile as wsReadFile,
  searchFiles as wsSearchFiles,
  usage as wsUsage,
  writeFile as wsWriteFile,
} from '../agentWorkspace/workspaceService.ts';
import {
  closeBrowserSession,
  detectPlaywright,
  runPlaywrightActions,
  type PlaywrightAction,
} from '../agentBrowser/playwright.ts';
import {
  cancel as cancelRuntimeTask,
  enqueue as enqueueRuntimeTask,
  getTask as getRuntimeTask,
  listTasks as listRuntimeTasks,
} from '../agentRuntime/taskQueue.ts';
import { fetchAndExtract, searchWebProviders } from '../webFetcher.ts';
import { earthquakeLookupTool, flightLookupTool, newsLiveTool, rememberLastFlightQuery, type LiveFlightQuery } from './osirisTools.ts';
import {
  cardFromResult,
  conflictMapTool,
  flightPriceTool,
  nearbyPlacesTool,
  parcelLookupTool,
  prayerTimesTool,
  publicCameraTool,
  rememberOsirisCard,
  satellitePassTool,
  transitArrivalsTool,
  weatherRadarTool,
} from './osirisTools2.ts';
import {
  configureReviewScheduleTool,
  generateReviewPapersTool,
  getLearningLoopStatusTool,
  sendLibraryWordToLanguageTool,
} from '../learningLoop/tools.ts';
import {
  airQualityTool,
  arabicConjugationTool,
  cinemaListingsTool,
  cryptoPriceTool,
  etymologyLookupTool,
  fireHotspotsTool,
  fxConvertTool,
  goldPriceTool,
  hotelSearchTool,
  jordanFuelPriceTool,
  mapExplorerTool,
  quranLookupTool,
  recipeLookupTool,
  routePlannerTool,
  sanctionsLookupTool,
  satelliteViewTool,
  spaceWeatherTool,
  stockQuoteTool,
  sunTimesTool,
  unitConvertTool,
  vulnIntelTool,
  worldClockTool,
} from './osirisTools3.ts';
import { solvePrecisionQuery } from '../../src/utils/precisionSolver.ts';
import {
  assertSafePublicUrl,
  readResponseBufferWithLimit,
  resolveConfinedFilePath,
  safePublicFetch,
} from '../urlSafety.ts';
import { oneAiDb } from '../oneAi/db.ts';
import {
  completeOrCancelUnifiedTask,
  createOrReuseUnifiedTask,
  listUnifiedTasksForUser,
  recordUnifiedTaskCheckpoint,
  resumeUnifiedTask,
  type UnifiedTaskChannel,
} from '../agentRuntime/unifiedTaskStore.ts';
import {
  getToolDef,
  listUnifiedToolCatalog,
  validateToolArgs,
  type ToolCategory,
} from './toolRegistry.ts';
import { markToolExecutionStart, recordToolExecutionResult } from './toolMetrics.ts';
import { redactSecrets } from './executionTrace.ts';
import { activityDoneLabelForTool, activityLabelForTool } from './activityLabel.ts';
import {
  dictionaryLookupTool,
  importBookToShelfTool,
  saveWordToVocabTool,
  searchMusicTool,
  searchOpenCatalogTool,
  translateTextTool,
} from './siteTools.ts';
import { isIpEchoUrl } from './ipEchoGuard.ts';
import { generateImageDirect, type ImageAspectRatio } from '../aiImageGenerator.ts';
import { resolveCompanionPersonaId } from './companionPersona.ts';
import {
  getPersonaStateStore,
  isPersonaStateEnabled,
  personaStateToVoiceEmotion,
} from './personaState.ts';
import { isSemanticMemoryEnabled } from './semanticMemory.ts';
import { fetchRealEnvironmentWeather } from '../environmentWeather.ts';
import {
  commitFilesToBranch,
  createGithubBranch,
  createGithubPullRequest,
  DEFAULT_GITHUB_REPO,
  GITHUB_WRITE_MAX_FILES,
  GITHUB_WRITE_MAX_FILE_BYTES,
  GITHUB_WRITE_MAX_TOTAL_BYTES,
  type GithubPrFile,
} from '../agentDeveloper/githubFlow.ts';
import { recordAudit } from '../agentSecurity/audit.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { isLibraryIntelEnabled } from '../libraryIntel/db.ts';
import { isLanguageIntelEnabled } from '../languageIntel/db.ts';
import { executeLiveMediaTool } from './liveMedia.ts';
// 开源技能接入（2026-12-01）：read_workspace_document 复用书库导入的文档解析器（PDF/DOCX/TXT/MD/HTML/EPUB）
import {
  detectFormat,
  parseDocx,
  parseEpub,
  parseHtml,
  parseMd,
  parsePdf,
  parseTxt,
} from '../libraryIntel/ingest.ts';
// markitdown 兜底（2026-12-01 Boss 批准）：read_workspace_document 遇到原生解析器
// 覆盖不了的格式时调 VPS one-markitdown 转 Markdown，失败回落原报错。
import { convertWithMarkitdown } from '../libraryIntel/markitdownClient.ts';
import { fetchWithLightpanda, fetchWithLightpandaService } from './lightpandaFetch.ts';

export interface VoiceToolContext {
  memberNumber?: string;
  uid: string;
  lang: string;
  authUserId?: string;
  urlProfileKey?: string;
  sessionId?: string;
  /** 里程碑③：自主执行任务 id（审计按任务核对用；语音链路不传，行为不变） */
  taskId?: string;
  /** Set false when a parent MCP/runtime envelope already records this execution. */
  unifiedTaskTracking?: boolean;
  /** 里程碑③：当前步序号（审计 step_index） */
  stepIndex?: number;
  /** 人格状态机（第二阶段）：伙伴名字/id（set_companion_emotion 对齐状态机用；不传则按编号解析） */
  aiName?: string;
  personaId?: string;
  /** ONE Sentinel：本次执行是否已经过上游确认门（文字执行器确认门/语音当场指令）；不传按未确认 */
  confirmed?: boolean;
  /** ONE Sentinel：行为者是否 Boss；不传时按 authUserId 查用户表推导 */
  isBoss?: boolean;
  sendToClient?: (payload: Record<string, unknown>) => void;
  /** 任务级取消信号（文字执行器注入；语音链路不传，行为不变） */
  signal?: AbortSignal;
}

type NormalizedVoiceToolContext = Omit<VoiceToolContext, 'urlProfileKey' | 'sendToClient'> & {
  urlProfileKey: string;
  sendToClient: (payload: Record<string, unknown>) => void;
};

type VoiceToolHandler = (
  args: Record<string, unknown>,
  ctx: NormalizedVoiceToolContext
) => Promise<Record<string, unknown>>;

/** 与 create_file 相同的工作区作用域推导（里程碑⑤ workspace_files 复用，口径一致） */
function resolveWorkspaceScopeId(ctx: VoiceToolContext): string {
  if (ctx.authUserId) {
    return `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
  }
  const ck = String(ctx.urlProfileKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
}

/** 工作区写/执行 Boss-only 判定（2026-12-12 C-SEC1）：ctx.isBoss 优先，缺省查用户表，00001 恒 Boss */
function actorIsBoss(ctx: VoiceToolContext): boolean {
  if (ctx.memberNumber === '00001') return true;
  if (typeof ctx.isBoss === 'boolean') return ctx.isBoss;
  const u = ctx.authUserId ? store.users.find((x) => x.id === ctx.authUserId) : undefined;
  return u ? isBossUser(u) : false;
}

function workspaceDownloadUrl(ctx: VoiceToolContext, safeName: string): string {
  const qs = !ctx.authUserId && ctx.urlProfileKey ? `?profileKey=${encodeURIComponent(ctx.urlProfileKey)}` : '';
  return `/api/ai/files/${encodeURIComponent(safeName)}${qs}`;
}

/**
 * 真网页截图落盘（2026-12-02 Boss 定版：呈现出来的必须是真实网页本身，
 * 不是 AI 识别出来的文字）。把真浏览器返回的 PNG 存进用户工作区，
 * 回 downloadUrl 供聊天界面把真页面画面直接呈现给用户；存失败回 '' 不挡主流程。
 */
function persistBrowserScreenshot(ctx: VoiceToolContext, imageBase64: unknown): string {
  try {
    if (typeof imageBase64 !== 'string' || imageBase64.length < 100) return '';
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return '';
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = resolveConfinedFilePath(dir, `browser-shot-${Date.now().toString(36)}.png`);
    if (!target) return '';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(target.resolvedPath, Buffer.from(imageBase64, 'base64'));
    return workspaceDownloadUrl(ctx, target.safeName);
  } catch {
    return '';
  }
}

/** ONE LIBRARY INTELLIGENCE：图书馆工具服务懒单例（开关开时才组装；DB 走 getLibraryDb 单例，与路由层共享同一连接） */
let libraryToolsPromise: Promise<{
  executeLibraryIntelTool: (
    name: string,
    args: Record<string, unknown>,
    ctx: { userId?: string; lang?: string },
  ) => Promise<Record<string, unknown> | null>;
}> | null = null;

function getLibraryIntelTools() {
  if (!libraryToolsPromise) {
    libraryToolsPromise = (async () => {
      const mod = await import('../libraryIntel/index.ts');
      const services = await mod.createLibraryIntelServices({});
      return services.tools;
    })();
  }
  return libraryToolsPromise;
}

function libraryIntelHandler(name: string): VoiceToolHandler {
  return async (args, ctx) => {
    if (!isLibraryIntelEnabled()) {
      return { ok: false, error: '图书馆智能功能还没开启（ONE_LIBRARY_INTEL 开关未打开）。' };
    }
    if (!ctx.authUserId) {
      return { ok: false, error: '需要先登录才能用图书馆工具。' };
    }
    const tools = await getLibraryIntelTools();
    const r = await tools.executeLibraryIntelTool(name, args, {
      userId: ctx.authUserId,
      lang: ctx.lang,
    });
    return r ?? { ok: false, error: '图书馆工具不存在。' };
  };
}

/** ONE LANGUAGE INTELLIGENCE：语言工具服务懒单例（开关开时才组装；DB 走 getLanguageDb 单例，与路由层共享同一连接） */
let languageToolsPromise: Promise<{
  executeLanguageIntelTool: (
    name: string,
    args: Record<string, unknown>,
    ctx: { userId?: string; lang?: string },
  ) => Promise<Record<string, unknown> | null>;
}> | null = null;

function getLanguageIntelTools() {
  if (!languageToolsPromise) {
    languageToolsPromise = (async () => {
      const mod = await import('../languageIntel/index.ts');
      const services = await mod.createLanguageIntelServices({});
      return services.tools;
    })();
  }
  return languageToolsPromise;
}

function languageIntelHandler(name: string): VoiceToolHandler {
  return async (args, ctx) => {
    if (!isLanguageIntelEnabled()) {
      return { ok: false, error: '语言智能功能还没开启（ONE_LANGUAGE_INTEL 开关未打开）。' };
    }
    if (!ctx.authUserId) {
      return { ok: false, error: '需要先登录才能用语言学习工具。' };
    }
    const tools = await getLanguageIntelTools();
    const r = await tools.executeLanguageIntelTool(name, args, {
      userId: ctx.authUserId,
      lang: ctx.lang,
    });
    return r ?? { ok: false, error: '语言工具不存在。' };
  };
}

const handlers: Record<string, VoiceToolHandler> = {
  // ONE LIBRARY INTELLIGENCE 图书馆工具（6 个，统一转发 libraryIntel/tools.ts；
  // ctx.userId 取 ctx.authUserId，无登录用户一律拒绝，不走 guest 共享）
  search_library: libraryIntelHandler('search_library'),
  ask_book: libraryIntelHandler('ask_book'),
  read_section: libraryIntelHandler('read_section'),
  make_study_cards: libraryIntelHandler('make_study_cards'),
  start_research: libraryIntelHandler('start_research'),
  library_progress: libraryIntelHandler('library_progress'),
  // Internal media action: returns a curated official broadcaster embed for inline playback.
  open_live_media: async (args) => executeLiveMediaTool(args),
  // ONE LANGUAGE INTELLIGENCE 语言工具（7 个，统一转发 languageIntel/tools.ts；
  // ctx.userId 取 ctx.authUserId，无登录用户一律拒绝，不走 guest 共享）
  language_learning_status: languageIntelHandler('language_learning_status'),
  language_arrange_review: languageIntelHandler('language_arrange_review'),
  language_analyze_writing: languageIntelHandler('language_analyze_writing'),
  language_explain_grammar: languageIntelHandler('language_explain_grammar'),
  language_create_study_task: languageIntelHandler('language_create_study_task'),
  language_progress_report: languageIntelHandler('language_progress_report'),
  language_from_book: languageIntelHandler('language_from_book'),
  // 站内工具接入（2026-12-01）：查词/翻译/开放馆藏搜索/导入书架/存生词/搜歌，
  // 统一转发 siteTools.ts（与站内接口同一条服务链）
  dictionary_lookup: async (args) => dictionaryLookupTool(args),
  translate_text: async (args) => translateTextTool(args),
  search_open_catalog: async (args) => searchOpenCatalogTool(args),
  import_book_to_shelf: async (args, ctx) =>
    importBookToShelfTool(args, { authUserId: ctx.authUserId, lang: ctx.lang, signal: ctx.signal }),
  save_word_to_vocab: async (args, ctx) =>
    saveWordToVocabTool(args, { authUserId: ctx.authUserId, lang: ctx.lang, signal: ctx.signal }),
  search_music: async (args) => searchMusicTool(args),
  // ONE LEARNING LOOP 跨模块学习闭环工具（图书馆 ↔ 语言中心 ↔ AI 中心）
  get_learning_loop_status: async (args, ctx) =>
    getLearningLoopStatusTool(args, { authUserId: ctx.authUserId, lang: ctx.lang }),
  generate_review_papers: async (args, ctx) =>
    generateReviewPapersTool(args, { authUserId: ctx.authUserId, lang: ctx.lang }),
  send_library_word_to_language: async (args, ctx) =>
    sendLibraryWordToLanguageTool(args, { authUserId: ctx.authUserId, lang: ctx.lang }),
  configure_review_schedule: async (args, ctx) =>
    configureReviewScheduleTool(args, { authUserId: ctx.authUserId, lang: ctx.lang }),
  // 天气（2026-11-28 Boss 验收未过修复）：复用站内免费天气服务 Open-Meteo，
  // 问天气先调本工具拿真实数据，不再走通用抓网页（weather.com.cn 抓取不稳）。
  get_weather: async (args, ctx) => {
    const city = typeof args.city === 'string' ? args.city.trim().slice(0, 80) : '';
    try {
      const snap = await fetchRealEnvironmentWeather({ city: city || undefined, lang: ctx.lang });
      if (city && snap.locationSource === 'default') {
        return {
          ok: false,
          error: `没找到「${city}」这个地方的天气数据（地名没匹配上），请跟用户确认地名写法，或提议打开天气网站看。不要只说网络有问题。`,
        };
      }
      return {
        ok: true,
        location: snap.locationName,
        locationSource: snap.locationSource,
        temperatureC: snap.temperatureC,
        conditionZh: snap.conditionZh,
        conditionEn: snap.conditionEn,
        humidityPct: snap.humidityPct,
        windSpeedKmh: snap.windSpeedKmh,
        cloudCoverPct: snap.cloudCoverPct,
        precipitationMm: snap.precipitationMm,
        isDay: snap.isDay,
        observedAt: snap.observedAt,
        timezone: snap.timezone,
        source: 'Open-Meteo（站内免费天气服务）',
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        error: `天气服务这次没拿到数据，真实原因：${reason}。请如实告诉用户原因并提议打开天气网站看，不要只说「网络有点问题」。`,
      };
    }
  },

  check_partner_activity: async (_args, ctx) => {
    const presence = getPartnerPresence(ctx.memberNumber);
    return { ok: presence.ok, partnerLabel: presence.partnerLabel, status: presence.status, online: presence.online };
  },

  send_to_partner: async (args, ctx) => {
    const kindRaw = String(args.kind || '').trim();
    if (kindRaw === 'voice-call' || kindRaw === 'video-call') {
      // 真打电话：工具在服务器执行，通话必须由用户自己这台设备发起。
      // 通过实时语音的 WS 通道把「拨号」动作下发给调用方客户端，
      // 客户端收到后走夫妻通话引擎真拨号，对方任何页面弹接/不接。
      if (!isFixedMember(ctx.memberNumber)) {
        return { ok: false, error: '只有夫妻定制款（001/002）能打电话，这个账号没有这个功能。' };
      }
      const video = kindRaw === 'video-call';
      ctx.sendToClient({ type: 'couple_call_start', video });
      return {
        ok: true,
        action: 'calling',
        video,
        partnerOnline: isPartnerOnline(ctx.memberNumber),
        partnerLabel: partnerLabelFor(ctx.memberNumber),
        status: video ? '正在拨打视频电话' : '正在拨打语音电话',
      };
    }
    const sent = sendPartnerDelivery(ctx.memberNumber, {
      kind: args.kind,
      text: args.text,
      bookId: args.bookId,
      bookTitle: args.bookTitle,
      songTitle: args.songTitle,
      songArtist: args.songArtist,
      tab: args.tab,
    });
    return { ok: sent.ok, partnerOnline: sent.partnerOnline, partnerLabel: sent.partnerLabel, status: sent.status };
  },

  set_companion_emotion: async (args, ctx) => {
    let emotion = typeof args.emotion === 'string' ? args.emotion : 'calm';
    let intensity = typeof args.intensity === 'number' ? args.intensity : 0.75;
    let source = 'model';
    let personaStateName: string | undefined;
    // 人格状态机（第二阶段）：开关开时以状态机为准生成情绪指令，
    // 模型自报的情绪只作兜底（无状态记录/解析不到伙伴时）。关时行为与改动前一致。
    if (isPersonaStateEnabled()) {
      try {
        const personaId =
          ctx.personaId ||
          resolveCompanionPersonaId({ memberNumber: ctx.memberNumber, aiName: ctx.aiName });
        const record = personaId ? getPersonaStateStore().getState(ctx.uid, personaId) : null;
        if (record) {
          emotion = personaStateToVoiceEmotion(record.state);
          intensity = record.intensity;
          source = 'persona_state';
          personaStateName = record.state;
        }
      } catch {
        // 状态机故障不阻断情绪下发
      }
    }
    ctx.sendToClient({
      type: 'emotion',
      emotion,
      intensity,
      reason: typeof args.reason === 'string' ? args.reason : '',
      ...(personaStateName ? { personaState: personaStateName } : {}),
    });
    return { ok: true, applied: true, emotion, source };
  },

  recall_or_save_memory: async (args, ctx) => {
    const act = String(args.action || 'recall');
    const queryOrContent = String(args.queryOrContent || '').trim();
    if (act === 'save' && queryOrContent) {
      const kindRaw = String(args.kind || 'fact');
      const category =
        kindRaw === 'identity'
          ? 'fact'
          : kindRaw === 'preference'
            ? 'preference'
            : kindRaw === 'project'
              ? 'project'
              : 'fact';
      if (memoryService.isEnabled()) {
        const saved = await memoryService.remember({
          userId: ctx.uid,
          category,
          canonicalKey: `${category}:voice_${Date.now().toString(36)}`,
          content: queryOrContent,
          keywords: queryOrContent,
          confidence: 0.96,
          importance: 9,
          source: 'voice_tool',
          sessionId: ctx.sessionId || '',
          replacesConflictingKey: true,
        });
        if (!saved.ok) return { ok: false, saved: false, error: saved.error || 'memory_save_failed' };
        ctx.sendToClient({
          type: 'memory_saved',
          count: 1,
          items: [{ action: saved.action || 'inserted', summary: saved.memory?.content || queryOrContent }],
        });
        return { ok: true, saved: true, content: saved.memory?.content || queryOrContent, backend: 'memory-service-v2' };
      }
      const res = aiMemoryStore.upsertMemory({
        userId: ctx.uid,
        category,
        canonicalKey: `${category}:voice_${Date.now().toString(36)}`,
        summary: queryOrContent,
        keywords: queryOrContent,
        confidence: 0.96,
        importance: 9,
        sourceSessionId: ctx.sessionId || '',
        sourceQuote: queryOrContent,
        replacesConflictingKey: true,
      });
      if (res.memory) {
        ctx.sendToClient({
          type: 'memory_saved',
          count: 1,
          items: [{ action: res.action, summary: res.memory.summary }],
        });
      }
      return { ok: true, saved: true, content: res.memory?.summary || queryOrContent };
    }
    // mem0 语义车道（2026-12-01）：异步工具链走真向量+词面合并召回，
    // mem0 关/不可达时与原词面召回一致。
    const memories = memoryService.isEnabled()
      ? (await memoryService.search(ctx.uid, queryOrContent, 8)).memories
      : (await aiMemoryStore.recallMemoriesWithMem0(ctx.uid, queryOrContent, {
          limit: 8,
          includeCorePreferences: true,
        })).map((memory) => ({ category: memory.category, content: memory.summary, summary: memory.summary }));
    // recentActivity：工具说明承诺「问记不记得/刚才先查 recentActivity」，
    // 此前重构后 handler 只回 memories、承诺落空（test-voice-memory 断言失败）。
    // 恢复：取本用户最近会话消息（工具动作行 intent=voice_tool → tool_action），
    // store 按 userId 查询，跨用户不串。
    let recentActivity: Array<{ kind: string; content: string; at?: number }> = [];
    try {
      const sessionId =
        ctx.sessionId || aiMemoryStore.listSessions(ctx.uid, undefined, 1)[0]?.id || '';
      if (sessionId) {
        recentActivity = aiMemoryStore
          .getSessionMessages(ctx.uid, sessionId, 30)
          .map((m) => ({
            kind: m.intent === 'voice_tool' ? 'tool_action' : m.role,
            content: m.content,
          }))
          .filter((m) => m.content.trim().length > 0)
          .slice(-20);
      }
    } catch {
      // 近期活动查询失败不阻断长期记忆召回
    }
    return {
      ok: true,
      memories: memories.map((m) => ({ category: m.category, summary: m.content || m.summary })),
      recentActivity,
    };
  },

  lookup_live_knowledge: async (args, ctx) => {
    const q = String(args.query || '').trim();
    const exact = q ? solvePrecisionQuery(q, ctx.lang === 'zh', { timeZone: 'Asia/Amman' }) : null;
    if (exact) {
      return { ok: true, source: 'precision', answer: exact.answer };
    }
    if (q) {
      try {
        const live = await answerWithLiveKnowledge(q, 'voice-agent');
        return { ok: true, source: live.source, answer: live.text };
      } catch {
        return { ok: false, answer: '' };
      }
    }
    return { ok: false, error: 'Empty query' };
  },

  create_file: async (args, ctx) => {
    try {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const scopeId = ctx.authUserId
        ? `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
        : (() => {
            const ck = ctx.urlProfileKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
            return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
          })();
      if (!scopeId) {
        return { ok: false, error: '当前会话暂无法写入工作区。' };
      }
      const dir = pathMod.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, String(args.name || 'ONE-AI.txt'), 'ONE-AI.txt');
      if (!target) {
        return { ok: false, error: '非法文件名。' };
      }
      const contentStr = String(args.content || '').slice(0, 1024 * 1024);
      fsMod.mkdirSync(dir, { recursive: true });
      fsMod.writeFileSync(target.resolvedPath, contentStr, 'utf8');
      const qs = !ctx.authUserId && ctx.urlProfileKey ? `?profileKey=${encodeURIComponent(ctx.urlProfileKey)}` : '';
      const downloadUrl = `/api/ai/files/${encodeURIComponent(target.safeName)}${qs}`;
      ctx.sendToClient({
        type: 'tool_activity',
        activity: 'create_file',
        status: 'done',
        fileName: target.safeName,
        downloadUrl,
      });
      return { ok: true, fileName: target.safeName, downloadUrl };
    } catch {
      return { ok: false, error: '文件没能创建。' };
    }
  },

  web_research: async (args, ctx) => {
    const q = String(args.query || '').trim();
    const directUrl = String(args.url || '').trim();
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: q, url: directUrl });
    // IP 回显类站点封死（2026-12-01 ipify 事件）：web_research 是网站服务器直连抓取，
    // 抓到的只会是网站服务器出口，冒充云端真浏览器结果是错环境——查 IP 一律走 vps_browser_act。
    if (/^https?:\/\//i.test(directUrl) && isIpEchoUrl(directUrl)) {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
      return {
        ok: false,
        error:
          '查 IP 不能用 web_research：服务器直连抓到的只会是网站服务器的出口，不是云端真浏览器的出口。请改用 vps_browser_act 打开该站点，读页面返回的真实 IP。',
      };
    }
    try {
      const research = await Promise.race([
        (async () => {
          if (/^https?:\/\//i.test(directUrl)) {
            const safeDirect = (await assertSafePublicUrl(directUrl)).toString();
            ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: safeDirect, title: safeDirect });
            const doc = await fetchAndExtract(safeDirect);
            return {
              results: [{ title: doc.title, url: doc.url, snippet: doc.description || '' }],
              pageText: String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400),
              pageTitle: doc.title,
            };
          }
          const hits = await searchWebProviders(q, 5, ctx.lang === 'zh' ? 'zh' : 'en');
          ctx.sendToClient({
            type: 'tool_activity', activity: 'web_research', status: 'step', step: 'results',
            results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url })),
          });
          let pageText = '';
          let pageTitle = '';
          // 搜索结果首条若是 IP 回显站也不抓（同上：直连抓到的出口是错环境）
          if (hits[0]?.url && !isIpEchoUrl(hits[0].url)) {
            ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: hits[0].url, title: hits[0].title });
            try {
              const doc = await fetchAndExtract(hits[0].url);
              pageText = String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400);
              pageTitle = doc.title || hits[0].title;
            } catch {}
          }
          return {
            results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url, snippet: h.snippet })),
            pageText,
            pageTitle,
          };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 9000)),
      ]);
      if (research) {
        ctx.sendToClient({
          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read',
          title: research.pageTitle || '', results: research.results.map((r: any) => ({ title: r.title, url: r.url })),
        });
      }
      return research
        ? { ok: true, ...research }
        : { ok: false, error: 'Web research timed out; answer from general knowledge and say you could not verify online.' };
    } catch {
      return { ok: false, error: 'Web research failed; answer from general knowledge and say you could not verify online.' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  // ---- 里程碑⑤ 新增工具（文字侧；审计/校验由 executeVoiceServerTool 统一处理）----

  github_read: async (args, _ctx) => {
    const repo = String(args.repo || '').trim();
    const actionRaw = String(args.action || 'repo').trim().toLowerCase();
    const action = ['repo', 'commits', 'prs', 'file'].includes(actionRaw) ? actionRaw : 'repo';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      return { ok: false, error: '仓库名格式不对，要形如 owner/name（例如 jsbs25/DI-）。' };
    }
    const limit = Math.max(1, Math.min(10, Math.floor(Number(args.limit) || 5)));
    const filePath = String(args.path || '').trim();
    if (action === 'file' && !filePath) {
      return { ok: false, error: '读文件需要给出 path（仓库内文件路径）。' };
    }
    // token 只从 Boss 后台表单（store.githubSettings）或环境变量读取，绝不出现在代码/回包/审计里
    const token = store.githubToken();
    const authNote = token
      ? '已用 Boss 后台配置的 GitHub token 查询（只读）。'
      : '未配置 GitHub token，走公开 API 低限额（每小时 60 次）；在 Boss 后台填 token 后限额更高。';
    const encodedRepo = repo.split('/').map((s) => encodeURIComponent(s)).join('/');
    const apiPath =
      action === 'commits'
        ? `/repos/${encodedRepo}/commits?per_page=${limit}`
        : action === 'prs'
          ? `/repos/${encodedRepo}/pulls?state=open&per_page=${limit}`
          : action === 'file'
            ? `/repos/${encodedRepo}/contents/${filePath.split('/').map((s) => encodeURIComponent(s)).join('/')}`
            : `/repos/${encodedRepo}`;
    try {
      const res = await fetch(`https://api.github.com${apiPath}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'ONE-AI-github-read',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(12_000),
      });
      const rateRemaining = res.headers.get('x-ratelimit-remaining');
      if (res.status === 404) {
        return { ok: false, error: `GitHub 上没找到 ${repo}${action === 'file' ? ` 的文件 ${filePath}` : ''}（404），可能仓库不存在或是私密仓库。`, note: authNote };
      }
      if (res.status === 403 || res.status === 429) {
        return { ok: false, error: `GitHub 接口限流了（HTTP ${res.status}，剩余配额 ${rateRemaining ?? '未知'}），稍后再试。`, note: authNote };
      }
      if (!res.ok) {
        return { ok: false, error: `GitHub 接口返回 HTTP ${res.status}，没能查到。`, note: authNote };
      }
      const data: any = await res.json().catch(() => null);
      if (action === 'commits') {
        const commits = (Array.isArray(data) ? data : []).map((c: any) => ({
          sha: String(c?.sha || '').slice(0, 10),
          message: String(c?.commit?.message || '').split('\n')[0].slice(0, 160),
          author: String(c?.commit?.author?.name || c?.author?.login || ''),
          date: String(c?.commit?.author?.date || ''),
          url: String(c?.html_url || ''),
        }));
        return { ok: true, action, repo, commits, note: authNote, summary: commits.map((c: any, i: number) => `${i + 1}. ${c.sha} ${c.message}（${c.author}，${c.date.slice(0, 10)}）`).join('\n') || '没有提交记录。' };
      }
      if (action === 'prs') {
        const prs = (Array.isArray(data) ? data : []).map((p: any) => ({
          number: Number(p?.number || 0),
          title: String(p?.title || '').slice(0, 160),
          author: String(p?.user?.login || ''),
          url: String(p?.html_url || ''),
        }));
        return { ok: true, action, repo, prs, note: authNote, summary: prs.length ? prs.map((p: any) => `#${p.number} ${p.title}（${p.author}）`).join('\n') : '当前没有开放的 PR。' };
      }
      if (action === 'file') {
        let content = '';
        if (data && data.encoding === 'base64' && typeof data.content === 'string') {
          content = Buffer.from(data.content, 'base64').toString('utf8');
        } else if (data && typeof data.content === 'string') {
          content = data.content;
        }
        if (!content && data?.type !== 'file') {
          return { ok: false, error: `${filePath} 不是普通文件（可能是目录），请换具体文件路径。`, note: authNote };
        }
        return {
          ok: true,
          action,
          repo,
          path: filePath,
          size: Number(data?.size || content.length),
          content: content.slice(0, 6000),
          truncated: content.length > 6000,
          note: authNote,
          summary: `文件 ${filePath}（${Number(data?.size || content.length)} 字节）内容已读到。`,
        };
      }
      return {
        ok: true,
        action,
        repo,
        fullName: String(data?.full_name || repo),
        description: String(data?.description || ''),
        defaultBranch: String(data?.default_branch || ''),
        stars: Number(data?.stargazers_count || 0),
        forks: Number(data?.forks_count || 0),
        openIssues: Number(data?.open_issues_count || 0),
        updatedAt: String(data?.updated_at || ''),
        url: String(data?.html_url || `https://github.com/${repo}`),
        note: authNote,
        summary: `仓库 ${data?.full_name || repo}：${data?.description || '无简介'}（默认分支 ${data?.default_branch || ''}，星标 ${data?.stargazers_count ?? 0}，最近更新 ${String(data?.updated_at || '').slice(0, 10)}）`,
      };
    } catch (err: any) {
      const msg = String(err?.message || err);
      return {
        ok: false,
        error: /abort|timeout/i.test(msg) ? '查 GitHub 超时了，稍后再试。' : '查 GitHub 没成功（网络不可达或接口异常）。',
        note: authNote,
      };
    }
  },

  // ---- GitHub 写入（仅 Boss 级会话；确认门由 agentExecutor 把守，走到这里即已确认）----
  // 红线：只建分支/提交/开 PR，绝不推 main、绝不合并、绝不删分支；仓库白名单写死
  // DEFAULT_GITHUB_REPO；每次动作写安全审计（recordAudit，脱敏截断，绝不记 token）。
  github_write: async (args, ctx) => {
    const auditGithubWrite = (detail: Record<string, unknown>, result: string) => {
      try {
        recordAudit({
          userId: ctx.authUserId ?? ctx.uid ?? null,
          action: 'github_write',
          target: DEFAULT_GITHUB_REPO,
          detail,
          result,
        });
      } catch {
        // 审计只写不读，写失败绝不影响工具执行
      }
    };
    if (!isOneAiSwitchOn('ONE_GITHUB_WRITE')) {
      return { ok: false, error: 'GitHub 写入工具开关 ONE_GITHUB_WRITE 未开启，不能写仓库。' };
    }
    // Boss 级会话：Boss 后台登录用户，或固定账号 001。普通会员/访客一律拒绝。
    const authUser = ctx.authUserId ? store.users.find((u) => u.id === ctx.authUserId) : undefined;
    const bossLevel = (ctx.isBoss ?? (authUser ? isBossUser(authUser) : false)) || ctx.memberNumber === '00001';
    if (!bossLevel) {
      auditGithubWrite({ action: String(args.action || ''), branch: String(args.branch || '') }, 'denied_not_boss');
      return { ok: false, error: 'GitHub 写入只有 Boss 本人（Boss 账号或 001 账号）能用，当前账号没有这个权限，没有做任何推送。' };
    }
    // 仓库白名单：只允许 DEFAULT_GITHUB_REPO，模型传别的仓库一律拒绝
    const repoArg = String((args as any).repo || '').trim();
    if (repoArg && repoArg !== DEFAULT_GITHUB_REPO) {
      return { ok: false, error: `只允许操作仓库 ${DEFAULT_GITHUB_REPO}，不能写 ${repoArg}。` };
    }
    const action = String(args.action || '').trim().toLowerCase();
    if (!['create_branch', 'commit_files', 'create_pr', 'create_branch_and_pr'].includes(action)) {
      return { ok: false, error: 'action 只能是 create_branch / commit_files / create_pr / create_branch_and_pr。' };
    }
    const branch = String(args.branch || '').trim();
    if (!branch) return { ok: false, error: '需要给出功能分支名 branch（不能是 main）。' };
    const files: GithubPrFile[] = Array.isArray(args.files)
      ? (args.files as any[]).map((f) => ({ path: String(f?.path || ''), content: typeof f?.content === 'string' ? f.content : '' }))
      : [];
    const message = String(args.message || '').trim();
    const title = String(args.title || '').trim();
    const body = String(args.body || '').trim();
    if ((action === 'commit_files' || action === 'create_branch_and_pr') && files.length === 0) {
      return { ok: false, error: '需要给出要提交的文件清单 files（每项含 path 和 content）。' };
    }
    if (files.length > GITHUB_WRITE_MAX_FILES) {
      return { ok: false, error: `单次最多提交 ${GITHUB_WRITE_MAX_FILES} 个文件，请拆分。` };
    }
    let totalBytes = 0;
    for (const f of files) {
      const bytes = Buffer.byteLength(f.content, 'utf8');
      if (bytes > GITHUB_WRITE_MAX_FILE_BYTES) {
        return { ok: false, error: `文件 ${f.path} 太大（${bytes} 字节），单文件上限 ${GITHUB_WRITE_MAX_FILE_BYTES} 字节。` };
      }
      totalBytes += bytes;
    }
    if (totalBytes > GITHUB_WRITE_MAX_TOTAL_BYTES) {
      return { ok: false, error: `本次提交总大小 ${totalBytes} 字节超过上限 ${GITHUB_WRITE_MAX_TOTAL_BYTES} 字节，请拆分。` };
    }
    if (action === 'commit_files' && !message) return { ok: false, error: 'commit_files 需要给出提交说明 message。' };
    if ((action === 'create_pr' || action === 'create_branch_and_pr') && !title) {
      return { ok: false, error: '开 PR 需要给出标题 title。' };
    }

    const writeCtx = { isBoss: true, confirm: ctx.confirmed === true, repo: DEFAULT_GITHUB_REPO };
    const filePaths = files.map((f) => f.path);
    const fail = (reason: string, extra?: Record<string, unknown>) => {
      auditGithubWrite({ action, branch, files: filePaths, message: message || title, ...extra }, 'failed');
      return { ok: false, error: reason };
    };

    if (action === 'create_branch') {
      const r = await createGithubBranch({ branchName: branch }, writeCtx);
      if (!r.ok) return fail(r.reason);
      auditGithubWrite({ action, branch, baseSha: r.baseSha }, 'ok');
      return { ok: true, action, repo: DEFAULT_GITHUB_REPO, branch, summary: `已在 ${DEFAULT_GITHUB_REPO} 建好分支 ${branch}（从 main 最新提交分出）。` };
    }
    if (action === 'commit_files') {
      const r = await commitFilesToBranch({ branchName: branch, files, message }, writeCtx);
      if (!r.ok) return fail(r.reason);
      auditGithubWrite({ action, branch, files: r.committedFiles, message, commitSha: r.commitSha }, 'ok');
      return {
        ok: true,
        action,
        repo: DEFAULT_GITHUB_REPO,
        branch,
        commitSha: r.commitSha,
        committedFiles: r.committedFiles,
        summary: `已把 ${r.committedFiles.length} 个文件一次提交到分支 ${branch}（提交 ${r.commitSha.slice(0, 10)}）：${r.committedFiles.join('、')}。还没开 PR、更没合并。`,
      };
    }
    if (action === 'create_pr') {
      const r = await createGithubPullRequest({ branchName: branch, title, body }, writeCtx);
      if (!r.ok) return fail(r.reason);
      auditGithubWrite({ action, branch, title, prNumber: r.prNumber, prUrl: r.prUrl }, 'ok');
      return {
        ok: true,
        action,
        repo: DEFAULT_GITHUB_REPO,
        branch,
        prNumber: r.prNumber,
        prUrl: r.prUrl,
        summary: `已开 PR #${r.prNumber}：${r.prUrl}（分支 ${branch} → main）。PR 还没合并，等 Boss 在 GitHub 上决定。`,
      };
    }
    // create_branch_and_pr：建分支 → 一次提交 → 开 PR（任一步失败如实停住说明）
    const branchRes = await createGithubBranch({ branchName: branch }, writeCtx);
    if (!branchRes.ok && !/已经存在/.test(branchRes.reason)) return fail(branchRes.reason);
    const commitRes = await commitFilesToBranch({ branchName: branch, files, message: message || title }, writeCtx);
    if (!commitRes.ok) return fail(commitRes.reason, { branchCreated: branchRes.ok });
    const prRes = await createGithubPullRequest({ branchName: branch, title, body }, writeCtx);
    if (!prRes.ok) return fail(prRes.reason, { commitSha: commitRes.commitSha });
    auditGithubWrite(
      { action, branch, files: commitRes.committedFiles, message: message || title, commitSha: commitRes.commitSha, prNumber: prRes.prNumber, prUrl: prRes.prUrl },
      'ok'
    );
    return {
      ok: true,
      action,
      repo: DEFAULT_GITHUB_REPO,
      branch,
      commitSha: commitRes.commitSha,
      committedFiles: commitRes.committedFiles,
      prNumber: prRes.prNumber,
      prUrl: prRes.prUrl,
      summary: `已建分支 ${branch}、提交 ${commitRes.committedFiles.length} 个文件（${commitRes.committedFiles.join('、')}）、开好 PR #${prRes.prNumber}：${prRes.prUrl}。PR 还没合并，等 Boss 在 GitHub 上决定。`,
    };
  },

  workspace_files: async (args, ctx) => {
    const action = String(args.action || '').trim().toLowerCase();
    if (!['list', 'read', 'write', 'delete'].includes(action)) {
      return { ok: false, error: 'action 只能是 list / read / write / delete。' };
    }
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    try {
      if (action === 'list') {
        if (!fs.existsSync(dir)) return { ok: true, action, files: [], summary: '工作区还是空的，没有文件。' };
        const files = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isFile())
          .map((d) => {
            const resolved = resolveConfinedFilePath(dir, d.name);
            if (!resolved) return null;
            const stat = fs.statSync(resolved.resolvedPath);
            return { name: resolved.safeName, size: stat.size, updatedAt: stat.mtimeMs, downloadUrl: workspaceDownloadUrl(ctx, resolved.safeName) };
          })
          .filter((f): f is NonNullable<typeof f> => Boolean(f))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 100);
        return { ok: true, action, files, summary: files.length ? files.map((f) => `${f.name}（${f.size} 字节）`).join('、') : '工作区还是空的，没有文件。' };
      }
      const rawName = String(args.name || '').trim();
      if (!rawName) return { ok: false, error: `${action} 需要给出文件名 name。` };
      const target = resolveConfinedFilePath(dir, rawName);
      if (!target) return { ok: false, error: '非法文件名。' };
      if (action === 'read') {
        if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
          return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件。` };
        }
        const stat = fs.statSync(target.resolvedPath);
        if (stat.size > 512 * 1024) return { ok: false, error: '文件太大，没法直接读全文。' };
        const content = fs.readFileSync(target.resolvedPath, 'utf8');
        return { ok: true, action, fileName: target.safeName, size: stat.size, content: content.slice(0, 8000), truncated: content.length > 8000, summary: `已读到 ${target.safeName}（${stat.size} 字节）。` };
      }
      if (action === 'write') {
        const contentStr = String(args.content ?? '');
        if (contentStr.length > 1024 * 1024) return { ok: false, error: '文件内容超过 1 MB 上限。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(target.resolvedPath, contentStr, 'utf8');
        const stat = fs.statSync(target.resolvedPath);
        const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
        ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
        return { ok: true, action, fileName: target.safeName, size: stat.size, downloadUrl, summary: `文件 ${target.safeName} 已写好（${stat.size} 字节）。` };
      }
      // delete：确认门由 agentExecutor 按 requiresConfirmFor 拦截，走到这里即已确认（或语音直调路径，仍只删自己工作区）
      if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
        return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件，没什么可删的。` };
      }
      fs.unlinkSync(target.resolvedPath);
      return { ok: true, action, deleted: target.safeName, summary: `文件 ${target.safeName} 已删除。` };
    } catch {
      return { ok: false, error: '工作区文件操作没成功。' };
    }
  },

  memory_search: async (args, ctx) => {
    const query = String(args.query || '').trim();
    if (!query) return { ok: false, error: '检索需要给出 query。' };
    const limit = Math.max(1, Math.min(12, Math.floor(Number(args.limit) || 6)));
    const modeRaw = String(args.mode || 'keyword').trim().toLowerCase();
    // 语义记忆（第二阶段）：mode=semantic 且开关开时走语义混合召回；开关关时回退关键词并注明
    const wantSemantic = modeRaw === 'semantic';
    if (memoryService.isEnabled()) {
      const result = await memoryService.search(ctx.uid, query, limit);
      const memories = result.memories;
      return {
        ok: true,
        memories: memories.map((m) => ({ id: m.id, category: m.category, summary: m.content, score: m.score })),
        count: memories.length,
        backend: result.backend,
        degraded: result.degraded,
        ...(result.degraded ? { note: result.reason || '统一记忆服务正在降级回退。' } : {}),
        summary: memories.length
          ? memories.map((m) => `${m.category}: ${m.content}`).join('\n')
          : '长期记忆里没有匹配的内容。',
      };
    }
    const memories = await aiMemoryStore.recallMemoriesWithMem0(ctx.uid, query, {
      limit,
      includeCorePreferences: true,
      semantic: wantSemantic,
    });
    const semanticApplied = wantSemantic && isSemanticMemoryEnabled();
    return {
      ok: true,
      memories: memories.map((m) => ({ category: m.category, summary: m.summary })),
      count: memories.length,
      ...(wantSemantic
        ? {
            note: semanticApplied
              ? '已按语义混合召回（同义词扩展+重要度/时间加权，过渡实现；真向量接口已预留）。'
              : '语义开关未开启，当前按关键词/FTS5 召回。',
          }
        : {}),
      summary: memories.length
        ? memories.map((m) => `${m.category}: ${m.summary}`).join('\n')
        : '长期记忆里没有匹配的内容。',
    };
  },

  // ---- 开源技能接入（2026-12-01；ONE_AI_OSS_TOOLS 门控，文字+语音双通道，审计/校验由 executeVoiceServerTool 统一处理）----

  recent_trends: async (args, ctx) => {
    const q = String(args.query || '').trim();
    if (!q) return { ok: false, error: '查动态需要给出话题 query。' };
    const days = Math.max(1, Math.min(90, Math.floor(Number(args.days) || 30)));
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: q });
    try {
      const now = new Date();
      const ym = `${now.getFullYear()}年${now.getMonth() + 1}月`;
      const variants = ctx.lang === 'zh' ? [q, `${q} 最新`, `${q} ${ym}`] : [q, `${q} latest news`];
      const work = (async () => {
        const perVariant = await Promise.all(
          variants.map((v) => searchWebProviders(v, 5, ctx.lang === 'zh' ? 'zh' : 'en').catch(() => []))
        );
        const seen = new Set<string>();
        const hits: Array<{ title: string; url: string; snippet: string }> = [];
        for (const rs of perVariant) {
          for (const h of rs) {
            if (!h.url || seen.has(h.url)) continue;
            seen.add(h.url);
            hits.push({ title: h.title, url: h.url, snippet: h.snippet });
            if (hits.length >= 8) break;
          }
          if (hits.length >= 8) break;
        }
        ctx.sendToClient({
          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'results',
          results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url })),
        });
        let pageText = '';
        let pageTitle = '';
        for (const h of hits.slice(0, 2)) {
          try {
            ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: h.url, title: h.title });
            const doc = await fetchAndExtract(h.url);
            const text = String(doc.content || '').replace(/\s+/g, ' ').trim();
            if (text) {
              pageText += (pageText ? '\n---\n' : '') + text.slice(0, 1800);
              if (!pageTitle) pageTitle = doc.title || h.title;
            }
          } catch {}
          if (pageText.length >= 3000) break;
        }
        return { results: hits, pageText: pageText.slice(0, 3600), pageTitle };
      })();
      const research = await Promise.race([
        work,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 18000)),
      ]);
      if (research) {
        ctx.sendToClient({
          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read',
          title: research.pageTitle || '', results: research.results.map((r) => ({ title: r.title, url: r.url })),
        });
      }
      if (research && research.results.length === 0 && !research.pageText) {
        return { ok: false, error: '没搜到近期结果；如实告诉用户这次没查到，不要编造。' };
      }
      return research
        ? {
            ok: true,
            ...research,
            note: `以上是近 ${days} 天口径的多源搜索结果（已按「最新/本月」变体加权）。转述时只能用这些真实结果，尽量带日期与来源；结果里没有的不要补。`,
          }
        : { ok: false, error: '查动态超时了；如实告诉用户这次没查到，不要编造。' };
    } catch {
      return { ok: false, error: '查动态没成功；如实告诉用户这次没查到，不要编造。' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  // ---- OSIRIS 风格公开数据三工具（2026-12-03；ONE_AI_OSIRIS_TOOLS 门控，文字+语音双通道）----

  flight_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'flight_lookup', status: 'start', step: 'search', query: String(args.callsign || args.airport || '') });
    const result = await flightLookupTool(args);
    // 实时航班地图：把本次查询中心记下来（地图无参打开定位用），done 事件带 liveMap 种子给前端小框
    const liveMap = (result as { liveMap?: LiveFlightQuery }).liveMap;
    if (liveMap && typeof liveMap.lat === 'number' && typeof liveMap.lon === 'number') {
      rememberLastFlightQuery(String(ctx.authUserId || ctx.uid || ''), liveMap);
    }
    ctx.sendToClient({ type: 'tool_activity', activity: 'flight_lookup', status: 'done', liveMap: liveMap || null });
    return result;
  },

  earthquake_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'earthquake_lookup', status: 'start', step: 'search', query: String(args.region || '') });
    try {
      return await earthquakeLookupTool(args);
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'earthquake_lookup', status: 'done' });
    }
  },

  news_live: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'news_live', status: 'start', step: 'search', query: String(args.channel || args.language || '') });
    try {
      return newsLiveTool(args);
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'news_live', status: 'done' });
    }
  },

  // ---- OSIRIS 第二批九工具（2026-12-03；每工具一个开关，文字+语音双通道；done 事件带 osirisCard 给前端小框）----

  weather_radar: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'weather_radar', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await weatherRadarTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'weather_radar', status: 'done', osirisCard: card });
    return result;
  },

  public_camera: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'public_camera', status: 'start', step: 'search', query: String(args.city || args.place || '') });
    const result = await publicCameraTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'public_camera', status: 'done', osirisCard: card });
    return result;
  },

  satellite_pass: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'satellite_pass', status: 'start', step: 'search', query: String(args.satellite || args.place || '') });
    const result = await satellitePassTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'satellite_pass', status: 'done', osirisCard: card });
    return result;
  },

  conflict_map: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'conflict_map', status: 'start', step: 'search', query: '' });
    const result = await conflictMapTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'conflict_map', status: 'done', osirisCard: card });
    return result;
  },

  transit_arrivals: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'transit_arrivals', status: 'start', step: 'search', query: String(args.station || args.line || '') });
    const result = await transitArrivalsTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'transit_arrivals', status: 'done', osirisCard: card });
    return result;
  },

  prayer_times: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'prayer_times', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await prayerTimesTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'prayer_times', status: 'done', osirisCard: card });
    return result;
  },

  parcel_lookup: async (args, ctx) => {
    // 单号不进状态行/日志回显，只报「查快递」
    ctx.sendToClient({ type: 'tool_activity', activity: 'parcel_lookup', status: 'start', step: 'search', query: '' });
    const result = await parcelLookupTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'parcel_lookup', status: 'done', osirisCard: card });
    return result;
  },

  nearby_places: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'nearby_places', status: 'start', step: 'search', query: `${String(args.place || '')} ${String(args.category || '')}`.trim() });
    const result = await nearbyPlacesTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'nearby_places', status: 'done', osirisCard: card });
    return result;
  },

  flight_price: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'flight_price', status: 'start', step: 'search', query: `${String(args.from || '')}→${String(args.to || '')}` });
    const result = await flightPriceTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'flight_price', status: 'done', osirisCard: card });
    return result;
  },

  // ---- 公开数据第三批 22 工具（2026-12-03；每工具一个开关，文字+语音双通道；done 事件带 osirisCard）----

  quran_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'quran_lookup', status: 'start', step: 'search', query: String(args.ref || args.keyword || '') });
    const result = await quranLookupTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'quran_lookup', status: 'done', osirisCard: card });
    return result;
  },

  fx_convert: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'fx_convert', status: 'start', step: 'search', query: String(args.from || '') });
    const result = await fxConvertTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'fx_convert', status: 'done', osirisCard: card });
    return result;
  },

  gold_price: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'gold_price', status: 'start', step: 'search', query: String(args.currency || '') });
    const result = await goldPriceTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'gold_price', status: 'done', osirisCard: card });
    return result;
  },

  air_quality: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'air_quality', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await airQualityTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'air_quality', status: 'done', osirisCard: card });
    return result;
  },

  sun_times: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'sun_times', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await sunTimesTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'sun_times', status: 'done', osirisCard: card });
    return result;
  },

  world_clock: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'world_clock', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await worldClockTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'world_clock', status: 'done', osirisCard: card });
    return result;
  },

  unit_convert: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'unit_convert', status: 'start', step: 'search', query: String(args.from || '') });
    const result = await unitConvertTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'unit_convert', status: 'done', osirisCard: card });
    return result;
  },

  arabic_conjugation: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'arabic_conjugation', status: 'start', step: 'search', query: String(args.root || args.verb || '') });
    const result = await arabicConjugationTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'arabic_conjugation', status: 'done', osirisCard: card });
    return result;
  },

  etymology_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'etymology_lookup', status: 'start', step: 'search', query: String(args.word || '') });
    const result = await etymologyLookupTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'etymology_lookup', status: 'done', osirisCard: card });
    return result;
  },

  recipe_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'recipe_lookup', status: 'start', step: 'search', query: String(args.query || '') });
    const result = await recipeLookupTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'recipe_lookup', status: 'done', osirisCard: card });
    return result;
  },

  space_weather: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'space_weather', status: 'start', step: 'search', query: '' });
    const result = await spaceWeatherTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'space_weather', status: 'done', osirisCard: card });
    return result;
  },

  crypto_price: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'crypto_price', status: 'start', step: 'search', query: String(args.coin || args.symbol || '') });
    const result = await cryptoPriceTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'crypto_price', status: 'done', osirisCard: card });
    return result;
  },

  vuln_intel: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'vuln_intel', status: 'start', step: 'search', query: String(args.query || '') });
    const result = await vulnIntelTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'vuln_intel', status: 'done', osirisCard: card });
    return result;
  },

  sanctions_lookup: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'sanctions_lookup', status: 'start', step: 'search', query: String(args.name || '') });
    const result = await sanctionsLookupTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'sanctions_lookup', status: 'done', osirisCard: card });
    return result;
  },

  fire_hotspots: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'fire_hotspots', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await fireHotspotsTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'fire_hotspots', status: 'done', osirisCard: card });
    return result;
  },

  cinema_listings: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'cinema_listings', status: 'start', step: 'search', query: String(args.city || args.place || '') });
    const result = await cinemaListingsTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'cinema_listings', status: 'done', osirisCard: card });
    return result;
  },

  hotel_search: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'hotel_search', status: 'start', step: 'search', query: String(args.city || args.place || '') });
    const result = await hotelSearchTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'hotel_search', status: 'done', osirisCard: card });
    return result;
  },

  jordan_fuel_price: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'jordan_fuel_price', status: 'start', step: 'search', query: '' });
    const result = await jordanFuelPriceTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'jordan_fuel_price', status: 'done', osirisCard: card });
    return result;
  },

  stock_quote: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'stock_quote', status: 'start', step: 'search', query: String(args.symbol || '') });
    const result = await stockQuoteTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'stock_quote', status: 'done', osirisCard: card });
    return result;
  },

  route_planner: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'route_planner', status: 'start', step: 'search', query: String(args.from || '') });
    const result = await routePlannerTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'route_planner', status: 'done', osirisCard: card });
    return result;
  },

  satellite_view: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'satellite_view', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await satelliteViewTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'satellite_view', status: 'done', osirisCard: card });
    return result;
  },

  map_explorer: async (args, ctx) => {
    ctx.sendToClient({ type: 'tool_activity', activity: 'map_explorer', status: 'start', step: 'search', query: String(args.place || args.city || '') });
    const result = await mapExplorerTool(args);
    const card = cardFromResult(result);
    if (card) rememberOsirisCard(String(ctx.authUserId || ctx.uid || ''), card);
    ctx.sendToClient({ type: 'tool_activity', activity: 'map_explorer', status: 'done', osirisCard: card });
    return result;
  },


  fetch_page_text: async (args, ctx) => {
    const rawUrl = String(args.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) return { ok: false, error: '需要给出完整的 http/https 网址 url。' };
    const maxChars = Math.max(500, Math.min(12000, Math.floor(Number(args.maxChars) || 6000)));
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', url: rawUrl });
    try {
      const safeUrl = (await assertSafePublicUrl(rawUrl)).toString();
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: safeUrl, title: safeUrl });
      // Lightpanda 后台快速通道（2026-12-17 接入，远程 VPS 服务优先、本地二进制次之）：只作后台预读/查证加速，
      // 不替代用户可见真浏览器；失败/未装/开关关自动回落下方现有链路。
      const fast = (await fetchWithLightpandaService(safeUrl, { maxChars }))
        ?? (await fetchWithLightpanda(safeUrl, { maxChars }));
      if (fast) {
        ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: fast.title });
        return {
          ok: true,
          title: fast.title,
          finalUrl: fast.sourceUrl,
          sourceUrl: fast.sourceUrl,
          pageText: fast.markdown.slice(0, maxChars),
          truncated: fast.markdown.length > maxChars,
          note: '这是刚抓下来的真实页面文本，引用时必须原样引用并注明来源网址，不要凭记忆改写或补全。',
        };
      }
      const doc = await Promise.race([
        fetchAndExtract(safeUrl),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
      ]);
      if (!doc) return { ok: false, error: '这个网页抓取超时了；如实告诉用户没读到，不要凭记忆复述。' };
      const text = String(doc.content || '').replace(/\s+/g, ' ').trim();
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: doc.title || '' });
      if (!text) return { ok: false, error: '这个网页没抓到正文（可能需要登录或对方网站限制抓取）；如实告诉用户没读到。' };
      return {
        ok: true,
        title: doc.title || '',
        finalUrl: doc.url || safeUrl,
        sourceUrl: doc.url || safeUrl,
        pageText: text.slice(0, maxChars),
        truncated: text.length > maxChars,
        note: '这是刚抓下来的真实页面文本，引用时必须原样引用，不要凭记忆改写或补全。',
      };
    } catch {
      return { ok: false, error: '这个网页没能抓下来（网址不安全或对方网站拒绝）；如实告诉用户没读到。' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  read_workspace_document: async (args, ctx) => {
    const rawName = String(args.name || '').trim();
    if (!rawName) return { ok: false, error: '读文档需要给出文件名 name。' };
    const maxChars = Math.max(500, Math.min(16000, Math.floor(Number(args.maxChars) || 8000)));
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = resolveConfinedFilePath(dir, rawName);
    if (!target) return { ok: false, error: '非法文件名。' };
    try {
      if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
        return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件。` };
      }
      const stat = fs.statSync(target.resolvedPath);
      if (stat.size > 20 * 1024 * 1024) return { ok: false, error: '文件超过 20 MB，没法直接读全文。' };
      const buffer = fs.readFileSync(target.resolvedPath);
      const format = detectFormat(target.safeName, buffer);
      let parsed;
      switch (format) {
        case 'pdf':
          parsed = await parsePdf(buffer);
          break;
        case 'docx':
          parsed = await parseDocx(buffer);
          break;
        case 'epub':
          parsed = await parseEpub(buffer);
          break;
        case 'md':
          parsed = parseMd(buffer);
          break;
        case 'html':
          parsed = parseHtml(buffer);
          break;
        case 'txt':
          parsed = parseTxt(buffer);
          break;
        default: {
          // markitdown 兜底（xlsx/pptx/csv/json/xml 等原生解析器覆盖不了的格式）：
          // 转成功按正文返回；转不了回落原报错（开关 ONE_AI_MARKITDOWN 关时同样回落）。
          const markdown = await convertWithMarkitdown({
            buffer,
            fileName: target.safeName,
            timeoutMs: 45000,
          });
          if (!markdown) {
            return { ok: false, error: `这个格式（${format}）读不了，只支持 PDF / DOCX / EPUB / TXT / MD / HTML（及表格/演示类文件）。` };
          }
          const mdText = markdown.trim();
          return {
            ok: true,
            fileName: target.safeName,
            format,
            title: '',
            text: mdText.slice(0, maxChars),
            truncated: mdText.length > maxChars,
            summary: `已读到 ${target.safeName}（${format.toUpperCase()}，共 ${mdText.length} 字）。`,
          };
        }
      }
      const text = (parsed.chapters || []).map((c) => String(c.text || '')).join('\n\n').trim();
      if (!text) {
        return {
          ok: false,
          error:
            format === 'pdf' && parsed.emptyPages?.length
              ? '这是扫描版 PDF，没有文本层，需要 OCR 才能读；如实告诉用户现在读不了正文。'
              : '这个文件没抽出文字内容；如实告诉用户读不到。',
        };
      }
      return {
        ok: true,
        fileName: target.safeName,
        format,
        title: parsed.title || '',
        pageCount: parsed.pageCount ?? undefined,
        text: text.slice(0, maxChars),
        truncated: text.length > maxChars,
        summary: `已读到 ${target.safeName}（${format.toUpperCase()}，共 ${text.length} 字）。`,
      };
    } catch {
      return { ok: false, error: '这个文件没能读出来（可能已损坏或格式不对）；如实告诉用户。' };
    }
  },

  // ---- 工具中心补齐（ONE_AI_TOOLBOX 门控的文字侧工具；审计/校验由 executeVoiceServerTool 统一处理）----

  generate_image_file: async (args, ctx) => {
    const prompt = String(args.prompt || '').trim();
    if (!prompt) return { ok: false, error: '生图需要给出画面描述 prompt。' };
    const aspectRatio: ImageAspectRatio =
      args.aspectRatio === '16:9' || args.aspectRatio === '4:3' || args.aspectRatio === '3:4' || args.aspectRatio === '1:1'
        ? (args.aspectRatio as ImageAspectRatio)
        : '1:1';
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法写入工作区。' };
    let img;
    try {
      img = await generateImageDirect({ prompt, aspectRatio });
    } catch (err: any) {
      return { ok: false, error: String(err?.message || '图片没生成出来。') };
    }
    try {
      const ext = img.mimeType.includes('png') ? 'png' : img.mimeType.includes('webp') ? 'webp' : 'jpg';
      const rawName = String(args.fileName || '').trim();
      const base = rawName ? rawName.replace(/\.[a-zA-Z0-9]+$/, '') : `ONE-AI-image-${Date.now().toString(36)}`;
      const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, `${base}.${ext}`);
      if (!target) return { ok: false, error: '非法文件名。' };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target.resolvedPath, img.buffer);
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
      return {
        ok: true,
        fileName: target.safeName,
        downloadUrl,
        size: img.buffer.length,
        engine: img.engine,
        engineLabelZh: img.engineLabelZh,
        latencyMs: img.latencyMs,
        summary: `图片已生成并存到工作区：${target.safeName}（${img.engineLabelZh}，${Math.round(img.latencyMs / 100) / 10} 秒）。`,
      };
    } catch {
      return { ok: false, error: '图片生成了但没能存进工作区。' };
    }
  },

  set_companion_avatar: async (args, ctx) => {
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const prompt = String(args.prompt || '').trim();
    const srcName = String(args.fileName || '').trim();
    if (!prompt && !srcName) {
      return { ok: false, error: '换形象需要给出画面描述 prompt，或工作区里已有图片的 fileName。' };
    }
    try {
      let savedName = '';
      if (srcName) {
        const src = resolveConfinedFilePath(dir, srcName);
        if (!src || !fs.existsSync(src.resolvedPath) || !fs.statSync(src.resolvedPath).isFile()) {
          return { ok: false, error: `工作区里没有 ${srcName} 这个图片文件。` };
        }
        const extMatch = /\.([a-zA-Z0-9]+)$/.exec(src.safeName);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
        if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
          return { ok: false, error: '新形象得是图片文件（png/jpg/webp）。' };
        }
        const target = resolveConfinedFilePath(dir, `companion-avatar.${ext === 'jpeg' ? 'jpg' : ext}`);
        if (!target) return { ok: false, error: '非法文件名。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(src.resolvedPath, target.resolvedPath);
        savedName = target.safeName;
      } else {
        const img = await generateImageDirect({ prompt, aspectRatio: '1:1' });
        const ext = img.mimeType.includes('png') ? 'png' : img.mimeType.includes('webp') ? 'webp' : 'jpg';
        const target = resolveConfinedFilePath(dir, `companion-avatar.${ext}`);
        if (!target) return { ok: false, error: '非法文件名。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(target.resolvedPath, img.buffer);
        savedName = target.safeName;
      }
      const entry = store.setCompanionAvatar(ctx.uid, savedName);
      const downloadUrl = workspaceDownloadUrl(ctx, savedName);
      // 事件名与前端监听对齐（第2批⑤）：前端听 'set_companion_avatar' 拉图校准上身，
      // 此前发 'create_file' 导致新形象永远换不上。
      ctx.sendToClient({ type: 'tool_activity', activity: 'set_companion_avatar', status: 'done', fileName: savedName, downloadUrl });
      return {
        ok: true,
        fileName: savedName,
        downloadUrl,
        savedAt: entry?.updatedAt || '',
        note: '新形象图已生成并存档，已推送到页面走五官校准流程换上。',
        summary: `伙伴新形象已生成并存档：${savedName}，页面收到后校准换上。`,
      };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || '新形象没能生成。') };
    }
  },

  set_reminder: async (args, ctx) => {
    const title = String(args.title || '').trim();
    const startISO = String(args.startISO || '').trim();
    if (!title) return { ok: false, error: '提醒需要给出标题 title。' };
    const start = new Date(startISO);
    if (!startISO || Number.isNaN(start.getTime())) {
      return { ok: false, error: '开始时间 startISO 格式不对，要 ISO 格式（例如 2026-11-29T09:00:00+03:00）。' };
    }
    let end = new Date(start.getTime() + 60 * 60 * 1000);
    const endISO = String(args.endISO || '').trim();
    if (endISO) {
      const parsedEnd = new Date(endISO);
      if (Number.isNaN(parsedEnd.getTime())) return { ok: false, error: '结束时间 endISO 格式不对，要 ISO 格式。' };
      end = parsedEnd;
    }
    if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + 60 * 60 * 1000);
    const note = String(args.note || '').trim().slice(0, 500);
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法写入工作区。' };
    const fmtUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const uid = `one-ai-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}@one-ai`;
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ONE AI//Reminder//ZH',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${fmtUtc(new Date())}`,
      `DTSTART:${fmtUtc(start)}`,
      `DTEND:${fmtUtc(end)}`,
      `SUMMARY:${esc(title.slice(0, 120))}`,
      note ? `DESCRIPTION:${esc(note)}` : '',
      'END:VEVENT',
      'END:VCALENDAR',
    ].filter(Boolean).join('\r\n');
    try {
      const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, `reminder-${Date.now().toString(36)}.ics`);
      if (!target) return { ok: false, error: '非法文件名。' };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target.resolvedPath, ics, 'utf8');
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
      return {
        ok: true,
        fileName: target.safeName,
        downloadUrl,
        title,
        startISO: start.toISOString(),
        endISO: end.toISOString(),
        note: '日历文件已生成，点下载链接打开就能加进手机日历；提醒靠手机日历响，站内不做定时推送。',
        summary: `提醒「${title}」的日历文件已生成（${start.toISOString()}），点开下载链接加进手机日历即可。`,
      };
    } catch {
      return { ok: false, error: '提醒文件没能生成。' };
    }
  },

  download_file: async (args, ctx) => {
    const rawName = String(args.name || '').trim();
    if (!rawName) return { ok: false, error: '下载需要给出文件名 name。' };
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = resolveConfinedFilePath(dir, rawName);
    if (!target) return { ok: false, error: '非法文件名。' };
    try {
      if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
        return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件。` };
      }
      const stat = fs.statSync(target.resolvedPath);
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      return {
        ok: true,
        fileName: target.safeName,
        size: stat.size,
        downloadUrl,
        summary: `文件 ${target.safeName}（${stat.size} 字节）可以下载了。`,
      };
    } catch {
      return { ok: false, error: '文件下载链接没能生成。' };
    }
  },

  vps_net_diag: async (args) => {
    const host = String(args.host || '').trim().toLowerCase();
    const url = String(args.url || '').trim();
    if (!host) return { ok: false, error: '网络诊断需要给出 host（域名或 IP）。' };
    const r = await remoteNetDiag(host, url || undefined);
    if (!r.ok) return { ok: false, error: r.reason };
    const d = r.diag as Record<string, any>;
    const parts: string[] = [];
    if (Array.isArray(d.lookup) && d.lookup.length) parts.push(`DNS 解析到 ${d.lookup.map((x: any) => x.address).join('、')}（${d.lookupMs ?? '?'}ms）`);
    else if (d.lookupError) parts.push(`DNS 解析失败：${d.lookupError}`);
    if (d.tls) parts.push(`TLS ${d.tls.protocol}，证书 ${d.tls.subject || '?'}（${d.tls.issuer || '?'} 签发，有效期至 ${d.tls.validTo || '?'}，校验${d.tls.authorized ? '通过' : '未通过'}）`);
    else if (d.tlsError) parts.push(`TLS 握手失败：${d.tlsError}`);
    if (d.http) parts.push(`HTTP ${d.http.status}（${d.http.ms}ms，${d.http.bytes} 字节）`);
    else if (d.httpError) parts.push(`HTTP 请求失败：${d.httpError}`);
    if (d.egressIp) parts.push(`容器出口 IP ${d.egressIp}`);
    return { ok: true, diag: d, summary: `网络诊断 ${host}：${parts.join('；') || '无结果'}` };
  },

  vps_browser_act: async (args, ctx) => {
    let url = String(args.url || '').trim();
    if (url && !/^https?:\/\//i.test(url) && /^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(url)) {
      url = `https://${url}`;
    }
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: '需要给出 http/https 网址 url。' };
    if (!ctx.authUserId) return { ok: false, error: '真浏览器操作需要登录后使用（每用户独立浏览器数据，互不可见）。' };
    const rawActions = Array.isArray(args.actions) ? (args.actions as RemoteBrowserAction[]) : [];
    const actions: RemoteBrowserAction[] = rawActions.length > 0 ? [...rawActions] : [{ type: 'extractText' }];
    // 真页面呈现定版（2026-12-02）：每次打开网页都补一步截图，
    // 把云端真浏览器看到的真实页面画面带回聊天界面呈现，不许只给 AI 识别文字。
    if (!actions.some((a) => a.type === 'screenshot')) actions.push({ type: 'screenshot' });
    const timeoutRaw = Number(args.timeoutMs);
    // 真浏览器冷启动（建容器+Chromium 启动）在 1 核小机上常要几十秒：
    // 默认 75 秒、上限 90 秒（与 VPS agent clamp 对齐），不再 35 秒硬杀。
    const timeoutMs =
      Number.isFinite(timeoutRaw) && timeoutRaw > 0
        ? Math.min(Math.max(Math.floor(timeoutRaw), 10_000), 90_000)
        : 75_000;

    // 进度事件：冷启动期间状态行如实动起来，不再整分钟停在「正在思考」；
    // 文案带真实站点名（2026-12-01 ipify 事件后定版：状态行要显示正在打开哪个站）
    let hostLabel = url;
    try {
      hostLabel = new URL(url).hostname;
    } catch {}
    ctx.sendToClient({ type: 'tool_activity', activity: 'vps_browser', status: 'start', step: 'open', url, title: `正在用云端真浏览器打开 ${hostLabel}` });
    const heartbeat = setInterval(() => {
      ctx.sendToClient({ type: 'tool_activity', activity: 'vps_browser', status: 'step', step: 'open', url, title: `真浏览器正在打开 ${hostLabel}…` });
    }, 10_000);
    heartbeat.unref?.();
    const finishProgress = () => {
      clearInterval(heartbeat);
      ctx.sendToClient({ type: 'tool_activity', activity: 'vps_browser', status: 'done' });
    };

    // Boss 2026-11-30 定版：AI 干活只用 VPS 云端真 Chromium 一条路。
    // 本机 Playwright 回退已删；VPS 未配置就如实报错，绝不拿本机/抓取冒充云端真浏览器。
    if (!remoteContainerConfig().configured) {
      finishProgress();
      return { ok: false, error: '云端真浏览器还没配置好（Boss 后台「VPS 容器服务」未生效），这次没法打开网页。' };
    }

    const r = await remoteBrowserAct(String(ctx.authUserId), url, actions, timeoutMs, ctx.signal);
    finishProgress();
    if (!r.ok) return { ok: false, error: r.reason };
    const okCount = r.results.filter((x) => x.ok).length;
    const failCount = r.results.length - okCount;
    const downloads = r.results.filter((x) => x.type === 'download' && x.ok).map((x) => `${x.file}（${x.size} 字节）`);
    return {
      ok: true,
      title: r.title,
      finalUrl: r.finalUrl,
      results: r.results,
      imageBase64: r.imageBase64,
      screenshotUrl: persistBrowserScreenshot(ctx, r.imageBase64) || undefined,
      summary: `真浏览器已打开 ${r.finalUrl || url}，${okCount} 个动作成功${failCount ? `、${failCount} 个失败` : ''}${downloads.length ? `；已下载 ${downloads.join('、')} 到你的工作区 downloads/` : ''}。`,
    };
  },

  vps_run_command: async (args, ctx) => {
    const cmd = String(args.cmd || '').trim();
    if (!cmd) return { ok: false, error: '运行命令需要给出 cmd（命令名，如 date / uname / ls）。' };
    if (!ctx.authUserId) return { ok: false, error: '云端电脑运行命令需要登录后使用（每用户独立工作区，互不可见）。' };
    if (!actorIsBoss(ctx)) return { ok: false, error: '云端电脑运行命令仅限 Boss 使用，命令没有执行。' };
    const cmdArgs = Array.isArray(args.args) ? args.args.map((a) => String(a)) : [];
    // 云端电脑（VPS 远程容器）没连上就如实报错，绝不拿网站服务器的进程围栏结果冒充云端输出。
    // 提速：缓存状态显示可用时直接用（30 秒内），不每次都等一轮 /health 探测；
    // 缓存不可用/缺失时才实测探测，失败话术不变。
    const cachedBackend = remoteContainerStatusCached();
    const backendStatus = cachedBackend?.available ? cachedBackend : await detectRemoteContainerBackend();
    if (!backendStatus.available) {
      return { ok: false, error: `云端电脑没连上，命令没有执行：${backendStatus.reason}` };
    }
    const timeoutRaw = Number(args.timeoutMs);
    const timeoutMs =
      Number.isFinite(timeoutRaw) && timeoutRaw > 0
        ? Math.min(Math.max(Math.floor(timeoutRaw), 1000), 120_000)
        : 30_000;
    try {
      const r = await runCommand(String(ctx.authUserId), { cmd, args: cmdArgs, timeoutMs, actorIsBoss: true });
      const backendLabel =
        r.backend === 'remote'
          ? 'VPS 云端容器'
          : r.backend === 'container'
            ? '本机容器'
            : '隔离容器';
      const outParts: string[] = [];
      if (r.stdout) outParts.push(`stdout：${r.stdout.slice(0, 1200)}`);
      if (r.stderr) outParts.push(`stderr：${r.stderr.slice(0, 600)}`);
      return {
        ok: true,
        exitCode: r.exitCode,
        stdout: r.stdout.slice(0, 4000),
        stderr: r.stderr.slice(0, 2000),
        backend: r.backend,
        timedOut: r.timedOut === true,
        truncated: r.truncated,
        durationMs: r.durationMs,
        summary: `已在${backendLabel}运行 ${cmd}${cmdArgs.length ? ` ${cmdArgs.join(' ')}` : ''}（退出码 ${r.exitCode ?? '无'}，${r.durationMs}ms${r.timedOut ? '，已超时' : ''}）。${outParts.join('\n') || '（无输出）'}`,
      };
    } catch (err) {
      if (err instanceof WorkspaceError) {
        const allowedNote =
          err.code === 'COMMAND_FORBIDDEN' ? `允许清单：${ALLOWED_COMMANDS_SUMMARY.join('；')}` : '';
        return { ok: false, error: allowedNote ? `${err.message} ${allowedNote}` : err.message };
      }
      return { ok: false, error: '云端命令执行失败（服务异常），命令没有跑完。' };
    }
  },

  // ---- ONE AI CENTER 2.0 统一运行时工具 handlers ----

  browser_session: async (args, ctx) => {
    const userKey = ctx.authUserId || ctx.uid || 'guest';
    const sessionId = String(args.sessionId || ctx.sessionId || 'default').trim().slice(0, 48) || 'default';
    const closeAfter = args.closeAfter === true;
    const timeoutRaw = Number(args.timeoutMs);
    const timeoutMs =
      Number.isFinite(timeoutRaw) && timeoutRaw > 0
        ? Math.min(Math.max(Math.floor(timeoutRaw), 2_000), 60_000)
        : 30_000;

    if (args.closeOnly === true) {
      const closed = await closeBrowserSession(userKey, sessionId);
      return { ok: true, sessionId, closed, summary: closed ? `已关闭浏览器会话 ${sessionId}。` : `会话 ${sessionId} 未打开。` };
    }

    const cap = await detectPlaywright();
    if (!cap.available) {
      // 回退到 VPS 远程真浏览器（如在线）
      const vps = remoteContainerStatusCached();
      if (vps?.available) {
        const rawActions = Array.isArray(args.actions) ? (args.actions as Record<string, unknown>[]) : [];
        let targetUrl = typeof args.url === 'string' ? args.url.trim() : '';
        const vpsActions: RemoteBrowserAction[] = [];
        for (const a of rawActions) {
          const t = String(a?.type || '');
          if (t === 'goto' && typeof a.url === 'string' && !targetUrl) targetUrl = a.url.trim();
          else if (t === 'click' && typeof a.selector === 'string') vpsActions.push({ type: 'click', selector: a.selector });
          else if (t === 'fill' && typeof a.selector === 'string') vpsActions.push({ type: 'fill', selector: a.selector, value: String(a.value ?? '') });
          else if (t === 'extractText') vpsActions.push({ type: 'extractText', selector: typeof a.selector === 'string' ? a.selector : undefined });
          else if (t === 'screenshot') vpsActions.push({ type: 'screenshot' });
        }
        if (targetUrl) {
          // 真页面呈现定版（2026-12-02）：补截图步，把真实页面画面带回呈现
          if (!vpsActions.some((a) => a.type === 'screenshot')) vpsActions.push({ type: 'screenshot' });
          const r = await remoteBrowserAct(userKey, targetUrl, vpsActions, timeoutMs, ctx.signal);
          return r.ok
            ? {
                ok: true,
                backend: 'remote-vps',
                sessionId,
                reusedSession: false,
                results: r.results || [],
                imageBase64: r.imageBase64,
                screenshotUrl: persistBrowserScreenshot(ctx, r.imageBase64) || undefined,
                summary: `VPS 远程真浏览器完成 ${vpsActions.length} 步操作。`,
              }
            : { ok: false, backend: 'remote-vps', error: r.reason || 'VPS 远程真浏览器执行失败。' };
        }
      }
      return { ok: false, backend: 'unavailable', error: cap.reason };
    }

    const actions: PlaywrightAction[] = [];
    const url = typeof args.url === 'string' ? args.url.trim() : '';
    const rawActions = Array.isArray(args.actions) ? (args.actions as Record<string, unknown>[]) : [];
    if (url && !rawActions.some((a) => a?.type === 'goto')) {
      actions.push({ type: 'goto', url });
    }
    for (const a of rawActions) {
      const t = String(a?.type || '').trim();
      if (t === 'goto' && typeof a.url === 'string') {
        actions.push({
          type: 'goto',
          url: a.url,
          waitUntil: a.waitUntil === 'load' || a.waitUntil === 'networkidle' ? a.waitUntil : 'domcontentloaded',
        });
      } else if (t === 'click' && typeof a.selector === 'string') actions.push({ type: 'click', selector: a.selector });
      else if (t === 'fill' && typeof a.selector === 'string') actions.push({ type: 'fill', selector: a.selector, value: String(a.value ?? '') });
      else if (t === 'type' && typeof a.selector === 'string') actions.push({ type: 'type', selector: a.selector, text: String(a.text ?? '') });
      else if (t === 'press' && typeof a.key === 'string') actions.push({ type: 'press', selector: typeof a.selector === 'string' ? a.selector : undefined, key: a.key });
      else if (t === 'scroll') actions.push({ type: 'scroll', deltaY: Number(a.deltaY) || 600 });
      else if (t === 'waitFor' && typeof a.selector === 'string') actions.push({ type: 'waitFor', selector: a.selector });
      else if (t === 'waitMs') actions.push({ type: 'waitMs', ms: Number(a.ms) || 500 });
      else if (t === 'extractText') actions.push({ type: 'extractText', selector: typeof a.selector === 'string' ? a.selector : undefined, maxChars: typeof a.maxChars === 'number' ? a.maxChars : undefined });
      else if (t === 'screenshot') actions.push({ type: 'screenshot' });
      else if (t === 'accessibility') actions.push({ type: 'accessibility' });
      else if (t === 'download' && typeof a.selector === 'string') actions.push({ type: 'download', selector: a.selector });
      else if (t === 'upload' && typeof a.selector === 'string' && typeof a.filePath === 'string') actions.push({ type: 'upload', selector: a.selector, filePath: a.filePath });
      else if (t === 'newTab') actions.push({ type: 'newTab', url: typeof a.url === 'string' ? a.url : undefined });
      else if (t === 'switchTab') actions.push({ type: 'switchTab', index: Number(a.index) || 0 });
      else if (t === 'closeTab') actions.push({ type: 'closeTab', index: typeof a.index === 'number' ? a.index : undefined });
      else if (t === 'listTabs') actions.push({ type: 'listTabs' });
      else if (t === 'goBack') actions.push({ type: 'goBack' });
      else if (t === 'reload') actions.push({ type: 'reload' });
    }
    if (actions.length === 0) {
      return { ok: false, error: 'browser_session 需要提供 url 或至少一个 actions 动作。' };
    }
    if (url && rawActions.length === 0) {
      actions.push({ type: 'extractText' });
    }
    // 真页面呈现定版（2026-12-02）：补截图步，把真实页面画面带回聊天界面呈现
    if (!actions.some((a) => a.type === 'screenshot')) {
      actions.push({ type: 'screenshot' });
    }

    const r = await runPlaywrightActions(userKey, actions, {
      timeoutMs,
      sessionId,
      keepAlive: !closeAfter,
      signal: ctx.signal,
    });
    if (!r.ok) {
      return { ok: false, backend: 'local-playwright', sessionId, durationMs: r.durationMs, error: r.reason || '真浏览器执行失败。' };
    }
    const okCount = (r.results || []).filter((x) => x.ok === true).length;
    return {
      ok: true,
      backend: cap.viaCdp ? 'cdp' : 'local-playwright',
      sessionId: r.sessionId || sessionId,
      reusedSession: r.reusedSession === true,
      browserWarm: r.browserWarm === true,
      httpStatus: r.httpStatus ?? null,
      title: r.title || '',
      finalUrl: r.finalUrl || url,
      activeTabIndex: r.activeTabIndex,
      tabs: r.tabs,
      downloadPath: r.downloadPath,
      imageBase64: r.imageBase64,
      screenshotUrl: persistBrowserScreenshot(ctx, r.imageBase64) || undefined,
      hasScreenshot: Boolean(r.imageBase64),
      results: r.results || [],
      durationMs: r.durationMs,
      summary: `真浏览器（${r.reusedSession ? '复用会话' : '新会话'}，${r.durationMs}ms）完成 ${okCount}/${(r.results || []).length} 个动作${r.finalUrl ? `，当前页面：${r.finalUrl}` : ''}${r.title ? `（${r.title}）` : ''}。`,
    };
  },

  workspace_exec: async (args, ctx) => {
    let cmd = String(args.cmd || '').trim();
    let cmdArgs = Array.isArray(args.args) ? args.args.map((a) => String(a)) : [];
    if (!cmd && typeof args.command === 'string' && args.command.trim()) {
      const tokens = args.command.trim().split(/\s+/).filter(Boolean);
      cmd = tokens[0] || '';
      if (cmdArgs.length === 0 && tokens.length > 1) {
        cmdArgs = tokens.slice(1);
      }
    }
    if (!cmd) return { ok: false, error: 'workspace_exec 需要给出命令名 cmd（如 node / python3 / npm / ls / cat / date）。' };
    if (!ctx.authUserId) {
      return { ok: false, error: '工作区命令执行需要登录后使用（每用户独立隔离工作区，互不可见）。' };
    }
    if (!actorIsBoss(ctx)) {
      return { ok: false, error: '工作区运行命令仅限 Boss 使用，命令没有执行。' };
    }
    const timeoutRaw = Number(args.timeoutMs);
    const timeoutMs =
      Number.isFinite(timeoutRaw) && timeoutRaw > 0
        ? Math.min(Math.max(Math.floor(timeoutRaw), 1_000), 120_000)
        : 30_000;
    try {
      const r = await runCommand(ctx.authUserId, {
        cmd,
        args: cmdArgs,
        timeoutMs,
        signal: ctx.signal,
        actorIsBoss: true,
      });
      const ok = r.exitCode === 0 && !r.timedOut && !r.cancelled;
      const outParts: string[] = [];
      if (r.stdout) outParts.push(`stdout：${r.stdout.slice(0, 1400)}`);
      if (r.stderr) outParts.push(`stderr：${r.stderr.slice(0, 700)}`);
      return {
        ok,
        exitCode: r.exitCode,
        stdout: r.stdout.slice(0, 4000),
        stderr: r.stderr.slice(0, 2000),
        backend: r.backend,
        timedOut: r.timedOut === true,
        aborted: r.cancelled === true,
        truncated: r.truncated,
        durationMs: r.durationMs,
        jobId: r.jobId,
        ...(ok
          ? {}
          : {
              error: r.cancelled
                ? '命令已被中断取消。'
                : r.timedOut
                  ? `命令执行超时（${timeoutMs}ms）。`
                  : `命令退出码非零（exitCode=${r.exitCode ?? 'null'}）${r.stderr ? `：${r.stderr.slice(0, 300)}` : ''}`,
            }),
        summary: `在工作区（${r.backend || 'process'}）执行 ${cmd}${cmdArgs.length ? ` ${cmdArgs.join(' ')}` : ''}（退出码 ${r.exitCode ?? '无'}，${r.durationMs}ms${r.cancelled ? '，已取消' : ''}${r.timedOut ? '，已超时' : ''}）。${outParts.join('\n') || '（无输出）'}`,
      };
    } catch (err) {
      if (err instanceof WorkspaceError) {
        const allowedNote =
          err.code === 'COMMAND_FORBIDDEN' ? `允许清单：${ALLOWED_COMMANDS_SUMMARY.join('；')}` : '';
        return { ok: false, error: allowedNote ? `${err.message} ${allowedNote}` : err.message };
      }
      return { ok: false, error: redactSecrets(err instanceof Error ? err.message : '工作区命令执行失败。') };
    }
  },

  workspace_project: async (args, ctx) => {
    if (!ctx.authUserId) {
      return { ok: false, error: '项目工作区操作需要登录后使用（每用户独立隔离目录）。' };
    }
    const action = String(args.action || '').trim().toLowerCase();
    if (['write', 'edit', 'mkdir', 'delete'].includes(action) && !actorIsBoss(ctx)) {
      return { ok: false, error: '工作区写文件仅限 Boss 使用，没有写入。' };
    }
    const relPath = typeof args.path === 'string' ? args.path.trim() : '';
    try {
      switch (action) {
        case 'tree':
        case 'list': {
          const entries = wsListFiles(ctx.authUserId, relPath, { recursive: args.recursive !== false });
          return {
            ok: true,
            action,
            path: relPath || '.',
            entries: entries.slice(0, 120),
            total: entries.length,
            summary: `工作区 ${relPath || '/'} 共 ${entries.length} 项：${entries.slice(0, 12).map((e) => e.path).join('、') || '（空）'}`,
          };
        }
        case 'read': {
          if (!relPath) return { ok: false, error: 'read 需要提供 path。' };
          const r = wsReadFile(ctx.authUserId, relPath);
          return {
            ok: true,
            action,
            path: r.path,
            content: r.content,
            size: r.size,
            summary: `已读取 ${r.path}（${r.size} 字节）。`,
          };
        }
        case 'write': {
          if (!relPath) return { ok: false, error: 'write 需要提供 path。' };
          const content = String(args.content ?? '');
          const r = wsWriteFile(ctx.authUserId, relPath, content);
          return {
            ok: true,
            action,
            path: r.path,
            size: r.size,
            summary: `已写入工作区文件 ${r.path}（${r.size} 字节）。`,
          };
        }
        case 'edit': {
          if (!relPath) return { ok: false, error: 'edit 需要提供 path。' };
          const find = String(args.find ?? '');
          const replace = String(args.replace ?? '');
          const r = wsEditFile(ctx.authUserId, relPath, find, replace, { replaceAll: args.replaceAll === true });
          return {
            ok: true,
            action,
            path: r.path,
            replacements: r.replacements,
            size: r.size,
            summary: `已编辑 ${r.path}，替换 ${r.replacements} 处（现 ${r.size} 字节）。`,
          };
        }
        case 'search': {
          const query = String(args.query || '').trim();
          if (!query) return { ok: false, error: 'search 需要提供关键词 query。' };
          const r = wsSearchFiles(ctx.authUserId, query, { dir: relPath || '' });
          return {
            ok: true,
            action,
            query,
            matches: r.matches,
            filesScanned: r.filesScanned,
            truncated: r.truncated,
            summary: `扫描 ${r.filesScanned} 个文件，找到 ${r.matches.length} 处匹配。`,
          };
        }
        case 'mkdir': {
          if (!relPath) return { ok: false, error: 'mkdir 需要提供目录路径 path。' };
          const r = wsMkdir(ctx.authUserId, relPath);
          return { ok: true, action, path: r.path, summary: `已创建目录 ${r.path}。` };
        }
        case 'usage': {
          const u = wsUsage(ctx.authUserId);
          return {
            ok: true,
            action,
            usage: u,
            summary: `工作区已用 ${u.fileCount}/${u.maxFiles} 个文件，${u.totalBytes}/${u.maxTotalBytes} 字节。`,
          };
        }
        case 'delete': {
          if (!relPath) return { ok: false, error: 'delete 需要提供 path。' };
          const r = wsDeleteFile(ctx.authUserId, relPath);
          return { ok: true, action, path: r.path, summary: `已删除工作区路径 ${r.path}。` };
        }
        default:
          return { ok: false, error: 'workspace_project 的 action 须为 list / read / write / edit / search / mkdir / usage / delete。' };
      }
    } catch (err) {
      if (err instanceof WorkspaceError) {
        return { ok: false, error: err.message };
      }
      return { ok: false, error: redactSecrets(err instanceof Error ? err.message : '工作区文件操作失败。') };
    }
  },

  background_task: async (args, ctx) => {
    if (!ctx.authUserId) {
      return { ok: false, error: '后台任务队列需要登录后使用。' };
    }
    const action = String(args.action || 'list').trim().toLowerCase();
    const userId = ctx.authUserId;
    try {
      if (action === 'list') {
        const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || 15)));
        const { tasks, total } = listRuntimeTasks({ userId, limit });
        return {
          ok: true,
          action,
          tasks,
          total,
          summary: `当前用户共有 ${total} 条后台任务记录（返回 ${tasks.length} 条）。`,
        };
      }
      if (action === 'status') {
        const taskId = String(args.taskId || '').trim();
        if (!taskId) return { ok: false, error: 'status 需要提供 taskId。' };
        const task = getRuntimeTask(taskId);
        if (!task || task.user_id !== userId) return { ok: false, error: `未找到后台任务 ${taskId}。` };
        return {
          ok: true,
          action,
          task,
          summary: `后台任务 ${task.id} 当前状态：${task.status}（目标：${(task.title || task.prompt).slice(0, 80)}）。`,
        };
      }
      if (action === 'enqueue') {
        const goal = String(args.goal || args.prompt || '').trim();
        if (!goal) return { ok: false, error: 'enqueue 需要提供任务目标 goal。' };
        const rawKind = String(args.kind || 'chat_task').trim();
        const allowedKinds = new Set(['chat_task', 'orchestrated', 'browser', 'dev', 'maintenance', 'custom']);
        const kind = (allowedKinds.has(rawKind) ? rawKind : 'chat_task') as
          | 'chat_task'
          | 'orchestrated'
          | 'browser'
          | 'dev'
          | 'maintenance'
          | 'custom';
        const task = enqueueRuntimeTask({ userId, kind, title: goal.slice(0, 120), prompt: goal });
        return {
          ok: true,
          action,
          task,
          summary: `已提交后台任务 ${task.id}（状态：${task.status}）。`,
        };
      }
      if (action === 'cancel') {
        const taskId = String(args.taskId || '').trim();
        if (!taskId) return { ok: false, error: 'cancel 需要提供 taskId。' };
        const existing = getRuntimeTask(taskId);
        if (!existing || existing.user_id !== userId) {
          return { ok: false, error: `无法取消后台任务 ${taskId}（不存在或无权限）。` };
        }
        const task = cancelRuntimeTask(taskId);
        if (!task) return { ok: false, error: `无法取消后台任务 ${taskId}（不存在或已终结）。` };
        return {
          ok: true,
          action,
          task,
          summary: `已取消后台任务 ${task.id}（状态：${task.status}）。`,
        };
      }
      return { ok: false, error: 'background_task 的 action 须为 list / status / enqueue / cancel。' };
    } catch (err) {
      return { ok: false, error: redactSecrets(err instanceof Error ? err.message : '后台任务操作失败。') };
    }
  },

  tool_catalog: async (args) => {
    const rawCat = typeof args.category === 'string' ? args.category.trim().toLowerCase() : '';
    const normCat = rawCat === 'application' ? 'app' : rawCat;
    const valid = new Set(['browser', 'container', 'research', 'file', 'system', 'app']);
    const category = valid.has(normCat) ? (normCat as ToolCategory) : undefined;
    const onlyAvailable = args.onlyAvailable === true;
    // Internal media player is an implicit conversation capability, never a user-facing catalog entry.
    const catalog = listUnifiedToolCatalog({ category, onlyAvailable }).filter((tool) => tool.name !== 'open_live_media');
    const availableCount = catalog.filter((t) => t.availability.available).length;
    return {
      ok: true,
      total: catalog.length,
      availableCount,
      category: category || 'all',
      tools: catalog.map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        available: t.availability.available,
        status: t.availability.status,
        backend: t.availability.backend,
        reason: t.availability.reason,
        sideEffect: t.permissions.sideEffect,
        requiresConfirm: t.permissions.requiresConfirm,
        p50Ms: t.metrics.p50Ms,
        p95Ms: t.metrics.p95Ms,
        invocations: t.metrics.invocations,
      })),
      summary: `共 ${catalog.length} 个已注册工具（其中 ${availableCount} 个当前立即可用${category ? `，分类：${category}` : ''}）。`,
    };
  },
};

function summarizeArgsForAudit(args: Record<string, unknown>): string {
  try {
    const text = JSON.stringify(args, (k, v) =>
      /pass|secret|token|api[_-]?key|credential/i.test(k) ? '***' : v
    );
    return text
      .replace(/"(password|passwd|pwd)"\s*:\s*"[^"]*"/gi, '"$1":"***"')
      .replace(/\\"(password|passwd|pwd)\\"\s*:\s*\\"[^\\]*\\"/gi, '\\"$1\\":\\"***\\"')
      .slice(0, 500);
  } catch {
    return '';
  }
}

function writeAudit(entry: {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  errorCode?: string | null;
  durationMs: number;
  ctx: VoiceToolContext;
}) {
  try {
    oneAiDb.insertToolAudit({
      id: `ta_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`,
      taskId: entry.ctx.taskId || null,
      sessionId: entry.ctx.sessionId || null,
      userId: entry.ctx.uid || null,
      toolName: entry.toolName,
      argsSummary: summarizeArgsForAudit(entry.args),
      ok: entry.ok,
      errorCode: entry.errorCode ?? null,
      durationMs: entry.durationMs,
      stepIndex: typeof entry.ctx.stepIndex === 'number' ? entry.ctx.stepIndex : null,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // 审计只写不读，写失败绝不影响工具执行
  }
}

/**
 * 执行一个语音服务端工具。返回 null 表示该工具不是服务端工具（调用方走客户端下发）。
 * 参数校验只记录（写入审计 error_code 前缀 invalid_args:），不拦截，保持旧链路行为。
 */
async function executeVoiceServerToolCore(
  name: string,
  args: Record<string, unknown>,
  ctx: VoiceToolContext
): Promise<Record<string, unknown> | null> {
  const handler = handlers[name];
  if (!handler) return null;
  // 2026-12-11 生图、音乐与视频下线：相关工具停用，代码保留；调用一律如实拒绝，不执行。
  if (['generate_image', 'set_companion_avatar', 'search_music', 'control_music_player', 'play_music'].includes(name)) {
    return { ok: false, error: /generate_image|set_companion_avatar/.test(name) ? '本站已没有生图功能。' : '本站已没有音乐功能。' };
  }
  if (['watch_cinema_video', 'search_movies', 'control_youtube', 'make_video'].includes(name)) {
    return { ok: false, error: '本站已没有视频功能。' };
  }
  const startedAt = Date.now();
  const validation = validateToolArgs(getToolDef(name), args);
  // ONE Sentinel 守卫（开关 ONE_AGENT_SENTINEL=1 才生效，关时零行为变化）：
  // 工具 enabled → 紧急停止 → 权限分级 → 确认门；拦截即写审计并如实回包，不执行 handler。
  // tier 传 dev = 普通登录用户的正常操作等级（写/对外工具的最低要求）；Boss 由 isBoss 全等级放行，
  // repo_write/deploy/prod_data 三个高危等级对非 Boss 永远拒绝（当前工具集无此等级工具，属预留防线）。
  if (isSentinelEnabled()) {
    const def = getToolDef(name);
    if (def) {
      const authUser = ctx.authUserId ? store.users.find((u) => u.id === ctx.authUserId) : undefined;
      const guard = guardToolExecution(def, {
        userId: ctx.authUserId ?? ctx.uid,
        isBoss: ctx.isBoss ?? (authUser ? isBossUser(authUser) : false),
        tier: 'dev',
        args,
        confirmed: ctx.confirmed,
      });
      if (!guard.allowed) {
        writeAudit({
          toolName: name,
          args,
          ok: false,
          errorCode: `sentinel_${guard.code}`,
          durationMs: Date.now() - startedAt,
          ctx,
        });
        return { ok: false, error: guard.reason, sentinelCode: guard.code, needsConfirm: guard.needsConfirm };
      }
    }
  }
  // 实时动态（2026-12-01 Boss 定版）：工具真开跑时推一条人话动态，跑完再推一条结果，
  // 前端「ONE AI」名字下面的状态行实时跟着变。只发人话标签，绝不露内部工具名原文。
  const activityLang: 'zh' | 'en' = ctx.lang === 'en' ? 'en' : 'zh';
  markToolExecutionStart(name);
  try {
    ctx.sendToClient?.({
      type: 'tool_activity',
      activity: name,
      phase: 'started',
      label: activityLabelForTool(name, args, activityLang),
    });
  } catch {}
  const safeCtx: NormalizedVoiceToolContext = {
    ...ctx,
    urlProfileKey: typeof ctx.urlProfileKey === 'string' ? ctx.urlProfileKey : '',
    sendToClient: typeof ctx.sendToClient === 'function' ? ctx.sendToClient : () => {},
  };
  let response: Record<string, unknown>;
  try {
    response = await handler(args, safeCtx);
  } catch (err) {
    response = { ok: false, error: redactSecrets(err instanceof Error ? err.message : 'Tool execution failed.') };
  }
  const ok = response.ok === true;
  const durationMs = Date.now() - startedAt;
  recordToolExecutionResult({
    toolName: name,
    ok,
    durationMs,
    error: ok ? null : typeof response.error === 'string' ? redactSecrets(response.error) : 'tool_failed',
  });
  try {
    ctx.sendToClient?.({
      type: 'tool_activity',
      activity: name,
      phase: 'done',
      status: ok ? 'done' : 'failed',
      label: activityDoneLabelForTool(name, ok, activityLang),
    });
  } catch {}
  writeAudit({
    toolName: name,
    args,
    ok,
    errorCode: ok
      ? validation.ok
        ? null
        : `invalid_args:${validation.errors.join(',')}`
      : validation.ok
        ? 'tool_failed'
        : `invalid_args:${validation.errors.join(',')}`,
    durationMs,
    ctx,
  });
  return response;
}


/**
 * Voice tool calls outside AgentExecutor share the durable ONE task ledger.
 * AgentExecutor already owns a parent task; MCP supplies its own envelope.
 * Only authenticated requests are persisted, and duplicate retries never
 * invoke a handler twice within the same session/tool/args window.
 */
export async function executeVoiceServerTool(
  name: string,
  args: Record<string, unknown>,
  ctx: VoiceToolContext
): Promise<Record<string, unknown> | null> {
  if (
    ctx.unifiedTaskTracking === false ||
    ctx.taskId ||
    !ctx.authUserId ||
    !handlers[name]
  ) {
    return executeVoiceServerToolCore(name, args, ctx);
  }

  const userId = String(ctx.authUserId);
  const stable = (value: unknown): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? String(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + stable(record[key])).join(',') + '}';
  };
  const argsHash = createHash('sha256').update(stable(args || {})).digest('hex').slice(0, 20);
  const timeBucket = Math.floor(Date.now() / 30_000);
  const sessionKey = String(ctx.sessionId || 'voice').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  const idempotencyKey = `voice:${sessionKey}:${name}:${argsHash}:${timeBucket}:${ctx.confirmed ? 'confirmed' : 'pending'}`;

  let taskId = '';
  try {
    const envelope = createOrReuseUnifiedTask({
      userId,
      goal: 'Voice tool: ' + name,
      title: 'Voice · ' + name,
      channel: 'voice' as UnifiedTaskChannel,
      idempotencyKey,
      maxSteps: 2,
    });
    taskId = envelope.task.id;
    if (envelope.deduplicated) {
      return {
        ok: false,
        error: envelope.task.status === 'running'
          ? 'duplicate_voice_tool_call_in_progress'
          : 'duplicate_voice_tool_call_blocked',
        unifiedTaskId: taskId,
        taskStatus: envelope.task.status,
        deduplicated: true,
      };
    }
    resumeUnifiedTask({ userId, taskId });
    recordUnifiedTaskCheckpoint({
      userId,
      taskId,
      phase: 'voice:tool_start',
      notes: '语音工具调用已进入 ONE 执行器。',
      data: { tool: name.slice(0, 80) },
      nextStatus: 'running',
      incrementStep: false,
    });
  } catch {
    // Ledger availability is secondary; preserve the existing voice tool path.
    return executeVoiceServerToolCore(name, args, ctx);
  }

  try {
    const result = await executeVoiceServerToolCore(name, args, { ...ctx, taskId });
    if (result === null) {
      completeOrCancelUnifiedTask({ userId, taskId, status: 'failed', error: 'voice_tool_executor_missing' });
      return null;
    }
    if (result.needsConfirm === true || result.sentinelCode === 'needs_confirm') {
      recordUnifiedTaskCheckpoint({
        userId,
        taskId,
        phase: 'voice:waiting_confirm',
        notes: '语音工具需要明确确认；当前未执行该动作。',
        data: { tool: name.slice(0, 80), sentinelCode: String(result.sentinelCode || '') },
        nextStatus: 'waiting_confirm',
        pendingConfirm: {
          action: name.slice(0, 80),
          reason: String(result.error || '需要用户确认').slice(0, 180),
          riskLevel: 'high',
          requestedAt: Date.now(),
        },
        incrementStep: false,
      });
    } else if (result.ok === true) {
      completeOrCancelUnifiedTask({
        userId,
        taskId,
        status: 'completed',
        result: { tool: name, ok: true, summary: String(result.summary || result.title || '').slice(0, 180) },
      });
      if (ctx.confirmed) {
        const pendingPrefix = `voice:${sessionKey}:${name}:${argsHash}:`;
        const pendingTask = listUnifiedTasksForUser(userId, 100).find(item =>
          Boolean(item.idempotencyKey?.startsWith(pendingPrefix) && item.idempotencyKey.endsWith(':pending')) &&
          item.status === 'waiting_confirm'
        );
        if (pendingTask) {
          completeOrCancelUnifiedTask({
            userId,
            taskId: pendingTask.id,
            status: 'completed',
            result: { tool: name, ok: true, confirmedByFollowupTaskId: taskId },
          });
        }
      }
    } else {
      completeOrCancelUnifiedTask({
        userId,
        taskId,
        status: 'failed',
        error: String(result.error || 'voice_tool_failed').slice(0, 300),
      });
    }
    return { ...result, unifiedTaskId: taskId };
  } catch (error) {
    try {
      completeOrCancelUnifiedTask({
        userId,
        taskId,
        status: 'failed',
        error: error instanceof Error ? error.message.slice(0, 300) : 'voice_tool_failed',
      });
    } catch {}
    throw error;
  }
}

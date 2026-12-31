import express from 'express';
import { createServer as createViteServer } from 'vite';
import http from 'node:http';
// @ts-ignore - ws types may not resolve in this environment
import { WebSocketServer } from 'ws';
// @ts-ignore
import type { WebSocket } from 'ws';
import dotenv from 'dotenv';
import { createHash, randomBytes } from 'node:crypto';
import {
  store,
  stripBookContent,
  BOSS_USER_ID,
  ACCESS_KEY_DURATIONS,
  isBossIdentifier,
  isBossUser,
} from './server/store.ts';
import { bossAccountId, bossEmail, legacyBossUserId, scrubBossSecretText } from './server/bossIdentity.ts';
import { startWechatPublishScheduler, publishWechatArticle, beijingSlot } from './server/wechatPublish.ts';
import { estimateSegmentTimings, type TtsTimingSegmentInput } from './server/ttsTiming.ts';
import { getTtsDiskCache, setTtsDiskCache, TTS_DISK_CACHE_MAX_TEXT_LEN } from './server/ttsDiskCache.ts';
import { extractPublicClientIp, resolvePresenceLocation } from './server/presenceGeo.ts';
import type { AccessKeyDuration, AccessKeyRecord, KeyApplicationRecord } from './src/types/index.ts';
import { toPublicUser } from './server/privacy.ts';
import { canViewProfileByPolicy, canSearchByField } from './server/privacyPolicy.ts';
import {
  assertSafePublicUrl,
  escapeHtml,
  parseSafePublicUrlSync,
  readResponseBufferWithLimit,
  resolveConfinedFilePath,
  safePublicFetch,
} from './server/urlSafety.ts';
import { Modality, ThinkingLevel } from '@google/genai';
import { aiGateway } from './server/aiGateway.ts';
import { DIALECT_PROFILES, normalizeRegister, translateStructured, translateStructuredStream, type GlossaryEntry } from './server/translationEngine.ts';
import { createOneAiAdminRouter } from './server/oneAi/adminRoutes.ts';
import { createOneSearchRouter } from './server/search/index.ts';
import { createOneAiAgentRouter } from './server/oneAi/agentOrchestrator.ts';
import { handleEnvironmentWeatherRoute, handleWeatherSearchRoute } from './server/environmentWeather.ts';
import { handleReaderFontAssetRoute, handleReaderFontsCssRoute } from './server/chinaFontProxy.ts';
import { oneAiDb } from './server/oneAi/db.ts';
import { autoActivateReadyEndpoints, runGlobalModelDiscovery } from './server/oneAi/discovery.ts';
import { oneAiRouter } from './server/oneAi/router.ts';
import { sanitizeBookReadingPosition, sanitizeQuoteContext } from './server/library/readerLocation.ts';
import {
  ALLOWED_EXPRESSIVE_VOICES,
  buildExpressiveTtsStyle,
  getBossAiModulesConfig,
  getBossAiModulesSnapshot,
  recordBossModuleAiEvent,
  updateBossAiModulesConfig,
  type ExpressiveVoiceName,
} from './server/oneAi/moduleAiConfig.ts';
import {
  acquireStreamLock,
  AI_CHAT_ROUNDS_EXCEEDED_MESSAGE,
  checkAiChatRoundLimit,
  checkIdempotency,
  checkUserQuota,
  clearIdempotencyInFlight,
  configureFirstRegisteredAdminResolver,
  isInternalEvalHeader,
  isOneAiAdmin,
  isSelfDevAllowed,
  markIdempotencyFinished,
  markIdempotencyStarted,
  recordAiChatRound,
  requireAdminMiddleware,
  resetStreamLocks,
} from './server/oneAi/quotaAndSecurity.ts';
import type { PrivacyMode, UnifiedContentPart, UnifiedMessage } from './server/oneAi/types.ts';
import { getGeminiClient, getGeminiLiveClient, getGeminiTtsClient } from './server/geminiClient.ts';
import { streamTtsPcmChunks } from './server/ai/predictiveVoiceStream.ts';
import {
  streamGentleSpeechPcm,
  synthesizeGentleSpeechAudio,
} from './server/ai/neuralGentleTts.ts';
import { planNextAutonomousStep } from './server/ai/jarvisAutonomousPlanner.ts';
import {
  cancelDurableTask,
  confirmDurableTaskStep,
  resumeDurableComputerUseTask,
  runServerComputerUseStream,
  subscribeToDurableTask,
  steerDurableTask,
} from './server/ai/jarvisComputerUseEngine.ts';
import {
  authorizeJarvisAction,
  resolveSafePublicOrigin,
} from './server/ai/jarvisSecurity.ts';
import {
  getDurableTask,
  listDurableTasks,
  recoverOrphanedJarvisTasksOnBoot,
} from './server/ai/jarvisDurableStore.ts';
import {
  buildMacBootstrapScript,
  createShortLivedPairSession,
  verifyShortLivedPairCode,
} from './server/ai/jarvisConsolePairing.ts';
import {
  attachJarvisDesktopRelayWs,
  deriveUserBridgeToken,
  execDesktopRelayAction,
  getDesktopRelayEvents,
  getDesktopRelayStatus,
  sendDesktopRelayScreenFrame,
  getIsolatedBridgeUserId,
  isVerifiedBridgeToken,
  registerIssuedBridgeToken,
} from './server/ai/jarvisDesktopRelay.ts';
import { createAiCoreRouter } from './server/ai/coreRouter.ts';
import { registerUnifiedCoreRoutes } from './server/unifiedCore/routes.ts';
import { registerOneCoreRoutes } from './server/oneCore/routes.ts';
import { registerNexusRoutes } from './server/nexus/routes.ts';
import { registerAiSessionResolver } from './server/ai/gateway/auth.ts';
import { attachAiCompanionWs } from './server/ai/rtc/wsCompanion.ts';
import {
  hasUnifiedLiveEngine,
  isGeminiModelInCooldown,
  recordGeminiModelFailure,
  runLibraryAiRace,
  runLibraryAiStreamRace,
  runUnifiedAiTurn,
  UNIFIED_LITE_MODEL,
  UNIFIED_PRIMARY_MODEL,
} from './server/ai/unifiedAiCore.ts';
import { createConfidentialityStreamGuard, filterConfidentialityLeak, hasConfidentialityLeak } from './server/ai/confidentialityLock.ts';
import { buildLibraryAiCacheKey, libraryAiResponseCache } from './server/libraryAiCache.ts';
import {
  AI_COMPANION_TOOLS,
  getVoiceToolDeclarations,
  buildCompanionSystemInstruction,
  formatPageContextForModel,
  withAuthPageContext,
  type LivePageContextSummary,
} from './server/aiLiveTools.ts';
import {
  listUnifiedToolCatalog,
  validateToolCallByName,
  type ToolCategory,
} from './server/ai/toolRegistry.ts';
import { checkToolHealth } from './server/ai/toolHealth.ts';
import { getExecutionTrace, listExecutionTraces } from './server/ai/executionTrace.ts';
import { getAllToolMetrics } from './server/ai/toolMetrics.ts';
import { getBrowserPoolMetrics } from './server/agentBrowser/playwright.ts';
import { getCommandRunnerMetrics } from './server/agentWorkspace/commandRunner.ts';
import { runAgentTask, sanitizeClientTaskId, type AgentStepEvent } from './server/ai/agentExecutor.ts';
import { cancelPartnerTask, runPartnerAgentTask } from './server/ai/partnerBackground.ts';
import { guardUnbackedClaimsInDirectReply } from './server/ai/resultVerifier.ts';
import { isTextToolsEnabled } from './server/ai/reasoningEngine.ts';
import { isPlainConversationalTurn, taskBlocksFastLane } from './server/ai/plainChatFastLane.ts';
import { buildPersonaStatePromptSection } from './server/ai/personaState.ts';
import {
  buildTaskStateSummary,
  getAgentTask,
  isResumableTaskStatus,
  toTaskProgressView,
  transitionAgentTask,
  updateAgentTask,
} from './server/ai/taskState.ts';
import { buildConversationPrompt, normalizeConversationHistory } from './server/aiConversation.ts';
import {
  aiMemoryStore,
  type MemoryCategory,
  type MemoryStatus,
} from './server/ai/memoryStore.ts';
import {
  analyzeDialogueTurn,
  isConversationalFramingNotCommand,
} from './server/ai/intentAnalyzer.ts';
import {
  generateContextAwareFallbackReply,
  persistTurnAndExtractMemories,
  prepareDialogueContext,
  companionPersonaForMemberNumber,
  resolveCompanionPersonaId,
  stripAiControlTags,
} from './server/ai/contextOrchestrator.ts';
import {
  isSemanticMemoryEnabled,
  issueMemoryIdentityToken,
  resolveSemanticMemoryOwnerId,
} from './server/ai/semanticMemory.ts';
import { solvePrecisionQuery } from './src/utils/precisionSolver.ts';
import { matchPureSocialBanter, parseInstantAgentAction } from './src/utils/oneAgentController.ts';
import { cacheJupiterSearch, getCachedJupiterSearch, getJupiterEarthContent, mergeAndRankJupiterResults, searchEarthAudio, searchEarthImages, searchEarthIndex, type JupiterResult } from './server/jupiterSearch.ts';
import { buildReadingPrompt, resolveReadingEvidence } from './server/libraryReadingAi.ts';
import { EpubArchiveError, fetchAllowedEpubResponse, isSyntacticallyValidEpubCfi, readBoundedEpubArchive } from './server/libraryEpubSecurity.ts';
import { fetchAndExtract, fetchBookFullText, fetchRawHtml, searchGitHubRepositories, searchGoogleCategory, searchGoogleImages, searchWeb, searchWebProviders, searchZLibraryDiscovery, type JupiterExternalSearchCategory, type SearchResult } from './server/webFetcher.ts';
import { classifyProxyFailure, createBrowserProxyHandler, renderProxyLoginRequiredPage } from './server/browserProxy.ts';
import { searchYouTubeVideos } from './server/youtubeSearch.ts';
import {
  LANGUAGE_CATALOG,
  ROLEPLAY_SCENARIOS,
  analyzeArabicLiveUtterance,
  analyzeWorldLiveUtterance,
  coachWorldTutorUtterance,
  continueRoleplayTurn,
  draftFastNextSuggestions,
  draftInstantNextSuggestions,
  generateLanguageQuizPack,
  generateSpokenRescue,
  normalizeStudyLang,
  runArabicLiveFallbackTurn,
  runWorldLiveFallbackTurn,
  startRoleplaySession,
  type StudyLevel,
} from './server/languageCoach.ts';
import {
  generateAiImage,
  type ImageAspectRatio,
  type ImageGenMode,
} from './server/aiImageGenerator.ts';
import { buildLibraryFacets, getLibraryConnector, isLibraryConnectorEnabled, libraryConnectors, RightsCategory, searchLibrary, type ExternalLibraryRecord, type LibrarySource } from './server/integrations/libraries/index.ts';
import { runBookHarvest } from './server/bookHarvester.ts';
import { coverSvg } from './server/coverEngine.ts';
import { absorbExternalRecords, crawlResourceBatch, curatedHomeShelves, isJunkBook, getResourceBook, getResourceBookByToken, loadResourceLibrary, publicBookToken, readShamelaBookChapters, readShamelaPage, browseResourceLibrary, resourceCategories, resourceCounts, rotatingResourceGroup, searchResourceLibrary, SOURCE_DISPLAY_LABELS, startResourceCrawler, withCover } from './server/resourceLibrary.ts';
import { isExcludedCommunistContent } from './server/library/formalBookFilter.ts';
import { convertPdfBufferToEpub3, ensureBookEpubFromChapters, readCachedEpub, writeCachedEpub } from './server/library/epubConverter.ts';
import { crawlOpenBooks } from './server/bookCrawler.ts';
import { loadAnyDailyLibraryCatalogFromDisk, loadDailyLibraryCatalogFromDisk, startDailyLibraryCuratorDaemon } from './server/dailyLibraryCurator.ts';
import {
  searchKnowledge,
  getAllKnowledgeNodes,
  getKnowledgeNode,
  getRelatedNodes,
  getKnowledgeNodeByCountry
} from './server/knowledgeGraph.ts';
import { musicStore } from './server/musicStore.ts';
import { resolveMusicEmbedUrlAsync, searchYouTubeMusic } from './server/youtubeMusicSearch.ts';
import { getChannelIntegrations } from './server/channelIntegrations.ts';
import { getSmsProvider, smsStatus } from './server/smsProvider.ts';
import { getMailProvider, mailStatus, normalizeGoogleOrQQAccount, setMailCredentialsOverride, verifyEmailDomainReal } from './server/mailProvider.ts';

// 邮件凭据：环境变量优先，其次 Boss 后台保存的设置（服务器数据文件）
setMailCredentialsOverride({ user: store.mailConfig().smtpUser, pass: store.mailConfig().smtpPass });
// 通话服务 LiveKit 配置：Boss 后台表单优先，表单为空时用环境变量（表单存服务器数据文件）
setLivekitConfigOverride({ url: store.livekitSettings.url, apiKey: store.livekitSettings.apiKey, apiSecret: store.livekitSettings.apiSecret });
setRemoteContainerConfigOverride({ url: store.vpsAgentSettings.url, secret: store.vpsAgentSettings.secret });
import { createChallenge, deleteChallenge, verifyChallenge, canSendTo, releaseSendSlot, normalizePhone, isValidE164 } from './server/otp.ts';
import {
  getUserPushSubscriptionCount,
  getVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
  sendWebPushToUser,
  validatePushSubscriptionInput,
} from './server/pushNotificationService.ts';
import { attachMessengerWs, wsBroadcastConversationEvent, wsBroadcastToUser, broadcastToUsers, isUserViewingConversation, getWsHealthMetrics, getOnlineWsUserIds } from './server/messengerWs.ts';
import { getSystemHealthSnapshot, startEventLoopMonitor } from './server/systemHealth.ts';
import { gzipSync, brotliCompress, constants as zlibConstants } from 'node:zlib';
import { attachAiLiveWs } from './server/aiLiveWs.ts';
import {
  reportPresence as reportPartnerPresence,
  sendPartnerDelivery,
  takePartnerDeliveries,
  detectPartnerShareIntent,
  isFixedMember,
} from './server/partnerPresence.ts';
import {
  startCoupleCall,
  updateCoupleCallOffer,
  answerCoupleCall,
  addCoupleCallCandidate,
  endCoupleCall,
  getCoupleCallState,
  getCoupleCallIceServers,
} from './server/coupleVoiceCall.ts';
import { addCall, getCallById, listCallsForUser, ensureCallsArray } from './server/calls/index.ts';
import { createCallRecord, acceptCall as acceptCallRecord, rejectCall as rejectCallRecord, cancelCall as cancelCallRecord, endCall as endCallRecord, leaveCall as leaveCallRecord, getActiveCallForUser, issueMediaToken, markActive, markReconnecting, canIssueMediaToken, isActiveCallStatus, cleanupStaleCalls, cleanupStaleCallsDetailed, getCommunicationCapabilities, setLivekitConfigOverride, estimateLivekitUsageThisMonth } from './server/calls/service.ts';
import { pushCallSignal, listCallSignalsForUser, clearCallSignals } from './server/calls/signals.ts';
import {
  findNetworkNodeById,
  getNetworkDeviceConfigForUser,
  getNetworkOverview,
  listDevicesForUser,
  listNetworkNodesWithStatus,
  probeNetworkNode,
  registerNetworkDevice,
  revokeNetworkDeviceForUser,
} from './server/network/service.ts';
import { decideNotification } from './server/notificationPolicy.ts';
import fs from 'node:fs';
import path from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import { buildBilibiliEmbedUrl, searchBilibiliVideos } from './server/bilibiliCrawler.ts';
import { sanitizeAiPlainReply } from './src/utils/aiPlainText.ts';
import {
  createMarkerStreamStripper,
  markerActionToCompanionToolCall,
  neutralizePrematureActionClaims,
  parseActionMarkers,
  stripInternalMarkers,
} from './server/ai/internalMarkers.ts';
import { sanitizeImportedBookText, sanitizeImportedChapterTitle } from './src/utils/bookTextCleaner.ts';
import { getRegisteredProviders } from './server/media/providers.ts';
import { probeDirectMediaUrl, probeEmbedUrl } from './server/media/probe.ts';
import { CURATED_GLOBAL_CN_MUSIC, enrichMusicTrack, enrichVideoItem, getCombinedEnrichedVideos } from './server/media/catalog.ts';
import { dispatchUnifiedMusicSearch, dispatchUnifiedVideoSearch, resolveRegionFromRequest } from './server/media/scheduler.ts';
import { searchTmdbTitles, getTmdbDetail, getTmdbSeasonEpisodes, searchTmdbForAi, getTmdbDailyRecommendations } from './server/tmdbCatalog.ts';
import { getTvmazeEpisodes } from './server/tvmazeCatalog.ts';
import { getOmdbRatings } from './server/omdbRatings.ts';
import { findPlayableSources, hasPlayableSource, archiveFilmToVideo } from './server/videoPlayable.ts';
import { getArchiveOrgClassics } from './server/archiveOrgCatalog.ts';
import { searchOpenImages } from './server/openImageCrawler.ts';
import { discoveryDb } from './server/discovery/database/db.ts';
import { executeUnifiedSearch } from './server/discovery/search/unifiedSearchEngine.ts';
import { startDiscoveryScheduler, runLinkHealthCheck, runRssSync } from './server/discovery/scheduler/taskScheduler.ts';
import { harvestPublicWebUrl } from './server/discovery/connectors/webMetadataConnector.ts';
import { harvestRssFeed } from './server/discovery/connectors/rssConnector.ts';
import {
  crawlIslamicLibraries,
  getFeaturedIslamicBooks,
  seedIslamicLibraryToDiscovery,
  type IslamicLibraryCategory,
  type IslamicLibrarySource
} from './server/islamicLibraryCrawler.ts';
import { registerNoorIslamicLibraryRoutes } from './server/noorIslamicPdfService.ts';
import {
  lookupAuthoritativeDictionary,
  registerAuthoritativeDictionaryRoutes,
} from './server/dictionaryService.ts';
import { normalizeChineseScript } from './server/interpreter/chineseScript.ts';
import { registerLanguageExamRoutes } from './server/languageExam.ts';
// ONE AUTONOMOUS INTELLIGENCE（2026-11-28 批次）：新模块全部开关默认关，关时零行为变化
import {
  registerAgentRuntimeRoutes,
  startAgentRuntime,
  getActiveRuntimeHandles,
} from './server/agentRuntime/index.ts';
import { registerAgentOrchestratorRoutes } from './server/agentOrchestrator/index.ts';
import { registerAgentWorkspaceRoutes } from './server/agentWorkspace/index.ts';
import {
  detectRemoteContainerBackend,
  setRemoteContainerConfigOverride,
} from './server/agentWorkspace/remoteContainerRunner.ts';
import { registerAgentBrowserRoutes } from './server/agentBrowser/index.ts';
import { registerRemoteBrowserRoutes, stopRemoteBrowserSessionForUser } from './server/remoteBrowser/routes.ts';
import { registerAgentSecurityRoutes } from './server/agentSecurity/index.ts';
import { registerAgentMemoryRoutes } from './server/agentMemory/routes.ts';
import { registerAgentDeveloperRoutes } from './server/agentDeveloper/routes.ts';
import { registerRealtimePerceptionRoutes } from './server/voiceTurns/routes.ts';
import { registerMcpAndUnifiedRuntimeRoutes } from './server/mcp/routes.ts';
import { registerPersistentMemoryRoutes } from './server/agentMemory/persistentRoutes.ts';
import { registerSovereignAiRoutes } from './server/sovereignAi/routes.ts';
// ONE LIBRARY INTELLIGENCE（2026-11-29 批次）：智能图书馆，开关 ONE_LIBRARY_INTEL 控制
import { mountLibraryIntel } from './server/libraryIntel/index.ts';
import { mountReadingEngine } from './server/readingEngine/index.ts';
// ONE LANGUAGE INTELLIGENCE（2026-11-29 批次）：语言智能，开关 ONE_LANGUAGE_INTEL 控制
import { mountLanguageIntel } from './server/languageIntel/index.ts';
import { mountLearningLoop } from './server/learningLoop/index.ts';
import { recordReadingEvent } from './server/learningLoop/db.ts';
import { mountMuseState } from './server/museState/index.ts';
// ONE INTERPRETER：实时多语言同声传译系统（WebRTC OpenAI Realtime + Gemini 4 Live Translate + 录音归档 + 双语 PDF）
import { mountInterpreterRoutes } from './server/interpreter/routes.ts';
// ONE-ULI：下一代自主语言智能引擎（非侵入式并行挂载，保留全部既有主链路）
import { mountOneUliRoutes } from './server/one-language-intelligence/routes.ts';
import { handleAIHubStream } from './server/ai/hubOrchestrator.ts';
import { getGoogleImageEngineHealth, resolveSafeGeneratedImagePath } from './server/ai/imageEngine.ts';
import { mountTokenRefineryRoutes } from './server/ai/refineryRoutes.ts';
import { mountSovereignCoreRoutes } from './server/sovereignCore/routes.ts';
import { attachInterpreterWs } from './server/interpreter/wsBridge.ts';
import { companionRoomHub } from './server/interpreter/companionRoomHub.ts';
import { interpreterDb } from './server/interpreter/db.ts';
import { purgeExpiredGuestVocab } from './server/languageIntel/vocabulary.ts';
import {
  GUEST_TEMP_NOTICE_ZH,
  GUEST_TEMP_SHELF_CAP,
  guestTempCutoffIso,
  guestTempUserId,
  guestTempUserIdFromRaw,
  isGuestTempUserId,
  startGuestTempSweep,
} from './server/guestTemp.ts';
// 同传冷启动预热+空闲保活（免费路，ONE_LIVE_WARMUP=0 可关）
import { startLiveTranslationWarmup } from './server/live-audio/warmup.ts';
// 语言基础（2026-11-30 Boss 下达）：每种语言的基础课程，开关 ONE_LANGUAGE_BASICS 控制
import { getBasicsCatalog, getBasicsUnit, findBasicsUnit } from './server/languageBasics.ts';
import { isOneAiSwitchOn } from './server/ai/oneAiSwitches.ts';
import { getLastFlightQuery, liveFlights } from './server/ai/osirisTools.ts';
import { getLastOsirisCard } from './server/ai/osirisTools2.ts';
import { detectOpensourceTtsLang, opensourceTtsLocaleOk, streamOpensourceTtsPcm, synthesizeOpensourceTts } from './server/ai/opensourceTts.ts';
import { defaultRuntimeExecutor } from './server/agentRuntime/worker.ts';
import { parseJsonSafe } from './server/agentRuntime/runtimeDb.ts';

dotenv.config();

// ---------------------------------------------------------------------------
// 全局崩溃兜底（2026-11-29）：服务端此前没有任何 uncaughtException /
// unhandledRejection 处理器，任何游离 Promise 拒绝都会以退出代码 1 杀死进程
// （Enzonic 面板反复「意外停止运行」）。现在：完整堆栈打 console 并同步追加
// 写 crash.log（带时间戳）；unhandledRejection 只记录不退出；
// uncaughtException 记录后退出（状态可能已损坏，交给面板重启，但证据留下了）。
// ---------------------------------------------------------------------------
const CRASH_LOG_DIR = path.resolve(process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'));
const CRASH_LOG_PATH = path.join(CRASH_LOG_DIR, 'crash.log');
function logCrash(kind: string, err: unknown): void {
  const detail = err instanceof Error ? (err.stack || `${err.name}: ${err.message}`) : String(err);
  const line = `[${new Date().toISOString()}] [${kind}] ${detail}\n`;
  console.error(line);
  try {
    fs.mkdirSync(CRASH_LOG_DIR, { recursive: true });
    fs.appendFileSync(CRASH_LOG_PATH, line, 'utf8');
  } catch {
    // 写日志失败绝不能再抛错
  }
}
process.on('unhandledRejection', (reason) => {
  logCrash('unhandledRejection', reason);
});
process.on('uncaughtException', (err) => {
  logCrash('uncaughtException', err);
  process.exit(1);
});

const app = express();
// PORT 环境变量优先（审查第 5 批⑦）：回归测试 harness 以随机 PORT 启动，
// 此前 dev 强制 3000 使 harness 永远等不到就绪。未设 PORT 时默认 3000。
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
startEventLoopMonitor();

if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY === '1' || process.env.EARTH_ONE_SERVE_DIST === 'true') {
  app.set('trust proxy', 1);
}

// Global HTTP security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  next();
});

// Lightweight compression for JSON/text API responses > 1KB (skips SSE & binary streams)
// 2026-12-04 免费提速⑤：客户端支持 br 时优先 Brotli（异步压缩不卡事件循环，
// 质量 5 速度/体积平衡），失败或不支持时回退原 gzip 路径，行为兼容。
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || req.method === 'HEAD') return next();
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const wantsBrotli = /\bbr\b/.test(acceptEnc);
  if (!wantsBrotli && !acceptEnc.includes('gzip')) return next();

  const origJson = res.json.bind(res);
  const sendGzip = (raw: string) => {
    const compressed = gzipSync(Buffer.from(raw, 'utf8'));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    return res.send(compressed);
  };
  res.json = ((body: any) => {
    try {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      const raw = JSON.stringify(body);
      if (raw && raw.length > 1024) {
        if (wantsBrotli) {
          brotliCompress(
            Buffer.from(raw, 'utf8'),
            { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } },
            (err, compressed) => {
              try {
                if (err || res.headersSent) {
                  if (!res.headersSent) sendGzip(raw);
                  return;
                }
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Content-Encoding', 'br');
                res.setHeader('Vary', 'Accept-Encoding');
                res.setHeader('Content-Length', String(compressed.length));
                res.send(compressed);
              } catch {
                if (!res.headersSent) origJson(body);
              }
            },
          );
          return res;
        }
        return sendGzip(raw);
      }
    } catch {
      // Fallback to uncompressed json
    }
    return origJson(body);
  }) as typeof res.json;
  next();
});

// Optional CORS for split web deployment (Pages frontend + separate API). Set CORS_ORIGIN to frontend origin(s), comma-separated.
app.use((req, res, next) => {
  const origin = String(process.env.CORS_ORIGIN || '').trim();
  if (origin) {
    const allow = origin === '*' ? '*' : origin.split(',').map(s => s.trim()).filter(Boolean);
    const reqOrigin = String(req.headers.origin || '');
    if (allow === '*' || (reqOrigin && Array.isArray(allow) && allow.includes(reqOrigin))) {
      res.setHeader('Access-Control-Allow-Origin', allow === '*' ? '*' : reqOrigin);
      res.setHeader('Vary', 'Origin');
      if (allow !== '*') {
        res.setHeader('Access-Control-Allow-Credentials', 'true');
      }
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    } else if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
  }
  next();
});

// Origin verification for cookie-authenticated mutating API requests (CSRF defense)
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const hasBearer = Boolean(req.headers.authorization && req.headers.authorization.startsWith('Bearer '));
  if (hasBearer) return next();
  const hasSessionCookie = Boolean(req.headers.cookie && req.headers.cookie.includes('earth_one_session='));
  if (!hasSessionCookie) return next();
  const reqOrigin = String(req.headers.origin || '').trim();
  if (!reqOrigin) return next();
  if (req.headers['x-requested-with']) return next();
  try {
    const originHost = new URL(reqOrigin).host.toLowerCase();
    const expectedHost = String(
      (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() ||
      req.get('host') ||
      ''
    ).toLowerCase();
    const allowList = String(process.env.CORS_ORIGIN || '')
      .split(',')
      .map(s => s.trim())
      .filter(s => s && s !== '*');
    if ((expectedHost && originHost === expectedHost) || allowList.includes(reqOrigin)) {
      return next();
    }
  } catch {}
  return res.status(403).json({ success: false, error: '请求来源校验未通过，请刷新页面后重试。' });
});

app.use((req, res, next) => {
  if (req.path === '/api/messenger/upload/stream' || req.path === '/api/ai/media/webhook') return next();
  if (
    req.path === '/api/library/islamic/upload-pdf' ||
    req.path === '/api/library/upload-pdf' ||
    /^\/api\/library\/books\/[^/]+\/ebook-chapters$/.test(req.path)
  ) {
    return express.json({ limit: '65mb' })(req, res, next);
  }
  return express.json({ limit: '20mb' })(req, res, next);
});

// 请求体超限（大图原样发）等 body 解析错误：回中文 JSON，别让默认 HTML 错误页/连接重置
// 变成前端看到的英文报错或 Cloudflare 520
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({ success: false, error: '图片太大了，没发出去。换一张小一点的图再发一次。' });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ success: false, error: '请求内容有问题，再试一次。' });
  }
  return next(err);
});

// All AI generation, translation, and voice intelligence use DeepSeek via aiGateway.

// Resolve only an explicitly valid session. Keep the legacy guest fallback
// separate so identity endpoints never expose another visitor's active user.
function getSessionToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const t = authHeader.substring(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req);
  if (cookies.earth_one_session) return cookies.earth_one_session;
  return null;
}

function getSessionUser(req: express.Request) {
  const token = getSessionToken(req);
  if (token) {
    const user = store.getUserByToken(token);
    if (user) return user;
  }
  return undefined;
}

function getAuthUser(req: express.Request) {
  return getSessionUser(req);
}

// 小浏览器鉴权：代理/读页/搜索只服务本站登录用户，不做开放代理。
// iframe 类接口未登录回中文提示页；JSON 接口回 401 JSON。
function browserSessionKey(req: express.Request): string | undefined {
  const user = getSessionUser(req) as any;
  if (user) {
    return String(user.id || user.memberNumber || user.earthId || 'member');
  }
  // Open true browser to all visitors using a deterministic per-IP guest isolation bucket
  const rawIp = String(req.headers['x-forwarded-for'] || req.ip || 'guest')
    .split(',')[0]
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, 48);
  return `guest_${rawIp || 'anon'}`;
}

function requireBrowserUserHtml(req: express.Request, res: express.Response): boolean {
  if (browserSessionKey(req)) return true;
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(401).type('text/html; charset=utf-8').send(renderProxyLoginRequiredPage());
  return false;
}

function requireBrowserUserJson(req: express.Request, res: express.Response): boolean {
  if (browserSessionKey(req)) return true;
  res.status(401).json({ success: false, error: '请先登录后再使用小浏览器' });
  return false;
}

// 夫妻通道鉴权：必须已登录，且会话会员编号为固定账号 00001/00002；编号一律以会话为准，
// 不接受客户端自报 memberNumber（防冒充夫妻账号读对方活动/传话/接管通话信令）。
function requireFixedMemberNumber(req: express.Request, res: express.Response): string | null {
  const user = getAuthUser(req) as any;
  const mn = String(user?.memberNumber || user?.earthId || '').trim();
  if (!user || !isFixedMember(mn)) {
    res.status(401).json({ success: false, error: 'Unauthorized' });
    return null;
  }
  return mn;
}

function isPlaceholderAppUrl(value: string | undefined | null): boolean {
  const v = String(value || '').trim();
  if (!v) return true;
  return /^(MY_)?APP_URL$/i.test(v) || /^https?:\/\/(example\.com|localhost\/?$)/i.test(v) || v.includes('MY_APP_URL');
}

function resolveAppUrl(req?: express.Request): string {
  const env = (process.env.APP_URL || '').trim();
  if (!isPlaceholderAppUrl(env)) return env.replace(/\/$/, '');
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host');
    if (host) return `${proto}://${host}`.replace(/\/$/, '');
  }
  return 'http://localhost:3000';
}

// Simple in-memory sliding-window rate limiter for auth endpoints (brute-force
// mitigation). Keyed by client IP so repeated failed logins are throttled.
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(key: string, limit = 10, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    authAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  if (entry.count > limit) return false;
  return true;
}

function parseCookies(req: express.Request): Record<string, string> {
  const raw = req.headers.cookie || '';
  const out: Record<string, string> = {};
  raw.split(';').forEach(part => {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v || ''); } catch { out[k] = v || ''; }
    }
  });
  return out;
}

function isSecureRequest(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '').trim().toLowerCase();
  return Boolean(req.secure || proto === 'https' || origin.startsWith('https://'));
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  if (!token) return;
  const secure = isSecureRequest(req);
  const sameSite = secure ? 'None; Secure; Partitioned' : 'Lax';
  res.append('Set-Cookie', `earth_one_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=2592000; SameSite=${sameSite}`);
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const secure = isSecureRequest(req);
  const sameSite = secure ? 'None; Secure; Partitioned' : 'Lax';
  res.append('Set-Cookie', `earth_one_session=; HttpOnly; Path=/; Max-Age=0; SameSite=${sameSite}`);
}

function isDevLoginEnabledConfig() {
  const v = String(process.env.DEV_LOGIN_ENABLED || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

function isLoopbackIp(raw: string) {
  const ip = String(raw || '').trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '');
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function isTrustedLocalRequest(req: express.Request) {
  // Must be direct loopback connection; reject proxied/forwarded requests to avoid remote access.
  const remote = String(req.socket?.remoteAddress || req.ip || '').replace(/^::ffff:/i, '');
  if (!isLoopbackIp(remote)) return false;
  if (String(req.headers['x-forwarded-for'] || '').trim()) return false;
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').trim();
  if (forwardedHost) return false;
  // Strict Host check to mitigate DNS rebinding: only localhost loopback hosts with optional port.
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  const m = /^(\[::1\]|localhost|127\.0\.0\.1)(:\d+)?$/i.exec(hostHeader);
  if (!m) return false;
  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      const u = new URL(origin);
      const h = u.hostname.toLowerCase();
      if (!(h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]')) return false;
    } catch { return false; }
  }
  return true;
}

function isDevQuickLoginAllowed(req: express.Request) {
  // Fixed dev account only (li_wei), no client-supplied userId. Independent config gate required.
  return process.env.NODE_ENV !== 'production' && isDevLoginEnabledConfig() && isTrustedLocalRequest(req);
}

function getAuthRuntimeStatus() {
  const wechatId = (process.env.WECHAT_APP_ID || '').trim();
  const wechatSecret = (process.env.WECHAT_APP_SECRET || '').trim();
  const wechatConfigured = wechatId.length >= 6 && wechatSecret.length >= 6;
  // Google 凭据：环境变量优先，其次 Boss 后台表单（存服务器数据文件）
  const googleCfg = store.googleOAuthConfig();
  const googleId = googleCfg.clientId;
  const googleSecret = googleCfg.clientSecret;
  const googleConfigured = googleId.length >= 12 && googleId.includes('.apps.googleusercontent.com') && googleSecret.length >= 8;
  const devEnabled = isDevLoginEnabledConfig();
  const appUrlRaw = (process.env.APP_URL || '').trim() || null;
  return {
    env: process.env.NODE_ENV || 'development',
    wechat: {
      configured: wechatConfigured,
      appIdSet: wechatId.length >= 6,
      appSecretSet: wechatSecret.length >= 6,
      appUrl: appUrlRaw,
      appUrlIsPlaceholder: isPlaceholderAppUrl(appUrlRaw),
    },
    google: { configured: googleConfigured },
    devQuickLogin: {
      configEnabled: devEnabled,
      availableInDevelopment: devEnabled,
    },
  };
}


const oauthStates = new Map<string, number>(); // state -> expiresAt
function pruneOauthStates() {
  const now = Date.now();
  for (const [k, exp] of oauthStates) if (exp <= now) oauthStates.delete(k);
}
setInterval(pruneOauthStates, 5 * 60 * 1000).unref?.();

function requireSessionUser(req: express.Request, res: express.Response) {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ success: false, error: 'Authentication required.' });
    return null;
  }
  return user;
}

// 2026-12-13 游客临时书架：登录走真实账号；游客走 guesttemp:<前端游客ID>，3 天清空。
// 无合法游客 ID 时明说，不回落 IP（共享 IP 会串人）。
function shelfUserId(req: express.Request): string | null {
  return getSessionUser(req)?.id || guestTempUserId(req);
}
function requireShelfUser(req: express.Request, res: express.Response): { id: string } | null {
  const id = shelfUserId(req);
  if (!id) {
    res.status(401).json({ success: false, error: '游客标识缺失，刷新页面后再试；或登录后使用书架。' });
    return null;
  }
  return { id };
}

function verifyMutationOrigin(req: express.Request, res: express.Response): boolean {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.startsWith('Bearer ') && authHeader.length > 12) return true;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ success: false, error: 'Cross-site mutation blocked.' });
    return false;
  }
  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const originHost = originUrl.host.toLowerCase();
      const originHostname = originUrl.hostname.toLowerCase();
      if (
        originUrl.protocol === 'capacitor:' ||
        originUrl.protocol === 'ionic:' ||
        originHostname === 'localhost' ||
        originHostname === '127.0.0.1'
      ) {
        return true;
      }
      const allowedHosts = new Set<string>();
      const addCandidate = (raw?: string) => {
        if (!raw) return;
        for (const part of String(raw).split(',')) {
          const v = part.trim().toLowerCase();
          if (!v) continue;
          try {
            const u = v.includes('://') ? new URL(v) : new URL(`https://${v}`);
            if (u.host) allowedHosts.add(u.host.toLowerCase());
            if (u.hostname) allowedHosts.add(u.hostname.toLowerCase());
          } catch {
            allowedHosts.add(v);
          }
        }
      };
      addCandidate(req.headers['x-forwarded-host'] as string | undefined);
      addCandidate(req.get('host'));
      addCandidate(process.env.APP_URL);
      addCandidate(process.env.CORS_ORIGIN);
      if (allowedHosts.has(originHost) || allowedHosts.has(originHostname)) return true;
    } catch {}
    res.status(403).json({ success: false, error: 'Invalid request origin.' });
    return false;
  }
  if (String(req.headers['x-requested-with'] || '').trim()) return true;
  const referer = String(req.headers.referer || '').trim();
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      const expectedHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (expectedHost && refHost === expectedHost) return true;
    } catch {}
    res.status(403).json({ success: false, error: 'Invalid request referer.' });
    return false;
  }
  if (secFetchSite === 'same-origin' || secFetchSite === 'none') return true;
  // Cookie-authenticated browser requests with neither Origin, Referer, X-Requested-With, nor same-origin Sec-Fetch-Site fail closed.
  if (req.headers.cookie && req.headers['user-agent']) {
    res.status(403).json({ success: false, error: 'Missing origin header for cookie-authenticated mutation.' });
    return false;
  }
  return true;
}

function requireBossUser(req: express.Request, res: express.Response) {
  const user = requireSessionUser(req, res);
  if (!user) return null;
  if (!isBossUser(user)) {
    res.status(403).json({ success: false, error: '仅主控管理员拥有此权限。' });
    return null;
  }
  return user;
}

function serializeAccessKeyForBoss(key: AccessKeyRecord) {
  const now = Date.now();
  const expiresMs = key.expiresAt ? new Date(key.expiresAt).getTime() : null;
  let status: 'unused' | 'active' | 'expired' | 'revoked' = 'unused';
  if (key.revokedAt) {
    status = 'revoked';
  } else if (key.activatedAt && expiresMs !== null) {
    status = now > expiresMs ? 'expired' : 'active';
  }
  const remainingMs = status === 'active' && expiresMs !== null ? Math.max(0, expiresMs - now) : 0;
  return {
    ...key,
    status,
    remainingMs,
    remainingDays: status === 'active' ? Math.ceil(remainingMs / (24 * 60 * 60 * 1000)) : 0,
    deviceSwitchCount: key.deviceSwitchCount || 0,
  };
}


// -------------------------------------------------------------
// CHANNEL INTEGRATIONS (official only; no personal account takeover)
// -------------------------------------------------------------
// 集成状态判定用的 env：把 Boss 后台保存的 Google 凭据并进来，配好后按钮自动变可点
function integrationsEnv(): NodeJS.ProcessEnv {
  const cfg = store.googleOAuthConfig();
  return {
    ...process.env,
    ...(cfg.clientId ? { GOOGLE_CLIENT_ID: cfg.clientId } : {}),
    ...(cfg.clientSecret ? { GOOGLE_CLIENT_SECRET: cfg.clientSecret } : {}),
  };
}

app.get('/api/integrations', (req, res) => {
  const user = getSessionUser(req);
  const integrations = getChannelIntegrations(integrationsEnv()).map(i => {
    const linked = user?.linkedIdentities?.find(li => li.provider === i.id);
    return { ...i, linked: !!linked, linkedLabel: linked?.displayName || linked?.email || linked?.phone || linked?.providerUserId };
  });
  const sms = smsStatus();
  const mail = mailStatus();
  res.json({ success: true, integrations, sms, mail });
});

// -------------------------------------------------------------
// 1. BOSS ACCOUNT & TIMED UNLOCK KEY ENDPOINTS
// -------------------------------------------------------------
app.post('/api/auth/boss/claim', async (req, res) => {
  const envBossPwd = String(process.env.BOSS_PASSWORD || '').trim();
  if (envBossPwd || store.isBossPasswordClaimed()) {
    return res.status(409).json({
      success: false,
      error: 'Boss 账号已完成初始化，请直接输入密码登录。',
    });
  }
  const { account, password, displayName } = req.body || {};
  if (!store.isBossIdentityConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'BOSS_IDENTITY_UNCONFIGURED',
      error: '服务端尚未配置 Boss 登录账号或邮箱，请先在环境变量中配置 EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL。',
    });
  }
  if (!isBossIdentifier(typeof account === 'string' ? account : '')) {
    return res.status(403).json({
      success: false,
      error: '仅主控管理员支持此初始化操作。',
    });
  }
  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ success: false, error: '请设置至少 6 位主控专属密码。' });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAuthRateLimit(`boss-claim:${clientKey}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '操作过于频繁，请稍后再试。' });
  }
  try {
    let result!: { user: any; token: string };
    await store.mutate(async () => {
      if (store.isBossPasswordClaimed()) {
        throw new Error('BOSS_ALREADY_CLAIMED');
      }
      result = store.claimBossAccount(password, typeof displayName === 'string' ? displayName : undefined);
      store.addAudit(result.user.id, 'boss_account_claimed', '00001', req.ip);
    });
    setSessionCookie(req, res, result.token);
    return res.json({
      success: true,
      user: result.user,
      token: result.token,
      message: 'Boss 账号已激活并登录成功。',
    });
  } catch (err: any) {
    if (err?.message === 'BOSS_ALREADY_CLAIMED') {
      return res.status(409).json({ success: false, error: 'Boss 账号已完成初始化，请直接登录。' });
    }
    return res.status(400).json({ success: false, error: err?.message || '初始化失败，请重试。' });
  }
});

app.post('/api/auth/boss/login', async (req, res) => {
  const { account, identifier, password } = req.body || {};
  const rawAccount = typeof account === 'string' ? account : (typeof identifier === 'string' ? identifier : '');
  if (!store.isBossIdentityConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'BOSS_IDENTITY_UNCONFIGURED',
      error: '服务端尚未配置 Boss 登录账号或邮箱，请先在环境变量中配置 EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL。',
    });
  }
  if (!isBossIdentifier(rawAccount)) {
    return res.status(403).json({
      success: false,
      error: '仅主控管理员支持密码登录，其他成员请使用钥匙码进入。',
    });
  }
  if (typeof password !== 'string' || password.length === 0) {
    return res.status(400).json({ success: false, error: '请输入主控登录密码。' });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  const lockKey = `${clientKey}:boss:00001`;
  const locked = store.isLoginLocked(lockKey);
  if (locked.locked) {
    return res.status(429).json({ success: false, error: '密码错误次数过多，请稍后再试。', retryAfterMs: locked.retryAfterMs });
  }
  if (!checkAuthRateLimit(`boss-login:${clientKey}`, 12, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '登录请求过于频繁，请稍后再试。' });
  }

  const envBossPwd = String(process.env.BOSS_PASSWORD || '').trim();
  try {
    let result!: { user: any; token: string };
    await store.mutate(async () => {
      result = store.loginBossWithPassword(password, envBossPwd || undefined);
      store.clearLoginFailures(lockKey);
      store.addAudit(result.user.id, 'boss_login_success', '00001', req.ip);
    });
    setSessionCookie(req, res, result.token);
    return res.json({ success: true, user: result.user, token: result.token });
  } catch (err: any) {
    if (err?.message === 'BOSS_NOT_CLAIMED') {
      return res.status(409).json({
        success: false,
        code: 'BOSS_NOT_CLAIMED',
        error: '主控账号尚未设置密码，请先完成首次密码设置。',
      });
    }
    store.recordLoginFailure(lockKey);
    store.addAudit(undefined, 'boss_login_failed', '00001', req.ip);
    return res.status(401).json({ success: false, error: err?.message || '密码不正确，请重试。' });
  }
});

app.post('/api/auth/boss/forgot/send-code', async (req, res) => {
  const rawAccount = typeof req.body?.account === 'string' ? req.body.account : '';
  if (!isBossIdentifier(rawAccount)) {
    return res.status(403).json({
      success: false,
      error: '仅主控管理员支持申请密码重置验证码。',
    });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAuthRateLimit(`boss-forgot-send:${clientKey}`, 8, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '操作过于频繁，请稍后再试。' });
  }
  const cooldown = canSendTo(`boss:${bossEmail()}`, 60 * 1000, 1, 6);
  if (!cooldown.ok) {
    return res.status(429).json({
      success: false,
      error: '发送冷却中，请稍后再试。',
      retryAfterMs: cooldown.retryAfterMs,
    });
  }
  const { challenge, code } = createChallenge('password_reset', bossEmail(), {
    ttlMs: 15 * 60 * 1000,
    maxAttempts: 5,
    userId: BOSS_USER_ID,
  });
  const plain = [
    'EARTH ONE · Boss 管理后台密码重置验证码',
    '',
    `您的验证码：${code}（15 分钟内有效）`,
    '',
    '如果这不是您本人发起的 Boss 密码重置操作，请立即忽略此邮件并检查后台审计日志。',
  ].join('\n');
  const mail = await sendMailOrBlock(
    bossEmail(),
    'EARTH ONE Boss 管理后台密码重置验证码',
    plain
  );
  if (!mail.ok) {
    deleteChallenge(challenge.id);
    releaseSendSlot(`boss:${bossEmail()}`);
    return res.status(503).json({
      success: false,
      blocked: Boolean(mail.blocked),
      code: mail.blocked ? 'MAIL_NOT_CONFIGURED' : 'MAIL_SEND_FAILED',
      provider: mail.provider,
      error: mail.error || '当前服务器尚未配置邮件发送通道，请改用「恢复密钥验证」重设密码。',
    });
  }
  store.addAudit(BOSS_USER_ID, 'boss_forgot_code_sent', '00001', req.ip);
  return res.json({
    success: true,
    challengeId: challenge.id,
    expiresAt: challenge.expiresAt,
    maskedEmail: '已绑定的主控安全邮箱',
    message: '验证码已发送至主控安全邮箱',
  });
});

app.post('/api/auth/boss/forgot/reset', async (req, res) => {
  const rawAccount = typeof req.body?.account === 'string' ? req.body.account : '';
  if (!isBossIdentifier(rawAccount)) {
    return res.status(403).json({
      success: false,
      error: '仅主控管理员支持重置密码。',
    });
  }
  const method = req.body?.method === 'email_otp' ? 'email_otp' : 'recovery_key';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, error: '请设置至少 6 位新密码。' });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAuthRateLimit(`boss-forgot-reset:${clientKey}`, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '尝试次数过多，请 15 分钟后再试。' });
  }

  if (method === 'email_otp') {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!challengeId || !code) {
      return res.status(400).json({ success: false, error: '请输入完整的邮箱验证码。' });
    }
    const v = verifyChallenge(challengeId, code);
    if (!v.ok || !v.challenge || v.challenge.purpose !== 'password_reset' || v.challenge.target !== bossEmail()) {
      store.addAudit(BOSS_USER_ID, 'boss_forgot_otp_failed', v.error || 'invalid_code', req.ip);
      return res.status(401).json({ success: false, error: v.error || '邮箱验证码不正确或已过期。' });
    }
  } else {
    const recoveryKey = typeof req.body?.recoveryKey === 'string' ? req.body.recoveryKey.trim() : '';
    if (!recoveryKey || !store.verifyBossRecoveryKey(recoveryKey)) {
      store.addAudit(BOSS_USER_ID, 'boss_forgot_recovery_failed', undefined, req.ip);
      return res.status(401).json({
        success: false,
        error: '恢复密钥不正确，请核对后重试（可在 Boss 后台「密码与安全审计」或服务端 boss_recovery_key.txt 查看）。',
      });
    }
  }

  let result!: { user: any; token: string };
  await store.mutate(async () => {
    result = store.resetBossPasswordAndCreateSession(newPassword);
    store.addAudit(result.user.id, 'boss_password_reset_login', `method=${method}`, req.ip);
  });
  setSessionCookie(req, res, result.token);
  return res.json({
    success: true,
    user: result.user,
    token: result.token,
    message: 'Boss 管理密码已重设并自动登录。',
  });
});

app.post('/api/auth/unlock', async (req, res) => {
  const { code, key, unlockCode, displayName, deviceId, password } = req.body || {};
  const rawCode =
    typeof code === 'string'
      ? code
      : typeof key === 'string'
        ? key
        : typeof unlockCode === 'string'
          ? unlockCode
          : '';
  if (!rawCode.trim()) {
    return res.status(400).json({ success: false, error: '请输入钥匙码（解锁码）。' });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkAuthRateLimit(`unlock-key:${clientKey}`, 18, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '解锁尝试过于频繁，请稍后再试。' });
  }
  try {
    let result!: { user: any; token: string; key: AccessKeyRecord; kickedOtherDevice: boolean; deviceWarning?: string; welcomePhrases?: string[]; fixedMemberNumber?: string };
    await store.mutate(async () => {
      result = store.unlockWithAccessKey(rawCode, typeof displayName === 'string' ? displayName : undefined, typeof deviceId === 'string' ? deviceId : undefined, typeof password === 'string' ? password : undefined);
      store.addAudit(result.user.id, 'access_key_unlock', `key=${result.key.id} duration=${result.key.duration} kicked=${result.kickedOtherDevice ? 1 : 0} switches=${result.key.deviceSwitchCount || 0}`, req.ip);
    });
    setSessionCookie(req, res, result.token);
    return res.json({
      success: true,
      user: result.user,
      token: result.token,
      accessKey: serializeAccessKeyForBoss(result.key),
      kickedOtherDevice: result.kickedOtherDevice,
      deviceWarning: result.deviceWarning,
      welcomePhrases: result.welcomePhrases,
      fixedMemberNumber: result.fixedMemberNumber,
    });
  } catch (err: any) {
    store.addAudit(undefined, 'access_key_unlock_failed', `len=${rawCode.trim().length}`, req.ip);
    if (err?.code === 'NEED_PASSWORD') {
      return res.status(401).json({ success: false, needPassword: true, fixedMemberNumber: err?.fixedMemberNumber, error: err?.message || '该固定账号需要输入密码。' });
    }
    return res.status(401).json({ success: false, error: err?.message || '钥匙码无效或已过期。' });
  }
});

// Boss Key Management Endpoints (strictly restricted to the Boss account)
app.get('/api/boss/keys', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const keys = store.listAccessKeys().map(serializeAccessKeyForBoss);
  res.json({
    success: true,
    keys,
    durations: Object.entries(ACCESS_KEY_DURATIONS).map(([id, meta]) => ({
      id,
      days: meta.days,
      label: meta.label,
      labelEn: meta.labelEn,
    })),
  });
});

app.post('/api/boss/keys', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const duration = String(req.body?.duration || '') as AccessKeyDuration;
  const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
  const rawCount = Number(req.body?.count || 1);
  const count = Number.isFinite(rawCount) ? Math.max(1, Math.min(20, Math.floor(rawCount))) : 1;
  if (!Object.prototype.hasOwnProperty.call(ACCESS_KEY_DURATIONS, duration)) {
    return res.status(400).json({
      success: false,
      error: '请选择有效的时长：1 个月（1m）、2 个月（2m）、3 个月（3m）或 1 年（1y）。',
    });
  }
  try {
    const createdList: AccessKeyRecord[] = [];
    await store.mutate(async () => {
      for (let i = 0; i < count; i++) {
        const suffix = count > 1 && note ? `${note.trim()} #${i + 1}` : note;
        const created = store.createAccessKey(boss.id, duration, suffix);
        createdList.push(created);
      }
      store.addAudit(boss.id, 'boss_key_created', `count=${count} duration=${duration}`, req.ip);
    });
    const serialized = createdList.map(serializeAccessKeyForBoss);
    return res.json({
      success: true,
      key: serialized[0],
      keys: serialized,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '生成钥匙码失败。' });
  }
});

app.post('/api/boss/keys/:id/revoke', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const keyId = String(req.params.id || '').trim();
  if (!keyId) return res.status(400).json({ success: false, error: '缺少钥匙码 ID。' });
  try {
    let updated!: AccessKeyRecord;
    await store.mutate(async () => {
      updated = store.revokeAccessKey(keyId);
      store.addAudit(boss.id, 'boss_key_revoked', `key=${keyId}`, req.ip);
    });
    return res.json({ success: true, key: serializeAccessKeyForBoss(updated) });
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err?.message || '停用失败。' });
  }
});

app.delete('/api/boss/keys/:id', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const keyId = String(req.params.id || '').trim();
  if (!keyId) return res.status(400).json({ success: false, error: '缺少钥匙码 ID。' });
  let deleted = false;
  await store.mutate(async () => {
    deleted = store.deleteAccessKey(keyId);
    if (deleted) store.addAudit(boss.id, 'boss_key_deleted', `key=${keyId}`, req.ip);
  });
  if (!deleted) {
    return res.status(404).json({ success: false, error: '未找到该钥匙码。' });
  }
  return res.json({ success: true });
});

app.post('/api/boss/keys/:id/extend', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const keyId = String(req.params.id || '').trim();
  const duration = String(req.body?.duration || '1m').trim() as AccessKeyDuration;
  if (!keyId) return res.status(400).json({ success: false, error: '缺少钥匙码 ID。' });
  if (!['1m', '2m', '3m', '6m', '1y'].includes(duration)) {
    return res.status(400).json({ success: false, error: '延期时长仅支持 1m / 2m / 3m / 6m / 1y。' });
  }
  try {
    let updated!: AccessKeyRecord;
    await store.mutate(async () => {
      updated = store.extendAccessKey(keyId, duration);
      store.addAudit(boss.id, 'boss_key_extended', `key=${keyId} +${duration}`, req.ip);
    });
    return res.json({ success: true, key: serializeAccessKeyForBoss(updated) });
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err?.message || '延期失败。' });
  }
});

// -------------------------------------------------------------
// 钥匙码申请（解锁页公开入口）：访客填邮箱+选时长提交申请，
// Boss 在后台确认后自动生成钥匙码，申请人凭邮箱+申请编号领取。
// 支付通道未定：先 Boss 手动确认；将来接支付回调时走 /api/payments/webhook。
// -------------------------------------------------------------
const KEY_APPLICATION_BASE_PRICES: Record<string, string> = {
  '1m': '¥19.9',
  '2m': '¥40',
  '3m': '¥60',
  '1y': '¥240',
};

function keyApplicationPriceFor(duration: string): string {
  if (duration === '6m') return store.keyApplicationPrice6m();
  return KEY_APPLICATION_BASE_PRICES[duration] || '';
}

app.get('/api/key-applications/prices', (req, res) => {
  res.json({
    success: true,
    prices: {
      '1m': KEY_APPLICATION_BASE_PRICES['1m'],
      '2m': KEY_APPLICATION_BASE_PRICES['2m'],
      '3m': KEY_APPLICATION_BASE_PRICES['3m'],
      '6m': store.keyApplicationPrice6m(),
      '1y': KEY_APPLICATION_BASE_PRICES['1y'],
    },
  });
});

app.post('/api/key-applications', async (req, res) => {
  // 2026-12-11 全开放定版：钥匙码停止新售。已提交的申请仍走 claim / Boss 审批领钥匙。
  return res.status(410).json({ success: false, error: '钥匙码已停止发售，网站现已开放浏览；私人空间请点 logo 登录。' });
});


// 收款码展示（公开）：Boss 后台上传的微信/支付宝二维码；没配置时前端显示「请联系管理员付款」。
// Boss 微信联系方式（公开）：申请页展示，申请人加微信线下付款；未配置时前端显示占位。
app.get('/api/key-applications/wechat-contact', (req, res) => {
  const wc = store.wechatContactConfig();
  res.json({ success: true, qr: wc.qr || '', wechatId: wc.wechatId || '' });
});

app.get('/api/boss/wechat-contact', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const wc = store.wechatContactConfig();
  res.json({ success: true, qr: wc.qr || '', wechatId: wc.wechatId || '' });
});

app.post('/api/boss/wechat-contact', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const patch: { qr?: string; wechatId?: string } = {};
  if (typeof req.body?.qr === 'string') patch.qr = req.body.qr;
  if (typeof req.body?.wechatId === 'string') patch.wechatId = req.body.wechatId;
  let updated = { qr: '', wechatId: '' };
  await store.mutate(async () => {
    updated = store.updateWechatContactSettings(patch);
    store.addAudit(boss.id, 'wechat_contact_updated', `qr=${updated.qr ? 'set' : 'empty'} id=${updated.wechatId ? 'set' : 'empty'}`, req.ip);
  });
  return res.json({ success: true, qr: updated.qr, wechatId: updated.wechatId });
});

// 收款码公开取图接口已关闭（用户定版 2026-11-27：全站无收款码，申请走加微信线下付款）。

// 申请人扫码付款后点「我已付款」（个人码无回调，Boss 后台人工核对确认）。
app.post('/api/key-applications/paid', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const email = String(req.body?.email || '').trim();
  const claimCode = String(req.body?.claimCode || '').trim();
  if (!email || !claimCode) {
    return res.status(400).json({ success: false, error: '请输入邮箱和申请编号。' });
  }
  try {
    let updated!: KeyApplicationRecord;
    await store.mutate(async () => {
      updated = store.markKeyApplicationPaid(email, claimCode);
      store.addAudit(undefined, 'key_application_paid_claimed', `claim=${updated.claimCode}`, req.ip);
    });
    return res.json({ success: true, status: updated.status });
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err?.message || '没有找到这条申请。' });
  }
});

app.get('/api/boss/payment-qrs', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const qrs = store.paymentQrConfig();
  res.json({ success: true, wechat: qrs.wechat || '', alipay: qrs.alipay || '' });
});

app.post('/api/boss/payment-qrs', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const patch: { wechat?: string; alipay?: string } = {};
  if (typeof req.body?.wechat === 'string') patch.wechat = req.body.wechat;
  if (typeof req.body?.alipay === 'string') patch.alipay = req.body.alipay;
  let updated = { wechat: '', alipay: '' };
  await store.mutate(async () => {
    updated = store.updatePaymentQrSettings(patch);
    store.addAudit(boss.id, 'payment_qrs_updated', `wechat=${updated.wechat ? 'set' : 'empty'} alipay=${updated.alipay ? 'set' : 'empty'}`, req.ip);
  });
  return res.json({ success: true, wechat: updated.wechat, alipay: updated.alipay });
});

app.get('/api/key-applications/claim', (req, res) => {
  const email = String(req.query?.email || '').trim();
  const claimCode = String(req.query?.claimCode || '').trim();
  if (!email || !claimCode) {
    return res.status(400).json({ success: false, error: '请输入邮箱和申请编号。' });
  }
  const app = store.findKeyApplicationByClaim(email, claimCode);
  if (!app) {
    return res.status(404).json({ success: false, error: '没有找到这条申请，请核对邮箱和申请编号。' });
  }
  return res.json({
    success: true,
    status: app.status,
    duration: app.duration,
    amount: app.amount,
    createdAt: app.createdAt,
    keyCode: app.status === 'approved' ? app.keyCode : undefined,
  });
});

app.get('/api/boss/key-applications', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, applications: store.listKeyApplications() });
});

app.post('/api/boss/key-applications/:id/approve', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const appId = String(req.params.id || '').trim();
  if (!appId) return res.status(400).json({ success: false, error: '缺少申请 ID。' });
  try {
    let approved!: KeyApplicationRecord;
    await store.mutate(async () => {
      approved = store.confirmKeyApplicationPayment(appId, 'boss', { bossUserId: boss.id });
      store.addAudit(boss.id, 'key_application_approved', `claim=${approved.claimCode}`, req.ip);
    });
    // 邮件服务已配置时顺手把钥匙码发到申请人邮箱；没配置或发送失败都不影响领取（凭编号查询）。
    void sendMailOrBlock(
      approved.email,
      'ONE · 您的钥匙码已开通 / Your ONE access key is ready',
      `您好，您在 ONE（独一·燃灯同学学习庭院）申请的钥匙码已经开通。\n\n钥匙码：${approved.keyCode}\n时长：${ACCESS_KEY_DURATIONS[approved.duration]?.label || approved.duration}\n\n打开网站，在解锁页输入这串钥匙码即可进入。\n申请编号：${approved.claimCode}`,
    ).catch(() => undefined);
    return res.json({ success: true, application: approved });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '确认失败。' });
  }
});

app.post('/api/boss/key-applications/:id/reject', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const appId = String(req.params.id || '').trim();
  if (!appId) return res.status(400).json({ success: false, error: '缺少申请 ID。' });
  try {
    let rejected!: KeyApplicationRecord;
    await store.mutate(async () => {
      rejected = store.rejectKeyApplication(appId);
      store.addAudit(boss.id, 'key_application_rejected', `claim=${rejected.claimCode}`, req.ip);
    });
    return res.json({ success: true, application: rejected });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '拒绝失败。' });
  }
});

app.get('/api/boss/key-application-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, price6m: store.keyApplicationPrice6m() });
});

app.post('/api/boss/key-application-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const price6m = typeof req.body?.price6m === 'string' ? req.body.price6m : '';
  let updated = { price6m: '' };
  await store.mutate(async () => {
    updated = store.updateKeyApplicationSettings({ price6m });
    store.addAudit(boss.id, 'key_application_settings_updated', `price6m=${updated.price6m || '(待定)'}`, req.ip);
  });
  return res.json({ success: true, price6m: updated.price6m });
});

app.get('/api/boss/pay-notify-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, configured: Boolean(store.payNotifyKey()) });
});

app.post('/api/boss/pay-notify-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const key = typeof req.body?.key === 'string' ? req.body.key : '';
  let updated = { configured: false };
  await store.mutate(async () => {
    updated = store.updatePayNotifySettings(key);
    store.addAudit(boss.id, 'pay_notify_settings_updated', `configured=${updated.configured}`, req.ip);
  });
  return res.json({ success: true, configured: updated.configured });
});

// （易支付/V免签自动到账回调处理函数已删除，见下方说明。）
// 易支付/V免签自动到账回调已关闭（用户定版 2026-11-27：自动回调搁置，Boss 后台人工确认发码）。

// 支付回调预留位：将来接 Lemon Squeezy/Gumroad 等代收平台时走这里验签后调用 confirmKeyApplicationPayment。
app.post('/api/payments/webhook', (req, res) => {
  return res.status(501).json({ success: false, error: '支付通道尚未配置。' });
});

// -------------------------------------------------------------
// 1B. BOSS MANAGEMENT BACKEND ROUTES (strictly Boss only)
// -------------------------------------------------------------
app.get('/api/boss/fixed-accounts', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getFixedAccountSettings() });
});

app.post('/api/boss/fixed-accounts', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setFixedAccountSettings(req.body || {});
      store.addAudit(boss.id, 'fixed_accounts_update', '001/002 fixed account settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/fish-voice', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getFishVoiceSettingsMasked() });
});

// 收款码公开取图接口已关闭（用户定版 2026-11-27：全站无收款码，申请走加微信线下付款）。

app.get('/api/boss/pay-qr', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getPaySettings() });
});

app.post('/api/boss/pay-qr', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setPaySettings(req.body || {});
      store.addAudit(boss.id, 'pay_qr_update', 'WeChat pay QR updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/openrouter', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getOpenrouterSettingsMasked() });
});

app.post('/api/boss/openrouter', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setOpenrouterSettings(req.body || {});
      store.addAudit(boss.id, 'openrouter_update', 'OpenRouter free model settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/google-oauth', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getGoogleOAuthSettingsMasked() });
});

app.post('/api/boss/google-oauth', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setGoogleOAuthSettings(req.body || {});
      store.addAudit(boss.id, 'google_oauth_update', 'Google OAuth settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/mail-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getMailSettingsMasked() });
});

app.post('/api/boss/mail-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setMailSettings(req.body || {});
      store.addAudit(boss.id, 'mail_settings_update', 'Mail settings updated', req.ip);
    });
    setMailCredentialsOverride({ user: store.mailConfig().smtpUser, pass: store.mailConfig().smtpPass });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/livekit-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  // 审查第 5 批⑥：附带本月 LiveKit 用量估算（5000 分钟/月免费上限预警，本地估算口径）
  res.json({ success: true, settings: store.getLivekitSettingsMasked(), usage: estimateLivekitUsageThisMonth(store.calls || []) });
});

app.post('/api/boss/livekit-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setLivekitSettings(req.body || {});
      store.addAudit(boss.id, 'livekit_settings_update', 'LiveKit settings updated', req.ip);
    });
    setLivekitConfigOverride({ url: store.livekitSettings.url, apiKey: store.livekitSettings.apiKey, apiSecret: store.livekitSettings.apiSecret });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/vps-agent-settings', async (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const health = await detectRemoteContainerBackend(true).catch(() => null);
  res.json({
    success: true,
    settings: {
      ...store.getVpsAgentSettingsMasked(),
      health: health ? { available: health.available, reason: health.reason } : null,
    },
  });
});

app.post('/api/boss/vps-agent-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setVpsAgentSettings(req.body || {});
      store.addAudit(boss.id, 'vps_agent_settings_update', 'VPS agent settings updated', req.ip);
    });
    setRemoteContainerConfigOverride({ url: store.vpsAgentSettings.url, secret: store.vpsAgentSettings.secret });
    const health = await detectRemoteContainerBackend(true).catch(() => null);
    return res.json({
      success: true,
      settings: {
        ...settings,
        health: health ? { available: health.available, reason: health.reason } : null,
      },
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/tmdb-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getTmdbSettingsMasked() });
});

app.post('/api/boss/tmdb-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setTmdbSettings(req.body || {});
      store.addAudit(boss.id, 'tmdb_settings_update', 'TMDB settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.get('/api/boss/wechat-publish-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getWechatPublishSettingsMasked() });
});
app.post('/api/boss/wechat-publish-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setWechatPublishSettings(req.body || {});
      store.addAudit(boss.id, 'wechat_publish_settings_update', 'WeChat publish settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});
app.post('/api/boss/wechat-publish-now', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    const slot = beijingSlot() || { key: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10) + '-manual' };
    const result = await publishWechatArticle(store.wechatPublishConfig(), slot.key, (id) => store.setWechatPublishSettings({ thumbMediaId: id }));
    return res.json({ success: true, result });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '发布失败。' });
  }
});

app.get('/api/boss/omdb-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getOmdbSettingsMasked() });
});

app.post('/api/boss/omdb-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setOmdbSettings(req.body || {});
      store.addAudit(boss.id, 'omdb_settings_update', 'OMDb settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

// 火灾热点 NASA FIRMS MAP_KEY（fire_hotspots 工具用；Boss 后台表单存服务器数据文件，接口只回打码状态）
app.get('/api/boss/firms-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getFirmsSettingsMasked() });
});

app.post('/api/boss/firms-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setFirmsSettings(req.body || {});
      store.addAudit(boss.id, 'firms_settings_update', 'FIRMS settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

// 里程碑⑤ GitHub 只读 token（github_read 工具用；Boss 后台表单存服务器数据文件，接口只回打码状态）
app.get('/api/boss/github-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getGithubSettingsMasked() });
});

app.post('/api/boss/github-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setGithubSettings(req.body || {});
      store.addAudit(boss.id, 'github_settings_update', 'GitHub settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

// 工具中心 Cloudflare 生图（generate_image_file 工具用；Boss 后台表单存服务器数据文件，接口只回打码状态；未配置时走 Pollinations 免密钥节点）
app.get('/api/boss/cloudflare-image-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getCloudflareImageSettingsMasked() });
});

app.post('/api/boss/cloudflare-image-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setCloudflareImageSettings(req.body || {});
      store.addAudit(boss.id, 'cloudflare_image_settings_update', 'Cloudflare image settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

// Boss 登录标识（Boss 后台表单存服务器数据文件，接口只回打码值；轮换只改标识，密码不变）
app.get('/api/boss/boss-login-settings', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  res.json({ success: true, settings: store.getBossLoginSettingsMasked() });
});

app.post('/api/boss/boss-login-settings', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setBossLoginSettings(req.body || {});
      store.addAudit(boss.id, 'boss_login_settings_update', 'Boss login identifier updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

app.post('/api/boss/fish-voice', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  try {
    let settings: any;
    await store.mutate(async () => {
      settings = store.setFishVoiceSettings(req.body || {});
      store.addAudit(boss.id, 'fish_voice_update', 'Fish Audio voice settings updated', req.ip);
    });
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '保存失败。' });
  }
});

// -------------------------------------------------------------
// REALTIME ONLINE PRESENCE — 实时在线人数（仅 Boss 后台可见）
// 轻量内存统计：不写库、不写日志、不扫全表。浏览器每 10 秒发一次心跳，
// 30 秒无心跳算离线；关页面时发一次离线。游客匿名心跳，登录用户用会话
// 识别会员编号（只返回给 Boss，不向任何普通用户暴露）。
// -------------------------------------------------------------
const PRESENCE_TTL_MS = 30_000;
const PRESENCE_MIN_INTERVAL_MS = 5_000;
const PRESENCE_MAX_SESSIONS = 5000;
const PRESENCE_TREND_MINUTES = 15;
const PRESENCE_TAB_LABELS: Record<string, { zh: string; en: string }> = {
  globe: { zh: '庭院', en: 'Home' },
  library: { zh: '书库', en: 'Library' },
  aihub: { zh: 'AI 中心', en: 'AI Hub' },
  'arabic-learning': { zh: '语言中心', en: 'Language' },
  interpreter: { zh: '同声传译', en: 'Interpreter' },
  chat: { zh: '通讯中心', en: 'Messenger' },
  call: { zh: '通话', en: 'Calls' },
  settings: { zh: '设置', en: 'Settings' },
  profile: { zh: '个人中心', en: 'Profile' },
};
interface PresenceEntry {
  lastSeen: number;
  tab: string;
  memberNumber: string | null;
  lastMinuteKey: number;
  // 粗位置文案（国家 · 城市），只放内存，随会话清掉；IP 原文不存。
  location: string | null;
  locationResolved: boolean;
}
const presenceSessions = new Map<string, PresenceEntry>();
const presenceMinuteBuckets = new Map<number, { total: number; guests: number; members: number }>();

function presenceNormalizeTab(raw: unknown): string {
  const t = String(raw || '').trim().toLowerCase();
  return PRESENCE_TAB_LABELS[t] ? t : 'globe';
}

function presencePrune(now: number) {
  for (const [id, e] of presenceSessions) {
    if (now - e.lastSeen > PRESENCE_TTL_MS) presenceSessions.delete(id);
  }
  const oldest = now - PRESENCE_TREND_MINUTES * 60_000;
  for (const k of presenceMinuteBuckets.keys()) {
    if (k < oldest) presenceMinuteBuckets.delete(k);
  }
}

function presenceSnapshot() {
  const now = Date.now();
  presencePrune(now);
  let guests = 0;
  let members = 0;
  const byFeature = new Map<string, number>();
  const memberNumbers = new Set<string>();
  const membersOnline: Array<{
    memberNumber: string;
    tab: string;
    tabLabelZh: string;
    tabLabelEn: string;
    location: string | null;
  }> = [];
  const guestLocationCounts = new Map<string, number>();
  let guestsUnknownLocation = 0;
  for (const e of presenceSessions.values()) {
    if (e.memberNumber) {
      members += 1;
      memberNumbers.add(e.memberNumber);
      membersOnline.push({
        memberNumber: e.memberNumber,
        tab: e.tab,
        tabLabelZh: PRESENCE_TAB_LABELS[e.tab]?.zh || e.tab,
        tabLabelEn: PRESENCE_TAB_LABELS[e.tab]?.en || e.tab,
        location: e.location,
      });
    } else {
      guests += 1;
      if (e.location) guestLocationCounts.set(e.location, (guestLocationCounts.get(e.location) || 0) + 1);
      else guestsUnknownLocation += 1;
    }
    byFeature.set(e.tab, (byFeature.get(e.tab) || 0) + 1);
  }
  membersOnline.sort((a, b) => a.memberNumber.localeCompare(b.memberNumber));
  const guestLocations = [...guestLocationCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
  if (guestsUnknownLocation > 0) guestLocations.push({ label: '未知地区', count: guestsUnknownLocation });
  const trend: Array<{ minute: string; total: number; guests: number; members: number }> = [];
  const thisMinute = Math.floor(now / 60_000) * 60_000;
  for (let i = PRESENCE_TREND_MINUTES - 1; i >= 0; i -= 1) {
    const key = thisMinute - i * 60_000;
    const b = presenceMinuteBuckets.get(key) || { total: 0, guests: 0, members: 0 };
    const d = new Date(key);
    trend.push({
      minute: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      total: b.total,
      guests: b.guests,
      members: b.members,
    });
  }
  return {
    success: true,
    generatedAt: new Date(now).toISOString(),
    total: guests + members,
    guests,
    members,
    memberNumbers: [...memberNumbers].sort(),
    // 仅 Boss 可见：登录用户逐人位置（粗粒度），游客只按地区汇总人数。
    membersOnline,
    guestLocations,
    byFeature: [...byFeature.entries()]
      .map(([key, count]) => ({ key, labelZh: PRESENCE_TAB_LABELS[key]?.zh || key, labelEn: PRESENCE_TAB_LABELS[key]?.en || key, count }))
      .sort((a, b) => b.count - a.count),
    trend,
  };
}

// 匿名心跳：任何访客（登录/游客）都可发；只做计数，不记 IP、不记日志。
app.post('/api/presence/heartbeat', (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const sessionId = String(body.sessionId || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_]{7,63}$/.test(sessionId)) {
    return res.status(400).json({ success: false, error: 'invalid session' });
  }
  const now = Date.now();
  if (body.offline === true) {
    presenceSessions.delete(sessionId);
    return res.json({ success: true, offline: true });
  }
  const prev = presenceSessions.get(sessionId);
  if (prev && now - prev.lastSeen < PRESENCE_MIN_INTERVAL_MS) {
    return res.json({ success: true, throttled: true });
  }
  if (!prev && presenceSessions.size >= PRESENCE_MAX_SESSIONS) {
    return res.status(429).json({ success: false, error: 'too many sessions' });
  }
  const user = getSessionUser(req) as any;
  const memberNumber = user ? String(user.memberNumber || user.earthId || '') || null : null;
  const tab = presenceNormalizeTab(body.tab);
  const minuteKey = Math.floor(now / 60_000) * 60_000;
  if (!prev || prev.lastMinuteKey !== minuteKey) {
    const bucket = presenceMinuteBuckets.get(minuteKey) || { total: 0, guests: 0, members: 0 };
    bucket.total += 1;
    if (memberNumber) bucket.members += 1;
    else bucket.guests += 1;
    presenceMinuteBuckets.set(minuteKey, bucket);
  }
  const isNewSession = !prev;
  presenceSessions.set(sessionId, {
    lastSeen: now,
    tab,
    memberNumber,
    lastMinuteKey: minuteKey,
    location: prev?.location ?? null,
    locationResolved: prev?.locationResolved ?? false,
  });
  // 新会话才查一次位置：异步、不阻塞心跳响应；同一 IP 6 小时内只查一次
  // （presenceGeo 内有缓存 + 去重）。IP 只用于当时定位，不存、不记日志。
  if (isNewSession) {
    const clientIp = extractPublicClientIp(req);
    if (!clientIp) {
      const e = presenceSessions.get(sessionId);
      if (e) e.locationResolved = true;
    } else {
      void resolvePresenceLocation(clientIp)
        .then((loc) => {
          const e = presenceSessions.get(sessionId);
          if (e && !e.locationResolved) {
            e.location = loc?.label ?? null;
            e.locationResolved = true;
          }
        })
        .catch(() => {
          const e = presenceSessions.get(sessionId);
          if (e) e.locationResolved = true;
        });
    }
  }
  return res.json({ success: true });
});

app.get('/api/boss/realtime-online', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  return res.json(presenceSnapshot());
});

app.get('/api/boss/overview', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const snapshot = store.getBossOverviewSnapshot();
  const wsMetrics = getWsHealthMetrics();
  const st = getAuthRuntimeStatus();
  const mail = mailStatus();
  const systemHealth = getSystemHealthSnapshot({
    wsMetrics,
    storeCounts: {
      users: Array.isArray((store as any).users) ? (store as any).users.length : 0,
      conversations: Array.isArray((store as any).conversations) ? (store as any).conversations.length : 0,
      books: Array.isArray((store as any).books) ? (store as any).books.length : 0,
      posts: Array.isArray((store as any).posts) ? (store as any).posts.length : 0,
    },
    security: {
      mailConfigured: mail.configured,
      mailProvider: mail.provider,
      googleOAuthConfigured: st.google.configured,
    },
    ai: {
      liveEngineOnline: hasUnifiedLiveEngine(),
    },
  });
  const aiMetrics = oneAiDb.getOverviewMetrics();
  const callCapabilities = getCommunicationCapabilities();
  const onlineWsUserIds = getOnlineWsUserIds();
  return res.json({
    success: true,
    boss: toPublicUser(boss, { privacy: store.getPrivacySettings(boss.id) }),
    snapshot,
    wsMetrics: {
      ...wsMetrics,
      onlineUsersCount: onlineWsUserIds.length,
    },
    systemHealth,
    aiMetrics,
    callCapabilities,
    mailStatus: mailStatus(),
    smsStatus: smsStatus(),
    generatedAt: new Date().toISOString(),
  });
});

app.get('/api/boss/users', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const users = store.listUsersForBoss();
  return res.json({ success: true, users });
});

// Boss AI Module Control Plane (Library AI, Language Center AI, Floating AI, Expressive Voice Engine)
app.get('/api/boss/ai/modules', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const snapshot = getBossAiModulesSnapshot();
  return res.json({
    success: true,
    ...snapshot,
    geminiReady: Boolean(getGeminiClient()),
    routerReady: oneAiRouter.hasAnyUsableEngine(),
  });
});

app.patch('/api/boss/ai/modules', (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const body = req.body || {};
  const updated = updateBossAiModulesConfig({
    library: body.library,
    language: body.language,
    floating: body.floating,
    voice: body.voice,
  });
  store.addAudit(boss.id, 'boss_ai_modules_updated', `modules=${Object.keys(body).join(',') || 'all'}`, req.ip);
  return res.json({
    success: true,
    ...getBossAiModulesSnapshot(),
    config: updated,
  });
});

app.post('/api/boss/ai/modules/test', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const moduleId = String(req.body?.module || 'library') as 'library' | 'language' | 'floating' | 'voice';
  const startedAt = Date.now();
  try {
    if (moduleId === 'voice') {
      const ai = getGeminiTtsClient();
      if (!ai) {
        return res.status(503).json({ success: false, error: 'GEMINI_API_KEY 未配置，无法试听情感人声。' });
      }
      const cfg = getBossAiModulesConfig();
      const sampleText =
        typeof req.body?.text === 'string' && req.body.text.trim()
          ? req.body.text.trim().slice(0, 200)
          : '你好呀，很高兴陪你一起读书和练习语言！今天想先聊点什么呢？';
      const voiceSpec = buildExpressiveTtsStyle({
        module: String(req.body?.targetModule || 'language'),
        emotion: typeof req.body?.emotion === 'string' ? req.body.emotion : cfg.voice.defaultEmotion,
        lang: 'zh',
      });
      const chosenVoice = ALLOWED_EXPRESSIVE_VOICES.has(req.body?.voiceName as ExpressiveVoiceName)
        ? (req.body.voiceName as ExpressiveVoiceName)
        : voiceSpec.voiceName;
      let lastErr: any = null;
      for (const ttsModel of voiceSpec.ttsModels) {
        try {
          let ttsRes: any;
          try {
            ttsRes = await ai.models.generateContent({
              model: ttsModel,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: sampleText,
                      speechMetadata: {
                        style: voiceSpec.styleInstruction,
                      },
                    } as any,
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: chosenVoice },
                  },
                },
              },
            });
          } catch {
            ttsRes = await ai.models.generateContent({
              model: ttsModel,
              contents: [{ role: 'user', parts: [{ text: sampleText }] }],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: chosenVoice },
                  },
                },
              },
            });
          }
          const data = ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (!data) continue;
          const wavBuffer = normalizeTtsAudioToSteadyWav(Buffer.from(data, 'base64'), 24000, 1);
          const latencyMs = Date.now() - startedAt;
          recordBossModuleAiEvent('voice', {
            provider: 'Gemini 3.8 Expressive TTS',
            model: ttsModel,
            voice: chosenVoice,
            latencyMs,
            status: 'ok',
          });
          return res.json({
            success: true,
            module: 'voice',
            model: ttsModel,
            voice: chosenVoice,
            latencyMs,
            mimeType: 'audio/wav',
            audioBase64: wavBuffer.toString('base64'),
          });
        } catch (err: any) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('语音引擎暂不可用');
    }

    const modeMap: Record<'library' | 'language' | 'floating', { mode: string; prompt: string; sys: string }> = {
      library: {
        mode: 'library-reading',
        sys: 'You are EARTH ONE World Library AI. Reply in concise warm Chinese (1-2 sentences).',
        prompt: '请用一句话证明图书馆全书 AI 引擎在线，并说明你可以帮助精讲 PDF 与任意藏书。',
      },
      language: {
        mode: 'language-tutor',
        sys: 'You are EARTH ONE Language Center AI Tutor. Reply warmly in Chinese + one encouraging English phrase (1-2 sentences).',
        prompt: '请用温暖鼓励的语气打个招呼，证明语言中心 AI 与情感口语引擎在线。',
      },
      floating: {
        mode: 'voice-agent',
        sys: 'You are EARTH ONE Floating Living Companion AI. Speak with genuine warmth like a close friend (1-2 sentences).',
        prompt: '请像老朋友一样简短问候一声，确认悬浮伴侣 AI 实时通道在线。',
      },
    };
    const spec = modeMap[moduleId] || modeMap.library;
    const result = await runUnifiedAiTurn({
      prompt: spec.prompt,
      systemInstruction: spec.sys,
      mode: spec.mode,
      speed: 'fast',
      maxTokens: 200,
      subjectKey: `boss:${boss.id}`,
    });
    const latencyMs = Date.now() - startedAt;
    return res.json({
      success: result.success,
      module: moduleId,
      model: result.modelLabel,
      latencyMs,
      reply: result.content,
      error: result.errorMessage,
      stats: getBossAiModulesSnapshot().stats,
    });
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      module: moduleId,
      latencyMs: Date.now() - startedAt,
      error: err?.message || '模块测试失败',
    });
  }
});

app.patch('/api/boss/users/:userId', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const userId = String(req.params.userId || '').trim();
  const { accountStatus, aiTier, displayName } = req.body || {};
  try {
    let updated: any;
    await store.mutate(async () => {
      updated = store.updateUserGovernanceForBoss(userId, {
        accountStatus,
        aiTier,
        displayName,
      });
      store.addAudit(
        boss.id,
        'boss_user_updated',
        `target=${userId} status=${accountStatus || '-'} tier=${aiTier || '-'}`,
        req.ip
      );
    });
    return res.json({ success: true, user: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '更新用户信息失败。' });
  }
});

app.post('/api/boss/users/:userId/terminate-sessions', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const userId = String(req.params.userId || '').trim();
  try {
    let terminatedCount = 0;
    await store.mutate(async () => {
      terminatedCount = store.terminateUserSessionsForBoss(userId);
      store.addAudit(boss.id, 'boss_sessions_terminated', `target=${userId} count=${terminatedCount}`, req.ip);
    });
    try {
      wsBroadcastToUser(userId, { type: 'session_terminated', reason: '管理员已终止当前会话。' });
    } catch {}
    return res.json({ success: true, terminatedCount });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || '下线操作失败。' });
  }
});

app.get('/api/boss/comms/overview', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const wsMetrics = getWsHealthMetrics();
  const onlineUserIds = getOnlineWsUserIds();
  const conversations = store.conversations.slice(0, 60).map((c) => {
    const msgs = store.messages.filter((m) => m.conversationId === c.id && !m.recalled);
    return {
      id: c.id,
      type: c.type,
      name: c.name,
      participantsCount: Array.isArray(c.participantIds) ? c.participantIds.length : 0,
      messagesCount: msgs.length,
      lastMessageAt: c.lastMessageAt || c.updatedAt,
    };
  });
  return res.json({
    success: true,
    wsMetrics,
    onlineUserIds,
    totalMessages: store.messages.length,
    totalConversations: store.conversations.length,
    totalNotifications: store.notifications.length,
    callCapabilities: getCommunicationCapabilities(),
    conversations,
  });
});

app.post('/api/boss/comms/broadcast', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const title = typeof req.body?.title === 'string' && req.body.title.trim()
    ? req.body.title.trim().slice(0, 80)
    : '系统公告';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 500) : '';
  const alsoPostToGlobal = Boolean(req.body?.alsoPostToGlobal);
  if (!body) {
    return res.status(400).json({ success: false, error: '请输入要广播的系统公告内容。' });
  }
  const memberIds = store.users.filter((u) => !isBossUser(u)).map((u) => u.id);
  let deliveredCount = 0;
  let globalMessage: any = null;
  await store.mutate(async () => {
    for (const uid of memberIds) {
      emitNotification(uid, {
        type: 'system_broadcast',
        title,
        body,
        actorId: boss.id,
        actorName: boss.displayName || 'EARTH ONE 管理后台',
        actorAvatar: boss.avatar,
        conversationId: alsoPostToGlobal ? 'conv_global' : undefined,
      });
      deliveredCount += 1;
    }
    if (alsoPostToGlobal) {
      const globalConv = store.conversations.find((c) => c.id === 'conv_global');
      if (globalConv) {
        globalMessage = store.sendMessage('conv_global', `【${title}】${body}`, boss);
      }
    }
    store.addAudit(boss.id, 'boss_system_broadcast', `targets=${deliveredCount} global=${alsoPostToGlobal}`, req.ip);
    store.persist();
  });
  if (globalMessage) {
    try {
      wsBroadcastConversationEvent('conv_global', {
        type: 'message',
        conversationId: 'conv_global',
        conversationName: 'Global Lounge',
        conversationType: 'global_channel',
        message: globalMessage,
      });
    } catch {}
  }
  return res.json({ success: true, deliveredCount, globalMessage });
});

app.get('/api/boss/library/overview', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const books = store.books.map((b) => stripBookContent(b));
  const posts = [...store.posts]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 80);
  return res.json({
    success: true,
    books,
    posts,
    stats: {
      booksCount: store.books.length,
      postsCount: store.posts.length,
      annotationsCount: store.bookAnnotations.length,
      bookshelfCount: store.bookShelf.length,
    },
  });
});

app.delete('/api/boss/library/books/:bookId', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const bookId = String(req.params.bookId || '').trim();
  let deleted = false;
  await store.mutate(async () => {
    deleted = store.deleteBookForBoss(bookId);
    if (deleted) store.addAudit(boss.id, 'boss_book_deleted', `book=${bookId}`, req.ip);
  });
  if (!deleted) return res.status(404).json({ success: false, error: '未找到指定图书记录。' });
  return res.json({ success: true });
});

app.delete('/api/boss/posts/:postId', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const postId = String(req.params.postId || '').trim();
  let deleted = false;
  await store.mutate(async () => {
    deleted = store.deletePostForBoss(postId);
    if (deleted) store.addAudit(boss.id, 'boss_post_deleted', `post=${postId}`, req.ip);
  });
  if (!deleted) return res.status(404).json({ success: false, error: '未找到指定动态。' });
  return res.json({ success: true });
});

app.get('/api/boss/audit', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const limit = Math.max(10, Math.min(300, Number(req.query.limit) || 120));
  const logs = store.listAuditLogsForBoss(limit);
  return res.json({ success: true, logs });
});

app.get('/api/boss/security/recovery-key', (req, res) => {
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const status = store.getBossRecoveryStatus();
  return res.json({ success: true, ...status });
});

app.post('/api/boss/security/recovery-key/rotate', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  let issued!: { recoveryKey: string; hint: string; updatedAt: string };
  await store.mutate(async () => {
    issued = store.rotateBossRecoveryKey();
    store.addAudit(boss.id, 'boss_recovery_key_rotated', `hint=${issued.hint}`, req.ip);
  });
  return res.json({ success: true, ...issued });
});

// Legacy public self-registration / OTP endpoints locked down in Access Key mode
app.post('/api/auth/register', (_req, res) => {
  return res.status(403).json({
    success: false,
    error: '当前系统无需注册账号，请输入 Boss 生成的钥匙码（解锁码）直接进入。',
  });
});

app.post('/api/auth/otp/login', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!isValidEmail(email) || !challengeId || !code) return res.status(400).json({ success: false, error: '请输入邮箱和验证码。' });
  if (!checkAuthRateLimit(`otp-login:${req.ip || 'ip'}:${email}`, 10, 15 * 60 * 1000)) return res.status(429).json({ success: false, error: '尝试次数过多，请稍后再试。' });
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'auth_otp_login' || v.challenge.target !== email) return res.status(400).json({ success: false, error: v.error || '验证码不正确或已过期。' });
  try {
    let result!: { user: any; token: string };
    await store.mutate(async () => {
      result = store.loginWithVerifiedEmail(email);
      store.addAudit(result.user.id, 'email_otp_login_success', `email=${email}`, req.ip);
    });
    setSessionCookie(req, res, result.token);
    return res.json({ success: true, user: result.user, token: result.token });
  } catch (e: any) {
    const msg = String(e?.message || '');
    if (msg === 'EMAIL_NOT_BOUND') return res.status(404).json({ success: false, code: 'EMAIL_NOT_BOUND', error: '该邮箱还没绑定账号。请先用钥匙码进入，在个人中心绑定邮箱后，就能用邮箱验证码登录。' });
    if (msg === 'EMAIL_NOT_VERIFIED') return res.status(403).json({ success: false, code: 'EMAIL_NOT_VERIFIED', error: '该邮箱尚未完成绑定验证，请先用钥匙码进入后绑定邮箱。' });
    if (msg === 'ACCESS_EXPIRED') return res.status(403).json({ success: false, code: 'ACCESS_EXPIRED', error: '钥匙码已到期，请续期后再登录。' });
    return res.status(400).json({ success: false, error: msg || '登录失败，请重试。' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { identifier, account, email, password } = req.body || {};
  const rawIdentifier = typeof identifier === 'string' ? identifier : (typeof account === 'string' ? account : (typeof email === 'string' ? email : ''));
  if (!store.isBossIdentityConfigured()) {
    return res.status(503).json({
      success: false,
      code: 'BOSS_IDENTITY_UNCONFIGURED',
      error: '服务端尚未配置 Boss 登录账号或邮箱，请先在环境变量中配置 EARTH_ONE_BOSS_ACCOUNT_ID / EARTH_ONE_BOSS_EMAIL。',
    });
  }
  if (!isBossIdentifier(rawIdentifier)) {
    return res.status(403).json({
      success: false,
      error: '仅主控管理员支持密码登录，其他成员请使用钥匙码进入。',
    });
  }
  if (typeof password !== 'string' || password.length === 0) {
    return res.status(400).json({ success: false, error: '请输入主控登录密码。' });
  }
  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  const lockKey = `${clientKey}:boss:00001`;
  const locked = store.isLoginLocked(lockKey);
  if (locked.locked) {
    return res.status(429).json({ success: false, error: '密码错误次数过多，请稍后再试。', retryAfterMs: locked.retryAfterMs });
  }
  if (!checkAuthRateLimit(`boss-login:${clientKey}`, 12, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '登录请求过于频繁，请稍后再试。' });
  }
  const envBossPwd = String(process.env.BOSS_PASSWORD || '').trim();
  try {
    let result!: { user: any; token: string };
    await store.mutate(async () => {
      result = store.loginBossWithPassword(password, envBossPwd || undefined);
      store.clearLoginFailures(lockKey);
      store.addAudit(result.user.id, 'boss_login_success', '00001', req.ip);
    });
    setSessionCookie(req, res, result.token);
    return res.json({ success: true, user: result.user, token: result.token });
  } catch (err: any) {
    if (err?.message === 'BOSS_NOT_CLAIMED') {
      return res.status(409).json({
        success: false,
        code: 'BOSS_NOT_CLAIMED',
        error: '主控账号尚未设置密码，请先完成首次密码设置。',
      });
    }
    store.recordLoginFailure(lockKey);
    store.addAudit(undefined, 'boss_login_failed', '00001', req.ip);
    return res.status(401).json({ success: false, error: err?.message || '密码不正确，请重试。' });
  }
});


app.get('/api/account/me', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const me = store.getAccountMe(user.id);
  if (!me) return res.status(404).json({ success: false, error: 'User not found' });
  res.json({ success: true, account: me, user: me });
});

app.get('/api/auth/me', (req, res) => {
  const user = getSessionUser(req);
  res.json({ success: true, user: user || null });
});

app.get('/api/auth/status', (_req, res) => {
  const st = getAuthRuntimeStatus();
  const mail = mailStatus();
  const bossEnvConfigured = Boolean(String(process.env.BOSS_PASSWORD || '').trim());
  const bossClaimed = bossEnvConfigured || store.isBossPasswordClaimed();
  const bossRecovery = store.getBossRecoveryStatus();
  res.json({
    success: true,
    env: st.env,
    accessMode: 'open',
    bossPublicNumber: '00001',
    bossIdentityConfigured: store.isBossIdentityConfigured(),
    bossClaimed,
    bossEnvConfigured,
    bossRecoveryConfigured: bossRecovery.configured,
    bossRecoveryHint: bossRecovery.hint,
    fixedPortalHashes: store.getFixedPortalHashes(),
    durations: Object.entries(ACCESS_KEY_DURATIONS).map(([id, meta]) => ({
      id,
      days: meta.days,
      label: meta.label,
      labelEn: meta.labelEn,
    })),
    allowedProviders: ['unlock_key', 'boss'],
    passwordAuthAvailable: true,
    devQuickLogin: {
      enabled: false,
      available: false,
      reason: '网站已全开放浏览；点 logo 进私人空间需钥匙码与密码登录。',
      demoUser: null,
    },
    wechat: {
      configured: false,
      appUrlIsPlaceholder: st.wechat.appUrlIsPlaceholder,
      message: '网站已全开放浏览；点 logo 进私人空间需钥匙码与密码登录。',
    },
    google: { configured: st.google.configured },
    emailVerification: {
      smtpConfigured: mail.configured,
      mailProvider: mail.provider,
      smtpHostHint: mail.smtpHostHint,
      domainMxCheckEnabled: true,
      requireVerification: false,
      supportedProviders: [],
    },
  });
});

app.get('/api/system/health', (_req, res) => {
  const st = getAuthRuntimeStatus();
  const mail = mailStatus();
  const health = getSystemHealthSnapshot({
    wsMetrics: getWsHealthMetrics(),
    storeCounts: {
      users: Array.isArray((store as any).users) ? (store as any).users.length : 0,
      conversations: Array.isArray((store as any).conversations) ? (store as any).conversations.length : 0,
      books: Array.isArray((store as any).books) ? (store as any).books.length : 0,
      posts: Array.isArray((store as any).posts) ? (store as any).posts.length : 0,
    },
    security: {
      mailConfigured: mail.configured,
      mailProvider: mail.provider,
      googleOAuthConfigured: st.google.configured,
    },
    ai: {
      liveEngineOnline: hasUnifiedLiveEngine(),
    },
  });
  res.json({ success: true, health });
});

app.post('/api/auth/dev-login', async (_req, res) => {
  return res.status(410).json({
    success: false,
    error: '已移除所有虚拟与测试账号，请注册或登录真实账号。',
  });
});



// ---------------- Phone OTP auth (provider-pluggable, never faked) ----------------
app.post('/api/auth/phone/send-code', async (req, res) => {
  const phoneRaw = typeof req.body?.phone === 'string' ? req.body.phone : '';
  const phone = normalizePhone(phoneRaw);
  if (!isValidE164(phone)) return res.status(400).json({ success: false, error: 'Please provide a valid phone number in international E.164 format (e.g. +14155552671).' });
  const clientKey = `${req.ip || 'ip'}:${phone}`;
  if (!checkAuthRateLimit(`sms:${clientKey}`, 5, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: 'Too many code requests. Please try again later.' });
  }
  const gate = canSendTo(phone, 60 * 1000, 1, 5);
  if (!gate.ok) return res.status(429).json({ success: false, error: 'Please wait before requesting another code.', retryAfterMs: gate.retryAfterMs });
  const provider = getSmsProvider();
  if (!provider.isConfigured()) {
    store.addAudit(undefined, 'phone_otp_blocked', `provider_unconfigured target=${phone}`, req.ip);
    return res.status(503).json({ success: false, blocked: true, provider: provider.id, error: 'SMS service is not configured. No verification code was sent. Configure SMS_PROVIDER and provider credentials.' });
  }
  const { challenge, code } = createChallenge('phone_login', phone, { ttlMs: 10 * 60 * 1000, maxAttempts: 5 });
  const text = `Your EARTH ONE verification code is ${code}. It expires in 10 minutes.`;
  const result = await provider.send(phone, text);
  if (!result.success) {
    store.addAudit(undefined, 'phone_otp_send_failed', `target=${phone} err=${result.error||''}`, req.ip);
    return res.status(502).json({ success: false, blocked: !!result.blocked, provider: result.provider, error: result.error || 'Failed to send SMS. No code was issued.' });
  }
  store.addAudit(undefined, 'phone_otp_sent', `target=${phone} provider=${result.provider}`, req.ip);
  res.json({ success: true, challengeId: challenge.id, expiresAt: challenge.expiresAt, provider: result.provider, message: 'Verification code sent.' });
});

app.post('/api/auth/phone/verify', async (_req, res) => {
  return res.status(403).json({ success: false, error: '当前系统已切换为钥匙码准入模式，请输入 Boss 生成的钥匙码进入。' });
});

// ---------------- WeChat Open Platform OAuth (official; config-gated) ----------------
const wechatStates = new Map<string, number>();
function pruneWechatStates() { const now=Date.now(); for (const [k,exp] of wechatStates) if (exp<=now) wechatStates.delete(k); }
setInterval(pruneWechatStates, 5*60*1000).unref?.();

app.get('/api/auth/wechat/start', (req, res) => {
  if (!getSessionUser(req)) {
    return res.status(403).json({ success: false, error: '当前系统已切换为钥匙码准入模式，请先输入钥匙码或使用 Boss 账号登录。' });
  }
  const appId = process.env.WECHAT_APP_ID;
  const appSecret = process.env.WECHAT_APP_SECRET;
  const appUrl = resolveAppUrl(req);
  if (!appId || !appSecret) return res.status(501).json({ success: false, blocked: true, error: '微信登录尚未配置，请使用开发者登录。', message: '微信登录尚未配置，请使用开发者登录。' });
  const redirectUri = encodeURIComponent(`${appUrl}/api/auth/wechat/callback`);
  const state = (randomBytes(24)).toString('hex');
  pruneWechatStates(); wechatStates.set(state, Date.now() + 10*60*1000);
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `earth_wechat_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/auth/wechat; SameSite=Lax; Max-Age=600${isSecure ? '; Secure' : ''}`);
  // Official WeChat Open Platform website QR login endpoint
  res.redirect(`https://open.weixin.qq.com/connect/qrconnect?appid=${encodeURIComponent(appId)}&redirect_uri=${redirectUri}&response_type=code&scope=snsapi_login&state=${state}#wechat_redirect`);
});

app.get('/api/auth/wechat/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const appUrl = resolveAppUrl(req);
  const cookies = parseCookies(req);
  const cookieState = cookies.earth_wechat_state || '';
  const exp = wechatStates.get(state);
  const ok = !!state && !!cookieState && state===cookieState && !!exp && exp>Date.now();
  if (state) wechatStates.delete(state);
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `earth_wechat_state=; HttpOnly; Path=/api/auth/wechat; SameSite=Lax; Max-Age=0${isSecure ? '; Secure' : ''}`);
  if (!ok) return res.redirect(`${appUrl}/?auth_error=wechat_state`);
  if (!code || !process.env.WECHAT_APP_ID || !process.env.WECHAT_APP_SECRET) return res.redirect(`${appUrl}/?auth_error=wechat_config`);
  try {
    const tokenRes = await fetch(`https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(process.env.WECHAT_APP_ID)}&secret=${encodeURIComponent(process.env.WECHAT_APP_SECRET)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`, { signal: AbortSignal.timeout(10000) });
    const tokenJson: any = await tokenRes.json().catch(()=> ({}));
    if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.openid) return res.redirect(`${appUrl}/?auth_error=wechat_token`);
    let profile: any = {};
    try {
      const infoRes = await fetch(`https://api.weixin.qq.com/sns/userinfo?access_token=${encodeURIComponent(tokenJson.access_token)}&openid=${encodeURIComponent(tokenJson.openid)}`, { signal: AbortSignal.timeout(10000) });
      profile = await infoRes.json().catch(()=> ({}));
    } catch {}
    const providerUserId = String(tokenJson.openid || tokenJson.unionid || '');
    if (!providerUserId) return res.redirect(`${appUrl}/?auth_error=wechat_profile`);
    await store.mutate(async () => {
      try {
        const r = store.createOrLoginOAuthUser({ provider: 'wechat' as any, providerUserId, displayName: profile?.nickname, avatar: profile?.headimgurl });
        const payload = Buffer.from(JSON.stringify({ token: r.token, user: r.user })).toString('base64url');
        store.addAudit(r.user.id, 'wechat_login_success', 'openid_login', req.ip);
        store.persist();
        setSessionCookie(req, res, r.token);
        res.redirect(`${appUrl}/#auth=${payload}`);
      } catch (e: any) {
        if (String(e?.message || '') === 'UNBOUND_EXTERNAL_IDENTITY') {
          store.addAudit(undefined, 'wechat_login_unbound', `openid=${providerUserId}`, req.ip);
          store.persist();
          return res.redirect(`${appUrl}/?auth_error=wechat_unbound`);
        }
        throw e;
      }
    });
  } catch (e) {
    console.error('WeChat OAuth callback error', e);
    return res.redirect(`${appUrl}/?auth_error=wechat_failed`);
  }
});


// ---------------- Email verification / password reset / account security ----------------
function isValidEmail(email: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

async function sendMailOrBlock(to: string, subject: string, text: string, html?: string) {
  const provider = getMailProvider();
  if (!provider.isConfigured()) {
    store.addAudit(undefined, 'mail_blocked', `to=${to} subject=${subject}`, undefined);
    return { ok: false, blocked: true, provider: provider.id, error: '邮件服务尚未配置（支持 QQ 邮箱 / Gmail SMTP 授权码），未发送验证码邮件。' };
  }
  const result = await provider.send(to, subject, text, html);
  if (!result.success) {
    store.addAudit(undefined, 'mail_failed', `to=${to} err=${result.error||''}`, undefined);
    return { ok: false, blocked: !!result.blocked, provider: result.provider, error: result.error || 'Failed to send email. No email was sent.' };
  }
  return { ok: true, provider: result.provider, messageId: result.messageId };
}

app.post('/api/auth/email/send-verification', async (req, res) => {
  const rawInput = typeof req.body?.account === 'string' ? req.body.account : (typeof req.body?.email === 'string' ? req.body.email : '');
  const expectedProvider = req.body?.provider === 'google' || req.body?.provider === 'qq' ? req.body.provider : undefined;
  const acctCheck = normalizeGoogleOrQQAccount(rawInput, expectedProvider);
  if (!acctCheck.ok) {
    return res.status(400).json({ success: false, error: acctCheck.error || '仅支持 Google 账号（@gmail.com）或 QQ 账号（QQ 号 / @qq.com）。' });
  }
  const email = acctCheck.email;

  // Fail fast BEFORE consuming rate-limit slot when mail service is not configured yet
  const mailProvider = getMailProvider();
  if (!mailProvider.isConfigured()) {
    store.addAudit(undefined, 'mail_blocked', `to=${email} reason=unconfigured`, req.ip);
    return res.status(503).json({
      success: false,
      blocked: true,
      code: 'MAIL_NOT_CONFIGURED',
      provider: mailProvider.id,
      normalizedEmail: email,
      error: '服务端尚未配置邮件发送凭据（SMTP_USER + SMTP_PASS、RESEND_API_KEY 或 BREVO_API_KEY），暂时无法发送邮件验证码。您可以直接切换「密码登录 / 密码注册」进入系统。',
    });
  }

  const domainCheck = await verifyEmailDomainReal(email);
  if (!domainCheck.ok) {
    return res.status(400).json({ success: false, error: domainCheck.error || '邮箱域名无法接收邮件。' });
  }
  if (!checkAuthRateLimit(`email-verify:${req.ip || 'ip'}:${email}`, 6, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: '验证码请求过于频繁，请稍后再试。' });
  }
  const sendKey = `email:${email}`;
  const gate = canSendTo(sendKey, 60 * 1000, 1, 6);
  if (!gate.ok) {
    return res.status(429).json({ success: false, error: '请等待 60 秒后再重新发送验证码。', retryAfterMs: gate.retryAfterMs });
  }
  const { challenge, code } = createChallenge('auth_otp_login', email, { ttlMs: 10 * 60 * 1000, maxAttempts: 5 });
  const plain = `EARTH ONE 登录验证码：${code}（10 分钟内有效，请勿泄露给他人）。\nYour EARTH ONE sign-in verification code is ${code}. It expires in 10 minutes.`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:28px;color:#e2f0ff;background:#07111f;border-radius:18px;border:1px solid rgba(56,189,248,0.28);"><h2 style="margin:0 0 12px;font-size:18px;color:#38bdf8;letter-spacing:0.06em;">EARTH ONE · 安全登录验证</h2><p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#cbd5e1;">您正在通过 <strong>${acctCheck.providerLabel}</strong>（${email}）登录 EARTH ONE，请在 10 分钟内输入以下 6 位验证码：</p><div style="font-size:30px;font-weight:700;letter-spacing:8px;color:#f8fafc;background:rgba(15,29,51,0.92);padding:16px 20px;border-radius:14px;text-align:center;border:1px solid rgba(56,189,248,0.4);">${code}</div><p style="margin:16px 0 0;font-size:12px;color:#94a3b8;">如非本人操作，请忽略此邮件。验证码 10 分钟后自动失效。</p></div>`;
  const mail = await sendMailOrBlock(email, 'EARTH ONE 登录验证码 / Sign-in Verification Code', plain, html);
  if (!mail.ok) {
    // Release cooldown slot and discard undelivered challenge so user can retry immediately
    releaseSendSlot(sendKey);
    deleteChallenge(challenge.id);
    return res.status(mail.blocked ? 503 : 502).json({
      success: false,
      blocked: Boolean(mail.blocked),
      code: mail.blocked ? 'MAIL_NOT_CONFIGURED' : 'MAIL_DELIVERY_FAILED',
      error: mail.error,
      provider: mail.provider,
      normalizedEmail: email,
    });
  }
  store.addAudit(undefined, 'email_verify_sent', `email=${email} provider=${acctCheck.providerLabel} via=${mail.provider}`, req.ip);
  res.json({
    success: true,
    challengeId: challenge.id,
    expiresAt: challenge.expiresAt,
    normalizedEmail: email,
    provider: acctCheck.provider,
    emailProvider: acctCheck.providerLabel,
    mailProvider: mail.provider,
    message: `6 位验证码已发送至 ${email}，请查收收件箱（如未看到请检查垃圾邮件箱）。`,
  });
});

app.post('/api/auth/email/verify', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!isValidEmail(email) || !challengeId || !code) return res.status(400).json({ success:false, error:'email, challengeId, code required.' });
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'email_verify' || v.challenge.target !== email) return res.status(400).json({ success:false, error: v.error || 'Verification failed.' });
  store.addAudit(undefined, 'email_verified', `email=${email}`, req.ip);
  res.json({ success:true, email, verified:true });
});

app.post('/api/auth/password/forgot', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!isValidEmail(email)) return res.status(400).json({ success:false, error:'Valid email required.' });
  // always respond generically to avoid account enumeration, but only send if account exists
  const user = store.findUserByEmail(email);
  if (!user) return res.json({ success:true, message:'If an account exists for this email, reset instructions will be sent (if mail is configured).' });
  if (!checkAuthRateLimit(`pwd-forgot:${req.ip||'ip'}:${email}`, 5, 15*60*1000)) return res.status(429).json({ success:false, error:'Too many requests.' });
  const { challenge, code } = createChallenge('password_reset', email, { ttlMs: 30*60*1000, maxAttempts: 5, userId: user.id });
  const mail = await sendMailOrBlock(email, 'EARTH ONE password reset', `Your EARTH ONE password reset code is ${code}. It expires in 30 minutes. If you did not request this, ignore this email.`);
  if (!mail.ok) return res.status(503).json({ success:false, blocked:true, error: mail.error, provider: mail.provider });
  store.addAudit(user.id, 'password_reset_requested', `email=${email}`, req.ip);
  res.json({ success:true, challengeId: challenge.id, expiresAt: challenge.expiresAt, message:'Reset email sent (if configured).' });
});

app.post('/api/auth/password/reset', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!isValidEmail(email) || !challengeId || !code || newPassword.length < 6) return res.status(400).json({ success:false, error:'Valid email, challengeId, code and new password (>=6) required.' });
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'password_reset' || v.challenge.target !== email) return res.status(400).json({ success:false, error: v.error || 'Reset failed.' });
  const user = store.findUserByEmail(email);
  if (!user) return res.status(400).json({ success:false, error:'Reset failed.' });
  try {
    await store.mutate(async () => { store.setPasswordForUser(user.id, newPassword); store.addAudit(user.id, 'password_reset_success', undefined, req.ip); });
    // revoke sessions for safety
    const sessions: Map<string, string> = (store as any).sessions;
    for (const [tok, uid] of Array.from(sessions.entries())) { if (uid === user.id) sessions.delete(tok); }
    store.persist();
    res.json({ success:true, message:'Password reset. Please sign in again.' });
  } catch (e:any) {
    res.status(400).json({ success:false, error: e?.message || 'Reset failed.' });
  }
});

// Account security: list linked identities
app.get('/api/auth/security', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  res.json({ success:true, user: { id:user.id, email:user.email, phone:(user as any).phone, emailVerified:(user as any).emailVerified, phoneVerified:(user as any).phoneVerified, linkedIdentities: user.linkedIdentities || [] }, sms: smsStatus(), mail: mailStatus() });
});

app.post('/api/auth/password/change', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  if (!isBossUser(user)) {
    return res.status(403).json({ success: false, error: '钥匙码通行成员无需设置或修改密码。' });
  }
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 6) return res.status(400).json({ success: false, error: '新密码至少需要 6 位。' });
  const acc = (store as any).accounts.get(user.id);
  const envBossPwd = String(process.env.BOSS_PASSWORD || '').trim();
  let currentValid = false;
  if (acc && acc.passwordHash) {
    currentValid = store.verifyPassword(currentPassword, acc);
  } else if (envBossPwd) {
    const providedDigest = createHash('sha256').update(currentPassword).digest();
    const expectedDigest = createHash('sha256').update(envBossPwd).digest();
    currentValid = providedDigest.length === expectedDigest.length && Boolean(Buffer.compare(providedDigest, expectedDigest) === 0);
  }
  if (!currentValid) {
    store.addAudit(user.id, 'password_change_failed', undefined, req.ip);
    return res.status(401).json({ success: false, error: '当前密码不正确。' });
  }
  await store.mutate(async () => {
    store.setBossPassword(newPassword);
    store.addAudit(user.id, 'password_changed', undefined, req.ip);
  });
  res.json({ success: true });
});

app.post('/api/auth/bind/email/request', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!isValidEmail(email)) return res.status(400).json({ success:false, error:'Valid email required.' });
  const owner = store.findUserByEmail(email);
  if (owner && owner.id !== user.id) return res.status(409).json({ success:false, error:'Email is already linked to another account.' });
  const { challenge, code } = createChallenge('bind_email', email, { ttlMs: 30*60*1000, maxAttempts: 5, userId: user.id });
  const mail = await sendMailOrBlock(email, 'EARTH ONE email binding', `Your EARTH ONE email binding code is ${code}. It expires in 30 minutes.`);
  if (!mail.ok) return res.status(503).json({ success:false, blocked:true, error: mail.error, provider: mail.provider });
  store.addAudit(user.id,'bind_email_requested',`email=${email}`,req.ip);
  res.json({ success:true, challengeId: challenge.id, expiresAt: challenge.expiresAt });
});

app.post('/api/auth/bind/email/confirm', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'bind_email' || v.challenge.target !== email || v.challenge.userId !== user.id) return res.status(400).json({ success:false, error: v.error || 'Verification failed.' });
  try {
    let updated: any;
    await store.mutate(async () => { updated = store.bindEmail(user.id, email); store.addAudit(user.id,'email_bound',`email=${email}`,req.ip); });
    res.json({ success:true, user: updated });
  } catch (e:any) { res.status(400).json({ success:false, error: e?.message || 'Bind failed' }); }
});

app.post('/api/auth/bind/phone/request', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
  if (!isValidE164(phone)) return res.status(400).json({ success:false, error:'Valid E.164 phone required.' });
  const owner = store.findUserByPhone(phone);
  if (owner && owner.id !== user.id) return res.status(409).json({ success:false, error:'Phone number is already linked to another account.' });
  const provider = getSmsProvider();
  if (!provider.isConfigured()) return res.status(503).json({ success:false, blocked:true, error:'SMS service not configured. No code sent.' });
  const { challenge, code } = createChallenge('bind_phone', phone, { ttlMs: 10*60*1000, maxAttempts: 5, userId: user.id });
  const result = await provider.send(phone, `Your EARTH ONE phone binding code is ${code}. It expires in 10 minutes.`);
  if (!result.success) return res.status(502).json({ success:false, blocked: !!result.blocked, error: result.error || 'Failed to send SMS.' });
  store.addAudit(user.id,'bind_phone_requested',`phone=${phone}`,req.ip);
  res.json({ success:true, challengeId: challenge.id, expiresAt: challenge.expiresAt });
});

app.post('/api/auth/bind/phone/confirm', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const phone = normalizePhone(typeof req.body?.phone === 'string' ? req.body.phone : '');
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'bind_phone' || v.challenge.target !== phone || v.challenge.userId !== user.id) return res.status(400).json({ success:false, error: v.error || 'Verification failed.' });
  try {
    let updated: any;
    await store.mutate(async () => { updated = store.bindPhone(user.id, phone); store.addAudit(user.id,'phone_bound',`phone=${phone}`,req.ip); });
    res.json({ success:true, user: updated });
  } catch (e:any) { res.status(400).json({ success:false, error: e?.message || 'Bind failed' }); }
});

app.post('/api/auth/unlink', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const provider = typeof req.body?.provider === 'string' ? req.body.provider : '';
  if (!provider) return res.status(400).json({ success:false, error:'provider required' });
  const identities = user.linkedIdentities || [];
  const hasPassword = !!(store as any).accounts.get(user.id);
  // count usable login methods: password-capable email login + verified phone + linked oauths + key-code access
  const hasAccessKey = ((store as any).accessKeys || []).some((k: any) => k.boundUserId === user.id);
  const usable = identities.length + (hasPassword ? 1 : 0) + (hasAccessKey ? 1 : 0);
  if (usable <= 1) return res.status(400).json({ success:false, error:'Cannot unlink the last available login method.' });
  // require re-auth via password for safety when available
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  if (hasPassword) {
    const acc = (store as any).accounts.get(user.id);
    if (!currentPassword || !store.verifyPassword(currentPassword, acc)) return res.status(401).json({ success:false, error:'Current password required to unlink.' });
  }
  try {
    let updated: any;
    await store.mutate(async () => { updated = store.unlinkIdentity(user.id, provider); store.addAudit(user.id,'identity_unlinked',`provider=${provider}`,req.ip); });
    res.json({ success:true, user: updated });
  } catch (e:any) { res.status(400).json({ success:false, error: e?.message || 'Unlink failed' }); }
});



// Google OAuth 2.0 (official) - sign in / bind account
app.get('/api/auth/google/start', (req, res) => {
  // 未登录也可以发起：回调里已登录则绑定当前账号，未登录则只允许已绑定身份登录（未绑定会报错提示先用钥匙码进入）
  const clientId = store.googleOAuthConfig().clientId;
  const appUrl = resolveAppUrl(req);
  if (!clientId) return res.status(501).json({ success: false, error: 'Google login not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.' });
  const redirectUri = `${appUrl}/api/auth/google/callback`;
  const state = randomBytes(24).toString('hex');
  pruneOauthStates();
  oauthStates.set(state, Date.now() + 10 * 60 * 1000);
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `earth_oauth_state=${encodeURIComponent(state)}; HttpOnly; Path=/api/auth/google; SameSite=Lax; Max-Age=600${isSecure ? '; Secure' : ''}`);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get('/api/auth/google/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const appUrl = resolveAppUrl(req);
  const redirectUri = `${appUrl}/api/auth/google/callback`;
  const cookies = parseCookies(req);
  const cookieState = cookies.earth_oauth_state || '';
  const stateExp = oauthStates.get(state);
  const stateOk = !!state && !!cookieState && state === cookieState && !!stateExp && stateExp > Date.now();
  if (state) oauthStates.delete(state);
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `earth_oauth_state=; HttpOnly; Path=/api/auth/google; SameSite=Lax; Max-Age=0${isSecure ? '; Secure' : ''}`);
  if (!stateOk) {
    return res.redirect(`${appUrl}/?auth_error=google_state`);
  }
  const googleCfg = store.googleOAuthConfig();
  if (!code || !googleCfg.clientId || !googleCfg.clientSecret) {
    return res.redirect(`${appUrl}/?auth_error=google_config`);
  }
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: googleCfg.clientId,
        client_secret: googleCfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }),
      signal: AbortSignal.timeout(10000)
    });
    const tokenJson: any = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.access_token) {
      return res.redirect(`${appUrl}/?auth_error=google_token`);
    }
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10000)
    });
    const info: any = await infoRes.json();
    if (!infoRes.ok || !info.sub) {
      return res.redirect(`${appUrl}/?auth_error=google_profile`);
    }
    // 已登录（钥匙码/Boss 会话）时把 Google 身份绑到当前账号；未登录时只允许已绑定身份登录
    const currentUser = getSessionUser(req);
    let r;
    try {
      r = await store.mutate(async () => store.createOrLoginOAuthUser({
        provider: 'google',
        providerUserId: String(info.sub),
        email: info.email,
        displayName: info.name || info.email,
        avatar: info.picture,
        bindToUserId: currentUser?.id
      }));
    } catch (e: any) {
      if (String(e?.message || '') === 'UNBOUND_EXTERNAL_IDENTITY') {
        return res.redirect(`${appUrl}/?auth_error=google_unbound`);
      }
      if (String(e?.message || '').includes('already linked to another account')) {
        return res.redirect(`${appUrl}/?auth_error=google_linked_other`);
      }
      throw e;
    }
    const payload = Buffer.from(JSON.stringify({ token: r.token, user: r.user })).toString('base64url');
    setSessionCookie(req, res, r.token);
    // pass via hash so SPA can pick it up without server-rendered template change
    return res.redirect(`${appUrl}/#auth=${payload}`);
  } catch (e) {
    console.error('Google OAuth callback error', e);
    return res.redirect(`${appUrl}/?auth_error=google_failed`);
  }
});

app.get('/api/auth/current', (req, res) => {
  const user = getSessionUser(req);
  res.json({ success: true, user: user ? (store.getSelfProfileView(user.id) || user) : null });
});

app.post('/api/auth/onboarding', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Unauthorized.' });
  }
  try {
    const updated = store.completeOnboarding(user.id, req.body);
    res.json({ success: true, user: updated });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});



app.get('/api/dev/status', async (req, res) => {
  if (process.env.NODE_ENV !== 'development' || !isTrustedLocalRequest(req)) {
    return res.status(404).json({ success: false, error: 'Not found' });
  }
  const { execFile } = await import('node:child_process');
  const exec = (cmd: string, args: string[]) => new Promise<{ok:boolean,out:string}>(resolve => {
    execFile(cmd, args, { cwd: process.cwd(), timeout: 3000 }, (err, stdout) => resolve({ ok: !err, out: String(stdout||'').trim() }));
  });
  const [branch, head, short, status, remote] = await Promise.all([
    exec('git', ['rev-parse', '--abbrev-ref', 'HEAD']),
    exec('git', ['rev-parse', 'HEAD']),
    exec('git', ['log', '-1', '--pretty=%h %s']),
    exec('git', ['status', '--short', '--branch']),
    exec('git', ['rev-parse', 'origin/main']),
  ]);
  const integrations = getChannelIntegrations(integrationsEnv());
  const wechat = integrations.find(i => i.id === 'wechat');
  const google = integrations.find(i => i.id === 'google');
  const sms = smsStatus();
  const mail = mailStatus();
  res.json({
    success: true,
    git: {
      branch: branch.ok ? branch.out : null,
      head: head.ok ? head.out : null,
      short: short.ok ? short.out : null,
      originMain: remote.ok ? remote.out : null,
      worktree: status.ok ? status.out : null,
      inSync: head.ok && remote.ok ? head.out === remote.out : null,
    },
    modules: {
      completed: [
        'Global Messenger（好友/私聊/群聊/实时消息）',
        '通知中心与通知设置（服务端过滤、桌面/声音/DND）',
        '个人资料系统（头像上传、资料同步）',
        '隐私与安全控制（服务端强制、搜索/资料/在线状态/已读回执/屏蔽/陌生人策略）',
        '多设备同步与离线补齐（消息/通知/隐私等）',
        '登录入口与开发者快速登录（开发环境）',
      ],
      inProgress: [
        '微信开放平台官方扫码登录（代码与配置检测已实现，待真实凭据与回调配置）',
      ],
      pending: [
        '短信验证码真实投递（需 SMS_PROVIDER 配置）',
        '邮件验证码/重置真实投递（需邮件服务配置）',
        '微信/Google 生产可用 OAuth 配置与真实绑定流程完善',
      ],
    },
    oauth: {
      wechat: { configured: !!(process.env.WECHAT_APP_ID && process.env.WECHAT_APP_SECRET), status: wechat?.status, appUrl: process.env.APP_URL || null, appUrlIsPlaceholder: /MY_APP_URL/i.test(String(process.env.APP_URL || '')) },
      google: { configured: store.getGoogleOAuthSettingsMasked().configured, status: google?.status },
    },
    services: {
      sms: { configured: !!sms?.configured, provider: sms?.provider || null },
      mail: { configured: !!mail?.configured, provider: mail?.provider || null },
      server: { running: true, now: new Date().toISOString(), pid: process.pid, nodeEnv: process.env.NODE_ENV || 'development' },
    },
  });
});

app.post('/api/auth/logout', async (req, res) => {
  const token = getSessionToken(req);
  const logoutUser = getSessionUser(req);
  if (token) {
    try {
      await store.mutate(async () => {
        store.sessions.delete(token);
        store.persistNow();
      });
    } catch {
      // best-effort: token removal should not block client logout
    }
  }
  // Revoke the One session before stopping its cloud browser. Any in-flight
  // open request is serialized by the remote-browser client and then cleaned up.
  if (logoutUser) {
    const oneUserId = String(logoutUser.id || logoutUser.memberNumber || logoutUser.earthId || '').trim();
    if (oneUserId) {
      try {
        await stopRemoteBrowserSessionForUser(oneUserId);
      } catch {
        // best-effort: a remote browser cleanup failure must not block logout
      }
    }
  }
  clearSessionCookie(req, res);
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.post('/api/auth/update-profile', async (req, res) => {
  const authUser = getSessionUser(req);
  if (!authUser) {
    return res.status(401).json({ success: false, error: 'Unauthorized.' });
  }
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    // whitelist safe editable fields; do not trust client for id/permissions/verification/online state
    const patch: any = {};
    for (const k of ['displayName','bio','username','avatar','location','interests','banner']) {
      if (Object.prototype.hasOwnProperty.call(body, k)) patch[k] = body[k];
    }
    let updated: any;
    await store.mutate(async () => {
      updated = store.updateProfile(patch, authUser.id);
      store.persist();
    });
    try { broadcastProfileUpdated(authUser.id); } catch {}
    res.json({ success: true, user: store.getSelfProfileView(authUser.id) || updated });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/toggle-location', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ success: false, error: 'Unauthorized.' });
  }
  user.location.isPublic = !user.location.isPublic;
  store.saveToDisk();
  res.json({
    success: true,
    isPublic: user.location.isPublic,
    user
  });
});

app.get('/api/users', (req, res) => {
  const viewer = getSessionUser(req);
  const { query, country } = req.query;
  const q = query ? String(query).toLowerCase().trim() : '';
  let list = store.users.filter(u => {
    // respect account status/search/profile visibility (server-enforced)
    if (store.getAccountStatus(u) === 'deleted') return false;
    // 夫妻固定账号对普通会员（含未登录）完全不可见
    if (!store.canViewerSeeFixedUser(viewer?.id, u)) return false;
    if (viewer && u.id === viewer.id) return false;
    const isFriend = viewer ? store.getFriendIds(viewer.id).includes(u.id) : false;
    const blockedEither = viewer ? store.isBlockedEither(viewer.id, u.id) : false;
    const priv = store.getPrivacySettings(u.id);
    if (!canViewProfileByPolicy(false, isFriend, blockedEither, priv)) return false;
    if (country && String(u.location?.countryCode || '').toLowerCase() !== String(country).toLowerCase()) return false;
    if (q) {
      // Never allow discovering Boss via the private login identifier
      if (bossAccountId() && q.includes(bossAccountId())) return false;
      const bossFlag = isBossUser(u);
      const safeName = bossFlag ? scrubBossSecretText(String(u.displayName || ''), '') : u.displayName;
      const safeUser = bossFlag ? '00001' : u.username;
      const byField =
        canSearchByField(q, { id: u.id, username: safeUser, displayName: safeName }, priv) ||
        String((u as any).memberNumber || (u as any).earthId || '').toLowerCase().includes(q);
      const labelMatch = String(u.location?.countryName || '').toLowerCase().includes(q) || String(u.location?.cityName || '').toLowerCase().includes(q);
      if (!byField && !labelMatch) return false;
    }
    return true;
  });
  const users = list.map(u => {
    const view = viewer ? (store.getPublicProfileView(viewer.id, u.id) as any)?.user : null;
    return view || toPublicUser(u, { privacy: store.getPrivacySettings(u.id) });
  });
  res.json({ success: true, users });
});

app.get('/api/users/:id', (req, res) => {
  const viewer = getSessionUser(req);
  const target = store.users.find(u => u.id === req.params.id);
  if (!target || store.getAccountStatus(target) === 'deleted') {
    return res.status(404).json({ success: false, error: 'User not found' });
  }
  // 夫妻固定账号对普通会员/未登录访客不存在（夫妻之间与 Boss 照常）。
  if (store.isHiddenFromViewer(viewer?.id, target.id)) {
    return res.status(404).json({ success: false, error: 'User not found' });
  }
  const view = viewer ? (store.getPublicProfileView(viewer.id, target.id) as any) : null;
  if (viewer && view && view.restricted) {
    // do not leak existence details beyond minimal shell; respond as not found for non-visible profiles
    return res.status(404).json({ success: false, error: 'User not found' });
  }
  if (!viewer) {
    const isVisible = canViewProfileByPolicy(false, false, false, store.getPrivacySettings(target.id));
    if (!isVisible) return res.status(404).json({ success: false, error: 'User not found' });
  }
  const user = view?.user || toPublicUser(target, { privacy: store.getPrivacySettings(target.id) });
  const userPosts = store.posts.filter(p => p.userId === req.params.id);
  res.json({ success: true, user, posts: userPosts });
});

app.post('/api/users/:id/follow', (req, res) => {
  const actor = requireSessionUser(req, res);
  if (!actor) return;
  const user = store.users.find(u => u.id === req.params.id);
  if (!user || store.isHiddenFromViewer(actor.id, user.id)) return res.status(404).json({ success: false, error: 'User not found' });
  user.followersCount += 1;
  actor.followingCount += 1;
  store.saveToDisk();
  res.json({ success: true, followersCount: user.followersCount });
});

// -------------------------------------------------------------
// 1c. MESSENGER ATTACHMENTS (authenticated, permission-checked)
// -------------------------------------------------------------
const UPLOAD_DIR = path.resolve(process.env.EARTH_ONE_UPLOADS_DIR || path.join(process.env.EARTH_ONE_DATA_DIR ? path.resolve(process.env.EARTH_ONE_DATA_DIR) : path.join(process.cwd(), 'server_data'), 'uploads'));
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ATT_ID_RE = /^att_[a-zA-Z0-9_-]{6,80}$/;

const ALLOWED_ATTACHMENT_TYPES = new Map<string, { kind: 'image' | 'file' | 'audio'; exts: string[] }>([
  ['image/png', { kind: 'image', exts: ['.png'] }],
  ['image/jpeg', { kind: 'image', exts: ['.jpg', '.jpeg'] }],
  ['image/gif', { kind: 'image', exts: ['.gif'] }],
  ['image/webp', { kind: 'image', exts: ['.webp'] }],
  ['audio/webm', { kind: 'audio', exts: ['.webm'] }],
  ['audio/ogg', { kind: 'audio', exts: ['.ogg', '.oga'] }],
  ['audio/mp4', { kind: 'audio', exts: ['.m4a', '.mp4'] }],
  ['audio/mpeg', { kind: 'audio', exts: ['.mp3'] }],
  ['audio/wav', { kind: 'audio', exts: ['.wav'] }],
  ['application/pdf', { kind: 'file', exts: ['.pdf'] }],
  ['text/plain', { kind: 'file', exts: ['.txt'] }],
  ['application/zip', { kind: 'file', exts: ['.zip'] }],
  ['application/msword', { kind: 'file', exts: ['.doc'] }],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', { kind: 'file', exts: ['.docx'] }],
  // 智能书库传书走同一上传通道（第 4 批）：EPUB 是 zip 容器，sniffMime 识别为 zip 时按扩展名放行
  ['application/epub+zip', { kind: 'file', exts: ['.epub'] }],
]);
const BLOCKED_EXTS = new Set(['.html', '.htm', '.svg', '.xml', '.js', '.mjs', '.cjs', '.sh', '.bat', '.cmd', '.ps1', '.exe', '.msi', '.apk', '.php', '.jsp', '.asp', '.aspx']);

function safeFileName(name: string) {
  const base = String(name || 'file').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[/\\]/g, '_').replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  return (base.slice(0, 120) || 'file');
}

function extOf(name: string) {
  const m = /\.([a-zA-Z0-9]{1,10})$/.exec(String(name || '').trim());
  return m ? `.${m[1].toLowerCase()}` : '';
}

function sniffMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF87a') return 'image/gif';
  if (buf.length >= 6 && buf.slice(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WAVE') return 'audio/wav';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  if (buf.length >= 4 && buf.slice(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (buf.length >= 12 && buf.slice(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  if (buf.length >= 3 && (buf.slice(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))) return 'audio/mpeg';
  if (buf.length >= 5 && buf.slice(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'application/zip'; // zip/docx containers share signature
  return null;
}

function resolveAllowedAttachment(name: string, claimedMime: string, buf: Buffer): { ok: true; mimeType: string; kind: 'image' | 'file' | 'audio' } | { ok: false; error: string } {
  const safeName = safeFileName(name);
  const ext = extOf(safeName);
  if (ext && BLOCKED_EXTS.has(ext)) return { ok: false, error: 'File type not allowed' };
  let mime = String(claimedMime || '').toLowerCase().split(';')[0].trim();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (mime === 'video/webm' && ext === '.webm') mime = 'audio/webm';
  const sniff = sniffMime(buf);
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' && sniff === 'application/zip') {
    // docx is a zip container; allow only with correct extension
  } else if (sniff === 'application/zip' && mime === 'application/zip') {
    // ok
  } else if (sniff && sniff !== 'application/zip') {
    mime = sniff; // trust server-detected type for common binary formats
  }
  if (mime === 'application/zip' && ext === '.docx') mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const rule = ALLOWED_ATTACHMENT_TYPES.get(mime);
  if (!rule) return { ok: false, error: 'File type not allowed' };
  if (rule.exts.length && ext && !rule.exts.includes(ext)) {
    // for sniffed binary types prefer detected mime; otherwise reject mismatch
    if (!sniff) return { ok: false, error: 'File type not allowed' };
  }
  if (mime === 'text/plain') {
    // reject obvious binary/HTML script content masquerading as text
    const head = buf.slice(0, 512).toString('utf8').toLowerCase();
    if (head.includes('<script') || head.includes('<html') || head.includes('javascript:')) return { ok: false, error: 'File type not allowed' };
  }
  return { ok: true, mimeType: mime, kind: rule.kind };
}

function findAttachmentMeta(id: string): { owner: string; metaPath: string; meta: any } | null {
  if (!ATT_ID_RE.test(id)) return null;
  try {
    const owners = fs.readdirSync(UPLOAD_DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    for (const owner of owners) {
      if (!/^[a-zA-Z0-9_-]{1,120}$/.test(owner)) continue;
      const metaPath = path.join(UPLOAD_DIR, owner, `${id}.json`);
      if (!fs.existsSync(metaPath)) continue;
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      return { owner, metaPath, meta };
    }
  } catch {}
  return null;
}

function canReadAttachmentMeta(userId: string, meta: any): boolean {
  const convId = meta?.conversationId;
  if (convId) {
    const conv = store.conversations.find(c => c.id === convId);
    return !!(conv && store.canAccessConversation(userId, conv));
  }
  return meta?.ownerId === userId;
}

/**
 * 智能书库 fileRef → 服务端文件路径（第 4 批注入，审查 #10：此前未注入恒 501）。
 * 安全口径（只允许用户自己的文件区，防目录穿越与越权）：
 * - att_ 附件 id：经 findAttachmentMeta 定位 + canReadAttachmentMeta 校验归属
 *   （本人上传或可访问会话内的附件），且解析后路径必须落在该附件 owner 目录内；
 * - 纯文件名（无路径分隔符）：只在 UPLOAD_DIR/<userId>/ 内找同名或
 *   `${attId}_${name}` 形式的落盘文件（兼容旧 failed 文档 file_ref 存文件名的重跑）；
 * - 其余形状（绝对路径、含 ../、他人目录）一律返回 null。
 */
function resolveLibraryFilePath(fileRef: string, userId?: string): string | null {
  const ref = String(fileRef || '').trim();
  const uid = String(userId || '').trim();
  if (!ref || !uid || !/^[a-zA-Z0-9_-]{1,120}$/.test(uid)) return null;
  try {
    if (ATT_ID_RE.test(ref)) {
      const found = findAttachmentMeta(ref);
      if (!found || !canReadAttachmentMeta(uid, found.meta)) return null;
      const resolved = path.resolve(String(found.meta.path || ''));
      const ownerDir = path.resolve(UPLOAD_DIR, found.owner);
      if (!resolved.startsWith(ownerDir + path.sep)) return null;
      return fs.existsSync(resolved) ? resolved : null;
    }
    if (ref.includes('/') || ref.includes('\\') || ref.includes('..') || ref.includes('\0')) return null;
    const userDir = path.resolve(UPLOAD_DIR, uid);
    const direct = path.resolve(userDir, ref);
    if (direct.startsWith(userDir + path.sep) && fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      return direct;
    }
    // 旧重跑兼容：file_ref 存的是原始文件名，落盘名是 `${attId}_${safeName}`
    const entries = fs.readdirSync(userDir, { withFileTypes: true });
    const hit = entries.find(
      (e) => e.isFile() && (e.name === ref || e.name.endsWith(`_${ref}`)) && !e.name.endsWith('.json')
    );
    if (!hit) return null;
    const resolved = path.resolve(userDir, hit.name);
    return resolved.startsWith(userDir + path.sep) ? resolved : null;
  } catch {
    return null;
  }
}

function persistAttachment(user: any, name: string, mimeType: string, buf: Buffer, conversationId?: string) {
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
  const checked = resolveAllowedAttachment(name, mimeType, buf);
  if (!checked.ok) return { ok: false as const, error: checked.error };
  const safeName = safeFileName(name);
  const dir = path.join(UPLOAD_DIR, user.id);
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `${id}_${safeName}`;
  const filePath = path.join(dir, fileName);
  const metaPath = path.join(dir, `${id}.json`);
  try {
    fs.writeFileSync(filePath, buf);
  } catch (e: any) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    return { ok: false as const, error: e?.message || 'Upload failed' };
  }
  const attachment = {
    id,
    type: checked.kind,
    name: safeName,
    url: `/api/messenger/files/${id}`,
    size: buf.length,
    mimeType: checked.mimeType,
  };
  try {
    fs.writeFileSync(metaPath, JSON.stringify({ ...attachment, ownerId: user.id, path: filePath, conversationId: conversationId || null, createdAt: new Date().toISOString() }, null, 2));
  } catch (e: any) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {}
    return { ok: false as const, error: e?.message || 'Upload failed' };
  }
  return { ok: true as const, attachment };
}

app.post('/api/messenger/upload', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { name, mimeType, dataBase64, conversationId } = req.body || {};
  if (typeof name !== 'string' || typeof mimeType !== 'string' || typeof dataBase64 !== 'string') {
    return res.status(400).json({ success: false, error: 'name, mimeType, dataBase64 are required' });
  }
  if (conversationId) {
    const conv = store.conversations.find(c => c.id === conversationId);
    if (!conv || !store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  }
  let buf: Buffer;
  try { buf = Buffer.from(dataBase64, 'base64'); } catch { return res.status(400).json({ success: false, error: 'Invalid file data' }); }
  if (!buf.length || buf.length > MAX_UPLOAD_BYTES) return res.status(400).json({ success: false, error: 'File too large (max 10MB)' });
  const saved = persistAttachment(user, name, mimeType, buf, typeof conversationId === 'string' ? conversationId : undefined);
  if (!saved.ok) return res.status(400).json({ success: false, error: saved.error });
  res.json({ success: true, attachment: saved.attachment });
});

app.post('/api/messenger/upload/stream', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const name = typeof req.headers['x-file-name'] === 'string' ? decodeURIComponent(req.headers['x-file-name']) : '';
  const mimeType = typeof req.headers['x-mime-type'] === 'string' ? decodeURIComponent(req.headers['x-mime-type']) : '';
  const conversationId = typeof req.headers['x-conversation-id'] === 'string' ? decodeURIComponent(req.headers['x-conversation-id']) : '';
  if (!name || !mimeType) return res.status(400).json({ success: false, error: 'x-file-name and x-mime-type headers are required' });
  if (conversationId) {
    const conv = store.conversations.find(c => c.id === conversationId);
    if (!conv || !store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  }
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
  const safeName = safeFileName(name);
  const dir = path.join(UPLOAD_DIR, user.id);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${id}_${safeName}`);
  const metaPath = path.join(dir, `${id}.json`);
  const ws = fs.createWriteStream(filePath);
  let size = 0;
  let aborted = false;
  const cleanup = () => { try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {} try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch {} };
  req.on('aborted', () => { aborted = true; ws.destroy(); cleanup(); });
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) {
      aborted = true;
      ws.destroy();
      cleanup();
      if (!res.headersSent) res.status(400).json({ success: false, error: 'File too large (max 10MB)' });
      req.destroy();
    }
  });
  ws.on('error', () => {
    if (aborted) return;
    aborted = true;
    cleanup();
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Upload failed' });
  });
  ws.on('finish', () => {
    if (aborted) return;
    try {
      const fd = fs.openSync(filePath, 'r');
      const head = Buffer.alloc(512);
      const n = fs.readSync(fd, head, 0, 512, 0);
      fs.closeSync(fd);
      const checked = resolveAllowedAttachment(safeName, mimeType, head.slice(0, n));
      if (!checked.ok || !size) {
        cleanup();
        return res.status(400).json({ success: false, error: checked.ok ? 'Empty file' : checked.error });
      }
      const attachment = { id, type: checked.kind, name: safeName, url: `/api/messenger/files/${id}`, size, mimeType: checked.mimeType };
      fs.writeFileSync(metaPath, JSON.stringify({ ...attachment, ownerId: user.id, path: filePath, conversationId: conversationId || null, createdAt: new Date().toISOString() }, null, 2));
      return res.json({ success: true, attachment });
    } catch (e: any) {
      cleanup();
      return res.status(500).json({ success: false, error: e?.message || 'Upload failed' });
    }
  });
  req.pipe(ws);
});

app.get('/api/messenger/files/:id', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  if (!ATT_ID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid file id' });
  try {
    const found = findAttachmentMeta(id);
    if (!found) return res.status(404).json({ success: false, error: 'File not found' });
    const { meta, owner } = found;
    if (!canReadAttachmentMeta(user.id, meta)) return res.status(403).json({ success: false, error: 'Forbidden' });
    const resolved = path.resolve(String(meta.path || ''));
    const ownerDir = path.resolve(UPLOAD_DIR, owner);
    if (!resolved.startsWith(ownerDir + path.sep)) return res.status(403).json({ success: false, error: 'Forbidden' });
    if (!fs.existsSync(resolved)) return res.status(404).json({ success: false, error: 'File not found' });
    const wantDownload = req.query.download === '1' || req.query.download === 'true';
    const mime = typeof meta.mimeType === 'string' ? meta.mimeType : 'application/octet-stream';
    const inline = !wantDownload && (meta.type === 'image' || meta.type === 'audio' || mime.startsWith('audio/') || mime === 'application/pdf' || mime === 'text/plain');
    const stat = fs.statSync(resolved);
    const totalSize = stat.size;
    const fname = encodeURIComponent(String(meta.name || 'file'));

    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=0, no-store');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${fname}`);

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
    if (rangeHeader && totalSize > 0) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] ? Math.min(totalSize - 1, Math.max(0, Number.parseInt(m[1], 10))) : Math.max(0, totalSize - Number.parseInt(m[2] || '0', 10));
        const end = m[2] ? Math.min(totalSize - 1, Math.max(start, Number.parseInt(m[2], 10))) : totalSize - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          return fs.createReadStream(resolved, { start, end }).pipe(res);
        }
      }
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      return res.end();
    }

    res.setHeader('Content-Length', String(totalSize));
    return fs.createReadStream(resolved).pipe(res);
  } catch {}
  return res.status(404).json({ success: false, error: 'File not found' });
});



app.post('/api/conversations/:id/rename', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const name = typeof req.body?.name === 'string' ? req.body.name : undefined;
  const avatar = typeof req.body?.avatar === 'string' ? req.body.avatar : undefined;
  try {
    let conv:any; await store.mutate(async () => { conv = store.renameGroup(user.id, req.params.id, name, avatar); store.addAudit(user.id,'group_updated',req.params.id,req.ip); });
    wsBroadcastConversationEvent(req.params.id, { type:'conversation_updated', conversation: conv });
    res.json({ success:true, conversation: conv });
  } catch(e:any){ const m=e?.message||'Failed'; res.status(m==='Forbidden'?403:400).json({ success:false, error:m }); }
});

app.post('/api/conversations/:id/admins', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const adminIds = Array.isArray(req.body?.adminIds) ? req.body.adminIds.filter((x:any)=>typeof x==='string') : [];
  try {
    let conv:any;
    await store.mutate(async () => {
      conv = store.setGroupAdmins(user.id, req.params.id, adminIds);
      store.addAudit(user.id,'group_admins_updated',req.params.id,req.ip);
      if (conv) {
        for (const uid of (conv.participantIds||[])) {
          if (uid === user.id) continue;
          emitNotification(uid, { type: 'group_admin_changed', title: 'Group admin updated', body: `${user.displayName} updated admin roles in "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        store.persist();
      }
    });
    wsBroadcastConversationEvent(req.params.id, { type:'conversation_updated', conversation: conv });
    res.json({ success:true, conversation: conv });
  } catch(e:any){ const m=e?.message||'Failed'; res.status(m==='Forbidden'?403:400).json({ success:false, error:m }); }
});

app.post('/api/auth/email/change/request', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const newEmail = typeof req.body?.newEmail === 'string' ? req.body.newEmail.trim().toLowerCase() : '';
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  if (!isValidEmail(newEmail)) return res.status(400).json({ success:false, error:'Valid new email required.' });
  const acc = (store as any).accounts.get(user.id);
  if (!acc || !store.verifyPassword(currentPassword, acc)) return res.status(401).json({ success:false, error:'Current password required to change email.' });
  const owner = store.findUserByEmail(newEmail);
  if (owner && owner.id !== user.id) return res.status(409).json({ success:false, error:'Email already linked to another account.' });
  const { challenge, code } = createChallenge('bind_email', newEmail, { ttlMs: 30*60*1000, maxAttempts: 5, userId: user.id, meta:{ action:'change_email' } });
  const mail = await sendMailOrBlock(newEmail, 'EARTH ONE email change verification', `Your EARTH ONE email change code is ${code}. It expires in 30 minutes.`);
  if (!mail.ok) return res.status(503).json({ success:false, blocked:true, error: mail.error, provider: mail.provider });
  store.addAudit(user.id,'email_change_requested',`to=${newEmail}`,req.ip);
  res.json({ success:true, challengeId: challenge.id, expiresAt: challenge.expiresAt });
});

app.post('/api/auth/email/change/confirm', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const newEmail = typeof req.body?.newEmail === 'string' ? req.body.newEmail.trim().toLowerCase() : '';
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const v = verifyChallenge(challengeId, code);
  if (!v.ok || !v.challenge || v.challenge.purpose !== 'bind_email' || v.challenge.target !== newEmail || v.challenge.userId !== user.id) return res.status(400).json({ success:false, error: v.error || 'Verification failed.' });
  try {
    let updated:any; await store.mutate(async () => { updated = store.bindEmail(user.id, newEmail); store.addAudit(user.id,'email_changed',`to=${newEmail}`,req.ip); });
    res.json({ success:true, user: updated });
  } catch (e:any) { res.status(400).json({ success:false, error: e?.message || 'Change failed' }); }
});


function publicCallForUser(call: any, userId: string) {
  if (!call) return null;
  // 夫妻固定账号 00001/00002 对无权查看者完全隐藏（与 HTTP 会话成员列表口径一致）：
  // 普通会员看到的通话名单里不得出现 001/002 的 id/名字/头像。
  const visibleIds = (call.participantIds || []).filter((id: string) => id === userId || !store.isHiddenFromViewer(userId, id));
  const users = visibleIds.map((id: string) => {
    const u = store.users.find((x: any) => x.id === id);
    if (!u) return { id, displayName: id, username: id, avatar: '', isOnline: false };
    const pres = typeof (store as any).getMaskedPresenceForViewer === 'function'
      ? (store as any).getMaskedPresenceForViewer(userId, id)
      : { isOnline: !!(u as any).isOnline };
    return {
      id: u.id,
      displayName: u.displayName,
      username: u.username,
      avatar: u.avatar,
      isOnline: !!pres?.isOnline,
    };
  });
  const p = call.participants?.[userId] || null;
  const startedMs = call.startedAt ? new Date(call.startedAt).getTime() : 0;
  const endedMs = call.endedAt ? new Date(call.endedAt).getTime() : 0;
  const durationSec = startedMs && endedMs && endedMs > startedMs ? Math.round((endedMs - startedMs) / 1000) : 0;
  const direction = call.initiatorId === userId ? 'outgoing' : 'incoming';
  // 名单已过滤，发起人/结束人 id 也要同口径遮蔽（001 发起的群通话里普通会员不应拿到 001 的 id）
  const maskHiddenId = (id: any) => (id && id !== userId && store.isHiddenFromViewer(userId, String(id)) ? null : id || null);
  const unreadMissed =
    call.status === 'missed' &&
    call.initiatorId !== userId &&
    !(Array.isArray(call.missedSeenBy) && call.missedSeenBy.includes(userId));
  return {
    id: call.id,
    roomName: call.roomName,
    scope: call.scope,
    kind: call.kind,
    direction,
    durationSec,
    unreadMissed,
    conversationId: call.conversationId || null,
    initiatorId: maskHiddenId(call.initiatorId),
    participantIds: visibleIds,
    participants: Object.fromEntries(Object.entries(call.participants || {}).filter(([pid]) => visibleIds.includes(pid))),
    users,
    status: call.status,
    createdAt: call.createdAt,
    updatedAt: call.updatedAt,
    startedAt: call.startedAt || null,
    endedAt: call.endedAt || null,
    endedBy: maskHiddenId(call.endedBy),
    endReason: call.endReason || null,
    mediaProvider: call.mediaProvider || 'none',
    capabilities: call.capabilities || {},
    self: p,
  };
}

function emitCallEvent(call: any, event: string, extra?: any) {
  const payloadBase = { type: event, callId: call.id, at: new Date().toISOString(), ...(extra || {}) };
  for (const uid of (call.participantIds || [])) {
    try { wsBroadcastToUser(uid, { ...payloadBase, call: publicCallForUser(call, uid) }); } catch {}
  }
}

function emitCallInviteDelivery(call: any, initiator: any) {
  const title = call.scope === 'group' ? 'Incoming group call' : 'Incoming call';
  const body = call.kind === 'video' ? `${initiator.displayName} invited you to a video call.` : `${initiator.displayName} invited you to an audio call.`;
  for (const uid of (call.participantIds || [])) {
    if (uid === initiator.id) continue;
    try { emitNotification(uid, { type: 'call_invite', title, body, actorId: initiator.id, actorName: initiator.displayName, actorAvatar: initiator.avatar, conversationId: call.conversationId, data: { callId: call.id, kind: call.kind, scope: call.scope, roomName: call.roomName } }); } catch {}
  }
}

function emitMissedCallsEffects(missedCalls: any[]) {
  if (!Array.isArray(missedCalls) || missedCalls.length === 0) return false;
  let dirty = false;
  for (const call of missedCalls) {
    if (!call || call.missedNotifiedAt) continue;
    call.missedNotifiedAt = new Date().toISOString();
    dirty = true;
    clearCallSignals(call.id);
    const initiator = store.users.find((u: any) => u.id === call.initiatorId);
    const title = call.kind === 'video' ? 'Missed video call' : 'Missed audio call';
    const body = `${initiator?.displayName || 'User'} called you.`;
    for (const uid of (call.participantIds || [])) {
      if (uid === call.initiatorId) continue;
      try {
        emitNotification(uid, {
          type: 'call_missed',
          title,
          body,
          actorId: call.initiatorId,
          actorName: initiator?.displayName || call.initiatorId,
          actorAvatar: initiator?.avatar || '',
          conversationId: call.conversationId,
          data: { callId: call.id, kind: call.kind, scope: call.scope },
        });
      } catch {}
    }
    try { emitCallEvent(call, 'call_missed', { reason: call.endReason || 'timeout' }); } catch {}
  }
  return dirty;
}

function runCallSweep() {
  const { changed, newlyMissed } = cleanupStaleCallsDetailed(store.calls || []);
  const notified = emitMissedCallsEffects(newlyMissed);
  if (changed || notified) {
    try { store.persist(); } catch {}
  }
}



// -------------------------------------------------------------
// 1b. MESSENGER: USERS, FRIENDS, BLOCKS (auth required where sensitive)
// -------------------------------------------------------------

function emitNotification(userId: string, input: any, opts?: { dndActive?: boolean; localMinutes?: number | null }) {
  // 夫妻固定账号 00001/00002 的活动对无权查看者完全隐藏（与 HTTP 层口径一致）
  const actorId = typeof input?.actorId === 'string' ? input.actorId : '';
  if (actorId && actorId !== userId && store.isHiddenFromViewer(userId, actorId)) return null;
  let created: any = null;
  const prefs = store.getNotificationPrefs(userId);
  const decision = decideNotification(prefs, String(input?.type || ''), opts);
  // must be called inside store.mutate or we persist separately; caller controls
  created = store.createNotification({ userId, ...input });
  const unreadCount = store.getUnreadNotificationCount(userId);
  if (created && decision.pushRealtime) {
    try {
      wsBroadcastToUser(userId, {
        type: 'notification',
        notification: created,
        unreadCount,
        alert: { desktop: decision.alertDesktop, sound: decision.alertSound, dndActive: decision.dndActive, categoryEnabled: decision.categoryEnabled },
      });
    } catch {}
  }

  // Deliver real background OS Web Push notifications (including when PWA is closed or on home screen)
  if (created && (decision.alertDesktop || input?.type === 'call_invite')) {
    const notifType = String(input?.type || 'notification');
    const isCall = notifType === 'call_invite';
    const isMissed = notifType === 'call_missed';
    const isMessage = notifType === 'message_new';
    const convId = input?.conversationId ? String(input.conversationId) : undefined;
    const callId = input?.data?.callId ? String(input.data.callId) : undefined;
    const callKind = input?.data?.kind === 'video' ? 'video' : 'audio';
    const title = isCall
      ? `${input?.actorName || '联系人'} 正在发起${callKind === 'video' ? '视频' : '语音'}通话`
      : String(input?.title || 'EARTH ONE 新消息');
    const body = String(input?.body || (isCall ? '点击立即接听通话' : '点击查看新消息'));
    const url = isCall
      ? `/?module=chat${convId ? `&conv=${encodeURIComponent(convId)}` : ''}${callId ? `&callId=${encodeURIComponent(callId)}` : ''}&incomingCall=1`
      : convId
        ? `/?module=chat&conv=${encodeURIComponent(convId)}`
        : '/?module=chat';

    void sendWebPushToUser(userId, {
      type: isCall ? 'call_invite' : isMissed ? 'call_missed' : isMessage ? 'message_new' : 'notification',
      title,
      body,
      url,
      unreadCount,
      conversationId: convId,
      callId,
      callKind: isCall ? callKind : undefined,
      actorName: input?.actorName,
      actorAvatar: input?.actorAvatar,
      requireInteraction: isCall,
    }).catch(() => {});
  }
  return created ? { notification: created, decision } : null;
}

function emitNotifications(userIds: string[], input: any, opts?: { dndActive?: boolean; localMinutes?: number | null }) {
  const out: any[] = [];
  for (const uid of new Set(userIds.filter(Boolean))) {
    const r = emitNotification(uid, input, opts);
    if (r) out.push(r);
  }
  return out;
}

// ---------------- Background Web Push Subscription Endpoints ----------------
app.get('/api/push/vapid-public-key', (req, res) => {
  const user = getSessionUser(req);
  res.json({
    success: true,
    publicKey: getVapidPublicKey(),
    subscribedDevices: user ? getUserPushSubscriptionCount(user.id) : 0,
  });
});

app.post('/api/push/subscribe', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const validated = validatePushSubscriptionInput(req.body?.subscription || req.body);
  if (!validated.ok) {
    return res.status(400).json({ success: false, error: validated.error });
  }
  const count = savePushSubscription(user.id, validated.value, req.headers['user-agent']);
  store.addAudit(user.id, 'push_subscribed', `devices=${count}`, req.ip);
  res.json({ success: true, subscribedDevices: count });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : undefined;
  const count = removePushSubscription(user.id, endpoint);
  res.json({ success: true, subscribedDevices: count });
});

app.post('/api/push/test', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const result = await sendWebPushToUser(user.id, {
    type: 'test',
    title: 'EARTH ONE 后台通知已就绪',
    body: '即使切回主界面或锁屏，来电与新消息也会第一时间提醒您。',
    url: '/?module=chat',
    unreadCount: store.getUnreadNotificationCount(user.id),
  });
  res.json({ success: true, ...result });
});

app.get('/api/notifications', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
  const before = typeof req.query.before === 'string' ? req.query.before : undefined;
  const data = store.getNotificationsForUser(user.id, { limit, before });
  res.json({ success: true, ...data });
});

app.get('/api/notifications/unread-count', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  res.json({ success: true, unreadCount: store.getUnreadNotificationCount(user.id) });
});

app.post('/api/notifications/:id/read', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  let n: any = null;
  await store.mutate(async () => { n = store.markNotificationRead(user.id, req.params.id); if (n) store.persist(); });
  if (!n) return res.status(404).json({ success: false, error: 'Notification not found' });
  try { wsBroadcastToUser(user.id, { type: 'notification_sync', unreadCount: store.getUnreadNotificationCount(user.id), readId: req.params.id, readAt: n.readAt }); } catch {}
  res.json({ success: true, notification: n, unreadCount: store.getUnreadNotificationCount(user.id) });
});

app.post('/api/notifications/read-all', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  let count = 0;
  await store.mutate(async () => { count = store.markAllNotificationsRead(user.id); if (count) store.persist(); });
  try { wsBroadcastToUser(user.id, { type: 'notification_sync', unreadCount: 0, readAll: true }); } catch {}
  res.json({ success: true, marked: count, unreadCount: store.getUnreadNotificationCount(user.id) });
});

app.delete('/api/notifications/:id', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  let ok = false;
  await store.mutate(async () => { ok = store.deleteNotification(user.id, req.params.id); if (ok) store.persist(); });
  if (!ok) return res.status(404).json({ success: false, error: 'Notification not found' });
  try { wsBroadcastToUser(user.id, { type: 'notification_sync', unreadCount: store.getUnreadNotificationCount(user.id), deletedId: req.params.id }); } catch {}
  res.json({ success: true, unreadCount: store.getUnreadNotificationCount(user.id) });
});

app.get('/api/notifications/preferences', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  res.json({ success: true, preferences: store.getNotificationPrefs(user.id) });
});

app.put('/api/notifications/preferences', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  let prefs: any;
  await store.mutate(async () => { prefs = store.setNotificationPrefs(user.id, req.body || {}); store.persist(); });
  try { wsBroadcastToUser(user.id, { type: 'notification_prefs_sync', preferences: prefs, updatedAt: new Date().toISOString() }); } catch {}
  res.json({ success: true, preferences: prefs });
});

app.get('/api/messenger/privacy', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const privacy = store.getPrivacySettings(user.id);
  res.json({ success: true, privacy });
});

app.put('/api/messenger/privacy', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  let privacy: any;
  await store.mutate(async () => { privacy = store.setPrivacySettings(user.id, req.body || {}); store.persist(); });
  try { wsBroadcastToUser(user.id, { type: 'privacy_sync', privacy, updatedAt: new Date().toISOString() }); } catch {}
  try { broadcastToUsers([user.id], { type: 'privacy_sync', privacy, updatedAt: new Date().toISOString() }); } catch {}
  res.json({ success: true, privacy });
});

app.get('/api/messenger/users/search', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const wantSuggested = req.query.suggested === '1' && !q.trim();
  let list = store.searchUsers(q, user.id, 60);
  if (wantSuggested) {
    const blocked = (store.blockedBy[user.id] || []);
    list = store.users.filter(u => {
      if (u.id === user.id) return false;
      if (!store.canViewerSeeFixedUser(user.id, u)) return false;
      if (blocked.includes(u.id) || (store.blockedBy[u.id] || []).includes(user.id)) return false;
      if (store.getAccountStatus(u) === 'deleted') return false;
      const priv = store.getPrivacySettings(u.id);
      if (!priv.searchableByUsername && !priv.searchableById && !priv.searchableByDisplayName) return false;
      const isFriend = store.getFriendIds(user.id).includes(u.id);
      return canViewProfileByPolicy(false, isFriend, false, priv);
    });
    // Put real newly registered users & online users first so site members find each other immediately
    list.sort((a, b) => {
      const aReg = !a.id.startsWith('u_') ? 1 : 0;
      const bReg = !b.id.startsWith('u_') ? 1 : 0;
      if (aReg !== bReg) return bReg - aReg;
      return (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0);
    });
    list = list.slice(0, 60);
  }
  const users = list.map(u => {
    const view = (store.getPublicProfileView(user.id, u.id) as any)?.user;
    const base = view || toPublicUser(u, { privacy: store.getPrivacySettings(u.id) });
    return { ...base, earthId: (u as any).earthId };
  });
  res.json({ success: true, users });
});

app.get('/api/messenger/friends', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const ids = store.getFriendIds(user.id);
  const friends = ids.map(id => {
    const u = store.users.find(x=>x.id===id);
    if (!u || store.getAccountStatus(u) === 'deleted') return null;
    const view = (store.getPublicProfileView(user.id, id) as any);
    if (!view || view.restricted) return null; // blocked/unviewable
    return { ...view.user, earthId: (u as any).earthId };
  }).filter(Boolean);
  res.json({ success: true, friends });
});

app.get('/api/messenger/friend-requests', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const safeMini = (otherId: string) => {
    const u = store.users.find(x => x.id === otherId);
    if (!u || store.getAccountStatus(u) === 'deleted') return null;
    const v = (store.getPublicProfileView(user.id, otherId) as any);
    const base = (v && !v.restricted && v.user) ? v.user : null;
    const pres = (store as any).getMaskedPresenceForViewer ? (store as any).getMaskedPresenceForViewer(user.id, otherId) : { isOnline: false, lastActiveAt: undefined };
    return {
      id: u.id, username: u.username, displayName: u.displayName, avatar: u.avatar,
      isOnline: base ? !!base.isOnline : !!pres.isOnline,
      lastActiveAt: base ? base.lastActiveAt : pres.lastActiveAt,
      verified: !!u.verified,
      earthId: (u as any).earthId,
    };
  };
  // 与夫妻固定账号相关的好友申请对普通会员不出现（存量数据兜底）。
  const incoming = store.friendRequests.filter(r => r.toUserId === user.id && r.status === 'pending' && !store.isHiddenFromViewer(user.id, r.fromUserId)).map(r => ({ ...r, fromUser: safeMini(r.fromUserId) }));
  const outgoing = store.friendRequests.filter(r => r.fromUserId === user.id && r.status === 'pending' && !store.isHiddenFromViewer(user.id, r.toUserId)).map(r => ({ ...r, toUser: safeMini(r.toUserId) }));
  res.json({ success: true, incoming, outgoing });
});

app.post('/api/messenger/friend-requests', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const toUserId = typeof req.body?.toUserId === 'string' ? req.body.toUserId : '';
  const message = typeof req.body?.message === 'string' ? req.body.message.slice(0,300) : undefined;
  try {
    let fr: any; let ntf: any = null; let directConv: any = null;
    await store.mutate(async () => {
      fr = store.sendFriendRequest(user.id, toUserId, message);
      if (fr?.status === 'accepted') {
        const fromUser = store.users.find(u => u.id === fr.fromUserId);
        directConv = store.getOrCreateDirectConversation(fr.fromUserId, fr.toUserId);
        ntf = { type: 'accepted_pair', targetId: fr.toUserId, fromUser };
      } else if (fr?.status === 'pending' && fr.toUserId === toUserId) {
        ntf = emitNotification(toUserId, { type: 'friend_request', title: 'New friend request', body: `${user.displayName} sent you a friend request.`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, requestId: fr.id, targetUserId: user.id });
      }
      store.persist();
    });
    if (ntf && ntf.notification && ntf.notification.type === 'friend_request') {
      wsBroadcastToUser(toUserId, { type: 'friend_request', request: { ...fr, fromUser: { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar } } });
    } else if (ntf && ntf.type === 'accepted_pair') {
      wsBroadcastToUser(fr.fromUserId, { type: 'friend_request_updated', request: fr });
      wsBroadcastToUser(fr.toUserId, { type: 'friend_request_updated', request: fr });
      if (directConv) {
        wsBroadcastToUser(fr.fromUserId, { type: 'conversation_updated', conversationId: directConv.id });
        wsBroadcastToUser(fr.toUserId, { type: 'conversation_updated', conversationId: directConv.id });
      }
      await store.mutate(async () => {
        emitNotification(fr.fromUserId, { type: 'friend_accepted', title: 'Friend request accepted', body: `${user.displayName} accepted your friend request.`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, requestId: fr.id, targetUserId: user.id });
        emitNotification(fr.toUserId, { type: 'friend_accepted', title: 'You are now friends', body: `You and ${ntf.fromUser?.displayName || 'user'} are now friends.`, actorId: fr.fromUserId, actorName: ntf.fromUser?.displayName, actorAvatar: ntf.fromUser?.avatar, requestId: fr.id, targetUserId: fr.fromUserId });
        store.persist();
      });
    } else {
      wsBroadcastToUser(toUserId, { type: 'friend_request', request: { ...fr, fromUser: { id: user.id, username: user.username, displayName: user.displayName, avatar: user.avatar } } });
    }
    res.json({ success: true, request: fr, conversationId: directConv?.id });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to send friend request' });
  }
});

app.post('/api/messenger/friend-requests/:id/respond', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const accept = !!req.body?.accept;
  try {
    let fr: any; let directConv: any = null;
    await store.mutate(async () => {
      fr = store.respondFriendRequest(req.params.id, user.id, accept);
      if (accept && fr?.status === 'accepted') {
        directConv = store.getOrCreateDirectConversation(fr.fromUserId, fr.toUserId);
        emitNotification(fr.fromUserId, { type: 'friend_accepted', title: 'Friend request accepted', body: `${user.displayName} accepted your friend request.`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, requestId: fr.id, targetUserId: user.id });
        store.persist();
      } else {
        store.persist();
      }
    });
    const otherId = fr.fromUserId === user.id ? fr.toUserId : fr.fromUserId;
    wsBroadcastToUser(otherId, { type: 'friend_request_updated', request: fr });
    wsBroadcastToUser(user.id, { type: 'friend_request_updated', request: fr });
    if (directConv) {
      wsBroadcastToUser(otherId, { type: 'conversation_updated', conversationId: directConv.id });
      wsBroadcastToUser(user.id, { type: 'conversation_updated', conversationId: directConv.id });
    }
    res.json({ success: true, request: fr, conversationId: directConv?.id });
  } catch (e:any) {
    const m = e?.message || 'Failed';
    res.status(m==='Forbidden'?403:m==='Friend request not found'?404:400).json({ success:false, error:m });
  }
});

app.delete('/api/messenger/friends/:id', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const otherId = req.params.id;
  await store.mutate(async () => { store.removeFriend(user.id, otherId); });
  res.json({ success: true });
});

app.post('/api/messenger/block', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  if (!targetUserId) return res.status(400).json({ success: false, error: 'userId required' });
  await store.mutate(async () => { store.blockUser(user.id, targetUserId); store.persist(); });
  try { wsBroadcastToUser(user.id, { type: 'blocklist_sync', blocked: (store.blockedBy[user.id]||[]) }); } catch {}
  res.json({ success: true, blocked: (store.blockedBy[user.id]||[]) });
});

app.post('/api/messenger/unblock', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  await store.mutate(async () => { store.unblockUser(user.id, targetUserId); store.persist(); });
  try { wsBroadcastToUser(user.id, { type: 'blocklist_sync', blocked: (store.blockedBy[user.id]||[]) }); } catch {}
  res.json({ success: true, blocked: (store.blockedBy[user.id]||[]) });
});

app.get('/api/messenger/blocked', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const ids = (store.blockedBy[user.id] || []).filter(id => !store.isHiddenFromViewer(user.id, id));
  const users = ids.map(id => store.users.find(u=>u.id===id)).filter(Boolean).map((u:any)=>({ id:u.id, username:u.username, displayName:u.displayName, avatar:u.avatar, isOnline:false, lastActiveAt: undefined }));
  res.json({ success: true, blocked: users });
});

app.get('/api/messenger/recent', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const convs = store.getConversationsForUser(user.id).filter(c => c.type === 'direct' || c.type === 'group').slice(0, 30);
  res.json({ success: true, conversations: convs });
});

app.get('/api/messenger/sync', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const sinceRaw = typeof req.query.since === 'string' ? req.query.since : '';
  const sinceTs = typeof req.query.sinceTs === 'string' ? new Date(req.query.sinceTs).getTime() : (sinceRaw ? new Date(sinceRaw).getTime() : 0);
  const sinceId = typeof req.query.sinceId === 'string' ? req.query.sinceId : '';
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
  const convs = store.getConversationsForUser(user.id);
  const convIds = new Set(convs.map(c=>c.id));
  const all = store.messages
    .filter(m => convIds.has(m.conversationId) && !(m.deletedFor||[]).includes(user.id) && !store.isHiddenFromViewer(user.id, m.senderId))
    .sort((a,b)=> {
      const ta = new Date(a.createdAt||0).getTime(), tb = new Date(b.createdAt||0).getTime();
      if (ta !== tb) return ta - tb;
      return String(a.id).localeCompare(String(b.id));
    });
  const filtered = all.filter(m => {
    const t = new Date(m.createdAt||0).getTime();
    if (t > sinceTs) return true;
    if (t === sinceTs && sinceId) return String(m.id).localeCompare(sinceId) > 0;
    return false;
  });
  const messages = filtered.slice(0, limit);
  const last = messages[messages.length - 1] || null;
  res.json({
    success: true,
    conversations: convs,
    messages,
    hasMore: filtered.length > messages.length,
    cursor: last ? { since: last.createdAt, sinceTs: last.createdAt, sinceId: last.id } : (sinceRaw || sinceTs ? { since: sinceRaw || new Date(sinceTs).toISOString(), sinceTs: sinceRaw || new Date(sinceTs).toISOString(), sinceId } : null),
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/messenger/profile/me', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const view = store.getSelfProfileView(user.id);
  if (!view) return res.status(404).json({ success: false, error: 'User not found' });
  res.json({ success: true, user: view });
});

app.get('/api/messenger/username/check', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const raw = typeof req.query.username === 'string' ? req.query.username : '';
  const v = store.validateUsername(raw);
  if (!v.ok) return res.json({ success: true, valid: false, available: false, error: v.error });
  const taken = store.isUsernameTaken(v.username, user.id);
  res.json({ success: true, valid: true, available: !taken, username: v.username, error: taken ? 'Username is already taken.' : undefined });
});


app.get('/api/messenger/profile/:id', (req, res) => {
  const viewer = requireSessionUser(req, res);
  if (!viewer) return;
  const view = store.getPublicProfileView(viewer.id, req.params.id) as any;
  if (!view) return res.status(404).json({ success: false, error: 'User not found' });
  if (view.isSelf) {
    return res.json({ success: true, user: view.user || view, isSelf: true, isFriend: false, blocked: false, pendingRequest: null });
  }
  return res.json({ success: true, user: view.user, isSelf: false, isFriend: !!view.isFriend, blocked: !!view.blocked, pendingRequest: view.pendingRequest || null, restricted: !!view.restricted });
});


function sanitizeSelfUser(u: any) {
  // ensure sensitive account internals not leaked beyond self view contract
  return store.getSelfProfileView(u.id) || u;
}

function broadcastProfileUpdated(userId: string) {
  const recipients = store.getProfileUpdateRecipients(userId);
  const selfView = store.getSelfProfileView(userId);
  const pubSelf = store.getPublicProfileView(userId, userId) as any;
  const fallbackPublic = pubSelf?.user || { id: selfView?.id, username: selfView?.username, displayName: selfView?.displayName, avatar: selfView?.avatar, bio: selfView?.bio, isOnline: selfView?.isOnline, lastActiveAt: selfView?.lastActiveAt, joinedAt: selfView?.joinedAt, verified: selfView?.verified };
  for (const uid of recipients) {
    if (uid === userId) {
      try { broadcastToUsers([uid], { type: 'profile_updated', userId, user: selfView }); } catch {}
      continue;
    }
    const view = store.getPublicProfileView(uid, userId) as any;
    const payload = view?.user || fallbackPublic;
    // Per-recipient masking (privacy/blocked) enforced by store view
    try { broadcastToUsers([uid], { type: 'profile_updated', userId, user: payload }); } catch {}
  }
  try { wsBroadcastToUser(userId, { type: 'profile_sync', user: selfView }); } catch {}
}

app.post('/api/messenger/profile/update', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  // Only allow safe editable fields
  const patch: any = {};
  if (Object.prototype.hasOwnProperty.call(body, 'displayName')) patch.displayName = body.displayName;
  if (Object.prototype.hasOwnProperty.call(body, 'bio')) patch.bio = body.bio;
  if (Object.prototype.hasOwnProperty.call(body, 'username')) patch.username = body.username;
  try {
    let updated: any;
    await store.mutate(async () => {
      updated = store.updateProfile(patch, user.id);
      store.addAudit(user.id, 'profile_updated', JSON.stringify({ fields: Object.keys(patch) }), req.ip);
      store.persist();
    });
    broadcastProfileUpdated(user.id);
    res.json({ success: true, user: store.getSelfProfileView(user.id), conversations: store.getConversationsForUser(user.id) });
  } catch (e: any) {
    const msg = e?.message || 'Failed to update profile';
    const code = /taken/i.test(msg) ? 409 : 400;
    res.status(code).json({ success: false, error: msg });
  }
});

// Avatar upload (image only, reuse upload security primitives)
app.post('/api/messenger/profile/avatar', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { name, mimeType, dataBase64 } = req.body || {};
  if (typeof name !== 'string' || typeof mimeType !== 'string' || typeof dataBase64 !== 'string') {
    return res.status(400).json({ success: false, error: 'name, mimeType, dataBase64 are required' });
  }
  let buf: Buffer;
  try { buf = Buffer.from(dataBase64, 'base64'); } catch { return res.status(400).json({ success: false, error: 'Invalid file data' }); }
  if (!buf.length || buf.length > 2 * 1024 * 1024) return res.status(400).json({ success: false, error: 'Avatar too large (max 2MB)' });
  const checked = resolveAllowedAttachment(name, mimeType, buf);
  if (!checked.ok || checked.kind !== 'image') return res.status(400).json({ success: false, error: 'Only JPG, PNG, WebP images are allowed.' });
  const allowedAvatarMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedAvatarMimes.has(checked.mimeType)) return res.status(400).json({ success: false, error: 'Only JPG, PNG, WebP images are allowed.' });
  const ext = checked.mimeType === 'image/png' ? '.png' : checked.mimeType === 'image/webp' ? '.webp' : '.jpg';
  const dir = store.getAvatarStorageDir(user.id);
  const fileName = `av_${Date.now()}_${randomBytes(6).toString('hex')}${ext}`;
  const filePath = path.join(dir, fileName);
  try {
    fs.writeFileSync(filePath, buf);
  } catch (e: any) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    return res.status(500).json({ success: false, error: 'Failed to save avatar' });
  }
  const avatarUrl = `/api/messenger/avatar/${user.id}/${fileName}`;
  try {
    await store.mutate(async () => {
      // remove previous custom avatar files to avoid orphan accumulation/overwrite issues
      const prevDir = path.join(UPLOAD_DIR, 'avatars', user.id);
      try {
        if (fs.existsSync(prevDir)) {
          for (const f of fs.readdirSync(prevDir)) {
            if (f !== fileName && /^av_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(f)) {
              try { fs.unlinkSync(path.join(prevDir, f)); } catch {}
            }
          }
        }
      } catch {}
      store.updateProfile({ avatar: avatarUrl }, user.id);
      store.addAudit(user.id, 'avatar_updated', fileName, req.ip);
      store.persist();
    });
    broadcastProfileUpdated(user.id);
    return res.json({ success: true, user: store.getSelfProfileView(user.id), avatar: avatarUrl });
  } catch (e: any) {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    return res.status(500).json({ success: false, error: e?.message || 'Failed to update avatar' });
  }
});

app.delete('/api/messenger/profile/avatar', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  try {
    await store.mutate(async () => {
      store.clearCustomAvatarFiles(user.id);
      store.updateProfile({ avatar: (store.constructor as any).DEFAULT_AVATAR || '/earth-one-icon.png' }, user.id);
      store.addAudit(user.id, 'avatar_reset', undefined, req.ip);
      store.persist();
    });
    broadcastProfileUpdated(user.id);
    res.json({ success: true, user: store.getSelfProfileView(user.id) });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to reset avatar' });
  }
});

// Serve avatar files (publicly readable for profile display; path-safe)
app.get('/api/messenger/avatar/:userId/:file', (req, res) => {
  const userId = String(req.params.userId || '');
  const file = String(req.params.file || '');
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(userId) || !/^av_[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(file)) {
    return res.status(400).json({ success: false, error: 'Invalid avatar path' });
  }
  const dir = path.resolve(UPLOAD_DIR, 'avatars', userId);
  const resolved = path.resolve(dir, file);
  if (!resolved.startsWith(dir + path.sep)) return res.status(403).json({ success: false, error: 'Forbidden' });
  if (!fs.existsSync(resolved)) return res.status(404).json({ success: false, error: 'Avatar not found' });
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return fs.createReadStream(resolved).pipe(res);
});




// -------------------------------------------------------------
// 1c. CALLS (EARTH ONE-owned signaling/business; media token boundary)
// -------------------------------------------------------------
app.get('/api/calls/capabilities', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const capabilities = await getCommunicationCapabilities();
    res.json({ success: true, capabilities });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to inspect call capabilities' });
  }
});

app.post('/api/calls/mark-missed-seen', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    await store.mutate(async () => {
      let changed = false;
      for (const c of ensureCallsArray(store)) {
        if (
          c.status === 'missed' &&
          c.initiatorId !== user.id &&
          (c.participantIds || []).includes(user.id)
        ) {
          if (!Array.isArray(c.missedSeenBy)) c.missedSeenBy = [];
          if (!c.missedSeenBy.includes(user.id)) {
            c.missedSeenBy.push(user.id);
            changed = true;
          }
        }
      }
      if (changed) store.persist();
    });
    res.json({ success: true, missedUnreadCount: 0 });
  } catch (e: any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to mark missed calls seen' });
  }
});

app.get('/api/calls', (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  runCallSweep();
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const filter = String(req.query.filter || 'all');
  const allUserCalls = listCallsForUser(store, user.id, 100);
  const missedUnreadCount = allUserCalls.filter(
    (c: any) =>
      c.status === 'missed' &&
      c.initiatorId !== user.id &&
      !(Array.isArray(c.missedSeenBy) && c.missedSeenBy.includes(user.id))
  ).length;
  const filtered = filter === 'missed'
    ? allUserCalls.filter((c: any) => c.status === 'missed')
    : allUserCalls;
  const calls = filtered.slice(0, limit).map((c: any) => publicCallForUser(c, user.id));
  res.json({ success: true, calls, missedUnreadCount });
});

app.get('/api/calls/:id', (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  runCallSweep();
  const call = getCallById(store, req.params.id);
  if (!call || !(call.participantIds || []).includes(user.id)) return res.status(404).json({ success: false, error: 'Call not found' });
  res.json({ success: true, call: publicCallForUser(call, user.id) });
});

app.post('/api/calls/invite', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const body = req.body || {};
  const input = {
    scope: body.scope,
    kind: body.kind,
    conversationId: typeof body.conversationId === 'string' ? body.conversationId : undefined,
    targetUserId: typeof body.targetUserId === 'string' ? body.targetUserId : undefined,
    participantIds: Array.isArray(body.participantIds) ? body.participantIds.filter((x:any)=>typeof x==='string') : undefined,
  };
  try {
    let call: any; let created: any;
    await store.mutate(async () => {
      created = createCallRecord(store, user.id, input as any);
      if (!created.ok) return;
      call = addCall(store, created.call);
      store.addAudit(user.id, 'call_invite', `${call.id}:${call.scope}:${call.kind}`, req.ip);
      store.persist();
    });
    if (!created?.ok) {
      const err = created?.error || 'Failed to create call';
      if (err === 'BUSY') return res.status(409).json({ success: false, error: 'You are already in a call.', code: 'BUSY' });
      if (err === 'TARGET_BUSY') return res.status(409).json({ success: false, error: 'Target user is busy.', code: 'TARGET_BUSY' });
      return res.status(403).json({ success: false, error: err });
    }
    try { emitCallInviteDelivery(call, user); } catch {}
    try { emitCallEvent(call, 'call_invite', { fromUserId: user.id }); } catch {}
    const tok = await issueMediaToken(call, user.id, { store, allowWebRtcFallback: body?.transport !== 'livekit' });
    res.json({ success: true, call: publicCallForUser(call, user.id), media: tok });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to create call' });
  }
});

app.post('/api/calls/:id/accept', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      const r = acceptCallRecord(call, user.id);
      if (!r.ok) { out = { code: r.error === 'Forbidden' ? 403 : 400, body: { success:false, error:r.error } }; return; }
      store.addAudit(user.id, 'call_accept', call.id, req.ip);
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    try { emitCallEvent(call, 'call_accept', { userId: user.id }); } catch {}
    const tok = await issueMediaToken(call, user.id, { store, allowWebRtcFallback: req.body?.transport !== 'livekit' });
    res.json({ success: true, call: publicCallForUser(call, user.id), media: tok });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to accept call' });
  }
});

app.post('/api/calls/:id/reject', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      const r = rejectCallRecord(call, user.id);
      if (!r.ok) { out = { code: r.error === 'Forbidden' ? 403 : 400, body: { success:false, error:r.error } }; return; }
      store.addAudit(user.id, 'call_reject', call.id, req.ip);
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    if (!isActiveCallStatus(call.status)) clearCallSignals(call.id);
    try { emitCallEvent(call, 'call_reject', { userId: user.id }); } catch {}
    res.json({ success: true, call: publicCallForUser(call, user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to reject call' });
  }
});

app.post('/api/calls/:id/cancel', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      const r = cancelCallRecord(call, user.id);
      if (!r.ok) { out = { code: r.error === 'Forbidden' ? 403 : 400, body: { success:false, error:r.error } }; return; }
      store.addAudit(user.id, 'call_cancel', call.id, req.ip);
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    clearCallSignals(call.id);
    try { emitCallEvent(call, 'call_cancel', { userId: user.id }); } catch {}
    res.json({ success: true, call: publicCallForUser(call, user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to cancel call' });
  }
});

app.post('/api/calls/:id/end', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'hangup';
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      const r = endCallRecord(call, user.id, reason);
      if (!r.ok) { out = { code: r.error === 'Forbidden' ? 403 : 400, body: { success:false, error:r.error } }; return; }
      store.addAudit(user.id, 'call_end', `${call.id}:${reason}`, req.ip);
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    clearCallSignals(call.id);
    try { emitCallEvent(call, 'call_end', { userId: user.id, reason }); } catch {}
    res.json({ success: true, call: publicCallForUser(call, user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to end call' });
  }
});

app.post('/api/calls/:id/leave', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      const r = leaveCallRecord(call, user.id);
      if (!r.ok) { out = { code: r.error === 'Forbidden' ? 403 : 400, body: { success:false, error:r.error } }; return; }
      store.addAudit(user.id, 'call_leave', call.id, req.ip);
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    if (!isActiveCallStatus(call.status)) clearCallSignals(call.id);
    try { emitCallEvent(call, 'call_leave', { userId: user.id }); } catch {}
    res.json({ success: true, call: publicCallForUser(call, user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to leave call' });
  }
});

app.post('/api/calls/:id/token', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const call = getCallById(store, req.params.id);
  if (!call || !(call.participantIds || []).includes(user.id)) return res.status(404).json({ success: false, error: 'Call not found' });
  const forceProvider = req.body?.forceProvider === 'webrtc' || req.body?.forceProvider === 'livekit' ? req.body.forceProvider : undefined;
  const tok = await issueMediaToken(call, user.id, { store, allowWebRtcFallback: req.body?.transport !== 'livekit', forceProvider });
  if (!tok.ok) return res.status(tok.blocked ? 503 : 403).json({ success: false, ...tok });
  res.json({ success: true, ...tok });
});

app.post('/api/calls/:id/signal', (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const call = getCallById(store, req.params.id);
  if (!call || !(call.participantIds || []).includes(user.id)) return res.status(404).json({ success: false, error: 'Call not found' });
  if (!isActiveCallStatus(call.status)) return res.status(400).json({ success: false, error: 'Call not active' });
  const toUserId = typeof req.body?.toUserId === 'string' && req.body.toUserId ? req.body.toUserId : undefined;
  const signal = req.body?.signal;
  if (!signal || typeof signal !== 'object') return res.status(400).json({ success: false, error: 'signal object required' });
  if (toUserId && !(call.participantIds || []).includes(toUserId)) return res.status(403).json({ success: false, error: 'Forbidden' });
  const entry = pushCallSignal(call.id, user.id, toUserId, signal);
  const recipients = toUserId ? [toUserId] : (call.participantIds || []).filter((id: string) => id !== user.id);
  for (const rid of recipients) {
    try { wsBroadcastToUser(rid, { type: 'call_signal', ...entry }); } catch {}
  }
  res.json({ success: true, entry });
});

app.get('/api/calls/:id/signals', (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const call = getCallById(store, req.params.id);
  if (!call || !(call.participantIds || []).includes(user.id)) return res.status(404).json({ success: false, error: 'Call not found' });
  const afterSeq = Math.max(0, Number(req.query.afterSeq) || 0);
  const { signals, lastSeq } = listCallSignalsForUser(call.id, user.id, afterSeq);
  res.json({ success: true, signals, lastSeq });
});

app.post('/api/calls/:id/state', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const status = typeof req.body?.status === 'string' ? req.body.status : undefined;
  const micEnabled = typeof req.body?.micEnabled === 'boolean' ? req.body.micEnabled : undefined;
  const cameraEnabled = typeof req.body?.cameraEnabled === 'boolean' ? req.body.cameraEnabled : undefined;
  const screenSharing = typeof req.body?.screenSharing === 'boolean' ? req.body.screenSharing : undefined;
  try {
    let call: any; let out: any;
    await store.mutate(async () => {
      call = getCallById(store, req.params.id);
      if (!call) { out = { code: 404, body: { success:false, error:'Call not found' } }; return; }
      if (!(call.participantIds||[]).includes(user.id)) { out = { code: 403, body: { success:false, error:'Forbidden' } }; return; }
      const p = call.participants[user.id] || { userId: user.id, status: 'joined' };
      if (micEnabled !== undefined) p.micEnabled = micEnabled;
      if (cameraEnabled !== undefined) p.cameraEnabled = cameraEnabled;
      if (screenSharing !== undefined) p.screenSharing = screenSharing;
      if (p.status === 'invited' || p.status === 'ringing') p.status = 'joined';
      call.participants[user.id] = p;
      if (status === 'active') markActive(call);
      else if (status === 'reconnecting') markReconnecting(call);
      else if (status === 'connecting' && call.status === 'ringing') call.status = 'connecting';
      call.updatedAt = new Date().toISOString();
      store.persist();
    });
    if (out) return res.status(out.code).json(out.body);
    try { emitCallEvent(call, 'call_state', { userId: user.id, state: { micEnabled, cameraEnabled, screenSharing, status } }); } catch {}
    res.json({ success: true, call: publicCallForUser(call, user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to update call state' });
  }
});

// -------------------------------------------------------------
// 1d. ONE NETWORK CENTER (Mode B WireGuard Control Plane + Mode A Overview)
// -------------------------------------------------------------
app.get('/api/network/overview', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const overview = await getNetworkOverview(store, user.id);
    res.json({ success: true, overview });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to inspect network overview' });
  }
});

app.get('/api/network/nodes', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const nodes = await listNetworkNodesWithStatus({ forceRefresh });
    res.json({ success: true, configured: nodes.length > 0, nodes });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to load WireGuard nodes' });
  }
});

app.post('/api/network/nodes/:id/probe', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const node = findNetworkNodeById(req.params.id);
  if (!node) return res.status(404).json({ success: false, error: 'WireGuard node not found' });
  try {
    const status = await probeNetworkNode(node, { forceRefresh: true });
    res.json({ success: true, node: status });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to probe node' });
  }
});

app.get('/api/network/devices', (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  const devices = listDevicesForUser(store, user.id);
  res.json({ success: true, devices, privateKeysStoredOnServer: false });
});

app.post('/api/network/devices', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const result = await store.mutate(async () => {
      const r = registerNetworkDevice(store, user.id, req.body || {});
      if (r.ok) {
        store.persist();
      }
      return r;
    });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    res.status(201).json({ success: true, device: result.device, profile: result.profile });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to register WireGuard device' });
  }
});

app.get('/api/network/devices/:id/config', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const result = await store.mutate(async () => {
      const r = getNetworkDeviceConfigForUser(store, user.id, req.params.id);
      if (r.ok) {
        store.persist();
      }
      return r;
    });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    res.json({ success: true, device: result.device, profile: result.profile });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to build device config' });
  }
});

app.delete('/api/network/devices/:id', async (req, res) => {
  const user = requireSessionUser(req, res); if (!user) return;
  try {
    const result = await store.mutate(async () => {
      const r = revokeNetworkDeviceForUser(store, user.id, req.params.id);
      if (r.ok) {
        store.persist();
      }
      return r;
    });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, error: result.error });
    }
    res.json({ success: true, device: result.device });
  } catch (e: any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to revoke device' });
  }
});



// -------------------------------------------------------------
// 2. 3D DIGITAL GLOBE ENDPOINTS
// -------------------------------------------------------------
app.get('/api/globe/nodes', (req, res) => {
  const viewer = getSessionUser(req);
  const nodes = store.getGlobeNodes(viewer?.id ?? null);
  res.json({ success: true, nodes });
});

app.get('/api/globe/stats', (_req, res) => {
  const totalUsers = store.users.length;
  const onlineNow = store.users.filter(u => u.isOnline).length;
  const totalPosts = store.posts.length;
  const countriesCount = store.countries.length;
  res.json({
    success: true,
    stats: {
      totalUsers,
      onlineNow,
      totalPosts,
      countriesCount,
      countries: store.countries
    }
  });
});

app.get('/api/globe/countries', (req, res) => {
  res.json({ success: true, countries: store.countries });
});

// Real-Time Space Telemetry: Live ISS Orbit Tracking (WhereTheISS API with fallback)
app.get('/api/telemetry/iss', async (req, res) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const response = await fetch('https://api.wheretheiss.at/v1/satellites/25544', {
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (response.ok) {
      const data = await response.json();
      return res.json({
        success: true,
        source: 'live_telemetry',
        name: 'International Space Station (ISS)',
        noradId: 25544,
        lat: data.latitude,
        lng: data.longitude,
        altitudeKm: Math.round(data.altitude * 10) / 10,
        velocityKmh: Math.round(data.velocity),
        visibility: data.visibility,
        timestamp: data.timestamp
      });
    }
  } catch (err) {
    // Graceful offline fallback orbit projection based on UTC time
  }

  // Real astronomical approximate calculation for ISS orbit (51.6° inclination, 92.6 min period)
  const now = Date.now() / 1000;
  const orbitalPeriod = 92.6 * 60; // seconds
  const angle = ((now % orbitalPeriod) / orbitalPeriod) * Math.PI * 2;
  const lat = Math.sin(angle) * 51.6;
  const lng = (((now / 240) % 360) - 180);

  res.json({
    success: true,
    source: 'orbital_projection',
    name: 'International Space Station (ISS)',
    noradId: 25544,
    lat: Math.round(lat * 100) / 100,
    lng: Math.round(lng * 100) / 100,
    altitudeKm: 421.5,
    velocityKmh: 27580,
    visibility: 'daylight',
    timestamp: Math.floor(now)
  });
});

// Real-Time Seismic Telemetry: USGS Global Earthquakes (M2.5+ in the past 24 hours)
app.get('/api/telemetry/earthquakes', async (req, res) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const response = await fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson', {
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (response.ok) {
      const data = await response.json();
      const quakes = (data.features || []).slice(0, 15).map((f: any) => ({
        id: f.id,
        title: f.properties.title,
        mag: f.properties.mag,
        place: f.properties.place,
        time: f.properties.time,
        lng: f.geometry.coordinates[0],
        lat: f.geometry.coordinates[1],
        depthKm: Math.round(f.geometry.coordinates[2] * 10) / 10
      }));
      return res.json({ success: true, count: data.features?.length || 0, earthquakes: quakes });
    }
  } catch {
    // fallback
  }

  res.json({
    success: true,
    count: 3,
    earthquakes: [
      { id: 'usgs_1', title: 'M 4.2 - Southern Pacific Ocean', mag: 4.2, place: 'Southern Pacific Ocean', time: Date.now() - 3600000, lat: -18.4, lng: -175.2, depthKm: 35.0 },
      { id: 'usgs_2', title: 'M 3.8 - Honshu, Japan', mag: 3.8, place: 'Near East Coast of Honshu, Japan', time: Date.now() - 7200000, lat: 36.5, lng: 141.2, depthKm: 42.0 },
      { id: 'usgs_3', title: 'M 3.1 - Northern California', mag: 3.1, place: '7km W of Cobb, CA', time: Date.now() - 10800000, lat: 38.8, lng: -122.8, depthKm: 2.1 }
    ]
  });
});

// -------------------------------------------------------------
// 3. GLOBAL SOCIAL NETWORK (POSTS, LIKES, COMMENTS)
// -------------------------------------------------------------
app.get('/api/posts', (req, res) => {
  const { feed = 'global', country, category, search } = req.query;
  const viewerId = getAuthUser(req)?.id;
  // 夫妻固定账号的帖子/评论对普通会员不出现（夫妻之间照常）。
  let list = store.posts
    .filter(p => !store.isHiddenFromViewer(viewerId, p.userId))
    .map(p => {
      const visibleComments = (p.comments || []).filter((c: any) => !store.isHiddenFromViewer(viewerId, c.userId));
      return visibleComments.length === (p.comments || []).length ? p : { ...p, comments: visibleComments, commentsCount: visibleComments.length };
    });

  if (feed === 'trending') {
    list.sort((a, b) => b.likesCount + b.commentsCount - (a.likesCount + a.commentsCount));
  } else if (feed === 'latest') {
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } else if (feed === 'following') {
    const viewerId = getAuthUser(req)?.id;
    if (viewerId) list = list.filter(p => p.userId !== viewerId);
  }

  if (country && country !== 'ALL') {
    list = list.filter(p => p.countryCode.toLowerCase() === String(country).toLowerCase());
  }

  if (category && category !== 'all') {
    list = list.filter(p => p.category === category);
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(p =>
      p.content.toLowerCase().includes(q) ||
      p.author.displayName.toLowerCase().includes(q) ||
      p.cityName.toLowerCase().includes(q) ||
      p.countryName.toLowerCase().includes(q)
    );
  }

  res.json({ success: true, posts: list });
});

// 站内真实动态（世界动态页用）：今日书库上新 + 最新帖子，全部来自站内真实数据
app.get('/api/site/activity', (_req, res) => {
  let books: Array<{ id: string; title: string; author: string; label: string; theme: string; dateKey: string; coverImage: string }> = [];
  let catalogDate = '';
  try {
    const snap = loadAnyDailyLibraryCatalogFromDisk();
    if (snap) {
      catalogDate = snap.dateKey;
      const all: typeof books = [];
      for (const disc of Object.values(snap.disciplines)) {
        for (const b of disc.books) {
          all.push({
            id: b.id,
            title: b.title,
            author: b.author,
            label: disc.label,
            theme: disc.dailyTheme,
            dateKey: b.dailyDateKey,
            coverImage: b.coverImage,
          });
        }
      }
      all.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      books = all.slice(0, 12);
    }
  } catch {
    books = [];
  }
  const latestPosts = store.posts
    .filter(p => !store.isFixedCoupleUserId(p.userId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5)
    .map(p => ({
      id: p.id,
      authorName: p.author?.displayName ?? '',
      content: String(p.content ?? '').slice(0, 120),
      createdAt: p.createdAt,
      likesCount: p.likesCount,
      commentsCount: p.commentsCount,
    }));
  res.json({ success: true, catalogDate, books, latestPosts, postsCount: store.posts.length });
});

app.post('/api/posts', (req, res) => {
  const { content, mediaUrl, mediaType, category } = req.body;
  if (!content || !content.trim()) {
    return res.status(400).json({ success: false, error: 'Content cannot be empty' });
  }
  const authUser = getAuthUser(req);
  if (!authUser) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const newPost = store.addPost({ content, mediaUrl, mediaType, category }, authUser);
  res.json({ success: true, post: newPost });
});

app.post('/api/posts/:id/like', (req, res) => {
  const result = store.togglePostLike(req.params.id);
  if (!result) return res.status(404).json({ success: false, error: 'Post not found' });
  res.json({ success: true, ...result });
});

app.post('/api/posts/:id/comment', (req, res) => {
  const { content } = req.body;
  if (!content) return res.status(400).json({ success: false, error: 'Comment content is required' });
  const authUser = getAuthUser(req);
  if (!authUser) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const post = store.addComment(req.params.id, content, authUser);
  if (!post) return res.status(404).json({ success: false, error: 'Post not found' });
  res.json({ success: true, post });
});

// -------------------------------------------------------------
// 4. INSTANT MESSAGING & AI REAL-TIME TRANSLATION
// -------------------------------------------------------------
app.get('/api/conversations', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const conversations = store.getConversationsForUser(user.id);
  res.json({ success: true, conversations });
});

app.post('/api/conversations/direct', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId : '';
  if (!targetUserId) return res.status(400).json({ success: false, error: 'targetUserId is required' });
  const perm = store.canSendDirectMessageBetween(user.id, targetUserId);
  if (!perm.ok) return res.status(403).json({ success: false, error: perm.error || 'Cannot start conversation with this user.' });
  try {
    let conv: any;
    await store.mutate(async () => { conv = store.getOrCreateDirectConversation(user.id, targetUserId); });
    if (!conv) return res.status(404).json({ success: false, error: 'Target user not found' });
    // Notify target user in real time so new direct threads arrive immediately without opening Chat first
    wsBroadcastConversationEvent(conv.id, { type: 'conversation_created', conversation: conv });
    // return masked view consistent with list
    const convs = store.getConversationsForUser(user.id);
    const masked = convs.find(c => c.id === conv.id) || conv;
    res.json({ success: true, conversation: masked, conversations: convs });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to create conversation' });
  }
});

app.post('/api/conversations/group', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds.filter((x:any)=>typeof x==='string') : [];
  const avatar = typeof req.body?.avatar === 'string' ? req.body.avatar : undefined;
  try {
    let conv: any;
    await store.mutate(async () => {
      conv = store.createGroupConversation(user.id, name || 'New Group', memberIds, avatar);
      if (conv) {
        for (const uid of (conv.participantIds || [])) {
          if (uid === user.id) continue;
          emitNotification(uid, { type: 'group_invite', title: 'Group invitation', body: `${user.displayName} added you to group "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        store.persist();
      }
    });
    if (!conv) return res.status(400).json({ success: false, error: 'Failed to create group' });
    wsBroadcastConversationEvent(conv.id, { type: 'conversation_created', conversation: conv });
    res.json({ success: true, conversation: conv, conversations: store.getConversationsForUser(user.id) });
  } catch (e:any) {
    res.status(400).json({ success: false, error: e?.message || 'Failed to create group' });
  }
});

app.post('/api/conversations/:id/members', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  const addIds = Array.isArray(req.body?.addIds) ? req.body.addIds.filter((x:any)=>typeof x==='string') : [];
  const removeIds = Array.isArray(req.body?.removeIds) ? req.body.removeIds.filter((x:any)=>typeof x==='string') : [];
  try {
    let conv: any;
    await store.mutate(async () => {
      const before = store.conversations.find(c => c.id === id);
      const beforeSet = new Set<string>((before?.participantIds || []) as string[]);
      conv = store.updateGroupMembers(user.id, id, addIds, removeIds);
      if (conv) {
        const afterSet = new Set<string>((conv.participantIds || []) as string[]);
        const joined = Array.from(afterSet).filter(x => !beforeSet.has(x));
        const left = Array.from(beforeSet).filter(x => !afterSet.has(x));
        for (const uid of joined) {
          if (uid === user.id) continue;
          emitNotification(uid, { type: 'group_member_joined', title: 'Added to group', body: `${user.displayName} added you to "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        for (const uid of left) {
          if (uid === user.id) continue;
          emitNotification(uid, { type: 'group_member_left', title: 'Removed from group', body: `You were removed from "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        // notify remaining members about joins/leaves (aggregate, excluding direct targets/self)
        for (const uid of Array.from(afterSet)) {
          if (uid === user.id) continue;
          const joinedNames = joined.filter(x => x !== uid).map(x => store.users.find(u => u.id === x)?.displayName || x);
          const leftNames = left.filter(x => x !== uid && x !== user.id).map(x => store.users.find(u => u.id === x)?.displayName || x);
          if (joinedNames.length) emitNotification(uid, { type: 'group_member_joined', title: 'Group members joined', body: `${joinedNames.join(', ')} joined "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
          if (leftNames.length) emitNotification(uid, { type: 'group_member_left', title: 'Group members left', body: `${leftNames.join(', ')} left "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        store.persist();
      }
    });
    wsBroadcastConversationEvent(id, { type: 'conversation_updated', conversation: conv });
    res.json({ success: true, conversation: conv });
  } catch (e:any) {
    const msg = e?.message || 'Failed';
    res.status(msg === 'Forbidden' ? 403 : 400).json({ success: false, error: msg });
  }
});

app.post('/api/conversations/:id/transfer-owner', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  const newOwnerId = typeof req.body?.newOwnerId === 'string' ? req.body.newOwnerId : '';
  try {
    let conv: any;
    await store.mutate(async () => {
      conv = store.transferGroupOwner(user.id, id, newOwnerId);
      store.addAudit(user.id,'group_owner_transferred',`${id}:${newOwnerId}`,req.ip);
      if (conv) {
        const target = store.users.find(u=>u.id===newOwnerId);
        for (const uid of (conv.participantIds||[])) {
          if (uid === user.id) continue;
          emitNotification(uid, { type: 'group_owner_transferred', title: 'Group owner transferred', body: `${user.displayName} transferred ownership of "${conv.name}" to ${target?.displayName || newOwnerId}.`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id, targetUserId: newOwnerId });
        }
        store.persist();
      }
    });
    wsBroadcastConversationEvent(id, { type: 'conversation_updated', conversation: conv });
    res.json({ success: true, conversation: conv });
  } catch (e:any) {
    const msg = e?.message || 'Failed';
    res.status(msg === 'Forbidden' ? 403 : msg === 'Group not found' ? 404 : 400).json({ success: false, error: msg });
  }
});

app.post('/api/conversations/:id/leave', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  try {
    let conv: any;
    const recipients: string[] = [];
    await store.mutate(async () => {
      const before = store.conversations.find(c => c.id === id);
      recipients.push(...((before?.participantIds || []).filter((uid:string)=>uid!==user.id)));
      conv = store.leaveGroup(user.id, id);
      if (conv) {
        for (const uid of recipients) {
          emitNotification(uid, { type: 'group_member_left', title: 'Member left group', body: `${user.displayName} left "${conv.name}".`, actorId: user.id, actorName: user.displayName, actorAvatar: user.avatar, conversationId: conv.id });
        }
        store.persist();
      }
    });
    wsBroadcastConversationEvent(id, { type: 'conversation_updated', conversation: conv, leftUserId: user.id });
    res.json({ success: true, conversation: conv });
  } catch (e:any) {
    const msg = e?.message || 'Failed';
    res.status(msg === 'Group not found' ? 404 : 400).json({ success: false, error: msg });
  }
});

app.get('/api/conversations/:id', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const conv = store.conversations.find(c => c.id === req.params.id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  if (!store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  // 群成员列表不出现对查看者隐藏的夫妻固定账号。
  const visibleParticipantIds = (conv.participantIds || []).filter(id => id === user.id || !store.isHiddenFromViewer(user.id, id));
  const members = visibleParticipantIds.map(id => {
    const u = store.users.find(x => x.id === id);
    if (!u || store.getAccountStatus(u) === 'deleted') return { id, username: id, displayName: id, avatar: '', isOnline: false };
    const v = (store.getPublicProfileView(user.id, id) as any);
    const base = (v && !v.restricted && v.user) ? v.user : null;
    const pres = (store as any).getMaskedPresenceForViewer ? (store as any).getMaskedPresenceForViewer(user.id, id) : { isOnline: false, lastActiveAt: undefined };
    return {
      id: u.id, earthId: (u as any).earthId, username: u.username, displayName: u.displayName, avatar: u.avatar,
      isOnline: base ? !!base.isOnline : !!pres.isOnline,
      lastActiveAt: base ? base.lastActiveAt : pres.lastActiveAt,
      verified: !!u.verified,
      bio: base ? base.bio : undefined,
    };
  });
  res.json({ success: true, conversation: { ...conv, participantIds: visibleParticipantIds, members } });
});

app.get('/api/conversations/:id/messages', (req, res) => {
  const id = req.params.id;
  const user = requireSessionUser(req, res);
  if (!user) return;
  const conv = store.conversations.find(c => c.id === id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  if (!store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  const before = typeof req.query.before === 'string' ? req.query.before : undefined;
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  const all = store.messages
    .filter(m => m.conversationId === id && !(m.deletedFor||[]).includes(user.id) && !store.isHiddenFromViewer(user.id, m.senderId))
    .sort((a,b)=> new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  let slice: any[] = [];
  let hasMore = false;
  if (before) {
    const idx = all.findIndex(m => m.id === before);
    const end = idx >= 0 ? idx : all.length;
    const start = Math.max(0, end - limit);
    slice = all.slice(start, end);
    hasMore = start > 0;
  } else {
    const start = Math.max(0, all.length - limit);
    slice = all.slice(start);
    hasMore = start > 0;
  }
  // mark delivered for messages from others (persist best-effort)
  try {
    store.mutate(async () => {
      let changed = false;
      for (const m of slice) {
        if (m.senderId === user.id) continue;
        if (!(m.deliveredTo||[]).includes(user.id)) { m.deliveredTo = [...(m.deliveredTo||[]), user.id]; if (m.status === 'sent') m.status = 'delivered'; changed = true; }
      }
      if (changed) store.persist();
    }).catch(()=>{});
  } catch {}
  res.json({ success: true, messages: slice, hasMore });
});

app.post('/api/conversations/:id/messages', async (req, res) => {
  const { content, targetLanguage, dialectProfile, register, autoTranslate, attachments, replyToId, clientMsgId } = req.body || {};
  const id = req.params.id;
  const authUser = requireSessionUser(req, res);
  if (!authUser) return;
  const conv = store.conversations.find(c => c.id === id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  if (!store.canAccessConversation(authUser.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  // block/privacy checks for direct
  if (conv.type === 'direct') {
    const otherId = (conv.participantIds||[]).find((pid:string)=>pid!==authUser.id);
    if (otherId) {
      const perm = store.canSendDirectMessageBetween(authUser.id, otherId);
      if (!perm.ok) return res.status(403).json({ success: false, error: perm.error || 'Messaging blocked.' });
    }
  }
  const text = typeof content === 'string' ? content.trim() : '';
  const atts = Array.isArray(attachments) ? attachments : undefined;
  if (!text && !(atts && atts.length)) return res.status(400).json({ success: false, error: 'Message cannot be empty' });

  let translatedContent: string | undefined;
  let translatedTo: string | undefined;
  let trMeta: {
    originalLanguage?: string;
    translatedPhonetic?: string;
    translatedStandard?: string;
    translatedDialectNote?: string;
    detectedDialect?: string;
    translationError?: string;
  } = {};
  if (autoTranslate && targetLanguage && text) {
    try {
      const recentContext = store.messages
        .filter(m => m.conversationId === id && !m.recalled && m.content)
        .slice(-4)
        .map(m => ({ sender: m.senderName, text: m.content }));
      const tr = await translateStructured({
        text,
        targetLang: String(targetLanguage),
        dialectProfile: typeof dialectProfile === 'string' && dialectProfile ? dialectProfile : String(targetLanguage),
        register: normalizeRegister(register),
        contextMessages: recentContext,
      });
      if (tr.success && tr.translation) {
        translatedContent = tr.translation;
        translatedTo = String(targetLanguage);
        trMeta = {
          originalLanguage: tr.detectedSourceLang || undefined,
          translatedPhonetic: tr.phonetic || undefined,
          translatedStandard: tr.standardEquivalent || undefined,
          translatedDialectNote: [tr.dialectVariant, tr.nuanceNote].filter(Boolean).join(' · ') || undefined,
          detectedDialect: tr.detectedDialect || undefined,
        };
      } else {
        trMeta.translationError = tr.error || '翻译暂不可用，请重试。';
      }
    } catch (err: any) {
      console.warn('HTTP chat translation error:', err);
      trMeta.translationError = err?.message || '翻译暂不可用，请重试。';
    }
  }

  try {
    let msg: any;
    let senderMarkedNotifs = 0;
    const cmid = typeof clientMsgId === 'string' && clientMsgId ? clientMsgId : undefined;
    await store.mutate(async () => {
      msg = store.sendMessage(id, text, authUser, translatedContent, translatedTo, { attachments: atts, replyToId: typeof replyToId === 'string' ? replyToId : undefined, clientMsgId: cmid });
      if (trMeta.originalLanguage || trMeta.translatedPhonetic || trMeta.translatedStandard || trMeta.translatedDialectNote || trMeta.detectedDialect || trMeta.translationError) {
        msg = store.updateMessageTranslation(id, msg.id, trMeta) || msg;
      }
      senderMarkedNotifs = store.markConversationNotificationsRead(authUser.id, id);
      const convNow = store.conversations.find(c => c.id === id);
      const preview = (text || (atts?.length ? '[attachment]' : '')).slice(0, 80);
      const notifyTargets = (convNow?.type === 'global_channel' || convNow?.type === 'country_room')
        ? getOnlineWsUserIds()
        : (convNow?.participantIds || []);
      for (const uid of notifyTargets) {
        if (uid === authUser.id) continue;
        if (store.isBlockedEither(uid, authUser.id)) continue;
        if (isUserViewingConversation(uid, id)) continue;
        emitNotification(uid, { type: 'message_new', title: convNow?.name || authUser.displayName, body: `${authUser.displayName}: ${preview}`, actorId: authUser.id, actorName: authUser.displayName, actorAvatar: authUser.avatar, conversationId: id, data: { messageId: msg.id } });
      }
      store.persist();
    });
    if (senderMarkedNotifs > 0) {
      try { wsBroadcastToUser(authUser.id, { type: 'notification_sync', unreadCount: store.getUnreadNotificationCount(authUser.id), conversationId: id }); } catch {}
    }
    wsBroadcastConversationEvent(id, { type: 'message', conversationId: id, conversationName: conv.name, conversationType: conv.type, message: msg, clientMsgId });
    res.json({ success: true, message: msg, conversation: store.conversations.find(c => c.id === id) });
  } catch (e:any) {
    res.status(500).json({ success: false, error: e?.message || 'Failed to send message' });
  }
});

app.post('/api/conversations/:id/read', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  const conv = store.conversations.find(c => c.id === id);
  if (!conv || !store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  const allowReceipt = store.shouldSendReadReceipt(user.id);
  let markedNotifs = 0;
  await store.mutate(async () => {
    const r = store.markConversationRead(id, user.id, { allowReadReceipt: allowReceipt });
    markedNotifs = r?.markedNotifs || 0;
  });
  const unreadNotifCount = store.getUnreadNotificationCount(user.id);
  if (markedNotifs > 0) {
    try { wsBroadcastToUser(user.id, { type: 'notification_sync', unreadCount: unreadNotifCount, conversationId: id }); } catch {}
  }
  const readEvt = { type: 'read', conversationId: id, userId: user.id, readAt: new Date().toISOString() };
  if (allowReceipt) {
    wsBroadcastConversationEvent(id, readEvt);
  } else {
    try { wsBroadcastToUser(user.id, { ...readEvt, selfOnly: true }); } catch {}
  }
  res.json({ success: true, readReceiptSent: allowReceipt, unreadNotificationCount: unreadNotifCount, markedNotifs });
});

app.post('/api/conversations/:id/messages/:messageId/translate', async (req, res) => {
  const authUser = requireSessionUser(req, res);
  if (!authUser) return;
  const id = req.params.id;
  const messageId = req.params.messageId;
  const conv = store.conversations.find(c => c.id === id);
  if (!conv) return res.status(404).json({ success: false, error: 'Conversation not found' });
  if (!store.canAccessConversation(authUser.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  const targetMsg = store.messages.find(m => m.id === messageId && m.conversationId === id);
  if (!targetMsg || targetMsg.recalled || !targetMsg.content?.trim()) {
    return res.status(404).json({ success: false, error: 'Message text not found' });
  }
  const { targetLanguage = 'English', dialectProfile, register } = req.body || {};
  const idx = store.messages.findIndex(m => m.id === messageId);
  const contextMessages = store.messages
    .slice(Math.max(0, idx - 4), Math.max(0, idx))
    .filter(m => m.conversationId === id && !m.recalled && m.content)
    .map(m => ({ sender: m.senderName, text: m.content }));
  const tr = await translateStructured({
    text: targetMsg.content,
    targetLang: String(targetLanguage),
    dialectProfile: typeof dialectProfile === 'string' && dialectProfile ? dialectProfile : String(targetLanguage),
    register: normalizeRegister(register),
    contextMessages,
  });
  if (!tr.success || !tr.translation) {
    await store.mutate(async () => {
      store.updateMessageTranslation(id, messageId, { translationError: tr.error || '翻译服务暂不可用' });
      store.persist();
    });
    return res.status(tr.code === 'unconfigured' ? 503 : 502).json({
      success: false,
      code: tr.code || 'upstream_error',
      error: tr.error || '翻译服务暂不可用，请稍后重试。',
    });
  }
  let updated: any = null;
  await store.mutate(async () => {
    updated = store.updateMessageTranslation(id, messageId, {
      translatedContent: tr.translation,
      translatedTo: String(targetLanguage),
      originalLanguage: tr.detectedSourceLang || undefined,
      translatedPhonetic: tr.phonetic || undefined,
      translatedStandard: tr.standardEquivalent || undefined,
      translatedDialectNote: [tr.dialectVariant, tr.nuanceNote].filter(Boolean).join(' · ') || undefined,
      detectedDialect: tr.detectedDialect || undefined,
      translationError: undefined,
    });
    store.persist();
  });
  if (updated) {
    wsBroadcastConversationEvent(id, { type: 'message_translated', conversationId: id, messageId, message: updated });
  }
  res.json({ success: true, message: updated, meta: tr });
});

app.post('/api/conversations/:id/messages/:messageId/recall', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { id, messageId } = req.params as any;
  try {
    let msg: any;
    await store.mutate(async () => { msg = store.recallMessage(user.id, id, messageId); });
    wsBroadcastConversationEvent(id, { type: 'message_recalled', conversationId: id, message: msg });
    res.json({ success: true, message: msg });
  } catch (e:any) {
    const m = e?.message || 'Failed'; res.status(m==='Forbidden'?403:m==='Message not found'?404:400).json({ success:false, error:m });
  }
});

app.post('/api/conversations/:id/messages/:messageId/delete', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { id, messageId } = req.params as any;
  try {
    let msg: any;
    await store.mutate(async () => { msg = store.deleteMessageForUser(user.id, id, messageId); });
    res.json({ success: true, message: msg });
  } catch (e:any) {
    const m = e?.message || 'Failed'; res.status(m==='Forbidden'?403:m==='Message not found'?404:400).json({ success:false, error:m });
  }
});

app.post('/api/conversations/:id/messages/:messageId/react', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { id, messageId } = req.params as any;
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji : '';
  try {
    let msg: any;
    await store.mutate(async () => { msg = store.toggleMessageReaction(user.id, id, messageId, emoji); });
    wsBroadcastConversationEvent(id, { type: 'message_reaction', conversationId: id, messageId: msg.id, reactions: msg.reactions || {}, userId: user.id, emoji });
    res.json({ success: true, message: msg, reactions: msg.reactions || {} });
  } catch (e:any) {
    const m = e?.message || 'Failed';
    res.status(m === 'Forbidden' ? 403 : m === 'Message not found' ? 404 : 400).json({ success: false, error: m });
  }
});

app.post('/api/conversations/:id/clear', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  try {
    let result: any;
    await store.mutate(async () => { result = store.clearConversationForUser(user.id, id); store.persist(); });
    // keep own devices in sync
    try { wsBroadcastToUser(user.id, { type: 'conversation_cleared', conversationId: id, forUserId: user.id, cleared: result?.cleared || 0 }); } catch {}
    res.json({ success: true, conversationId: id, ...result });
  } catch (e:any) {
    const m = e?.message || 'Failed';
    res.status(m==='Forbidden'?403:400).json({ success: false, error: m });
  }
});

app.get('/api/conversations/:id/search', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const id = req.params.id;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const senderId = typeof req.query.senderId === 'string' ? req.query.senderId.trim() : '';
  const conv = store.conversations.find(c => c.id === id);
  if (!conv || !store.canAccessConversation(user.id, conv)) return res.status(403).json({ success: false, error: 'Forbidden' });
  if (!q && !senderId) return res.json({ success: true, messages: [] });
  const msgs = store.messages
    .filter(m => m.conversationId === id && !(m.deletedFor||[]).includes(user.id) && !m.recalled && !store.isHiddenFromViewer(user.id, m.senderId))
    .filter(m => !q || (m.content || '').toLowerCase().includes(q) || (m.attachments || []).some((a: any) => String(a?.name || '').toLowerCase().includes(q)))
    .filter(m => !senderId || m.senderId === senderId)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, 80);
  res.json({ success: true, messages: msgs });
});

app.get('/api/messenger/messages/search', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const conversationId = typeof req.query.conversationId === 'string' ? req.query.conversationId.trim() : '';
  const senderId = typeof req.query.senderId === 'string' ? req.query.senderId.trim() : '';
  const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
  if (!q && !senderId && !conversationId) return res.json({ success: true, messages: [] });
  const accessible = store.getConversationsForUser(user.id);
  const convMap = new Map(accessible.map(c => [c.id, c]));
  if (conversationId && !convMap.has(conversationId)) return res.status(403).json({ success: false, error: 'Forbidden' });
  const scopeIds = conversationId ? new Set([conversationId]) : new Set(accessible.map(c => c.id));
  const messages = store.messages
    .filter(m => scopeIds.has(m.conversationId) && !(m.deletedFor || []).includes(user.id) && !m.recalled && !store.isHiddenFromViewer(user.id, m.senderId))
    .filter(m => !senderId || m.senderId === senderId)
    .filter(m => !q || (m.content || '').toLowerCase().includes(q) || (m.attachments || []).some((a: any) => String(a?.name || '').toLowerCase().includes(q)))
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, limit)
    .map(m => {
      const c = convMap.get(m.conversationId);
      return { ...m, conversationName: c?.name || '', conversationType: c?.type || '', conversationAvatar: c?.otherUser?.avatar || c?.avatar || '' };
    });
  res.json({ success: true, messages });
});

// -------------------------------------------------------------
// 5. CREATOR HUB & VIDEOS
// -------------------------------------------------------------
app.get('/api/articles', (req, res) => {
  res.json({ success: true, articles: store.articles });
});

app.post('/api/articles', (req, res) => {
  const { title, summary, content, coverUrl, category } = req.body;
  if (!title || !content) {
    return res.status(400).json({ success: false, error: 'Title and content are required' });
  }
  const author = getAuthUser(req);
  if (!author) {
    return res.status(401).json({ success: false, error: 'Authentication required.' });
  }
  const article: any = {
    id: `art_${Date.now()}`,
    authorId: author.id,
    author: {
      displayName: author.displayName,
      username: author.username,
      avatar: author.avatar,
      countryCode: author.location?.countryCode || 'UN'
    },
    title,
    summary: summary || title,
    content,
    coverUrl: coverUrl || '/earth-one-cover.jpg',
    category: category || 'General',
    readTime: `${Math.max(1, Math.round(content.length / 400))} min read`,
    clapsCount: 1,
    clapped: false,
    tipsTotal: 0,
    createdAt: new Date().toISOString()
  };
  store.articles.unshift(article);
  store.saveToDisk();
  res.json({ success: true, article });
});

app.post('/api/articles/:id/tip', (req, res) => {
  const article = store.articles.find(a => a.id === req.params.id);
  if (!article) return res.status(404).json({ success: false, error: 'Article not found' });
  const amount = req.body.amount || 10;
  article.tipsTotal += amount;
  res.json({ success: true, tipsTotal: article.tipsTotal });
});

app.get('/api/videos', (req, res) => {
  // 2026-12-11 视频下线：视频中心已停用，代码保留。
  res.status(410).json({ success: false, error: '本站已没有视频功能。' });
});

// -------------------------------------------------------------
// 6. COMMUNITIES & GAME ROOMS
// -------------------------------------------------------------
app.get('/api/communities', (req, res) => {
  res.json({ success: true, communities: store.communities });
});

app.post('/api/communities/:id/join', (req, res) => {
  const comm = store.communities.find(c => c.id === req.params.id);
  if (!comm) return res.status(404).json({ success: false, error: 'Community not found' });
  comm.isJoined = !comm.isJoined;
  comm.membersCount += comm.isJoined ? 1 : -1;
  res.json({ success: true, isJoined: comm.isJoined, membersCount: comm.membersCount });
});

app.get('/api/games/rooms', (req, res) => {
  res.json({ success: true, rooms: store.gameRooms });
});

// -------------------------------------------------------------
// 7. EARTH ONE UNIFIED AI GATEWAY & MULTI-MODEL DISPATCH
// -------------------------------------------------------------
app.use('/api/admin/ai', createOneAiAdminRouter(getSessionUser));
registerAiSessionResolver((req) => {
  const user = getSessionUser(req) as any;
  if (!user?.id) return null;
  return { id: String(user.id), email: String(user.email || ''), role: String(user.role || 'user') };
});
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: 'ready' });
});
app.use('/api/ai', createAiCoreRouter());
app.use(createOneSearchRouter({ getSessionUser, isBossUser }));
app.get('/api/environment/weather', handleEnvironmentWeatherRoute);
app.get('/api/environment/weather/search', handleWeatherSearchRoute);
app.get('/api/weather/search', handleWeatherSearchRoute);
app.get('/api/fonts/reader.css', handleReaderFontsCssRoute);
app.get('/api/fonts/asset', handleReaderFontAssetRoute);
app.use(
  '/api/one-ai/agent',
  createOneAiAgentRouter({
    getSessionUser,
    store,
    crawlOpenBooks,
    searchWebProviders,
    fetchAndExtract,
    wsBroadcastConversationEvent,
    wsBroadcastToUser,
    isUserViewingConversation,
    emitNotification,
  })
);

// 里程碑③ 任务持久化：任务进度查询 / 确认门裁决 / 取消（随 ONE_AI_TEXT_TOOLS 走，
// 任务数据只由自主执行引擎产生；归属校验与记忆 owner 口径一致，不匹配一律 404 不泄露）
function resolveAgentTaskForRequest(req: express.Request, taskIdRaw: unknown) {
  const taskId = sanitizeClientTaskId(taskIdRaw);
  if (!taskId) return null;
  const task = getAgentTask(taskId);
  if (!task || task.module !== 'agent_core') return null;
  const authUser = getAuthUser(req);
  const profileKeyRaw =
    (typeof req.query?.profileKey === 'string' ? req.query.profileKey : '') ||
    (typeof (req.body as any)?.profileKey === 'string' ? (req.body as any).profileKey : '');
  const requesterId = resolveAiMemoryOwnerId(authUser?.id, profileKeyRaw || undefined, extractMemoryToken(req));
  if (task.userId !== requesterId) return null;
  return task;
}

app.get(['/api/ai/agent/task/:id', '/api/one-ai/agent/task/:id'], (req, res) => {
  const task = resolveAgentTaskForRequest(req, req.params.id);
  if (!task) return res.status(404).json({ success: false, error: '任务不存在。' });
  return res.json({ success: true, task: toTaskProgressView(task) });
});

app.post(['/api/ai/agent/task/:id/confirm', '/api/one-ai/agent/task/:id/confirm'], (req, res) => {
  const task = resolveAgentTaskForRequest(req, req.params.id);
  if (!task) return res.status(404).json({ success: false, error: '任务不存在。' });
  const confirmToken = typeof req.body?.confirmToken === 'string' ? req.body.confirmToken.trim() : '';
  const decision = req.body?.decision === 'cancel' ? 'cancel' : 'confirm';
  if (!confirmToken) return res.status(400).json({ success: false, error: 'confirmToken is required' });
  if (task.status !== 'waiting_confirm') {
    return res.status(409).json({ success: false, error: '该任务当前不在等待确认状态。', taskStatus: task.status });
  }
  const pending = oneAiDb.getPendingConfirmationForSession(task.taskId);
  if (!pending || pending.confirmToken !== confirmToken || pending.userId !== task.userId) {
    return res.status(404).json({ success: false, error: '确认请求不存在或无权限。' });
  }
  if (pending.status !== 'pending') {
    return res.status(409).json({ success: false, error: '该确认请求已处理。' });
  }
  if (Date.now() > new Date(pending.expiresAt).getTime()) {
    oneAiDb.resolvePendingConfirmation(confirmToken, 'expired');
    transitionAgentTask(task.taskId, 'paused', { lastError: 'confirm_expired' });
    return res.status(410).json({ success: false, error: '确认请求已过期，请重新发起指令。', taskStatus: 'paused' });
  }
  if (decision === 'cancel') {
    oneAiDb.resolvePendingConfirmation(confirmToken, 'cancelled');
    const reply = '好的，这一步已经按你的决定取消了，没有向外发送任何内容。';
    transitionAgentTask(task.taskId, 'cancelled', {
      result: { reply, stoppedReason: 'cancelled' },
    });
    return res.json({ success: true, cancelled: true, taskId: task.taskId, taskStatus: 'cancelled', reply });
  }
  oneAiDb.resolvePendingConfirmation(confirmToken, 'confirmed');
  transitionAgentTask(task.taskId, 'running');
  return res.json({
    success: true,
    confirmed: true,
    taskId: task.taskId,
    taskStatus: 'running',
    resume: true,
    reply: '已确认，正在接着执行。',
  });
});

app.post(['/api/ai/agent/task/:id/cancel', '/api/one-ai/agent/task/:id/cancel'], (req, res) => {
  const task = resolveAgentTaskForRequest(req, req.params.id);
  if (!task) return res.status(404).json({ success: false, error: '任务不存在。' });
  if (task.status === 'completed' || task.status === 'cancelled') {
    return res.json({ success: true, taskId: task.taskId, taskStatus: task.status });
  }
  const pending = oneAiDb.getPendingConfirmationForSession(task.taskId);
  if (pending && pending.status === 'pending') {
    oneAiDb.resolvePendingConfirmation(pending.confirmToken, 'cancelled');
  }
  transitionAgentTask(task.taskId, 'cancelled', {
    result: { reply: '这个任务已经取消了，没有再执行。', stoppedReason: 'cancelled' },
  });
  // 伙伴 Agent 后台脱钩：用户主动取消必须真停后台任务（请求断开不算取消）
  cancelPartnerTask(task.taskId);
  return res.json({ success: true, taskId: task.taskId, taskStatus: 'cancelled' });
});

// 伙伴 Agent 主动汇报拉取/确认（2026-12-01）：后台任务跑完且用户当时不在
// 界面上时，汇报先落盘；AI 中心打开时拉取未投递消息呈现，呈现后 ack 标记
// 已投递（每条只呈现一次，不造成双回复）。归属口径与任务接口一致。
function resolveProactiveRequesterId(req: express.Request): string {
  const authUser = getAuthUser(req);
  const profileKeyRaw =
    (typeof req.query?.profileKey === 'string' ? req.query.profileKey : '') ||
    (typeof (req.body as any)?.profileKey === 'string' ? (req.body as any).profileKey : '');
  return resolveAiMemoryOwnerId(authUser?.id, profileKeyRaw || undefined, extractMemoryToken(req));
}

app.get(['/api/ai/proactive', '/api/one-ai/proactive'], (req, res) => {
  const requesterId = resolveProactiveRequesterId(req);
  const messages = oneAiDb.listUndeliveredProactiveMessages(requesterId, 20);
  return res.json({ success: true, messages });
});

app.post(['/api/ai/proactive/ack', '/api/one-ai/proactive/ack'], (req, res) => {
  const requesterId = resolveProactiveRequesterId(req);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const delivered = oneAiDb.markProactiveMessagesDelivered(requesterId, ids);
  return res.json({ success: true, delivered });
});

app.get(['/api/ai/quota', '/api/one-ai/quota', '/api/one-ai/status'], (req, res) => {
  const sessionUser = getSessionUser(req);
  // 审查第 6 批⑥：查额度本身不计 RPM（只读用量，不消耗 60s 窗口）
  const quota = checkUserQuota(sessionUser, req.ip || 'unknown', { consumeRpm: false });
  res.json({
    success: true,
    tier: quota.userTier,
    isAdmin: isOneAiAdmin(sessionUser),
    canSelfDev: isSelfDevAllowed(sessionUser),
    hasLiveEngine: oneAiRouter.hasAnyUsableEngine() || aiGateway.hasLiveEngine(),
    requestsToday: quota.requestsToday,
    dailyRequestLimit: quota.dailyRequestLimit,
    tokensToday: quota.tokensToday,
    dailyTokenLimit: quota.dailyTokenLimit,
  });
});

// ONE AI CENTER 2.0 · Observability, Universal Tool Catalog & Runtime Health APIs
app.get(['/api/ai/tools/catalog', '/api/one-ai/tools/catalog'], (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const rawCategory = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const normalizedCategory = rawCategory === 'application' ? 'app' : rawCategory;
  const allowedCategories = new Set<ToolCategory>(['browser', 'container', 'research', 'file', 'system', 'app']);
  const category = allowedCategories.has(normalizedCategory as ToolCategory)
    ? (normalizedCategory as ToolCategory)
    : undefined;
  const onlyAvailable = req.query.onlyAvailable === '1' || req.query.onlyAvailable === 'true';
  const catalog = listUnifiedToolCatalog({
    category,
    onlyAvailable,
  });
  return res.json({
    success: true,
    total: catalog.length,
    availableCount: catalog.filter((t) => t.availability.available).length,
    tools: catalog,
  });
});

// 实时航班地图（2026-12-03 Boss 拍板「加上实时地图」）：前端小框轮询，复用 osirisTools
// 的 adsbQuery + 30s 缓存，只回真实广播数据；无参时定位到该用户最近一次航班查询。
app.get(['/api/ai/flights/live', '/api/one-ai/flights/live'], async (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  if (!isOneAiSwitchOn('ONE_AI_OSIRIS_TOOLS')) {
    return res.json({ success: true, ok: false, error: '航班功能未开启', flights: [], fetchedAt: new Date().toISOString() });
  }
  const callsign = typeof req.query.callsign === 'string' ? req.query.callsign : undefined;
  const airport = typeof req.query.airport === 'string' ? req.query.airport : undefined;
  const latRaw = Number(req.query.lat);
  const lonRaw = Number(req.query.lon);
  const radiusRaw = Number(req.query.radius);
  const hasCenter = Number.isFinite(latRaw) && Number.isFinite(lonRaw) && Math.abs(latRaw) <= 85 && Math.abs(lonRaw) <= 180;
  let args: { lat?: number; lon?: number; radiusNm?: number; callsign?: string; airport?: string } = {
    callsign,
    airport,
    lat: hasCenter ? latRaw : undefined,
    lon: hasCenter ? lonRaw : undefined,
    radiusNm: Number.isFinite(radiusRaw) ? radiusRaw : undefined,
  };
  if (!callsign && !airport && !hasCenter) {
    const last = getLastFlightQuery(String((sessionUser as any).id || ''));
    if (last) {
      args = { lat: last.lat, lon: last.lon, radiusNm: last.radiusNm, callsign: last.callsign, airport: last.airport };
    }
  }
  const data = await liveFlights(args);
  return res.json({ success: true, ...data });
});

// OSIRIS 第二批小框卡片：文字通道 agent_step 不带工具结果，前端凭此取最近一张卡
// （天气雷达/摄像头/卫星/冲突/到站/礼拜/快递/附近/机票；公开数据载荷，登录校验同上）
app.get(['/api/ai/osiris/card', '/api/one-ai/osiris/card'], (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const card = getLastOsirisCard(String((sessionUser as any).id || ''));
  return res.json({ success: true, ok: Boolean(card), card: card || null });
});

app.get(['/api/ai/traces', '/api/one-ai/traces'], (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const isAdmin = isOneAiAdmin(sessionUser);
  const limitRaw = Number(req.query.limit || 25);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 25;
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
  const scopedUserId = isAdmin ? (requestedUserId || undefined) : String(sessionUser.id);
  const traces = listExecutionTraces({ userId: scopedUserId, limit });
  return res.json({ success: true, count: traces.length, traces });
});

app.get(['/api/ai/traces/:traceId', '/api/one-ai/traces/:traceId'], (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const trace = getExecutionTrace(String(req.params.traceId || ''));
  if (!trace) {
    return res.status(404).json({ success: false, error: 'Trace not found' });
  }
  const isAdmin = isOneAiAdmin(sessionUser);
  if (!isAdmin && trace.userId !== String(sessionUser.id)) {
    return res.status(403).json({ success: false, error: 'Forbidden' });
  }
  return res.json({ success: true, trace });
});

app.get(['/api/ai/runtime/health', '/api/one-ai/runtime/health'], (req, res) => {
  const sessionUser = getSessionUser(req);
  if (!sessionUser) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  const toolHealth = checkToolHealth();
  return res.json({
    success: true,
    hasLiveEngine: oneAiRouter.hasAnyUsableEngine() || aiGateway.hasLiveEngine(),
    toolHealth,
    browserPool: getBrowserPoolMetrics(),
    commandRunner: getCommandRunnerMetrics(),
    toolMetrics: getAllToolMetrics(),
  });
});

app.get(['/api/ai/models', '/api/one-ai/models'], async (req, res) => {
  const sessionUser = getSessionUser(req);
  const hasLive = oneAiRouter.hasAnyUsableEngine() || aiGateway.hasLiveEngine();
  if (!isOneAiAdmin(sessionUser)) {
    return res.json({
      success: true,
      hasLiveEngine: hasLive,
      models: [
        {
          id: 'one-ai',
          name: 'ONE AI',
          provider: 'EARTH ONE',
          category: 'text',
          status: 'active',
          isDefault: true,
          isFree: true,
        },
      ],
    });
  }
  await aiGateway.detectLocalOllama();
  res.json({ success: true, hasLiveEngine: hasLive, models: aiGateway.getModels() });
});

app.get('/api/ai/ollama/roles', (req, res) => {
  if (!requireAdminMiddleware(getSessionUser, req, res)) return;
  res.json({ success: true, ...aiGateway.getOllamaRoleAssignment() });
});

app.post('/api/ai/ollama/roles', (req, res) => {
  const admin = requireAdminMiddleware(getSessionUser, req, res);
  if (!admin) return;
  const { chatModel, crawlerModel } = req.body || {};
  const updated = aiGateway.setOllamaRoles(chatModel, crawlerModel);
  oneAiDb.recordAdminAudit(admin.id, 'update_ollama_roles', 'ollama', { chatModel, crawlerModel });
  res.json({ success: true, ...updated });
});

app.post('/api/ai/custom-config', (req, res) => {
  const admin = requireAdminMiddleware(getSessionUser, req, res);
  if (!admin) return;
  const { apiKey, baseUrl, customModel } = req.body || {};
  aiGateway.registerCustomProvider(String(apiKey || ''), baseUrl ? String(baseUrl) : undefined, customModel ? String(customModel) : undefined);
  oneAiDb.recordAdminAudit(admin.id, 'update_legacy_custom_config', 'custom', {
    hasApiKey: Boolean(apiKey),
    baseUrl: baseUrl ? String(baseUrl) : undefined,
  });
  res.json({ success: true, hasLiveEngine: aiGateway.hasLiveEngine(), models: aiGateway.getModels() });
});

app.get('/api/ai/stats', (req, res) => {
  if (!requireAdminMiddleware(getSessionUser, req, res)) return;
  const models = aiGateway.getModels();
  const totalCalls = models.reduce((acc, m) => acc + m.totalCalls, 0);
  const totalTokens = models.reduce((acc, m) => acc + m.totalTokens, 0);
  res.json({ success: true, totalCalls, totalTokens, overview: oneAiDb.getOverviewMetrics(), models });
});

function resolveAiMemoryOwnerId(authUserId?: string, rawProfileKey?: string, memoryToken?: unknown): string {
  // 语义记忆（第二阶段）身份签发：开关开时匿名只认服务端签名令牌，自报 profileKey 不再能冒充；
  // 开关关时走旧逻辑（下方），行为与改动前一致。
  if (isSemanticMemoryEnabled()) {
    return resolveSemanticMemoryOwnerId({ authUserId, memoryToken });
  }
  if (authUserId && authUserId.trim()) return authUserId.trim();
  const cleanKey = typeof rawProfileKey === 'string'
    ? rawProfileKey.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
    : '';
  if (!cleanKey || cleanKey === 'default' || cleanKey === 'guest') return 'guest';
  return cleanKey.startsWith('anon_') ? cleanKey : `anon_${cleanKey}`;
}

/** 从请求提取记忆身份令牌（header 优先，其次 query/body 的 memoryToken） */
function extractMemoryToken(req: express.Request): string {
  const header = String(req.headers['x-memory-token'] || '').trim();
  if (header) return header.slice(0, 512);
  const q = typeof req.query?.memoryToken === 'string' ? req.query.memoryToken.trim() : '';
  if (q) return q.slice(0, 512);
  const b = typeof (req.body as any)?.memoryToken === 'string' ? String((req.body as any).memoryToken).trim() : '';
  return b.slice(0, 512);
}

// 语义记忆（第二阶段）身份签发：登录用户按会话 userId 签发；匿名用户由服务端分配新 anon id 后签发。
// 开关关时仍可签发（无害），但旧链路不校验；开关开后记忆读写只认此令牌（或登录会话）。
app.post('/api/ai/memory-identity', (req, res) => {
  const authUser = getAuthUser(req);
  // 匿名旧记忆迁移（2026-11-28 语义记忆开）：前端带上旧 profileKey 时，
  // 按旧口径规范化成 anon_<key> 作令牌 uid，旧记忆原地续用、不搬数据。
  // 认领信任级别与旧自报 profileKey 相同（key 为随机字符串）；认领后身份由签名令牌锁定。
  // 认领收紧（审查第 6 批①，问题 #36）：只认领足够长的随机 key（前端生成格式
  // eo_<时间36进制>_<8位随机> 约 19 位）；过短的自报 key 一律不认领、改为新分配
  // 匿名编号，防靠猜短 key 冒领他人记忆空间。已有前端 key 长度不受影响。
  const rawProfileKey = typeof (req.body as any)?.profileKey === 'string' ? String((req.body as any).profileKey) : '';
  const cleanKey = rawProfileKey.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const legacyAnonId =
    cleanKey && cleanKey.length >= 8 && cleanKey !== 'default' && cleanKey !== 'guest'
      ? cleanKey.startsWith('anon_')
        ? cleanKey
        : `anon_${cleanKey}`
      : '';
  const uid = authUser?.id?.trim()
    ? authUser.id.trim()
    : legacyAnonId || `anon_${randomBytes(9).toString('base64url').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}`;
  const memoryToken = issueMemoryIdentityToken(uid);
  res.json({ success: true, userId: uid, memoryToken, semanticMemoryEnabled: isSemanticMemoryEnabled() });
});

function resolveAiWorkspaceDir(authUserId?: string, rawProfileKey?: string): { dir: string; scope: string } | null {
  if (authUserId && authUserId.trim()) {
    const safeId = authUserId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    if (!safeId) return null;
    const scope = `user_${safeId}`;
    return { dir: path.resolve(process.cwd(), 'data', 'ai-files', scope), scope };
  }
  const cleanKey = typeof rawProfileKey === 'string'
    ? rawProfileKey.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56)
    : '';
  if (!cleanKey || cleanKey === 'default' || cleanKey === 'guest' || cleanKey.length < 8) {
    return null;
  }
  const scope = cleanKey.startsWith('anon_') ? cleanKey : `anon_${cleanKey}`;
  return { dir: path.resolve(process.cwd(), 'data', 'ai-files', scope), scope };
}

function resolveAiWorkspaceDirFromReq(req: express.Request): { dir: string; scope: string; profileKeyParam: string } | null {
  const authUser = getAuthUser(req);
  const rawKey =
    (typeof req.query.profileKey === 'string' && req.query.profileKey) ||
    (typeof req.body?.profileKey === 'string' && req.body.profileKey) ||
    (typeof req.headers['x-ai-profile-key'] === 'string' && req.headers['x-ai-profile-key']) ||
    '';
  const resolved = resolveAiWorkspaceDir(authUser?.id, rawKey);
  if (!resolved) return null;
  return { ...resolved, profileKeyParam: authUser?.id ? '' : rawKey.trim() };
}

interface WorkspaceBrowserIntent {
  openUrl?: string;
  openLabel?: string;
  searchQuery?: string;
}

function detectWorkspaceBrowserIntent(promptText: string): WorkspaceBrowserIntent {
  const text = String(promptText || '').trim();
  if (!text) return {};
  // 真浏览器守卫（2026-11-29 Boss 定版）：用户明确说「真浏览器/云端浏览器/你的浏览器」时，
  // 预路由绝不抢先开小浏览器——返回空意图，交给执行引擎走 vps_browser_act（云端真 Chromium）。
  // 没说真浏览器时行为与改动前一致（网址/打开 GitHub 照常开小浏览器给用户看）。
  if (/真浏览器|云端浏览器|你的浏览器|云端真浏览器|真\s*chromium|cloud\s*browser|real\s*browser/i.test(text)) {
    return {};
  }
  const explicitUrl = text.match(/https?:\/\/[^\s"'<>，。！？）)]+/i);
  if (explicitUrl) {
    const cleanUrl = explicitUrl[0].replace(/[.,;:!?]+$/, '');
    const safe = parseSafePublicUrlSync(cleanUrl);
    if (safe) return { openUrl: safe.toString(), openLabel: safe.hostname };
  }

  const wantsOpen = /(打开|访问|进入|浏览|看看|前往|open|browse|visit|go to|launch)/i.test(text);
  const siteShortcuts: Array<{ pattern: RegExp; url: string; label: string }> = [
    { pattern: /(维基百科|wikipedia)/i, url: 'https://zh.wikipedia.org', label: 'Wikipedia' },
    { pattern: /(github)/i, url: 'https://github.com', label: 'GitHub' },
    { pattern: /(百度|baidu)/i, url: 'https://www.baidu.com', label: '百度' },
    { pattern: /(知乎|zhihu)/i, url: 'https://www.zhihu.com', label: '知乎' },
    { pattern: /(必应|bing)/i, url: 'https://www.bing.com', label: 'Bing' },
    { pattern: /(b站|哔哩哔哩|bilibili)/i, url: 'https://www.bilibili.com', label: 'Bilibili' },
    { pattern: /(mdn)/i, url: 'https://developer.mozilla.org', label: 'MDN Web Docs' },
    { pattern: /(arxiv)/i, url: 'https://arxiv.org', label: 'arXiv' },
    { pattern: /(豆瓣|douban)/i, url: 'https://www.douban.com', label: '豆瓣' },
    { pattern: /(hacker\s*news|hn)/i, url: 'https://news.ycombinator.com', label: 'Hacker News' },
  ];

  // 谷歌不让嵌进小浏览器（对方安全限制，硬嵌只会空白）：说「打开谷歌/用谷歌搜某某」
  // 不打开谷歌首页等用户自己搜，直接走站内搜索，服务端真搜、结果在小浏览器里一条条出。
  if (/(谷歌|google)/i.test(text)) {
    const gq = text
      .replace(/(帮我|请|麻烦|用|在|去)?(谷歌|google)?(上|里面|里)?/gi, '')
      .replace(/(打开|搜一下|搜索|查一下|查一查|查|搜|看看|看一下|看)/g, '')
      .replace(/[，。！？、\s]+/g, ' ')
      .trim()
      .slice(0, 100);
    if (gq.length >= 1) return { searchQuery: gq };
    return { openUrl: 'https://www.google.com', openLabel: 'Google' };
  }

  if (wantsOpen) {
    for (const s of siteShortcuts) {
      if (s.pattern.test(text)) {
        return { openUrl: s.url, openLabel: s.label };
      }
    }
    const domainMatch = text.match(/\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|ai|cn|edu|gov|app|co|me)(?:\/[^\s"'<>，。]*)?)\b/i);
    if (domainMatch) {
      const safe = parseSafePublicUrlSync(`https://${domainMatch[1]}`);
      if (safe) return { openUrl: safe.toString(), openLabel: safe.hostname };
    }
  }

  // 看视频意图：直接打开 YouTube 搜索页，小浏览器会自动播最匹配的一个（不用用户再点选）
  if (/(视频|youtube|油管)/i.test(text) && /(看|找|搜|放|播|打开|想)/.test(text)) {
    const videoQuery = text
      .replace(/(帮我|请|麻烦|我想|我要|想|要|在|去)?(youtube|油管)?(上|里面|里)?/gi, '')
      .replace(/(里面|里|上)/g, '')
      .replace(/(找个|找一下|搜一下|搜索|打开|播放|放一下|放|看一下|看看|看|的视频|视频)/g, '')
      .replace(/[，。！？、\s]+/g, ' ')
      .trim()
      .slice(0, 80);
    const q = videoQuery.length >= 1 ? videoQuery : text.slice(0, 80);
    return {
      openUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      openLabel: 'YouTube',
    };
  }

  if (/(打开浏览器|小浏览器|上网搜|帮我搜|搜一下|查一下|查一查|最新新闻|帮我查)/.test(text)) {
    const cleanedQuery = text
      .replace(/(帮我|请|麻烦|用|在|打开)?(小浏览器|浏览器)?(上网|在线)?(搜一下|查一下|查一查|搜索|打开)/g, '')
      .trim()
      .slice(0, 100);
    if (cleanedQuery.length >= 2) {
      return { searchQuery: cleanedQuery };
    }
  }
  return {};
}

function extractAndSaveAiCreatedFile(
  rawText: string,
  workspaceDir: string | null,
  profileKeyParam: string
): { cleanedText: string; createdFile?: { name: string; downloadUrl: string; size: number } } {
  const match = rawText.match(/\[\[CREATE_FILE:([^\]]+)\]\]\s*([\s\S]*?)\s*\[\[\/CREATE_FILE\]\]/i);
  if (!match || !workspaceDir) {
    return { cleanedText: rawText.replace(/\[\[CREATE_FILE:[^\]]+\]\]|\[\[\/CREATE_FILE\]\]/gi, '') };
  }
  const requestedName = match[1].trim();
  const body = match[2].replace(/^```[a-zA-Z0-9_+-]*\n?/, '').replace(/\n?```$/, '').slice(0, 1024 * 1024);
  const cleanedText = rawText.replace(match[0], '').trim();
  const target = resolveConfinedFilePath(workspaceDir, requestedName, 'one-ai-note.md');
  if (!target) {
    return { cleanedText };
  }
  try {
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(target.resolvedPath, body, 'utf8');
    const stat = fs.statSync(target.resolvedPath);
    const qs = profileKeyParam ? `?profileKey=${encodeURIComponent(profileKeyParam)}` : '';
    return {
      cleanedText,
      createdFile: {
        name: target.safeName,
        downloadUrl: `/api/ai/files/${encodeURIComponent(target.safeName)}${qs}`,
        size: stat.size,
      },
    };
  } catch {
    return { cleanedText };
  }
}

export interface TextResearchProgress {
  stage: 'search' | 'results' | 'open' | 'read' | 'done';
  query?: string;
  url?: string;
  title?: string;
  results?: Array<{ title: string; url: string; snippet?: string }>;
}

// 文字聊天上网查资料：命中查/搜/链接/最新等意图或 research 模式时先真查，返回给模型的资料上下文（查不到返回空）
// onProgress 把「在搜什么 / 找到什么 / 打开哪个页面」实时推给前端，让小浏览器里能看见全过程
async function buildTextResearchContext(
  promptText: string,
  forceResearch = false,
  onProgress?: (p: TextResearchProgress) => void
): Promise<{ context: string; sources: Array<{ title: string; url: string }> }> {
  const empty = { context: '', sources: [] as Array<{ title: string; url: string }> };
  const browserIntent = detectWorkspaceBrowserIntent(promptText);
  const urlMatch = browserIntent.openUrl || promptText.match(/https?:\/\/[^\s"'<>，。]+/i)?.[0] || '';
  const wantsResearch =
    forceResearch ||
    Boolean(urlMatch) ||
    Boolean(browserIntent.searchQuery) ||
    // 2026-11-29 速度修复：「今天」收窄到事实类语境，避免「今天好累啊」这类闲聊
    // 也误触发上网搜索+抓页面（最长 14 秒竞速等待），拖慢纯对话首字。
    /(查一下|查一查|帮我查|搜一下|帮我搜|搜索|上网|打开浏览器|浏览器|最新|新闻|今天(几号|星期|天气|新闻|价格|多少钱|汇率|金价|油价|有什么)|现在.*(价格|多少钱|天气)|帮我找|找一下|看看这个链接|这个链接|在哪里打开|在哪打开|你查|查查|搜搜|调研|官网)/.test(promptText);
  if (!wantsResearch) return empty;
  try {
    const research = await Promise.race([
      (async () => {
        if (urlMatch) {
          const safeUrl = (await assertSafePublicUrl(urlMatch)).toString();
          onProgress?.({ stage: 'open', url: safeUrl });
          const doc = await fetchAndExtract(safeUrl);
          onProgress?.({ stage: 'read', url: doc.url, title: doc.title });
          return {
            results: [{ title: doc.title, url: doc.url, snippet: doc.description || '' }],
            pageText: String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400),
            pageTitle: doc.title,
          };
        }
        const searchQ = (browserIntent.searchQuery || promptText).slice(0, 120);
        onProgress?.({ stage: 'search', query: searchQ });
        const hits = await searchWebProviders(searchQ, 5, 'zh');
        const hitList = hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url, snippet: h.snippet }));
        if (hitList.length > 0) onProgress?.({ stage: 'results', query: searchQ, results: hitList });
        let pageText = '';
        let pageTitle = '';
        if (hits[0]?.url) {
          onProgress?.({ stage: 'open', url: hits[0].url, title: hits[0].title });
          try {
            const doc = await Promise.race([
              fetchAndExtract(hits[0].url),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
            ]);
            if (doc) {
              pageText = String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400);
              pageTitle = doc.title || hits[0].title;
              onProgress?.({ stage: 'read', url: doc.url, title: pageTitle });
            }
          } catch {}
        }
        return {
          results: hitList,
          pageText,
          pageTitle,
        };
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 14000)),
    ]);
    onProgress?.({ stage: 'done' });
    if (!research || (research.results.length === 0 && !research.pageText)) return empty;
    return {
      context: [
        '【你刚刚已经上网查过资料了，以下是查到的真实结果，请根据这些结果用自己的话回答，并自然地提到来源。不要说你打不开浏览器或不能上网——你刚刚已经查过了。】',
        ...research.results.map((r, i) => `${i + 1}. 《${r.title}》 ${r.url}${r.snippet ? ` — ${r.snippet}` : ''}`),
        research.pageText ? `页面正文摘录（《${research.pageTitle}》）：${research.pageText}` : '',
      ].filter(Boolean).join('\n'),
      sources: research.results.map((r) => ({ title: r.title, url: r.url })),
    };
  } catch {
    return empty;
  }
}

app.post('/api/ai/hub-stream', async (req, res) => {
  const authUser = getAuthUser(req);
  const subjectKey = resolveAiMemoryOwnerId(
    authUser?.id,
    typeof req.body?.profileKey === 'string' ? req.body.profileKey : undefined,
    extractMemoryToken(req),
  );
  return handleAIHubStream(req, res, store, {
    subjectKey,
    authUserId: authUser?.id ? String(authUser.id) : undefined,
    isBoss: Boolean((authUser as any)?.isBoss),
  });
});

app.get('/api/ai/image-health', async (_req, res) => {
  try {
    const health = await getGoogleImageEngineHealth();
    return res.json({ success: true, ...health });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: String(err?.message || 'image_health_error').slice(0, 180) });
  }
});

app.get('/api/ai/generated-images/:fileName', (req, res) => {
  const safePath = resolveSafeGeneratedImagePath(req.params.fileName || '');
  if (!safePath || !fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
    return res.status(404).json({ success: false, error: 'Image not found' });
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(safePath);
});

mountTokenRefineryRoutes(app, {
  verifyMutationOrigin,
  resolveMemoryOwner: (req) => {
    const authUser = getAuthUser(req);
    return resolveAiMemoryOwnerId(
      authUser?.id,
      typeof req.query?.profileKey === 'string' ? req.query.profileKey : undefined,
      extractMemoryToken(req),
    );
  },
});
mountSovereignCoreRoutes(app, { getAuthUser, verifyMutationOrigin });

app.post(['/api/ai/chat', '/api/one-ai/chat'], async (req, res) => {
  const {
    prompt,
    messages,
    history,
    attachments,
    modelId,
    model,
    mode = 'general',
    privacyMode,
    idempotencyKey,
    sessionId: requestedSessionId,
    channel: requestedChannel,
    profileKey: rawProfileKey,
    pageContext,
    apiKey,
    baseUrl,
    customModel,
    stream,
    maxTokens,
    taskId: rawTaskId,
  } = req.body || {};

  const sessionUser = getSessionUser(req);
  if (apiKey && isOneAiAdmin(sessionUser)) {
    aiGateway.registerCustomProvider(apiKey, baseUrl, customModel);
  }

  const resolvedModelId = apiKey && isOneAiAdmin(sessionUser)
    ? 'custom'
    : (modelId || model || aiGateway.getChatModelId());

  const cleanAttachments = Array.isArray(attachments)
    ? attachments
        .slice(0, 4)
        .filter(
          (a: any) =>
            a &&
            a.type === 'image_url' &&
            typeof a.imageUrl === 'string' &&
            /^(data:image\/(png|jpeg|jpg|webp|gif);base64,|https:\/\/)/i.test(a.imageUrl.trim()) &&
            a.imageUrl.length <= 6_000_000
        )
        .map((a: any) => ({ type: 'image_url' as const, imageUrl: a.imageUrl.trim() }))
    : [];

  // 用户发了图但全被过滤掉（太大/格式不对）：不能静默当没发图，更不能让 AI 说「你没发图片」
  const attachmentsAllDropped =
    Array.isArray(attachments) && attachments.length > 0 && cleanAttachments.length === 0;

  const rawPrompt = String(
    prompt || (Array.isArray(messages) && messages.length > 0 ? messages[messages.length - 1].content : '') || ''
  ).trim();
  if (!rawPrompt && cleanAttachments.length === 0) {
    return res.status(400).json({ success: false, error: 'Prompt or message content is required' });
  }
  const userPrompt = rawPrompt || '请分析这张图片的内容。';

  // 内部评测通道：Boss 后台评测经 loopback 调用，带进程内令牌时不查访客配额
  // （2026-11-28 全零事故：评测被算作 guest:127.0.0.1 吃满每日上限后整轮 429）。
  const internalEval = isInternalEvalHeader(req.headers['x-one-internal-eval']);
  const quota = internalEval
    ? {
        allowed: true,
        userTier: 'admin' as const,
        subjectKey: 'eval:internal',
        requestsToday: 0,
        dailyRequestLimit: 0,
        tokensToday: 0,
        dailyTokenLimit: 0,
      }
    : checkUserQuota(sessionUser, req.ip || 'unknown');
  if (!quota.allowed) {
    return res.status(429).json({ success: false, error: quota.reason || '这会儿有点忙，你再说一遍，我马上接着。' });
  }

  const cleanIdem = typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim().slice(0, 80) : undefined;
  const existingIdem = checkIdempotency(quota.subjectKey, cleanIdem);
  if (existingIdem) {
    if (existingIdem.inFlight) {
      return res.status(409).json({ success: false, error: '相同请求正在处理中，请稍候。' });
    }
    if (existingIdem.result) {
      if (stream === true) {
        res.status(200).setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.write(`${JSON.stringify({ delta: existingIdem.result.reply })}\n`);
        res.write(`${JSON.stringify({ done: true, tokens: existingIdem.result.tokens, model: 'ONE AI', intent: existingIdem.result.intent })}\n`);
        return res.end();
      }
      return res.json({
        success: true,
        reply: existingIdem.result.reply,
        message: { role: 'assistant', content: existingIdem.result.reply, timestamp: new Date().toISOString() },
        tokens: existingIdem.result.tokens,
        model: 'ONE AI',
        intent: existingIdem.result.intent,
      });
    }
  }

  const streamLock = acquireStreamLock(quota.subjectKey, quota.userTier);
  if (!streamLock.ok) {
    return res.status(429).json({ success: false, error: '已有正在进行的回复流，请等待当前回答完成。' });
  }

  // 2026-12-11 AI 聊天每日 200 来回（按用户消息轮次计，UTC 日；001/002 不限）。
  // 幂等重放不计新轮次（前面已回缓存结果）；流锁没拿到也不计；拿到锁才记一轮。
  const roundLimit = checkAiChatRoundLimit(sessionUser, quota.subjectKey, quota.userTier);
  if (!roundLimit.allowed) {
    streamLock.release();
    return res.status(429).json({ success: false, error: AI_CHAT_ROUNDS_EXCEEDED_MESSAGE });
  }
  recordAiChatRound(quota.subjectKey);

  // 流锁释放兜底（2026-11-29 流锁泄漏修复）：try 紧跟获取锁开启，保证 finally 必达；
  // 客户端断开时也释放（release 幂等）并停掉心跳、清掉 inFlight 幂等锁，避免真浏览器慢响应被代理掐断后重试撞 409。
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  const stopHeartbeat = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };
  res.on('close', () => {
    stopHeartbeat();
    streamLock.release();
  });
  try {

  // 速度修复（2026-11-29）：服务端计时（进 done 载荷 + 日志）
  const chatStartedAt = Date.now();
  let chatFirstDeltaAt = 0;
  let chatPath = 'unknown';

  const resolvedPrivacy: PrivacyMode | undefined =
    privacyMode === 'strict_zdr' || privacyMode === 'no_training' || privacyMode === 'standard'
      ? privacyMode
      : undefined;

  const authUser = getAuthUser(req);
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof rawProfileKey === 'string' ? rawProfileKey : undefined, extractMemoryToken(req));
  const channel: 'hub' | 'voice' | 'api' =
    requestedChannel === 'voice' || requestedChannel === 'api'
      ? requestedChannel
      : mode === 'voice-agent'
      ? 'voice'
      : 'hub';

  const conversationHistory = normalizeConversationHistory(history);
  const requestedMaxTokens =
    typeof maxTokens === 'number' && maxTokens > 0
      ? Math.min(8192, Math.max(64, Math.floor(maxTokens)))
      : undefined;

  const formattedPageContext = pageContext
    ? formatPageContextForModel(withAuthPageContext(pageContext as LivePageContextSummary | string, authUser as any) as LivePageContextSummary | string)
    : undefined;

  // 文字聊天查资料与内置工作台意图识别（小浏览器 + 小电脑）
  const workspaceScope = resolveAiWorkspaceDir(authUser?.id, typeof rawProfileKey === 'string' ? rawProfileKey : undefined);
  const workspaceProfileParam = authUser?.id ? '' : (typeof rawProfileKey === 'string' ? rawProfileKey.trim() : '');
  const browserIntent = cleanAttachments.length === 0 ? detectWorkspaceBrowserIntent(userPrompt) : {};

  // 流式请求先把 NDJSON 通道打开：调研/真浏览器阶段持续发心跳保活（每 3.5s），防止 Cloudflare/Nginx/4G 空闲断流。
  const abortController = new AbortController();
  const openNdjsonStream = () => {
    if (!res.headersSent) {
      res.status(200).setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();
    }
    // 抗代理整段缓冲（2026-12-01 实证：Enzonic 反代把 NDJSON 响应缓冲到结束才发，
    // 51s 请求的 14 个心跳全在最后一起到达，前端 35s 收不到字节误判超时无限重试）。
    // 开流立即写一条带填充的心跳（~16KB）顶穿常见代理缓冲阈值（4–8KB），
    // 后续心跳也带 ~4KB 填充保持持续冲刷；前端对 ping 行一律忽略，pad 字段无副作用。
    try {
      (res as any).socket?.setNoDelay?.(true);
    } catch {}
    if (!res.writableEnded) {
      try {
        res.write(`{"ping":true,"pad":"${' '.repeat(16 * 1024)}"}\n`);
      } catch {}
    }
    if (!heartbeatTimer && !res.writableEnded) {
      heartbeatTimer = setInterval(() => {
        if (res.writableEnded) {
          stopHeartbeat();
          return;
        }
        try {
          res.write(`{"ping":true,"pad":"${' '.repeat(4 * 1024)}"}\n`);
        } catch {
          stopHeartbeat();
        }
      }, 3500);
      heartbeatTimer.unref?.();
    }
  };
  res.on('close', () => {
    stopHeartbeat();
    if (!res.writableEnded) {
      abortController.abort();
      clearIdempotencyInFlight(quota.subjectKey, cleanIdem);
    }
  });
  // delta 行自带填充冲刷（2026-12-02 速度轮实测：服务端首字 1.85s 已写出，
  // 客户端 4.84s 才看到——小 delta 被反代缓冲攒着，等心跳填充才冲出来）。
  // 每条 delta 行补 pad 到 ~4KB，越过常见代理缓冲阈值立即下发；前端忽略 pad 字段。
  const writeDeltaLine = (text: string) => {
    if (res.writableEnded) return;
    const base = JSON.stringify({ delta: text });
    const padLen = Math.max(0, 4096 - base.length);
    res.write(padLen > 0 ? `${JSON.stringify({ delta: text, pad: ' '.repeat(padLen) })}\n` : `${base}\n`);
  };
  let emitProgress: ((p: TextResearchProgress) => void) | undefined;
  if (stream === true) {
    openNdjsonStream();
    emitProgress = (p) => {
      if (!res.writableEnded) res.write(`${JSON.stringify({ progress: p })}\n`);
    };
  }

  // 里程碑②：ONE_AI_TEXT_TOOLS 开启时走自主执行引擎（模型自己调 web_research/search_movies 工具），
  // 正则预取与搜剧直查降级为兜底不再预跑；开关关时与改动前完全一致。
  const agentTextEnabled = isTextToolsEnabled();

  const { context: researchContext, sources: researchSources } =
    cleanAttachments.length === 0 && !agentTextEnabled
      ? await buildTextResearchContext(userPrompt, mode === 'research', emitProgress)
      : { context: '', sources: [] as Array<{ title: string; url: string }> };

  // 搜剧意图：服务端先真搜一遍，把结果卡片随回复下发，并让模型基于真实结果回答
  const movieInstantAction =
    cleanAttachments.length === 0 && !agentTextEnabled ? parseInstantAgentAction(userPrompt, true) : null;
  let movieResults: Array<{ id: number; mediaType: string; title: string; year: string; posterUrl: string | null; rating: number }> = [];
  let movieContext = '';
  if (movieInstantAction?.type === 'search_movies') {
    const tmdbKey = store.tmdbApiKey();
    if (tmdbKey) {
      try {
        const found = await searchTmdbForAi(tmdbKey, movieInstantAction.query, 'zh');
        movieResults = found.map((r) => ({ id: r.id, mediaType: r.mediaType, title: r.title, year: r.year, posterUrl: r.posterUrl, rating: r.rating }));
        if (movieResults.length > 0) {
          movieContext = `【搜剧结果：系统已按用户要求在视频中心目录里搜到以下作品，海报卡片会直接展示给用户（点开可看详情、收藏、看正版平台信息）：${movieResults.map((r, i) => `${i + 1}.《${r.title}》(${r.year || '年份未知'}，评分 ${r.rating || '暂无'})`).join('；')}。请结合这些真实结果简短介绍或推荐，不要编造目录里没有的作品，也不要承诺有盗版播放源。】`;
        } else {
          movieContext = '【搜剧结果：视频中心目录里没有搜到匹配的作品。请如实告诉用户没找到，建议换个片名或演员名再试，不要编造片名。】';
        }
      } catch {
        // 搜剧失败不影响正常聊天
      }
    }
  }

  const hubCapabilityHint =
    channel === 'hub'
      ? '【ONE AI 旗舰工作台能力：你身旁内置了「小浏览器」和「小电脑」工作区。1) 用户要求上网查资料、打开网站、看链接时，系统已自动在小浏览器中打开并为你抓取实时内容，请直接给出高密度、有来源的分析结论，切勿说自己不能上网或打不开浏览器。2) 用户要求创建/保存文件、写报告、做交互 HTML 小工具、写脚本时，请在回复末尾附带 [[CREATE_FILE:合适的文件名.扩展名]]\n完整文件内容\n[[/CREATE_FILE]]，系统会自动把文件存进用户的「小电脑」工作区并立即打开预览/运行。3) 涉及代码或完整文档时请使用规范代码块（```html / ```ts / ```python / ```markdown 等）方便用户一键运行或保存。】'
      : '【ONE AI 的真实能力（你确实具备，被问到就如实介绍、被要求就直接做，不要说不知道或做不到）：上网查资料并列来源；在网站上打开页面、点链接、填表单、登录提交办事；生成图片、做短视频；写文件存服务器给下载链接；操作用户设备（打开App/链接、拨号、短信、邮件、地图、复制分享、下载、日历提醒、拍照看图、读文件）；实时语音对话；放音乐、开书、页面导航、记住用户的事。】';

  // 里程碑③：带 taskId 的任务类请求先查状态续跑；续跑轮次把任务状态摘要喂进上下文
  const requestedTaskId = agentTextEnabled ? sanitizeClientTaskId(rawTaskId) : undefined;
  const resumableTask = requestedTaskId ? getAgentTask(requestedTaskId) : null;
  const taskStateSummary =
    resumableTask && resumableTask.userId === userId && isResumableTaskStatus(resumableTask.status)
      ? buildTaskStateSummary(resumableTask)
      : undefined;

  const ctx = prepareDialogueContext({
    userId,
    userDisplayName: authUser?.displayName || authUser?.username,
    sessionId: typeof requestedSessionId === 'string' ? requestedSessionId : undefined,
    channel,
    prompt: userPrompt,
    mode,
    clientHistory: conversationHistory,
    requestedMaxTokens,
    pageContext: [formattedPageContext, researchContext, movieContext, hubCapabilityHint].filter(Boolean).join('\n\n') || undefined,
    companionPersona: companionPersonaForMemberNumber((authUser as any)?.memberNumber || (authUser as any)?.earthId),
    // 人格状态机（第二阶段）：伙伴身份（开关关时不读不写状态）
    memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
    taskStateSummary,
  });

  const shouldStream = stream === true;
  const preserveCodeBlocks = channel === 'hub' || mode === 'code';
  const buildWorkspaceAction = (createdFile?: { name: string; downloadUrl: string; size: number }) => {
    const openUrl = browserIntent.openUrl || (researchSources.length > 0 && mode === 'research' ? researchSources[0].url : undefined);
    const openLabel = browserIntent.openLabel || (researchSources.length > 0 && openUrl === researchSources[0].url ? researchSources[0].title : undefined);
    const searchQuery = !openUrl ? browserIntent.searchQuery : undefined;
    if (!openUrl && !searchQuery && !createdFile) return undefined;
    return { openUrl, openLabel, searchQuery, createdFile };
  };

  markIdempotencyStarted(quota.subjectKey, cleanIdem);
  const emitDirectAnswer = (rawReplyText: string, modelLabel: string) => {
    const extracted = extractAndSaveAiCreatedFile(rawReplyText, workspaceScope?.dir || null, workspaceProfileParam);
    const cleanText = stripAiControlTags(extracted.cleanedText, { preserveCodeBlocks }).reply || extracted.cleanedText.trim();
    const workspaceAction = buildWorkspaceAction(extracted.createdFile);
    const savedMemories = persistTurnAndExtractMemories({
      ctx,
      rawUserInput: userPrompt,
      assistantReply: cleanText,
      modelLabel,
    });
    const recalledPayload = ctx.recalledMemories.map((m) => ({
      id: m.id,
      category: m.category,
      summary: m.summary,
    }));

    if (shouldStream) {
      openNdjsonStream();
      res.write(`${JSON.stringify({ delta: cleanText })}\n`);
      res.write(
        `${JSON.stringify({
          done: true,
          reply: cleanText,
          tokens: Math.ceil(cleanText.length / 2),
          model: modelLabel,
          sessionId: ctx.session.id,
          intent: ctx.intent.kind,
          recalledMemories: recalledPayload,
          researchSources,
          movieResults,
          workspaceAction,
          savedMemories,
        })}\n`
      );
      return res.end();
    }
    return res.json({
      success: true,
      reply: cleanText,
      sessionId: ctx.session.id,
      intent: ctx.intent.kind,
      recalledMemories: recalledPayload,
      researchSources,
      movieResults,
      workspaceAction,
      savedMemories,
      message: {
        role: 'assistant',
        content: cleanText,
        timestamp: new Date().toISOString(),
      },
      tokens: Math.ceil(cleanText.length / 2),
      model: modelLabel,
    });
  };

  // 发了图但全被过滤（太大/格式不支持）：诚实告诉用户没收到，别让模型瞎猜或说没发图
  if (attachmentsAllDropped) {
    const droppedReply = '这张图片我没收到，可能是太大了或者格式不对。换一张小一点的图（jpg、png 都行）再发给我看看。';
    markIdempotencyFinished(quota.subjectKey, cleanIdem, {
      reply: droppedReply,
      tokens: Math.ceil(droppedReply.length / 2),
      intent: ctx.intent.kind,
    });
    return emitDirectAnswer(droppedReply, 'ONE AI');
  }

  // 夫妻互叫 + 互动分享（文字意图）：只对固定账号 00001/00002，
  // 识别到「帮我叫一下我老婆」「把这本书分享给我老婆」等直接走传话通道，不经模型。
  if (cleanAttachments.length === 0) {
    const partnerIntent = detectPartnerShareIntent(
      userPrompt,
      (authUser as any)?.memberNumber || (authUser as any)?.earthId,
      (pageContext as any) || null
    );
    if (partnerIntent) {
      if (partnerIntent.needInfoReply) {
        markIdempotencyFinished(quota.subjectKey, cleanIdem, {
          reply: partnerIntent.needInfoReply,
          tokens: Math.ceil(partnerIntent.needInfoReply.length / 2),
          intent: ctx.intent.kind,
        });
        return emitDirectAnswer(partnerIntent.needInfoReply, 'ONE AI');
      }
      const sent = sendPartnerDelivery((authUser as any)?.memberNumber || (authUser as any)?.earthId, partnerIntent);
      markIdempotencyFinished(quota.subjectKey, cleanIdem, {
        reply: sent.status,
        tokens: Math.ceil(sent.status.length / 2),
        intent: ctx.intent.kind,
      });
      return emitDirectAnswer(sent.status, 'ONE AI');
    }
  }

  // 带图请求的安全网：模型回「你没发图/没看到附件」说明这条通道没真看图，
  // 换成诚实降级话术，别让用户以为自己没发成功
  const guardImageDenial = (content: string): string => {
    if (cleanAttachments.length === 0) return content;
    // 只拦短回复：真看过图的回答一般较长且在描述图里内容，短句+否认措辞才是没看成图
    if (
      content.trim().length <= 140 &&
      /(没发图|没看到[^。！？]{0,12}(图|附件)|没有[^。！？]{0,8}附件|未收到[^。！？]{0,8}图|看不到[^。！？]{0,12}(图|图片)|把[^。！？]{0,12}(图片|图)(发|上传|传)(给我|来|上来|过来)|发(图片|图)(给我|来|上来)|(上传|传)(图片|图|给我|上来|过来)|还没(把|将)?[^。！？]{0,8}(发|传)(图|图片|上来|过来)|需要先看到|先看到[^。！？]{0,8}才能|没看见|啥都没传|没传过来|只看到一句话|发张图|截个图[^。！？]{0,10}发)/.test(content)
    ) {
      return '这张图我这次没能看清楚，可能是图太大或通道暂时不支持看图。换一张小一点的图再发给我，或者把图里的内容用文字说给我，我照样帮你。';
    }
    return content;
  };

  const runOneAiOrGateway = async (onDelta?: (delta: string) => void) => {
    const useUnifiedCore =
      !resolvedModelId.startsWith('ollama:') &&
      resolvedModelId !== 'custom' &&
      hasUnifiedLiveEngine();

    if (useUnifiedCore) {
      const explicitDeepMode =
        mode === 'reasoning' ||
        mode === 'deep' ||
        mode === 'code' ||
        mode === 'research' ||
        mode === 'writer' ||
        mode === 'tutor';
      const fastMode =
        !explicitDeepMode &&
        (mode === 'search' || mode === 'browser' || mode === 'voice-agent' || mode === 'quick' || userPrompt.length < 90);
      const unifiedRes = await runUnifiedAiTurn({
        prompt: userPrompt,
        systemInstruction: ctx.systemPrompt,
        history: ctx.mergedHistory,
        attachments: cleanAttachments,
        maxTokens: ctx.resolvedMaxTokens,
        speed: fastMode ? 'fast' : 'deep',
        mode,
        subjectKey: quota.subjectKey,
        signal: abortController.signal,
        onDelta,
      });
      if (unifiedRes.success && unifiedRes.content.trim()) {
        return {
          success: true,
          content: guardImageDenial(unifiedRes.content),
          tokens: unifiedRes.tokens,
          modelLabel: 'ONE AI',
          taskType: fastMode ? 'quick_qa' : 'deep_reasoning',
          privacyMode: resolvedPrivacy,
        };
      }
    }

    const useOneAiRouter =
      !resolvedModelId.startsWith('ollama:') &&
      resolvedModelId !== 'custom' &&
      oneAiRouter.hasAnyUsableEngine();

    if (useOneAiRouter) {
      const unifiedMessages: UnifiedMessage[] = [];
      if (ctx.systemPrompt) {
        unifiedMessages.push({ role: 'system', content: ctx.systemPrompt });
      }
      for (const turn of ctx.mergedHistory) {
        if (turn?.content) {
          unifiedMessages.push({ role: turn.role, content: turn.content });
        }
      }
      if (cleanAttachments.length > 0) {
        const parts: UnifiedContentPart[] = [{ type: 'text', text: userPrompt }];
        for (const att of cleanAttachments) {
          parts.push({ type: 'image_url', imageUrl: att.imageUrl });
        }
        unifiedMessages.push({ role: 'user', content: parts });
      } else {
        unifiedMessages.push({ role: 'user', content: userPrompt });
      }

      const routed = await oneAiRouter.executeUnifiedTurn({
        requestId: `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        idempotencyKey: cleanIdem,
        userId: sessionUser?.id || null,
        subjectKey: quota.subjectKey,
        userTier: quota.userTier,
        prompt: userPrompt,
        messages: unifiedMessages,
        mode,
        // AI 中心定版（2026-12-02）：每句话优先走谷歌 Gemini，其他端点只兜底
        preferGeminiFirst: true,
        explicitPrivacyMode: resolvedPrivacy,
        hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
        maxTokens: ctx.resolvedMaxTokens,
        stream: Boolean(onDelta),
        signal: abortController.signal,
        onDelta,
      });
      if (routed.success && routed.content.trim()) {
        return {
          success: true,
          content: guardImageDenial(routed.content),
          tokens: routed.totalTokens,
          modelLabel: 'ONE AI',
          taskType: routed.taskType,
          privacyMode: routed.privacyMode,
        };
      }
    }

    // 带图轮次绝不落纯文字网关（2026-12-03）：网关看不到图，只会回「你没发图」
    // 或编造图内容（探针实测：纯红图答「透明的」、红圈答「泰迪熊」）。能看图的
    // 通道全失败时诚实说暂时看不了，不让文字模型装作看过图。
    if (cleanAttachments.length > 0) {
      return {
        success: true,
        content:
          '这张图我这次没能看清楚，可能是看图通道暂时忙。换一张小一点的图再发给我，或者稍等一会儿再发，我马上帮你看。',
        tokens: 40,
        modelLabel: 'ONE AI',
        taskType: undefined as string | undefined,
        privacyMode: resolvedPrivacy,
      };
    }

    const usesStructuredHistory =
      resolvedModelId.startsWith('deepseek') ||
      resolvedModelId === 'custom' ||
      resolvedModelId.startsWith('ollama:') ||
      resolvedModelId === 'one-ai';
    const contextualPrompt = buildConversationPrompt(userPrompt, ctx.mergedHistory);
    const gwRes = await aiGateway.generateContent(
      resolvedModelId,
      usesStructuredHistory ? userPrompt : contextualPrompt,
      ctx.systemPrompt,
      onDelta,
      ctx.mergedHistory,
      ctx.resolvedMaxTokens,
      { signal: abortController.signal, mode }
    );
    return {
      success: gwRes.success,
      // 网关这条路不带图：用户发了图却走到这里，说明能看图的通道没成，先诚实说明再回答
      content:
        gwRes.success && cleanAttachments.length > 0
          ? guardImageDenial(`这张图我这次没能看清楚，先按你说的话回答，你也可以换一张小一点的图再发。\n${gwRes.content}`)
          : gwRes.content,
      tokens: gwRes.tokens,
      modelLabel: resolvedModelId === 'one-ai' ? 'ONE AI' : resolvedModelId,
      taskType: undefined as string | undefined,
      privacyMode: resolvedPrivacy,
    };
  };

  // 1. Exact deterministic solver (<1ms, 100% exact arithmetic, units, comparisons & dates)
  if ((mode === 'general' || mode === 'voice-agent') && !userPrompt.includes('\n') && cleanAttachments.length === 0) {
    const exact = solvePrecisionQuery(userPrompt, ctx.intent.isZh);
    if (exact) {
      markIdempotencyFinished(quota.subjectKey, cleanIdem, { reply: exact.answer, tokens: Math.ceil(exact.answer.length / 2), intent: ctx.intent.kind });
      return emitDirectAnswer(exact.answer, 'ONE AI');
    }
    // 纯社交问候即时答：语音与文字通道同口径（2026-12-01 三处 AI 持续优化：
    // 文字通道 general 此前漏掉即时答，「你好」也要等模型 5–10 秒；守卫不变：
    // 会话刚开始、无进行中话题才命中，与伙伴接口 companion-turn 同口径）。
    if (
      (mode === 'voice-agent' || mode === 'general') &&
      ctx.intent.kind === 'casual_greeting' &&
      !ctx.session.activeTopic &&
      ctx.mergedHistory.length <= 2
    ) {
      const banter = matchPureSocialBanter(userPrompt, ctx.intent.isZh);
      if (banter) {
        markIdempotencyFinished(quota.subjectKey, cleanIdem, { reply: banter, tokens: Math.ceil(banter.length / 2), intent: ctx.intent.kind });
        return emitDirectAnswer(banter, 'ONE AI');
      }
    }
  }

  // 2. Explicit memory command / query / delete goes straight through SQLite memory store
  if (ctx.intent.kind === 'memory_management' && cleanAttachments.length === 0) {
    const memAns = await generateContextAwareFallbackReply(ctx, mode);
    markIdempotencyFinished(quota.subjectKey, cleanIdem, { reply: memAns.text, tokens: Math.ceil(memAns.text.length / 2), intent: ctx.intent.kind });
    return emitDirectAnswer(memAns.text, 'ONE AI');
  }

  // 3. If no live AI engine is configured, use multi-turn context + memory engine + live knowledge
  if (!(apiKey && isOneAiAdmin(sessionUser)) && !hasUnifiedLiveEngine()) {
    const ctxReply = await generateContextAwareFallbackReply(ctx, mode);
    markIdempotencyFinished(quota.subjectKey, cleanIdem, { reply: ctxReply.text, tokens: Math.ceil(ctxReply.text.length / 2), intent: ctx.intent.kind });
    return emitDirectAnswer(ctxReply.text, 'ONE AI');
  }

  // 纯聊天快速通道（2026-11-29 速度修复）：问候/闲聊/简单问答跳过执行引擎，
  // 直接走下方真流式链路；动作/资料类、深度、带附件一律不走快速通道。
  // 续跑任务口径（2026-12-03 打字慢根治，取代「有可续跑任务全禁快道」）：任务一旦
  // paused/failed，前端每轮都带同一 taskId，旧口径让之后每一句普通聊天都被引擎当
  // 续跑吞掉（同句重播/长时间无回复，用户感知「打字不会回」）。新口径：只有等确认
  // （waiting_confirm）或用户明确说继续时才回引擎，纯聊天照走快道，任务本体保留可续。
  const plainChatFastLane =
    cleanAttachments.length === 0 &&
    !taskBlocksFastLane(resumableTask, userPrompt) &&
    (mode === 'general' || mode === 'voice-agent') &&
    isPlainConversationalTurn({
      prompt: userPrompt,
      intentKind: ctx.intent.kind,
      complexity: ctx.intent.complexity,
    });

  // 4. 里程碑② 自主执行引擎（ONE_AI_TEXT_TOOLS 开启时）：多步调工具做完任务；
  // 引擎第一步就失败（无可用端点等）时回退到下方现有链路，开关关时整段跳过。
  if (agentTextEnabled && cleanAttachments.length === 0 && !plainChatFastLane) {
    if (shouldStream) {
      openNdjsonStream();
    }
    let agentStreamedAny = false;
    // 伙伴 Agent 后台脱钩（2026-12-01）：请求断开后任务继续在后台跑完并主动汇报；
    // 开关 ONE_AI_PARTNER_BACKGROUND=0 时回旧同步行为（断开即中断、停在 paused）
    const agentResult = await runPartnerAgentTask({
      userId,
      subjectKey: quota.subjectKey,
      userTier: quota.userTier,
      memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
      // 人格状态机（第二阶段）：罢工门伙伴 id（开关关时不查状态）
      personaId: resolveCompanionPersonaId({ memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId }),
      authUserId: authUser?.id,
      urlProfileKey: typeof rawProfileKey === 'string' ? rawProfileKey : '',
      lang: ctx.intent.isZh ? 'zh' : 'en',
      sessionId: ctx.session.id,
      prompt: userPrompt,
      systemPrompt: ctx.systemPrompt,
      history: ctx.mergedHistory,
      mode,
      intentComplexity: ctx.intent.complexity,
      intentKind: ctx.intent.kind,
      maxTokens: ctx.resolvedMaxTokens,
      hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
      taskId: requestedTaskId,
      signal: abortController.signal,
      onEvent: (event: AgentStepEvent) => {
        if (shouldStream && !res.writableEnded) {
          res.write(`${JSON.stringify({ agent_step: event })}\n`);
        }
      },
      onTextDelta: shouldStream
        ? (piece: string) => {
            if (!piece || res.writableEnded) return;
            if (!chatFirstDeltaAt) chatFirstDeltaAt = Date.now();
            agentStreamedAny = true;
            writeDeltaLine(piece);
          }
        : undefined,
      extraServerHandlers: {
        // 搜剧走服务端 TMDB 真目录（与现有搜剧直查同源），结果卡片随回复下发
        search_movies: async (args) => {
          const tmdbKey = store.tmdbApiKey();
          const q = String(args.query || '').trim();
          if (!tmdbKey) return { ok: false, error: '视频中心目录还没配置好，暂时搜不了。' };
          if (!q) return { ok: false, error: '没说要搜什么片。' };
          try {
            const found = await searchTmdbForAi(tmdbKey, q, 'zh');
            const movies = found.map((r) => ({
              id: r.id,
              mediaType: r.mediaType,
              title: r.title,
              year: r.year,
              posterUrl: r.posterUrl,
              rating: r.rating,
            }));
            return {
              ok: true,
              movies,
              summary:
                movies.length > 0
                  ? movies.map((m, i) => `${i + 1}.《${m.title}》(${m.year || '年份未知'}，评分 ${m.rating || '暂无'})`).join('；')
                  : '目录里没有搜到匹配的作品。',
            };
          } catch {
            return { ok: false, error: '搜剧没成功，稍后再试。' };
          }
        },
      },
    }, { isDetached: () => res.closed || res.destroyed }).catch((err: any) => {
      // 里程碑③：客户端断线不抛穿（任务已停在 paused 可续跑），回退旧链路时其写出均有 writableEnded 守卫
      if (err?.name === 'AbortError' || abortController.signal.aborted) return null;
      console.warn('[agent-executor] chat branch failed, falling back:', err?.message || err);
      return null;
    });

    if (agentResult && agentResult.success && agentResult.reply.trim()) {
      const cleanReply =
        stripAiControlTags(agentResult.reply, { preserveCodeBlocks }).reply || agentResult.reply.trim();
      const agentWorkspaceAction = (() => {
        const openCall = agentResult.clientToolCalls.find((c) => c.name === 'open_browser');
        const searchCall = agentResult.clientToolCalls.find((c) => c.name === 'browser_and_search');
        const openUrl =
          (typeof openCall?.args?.url === 'string' && openCall.args.url) ||
          (typeof searchCall?.args?.query === 'string' && /^https?:\/\//i.test(searchCall.args.query)
            ? searchCall.args.query
            : undefined) ||
          browserIntent.openUrl;
        const searchQuery =
          !openUrl && typeof searchCall?.args?.query === 'string' ? searchCall.args.query : browserIntent.searchQuery;
        const created = agentResult.createdFile
          ? { name: agentResult.createdFile.name, downloadUrl: agentResult.createdFile.downloadUrl, size: 0 }
          : undefined;
        if (!openUrl && !searchQuery && !created) return undefined;
        return { openUrl, openLabel: browserIntent.openLabel, searchQuery, createdFile: created };
      })();
      const savedMemories = persistTurnAndExtractMemories({
        ctx,
        rawUserInput: userPrompt,
        assistantReply: cleanReply,
        modelLabel: 'ONE AI',
      });
      markIdempotencyFinished(quota.subjectKey, cleanIdem, {
        reply: cleanReply,
        tokens: agentResult.totalTokens || Math.ceil(cleanReply.length / 2),
        intent: ctx.intent.kind,
      });
      const agentPayload = {
        reply: cleanReply,
        tokens: agentResult.totalTokens || Math.ceil(cleanReply.length / 2),
        model: 'ONE AI',
        sessionId: ctx.session.id,
        intent: ctx.intent.kind,
        recalledMemories: ctx.recalledMemories.map((m) => ({ id: m.id, category: m.category, summary: m.summary })),
        researchSources: agentResult.researchSources,
        movieResults: agentResult.movieResults,
        workspaceAction: agentWorkspaceAction,
        savedMemories,
        agentSteps: agentResult.steps.map((s) => ({ step: s.step, tool: s.tool, ok: s.ok })),
        clientToolCalls: agentResult.clientToolCalls,
        // 生图结果：前端在聊天里直接显示（旧客户端忽略）
        ...(agentResult.generatedImages?.length ? { generatedImages: agentResult.generatedImages } : {}),
        // 里程碑③：任务 id 与状态（旧客户端忽略；waiting_confirm 时前端展示确认卡）
        taskId: agentResult.taskId,
        taskStatus: agentResult.taskStatus,
        ...(agentResult.traceId ? { traceId: agentResult.traceId } : {}),
        ...(typeof agentResult.parallelBatches === 'number' ? { parallelBatches: agentResult.parallelBatches } : {}),
        ...(agentResult.taskStatus === 'waiting_confirm' ? { waitingConfirm: true } : {}),
        ...(agentResult.confirmRequest ? { confirmRequest: agentResult.confirmRequest } : {}),
        // 里程碑⑤：双答裁判元信息（仅深度题+开关开时有，旧客户端忽略）
        ...(agentResult.dualAnswer ? { dualAnswer: agentResult.dualAnswer } : {}),
        serverTiming: {
          path: 'agent',
          firstDeltaMs: chatFirstDeltaAt ? chatFirstDeltaAt - chatStartedAt : null,
          totalMs: Date.now() - chatStartedAt,
        },
      };
      console.info(`[ai-chat] path=agent firstDeltaMs=${agentPayload.serverTiming.firstDeltaMs} totalMs=${Date.now() - chatStartedAt}`);
      if (shouldStream) {
        openNdjsonStream();
        if (!res.writableEnded) {
          if (!agentStreamedAny) {
            res.write(`${JSON.stringify({ delta: cleanReply })}\n`);
          }
          res.write(`${JSON.stringify({ done: true, ...agentPayload })}\n`);
        }
        return res.end();
      }
      return res.json({
        success: true,
        ...agentPayload,
        message: { role: 'assistant', content: cleanReply, timestamp: new Date().toISOString() },
      });
    }
  }

  if (shouldStream) {
    openNdjsonStream();
    let streamedText = '';
    try {
      // 带图轮次流式缓冲（2026-12-03）：guardImageDenial 只能换最终文案，拦不住
      // 已经流出去的「你没发图」/编造内容增量。带图时先攒着不发，终局把过完
      // 守卫的全文一次发出去，用户不会先看到否认/编造再被换掉。
      const bufferImageDeltas = cleanAttachments.length > 0;
      // 流式交付守卫（2026-12-04 E30）：原始 token 不再直发——先过内部标记流式剥离，
      // 再过保密锁滚动窗口（扣住尾巴、命中即停发）；终稿仍走 stripAiControlTags 全量过滤。
      const streamMarkerStripper = createMarkerStreamStripper();
      const streamConfGuard = createConfidentialityStreamGuard();
      const result = await runOneAiOrGateway((token) => {
        if (!chatFirstDeltaAt) chatFirstDeltaAt = Date.now();
        streamedText += token;
        if (!bufferImageDeltas) {
          const guarded = streamConfGuard.push(streamMarkerStripper.push(token));
          if (guarded) writeDeltaLine(guarded);
        }
      });
      if (!bufferImageDeltas && !streamConfGuard.tripped) {
        const tail = streamConfGuard.push(streamMarkerStripper.flush()) + streamConfGuard.flush();
        // flush 尾巴同样过全量保密判定，命中就不发（终稿 done 载荷会带拒绝语替换）
        if (tail && !hasConfidentialityLeak(tail)) writeDeltaLine(tail);
      }

      if (result.success) {
        const extracted = extractAndSaveAiCreatedFile(result.content || streamedText, workspaceScope?.dir || null, workspaceProfileParam);
        // 引擎失败回退旧链路直答时至少过一遍声称核对（第 1 批）：直答无工具步骤，
        // 声称已完成一律补未确认说明，云端动作散文编造直接换诚实收尾。
        let finalContent = guardUnbackedClaimsInDirectReply(
          stripAiControlTags(extracted.cleanedText, { preserveCodeBlocks }).reply ||
            extracted.cleanedText.trim(),
          userPrompt
        );
        // 空回复兜底（2026-12-01 登录态复查）：模型只回标记/空文本时清洗后为空，
        // 绝不把空回复发给前端（前端空占位不可见，用户以为没反应），改走上下文兜底答复。
        if (!finalContent.trim()) {
          const fb = await generateContextAwareFallbackReply(ctx, mode);
          finalContent =
            stripAiControlTags(fb.text, { preserveCodeBlocks }).reply || fb.text || '在的，有什么想聊的直接说就行。';
        }
        const workspaceAction = buildWorkspaceAction(extracted.createdFile);
        const savedMemories = persistTurnAndExtractMemories({
          ctx,
          rawUserInput: userPrompt,
          assistantReply: finalContent,
          modelLabel: result.modelLabel,
        });
        markIdempotencyFinished(quota.subjectKey, cleanIdem, {
          reply: finalContent,
          tokens: result.tokens ?? Math.ceil(finalContent.length / 2),
          intent: ctx.intent.kind,
        });
        if (!res.writableEnded) {
          chatPath = plainChatFastLane ? 'fastlane' : 'stream';
          console.info(
            `[ai-chat] path=${chatPath} firstDeltaMs=${chatFirstDeltaAt ? chatFirstDeltaAt - chatStartedAt : null} totalMs=${Date.now() - chatStartedAt}`
          );
          if (bufferImageDeltas) {
            res.write(`${JSON.stringify({ delta: finalContent })}\n`);
          }
          res.write(
            `${JSON.stringify({
              done: true,
              reply: finalContent,
              tokens: result.tokens,
              model: 'ONE AI',
              taskType: result.taskType,
              privacyMode: result.privacyMode,
              sessionId: ctx.session.id,
              intent: ctx.intent.kind,
              recalledMemories: ctx.recalledMemories.map((m) => ({
                id: m.id,
                category: m.category,
                summary: m.summary,
              })),
              researchSources,
              movieResults,
              workspaceAction,
              savedMemories,
              serverTiming: {
                path: chatPath,
                firstDeltaMs: chatFirstDeltaAt ? chatFirstDeltaAt - chatStartedAt : null,
                totalMs: Date.now() - chatStartedAt,
              },
            })}\n`
          );
        }
      } else {
        const fallback = await generateContextAwareFallbackReply(ctx, mode);
        // 带图请求模型没看成图时诚实降级：先说明没看清，再给文字回答，不装作看过图
        const cleanFallback =
          (cleanAttachments.length > 0 ? '这张图我这次没能看清楚，先按你说的话回答，你也可以换一张小一点的图再发。\n' : '') +
          (stripAiControlTags(fallback.text, { preserveCodeBlocks }).reply || fallback.text);
        const workspaceAction = buildWorkspaceAction();
        const savedMemories = persistTurnAndExtractMemories({
          ctx,
          rawUserInput: userPrompt,
          assistantReply: cleanFallback,
          modelLabel: `one-${fallback.source}`,
        });
        markIdempotencyFinished(quota.subjectKey, cleanIdem, {
          reply: cleanFallback,
          tokens: Math.ceil(cleanFallback.length / 2),
          intent: ctx.intent.kind,
        });
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ delta: cleanFallback })}\n`);
          res.write(
            `${JSON.stringify({
              done: true,
              reply: cleanFallback,
              tokens: Math.ceil(cleanFallback.length / 2),
              model: 'ONE AI',
              sessionId: ctx.session.id,
              intent: ctx.intent.kind,
              recalledMemories: ctx.recalledMemories.map((m) => ({
                id: m.id,
                category: m.category,
                summary: m.summary,
              })),
              researchSources,
              movieResults,
              workspaceAction,
              savedMemories,
            })}\n`
          );
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || abortController.signal.aborted) {
        markIdempotencyFinished(quota.subjectKey, cleanIdem);
        if (!res.writableEnded) return res.end();
        return;
      }
      const fallback = await generateContextAwareFallbackReply(ctx, mode);
      const cleanFallback =
        (cleanAttachments.length > 0 ? '这张图我这次没能看清楚，先按你说的话回答，你也可以换一张小一点的图再发。\n' : '') +
        (stripAiControlTags(fallback.text, { preserveCodeBlocks }).reply || fallback.text);
      const workspaceAction = buildWorkspaceAction();
      const savedMemories = persistTurnAndExtractMemories({
        ctx,
        rawUserInput: userPrompt,
        assistantReply: cleanFallback,
        modelLabel: `one-${fallback.source}`,
      });
      markIdempotencyFinished(quota.subjectKey, cleanIdem, {
        reply: cleanFallback,
        tokens: Math.ceil(cleanFallback.length / 2),
        intent: ctx.intent.kind,
      });
      if (!res.writableEnded) {
        res.write(`${JSON.stringify({ delta: cleanFallback })}\n`);
        res.write(
          `${JSON.stringify({
            done: true,
            reply: cleanFallback,
            tokens: Math.ceil(cleanFallback.length / 2),
            model: 'ONE AI',
            sessionId: ctx.session.id,
            intent: ctx.intent.kind,
            recalledMemories: ctx.recalledMemories.map((m) => ({
              id: m.id,
              category: m.category,
              summary: m.summary,
            })),
            researchSources,
            movieResults,
            workspaceAction,
            savedMemories,
          })}\n`
        );
      }
    }
    return res.end();
  }

  const result = await runOneAiOrGateway();

  if (result.success) {
    const extracted = extractAndSaveAiCreatedFile(result.content, workspaceScope?.dir || null, workspaceProfileParam);
    // 同上：旧链路直答过声称核对再发（第 1 批）
    let cleanReply = guardUnbackedClaimsInDirectReply(
      stripAiControlTags(extracted.cleanedText, { preserveCodeBlocks }).reply ||
        extracted.cleanedText.trim(),
      userPrompt
    );
    // 空回复兜底（同流式路径）：清洗后为空改走上下文兜底，绝不回空。
    if (!cleanReply.trim()) {
      const fb = await generateContextAwareFallbackReply(ctx, mode);
      cleanReply =
        stripAiControlTags(fb.text, { preserveCodeBlocks }).reply || fb.text || '在的，有什么想聊的直接说就行。';
    }
    const workspaceAction = buildWorkspaceAction(extracted.createdFile);
    const savedMemories = persistTurnAndExtractMemories({
      ctx,
      rawUserInput: userPrompt,
      assistantReply: cleanReply,
      modelLabel: result.modelLabel,
    });
    markIdempotencyFinished(quota.subjectKey, cleanIdem, {
      reply: cleanReply,
      tokens: result.tokens ?? Math.ceil(cleanReply.length / 2),
      intent: ctx.intent.kind,
    });
    return res.json({
      success: true,
      reply: cleanReply,
      sessionId: ctx.session.id,
      intent: ctx.intent.kind,
      taskType: result.taskType,
      privacyMode: result.privacyMode,
      recalledMemories: ctx.recalledMemories.map((m) => ({
        id: m.id,
        category: m.category,
        summary: m.summary,
      })),
      researchSources,
      movieResults,
      workspaceAction,
      savedMemories,
      message: {
        role: 'assistant',
        content: cleanReply,
        timestamp: new Date().toISOString(),
      },
      tokens: result.tokens,
      model: 'ONE AI',
    });
  }

  const fallback = await generateContextAwareFallbackReply(ctx, mode);
  markIdempotencyFinished(quota.subjectKey, cleanIdem, {
    reply: fallback.text,
    tokens: Math.ceil(fallback.text.length / 2),
    intent: ctx.intent.kind,
  });
  return emitDirectAnswer(fallback.text, 'ONE AI');
  } finally {
    stopHeartbeat();
    clearIdempotencyInFlight(quota.subjectKey, cleanIdem);
    streamLock.release();
  }
});

// -------------------------------------------------------------
// 7B. AI CONVERSATION SESSIONS & LONG-TERM MEMORY MANAGEMENT
// -------------------------------------------------------------
app.get('/api/ai/sessions', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const channelParam = typeof req.query.channel === 'string' ? req.query.channel : undefined;
  const channel =
    channelParam === 'hub' || channelParam === 'voice' || channelParam === 'api'
      ? channelParam
      : undefined;
  const sessions = aiMemoryStore.listSessions(userId, channel, 40);
  res.json({ success: true, sessions });
});

app.get('/api/ai/sessions/:id/messages', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const session = aiMemoryStore.getSession(userId, req.params.id);
  if (!session) return res.status(404).json({ success: false, error: 'Session not found' });
  const messages = aiMemoryStore.getSessionMessages(userId, session.id, 100);
  res.json({ success: true, session, messages });
});

app.delete('/api/ai/sessions/:id', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const deleted = aiMemoryStore.deleteSession(userId, req.params.id);
  if (!deleted) return res.status(404).json({ success: false, error: 'Session not found' });
  res.json({ success: true });
});

const VALID_MEMORY_CATEGORIES = new Set<MemoryCategory>([
  'goal',
  'project',
  'habit',
  'preference',
  'decision',
  'fact',
  'relationship',
]);

function normalizeMemoryCategory(raw?: unknown): MemoryCategory {
  if (typeof raw !== 'string') return 'fact';
  const low = raw.trim().toLowerCase();
  if (VALID_MEMORY_CATEGORIES.has(low as MemoryCategory)) return low as MemoryCategory;
  if (low === 'style' || low === 'tone') return 'preference';
  return 'fact';
}

app.get('/api/ai/memories', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const statusParam = typeof req.query.status === 'string' ? req.query.status : 'active';
  const status: MemoryStatus | 'all' =
    statusParam === 'superseded' || statusParam === 'archived' || statusParam === 'all'
      ? statusParam
      : 'active';

  const memories = q
    ? aiMemoryStore.recallMemories(userId, q, {
        limit: 40,
        includeCorePreferences: false,
        bumpRecallStats: false,
      })
    : aiMemoryStore.listMemories(userId, { status, limit: 120 });

  res.json({ success: true, userId, memories });
});

app.post('/api/ai/memories', (req, res) => {
  const authUser = getAuthUser(req);
  const {
    summary,
    content,
    category,
    kind,
    importance,
    salience,
    keywords = '',
    canonicalKey = '',
    normalizedKey = '',
    profileKey,
  } = req.body || {};
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof profileKey === 'string' ? profileKey : undefined, extractMemoryToken(req));
  const text = typeof summary === 'string' && summary.trim() ? summary.trim() : typeof content === 'string' ? content.trim() : '';
  if (!text) {
    return res.status(400).json({ success: false, error: 'Memory summary is required' });
  }
  const safeCat = normalizeMemoryCategory(category ?? kind);
  const resolvedImp =
    typeof importance === 'number'
      ? importance
      : typeof salience === 'number'
        ? Math.max(1, Math.min(10, Math.round(salience * 10)))
        : 8;
  const resolvedKey =
    typeof canonicalKey === 'string' && canonicalKey.trim()
      ? canonicalKey.trim()
      : typeof normalizedKey === 'string' && normalizedKey.trim()
        ? normalizedKey.trim()
        : '';

  const result = aiMemoryStore.upsertMemory({
    userId,
    category: safeCat,
    summary: text,
    keywords: typeof keywords === 'string' && keywords.trim() ? keywords.trim() : text,
    canonicalKey: resolvedKey,
    confidence: 1.0,
    importance: resolvedImp,
    replacesConflictingKey: Boolean(resolvedKey),
  });
  if (result.action === 'rejected' || !result.memory) {
    return res.status(400).json({ success: false, error: 'Memory rejected as transient or invalid' });
  }
  res.json({ success: true, action: result.action, memory: result.memory });
});

app.patch('/api/ai/memories/:id', (req, res) => {
  const authUser = getAuthUser(req);
  const { summary, content, category, kind, importance, salience, status, profileKey } = req.body || {};
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof profileKey === 'string' ? profileKey : undefined, extractMemoryToken(req));
  const text = typeof summary === 'string' && summary.trim() ? summary.trim() : typeof content === 'string' && content.trim() ? content.trim() : undefined;
  const catInput = category ?? kind;
  const impInput =
    typeof importance === 'number'
      ? importance
      : typeof salience === 'number'
        ? Math.max(1, Math.min(10, Math.round(salience * 10)))
        : undefined;
  const updated = aiMemoryStore.updateMemory(userId, req.params.id, {
    ...(text ? { summary: text } : {}),
    ...(catInput ? { category: normalizeMemoryCategory(catInput) } : {}),
    ...(typeof impInput === 'number' ? { importance: impInput } : {}),
    ...(status === 'active' || status === 'superseded' || status === 'archived' ? { status } : {}),
  });
  if (!updated) return res.status(404).json({ success: false, error: 'Memory not found or invalid' });
  res.json({ success: true, memory: updated });
});

app.delete('/api/ai/memories/:id', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const deleted = aiMemoryStore.deleteMemory(userId, req.params.id);
  if (!deleted) return res.status(404).json({ success: false, error: 'Memory not found' });
  res.json({ success: true });
});

// Unified /api/ai/memory compatibility routes backed by SQLite aiMemoryStore
app.get('/api/ai/memory', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const includeInactive = req.query.includeInactive === 'true';
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const memories = aiMemoryStore.listMemories(userId, {
    status: includeInactive ? 'all' : 'active',
    limit: 120,
  });
  res.json({
    success: true,
    profileKey: userId,
    totalActive: memories.filter((m) => m.status === 'active').length,
    memories: memories.map((m) => ({
      ...m,
      kind: m.category,
      content: m.summary,
    })),
  });
});

app.post('/api/ai/memory', (req, res) => {
  const authUser = getAuthUser(req);
  const {
    content,
    summary,
    kind = 'fact',
    category,
    normalizedKey,
    canonicalKey,
    profileKey,
    salience,
    importance,
  } = req.body || {};
  const text = typeof content === 'string' && content.trim() ? content.trim() : typeof summary === 'string' ? summary.trim() : '';
  if (!text || text.length < 2) {
    return res.status(400).json({ success: false, error: 'Memory content is required' });
  }
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof profileKey === 'string' ? profileKey : undefined, extractMemoryToken(req));
  const safeCat = normalizeMemoryCategory(category ?? kind);
  const cKey =
    typeof canonicalKey === 'string' && canonicalKey.trim()
      ? canonicalKey.trim()
      : typeof normalizedKey === 'string' && normalizedKey.trim()
        ? normalizedKey.trim()
        : `${safeCat}.manual`;
  const imp =
    typeof importance === 'number'
      ? importance
      : typeof salience === 'number'
        ? Math.max(1, Math.min(10, Math.round(salience * 10)))
        : 9;
  const resUpsert = aiMemoryStore.upsertMemory({
    userId,
    category: safeCat,
    canonicalKey: cKey,
    summary: text,
    keywords: text,
    confidence: 0.98,
    importance: imp,
    replacesConflictingKey: true,
  });
  if (resUpsert.action === 'rejected' || !resUpsert.memory) {
    return res.status(400).json({ success: false, error: 'Memory rejected as transient or invalid' });
  }
  return res.json({
    success: true,
    action: resUpsert.action,
    memory: { ...resUpsert.memory, kind: resUpsert.memory.category, content: resUpsert.memory.summary },
  });
});

app.patch('/api/ai/memory/:id', (req, res) => {
  const authUser = getAuthUser(req);
  const { content, summary, kind, category, status, salience, importance, profileKey } = req.body || {};
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof profileKey === 'string' ? profileKey : undefined, extractMemoryToken(req));
  const text = typeof content === 'string' && content.trim() ? content.trim() : typeof summary === 'string' && summary.trim() ? summary.trim() : undefined;
  const catInput = category ?? kind;
  const imp =
    typeof importance === 'number'
      ? importance
      : typeof salience === 'number'
        ? Math.max(1, Math.min(10, Math.round(salience * 10)))
        : undefined;
  const updated = aiMemoryStore.updateMemory(userId, req.params.id, {
    ...(text ? { summary: text } : {}),
    ...(catInput ? { category: normalizeMemoryCategory(catInput) } : {}),
    ...(typeof imp === 'number' ? { importance: imp } : {}),
    ...(status === 'active' || status === 'superseded' || status === 'archived' ? { status } : {}),
  });
  if (!updated) return res.status(404).json({ success: false, error: 'Memory item not found' });
  return res.json({
    success: true,
    memory: { ...updated, kind: updated.category, content: updated.summary },
  });
});

app.delete('/api/ai/memory/:id', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const clearAll = req.query.clearAll === 'true';
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  if (clearAll) {
    const all = aiMemoryStore.listMemories(userId, { status: 'all', limit: 500 });
    let removed = 0;
    for (const item of all) {
      if (aiMemoryStore.deleteMemory(userId, item.id)) removed += 1;
    }
    return res.json({ success: true, removed });
  }
  const deleted = aiMemoryStore.deleteMemory(userId, req.params.id);
  return res.json({ success: true, removed: deleted ? 1 : 0 });
});

app.delete('/api/ai/memory', (req, res) => {
  const authUser = getAuthUser(req);
  const rawKey = typeof req.query.profileKey === 'string' ? req.query.profileKey : undefined;
  const userId = resolveAiMemoryOwnerId(authUser?.id, rawKey, extractMemoryToken(req));
  const all = aiMemoryStore.listMemories(userId, { status: 'all', limit: 500 });
  let removed = 0;
  for (const item of all) {
    if (aiMemoryStore.deleteMemory(userId, item.id)) removed += 1;
  }
  return res.json({ success: true, removed });
});

app.post(['/api/ai/agent-command', '/api/one-ai/agent-command'], async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const lang = req.body?.lang === 'en' ? 'en' : 'zh';
  const history = Array.isArray(req.body?.history) ? normalizeConversationHistory(req.body.history) : [];
  if (!text) return res.json({ success: true, action: { type: 'none' } });

  const isZh = lang === 'zh';
  // Fast deterministic intent match with conversational anti-hijack guard
  const instant = parseInstantAgentAction(text, isZh, history);
  if (instant && instant.type !== 'none') {
    return res.json({ success: true, action: instant });
  }

  // Never hijack conversational brainstorming, hypotheticals, or informational questions
  if (isConversationalFramingNotCommand(text, history)) {
    return res.json({ success: true, action: { type: 'none' } });
  }

  const systemPrompt = `You are the web-control planner for ONE. Given user speech, return ONLY valid JSON (no markdown) deciding whether the user wants to control the website RIGHT NOW, or {"type":"none"} if it is normal conversation, brainstorming, questions, or hypotheticals.
Allowed actions:
- {"type":"play_music","query":"optional song/mood","crawl":true,"reply":"short confirmation in ${lang}"}
- {"type":"play_music","control":"next"|"prev"|"pause"|"resume","reply":"short confirmation in ${lang}"}
- {"type":"open_book","query":"book title or topic","reply":"short confirmation in ${lang}"}
- {"type":"watch_documentary","query":"search keywords","platform":"all","randomPick":true,"reply":"short confirmation in ${lang}"}
- {"type":"navigate_tab","tab":"globe|feed|chat|venus|arabic-learning|saturn|video|library|browser|universe|aihub|knowledge|moon|mercury|crawler|network|community|creator|game|brand","reply":"short confirmation in ${lang}"}
- {"type":"browser_search","query":"web search keywords","reply":"short confirmation in ${lang}"}
- {"type":"set_theme","theme":"dark"|"light","reply":"short confirmation in ${lang}"}
- {"type":"none"}`;

  try {
    const authUser = getSessionUser(req);
    if (oneAiRouter.hasAnyUsableEngine()) {
      const unifiedMessages: UnifiedMessage[] = [
        { role: 'system', content: systemPrompt },
        ...history.map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: text },
      ];
      const routed = await oneAiRouter.executeUnifiedTurn({
        requestId: `agcmd_${Date.now()}`,
        userId: authUser?.id || null,
        subjectKey: authUser?.id ? `user:${authUser.id}` : `ip:${req.ip || 'unknown'}`,
        userTier: isOneAiAdmin(authUser) ? 'admin' : authUser ? 'free' : 'guest',
        prompt: text,
        messages: unifiedMessages,
        mode: 'agent-command',
        requiresStructuredOutput: true,
        maxTokens: 320,
        stream: false,
      });
      const raw = (routed.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (routed.success && jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed && typeof parsed.type === 'string') {
          return res.json({ success: true, action: parsed });
        }
      }
    }

    if (aiGateway.hasLiveEngine()) {
      const resolvedModelId = aiGateway.getChatModelId();
      const result = await aiGateway.generateContent(resolvedModelId, text, systemPrompt, undefined, history, undefined, { mode: 'agent-command' });
      const raw = (result.content || '').trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (result.success && jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed && typeof parsed.type === 'string') {
          return res.json({ success: true, action: parsed });
        }
      }
    }
  } catch {
    // non-fatal
  }
  return res.json({ success: true, action: { type: 'none' } });
});

app.get(['/api/ai/dialects', '/api/one-ai/dialects'], (_req, res) => {
  res.json({ success: true, profiles: DIALECT_PROFILES });
});

app.post(['/api/ai/translate', '/api/one-ai/translate'], async (req, res) => {
  const { text, targetLang = 'English', sourceLang = 'auto', dialectProfile, register, context, explanationLang, glossary } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ success: false, error: 'Text required' });
  const tr = await translateStructured({
    text: String(text),
    targetLang: String(targetLang),
    sourceLang: typeof sourceLang === 'string' ? sourceLang : 'auto',
    dialectProfile: typeof dialectProfile === 'string' ? dialectProfile : undefined,
    register: normalizeRegister(register),
    contextMessages: Array.isArray(context) ? context : undefined,
    explanationLang: explanationLang === 'en' || explanationLang === 'ar' ? explanationLang : 'zh',
    glossary: Array.isArray(glossary) ? (glossary as GlossaryEntry[]) : undefined,
  });
  if (tr.success) {
    res.json({
      success: true,
      translation: tr.translation,
      detectedSourceLang: tr.detectedSourceLang,
      detectedDialect: tr.detectedDialect || '',
      standardEquivalent: tr.standardEquivalent || '',
      dialectVariant: tr.dialectVariant || '',
      phonetic: tr.phonetic || '',
      nuanceNote: tr.nuanceNote || '',
      registerUsed: tr.registerUsed,
      engineUsed: tr.engineUsed,
      latencyMs: tr.latencyMs,
      cached: tr.cached,
      appliedGlossaryTerms: tr.appliedGlossaryTerms,
    });
  } else {
    res.status(tr.code === 'unconfigured' ? 503 : 502).json({
      success: false,
      code: tr.code || 'upstream_error',
      error: 'ONE AI 翻译这会儿没出来，你再点一次试试。',
    });
  }
});

app.post(['/api/ai/translate/stream', '/api/one-ai/translate/stream'], async (req, res) => {
  const { text, targetLang = 'English', sourceLang = 'auto', dialectProfile, register, context, explanationLang, glossary } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ success: false, error: 'Text required' });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const abortController = new AbortController();
  const onDisconnect = () => {
    if (!res.writableEnded) abortController.abort();
  };
  req.on('aborted', onDisconnect);
  res.on('close', onDisconnect);

  const sendSse = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await translateStructuredStream(
      {
        text: String(text).trim(),
        targetLang: String(targetLang),
        sourceLang: typeof sourceLang === 'string' ? sourceLang : 'auto',
        dialectProfile: typeof dialectProfile === 'string' ? dialectProfile : undefined,
        register: normalizeRegister(register),
        contextMessages: Array.isArray(context) ? context : undefined,
        explanationLang: explanationLang === 'en' || explanationLang === 'ar' ? explanationLang : 'zh',
        glossary: Array.isArray(glossary) ? (glossary as GlossaryEntry[]) : undefined,
        signal: abortController.signal,
      },
      ({ stage, result }) => sendSse(stage, result)
    );
    if (!abortController.signal.aborted) sendSse('done', { ok: true });
  } catch (err: any) {
    if (!abortController.signal.aborted) {
      sendSse('error', { success: false, error: err?.message || 'Translation stream failed' });
    }
  } finally {
    req.off('aborted', onDisconnect);
    res.off('close', onDisconnect);
    if (!res.writableEnded) res.end();
  }
});

function wrapPcm24kAsWav(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

/**
 * Unwraps RIFF/WAVE if the TTS model already returned a complete WAV container
 * (preventing double-WAV header corruption!), then normalizes active-speech RMS
 * to a fixed conversational loudness (-15.5 dBFS) with smooth soft-limiting and
 * fade-in/out so AI voice volume never fluctuates ("不忽大忽小").
 */
function normalizeTtsAudioToSteadyWav(rawBuf: Buffer, fallbackSampleRate = 24000, fallbackChannels = 1): Buffer {
  let pcm = rawBuf;
  let sampleRate = fallbackSampleRate;
  let channels = fallbackChannels;
  let bitsPerSample = 16;

  // Detect existing RIFF/WAVE container and extract genuine PCM payload
  if (
    rawBuf.length >= 44 &&
    rawBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawBuf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    let offset = 12;
    while (offset + 8 <= rawBuf.length) {
      const chunkId = rawBuf.subarray(offset, offset + 4).toString('ascii');
      const chunkSize = rawBuf.readUInt32LE(offset + 4);
      const dataStart = offset + 8;
      if (chunkId === 'fmt ' && dataStart + 16 <= rawBuf.length) {
        channels = rawBuf.readUInt16LE(dataStart + 2) || fallbackChannels;
        sampleRate = rawBuf.readUInt32LE(dataStart + 4) || fallbackSampleRate;
        bitsPerSample = rawBuf.readUInt16LE(dataStart + 14) || 16;
      } else if (chunkId === 'data') {
        const end = Math.min(rawBuf.length, dataStart + chunkSize);
        pcm = rawBuf.subarray(dataStart, end);
        break;
      }
      offset = dataStart + chunkSize + (chunkSize % 2);
    }
  }

  // Only normalize standard 16-bit PCM; if unusual bit depth, return clean buffer directly
  if (bitsPerSample !== 16 || pcm.length < 4) {
    return rawBuf.subarray(0, 4).toString('ascii') === 'RIFF'
      ? rawBuf
      : wrapPcm24kAsWav(pcm, sampleRate, channels);
  }

  const sampleCount = Math.floor(pcm.length / 2);
  let sumSq = 0;
  let activeCount = 0;
  let peak = 0;

  for (let i = 0; i < sampleCount; i++) {
    const s = pcm.readInt16LE(i * 2) / 32768;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    // Count active speech samples above -42 dBFS (~0.008) so pauses don't skew gain
    if (abs > 0.008) {
      sumSq += s * s;
      activeCount += 1;
    }
  }

  const normalizedPcm = Buffer.allocUnsafe(sampleCount * 2);
  const activeRms = activeCount > 64 ? Math.sqrt(sumSq / activeCount) : 0;
  // Lock steady target loudness to -15.5 dBFS RMS (~0.168)
  const targetRms = 0.168;
  const gain = activeRms > 0.003 ? Math.max(0.35, Math.min(3.2, targetRms / activeRms)) : 1.0;
  const ceiling = 0.88;
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.008), Math.floor(sampleCount / 4));

  for (let i = 0; i < sampleCount; i++) {
    let v = (pcm.readInt16LE(i * 2) / 32768) * gain;
    const abs = Math.abs(v);
    if (abs > 0.72) {
      v = Math.sign(v) * (0.72 + (ceiling - 0.72) * Math.tanh((abs - 0.72) / (ceiling - 0.72)));
    }
    if (i < fadeSamples) {
      v *= i / fadeSamples;
    } else if (i >= sampleCount - fadeSamples) {
      v *= (sampleCount - 1 - i) / fadeSamples;
    }
    const clamped = Math.max(-0.98, Math.min(0.98, v));
    normalizedPcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  return wrapPcm24kAsWav(normalizedPcm, sampleRate, channels);
}

const VALID_COMPANION_EMOTIONS = new Set([
  'calm',
  'happy',
  'excited',
  'curious',
  'concerned',
  'empathetic',
  'playful',
  'focused',
  'thinking',
]);

function normalizeCompanionEmotion(raw?: string | null): string {
  const norm = (raw || '').trim().toLowerCase();
  if (!norm) return 'calm';
  if (norm === 'cheerful' || norm === 'affectionate' || norm === 'joy' || norm === 'warm') return 'happy';
  if (norm === 'sad' || norm === 'tender' || norm === 'caring') return 'empathetic';
  if (norm === 'frustrated') return 'empathetic';
  if (norm === 'skeptical') return 'thinking';
  if (VALID_COMPANION_EMOTIONS.has(norm)) return norm;
  return 'calm';
}

function getCompanionEmotionReason(emotion: string, isZh: boolean): string {
  switch (emotion) {
    case 'empathetic':
      return isZh ? '温柔共情与照料' : 'Warm care & empathy';
    case 'excited':
      return isZh ? '充满活力与共鸣' : 'Energetic enthusiasm';
    case 'happy':
      return isZh ? '轻快愉悦陪伴' : 'Warm & cheerful';
    case 'playful':
      return isZh ? '俏皮轻松互动' : 'Light-hearted playfulness';
    case 'curious':
      return isZh ? '好奇探索追问' : 'Curious & inquisitive';
    case 'concerned':
      return isZh ? '认真关切留意' : 'Attentive concern';
    case 'focused':
      return isZh ? '专注执行任务' : 'Focused execution';
    case 'thinking':
      return isZh ? '深度思考梳理' : 'Thoughtful reasoning';
    default:
      return isZh ? '平静稳定陪伴' : 'Calm & attentive';
  }
}

function convertInlineActionToToolCall(act: Record<string, any>): { name: string; args: Record<string, unknown> } | null {
  const type = typeof act?.type === 'string' ? act.type : '';
  if (!type || type === 'none') return null;
  if (type === 'set_theme' && (act.theme === 'dark' || act.theme === 'light')) {
    return { name: 'control_appearance', args: { theme: act.theme } };
  }
  if (type === 'set_language' && (act.lang === 'zh' || act.lang === 'en')) {
    return { name: 'control_appearance', args: { language: act.lang } };
  }
  if (type === 'navigate_tab' && typeof act.tab === 'string') {
    return { name: 'navigate_to_space', args: { space: act.tab } };
  }
  if (type === 'play_music') {
    return {
      name: 'control_music_player',
      args: act.control
        ? { action: act.control === 'prev' ? 'previous' : act.control }
        : { action: 'play_query', query: act.query || '' },
    };
  }
  if (type === 'watch_documentary' && typeof act.query === 'string') {
    return {
      name: 'watch_cinema_video',
      args: { query: act.query, platform: act.platform || 'all', autoPlay: true },
    };
  }
  if (type === 'open_book' && typeof act.query === 'string') {
    return { name: 'open_book_action', args: { query: act.query, action: 'read' } };
  }
  if (type === 'browser_search' && typeof act.query === 'string') {
    return { name: 'browser_and_search', args: { mode: 'search', query: act.query } };
  }
  if (type === 'search_movies' && typeof act.query === 'string') {
    return { name: 'search_movies', args: { query: act.query } };
  }
  if (type === 'fly_to' && typeof act.lat === 'number' && typeof act.lng === 'number') {
    return {
      name: 'control_earth_globe',
      args: { action: 'fly_to', lat: act.lat, lng: act.lng, placeName: act.place || '' },
    };
  }
  return null;
}

function sanitizeCompanionReply(rawText: string): {
  cleanReply: string;
  extractedEmotion: string | null;
  extractedToolCalls: Array<{ name: string; args: Record<string, unknown> }>;
} {
  let extractedEmotion: string | null = null;
  const extractedToolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const stripped = (rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<(?:think|thought)>[\s\S]*$/i, '')
    .replace(/\[\[(?:EMO|EMOTION):([a-z_-]+)\]\]\s*/gi, (_all, tag: string) => {
      extractedEmotion = normalizeCompanionEmotion(tag);
      return '';
    })
    .replace(/\[\[ACTION:([\s\S]*?)\]\]\s*/gi, (_all, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr);
        const mapped = convertInlineActionToToolCall(parsed);
        if (mapped) extractedToolCalls.push(mapped);
      } catch {
        // ignore malformed inline action directive
      }
      return '';
    })
    .replace(/\[\[(?:EMO|EMOTION)(?::[a-z_-]*)?\]?\]?$/i, '')
    .replace(/^\s*\n+/, '')
    .trim();
  // 幻觉动作标记（2026-11-30 Boss 截图实证）：[[BROWSER_ACTION: search query="..." ...]]
  // 此前没人解析 → 原样漏进正文 + 「查好了」假完成。这里解析成真工具调用
  // （browser_and_search/open_browser 由前端真执行，小浏览器/工作台实时可视化），
  // 标记从正文剥掉；动作还没跑之前把完成声称改成进行时。
  const markerParsed = parseActionMarkers(stripped);
  const pendingKinds: Array<'search' | 'open'> = [];
  for (const action of markerParsed.actions) {
    const mapped = markerActionToCompanionToolCall(action);
    if (mapped) {
      extractedToolCalls.push(mapped);
      pendingKinds.push(action.kind);
    }
  }
  const markerClean = stripInternalMarkers(markerParsed.cleanText);
  const plain = sanitizeAiPlainReply(markerClean, { preserveCodeBlocks: false }) || markerClean.trim();
  const spoken = pendingKinds.length > 0 ? neutralizePrematureActionClaims(plain, pendingKinds) : plain;
  // 保密锁交付过滤（2026-12-04 E30 补漏）：伙伴通道此前只剥 [[标记]]，裸标记名与提示词回吐
  // 能穿透到文字/语音交付；命中机密形态整段换统一拒绝（与 AI 中心文字通道同口径）。
  const cleanReply = filterConfidentialityLeak(spoken).text;
  return { cleanReply, extractedEmotion, extractedToolCalls };
}

function extractDeterministicFallbackTools(
  cleanPrompt: string,
  normalizedPrompt: string,
  histArray: Array<{ role: 'user' | 'assistant'; content: string }>,
  isZh: boolean,
  isHypotheticalOrDiscussion: boolean
): {
  tools: Array<{ name: string; args: Record<string, unknown> }>;
  instantReply: string;
} {
  const tools: Array<{ name: string; args: Record<string, unknown> }> = [];
  let instantReply = '';
  if (isHypotheticalOrDiscussion) return { tools, instantReply };

  const wantsDark = /(?:深色|暗黑|夜间|暗色|dark\s*mode|night\s*mode)/i.test(normalizedPrompt);
  const wantsLight = /(?:浅色|亮色|白天|日间|light\s*mode|day\s*mode)/i.test(normalizedPrompt);
  if (wantsDark) tools.push({ name: 'control_appearance', args: { theme: 'dark' } });
  else if (wantsLight) tools.push({ name: 'control_appearance', args: { theme: 'light' } });

  const instant = parseInstantAgentAction(cleanPrompt, isZh, histArray);
  if (instant && instant.type !== 'none') {
    if (instant.type === 'set_theme' && !tools.some((t) => t.name === 'control_appearance')) {
      tools.push({ name: 'control_appearance', args: { theme: instant.theme } });
    } else if (instant.type === 'set_language') {
      tools.push({ name: 'control_appearance', args: { language: instant.lang } });
    } else if (instant.type === 'navigate_tab') {
      tools.push({ name: 'navigate_to_space', args: { space: instant.tab } });
    } else if (instant.type === 'play_music') {
      tools.push({
        name: 'control_music_player',
        args: instant.control
          ? { action: instant.control === 'prev' ? 'previous' : instant.control }
          : { action: 'play_query', query: instant.query },
      });
    } else if (instant.type === 'watch_documentary') {
      tools.push({ name: 'watch_cinema_video', args: { query: instant.query, platform: instant.platform, autoPlay: true } });
    } else if (instant.type === 'open_book') {
      tools.push({ name: 'open_book_action', args: { query: instant.query, action: 'read' } });
    } else if (instant.type === 'browser_search') {
      tools.push({ name: 'browser_and_search', args: { mode: 'search', query: instant.query } });
    } else if (instant.type === 'search_movies') {
      tools.push({ name: 'search_movies', args: { query: instant.query } });
    } else if (instant.type === 'fly_to') {
      tools.push({
        name: 'control_earth_globe',
        args: { action: 'fly_to', lat: instant.lat, lng: instant.lng, placeName: instant.place },
      });
    }
    if (instant.reply) instantReply = instant.reply;
  }

  // 里程碑① 工具中心：确定性工具已登记进注册表，产出过参数校验（规则逻辑保留，现状产出全过）
  const validatedTools = tools.filter((t) => validateToolCallByName(t.name, t.args).ok);
  return { tools: validatedTools, instantReply };
}

function mergeCompanionToolCalls(
  base: Array<{ name: string; args: Record<string, unknown> }>,
  extra: Array<{ name: string; args: Record<string, unknown> }>
): Array<{ name: string; args: Record<string, unknown> }> {
  const merged = [...base];
  const seen = new Set(base.map((t) => `${t.name}:${JSON.stringify(t.args || {})}`));
  for (const t of extra) {
    const sig = `${t.name}:${JSON.stringify(t.args || {})}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      merged.push(t);
    }
  }
  return merged;
}

app.post(['/api/ai/companion-turn', '/api/one-ai/companion-turn'], async (req, res) => {
  const {
    prompt,
    lang = 'zh',
    pageContext,
    history,
    sessionId: requestedSessionId,
    profileKey: rawProfileKey,
    taskId: rawTaskId,
  } = req.body || {};

  const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!cleanPrompt) {
    return res.status(400).json({ success: false, error: 'Prompt is required' });
  }

  const authUser = getAuthUser(req);
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof rawProfileKey === 'string' ? rawProfileKey : undefined, extractMemoryToken(req));
  const histArray = normalizeConversationHistory(history);
  const formattedPageContext = pageContext
    ? formatPageContextForModel(withAuthPageContext(pageContext as LivePageContextSummary | string, authUser as any) as LivePageContextSummary | string)
    : undefined;

  const companionResearchContext = (await buildTextResearchContext(cleanPrompt)).context;
  // 里程碑③：带 taskId 续跑时把任务状态摘要喂进上下文
  const requestedTaskId = isTextToolsEnabled() ? sanitizeClientTaskId(rawTaskId) : undefined;
  const resumableTask = requestedTaskId ? getAgentTask(requestedTaskId) : null;
  const taskStateSummary =
    resumableTask && resumableTask.userId === userId && isResumableTaskStatus(resumableTask.status)
      ? buildTaskStateSummary(resumableTask)
      : undefined;
  const ctx = prepareDialogueContext({
    userId,
    userDisplayName: authUser?.displayName || authUser?.username,
    sessionId: typeof requestedSessionId === 'string' ? requestedSessionId : undefined,
    channel: 'voice',
    prompt: cleanPrompt,
    mode: 'voice-agent',
    clientHistory: histArray,
    pageContext: [formattedPageContext, companionResearchContext].filter(Boolean).join('\n\n') || undefined,
    companionPersona: companionPersonaForMemberNumber((authUser as any)?.memberNumber || (authUser as any)?.earthId),
    // 人格状态机（第二阶段）：伙伴身份（开关关时不读不写状态）
    memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
    taskStateSummary,
  });

  const isZh = lang === 'zh' || ctx.intent.isZh;
  const isHypotheticalOrDiscussion = isConversationalFramingNotCommand(cleanPrompt, ctx.mergedHistory);
  const recalledPayload = ctx.recalledMemories.map((m) => ({
    id: m.id,
    category: m.category,
    summary: m.summary,
  }));

  const companionTurnStartedAt = Date.now();
  const emitCompanionResponse = (payload: {
    model: string;
    reply: string;
    emotion: string;
    emotionIntensity: number;
    emotionReason: string;
    toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
    taskId?: string;
    taskStatus?: string;
    traceId?: string;
    confirmRequest?: { tool: string; summary: string; confirmToken: string };
  }) => {
    // 标记泄漏修复（2026-11-30）：清洗后为空时绝不回退原文（原文可能全是内部标记），只回退纯文本清洗版
    const cleanReply =
      sanitizeCompanionReply(payload.reply).cleanReply ||
      sanitizeAiPlainReply(payload.reply, { preserveCodeBlocks: false });
    // 分段计时（2026-11-30 延迟排查）：伙伴接口每轮总耗时+路径，生产日志可直接量首字/总耗时
    console.log(JSON.stringify({ tag: 'chat-latency', path: 'companion', model: payload.model, totalMs: Date.now() - companionTurnStartedAt }));
    const savedMemories = persistTurnAndExtractMemories({
      ctx,
      rawUserInput: cleanPrompt,
      assistantReply: cleanReply,
      modelLabel: payload.model,
    });
    return res.json({
      success: true,
      model: payload.model,
      reply: cleanReply,
      emotion: payload.emotion,
      emotionIntensity: payload.emotionIntensity,
      emotionReason: payload.emotionReason,
      toolCalls: payload.toolCalls,
      sessionId: ctx.session.id,
      intent: ctx.intent.kind,
      recalledMemories: recalledPayload,
      savedMemories,
      // 里程碑③：任务 id/状态/确认请求（旧客户端忽略）
      ...(payload.taskId ? { taskId: payload.taskId, taskStatus: payload.taskStatus } : {}),
      ...(payload.traceId ? { traceId: payload.traceId } : {}),
      ...(payload.taskStatus === 'waiting_confirm' ? { waitingConfirm: true } : {}),
      ...(payload.confirmRequest ? { confirmRequest: payload.confirmRequest } : {}),
    });
  };

  // 1. Exact deterministic precision solver fast-path (<1ms)
  if (!cleanPrompt.includes('\n')) {
    const exact = solvePrecisionQuery(ctx.intent.normalizedInput, isZh);
    if (exact) {
      return emitCompanionResponse({
        model: 'one-precision-solver',
        reply: exact.answer,
        emotion: 'focused',
        emotionIntensity: 0.72,
        emotionReason: isZh ? '精确计算' : 'Exact calculation',
        toolCalls: [],
      });
    }
  }

  // 2. Explicit memory command / recall / delete goes straight through SQLite memory store
  if (ctx.intent.kind === 'memory_management') {
    const memAns = await generateContextAwareFallbackReply(ctx, 'voice-agent');
    return emitCompanionResponse({
      model: `one-${memAns.source}`,
      reply: memAns.text,
      emotion: 'happy',
      emotionIntensity: 0.78,
      emotionReason: getCompanionEmotionReason('happy', isZh),
      toolCalls: [],
    });
  }

  // 纯聊天快速通道（2026-11-30 延迟排查）：伙伴接口此前没有快速通道，
  // 「你好」也要进自主执行引擎（全量工具+多轮决策+候选串行重试），实测 15–20 秒。
  // 问候/闲聊/简单问答跳过执行引擎，直接走下方 Gemini 链路（lite 优先、候选收紧）；
  // 动作/资料类、深度一律不走快速通道，与文字通道口径一致。
  // 2026-12-03 对齐文字通道口径：前端每轮都带 taskId，按「带 taskId 就不走快道」
  // 会让真实用户永远走慢引擎；续跑任务口径同日再改：只有等确认或用户明确说继续
  // 才挡快道，未完成任务不再吞普通聊天（打字慢根治）。
  const plainChatFastLane =
    !taskBlocksFastLane(resumableTask, cleanPrompt) &&
    isPlainConversationalTurn({
      prompt: cleanPrompt,
      intentKind: ctx.intent.kind,
      complexity: ctx.intent.complexity,
    });
  // 纯社交问候即时答（与文字通道同一守卫：会话刚开始、无进行中话题才命中）
  if (
    ctx.intent.kind === 'casual_greeting' &&
    !ctx.session.activeTopic &&
    ctx.mergedHistory.length <= 2
  ) {
    const banter = matchPureSocialBanter(cleanPrompt, isZh);
    if (banter) {
      console.log(JSON.stringify({ tag: 'chat-latency', path: 'companion-banter', totalMs: Date.now() - companionTurnStartedAt }));
      return emitCompanionResponse({
        model: 'one-instant-companion',
        reply: banter,
        emotion: 'happy',
        emotionIntensity: 0.78,
        emotionReason: getCompanionEmotionReason('happy', isZh),
        toolCalls: [],
      });
    }
  }

  const ai = getGeminiClient();
  const { tools: detTools, instantReply } = extractDeterministicFallbackTools(
    cleanPrompt,
    ctx.intent.normalizedInput,
    ctx.mergedHistory,
    isZh,
    isHypotheticalOrDiscussion
  );

  // 里程碑② 自主执行引擎（ONE_AI_TEXT_TOOLS 开启时）：多步调工具；失败回退下方现有链路。
  // 确定性单动作即时回复仍优先（规则命中省一次模型调用），与架构「规则先验」一致。
  if (isTextToolsEnabled() && !isHypotheticalOrDiscussion && !plainChatFastLane && !(detTools.length === 1 && instantReply)) {
    // 伙伴 Agent 后台脱钩（2026-12-01）：同文字通道，断开后后台跑完并主动汇报
    const agentResult = await runPartnerAgentTask({
      userId,
      subjectKey: authUser?.id ? `user:${authUser.id}` : `ip:${req.ip || 'unknown'}`,
      userTier: isOneAiAdmin(authUser) ? 'admin' : authUser ? 'free' : 'guest',
      memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
      // 人格状态机（第二阶段）：罢工门伙伴 id（开关关时不查状态）
      personaId: resolveCompanionPersonaId({ memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId }),
      authUserId: authUser?.id,
      urlProfileKey: typeof rawProfileKey === 'string' ? rawProfileKey : '',
      lang: isZh ? 'zh' : 'en',
      sessionId: ctx.session.id,
      prompt: cleanPrompt,
      systemPrompt: ctx.systemPrompt,
      history: ctx.mergedHistory,
      mode: 'voice-agent',
      intentComplexity: ctx.intent.complexity,
      intentKind: ctx.intent.kind,
      maxTokens: ctx.resolvedMaxTokens,
      hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
      taskId: requestedTaskId,
      extraServerHandlers: {
        search_movies: async (args) => {
          const tmdbKey = store.tmdbApiKey();
          const q = String(args.query || '').trim();
          if (!tmdbKey) return { ok: false, error: '视频中心目录还没配置好，暂时搜不了。' };
          if (!q) return { ok: false, error: '没说要搜什么片。' };
          try {
            const found = await searchTmdbForAi(tmdbKey, q, 'zh');
            const movies = found.map((r) => ({
              id: r.id,
              mediaType: r.mediaType,
              title: r.title,
              year: r.year,
              posterUrl: r.posterUrl,
              rating: r.rating,
            }));
            return {
              ok: true,
              movies,
              summary:
                movies.length > 0
                  ? movies.map((m, i) => `${i + 1}.《${m.title}》(${m.year || '年份未知'}，评分 ${m.rating || '暂无'})`).join('；')
                  : '目录里没有搜到匹配的作品。',
            };
          } catch {
            return { ok: false, error: '搜剧没成功，稍后再试。' };
          }
        },
      },
    }, { isDetached: () => res.closed || res.destroyed }).catch((err: any) => {
      console.warn('[agent-executor] companion branch failed, falling back:', err?.message || err);
      return null;
    });

    if (agentResult && agentResult.success && agentResult.reply.trim()) {
      const mergedTools = mergeCompanionToolCalls(agentResult.clientToolCalls, detTools);
      const emotion = mergedTools.length > 0 || agentResult.steps.length > 0 ? 'focused' : 'calm';
      return emitCompanionResponse({
        model: 'ONE AI',
        reply: agentResult.reply,
        emotion,
        emotionIntensity: 0.78,
        emotionReason: getCompanionEmotionReason(emotion, isZh),
        toolCalls: mergedTools,
        taskId: agentResult.taskId,
        taskStatus: agentResult.taskStatus,
        traceId: agentResult.traceId,
        confirmRequest: agentResult.confirmRequest,
      });
    }
  }

  // Only attach heavy UI action tool schemas when the prompt actually hints at app control/memory/navigation;
  // pure Q&A runs ~2-3x faster and avoids empty tool-only responses.
  const promptNeedsActionTools =
    !isHypotheticalOrDiscussion &&
    (detTools.length > 0 ||
      /(?:打开|切换|跳转|进入|去|回主页|返回主页|播放|放一?首|放歌|听歌|暂停|停止播放|下一首|上一首|切歌|音量|静音|看书|找书|搜书|读书|看电影|纪录片|影院|搜剧|找片|找电影|找电视剧|推荐.*(?:电影|电视剧|剧|片)|飞到|定位到|深色|浅色|夜间模式|暗黑|语言切|切换语言|记住|记得|发消息|打电话|语音通话|视频通话|发帖|写文章|点开|点击|滚动|open\s+|switch\s+to|go\s+to|play\s+|pause|resume|stop\s+music|next\s+song|volume|mute|dark\s+mode|light\s+mode|fly\s+to|remember\s+that|call\s+|message\s+)/i.test(
        cleanPrompt
      ));

  const actionToolDeclarations = getVoiceToolDeclarations().filter((t) => t.name !== 'set_companion_emotion');

  // 3. Fast & accurate Gemini path when GEMINI_API_KEY is configured (also handles user corrections accurately)
  if (ai) {
    try {
      const contents = [
        ...ctx.mergedHistory.slice(-10).map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }],
        })),
        { role: 'user', parts: [{ text: companionResearchContext ? `${cleanPrompt}\n\n${companionResearchContext}` : cleanPrompt }] },
      ];

      const callModel = async (modelName: string) => {
        const isGemini4 = modelName.startsWith('gemini-4-');
        const supportsThinkingLevel = isGemini4 || modelName.startsWith('gemini-3.1-');
        const needsDeeperThinking =
          ctx.intent.complexity === 'deep' ||
          /(?:证明|推导|算法|代码|bug|架构|比较|对比|为什么|原理|计算|方程|分析|翻译并解释|explain why|prove|debug|compare|analyze)/i.test(
            cleanPrompt
          );
        const controller = new AbortController();
        // 快速通道单候选只等 4 秒：闲聊不值得等最强模型，慢候选尽早放弃换下一个
        const timer = setTimeout(() => controller.abort(), plainChatFastLane ? 4000 : 8500);
        try {
          const cfg: Record<string, any> = {
            systemInstruction: buildCompanionSystemInstruction(
              lang,
              (pageContext && typeof pageContext === 'object' ? pageContext : null) as LivePageContextSummary | null,
              ctx.recalledMemories
            ),
            abortSignal: controller.signal,
          };
          if (supportsThinkingLevel) {
            cfg.thinkingConfig = {
              thinkingLevel: isGemini4
                ? needsDeeperThinking
                  ? ThinkingLevel.MEDIUM
                  : ThinkingLevel.LOW
                : ThinkingLevel.MINIMAL,
            };
          }
          if (promptNeedsActionTools && actionToolDeclarations.length > 0) {
            cfg.tools = [{ functionDeclarations: actionToolDeclarations }];
          }
          if (!isGemini4) {
            cfg.temperature = ctx.intent.complexity === 'deep' ? 0.35 : 0.55;
            cfg.maxOutputTokens = 768;
          }
          return await ai.models.generateContent({
            model: modelName,
            contents,
            config: cfg,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      const floatingStartedAt = Date.now();
      const floatingCfg = getBossAiModulesConfig().floating;
      const configuredPrimary =
        floatingCfg.textModel && floatingCfg.textModel !== 'one-ai-router'
          ? floatingCfg.textModel
          : UNIFIED_PRIMARY_MODEL;
      const configuredFallback =
        floatingCfg.fallbackModel && floatingCfg.fallbackModel !== 'one-ai-router'
          ? floatingCfg.fallbackModel
          : UNIFIED_LITE_MODEL;
      const rawCandidates = Array.from(
        new Set(
          // 快速通道把 lite 排前面（首字最快），问候闲聊不需要最强模型
          plainChatFastLane
            ? [
                UNIFIED_LITE_MODEL,
                'gemini-3.5-flash-lite',
                'gemini-helium',
                configuredFallback,
                configuredPrimary,
                'gemini-4-hydrogen',
                UNIFIED_PRIMARY_MODEL,
              ]
            : [
                configuredPrimary,
                configuredFallback,
                UNIFIED_LITE_MODEL,
                'gemini-helium',
                'gemini-3.5-flash-lite',
                'gemini-4-hydrogen',
                UNIFIED_PRIMARY_MODEL,
              ]
        )
      );
      const companionCandidates = rawCandidates.filter((m) => !isGeminiModelInCooldown(m));
      const finalCandidates = (
        companionCandidates.length > 0
          ? companionCandidates
          : ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']
      ).slice(0, plainChatFastLane ? 2 : undefined);
      let activeModel = finalCandidates[0];
      let response: any = null;
      let lastCompanionErr: any = null;
      if (floatingCfg.textProvider !== 'one-ai-router' && floatingCfg.textModel !== 'one-ai-router') {
        for (const candidate of finalCandidates) {
          try {
            activeModel = candidate;
            response = await callModel(candidate);
            recordBossModuleAiEvent('floating', {
              provider: 'Gemini',
              model: candidate,
              voice: floatingCfg.voiceName,
              latencyMs: Date.now() - floatingStartedAt,
              status: candidate === finalCandidates[0] ? 'ok' : 'fallback',
            });
            break;
          } catch (err: any) {
            recordGeminiModelFailure(candidate, err);
            lastCompanionErr = err;
          }
        }
      }
      if (!response) {
        throw lastCompanionErr || new Error('Companion model unavailable');
      }

      const rawCalls = response.functionCalls || [];
      let emotion = 'calm';
      let emotionIntensity = 0.72;
      let emotionReason = '';
      const clientToolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
      const serverResolvedFacts: string[] = [];

      for (const c of rawCalls) {
        const name = c.name || '';
        const args = (c.args || {}) as Record<string, unknown>;
        if (name === 'set_companion_emotion') {
          if (typeof args.emotion === 'string') emotion = normalizeCompanionEmotion(args.emotion);
          if (typeof args.intensity === 'number') emotionIntensity = args.intensity;
          if (typeof args.reason === 'string') emotionReason = args.reason;
        } else if (name === 'recall_or_save_memory') {
          const act = String(args.action || 'recall');
          const queryOrContent = String(args.queryOrContent || '').trim();
          if (act === 'save' && queryOrContent) {
            aiMemoryStore.upsertMemory({
              userId,
              category: 'fact',
              canonicalKey: `companion:${queryOrContent.slice(0, 16)}`,
              summary: queryOrContent,
              keywords: queryOrContent,
              confidence: 0.96,
              importance: 9,
              sourceSessionId: ctx.session.id,
              sourceQuote: cleanPrompt,
              replacesConflictingKey: true,
            });
          }
        } else if (name === 'lookup_live_knowledge') {
          const q = String(args.query || '').trim();
          const exact = q ? solvePrecisionQuery(q, isZh) : null;
          if (exact) serverResolvedFacts.push(exact.answer);
        } else if (name) {
          if (
            isHypotheticalOrDiscussion &&
            (name === 'navigate_to_space' ||
              name === 'control_music_player' ||
              name === 'watch_cinema_video' ||
              name === 'open_book_action')
          ) {
            continue;
          }
          clientToolCalls.push({ name, args });
        }
      }

      const sanitizedGemini = sanitizeCompanionReply((response.text || '').trim() || serverResolvedFacts[0] || '');
      if (emotion === 'calm' && sanitizedGemini.extractedEmotion) {
        emotion = sanitizedGemini.extractedEmotion;
      }
      const mergedGeminiTools = isHypotheticalOrDiscussion
        ? clientToolCalls
        : mergeCompanionToolCalls(clientToolCalls, sanitizedGemini.extractedToolCalls);
      const replyText =
        sanitizedGemini.cleanReply ||
        (mergedGeminiTools.length > 0 ? (isZh ? '好的，已经为你安排好了。' : 'All set for you.') : '');

      if (replyText) {
        return emitCompanionResponse({
          model: activeModel,
          reply: replyText,
          emotion,
          emotionIntensity,
          emotionReason: emotionReason || getCompanionEmotionReason(emotion, isZh),
          toolCalls: mergedGeminiTools,
        });
      }
    } catch (e2: any) {
      console.warn('[companion-turn] Gemini fallback triggered:', e2?.message || e2);
    }
  }

  // 4. Unified ONE AI Router -> DeepSeek / Ollama / Context Orchestrator path
  try {
    let replyText = '';
    let activeModel = 'ONE AI';
    let extractedEmotion: string | null = null;
    let extractedTools: Array<{ name: string; args: Record<string, unknown> }> = [];

    let routerAttempted = false;
    // 已经上网查到资料时，不走"正在用浏览器搜索"的即时回复，要让模型根据查到的结果真正回答
    const hasResearchAnswer = Boolean(companionResearchContext) && detTools.some((t) => t.name === 'browser_and_search');
    if (!hasResearchAnswer && detTools.length === 1 && instantReply && !isHypotheticalOrDiscussion) {
      replyText = instantReply;
      activeModel = 'one-instant-companion';
    } else if (oneAiRouter.hasAnyUsableEngine()) {
      routerAttempted = true;
      const unifiedMessages: UnifiedMessage[] = [];
      if (ctx.systemPrompt) unifiedMessages.push({ role: 'system', content: ctx.systemPrompt });
      for (const h of ctx.mergedHistory.slice(-10)) {
        if (h?.content) unifiedMessages.push({ role: h.role, content: h.content });
      }
      unifiedMessages.push({ role: 'user', content: cleanPrompt });
      const routerController = new AbortController();
      const routerTimer = setTimeout(() => routerController.abort(), 9000);
      try {
        const routed = await oneAiRouter.executeUnifiedTurn({
          requestId: `comp_${Date.now().toString(36)}`,
          userId: authUser?.id || null,
          subjectKey: authUser?.id ? `user:${authUser.id}` : `ip:${req.ip || 'unknown'}`,
          userTier: isOneAiAdmin(authUser) ? 'admin' : authUser ? 'free' : 'guest',
          prompt: cleanPrompt,
          messages: unifiedMessages,
          mode: 'voice-agent',
          hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
          maxTokens: ctx.resolvedMaxTokens,
          stream: false,
          signal: routerController.signal,
          excludeProviders: ai ? ['gemini'] : undefined,
        });
        if (routed.success && routed.content.trim()) {
          const sanitized = sanitizeCompanionReply(routed.content);
          replyText = sanitized.cleanReply;
          extractedEmotion = sanitized.extractedEmotion;
          extractedTools = isHypotheticalOrDiscussion ? [] : sanitized.extractedToolCalls;
          activeModel = 'ONE AI';
        }
      } catch (routerErr: any) {
        console.warn('[companion-turn] router timeout/error:', routerErr?.message || routerErr);
      } finally {
        clearTimeout(routerTimer);
      }
    }

    // Only call aiGateway if oneAiRouter was not already attempted (aiGateway internally delegates to oneAiRouter)
    if (!replyText && !routerAttempted && aiGateway.hasLiveEngine()) {
      activeModel = aiGateway.getChatModelId();
      const gwController = new AbortController();
      const gwTimer = setTimeout(() => gwController.abort(), 7500);
      try {
        const gwRes = await aiGateway.generateContent(
          activeModel,
          cleanPrompt,
          ctx.systemPrompt,
          undefined,
          ctx.mergedHistory.slice(-10),
          ctx.resolvedMaxTokens,
          gwController.signal
        );
        if (gwRes.success && gwRes.content) {
          const sanitized = sanitizeCompanionReply(gwRes.content);
          replyText = sanitized.cleanReply;
          extractedEmotion = sanitized.extractedEmotion;
          extractedTools = isHypotheticalOrDiscussion ? [] : sanitized.extractedToolCalls;
        }
      } catch {
        // fall through to context-aware fallback
      } finally {
        clearTimeout(gwTimer);
      }
    }

    if (!replyText) {
      const fallback = await generateContextAwareFallbackReply(ctx, 'voice-agent');
      const sanitized = sanitizeCompanionReply(fallback.text);
      replyText = sanitized.cleanReply || instantReply || fallback.text;
      if (!extractedEmotion) extractedEmotion = sanitized.extractedEmotion;
      activeModel = `one-${fallback.source}`;
    }

    const mergedTools = isHypotheticalOrDiscussion
      ? []
      : mergeCompanionToolCalls(detTools, extractedTools);

    const toneToEmotion: Record<string, string> = {
      playful: 'playful',
      frustrated: 'empathetic',
      skeptical: 'thinking',
      focused: mergedTools.length > 0 ? 'focused' : 'curious',
      warm: 'happy',
      casual: mergedTools.length > 0 ? 'focused' : 'calm',
    };
    const resolvedEmotion =
      extractedEmotion && extractedEmotion !== 'calm'
        ? extractedEmotion
        : toneToEmotion[ctx.intent.toneHint] || 'calm';

    const finalReply =
      replyText ||
      instantReply ||
      (mergedTools.length > 0
        ? isZh
          ? '好的，已经为你安排好啦。'
          : 'All set for you.'
        : '');

    return emitCompanionResponse({
      model: activeModel,
      reply: finalReply,
      emotion: resolvedEmotion,
      emotionIntensity:
        resolvedEmotion === 'empathetic' || resolvedEmotion === 'excited'
          ? 0.86
          : resolvedEmotion === 'calm'
            ? 0.7
            : 0.78,
      emotionReason: getCompanionEmotionReason(resolvedEmotion, isZh),
      toolCalls: mergedTools,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      // 身份锁/保密锁：底层错误只记服务端日志，不露给用户
      error: 'ONE AI 这会儿没接上，你再说一遍，我马上接着。',
    });
  }
});

// High-speed, high-accuracy SSE streaming companion endpoint for Floating ONE AI
app.post(['/api/ai/companion-turn-stream', '/api/one-ai/companion-turn-stream'], async (req, res) => {
  const {
    prompt,
    lang = 'zh',
    pageContext,
    history,
    sessionId: requestedSessionId,
    profileKey: rawProfileKey,
    taskId: rawTaskId,
  } = req.body || {};

  const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!cleanPrompt) {
    return res.status(400).json({ success: false, error: 'Prompt is required' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof (res as any).flushHeaders === 'function') {
    (res as any).flushHeaders();
  }

  let closed = false;
  const reqAbortController = new AbortController();
  // 后台持续运行（2026-12-01 Boss 定版）：智能体任务用独立的 taskAbortController，
  // 用户关页/断线只停掉本请求的流式输出与普通模型链，任务本身在服务器继续跑完，
  // 跑完走主动汇报（见下方 agentResult 处理）。env ONE_AI_PROACTIVE_REPORT=0 回滚
  // 为断线即停（与改动前一致）。
  const taskAbortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
      reqAbortController.abort();
      if (!isOneAiSwitchOn('ONE_AI_PROACTIVE_REPORT')) {
        taskAbortController.abort();
      }
    }
  });

  // 速度修复（2026-11-29）：服务端分段计时（进 done 载荷 + 日志，便于定位慢在哪一段）
  const turnStartedAt = Date.now();
  let firstDeltaAt = 0;
  let turnPath = 'unknown';

  const sendEvent = (payload: Record<string, unknown>) => {
    if (closed || res.writableEnded) return;
    if (payload?.type === 'delta' && !firstDeltaAt) firstDeltaAt = Date.now();
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      closed = true;
    }
  };

  // 首字节心跳：先把连接顶起来，避免中间代理在首个事件前长时间无字节而缓冲/掐断
  try {
    res.write(': connected\n\n');
  } catch {}

  const authUser = getAuthUser(req);
  const userId = resolveAiMemoryOwnerId(authUser?.id, typeof rawProfileKey === 'string' ? rawProfileKey : undefined, extractMemoryToken(req));
  const histArray = normalizeConversationHistory(history);
  const formattedPageContext = pageContext
    ? formatPageContextForModel(withAuthPageContext(pageContext as LivePageContextSummary | string, authUser as any) as LivePageContextSummary | string)
    : undefined;

  const streamResearchContext = (await buildTextResearchContext(cleanPrompt)).context;
  // 里程碑③：带 taskId 续跑时把任务状态摘要喂进上下文
  const requestedTaskId = isTextToolsEnabled() ? sanitizeClientTaskId(rawTaskId) : undefined;
  const resumableTask = requestedTaskId ? getAgentTask(requestedTaskId) : null;
  const taskStateSummary =
    resumableTask && resumableTask.userId === userId && isResumableTaskStatus(resumableTask.status)
      ? buildTaskStateSummary(resumableTask)
      : undefined;
  const ctx = prepareDialogueContext({
    userId,
    userDisplayName: authUser?.displayName || authUser?.username,
    sessionId: typeof requestedSessionId === 'string' ? requestedSessionId : undefined,
    channel: 'voice',
    prompt: cleanPrompt,
    mode: 'voice-agent',
    clientHistory: histArray,
    pageContext: [formattedPageContext, streamResearchContext].filter(Boolean).join('\n\n') || undefined,
    companionPersona: companionPersonaForMemberNumber((authUser as any)?.memberNumber || (authUser as any)?.earthId),
    // 人格状态机（第二阶段）：伙伴身份（开关关时不读不写状态）
    memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
    taskStateSummary,
  });

  const isZh = lang === 'zh' || ctx.intent.isZh;
  const isHypotheticalOrDiscussion = isConversationalFramingNotCommand(cleanPrompt, ctx.mergedHistory);

  const finalizeStream = (payload: {
    model: string;
    reply: string;
    emotion: string;
    emotionIntensity: number;
    emotionReason: string;
    toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
    alreadyStreamed?: boolean;
    taskId?: string;
    taskStatus?: string;
    traceId?: string;
    confirmRequest?: { tool: string; summary: string; confirmToken: string };
  }) => {
    // 标记泄漏修复（2026-11-30）：清洗后为空时绝不回退原文（原文可能全是内部标记），只回退纯文本清洗版
    const cleanReply =
      sanitizeCompanionReply(payload.reply).cleanReply ||
      sanitizeAiPlainReply(payload.reply, { preserveCodeBlocks: false });
    if (!payload.alreadyStreamed && cleanReply) {
      sendEvent({ type: 'delta', text: cleanReply });
    }
    const savedMemories = persistTurnAndExtractMemories({
      ctx,
      rawUserInput: cleanPrompt,
      assistantReply: cleanReply,
      modelLabel: payload.model,
    });
    const serverTiming = {
      path: turnPath,
      firstDeltaMs: firstDeltaAt ? firstDeltaAt - turnStartedAt : null,
      totalMs: Date.now() - turnStartedAt,
    };
    console.info(
      `[companion-turn] path=${serverTiming.path} firstDeltaMs=${serverTiming.firstDeltaMs} totalMs=${serverTiming.totalMs}`
    );
    sendEvent({
      type: 'done',
      success: true,
      model: payload.model,
      reply: cleanReply,
      emotion: payload.emotion,
      emotionIntensity: payload.emotionIntensity,
      emotionReason: payload.emotionReason,
      toolCalls: payload.toolCalls,
      sessionId: ctx.session.id,
      savedMemories,
      serverTiming,
      // 里程碑③：任务 id/状态/确认请求（旧客户端忽略）
      ...(payload.taskId ? { taskId: payload.taskId, taskStatus: payload.taskStatus } : {}),
      ...(payload.traceId ? { traceId: payload.traceId } : {}),
      ...(payload.taskStatus === 'waiting_confirm' ? { waitingConfirm: true } : {}),
      ...(payload.confirmRequest ? { confirmRequest: payload.confirmRequest } : {}),
    });
    if (!res.writableEnded) res.end();
  };

  try {
    // 1. Instant deterministic precision solver (<1ms)
    if (!cleanPrompt.includes('\n')) {
      const exact = solvePrecisionQuery(ctx.intent.normalizedInput, isZh);
      if (exact) {
        turnPath = 'precision';
        return finalizeStream({
          model: 'one-precision-solver',
          reply: exact.answer,
          emotion: 'focused',
          emotionIntensity: 0.72,
          emotionReason: isZh ? '精确计算' : 'Exact calculation',
          toolCalls: [],
        });
      }
    }

    // 2. Explicit memory command / recall
    if (ctx.intent.kind === 'memory_management') {
      const memAns = await generateContextAwareFallbackReply(ctx, 'voice-agent');
      turnPath = 'memory';
      return finalizeStream({
        model: `one-${memAns.source}`,
        reply: memAns.text,
        emotion: 'happy',
        emotionIntensity: 0.78,
        emotionReason: getCompanionEmotionReason('happy', isZh),
        toolCalls: [],
      });
    }

    const { tools: detTools, instantReply } = extractDeterministicFallbackTools(
      cleanPrompt,
      ctx.intent.normalizedInput,
      ctx.mergedHistory,
      isZh,
      isHypotheticalOrDiscussion
    );

    // 3. Instant crisp single UI action fast-path (<2ms)
    const hasStreamResearchAnswer = Boolean(streamResearchContext) && detTools.some((t) => t.name === 'browser_and_search');
    if (!hasStreamResearchAnswer && detTools.length === 1 && instantReply && !isHypotheticalOrDiscussion && cleanPrompt.length <= 24) {
      turnPath = 'instant';
      return finalizeStream({
        model: 'one-instant-companion',
        reply: instantReply,
        emotion: 'focused',
        emotionIntensity: 0.76,
        emotionReason: getCompanionEmotionReason('focused', isZh),
        toolCalls: detTools,
      });
    }

    // 3a. 纯聊天快速通道（2026-11-29 速度修复）：问候/闲聊/简单问答不进执行引擎，
    // 直接落到下方 Gemini 真流式通道，首字从「整轮攒完」提前到「生成即出」。
    // 条件保守：有确定性工具命中、已预取资料上下文、动作/资料类措辞、
    // 深度复杂度，任一成立都不走快速通道，行为与改动前一致。
    // 2026-12-03 对齐文字通道口径：前端每轮都带 taskId，按「带 taskId 就不走快道」
    // 会让真实用户永远走慢引擎；续跑任务口径同日再改：只有等确认或用户明确说继续
    // 才挡快道，未完成任务不再吞普通聊天（打字慢根治）。
    const plainChatFastLane =
      detTools.length === 0 &&
      !taskBlocksFastLane(resumableTask, cleanPrompt) &&
      !streamResearchContext &&
      isPlainConversationalTurn({
        prompt: cleanPrompt,
        intentKind: ctx.intent.kind,
        complexity: ctx.intent.complexity,
      });

    // 3b. 里程碑② 自主执行引擎（ONE_AI_TEXT_TOOLS 开启时）：agent_step 进度经 SSE 推送，
    // 失败回退下方现有链路；开关关时整段跳过。
    if (isTextToolsEnabled() && !isHypotheticalOrDiscussion && !plainChatFastLane) {
      let agentRawStreamed = '';
      let agentStreamedCleanLen = 0;
      const agentResult = await runAgentTask({
        userId,
        subjectKey: authUser?.id ? `user:${authUser.id}` : `ip:${req.ip || 'unknown'}`,
        userTier: isOneAiAdmin(authUser) ? 'admin' : authUser ? 'free' : 'guest',
        memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId,
      // 人格状态机（第二阶段）：罢工门伙伴 id（开关关时不查状态）
      personaId: resolveCompanionPersonaId({ memberNumber: (authUser as any)?.memberNumber || (authUser as any)?.earthId }),
        authUserId: authUser?.id,
        urlProfileKey: typeof rawProfileKey === 'string' ? rawProfileKey : '',
        lang: isZh ? 'zh' : 'en',
        sessionId: ctx.session.id,
        prompt: cleanPrompt,
        systemPrompt: ctx.systemPrompt,
        history: ctx.mergedHistory,
        mode: 'voice-agent',
        intentComplexity: ctx.intent.complexity,
        intentKind: ctx.intent.kind,
        maxTokens: ctx.resolvedMaxTokens,
        hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
        taskId: requestedTaskId,
        signal: taskAbortController.signal,
        onEvent: (event: AgentStepEvent) => sendEvent({ ...event }),
        // 守卫式增量转发：执行引擎已过守卫门的文本分片，清洗后逐段推给前端边生成边显示；
        // 最终回复仍以 done 载荷的守卫后全文为准（前端会替换已流式文本）。
        onTextDelta: (piece: string) => {
          if (closed || !piece) return;
          agentRawStreamed += piece;
          const cleanSoFar = sanitizeCompanionReply(agentRawStreamed).cleanReply;
          if (cleanSoFar.length > agentStreamedCleanLen) {
            const delta = cleanSoFar.slice(agentStreamedCleanLen);
            agentStreamedCleanLen = cleanSoFar.length;
            sendEvent({ type: 'delta', text: delta });
          }
        },
        extraServerHandlers: {
          search_movies: async (args) => {
            const tmdbKey = store.tmdbApiKey();
            const q = String(args.query || '').trim();
            if (!tmdbKey) return { ok: false, error: '视频中心目录还没配置好，暂时搜不了。' };
            if (!q) return { ok: false, error: '没说要搜什么片。' };
            try {
              const found = await searchTmdbForAi(tmdbKey, q, 'zh');
              const movies = found.map((r) => ({
                id: r.id,
                mediaType: r.mediaType,
                title: r.title,
                year: r.year,
                posterUrl: r.posterUrl,
                rating: r.rating,
              }));
              return {
                ok: true,
                movies,
                summary:
                  movies.length > 0
                    ? movies.map((m, i) => `${i + 1}.《${m.title}》(${m.year || '年份未知'}，评分 ${m.rating || '暂无'})`).join('；')
                    : '目录里没有搜到匹配的作品。',
              };
            } catch {
              return { ok: false, error: '搜剧没成功，稍后再试。' };
            }
          },
        },
      }).catch((err: any) => {
        // 里程碑③：任务被中止不抛穿（任务已停在 paused 可续跑）
        if (err?.name === 'AbortError' || taskAbortController.signal.aborted) return null;
        console.warn('[agent-executor] companion-stream branch failed, falling back:', err?.message || err);
        return null;
      });

      // 主动汇报（2026-12-01 Boss 定版）：任务跑的过程中用户关了页面/断了线，
      // 任务在后台跑完后主动找他汇报——站内通知 + Web Push（走 emitNotification
      // 既有偏好/勿扰口径）；完整回复由下方 finalizeStream 落进会话历史，回来就能看。
      // 内容只用任务的真实结果（已过事实门），没跑完/没成功不报「查好了」；
      // 同一任务只报一次（payload.proactiveReportedAt 防重）。
      if (
        agentResult &&
        closed &&
        authUser?.id &&
        isOneAiSwitchOn('ONE_AI_PROACTIVE_REPORT') &&
        (agentResult.taskStatus === 'completed' || agentResult.taskStatus === 'failed')
      ) {
        try {
          const taskRecord = getAgentTask(agentResult.taskId);
          const alreadyReported = Boolean((taskRecord?.payload as any)?.proactiveReportedAt);
          if (!alreadyReported) {
            const done = agentResult.taskStatus === 'completed' && agentResult.success;
            const replyText = String(agentResult.reply || '').trim();
            const brief = replyText.length > 180 ? `${replyText.slice(0, 180)}…` : replyText;
            emitNotification(authUser.id, {
              type: 'ai_task_report',
              title: done ? 'ONE AI 查完了' : 'ONE AI 没查成',
              body: done
                ? `刚才你让我办的事办完了：${brief || '点开看结果。'}`
                : `刚才你让我办的事没办成：${brief || '点开看详情，可以让我再试一次。'}`,
              data: { taskId: agentResult.taskId, kind: 'ai_task_report' },
            });
            try { store.persist(); } catch {}
            updateAgentTask(agentResult.taskId, {
              payload: { ...((taskRecord?.payload as Record<string, unknown>) || {}), proactiveReportedAt: new Date().toISOString() },
            });
            // 任务失败/无回复时下方 finalizeStream 不会落历史，补一条诚实消息进会话，
            // 用户回来在 AI 中心就能看到（成功时由 finalizeStream 落完整回复，不重复）。
            if (!(agentResult.success && replyText)) {
              try {
                aiMemoryStore.appendMessage({
                  sessionId: ctx.session.id,
                  userId: ctx.userId,
                  role: 'assistant',
                  content: replyText || '刚才你让我办的事，我在后台试过了，没办成。你回来后可以让我再试一次，或者换个说法。',
                  intent: ctx.intent.kind,
                  model: 'ONE AI',
                });
              } catch {}
            }
          }
        } catch (err: any) {
          console.warn('[proactive-report] failed:', err?.message || err);
        }
      }

      if (agentResult && agentResult.success && agentResult.reply.trim()) {
        const mergedTools = mergeCompanionToolCalls(agentResult.clientToolCalls, detTools);
        const emotion = mergedTools.length > 0 || agentResult.steps.length > 0 ? 'focused' : 'calm';
        turnPath = 'agent';
        return finalizeStream({
          model: 'ONE AI',
          reply: agentResult.reply,
          emotion,
          emotionIntensity: 0.78,
          emotionReason: getCompanionEmotionReason(emotion, isZh),
          toolCalls: mergedTools,
          alreadyStreamed: agentStreamedCleanLen > 0,
          taskId: agentResult.taskId,
          taskStatus: agentResult.taskStatus,
          traceId: agentResult.traceId,
          confirmRequest: agentResult.confirmRequest,
        });
      }
    }

    const ai = getGeminiClient();
    const promptNeedsActionTools =
      !isHypotheticalOrDiscussion &&
      (detTools.length > 0 ||
        /(?:打开|切换|跳转|进入|去|回主页|返回主页|播放|放一?首|放歌|听歌|暂停|停止播放|下一首|上一首|切歌|音量|静音|看书|找书|搜书|读书|看电影|纪录片|影院|搜剧|找片|找电影|找电视剧|推荐.*(?:电影|电视剧|剧|片)|飞到|定位到|深色|浅色|夜间模式|暗黑|语言切|切换语言|记住|记得|发消息|打电话|语音通话|视频通话|发帖|写文章|点开|点击|滚动|open\s+|switch\s+to|go\s+to|play\s+|pause|resume|stop\s+music|next\s+song|volume|mute|dark\s+mode|light\s+mode|fly\s+to|remember\s+that|call\s+|message\s+)/i.test(
          cleanPrompt
        ));
    const actionToolDeclarations = getVoiceToolDeclarations().filter((t) => t.name !== 'set_companion_emotion');

    // 4. Primary low-latency Gemini streaming path with strict per-attempt AbortController timeouts
    if (ai) {
      const floatingStartedAt = Date.now();
      const floatingCfg = getBossAiModulesConfig().floating;
      const configuredPrimary =
        floatingCfg.textModel && floatingCfg.textModel !== 'one-ai-router'
          ? floatingCfg.textModel
          : UNIFIED_PRIMARY_MODEL;
      const configuredFallback =
        floatingCfg.fallbackModel && floatingCfg.fallbackModel !== 'one-ai-router'
          ? floatingCfg.fallbackModel
          : UNIFIED_LITE_MODEL;
      // 2026-11-29 速度修复第二轮：纯聊天快速通道把 lite 模型排前面（首字最快），
      // 问候闲聊不需要最强模型；非快速通道保持原顺序。
      const rawCandidates = Array.from(
        new Set(
          plainChatFastLane
            ? [
                UNIFIED_LITE_MODEL,
                'gemini-3.5-flash-lite',
                'gemini-helium',
                configuredPrimary,
                configuredFallback,
                'gemini-4-hydrogen',
                UNIFIED_PRIMARY_MODEL,
              ]
            : [
                configuredPrimary,
                configuredFallback,
                UNIFIED_LITE_MODEL,
                'gemini-helium',
                'gemini-3.5-flash-lite',
                'gemini-4-hydrogen',
                UNIFIED_PRIMARY_MODEL,
              ]
        )
      );
      const companionCandidates = rawCandidates.filter((m) => !isGeminiModelInCooldown(m));
      const finalCandidates =
        companionCandidates.length > 0
          ? companionCandidates
          : ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

      const contents = [
        ...ctx.mergedHistory.slice(-10).map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }],
        })),
        { role: 'user', parts: [{ text: streamResearchContext ? `${cleanPrompt}\n\n${streamResearchContext}` : cleanPrompt }] },
      ];

      const needsDeeperThinking =
        ctx.intent.complexity === 'deep' ||
        /(?:证明|推导|算法|代码|bug|架构|比较|对比|为什么|原理|计算|方程|分析|翻译并解释|explain why|prove|debug|compare|analyze)/i.test(
          cleanPrompt
        );

      if (floatingCfg.textProvider !== 'one-ai-router' && floatingCfg.textModel !== 'one-ai-router') {
        for (const candidate of finalCandidates) {
          if (closed) return;
          const attemptController = new AbortController();
          const onReqAbort = () => attemptController.abort();
          reqAbortController.signal.addEventListener('abort', onReqAbort, { once: true });
          let idleTimer: ReturnType<typeof setTimeout> | null = null;
          let timedOutMsg = '';
          const resetIdleTimer = (ms: number, label: string) => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              timedOutMsg = `${candidate} ${label} timeout (${ms}ms)`;
              attemptController.abort();
            }, ms);
          };
          const hardTimer = setTimeout(() => {
            timedOutMsg = `${candidate} total timeout (14000ms)`;
            attemptController.abort();
          }, 14_000);
          // 快速通道首字只等 3 秒：慢候选尽早放弃换下一个，问候闲聊不值得等最强模型
          resetIdleTimer(plainChatFastLane ? 3000 : 6000, 'first-token');

          try {
            const isGemini4 = candidate.startsWith('gemini-4-');
            const supportsThinkingLevel = isGemini4 || candidate.startsWith('gemini-3.1-');
            const cfg: Record<string, any> = {
              systemInstruction: buildCompanionSystemInstruction(
                lang,
                (pageContext && typeof pageContext === 'object' ? pageContext : null) as LivePageContextSummary | null,
                ctx.recalledMemories,
                'ONE',
                // 速度修复配套：快速通道与直答通道都带上伙伴人格与当前情绪状态，
                // 与执行引擎路径的 systemPrompt 口径一致，不因走快路丢人设。
                companionPersonaForMemberNumber((authUser as any)?.memberNumber || (authUser as any)?.earthId),
                ctx.personaState ? buildPersonaStatePromptSection(ctx.personaState) : undefined
              ),
              abortSignal: attemptController.signal,
            };
            if (supportsThinkingLevel) {
              cfg.thinkingConfig = {
                thinkingLevel: isGemini4
                  ? needsDeeperThinking
                    ? ThinkingLevel.MEDIUM
                    : ThinkingLevel.LOW
                  : ThinkingLevel.MINIMAL,
              };
            }
            if (promptNeedsActionTools && actionToolDeclarations.length > 0) {
              cfg.tools = [{ functionDeclarations: actionToolDeclarations }];
            }
            if (!isGemini4) {
              cfg.temperature = ctx.intent.complexity === 'deep' ? 0.35 : 0.55;
              cfg.maxOutputTokens = 768;
            }

            const stream = await ai.models.generateContentStream({
              model: candidate,
              contents,
              config: cfg,
            });

            let streamedRaw = '';
            let streamedCleanLen = 0;
            let streamedCleanPrev = '';
            const collectedCalls: Array<{ name?: string; args?: Record<string, unknown> }> = [];

            for await (const chunk of stream) {
              if (closed) return;
              if (attemptController.signal.aborted) {
                throw new Error(timedOutMsg || `${candidate} timeout`);
              }
              // 空 chunk 不重置计时：首字截止必须是硬截止，否则模型发空包就能无限续命
              const hasChunkPayload =
                (typeof chunk.text === 'string' && chunk.text.length > 0) ||
                (Array.isArray(chunk.functionCalls) && chunk.functionCalls.length > 0);
              if (hasChunkPayload) resetIdleTimer(6000, 'idle');
              if (Array.isArray(chunk.functionCalls) && chunk.functionCalls.length > 0) {
                collectedCalls.push(...chunk.functionCalls);
              }
              const piece = typeof chunk.text === 'string' ? chunk.text : '';
              if (piece) {
                streamedRaw += piece;
                // 保密锁流式门（2026-12-04 E30）：清洗后文本必须以前缀方式增长才发增量；
                // 一旦整段被换成拒绝语（不再是已发前缀的延伸）即停发，终稿经 finalizeStream 交付。
                const cleanSoFar = sanitizeCompanionReply(streamedRaw).cleanReply;
                if (cleanSoFar.length > streamedCleanLen && cleanSoFar.startsWith(streamedCleanPrev)) {
                  const delta = cleanSoFar.slice(streamedCleanLen);
                  streamedCleanLen = cleanSoFar.length;
                  streamedCleanPrev = cleanSoFar;
                  sendEvent({ type: 'delta', text: delta });
                }
              }
            }

            const clientToolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
            const serverResolvedFacts: string[] = [];
            for (const c of collectedCalls) {
              const name = c.name || '';
              const args = (c.args || {}) as Record<string, unknown>;
              if (name === 'recall_or_save_memory') {
                const act = String(args.action || 'recall');
                const queryOrContent = String(args.queryOrContent || '').trim();
                if (act === 'save' && queryOrContent) {
                  aiMemoryStore.upsertMemory({
                    userId,
                    category: 'fact',
                    canonicalKey: `companion:${queryOrContent.slice(0, 16)}`,
                    summary: queryOrContent,
                    keywords: queryOrContent,
                    confidence: 0.96,
                    importance: 9,
                    sourceSessionId: ctx.session.id,
                    sourceQuote: cleanPrompt,
                    replacesConflictingKey: true,
                  });
                }
              } else if (name === 'lookup_live_knowledge') {
                const q = String(args.query || '').trim();
                const exact = q ? solvePrecisionQuery(q, isZh) : null;
                if (exact) serverResolvedFacts.push(exact.answer);
              } else if (name && name !== 'set_companion_emotion') {
                if (
                  isHypotheticalOrDiscussion &&
                  (name === 'navigate_to_space' ||
                    name === 'control_music_player' ||
                    name === 'watch_cinema_video' ||
                    name === 'open_book_action')
                ) {
                  continue;
                }
                clientToolCalls.push({ name, args });
              }
            }

            const sanitizedFinal = sanitizeCompanionReply(streamedRaw || serverResolvedFacts[0] || '');
            const mergedTools = isHypotheticalOrDiscussion
              ? clientToolCalls
              : mergeCompanionToolCalls(clientToolCalls, sanitizedFinal.extractedToolCalls);
            const finalText =
              sanitizedFinal.cleanReply ||
              (mergedTools.length > 0 ? (isZh ? '好的，已经为你处理好。' : 'Done for you.') : '');

            if (finalText) {
              recordBossModuleAiEvent('floating', {
                provider: 'Gemini',
                model: candidate,
                voice: floatingCfg.voiceName,
                latencyMs: Date.now() - floatingStartedAt,
                status: candidate === finalCandidates[0] ? 'ok' : 'fallback',
              });
              const resolvedEmotion =
                sanitizedFinal.extractedEmotion || (mergedTools.length > 0 ? 'focused' : 'calm');
              turnPath = plainChatFastLane ? 'fastlane' : 'gemini';
              return finalizeStream({
                model: candidate,
                reply: finalText,
                emotion: resolvedEmotion,
                emotionIntensity: mergedTools.length > 0 ? 0.78 : 0.72,
                emotionReason: getCompanionEmotionReason(resolvedEmotion, isZh),
                toolCalls: mergedTools,
                alreadyStreamed: streamedCleanLen > 0,
              });
            }
          } catch (err: any) {
            const effectiveErr = attemptController.signal.aborted && timedOutMsg ? new Error(timedOutMsg) : err;
            recordGeminiModelFailure(candidate, effectiveErr);
            console.warn('[companion-turn-stream] model fallback:', candidate, effectiveErr?.message || effectiveErr);
          } finally {
            if (idleTimer) clearTimeout(idleTimer);
            clearTimeout(hardTimer);
            reqAbortController.signal.removeEventListener('abort', onReqAbort);
          }
        }
      }
    }

    // 5. Fallback router (live streaming + strict timeout, never duplicated through aiGateway)
    let replyText = '';
    let activeModel = 'ONE AI';
    let routerStreamedLen = 0;
    let routerCleanPrev = '';
    let routerAttempted = false;

    if (oneAiRouter.hasAnyUsableEngine()) {
      routerAttempted = true;
      const unifiedMessages: UnifiedMessage[] = [];
      if (ctx.systemPrompt) unifiedMessages.push({ role: 'system', content: ctx.systemPrompt });
      for (const h of ctx.mergedHistory.slice(-10)) {
        if (h?.content) unifiedMessages.push({ role: h.role, content: h.content });
      }
      unifiedMessages.push({ role: 'user', content: cleanPrompt });

      const routerController = new AbortController();
      const onReqAbort = () => routerController.abort();
      reqAbortController.signal.addEventListener('abort', onReqAbort, { once: true });
      const routerTimer = setTimeout(() => routerController.abort(), 11_000);
      let routerRaw = '';

      try {
        const routed = await oneAiRouter.executeUnifiedTurn({
          requestId: `comp_s_${Date.now().toString(36)}`,
          userId: authUser?.id || null,
          subjectKey: authUser?.id ? `user:${authUser.id}` : `ip:${req.ip || 'unknown'}`,
          userTier: isOneAiAdmin(authUser) ? 'admin' : authUser ? 'free' : 'guest',
          prompt: cleanPrompt,
          messages: unifiedMessages,
          mode: 'voice-agent',
          hasPrivateMemoryContext: ctx.recalledMemories.length > 0,
          maxTokens: ctx.resolvedMaxTokens,
          stream: true,
          signal: routerController.signal,
          excludeProviders: ai ? ['gemini'] : undefined,
          onDelta: (piece: string) => {
            if (closed || !piece) return;
            routerRaw += piece;
            // 保密锁流式门（2026-12-04 E30）：清洗后文本必须以前缀方式增长才发增量；
            // 一旦整段被换成拒绝语即停发，终稿经 finalizeStream 交付。
            const cleanSoFar = sanitizeCompanionReply(routerRaw).cleanReply;
            if (cleanSoFar.length > routerStreamedLen && cleanSoFar.startsWith(routerCleanPrev)) {
              const delta = cleanSoFar.slice(routerStreamedLen);
              routerStreamedLen = cleanSoFar.length;
              routerCleanPrev = cleanSoFar;
              sendEvent({ type: 'delta', text: delta });
            }
          },
        });
        if (routed.success && routed.content.trim()) {
          replyText = sanitizeCompanionReply(routed.content).cleanReply;
        }
      } catch (routerErr: any) {
        console.warn('[companion-turn-stream] router fallback timeout/error:', routerErr?.message || routerErr);
      } finally {
        clearTimeout(routerTimer);
        reqAbortController.signal.removeEventListener('abort', onReqAbort);
      }
    }

    if (!replyText && !routerAttempted && aiGateway.hasLiveEngine()) {
      activeModel = aiGateway.getChatModelId();
      const gwController = new AbortController();
      const gwTimer = setTimeout(() => gwController.abort(), 8000);
      try {
        const gwRes = await aiGateway.generateContent(
          activeModel,
          cleanPrompt,
          ctx.systemPrompt,
          undefined,
          ctx.mergedHistory.slice(-10),
          ctx.resolvedMaxTokens,
          gwController.signal
        );
        if (gwRes.success && gwRes.content) {
          replyText = sanitizeCompanionReply(gwRes.content).cleanReply;
        }
      } catch {
        // fall through to local context fallback
      } finally {
        clearTimeout(gwTimer);
      }
    }

    if (!replyText) {
      const fallback = await generateContextAwareFallbackReply(ctx, 'voice-agent');
      replyText =
        sanitizeCompanionReply(fallback.text).cleanReply ||
        instantReply ||
        sanitizeAiPlainReply(fallback.text, { preserveCodeBlocks: false });
      activeModel = `one-${fallback.source}`;
    }

    turnPath = 'fallback-chain';
    return finalizeStream({
      model: activeModel,
      reply: replyText || (isZh ? '好的，我已收到。' : 'Got it.'),
      emotion: detTools.length > 0 ? 'focused' : 'calm',
      emotionIntensity: 0.72,
      emotionReason: getCompanionEmotionReason(detTools.length > 0 ? 'focused' : 'calm', isZh),
      toolCalls: isHypotheticalOrDiscussion ? [] : detTools,
      alreadyStreamed: routerStreamedLen > 0,
    });
  } catch (err: any) {
    // 身份锁/保密锁：底层错误只记服务端日志，不露给用户
    console.warn('[CompanionStream] turn failed:', String(err?.message || err).slice(0, 220));
    sendEvent({ type: 'error', error: 'ONE AI 这会儿没接上，你再说一遍，我马上接着。' });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

const geminiTtsWavCache = new Map<string, { audioBase64: string; model: string; voice: string }>();
// 实时语音健康检查：逐个试实时模型能不能连上，方便排查（不返回任何密钥）
app.get('/api/ai/live-health', async (_req, res) => {
  const ai = getGeminiLiveClient();
  if (!ai) return res.json({ success: false, hasKey: false, models: [] });
  const candidates = ['gemini-4-live', 'gemini-4-live-translate', 'gemini-3.5-transcribe-live'];
  const results: Array<{ model: string; ok: boolean; fullOk?: boolean; error?: string; fullError?: string }> = [];
  for (const model of candidates) {
    const entry: { model: string; ok: boolean; fullOk?: boolean; error?: string; fullError?: string } = { model, ok: false };
    try {
      const session = await ai.live.connect({
        model,
        config: { responseModalities: ['AUDIO'] } as any,
        callbacks: { onopen: () => {}, onmessage: () => {}, onerror: () => {}, onclose: () => {} },
      });
      try { session.close(); } catch {}
      entry.ok = true;
    } catch (err: any) {
      entry.error = String(err?.message || err).slice(0, 200);
    }
    // 再用和正式对话一样的完整配置测一次（带工具/语音/转写），排查配置被拒
    try {
      const full = await ai.live.connect({
        model,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: '你是 ONE AI，用中文简短回答。',
          tools: [{ functionDeclarations: [{ name: 'ping', description: 'ping', parameters: { type: 'OBJECT', properties: {} } }] }],
        } as any,
        callbacks: { onopen: () => {}, onmessage: () => {}, onerror: () => {}, onclose: () => {} },
      });
      try { full.close(); } catch {}
      entry.fullOk = true;
    } catch (err: any) {
      entry.fullOk = false;
      entry.fullError = String(err?.message || err).slice(0, 200);
    }
    results.push(entry);
  }
  return res.json({ success: true, hasKey: true, models: results });
});

// 语音转文字（实时对话兜底通道）：浏览器没有听写能力时，前端录音发来这里转文字
app.post('/api/ai/voice-turn', async (req, res) => {
  const { audioBase64, mimeType = 'audio/webm', lang = 'zh' } = req.body || {};
  if (typeof audioBase64 !== 'string' || audioBase64.length < 100 || audioBase64.length > 8_000_000) {
    return res.status(400).json({ success: false, error: 'audio required' });
  }
  const ai = getGeminiClient();
  if (!ai) return res.status(503).json({ success: false, error: 'voice engine unavailable' });
  const voiceModels = ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  let lastErr: any = null;
  for (const model of voiceModels) {
    try {
      const result = await ai.models.generateContent({
        model,
        contents: [{
          role: 'user',
          parts: [
            { inlineData: { mimeType: String(mimeType).split(';')[0], data: audioBase64 } },
            { text: lang === 'zh' ? '把这段语音逐字转成文字，只输出转写文字本身，不要加任何解释。听不清就输出空。' : 'Transcribe this audio verbatim. Output only the transcript, nothing else.' },
          ],
        }],
      });
      const text = String((result as any)?.text || '').trim();
      return res.json({ success: true, text, model });
    } catch (e: any) {
      lastErr = e;
    }
  }
  return res.status(502).json({ success: false, error: lastErr?.message || 'transcribe failed' });
});

// ONE Reader low-latency TTS: Neural-First direct MP3 / PCM stream for sub-300ms reaction speed.
// Unified Jarvis HTTP Auth Helper — blocks unauthenticated callers & validates mutation origin
function resolveJarvisHttpAuth(
  req: express.Request,
  res: express.Response,
  opts?: { mutate?: boolean; requireLogin?: boolean },
): { authUser: any; userId: string; isBoss: boolean; candidateTokens: string[]; headerToken: string; bodyToken: string; userToken: string } | null {
  const authUser = getAuthUser(req);
  const headerToken = typeof req.headers['x-jarvis-bridge-token'] === 'string' ? req.headers['x-jarvis-bridge-token'].trim() : '';
  const bodyToken = typeof req.body?.bridgeToken === 'string' ? req.body.bridgeToken.trim() : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const userToken = authUser?.id ? deriveUserBridgeToken(authUser.id) : '';
  const suppliedBridgeToken = headerToken || bodyToken || queryToken;
  if (userToken && authUser?.id) {
    registerIssuedBridgeToken(userToken, authUser.id);
  }
  const hasValidBridgeToken = Boolean(suppliedBridgeToken && isVerifiedBridgeToken(suppliedBridgeToken));

  if (opts?.mutate && !verifyMutationOrigin(req, res)) {
    return null;
  }

  if (opts?.requireLogin && !authUser?.id) {
    res.status(401).json({ success: false, ok: false, error: '请先登录账号后再使用贾维斯接口。' });
    return null;
  }

  if (!authUser?.id && !hasValidBridgeToken) {
    res.status(401).json({ success: false, ok: false, error: '未授权访问：请先登录或提供已配对的有效设备令牌。' });
    return null;
  }

  return {
    authUser,
    userId: authUser?.id || getIsolatedBridgeUserId(suppliedBridgeToken),
    isBoss: Boolean(authUser && isBossUser(authUser)),
    candidateTokens: [headerToken, bodyToken, queryToken, userToken].filter(Boolean),
    headerToken,
    bodyToken,
    userToken,
  };
}

// Zero-CORS Outbound Mac Bridge Relay HTTP Endpoints (authenticated + policy-gated!)
app.get('/api/jarvis/desktop/status', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const status = getDesktopRelayStatus(ctx.candidateTokens);
  return res.json({ success: true, ...status });
});

app.get('/api/jarvis/desktop/events', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const rawCursor = Number(req.query.after || 0);
  const afterCursor = Number.isSafeInteger(rawCursor) && rawCursor > 0 ? rawCursor : 0;
  const result = getDesktopRelayEvents(ctx.candidateTokens, afterCursor);
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, ...result });
});

app.post('/api/jarvis/desktop/screen-frame', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const active = req.body?.active !== false;
  const data = active && typeof req.body?.data === 'string' ? req.body.data : null;
  if (active && !data) return res.status(400).json({ ok: false, error: '缺少屏幕画面帧。' });
  if (data && data.length > 1_500_000) return res.status(413).json({ ok: false, error: '屏幕画面帧过大。' });
  const sent = sendDesktopRelayScreenFrame(ctx.candidateTokens, data);
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: sent, desktopOffline: !sent });
});

app.post('/api/jarvis/desktop/exec', async (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const action = String(req.body?.action || '').trim();
  const args = req.body?.args && typeof req.body.args === 'object' ? req.body.args : {};
  if (!action) return res.status(400).json({ ok: false, error: 'action is required' });

  // Enforce Unified Policy Gate across HTTP desktop execution too!
  const policy = authorizeJarvisAction({
    entrypoint: 'http_exec',
    userId: ctx.userId,
    isBoss: ctx.isBoss,
    toolName: 'desktop_control',
    action,
    args,
    confirmed: req.body?.confirmed === true,
  });
  if (!policy.allowed) {
    return res.status(policy.requiresConfirm ? 409 : 403).json({
      ok: false,
      needsConfirm: policy.requiresConfirm,
      blockedByPolicy: !policy.requiresConfirm,
      policyCode: policy.code,
      riskTier: policy.riskTier,
      error: policy.reason,
    });
  }

  const result = await execDesktopRelayAction(ctx.candidateTokens, action, args, 32_000, {
    idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.slice(0, 80) : undefined,
  });
  if (!result) {
    return res.json({
      ok: false,
      desktopOffline: true,
      error: '本机电脑控制通道未在线，请先在您的 Mac 上启动后台控制通道。',
    });
  }
  return res.json(result);
});

// 「控机台」 Short-Lived Encrypted Mac Pairing Endpoints (10-min single-use AES-256-GCM ticket)
app.post('/api/jarvis/console/pair-session', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const origin = resolveSafePublicOrigin(req.headers, req.protocol);
  const session = createShortLivedPairSession({
    existingBridgeToken: ctx.headerToken || ctx.bodyToken || ctx.userToken || undefined,
    origin,
  });
  return res.json({ success: true, ...session });
});

app.get('/api/jarvis/console/setup.sh', (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const verified = verifyShortLivedPairCode(code, { consume: true });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (!verified.ok) {
    return res.status(400).send(`#!/bin/bash\necho "❌ ${verified.error.replace(/"/g, '')}"\nexit 1\n`);
  }
  const safeOrigin = resolveSafePublicOrigin(req.headers, req.protocol);
  return res.send(buildMacBootstrapScript({ origin: safeOrigin, bridgeToken: verified.bridgeToken }));
});

app.get('/api/jarvis/console/connect-mac.command', (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const verified = verifyShortLivedPairCode(code, { consume: true });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="Connect-My-Mac.command"; filename*=UTF-8\'\'%E8%BF%9E%E6%8E%A5%E6%88%91%E7%9A%84Mac.command');
  res.setHeader('Cache-Control', 'no-store');
  if (!verified.ok) {
    return res.status(400).send(`#!/bin/bash\necho "❌ ${verified.error.replace(/"/g, '')}"\nread -p "按回车关闭..."\nexit 1\n`);
  }
  const safeOrigin = resolveSafePublicOrigin(req.headers, req.protocol);
  return res.send(buildMacBootstrapScript({ origin: safeOrigin, bridgeToken: verified.bridgeToken }));
});

// Durable Background Computer-Use Streaming (SSE disconnect ONLY unsubscribes — NEVER kills task!)
app.post('/api/jarvis/computer-use/stream', async (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const goal = String(req.body?.goal || '').trim().slice(0, 800);
  const rawSpeed = String(req.body?.speedMode || 'default').trim().toLowerCase();
  const speedMode = rawSpeed === 'fast' || rawSpeed === 'careful' ? rawSpeed : 'default';

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort(); // Only unsubscribes SSE listener on genuine client disconnect!
  });

  const sendEv = (ev: Record<string, unknown>) => {
    if (res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    } catch {}
  };

  try {
    await runServerComputerUseStream({
      goal,
      userId: ctx.userId,
      isBoss: ctx.isBoss,
      speedMode,
      candidateTokens: ctx.candidateTokens,
      onEvent: (ev) => sendEv(ev as unknown as Record<string, unknown>),
      signal: ac.signal,
    });
  } catch (err: any) {
    sendEv({ type: 'done', ok: false, verified: false, terminalStatus: 'failed', summary: `执行引擎异常：${String(err?.message || err).slice(0, 120)}` });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// Durable Task Management, Lossless Replay, Resume, Confirm & Cancel APIs
app.get('/api/jarvis/tasks', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
  return res.json({ success: true, tasks: listDurableTasks(ctx.userId, limit) });
});

app.get('/api/jarvis/tasks/:taskId', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const task = getDurableTask(String(req.params.taskId || ''));
  if (!task || (task.userId !== ctx.userId && !ctx.isBoss)) {
    return res.status(404).json({ success: false, error: '未找到该任务。' });
  }
  return res.json({ success: true, task });
});

app.get('/api/jarvis/tasks/:taskId/stream', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res);
  if (!ctx) return;
  const taskId = String(req.params.taskId || '');
  const task = getDurableTask(taskId);
  if (!task || (task.userId !== ctx.userId && !ctx.isBoss)) {
    return res.status(404).json({ success: false, error: '未找到该任务。' });
  }
  const afterSeq = Number(req.query.afterSeq || 0);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const unsub = subscribeToDurableTask(taskId, afterSeq, (ev) => {
    if (res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (ev.type === 'done' || ev.type === 'confirm_required' || ev.type === 'human_takeover') {
        unsub();
        res.end();
      }
    } catch {}
  });
  res.on('close', () => {
    if (!res.writableEnded) unsub();
  });
});

app.post('/api/jarvis/tasks/:taskId/resume', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const taskId = String(req.params.taskId || '');
  const existing = getDurableTask(taskId);
  if (!existing || (existing.userId !== ctx.userId && !ctx.isBoss)) {
    return res.status(404).json({ success: false, error: '未找到该任务。' });
  }
  const resumed = resumeDurableComputerUseTask({
    taskId,
    candidateTokens: ctx.candidateTokens,
    isBoss: ctx.isBoss,
  });
  return res.json({ success: Boolean(resumed), task: resumed });
});

app.post('/api/jarvis/tasks/:taskId/confirm', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const taskId = String(req.params.taskId || '');
  const existing = getDurableTask(taskId);
  if (!existing || (existing.userId !== ctx.userId && !ctx.isBoss)) {
    return res.status(404).json({ success: false, error: '未找到该任务。' });
  }
  const approved = req.body?.approved === true;
  const updated = confirmDurableTaskStep({
    taskId,
    approved,
    candidateTokens: ctx.candidateTokens,
    isBoss: ctx.isBoss,
  });
  if (!updated) return res.status(409).json({ success: false, error: '当前任务没有待确认的高风险动作。' });
  return res.json({ success: true, task: updated });
});

app.post('/api/jarvis/tasks/:taskId/steer', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const taskId = String(req.params.taskId || '');
  const instruction = String(req.body?.instruction || '').trim().slice(0, 400);
  const result = steerDurableTask(taskId, instruction, ctx.userId, ctx.isBoss);
  if (!result.ok) {
    return res.status(409).json({ success: false, error: result.error || '无法向当前任务注入新指示。' });
  }
  return res.json({ success: true, queued: result.queued });
});

app.post('/api/jarvis/tasks/:taskId/cancel', (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  const ok = cancelDurableTask(String(req.params.taskId || ''), ctx.isBoss ? undefined : ctx.userId);
  return res.json({ success: ok });
});

// Multimodal multi-step autonomous desktop & real-browser step planner (now authenticated!)
app.post('/api/jarvis/autonomous-step', async (req, res) => {
  const ctx = resolveJarvisHttpAuth(req, res, { mutate: true });
  if (!ctx) return;
  try {
    const body = req.body || {};
    const plan = await planNextAutonomousStep({
      goal: String(body.goal || '').slice(0, 800),
      stepIndex: Number(body.stepIndex || 0),
      history: Array.isArray(body.history) ? body.history.slice(-10) : [],
      observation: body.observation && typeof body.observation === 'object' ? body.observation : {},
    });
    return res.json({ success: true, plan });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: String(err?.message || 'planner_error') });
  }
});

// Standalone J.A.R.V.I.S. Desktop Sovereign Daemon distribution endpoints (1-click Mac launcher)
app.get('/api/jarvis-desktop/daemon.mjs', (_req, res) => {
  const filePath = path.resolve(process.cwd(), 'jarvis-desktop', 'daemon.mjs');
  if (!fs.existsSync(filePath)) return res.status(404).send('// jarvis-desktop daemon missing');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(filePath);
});

app.get('/api/jarvis-desktop/ui.html', (_req, res) => {
  const filePath = path.resolve(process.cwd(), 'jarvis-desktop', 'ui.html');
  if (!fs.existsSync(filePath)) return res.status(404).send('<!-- jarvis-desktop ui missing -->');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(filePath);
});

const MACOS_NATIVE_APP_ZIP_NAME = 'EARTH_ONE_v91.0.0_Ultimate_Freefall_NOCA_macOS.zip';

function serveMacosNativeAppZip(_req: express.Request, res: express.Response) {
  const filePath = path.resolve(process.cwd(), 'jarvis-desktop', MACOS_NATIVE_APP_ZIP_NAME);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'macos_app_zip_not_found' });
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${MACOS_NATIVE_APP_ZIP_NAME}"`);
  res.setHeader('Cache-Control', 'no-cache');
  return res.sendFile(filePath);
}

app.get('/api/jarvis-desktop/download-macos-app', serveMacosNativeAppZip);
app.get(`/downloads/${MACOS_NATIVE_APP_ZIP_NAME}`, serveMacosNativeAppZip);

// Pure-Node ZIP builder (STORE mode with Unix 0755/0644 permissions preserved for macOS Archive Utility!)
function buildMacZipBuffer(entries: Array<{ name: string; content: Buffer; executable?: boolean }>): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = entry.content;
    const crc = crc32(data);
    const mode = entry.executable ? 0o100755 : 0o100644;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // STORE
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // Version made by: Unix (3)
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((mode << 16) >>> 0, 38); // Unix permissions (0755 / 0644)
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, data);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

app.get('/api/jarvis-desktop/launcher', (req, res) => {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'www.xn--dqry4os3s3gb.com').split(',')[0].trim();
  const origin = `${proto}://${host}`;
  const dir = path.resolve(process.cwd(), 'jarvis-desktop');
  const daemonPath = path.join(dir, 'daemon.mjs');
  const uiPath = path.join(dir, 'ui.html');

  const authUser = getAuthUser(req);
  const embeddedToken = authUser?.id
    ? deriveUserBridgeToken(authUser.id)
    : `${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;

  const installCmd = `#!/bin/bash
set -e
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/sbin:/sbin:$PATH"
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$HOME/.one-jarvis/app"
PLIST="$HOME/Library/LaunchAgents/com.earthone.jarvis-bridge.plist"
TOKEN="${embeddedToken}"
NODE_BIN="$(command -v node || echo /opt/homebrew/bin/node)"

if [ ! -x "$NODE_BIN" ]; then
  echo "未检测到 Node.js，请先在 https://nodejs.org 安装 Node.js 后再运行一次。"
  exit 1
fi

mkdir -p "$APP_DIR" "$HOME/Library/LaunchAgents"
cp "$SRC_DIR/daemon.mjs" "$APP_DIR/daemon.mjs"
[ -f "$SRC_DIR/ui.html" ] && cp "$SRC_DIR/ui.html" "$APP_DIR/ui.html"
printf "%s" "$TOKEN" > "$HOME/.one-jarvis/bridge-token.txt"

# Stop any previous instance cleanly
launchctl unload "$PLIST" 2>/dev/null || true
OLD_PID=$(/usr/sbin/lsof -tiTCP:18791 -sTCP:LISTEN 2>/dev/null || true)
[ -n "$OLD_PID" ] && kill -9 $OLD_PID 2>/dev/null || true

# Register standard user-authorized macOS LaunchAgent so Jarvis stays connected even after reboot
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.earthone.jarvis-bridge</string>
  <key>ProgramArguments</key>
  <array>
    <string>\${NODE_BIN}</string>
    <string>\${APP_DIR}/daemon.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>JARVIS_SITE_ORIGIN</key>
    <string>${origin}</string>
    <key>JARVIS_BRIDGE_TOKEN</key>
    <string>\${TOKEN}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>\${HOME}/.one-jarvis/daemon.log</string>
  <key>StandardErrorPath</key>
  <string>\${HOME}/.one-jarvis/daemon.log</string>
</dict>
</plist>
EOF

launchctl load -w "$PLIST"
sleep 1.2
echo "贾维斯电脑控制后台已安装并开启开机自启！"
open "${origin}/?jarvis_pair=\${TOKEN}"
`;

  const uninstallCmd = `#!/bin/bash
PLIST="$HOME/Library/LaunchAgents/com.earthone.jarvis-bridge.plist"
launchctl unload -w "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
OLD_PID=$(/usr/sbin/lsof -tiTCP:18791 -sTCP:LISTEN 2>/dev/null || true)
[ -n "$OLD_PID" ] && kill -9 $OLD_PID 2>/dev/null || true
echo "已停止并卸载贾维斯本机控制通道。"
`;

  const entries: Array<{ name: string; content: Buffer; executable?: boolean }> = [
    { name: 'ONE-Jarvis-Mac/一键安装并开启贾维斯电脑控制.command', content: Buffer.from(installCmd, 'utf8'), executable: true },
    { name: 'ONE-Jarvis-Mac/停止并卸载贾维斯电脑控制.command', content: Buffer.from(uninstallCmd, 'utf8'), executable: true },
  ];
  if (fs.existsSync(daemonPath)) {
    entries.push({ name: 'ONE-Jarvis-Mac/daemon.mjs', content: fs.readFileSync(daemonPath) });
  }
  if (fs.existsSync(uiPath)) {
    entries.push({ name: 'ONE-Jarvis-Mac/ui.html', content: fs.readFileSync(uiPath) });
  }

  const zipBuf = buildMacZipBuffer(entries);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="ONE-Jarvis-Mac-Installer.zip"');
  res.setHeader('Content-Length', String(zipBuf.length));
  res.setHeader('Cache-Control', 'no-store');
  return res.send(zipBuf);
});

app.post('/api/ai/tts/stream', async (req, res) => {
  const {
    text,
    voiceName,
    voiceGender,
    emotion,
    module: speechModule = 'library',
    lang = 'zh',
    locale,
  } = req.body || {};
  const TTS_LOCALE_ALLOWLIST = new Set(['ar-SA', 'en-US', 'en-GB', 'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'ja-JP', 'ko-KR', 'ru-RU', 'de-DE', 'de-AT', 'it-IT', 'zh-CN', 'zh-TW']);
  const safeLocale = typeof locale === 'string' && TTS_LOCALE_ALLOWLIST.has(locale) ? locale : '';
  const cleanText = typeof text === 'string' ? stripAiControlTags(text).reply.trim().slice(0, 600) : '';
  if (!cleanText) return res.status(400).json({ success: false, error: 'text is required' });

  const normalizedMod = typeof speechModule === 'string' ? speechModule : 'library';
  const normalizedLang = typeof lang === 'string' ? lang : 'zh';
  const normalizedGender =
    voiceGender === 'male' || voiceGender === 'female' || voiceGender === 'auto'
      ? voiceGender
      : 'auto';

  const expressiveSpec = buildExpressiveTtsStyle({
    module: normalizedMod,
    emotion: typeof emotion === 'string' ? emotion : undefined,
    lang: normalizedLang,
    locale: safeLocale || undefined,
  });
  const safeVoice: ExpressiveVoiceName = ALLOWED_EXPRESSIVE_VOICES.has(String(voiceName || '') as ExpressiveVoiceName)
    ? (String(voiceName) as ExpressiveVoiceName)
    : expressiveSpec.voiceName;

  const controller = new AbortController();
  const abortOnDisconnect = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortOnDisconnect);
  req.on('aborted', abortOnDisconnect);

  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Vary', 'Accept-Encoding');
  res.flushHeaders();

  const writeFrame = (frame: Record<string, unknown>): Promise<void> => {
    if (controller.signal.aborted || res.writableEnded) return Promise.resolve();
    const line = JSON.stringify(frame) + '\n';
    if (res.write(line)) return Promise.resolve();
    return new Promise((resolve) => {
      const cleanup = () => {
        res.off('drain', onDrain);
        controller.signal.removeEventListener('abort', cleanup);
        resolve();
      };
      const onDrain = () => cleanup();
      res.once('drain', onDrain);
      controller.signal.addEventListener('abort', cleanup, { once: true });
    });
  };

  const startedAt = Date.now();
  let chunksSent = 0;
  let model = 'unavailable';
  let provider = 'Neural Gentle Voice';
  let voice: string = safeVoice;

  try {
    // 1. Library read-aloud fast lane: Neural-First direct MP3 stream (~260ms cold, <3ms cached, zero ffmpeg stall)
    if (normalizedMod === 'library' && !controller.signal.aborted) {
      const gentleResult = await streamGentleSpeechPcm({
        text: cleanText,
        lang: normalizedLang,
        locale: safeLocale || undefined,
        voiceGender: normalizedGender,
        voiceName: typeof voiceName === 'string' ? voiceName : undefined,
        module: normalizedMod,
        emotion: typeof emotion === 'string' ? emotion : undefined,
        signal: controller.signal,
        onMp3: async (data, mimeType) => {
          chunksSent += 1;
          await writeFrame({ type: 'audio_mp3', data, mimeType });
        },
        onChunk: async (data) => {
          chunksSent += 1;
          await writeFrame({ type: 'audio', data });
        },
      });
      if (gentleResult.chunksSent > 0) {
        provider = gentleResult.provider;
        model = gentleResult.model;
        voice = gentleResult.voice;
        recordBossModuleAiEvent('voice', {
          provider,
          model,
          voice,
          latencyMs: Date.now() - startedAt,
          status: 'ok',
        });
      }
    }

    // 2. Open-source Piper TTS (only when VPS URL is configured)
    if (chunksSent === 0 && !controller.signal.aborted && isOneAiSwitchOn('ONE_OPENSOURCE_TTS') && opensourceTtsLocaleOk(safeLocale)) {
      const osLang = detectOpensourceTtsLang(cleanText, normalizedLang);
      const vpsCfg = store.vpsAgentConfig();
      if (osLang && vpsCfg.url) {
        let pendingWrites = Promise.resolve();
        const osResult = await streamOpensourceTtsPcm({
          text: cleanText,
          lang: osLang,
          locale: safeLocale || undefined,
          vpsAgentUrl: vpsCfg.url,
          secret: vpsCfg.secret,
          signal: controller.signal,
          onChunk: (data) => {
            chunksSent += 1;
            pendingWrites = pendingWrites.then(() => writeFrame({ type: 'audio', data }));
          },
        });
        await pendingWrites;
        if (osResult.chunksSent > 0) {
          provider = 'Piper OpenSource TTS';
          model = 'piper-tts';
          voice = osResult.voice;
          recordBossModuleAiEvent('voice', {
            provider,
            model,
            voice,
            latencyMs: Date.now() - startedAt,
            status: 'ok',
          });
        }
      }
    }

    // 3. Gemini streaming fallback for non-library modules or if Neural-First had no chunks
    if (chunksSent === 0 && !controller.signal.aborted) {
      const geminiResult = await streamTtsPcmChunks({
        text: cleanText,
        lang: normalizedLang,
        voiceName: safeVoice,
        accentLocale: safeLocale || undefined,
        styleInstruction: expressiveSpec.styleInstruction,
        ttsModels: expressiveSpec.ttsModels,
        signal: controller.signal,
        onChunk: async (data) => {
          chunksSent += 1;
          await writeFrame({ type: 'audio', data });
        },
      });
      model = geminiResult.model;
      if (geminiResult.chunksSent > 0) {
        provider = 'Gemini 3.8 Expressive TTS';
        recordBossModuleAiEvent('voice', {
          provider,
          model,
          voice: safeVoice,
          latencyMs: Date.now() - startedAt,
          status: 'ok',
        });
      }
    }

    // 4. Final gentle neural rescue if non-library Gemini failed
    if (chunksSent === 0 && normalizedMod !== 'library' && !controller.signal.aborted) {
      const gentleRescue = await streamGentleSpeechPcm({
        text: cleanText,
        lang: normalizedLang,
        locale: safeLocale || undefined,
        voiceGender: normalizedGender,
        voiceName: typeof voiceName === 'string' ? voiceName : undefined,
        module: normalizedMod,
        emotion: typeof emotion === 'string' ? emotion : undefined,
        signal: controller.signal,
        onMp3: async (data, mimeType) => {
          chunksSent += 1;
          await writeFrame({ type: 'audio_mp3', data, mimeType });
        },
        onChunk: async (data) => {
          chunksSent += 1;
          await writeFrame({ type: 'audio', data });
        },
      });
      if (gentleRescue.chunksSent > 0) {
        provider = gentleRescue.provider;
        model = gentleRescue.model;
        voice = gentleRescue.voice;
      }
    }

    if (!controller.signal.aborted && !res.writableEnded) {
      await writeFrame(chunksSent > 0
        ? { type: 'done', chunksSent, model, voice }
        : { type: 'error', error: 'TTS stream unavailable' });
      if (!res.writableEnded) res.end();
    }
  } catch (err: any) {
    if (!controller.signal.aborted && !res.writableEnded) {
      await writeFrame(chunksSent > 0
        ? { type: 'done', chunksSent, model, voice }
        : { type: 'error', error: String(err?.message || 'TTS stream failed').slice(0, 180) });
      if (!res.writableEnded) res.end();
    }
  } finally {
    res.off('close', abortOnDisconnect);
    req.off('aborted', abortOnDisconnect);
  }
});

app.post('/api/ai/tts', async (req, res) => {
  const { text, voiceName, voiceGender, emotion, module: speechModule = 'general', lang = 'zh', locale } = req.body || {};
  // 发音变体（语言中心英式/美式等）：只接受白名单 locale，防止任意值透传
  const TTS_LOCALE_ALLOWLIST = new Set(['ar-SA', 'en-US', 'en-GB', 'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'ja-JP', 'ko-KR', 'ru-RU', 'de-DE', 'de-AT', 'it-IT', 'zh-CN', 'zh-TW']);
  const safeLocale = typeof locale === 'string' && TTS_LOCALE_ALLOWLIST.has(locale) ? locale : '';
  const cleanText = typeof text === 'string' ? stripAiControlTags(text).reply.trim().slice(0, 600) : '';
  if (!cleanText) {
    return res.status(400).json({ success: false, error: 'text is required' });
  }
  const normalizedGender =
    voiceGender === 'male' || voiceGender === 'female' || voiceGender === 'auto'
      ? voiceGender
      : 'auto';
  // TTS 磁盘缓存（2026-12-04 免费提速②）：只缓存短文本（词表/字母/例句），
  // 长对话回复不落盘；内存缓存行为不变，磁盘层在内存未命中时兜底、合成成功后回写。
  const ttsDiskCacheable = cleanText.length <= TTS_DISK_CACHE_MAX_TEXT_LEN;
  // 朗读高亮跟随（增量）：客户端可传 segments:[{id,text}]，响应增量返回按长度比例
  // 估算的时间区间 timings（estimated:true，谷歌 TTS 无词级时间戳，不冒充精确值）。
  const ttsSegments: TtsTimingSegmentInput[] = Array.isArray(req.body?.segments)
    ? req.body.segments
        .filter((s: any) => s && typeof s.id === 'string' && typeof s.text === 'string')
        .slice(0, 200)
        .map((s: any) => ({ id: String(s.id).slice(0, 200), text: String(s.text).slice(0, 2000) }))
    : [];
  const wavDurationSec = (buf: Buffer | null | undefined): number | undefined => {
    // normalizeTtsAudioToSteadyWav 输出 24kHz 单声道 PCM16 WAV：时长 ≈ (字节-44)/48000
    if (!buf || buf.length <= 44) return undefined;
    const sec = (buf.length - 44) / 48000;
    return Number.isFinite(sec) && sec > 0 ? sec : undefined;
  };
  const timingsFor = (audioBuf: Buffer | null | undefined) =>
    ttsSegments.length > 0
      ? { timings: estimateSegmentTimings(ttsSegments, { lang: typeof lang === 'string' ? lang : 'zh', durationSec: wavDurationSec(audioBuf) }), timingsEstimated: true as const }
      : {};
  // Fish Audio 克隆声音（主人本人的声音）：配置后全站 AI 语音优先用它，失败自动回退 Gemini
  // 但语言中心用户明确选了声音（温柔女声/低沉男声等）时必须用所选声音，不能被 Fish 覆盖
  // 用户定版（2026-11-27）：全站声音必须用谷歌（Gemini）的声音，Fish 克隆声音停用
  const fishCfg = store.fishVoiceConfig();
  const hasExplicitLanguageVoice =
    String(speechModule || '') === 'language' &&
    ALLOWED_EXPRESSIVE_VOICES.has(String(voiceName || '') as ExpressiveVoiceName);
  const useFishVoice: boolean = false;
  if (useFishVoice && !hasExplicitLanguageVoice && fishCfg.apiKey && fishCfg.voiceId) {
    const fishCacheKey = `fish:${fishCfg.voiceId}:${cleanText}`;
    const fishCached = geminiTtsWavCache.get(fishCacheKey);
    if (fishCached) {
      return res.json({ success: true, mimeType: 'audio/mpeg', model: fishCached.model, voiceName: fishCached.voice, audioBase64: fishCached.audioBase64, cached: true });
    }
    try {
      const fishStartedAt = Date.now();
      const fishRes = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fishCfg.apiKey}`, model: 's2.1-pro-free', 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, format: 'mp3', reference_id: fishCfg.voiceId, latency: 'balanced', temperature: 0.7, top_p: 0.8 }),
        signal: AbortSignal.timeout(30000),
      });
      if (fishRes.ok) {
        const buf = Buffer.from(await fishRes.arrayBuffer());
        const audioBase64 = buf.toString('base64');
        if (geminiTtsWavCache.size >= 96) {
          const oldest = geminiTtsWavCache.keys().next().value;
          if (oldest) geminiTtsWavCache.delete(oldest);
        }
        geminiTtsWavCache.set(fishCacheKey, { audioBase64, model: 's2.1-pro-free', voice: 'fish-clone' });
        recordBossModuleAiEvent('voice', { provider: 'Fish Audio Clone', model: 's2.1-pro-free', voice: 'fish-clone', latencyMs: Date.now() - fishStartedAt, status: 'ok' });
        return res.json({ success: true, mimeType: 'audio/mpeg', model: 's2.1-pro-free', voiceName: 'fish-clone', audioBase64 });
      }
    } catch {
      // Fish 失败则继续走 Gemini
    }
  }
  // Library & AI Center human voice fast path: Gemini 2.5 Studio Human Voice -> Flagship Microsoft Neural (~350ms, zero robotic fallback)
  if ((String(speechModule || '') === 'library' || String(speechModule || '') === 'aihub' || String(speechModule || '') === 'general') && !hasExplicitLanguageVoice) {
    const gentleStartedAt = Date.now();
    try {
      const gentle = await synthesizeGentleSpeechAudio({
        text: cleanText,
        lang: typeof lang === 'string' ? lang : 'zh',
        locale: safeLocale || undefined,
        voiceGender: normalizedGender,
        voiceName: typeof voiceName === 'string' ? voiceName : undefined,
        module: String(speechModule || 'general'),
        emotion: typeof emotion === 'string' ? emotion : undefined,
      });
      if (gentle) {
        recordBossModuleAiEvent('voice', {
          provider: gentle.provider,
          model: gentle.model,
          voice: gentle.voiceName,
          latencyMs: Date.now() - gentleStartedAt,
          status: 'ok',
        });
        return res.json({
          success: true,
          mimeType: gentle.mimeType,
          model: gentle.model,
          voiceName: gentle.voiceName,
          resolvedGender: gentle.resolvedGender,
          audioBase64: gentle.audioBase64,
          cached: gentle.cached,
          ...timingsFor(undefined),
        });
      }
    } catch {
      // Fall through to Piper / Gemini below
    }
  }

  // 开源像真人声音（Piper，2026-12-01 Boss 拍板「接入吧，要像真人」，阿语用他点名的
  // Piper kareem；「全站只用谷歌声音」规矩已由 Boss 本人于 2026-12-01 撤掉）：
  // 阿/中/英优先走 VPS Piper 小服务（one-piper-tts :8792），失败/超时自动回落下面
  // 谷歌链，用户无感；语言中心用户显式选了谷歌声音时不覆盖；env ONE_OPENSOURCE_TTS=0 回滚。
  if (isOneAiSwitchOn('ONE_OPENSOURCE_TTS') && !hasExplicitLanguageVoice && opensourceTtsLocaleOk(safeLocale)) {
    const osLang = detectOpensourceTtsLang(cleanText, lang);
    if (osLang) {
      const osCacheKey = `piper:${osLang}:${safeLocale}:${cleanText}`;
      const osCached = geminiTtsWavCache.get(osCacheKey);
      if (osCached) {
        return res.json({
          success: true,
          mimeType: 'audio/wav',
          model: osCached.model,
          voiceName: osCached.voice,
          audioBase64: osCached.audioBase64,
          cached: true,
          ...timingsFor(Buffer.from(osCached.audioBase64, 'base64')),
        });
      }
      if (ttsDiskCacheable) {
        const osDiskHit = getTtsDiskCache(osCacheKey);
        if (osDiskHit) {
          if (geminiTtsWavCache.size >= 96) {
            const oldest = geminiTtsWavCache.keys().next().value;
            if (oldest) geminiTtsWavCache.delete(oldest);
          }
          geminiTtsWavCache.set(osCacheKey, osDiskHit);
          return res.json({
            success: true,
            mimeType: 'audio/wav',
            model: osDiskHit.model,
            voiceName: osDiskHit.voice,
            audioBase64: osDiskHit.audioBase64,
            cached: true,
            ...timingsFor(Buffer.from(osDiskHit.audioBase64, 'base64')),
          });
        }
      }
      const vpsCfg = store.vpsAgentConfig();
      const osResult = await synthesizeOpensourceTts({
        text: cleanText,
        lang: osLang,
        locale: safeLocale || undefined,
        vpsAgentUrl: vpsCfg.url,
        secret: vpsCfg.secret,
      });
      if (osResult) {
        const wavBuffer = normalizeTtsAudioToSteadyWav(osResult.wav, 24000, 1);
        const audioBase64 = wavBuffer.toString('base64');
        if (geminiTtsWavCache.size >= 96) {
          const oldest = geminiTtsWavCache.keys().next().value;
          if (oldest) geminiTtsWavCache.delete(oldest);
        }
        geminiTtsWavCache.set(osCacheKey, { audioBase64, model: 'piper-tts', voice: osResult.voice });
        if (ttsDiskCacheable) setTtsDiskCache(osCacheKey, { audioBase64, model: 'piper-tts', voice: osResult.voice });
        recordBossModuleAiEvent('voice', {
          provider: 'Piper OpenSource TTS',
          model: 'piper-tts',
          voice: osResult.voice,
          latencyMs: osResult.latencyMs,
          status: 'ok',
        });
        return res.json({
          success: true,
          mimeType: 'audio/wav',
          model: 'piper-tts',
          voiceName: osResult.voice,
          audioBase64,
          ...timingsFor(wavBuffer),
        });
      }
    }
  }
  const ai = getGeminiTtsClient();
  if (!ai) {
    return res.status(503).json({ success: false, error: 'GEMINI_API_KEY not configured' });
  }

  const ttsStartedAt = Date.now();
  const expressiveSpec = buildExpressiveTtsStyle({
    module: typeof speechModule === 'string' ? speechModule : 'general',
    emotion: typeof emotion === 'string' ? emotion : undefined,
    lang: typeof lang === 'string' ? lang : 'zh',
    locale: safeLocale || undefined,
  });
  // 发音教学短文本（语言基础点读/词典，2026-12-01 用户反馈发音不对）：聊天式语气会把单个
  // 字母/单词读飘、加词或吞音；短文本改用逐字清晰慢读，只读给定文本，一个字不多不少
  const ttsStyleInstruction =
    String(speechModule) === 'language' && cleanText.length <= 40
      ? `${expressiveSpec.styleInstruction} For this short teaching text: pronounce exactly the given text only — clear, slow, precise diction, word by word. Do not add, drop, repeat or change any word.`
      : expressiveSpec.styleInstruction;
  const safeVoice: ExpressiveVoiceName = ALLOWED_EXPRESSIVE_VOICES.has(String(voiceName || '') as ExpressiveVoiceName)
    ? (String(voiceName) as ExpressiveVoiceName)
    : expressiveSpec.voiceName;

  const cacheKey = `${safeVoice}:${String(speechModule)}:${String(emotion || 'auto')}:${safeLocale || String(lang)}:${ttsStyleInstruction !== expressiveSpec.styleInstruction ? 'diction:' : ''}${cleanText}`;
  const cached = geminiTtsWavCache.get(cacheKey);
  if (cached) {
    return res.json({
      success: true,
      mimeType: 'audio/wav',
      model: cached.model,
      voiceName: cached.voice,
      audioBase64: cached.audioBase64,
      cached: true,
      ...timingsFor(Buffer.from(cached.audioBase64, 'base64')),
    });
  }

  // 磁盘缓存层（2026-12-04 免费提速②）：内存未命中先查磁盘（重启不冷），
  // 命中回填内存直接出声；只对短文本（词表/字母/例句）生效。
  if (ttsDiskCacheable) {
    const diskHit = getTtsDiskCache(cacheKey);
    if (diskHit) {
      if (geminiTtsWavCache.size >= 96) {
        const oldest = geminiTtsWavCache.keys().next().value;
        if (oldest) geminiTtsWavCache.delete(oldest);
      }
      geminiTtsWavCache.set(cacheKey, diskHit);
      return res.json({
        success: true,
        mimeType: 'audio/wav',
        model: diskHit.model,
        voiceName: diskHit.voice,
        audioBase64: diskHit.audioBase64,
        cached: true,
        ...timingsFor(Buffer.from(diskHit.audioBase64, 'base64')),
      });
    }
  }

  let lastErr: any = null;

  for (let i = 0; i < expressiveSpec.ttsModels.length; i++) {
    const ttsModel = expressiveSpec.ttsModels[i];
    try {
      const response: any = await ai.models.generateContent({
        model: ttsModel,
        contents: [{ role: 'user', parts: [{ text: cleanText }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: safeVoice },
            },
          },
        } as any,
      });
      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      const data = inlineData?.data;
      if (!data) continue;
      const rawBuf = Buffer.from(data, 'base64');
      const wavBuffer = normalizeTtsAudioToSteadyWav(rawBuf, 24000, 1);
      const audioBase64 = wavBuffer.toString('base64');

      if (geminiTtsWavCache.size >= 96) {
        const oldest = geminiTtsWavCache.keys().next().value;
        if (oldest) geminiTtsWavCache.delete(oldest);
      }
      geminiTtsWavCache.set(cacheKey, { audioBase64, model: ttsModel, voice: safeVoice });
      if (ttsDiskCacheable) setTtsDiskCache(cacheKey, { audioBase64, model: ttsModel, voice: safeVoice });

      recordBossModuleAiEvent('voice', {
        provider: 'Gemini 3.8 Expressive TTS',
        model: ttsModel,
        voice: safeVoice,
        latencyMs: Date.now() - ttsStartedAt,
        status: i === 0 ? 'ok' : 'fallback',
      });

      return res.json({
        success: true,
        mimeType: 'audio/wav',
        model: ttsModel,
        voiceName: safeVoice,
        audioBase64,
        ...timingsFor(wavBuffer),
      });
    } catch (err: any) {
      lastErr = err;
    }
  }

  // Final ultra-fast gentle fallback if Gemini TTS is slow/unavailable
  try {
    const gentleFallback = await synthesizeGentleSpeechAudio({
      text: cleanText,
      lang: typeof lang === 'string' ? lang : 'zh',
      locale: safeLocale || undefined,
      voiceGender: normalizedGender,
      voiceName: typeof voiceName === 'string' ? voiceName : undefined,
    });
    if (gentleFallback) {
      recordBossModuleAiEvent('voice', {
        provider: gentleFallback.provider,
        model: gentleFallback.model,
        voice: gentleFallback.voiceName,
        latencyMs: Date.now() - ttsStartedAt,
        status: 'fallback',
      });
      return res.json({
        success: true,
        mimeType: gentleFallback.mimeType,
        model: gentleFallback.model,
        voiceName: gentleFallback.voiceName,
        resolvedGender: gentleFallback.resolvedGender,
        audioBase64: gentleFallback.audioBase64,
        cached: gentleFallback.cached,
        ...timingsFor(undefined),
      });
    }
  } catch {}

  recordBossModuleAiEvent('voice', {
    provider: 'Gemini 3.8 Expressive TTS',
    model: expressiveSpec.ttsModels[0],
    voice: safeVoice,
    latencyMs: Date.now() - ttsStartedAt,
    status: 'error',
    error: lastErr?.message || 'TTS generation failed',
  });
  return res.status(502).json({ success: false, error: lastErr?.message || 'TTS generation failed' });
});

const ttsAudioCache = new Map<string, Buffer>();
// AI 中心内置浏览器：服务器代理打开网页（实现见 server/browserProxy.ts）
// 登录鉴权 + Cookie 会话保持 + 字符集解码 + 资源全改走代理 + 失败中文分类页
const browserPageProxyHandler = createBrowserProxyHandler({
  resolveUser: (req) => {
    const sessionKey = browserSessionKey(req);
    return sessionKey ? { sessionKey } : undefined;
  },
  proxyPath: '/api/browser/page',
});
// 小浏览器表单转发：urlencoded / multipart（含文件上传）原样透传给上游，
// 全局只有 JSON 解析器会把表单体丢掉，必须在代理路由上单独 raw 解析。
const browserRawBodyParser = express.raw({
  type: ['multipart/form-data', 'application/x-www-form-urlencoded'],
  limit: '25mb',
});
app.get('/api/browser/page', browserPageProxyHandler);
app.post('/api/browser/page', browserRawBodyParser, browserPageProxyHandler);
app.options('/api/browser/page', browserPageProxyHandler);

// AI 的小电脑工作区：严格按用户/会话隔离、路径隔离的文件工作台 API
app.get('/api/ai/files', (req, res) => {
  const ws = resolveAiWorkspaceDirFromReq(req);
  if (!ws) return res.status(401).json({ success: false, error: 'Unauthorized workspace' });
  try {
    if (!fs.existsSync(ws.dir)) {
      return res.json({ success: true, files: [] });
    }
    const qs = ws.profileKeyParam ? `?profileKey=${encodeURIComponent(ws.profileKeyParam)}` : '';
    const entries = fs.readdirSync(ws.dir, { withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => {
        const resolved = resolveConfinedFilePath(ws.dir, d.name);
        if (!resolved) return null;
        const stat = fs.statSync(resolved.resolvedPath);
        const ext = path.extname(resolved.safeName).toLowerCase().replace(/^\./, '');
        return {
          name: resolved.safeName,
          size: stat.size,
          updatedAt: stat.mtimeMs,
          ext,
          downloadUrl: `/api/ai/files/${encodeURIComponent(resolved.safeName)}${qs}`,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 100);
    return res.json({ success: true, files: entries });
  } catch {
    return res.status(500).json({ success: false, error: 'Unable to list workspace files' });
  }
});

// 小浏览器内置 YouTube：服务端搜视频，客户端在小浏览器里直接列表+播放，不跳出页面
app.get('/api/browser/youtube-search', async (req, res) => {
  if (!requireBrowserUserJson(req, res)) return;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (!q) return res.json({ success: true, videos: [] });
  try {
    const { response: upstream } = await safePublicFetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-CN`,
      {
        timeoutMs: 15000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Cookie: 'CONSENT=YES+cb.20240101-00-p0.en+FX+001; SOCS=CAISHAgCEhJnd3NfMjAyNDAxMDEtMF9SQzIaAmVuIAEaBgiA_LyaBg',
        },
      }
    );
    const html = await upstream.text();
    const marker = 'var ytInitialData = ';
    const start = html.indexOf(marker);
    if (start < 0) return res.json({ success: false, videos: [], error: 'YouTube 搜索暂时不可用' });
    // 平衡括号扫描取出完整 JSON
    let depth = 0;
    let end = -1;
    for (let i = start + marker.length; i < html.length; i += 1) {
      const ch = html[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end < 0) return res.json({ success: false, videos: [], error: 'YouTube 搜索暂时不可用' });
    const data = JSON.parse(html.slice(start + marker.length, end));
    const videos: Array<{ id: string; title: string; thumb: string; duration: string; channel: string }> = [];
    const seen = new Set<string>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object' || videos.length >= 24) return;
      const obj = node as Record<string, unknown>;
      const vr = obj.videoRenderer as Record<string, unknown> | undefined;
      if (vr && typeof vr.videoId === 'string' && !seen.has(vr.videoId)) {
        seen.add(vr.videoId);
        const titleRuns = (vr.title as { runs?: Array<{ text?: string }> } | undefined)?.runs || [];
        const thumbs = (vr.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails || [];
        const ownerRuns = (vr.ownerText as { runs?: Array<{ text?: string }> } | undefined)?.runs || [];
        videos.push({
          id: vr.videoId,
          title: titleRuns.map((r) => r.text || '').join('') || '视频',
          thumb: thumbs.length ? String(thumbs[thumbs.length - 1].url || '') : `https://i.ytimg.com/vi/${vr.videoId}/mqdefault.jpg`,
          duration: String((vr.lengthText as { simpleText?: string } | undefined)?.simpleText || ''),
          channel: ownerRuns.map((r) => r.text || '').join(''),
        });
      }
      for (const v of Object.values(obj)) walk(v);
    };
    walk(data);
    return res.json({ success: true, videos });
  } catch {
    return res.json({ success: false, videos: [], error: 'YouTube 搜索暂时不可用' });
  }
});

// 小浏览器多平台视频搜索（用户定版 2026-11-28：AI 中心聊天小框不只 YouTube，
// 看视频可弹 B站，刷短视频走 Shorts/B站）：统一返回官方嵌入可播的条目，
// platform=auto 时按实时情况选（用户定版 2026-11-28）：两边结果按相关性统一
// 打分排序，不再按中文占比一律 B站优先；只走官方嵌入，不接聚合源。
const parseVideoDurationSeconds = (text: string): number => {
  const parts = String(text || '').trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return Number.MAX_SAFE_INTEGER;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};

const searchYouTubeVideosForBrowser = async (
  q: string
): Promise<Array<{ id: string; title: string; thumb: string; duration: string; channel: string }>> => {
  const { response: upstream } = await safePublicFetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-CN`,
    {
      timeoutMs: 15000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Cookie: 'CONSENT=YES+cb.20240101-01-p0.en+FX+1; SOCS=CAESEwgDEgk2NzM0NjU5NjkaAmVuIAEaBgiA_LyaBg',
      },
    }
  );
  const html = await upstream.text();
  const marker = 'var ytInitialData = ';
  const start = html.indexOf(marker);
  if (start < 0) return [];
  let depth = 0;
  let end = -1;
  for (let i = start + marker.length; i < html.length; i += 1) {
    const ch = html[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) return [];
  const data = JSON.parse(html.slice(start + marker.length, end));
  const videos: Array<{ id: string; title: string; thumb: string; duration: string; channel: string }> = [];
  const seen = new Set<string>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object' || videos.length >= 24) return;
    const obj = node as Record<string, unknown>;
    const vr = obj.videoRenderer as Record<string, unknown> | undefined;
    if (vr && typeof vr.videoId === 'string' && !seen.has(vr.videoId)) {
      seen.add(vr.videoId);
      const titleRuns = (vr.title as { runs?: Array<{ text?: string }> } | undefined)?.runs || [];
      const thumbs = (vr.thumbnail as { thumbnails?: Array<{ url?: string }> } | undefined)?.thumbnails || [];
      const ownerRuns = (vr.ownerText as { runs?: Array<{ text?: string }> } | undefined)?.runs || [];
      videos.push({
        id: vr.videoId,
        title: titleRuns.map((r) => r.text || '').join('') || '视频',
        thumb: thumbs.length ? String(thumbs[thumbs.length - 1].url || '') : `https://i.ytimg.com/vi/${vr.videoId}/mqdefault.jpg`,
        duration: String((vr.lengthText as { simpleText?: string } | undefined)?.simpleText || ''),
        channel: ownerRuns.map((r) => r.text || '').join(''),
      });
    }
    for (const v of Object.values(obj)) walk(v);
  };
  walk(data);
  return videos;
};

app.get('/api/browser/video-search', async (req, res) => {
  if (!requireBrowserUserJson(req, res)) return;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (!q) return res.json({ success: true, videos: [] });
  const platformRaw = typeof req.query.platform === 'string' ? req.query.platform.toLowerCase() : 'auto';
  const shorts = req.query.shorts === '1';
  // 用户明说平台就按说的来；没说（auto）按实时情况选，不再按中文占比一律 B站优先。
  const explicitPlatform: 'youtube' | 'bilibili' | null =
    platformRaw === 'youtube' || platformRaw === 'bilibili' ? platformRaw : null;
  type BrowserVideoItem = {
    platform: 'youtube' | 'bilibili';
    id: string;
    title: string;
    thumb: string;
    duration: string;
    channel: string;
    embedUrl: string;
    // 竖屏提示（标题带 shorts 等信号时标 true；客户端还会量封面比例兜底）
    vertical?: boolean;
  };
  const titleLooksVertical = (title: string): boolean => /#shorts|#ytshort|竖屏/i.test(title);
  const fetchYouTubeItems = async (): Promise<BrowserVideoItem[]> => {
    try {
      const found = await searchYouTubeVideosForBrowser(shorts ? `${q} shorts` : q);
      return found.map((v) => ({
        platform: 'youtube' as const,
        id: v.id,
        title: v.title,
        thumb: v.thumb,
        duration: v.duration,
        channel: v.channel,
        embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1`,
        ...(titleLooksVertical(v.title) ? { vertical: true } : {}),
      }));
    } catch {
      return [];
    }
  };
  const fetchBilibiliItems = async (): Promise<BrowserVideoItem[]> => {
    try {
      const found = await searchBilibiliVideos(q, 16);
      const items: BrowserVideoItem[] = [];
      for (const b of found) {
        if (!b.bvid) continue;
        items.push({
          platform: 'bilibili',
          id: b.bvid,
          title: b.title || '视频',
          thumb: b.pic || '',
          duration: b.duration || '',
          channel: b.author || '',
          embedUrl: buildBilibiliEmbedUrl(b.bvid, true),
          ...(titleLooksVertical(b.title || '') ? { vertical: true } : {}),
        });
      }
      return items;
    } catch {
      return [];
    }
  };
  let ytItems: BrowserVideoItem[] = [];
  let biliItems: BrowserVideoItem[] = [];
  if (explicitPlatform === 'youtube') {
    ytItems = await fetchYouTubeItems();
    if (ytItems.length === 0) biliItems = await fetchBilibiliItems();
  } else if (explicitPlatform === 'bilibili') {
    biliItems = await fetchBilibiliItems();
    if (biliItems.length === 0) ytItems = await fetchYouTubeItems();
  } else {
    [ytItems, biliItems] = await Promise.all([fetchYouTubeItems(), fetchBilibiliItems()]);
  }
  // 按实时情况选（用户定版 2026-11-28）：两边结果统一按相关性打分，
  // 第一个播的就是最对题的；平台先验只做小幅 tie-break（中文影视 B站、
  // 外文查询 YouTube），不再按中文占比一律 B站优先。
  const tokenizeForVideoRank = (s: string): string[] => {
    const lower = String(s || '').toLowerCase();
    const tokens = new Set<string>();
    for (const m of lower.matchAll(/[a-z0-9]{2,}|[\u0600-\u06FF]{2,}/g)) tokens.add(m[0]);
    for (const m of lower.matchAll(/[\u4e00-\u9fff]+/g)) {
      const run = m[0];
      if (run.length === 1) tokens.add(run);
      for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
    }
    return [...tokens];
  };
  const queryTokens = tokenizeForVideoRank(q);
  const queryCompact = q.toLowerCase().replace(/\s+/g, '');
  const chineseDramaLike = /(电影|电视剧|剧集|综艺|国漫|国产|华语|古装剧|偶像剧)/.test(q);
  const foreignScriptLike =
    /[a-zA-Z\u0600-\u06FF]/.test(q) && (q.match(/[\u4e00-\u9fff]/g) || []).length === 0;
  const scoreVideoItem = (item: BrowserVideoItem, rank: number): number => {
    let score = Math.max(0, 12 - rank);
    const titleCompact = item.title.toLowerCase().replace(/\s+/g, '');
    if (queryCompact && titleCompact.includes(queryCompact)) score += 50;
    if (queryTokens.length > 0) {
      const titleTokens = new Set(tokenizeForVideoRank(item.title));
      const channelTokens = new Set(tokenizeForVideoRank(item.channel));
      const titleHits = queryTokens.filter((t) => titleTokens.has(t)).length;
      const channelHits = queryTokens.filter((t) => channelTokens.has(t)).length;
      score += (titleHits / queryTokens.length) * 40;
      score += (channelHits / queryTokens.length) * 10;
    }
    if (/4k|2160|1080|高清|\bhd\b/i.test(item.title)) score += 4;
    if (/官方|official/i.test(`${item.channel} ${item.title}`)) score += 5;
    const dur = parseVideoDurationSeconds(item.duration);
    if (shorts) {
      if (dur <= 70) score += 14;
      else if (dur <= 180) score += 8;
      else if (dur > 600 && dur !== Number.MAX_SAFE_INTEGER) score -= 8;
    } else if (dur > 0 && dur < 25) {
      score -= 6;
    }
    if (
      !/(解说|剪辑|预告|片段|reaction)/i.test(q) &&
      /(解说|剪辑|预告|片段|reaction)/i.test(item.title)
    ) {
      score -= 5;
    }
    if (chineseDramaLike && item.platform === 'bilibili') score += 6;
    if (foreignScriptLike && item.platform === 'youtube') score += 6;
    return score;
  };
  const ranked = [
    ...ytItems.map((v, i) => ({ v, rank: i, score: scoreVideoItem(v, i) })),
    ...biliItems.map((v, i) => ({ v, rank: i, score: scoreVideoItem(v, i) })),
  ].sort((a, b) => b.score - a.score || a.rank - b.rank);
  if (shorts) {
    // 刷短视频：短的排前面，同为短视频时相关性高的在前
    ranked.sort(
      (a, b) =>
        parseVideoDurationSeconds(a.v.duration) - parseVideoDurationSeconds(b.v.duration) ||
        b.score - a.score
    );
  }
  const videos = ranked.map((r) => r.v);
  return res.json({
    success: videos.length > 0,
    videos: videos.slice(0, 24),
    pickedPlatform: videos[0]?.platform || null,
    ...(videos.length === 0 ? { error: '没搜到，换个词试试' } : {}),
  });
});

// 小浏览器字幕：查某个 YouTube 视频有没有字幕轨、有哪些语言（供 AI 开字幕前核对，
// 没有字幕轨就如实说没有，不让用户自己去播放器里点）
app.get('/api/browser/youtube-captions', async (req, res) => {
  if (!requireBrowserUserJson(req, res)) return;
  const v = typeof req.query.v === 'string' ? req.query.v.trim().slice(0, 40) : '';
  if (!/^[\w-]{6,20}$/.test(v)) return res.json({ success: false, tracks: [], error: '视频编号不对' });
  try {
    const { response: upstream } = await safePublicFetch(
      `https://www.youtube.com/watch?v=${encodeURIComponent(v)}&hl=zh-CN`,
      {
        timeoutMs: 15000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Cookie: 'CONSENT=YES+cb; SOCS=CAI',
        },
      }
    );
    const html = await upstream.text();
    const marker = 'var ytInitialPlayerResponse = ';
    const start = html.indexOf(marker);
    if (start < 0) return res.json({ success: false, tracks: [], error: '字幕信息暂时查不到' });
    let depth = 0;
    let end = -1;
    for (let i = start + marker.length; i < html.length; i += 1) {
      const ch = html[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end < 0) return res.json({ success: false, tracks: [], error: '字幕信息暂时查不到' });
    const data = JSON.parse(html.slice(start + marker.length, end));
    // 没有 captions 字段 = 这次没查到（YouTube 对部分请求不下发字幕信息），
    // 不能误判成「视频没有字幕」；字段在但轨道为空才是真没有。
    if (!data?.captions?.playerCaptionsTracklistRenderer) {
      return res.json({ success: false, tracks: [], error: '字幕信息暂时查不到' });
    }
    const rawTracks =
      data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    const tracks = (Array.isArray(rawTracks) ? rawTracks : [])
      .map((t: any) => ({
        languageCode: String(t?.languageCode || ''),
        name: String(t?.name?.simpleText || (t?.name?.runs || []).map((r: any) => r?.text || '').join('') || t?.languageCode || ''),
        kind: String(t?.kind || ''),
      }))
      .filter((t: { languageCode: string }) => t.languageCode);
    return res.json({ success: true, tracks });
  } catch {
    return res.json({ success: false, tracks: [], error: '字幕信息暂时查不到' });
  }
});

// 夫妻定制款互相感知：固定账号客户端上报当前活动（仅 00001/00002 生效）
// 上报响应顺带带回待送达的互叫/分享消息，对方伙伴会出声询问是否接受
// 鉴权：必须登录且会话为固定账号，编号以会话为准（requireFixedMemberNumber）
app.post('/api/presence/report', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const ok = reportPartnerPresence(mn, req.body?.activity, req.body?.detail);
  const deliveries = takePartnerDeliveries(mn);
  return res.json({ success: true, recorded: ok, deliveries });
});

// 夫妻互叫 + 互动分享：发送方把叫人/书/歌/页面/留言放进传话通道（仅 00001/00002）
app.post('/api/partner/send', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const result = sendPartnerDelivery(mn, req.body || {});
  return res.json({ success: result.ok, ...result });
});

// 接收方轮询待送达消息（取走即清）
app.get('/api/partner/pending', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const deliveries = takePartnerDeliveries(mn);
  return res.json({ success: true, deliveries });
});

// 夫妻语音通话（状态式信令：offer/answer/ICE 候选存服务器状态，可重复读不丢，
// 任何页面原地接听；ICE 服务器含 TURN 兜底）
app.post('/api/partner/call/start', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const result = startCoupleCall(mn, req.body?.offer, req.body?.withVideo);
  return res.json({ success: result.ok, ...result, iceServers: getCoupleCallIceServers() });
});

app.post('/api/partner/call/offer', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const ok = updateCoupleCallOffer(mn, req.body?.offer);
  return res.json({ success: ok });
});

app.post('/api/partner/call/answer', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const ok = answerCoupleCall(mn, req.body?.answer);
  return res.json({ success: ok });
});

app.post('/api/partner/call/candidate', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const ok = addCoupleCallCandidate(mn, req.body?.candidate);
  return res.json({ success: ok });
});

app.post('/api/partner/call/end', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const ok = endCoupleCall(mn, req.body?.reason);
  return res.json({ success: ok });
});

app.get('/api/partner/call/state', (req, res) => {
  const mn = requireFixedMemberNumber(req, res);
  if (!mn) return;
  const call = getCoupleCallState(mn, req.query?.afterSeq);
  return res.json({ success: true, call, iceServers: getCoupleCallIceServers() });
});

app.post('/api/ai/files', (req, res) => {
  const ws = resolveAiWorkspaceDirFromReq(req);
  if (!ws) return res.status(401).json({ success: false, error: 'Unauthorized workspace' });
  const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const rawContent = typeof req.body?.content === 'string' ? req.body.content : '';
  if (!rawName) return res.status(400).json({ success: false, error: 'File name is required' });
  if (rawContent.length > 1024 * 1024) {
    return res.status(413).json({ success: false, error: 'File content exceeds 1 MB limit' });
  }
  const target = resolveConfinedFilePath(ws.dir, rawName);
  if (!target) return res.status(400).json({ success: false, error: 'Invalid file name' });
  try {
    fs.mkdirSync(ws.dir, { recursive: true });
    fs.writeFileSync(target.resolvedPath, rawContent, 'utf8');
    const stat = fs.statSync(target.resolvedPath);
    const ext = path.extname(target.safeName).toLowerCase().replace(/^\./, '');
    const qs = ws.profileKeyParam ? `?profileKey=${encodeURIComponent(ws.profileKeyParam)}` : '';
    return res.json({
      success: true,
      file: {
        name: target.safeName,
        size: stat.size,
        updatedAt: stat.mtimeMs,
        ext,
        downloadUrl: `/api/ai/files/${encodeURIComponent(target.safeName)}${qs}`,
      },
    });
  } catch {
    return res.status(500).json({ success: false, error: 'Failed to save workspace file' });
  }
});

app.get('/api/ai/files/:name/content', (req, res) => {
  const ws = resolveAiWorkspaceDirFromReq(req);
  if (!ws) return res.status(401).json({ success: false, error: 'Unauthorized workspace' });
  const resolved = resolveConfinedFilePath(ws.dir, String(req.params.name || ''));
  if (!resolved) return res.status(400).json({ success: false, error: 'Invalid file name' });
  if (!fs.existsSync(resolved.resolvedPath) || !fs.statSync(resolved.resolvedPath).isFile()) {
    return res.status(404).json({ success: false, error: 'File not found' });
  }
  const stat = fs.statSync(resolved.resolvedPath);
  if (stat.size > 512 * 1024) {
    return res.status(413).json({ success: false, error: 'File too large for inline editor' });
  }
  const content = fs.readFileSync(resolved.resolvedPath, 'utf8');
  const ext = path.extname(resolved.safeName).toLowerCase().replace(/^\./, '');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.json({
    success: true,
    name: resolved.safeName,
    size: stat.size,
    updatedAt: stat.mtimeMs,
    ext,
    content,
  });
});

app.delete('/api/ai/files/:name', (req, res) => {
  const ws = resolveAiWorkspaceDirFromReq(req);
  if (!ws) return res.status(401).json({ success: false, error: 'Unauthorized workspace' });
  const resolved = resolveConfinedFilePath(ws.dir, String(req.params.name || ''));
  if (!resolved) return res.status(400).json({ success: false, error: 'Invalid file name' });
  if (!fs.existsSync(resolved.resolvedPath) || !fs.statSync(resolved.resolvedPath).isFile()) {
    return res.status(404).json({ success: false, error: 'File not found' });
  }
  try {
    fs.unlinkSync(resolved.resolvedPath);
    return res.json({ success: true, deleted: resolved.safeName });
  } catch {
    return res.status(500).json({ success: false, error: 'Failed to delete file' });
  }
});

app.get('/api/ai/files/:name', (req, res) => {
  const ws = resolveAiWorkspaceDirFromReq(req);
  if (!ws) return res.status(401).send('unauthorized');
  const resolved = resolveConfinedFilePath(ws.dir, String(req.params.name || ''));
  if (!resolved) return res.status(400).send('bad name');
  if (!fs.existsSync(resolved.resolvedPath) || !fs.statSync(resolved.resolvedPath).isFile()) {
    return res.status(404).send('not found');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(resolved.safeName)}`);
  return res.sendFile(resolved.resolvedPath);
});

app.get('/api/ai/tts', async (req, res) => {
  const rawText = typeof req.query.text === 'string' ? req.query.text.trim() : '';
  const langParam = req.query.lang === 'en' ? 'en' : 'zh';
  const spdNum = Math.max(3, Math.min(6, Number(req.query.spd) || 5));
  if (!rawText) return res.status(400).json({ success: false, error: 'text required' });

  const cleanText = rawText
    .replace(/\[\[(?:EMO|EMOTION):[^\]]+\]\]/gi, '')
    .replace(/\[\[ACTION:[\s\S]*?\]\]/g, '')
    .trim()
    .slice(0, 220);
  if (!cleanText) return res.status(400).json({ success: false, error: 'empty text' });

  const cacheKey = `${langParam}:${spdNum}:${cleanText}`;
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(cached);
  }

  // Upgrade GET /api/ai/tts to use flagship Human Neural Voices first (never robotic Google Translate unless offline/degraded)
  try {
    const gentle = await synthesizeGentleSpeechAudio({
      text: cleanText,
      lang: langParam,
      voiceGender: typeof req.query.voiceGender === 'string' ? req.query.voiceGender : 'auto',
      module: 'general',
    });
    if (gentle?.audioBase64) {
      const buf = Buffer.from(gentle.audioBase64, 'base64');
      res.setHeader('Content-Type', gentle.mimeType || 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(buf);
    }
  } catch {
    // Fall through to legacy HTTP fallback below
  }

  // Emergency HTTP fallback
  const providers = [
    `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanText)}&tl=${langParam === 'zh' ? 'zh-CN' : 'en'}&client=tw-ob&ttsspeed=1`,
  ];

  for (const url of providers) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3200);
    try {
      const upstream = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Referer: 'https://translate.google.com/',
        },
      });
      if (!upstream.ok) continue;
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length < 400) continue;

      if (ttsAudioCache.size >= 220) {
        const oldestKey = ttsAudioCache.keys().next().value;
        if (oldestKey) ttsAudioCache.delete(oldestKey);
      }
      ttsAudioCache.set(cacheKey, buf);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(buf);
    } catch {
      // try fallback provider
    } finally {
      clearTimeout(timer);
    }
  }
  return res.status(502).json({ success: false, error: 'TTS upstream unavailable' });
});

// -------------------------------------------------------------
// 7b. VENUS PLANET MUSIC UNIVERSE & FIXED AUDIO CRAWLER
// -------------------------------------------------------------
app.get('/api/media/providers', (req, res) => {
  const regionCtx = resolveRegionFromRequest(req);
  res.json({
    success: true,
    detectedRegion: regionCtx.region,
    mode: regionCtx.mode,
    signal: regionCtx.signal,
    providers: getRegisteredProviders(),
  });
});

app.post('/api/media/probe', async (req, res) => {
  const { url, playbackType, mediaType } = req.body || {};
  if (typeof url !== 'string' || !url.trim()) {
    return res.status(400).json({ success: false, error: 'url is required' });
  }
  try {
    const isEmbed = playbackType === 'official_embed';
    const kind = mediaType === 'video' ? 'video' : 'audio';
    const outcome = isEmbed
      ? await probeEmbedUrl(url.trim())
      : await probeDirectMediaUrl(url.trim(), kind);
    res.json({ success: true, ...outcome });
  } catch (err: any) {
    res.status(500).json({ success: false, ok: false, error: err?.message || 'Probe failed' });
  }
});

// -------------------------------------------------------------
// TMDB 搜剧目录（正规 API，服务端代理；密钥只在服务器，前端不接触）
// 未配置密钥时一律返回 configured:false，前端自动降级为原视频中心目录。
// -------------------------------------------------------------
app.get('/api/tmdb/status', (req, res) => {
  res.json({ success: true, configured: Boolean(store.tmdbApiKey()) });
});

app.get('/api/tmdb/search', async (req, res) => {
  const apiKey = store.tmdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, results: [] });
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'zh';
  if (!q) return res.json({ success: true, configured: true, results: [] });
  try {
    const results = await searchTmdbTitles(apiKey, q, lang);
    return res.json({ success: true, configured: true, query: q, results });
  } catch (err: any) {
    const code = String(err?.message || '');
    if (code === 'TMDB_API_KEY_INVALID') return res.json({ success: false, configured: true, error: 'TMDB 密钥无效，请在 Boss 后台检查搜剧目录设置。', results: [] });
    return res.status(502).json({ success: false, configured: true, error: '搜剧服务暂时不可用，请稍后重试。', results: [] });
  }
});

app.get('/api/tmdb/detail', async (req, res) => {
  const apiKey = store.tmdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, detail: null });
  const mediaType = req.query.type === 'tv' ? 'tv' : 'movie';
  const id = Number(req.query.id || 0);
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'zh';
  if (!id) return res.status(400).json({ success: false, error: '缺少作品编号。' });
  try {
    const detail = await getTmdbDetail(apiKey, mediaType, id, lang);
    return res.json({ success: true, configured: true, detail });
  } catch (err: any) {
    const code = String(err?.message || '');
    if (code === 'TMDB_NOT_FOUND') return res.status(404).json({ success: false, error: '没有找到这部作品。' });
    if (code === 'TMDB_API_KEY_INVALID') return res.json({ success: false, configured: true, error: 'TMDB 密钥无效，请在 Boss 后台检查搜剧目录设置。' });
    return res.status(502).json({ success: false, configured: true, error: '搜剧服务暂时不可用，请稍后重试。' });
  }
});

// AI 搜剧：ONE AI 工具 search_movies 用；片名搜不到时按人名（演员/导演）搜代表作
app.get('/api/tmdb/ai-search', async (req, res) => {
  const apiKey = store.tmdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, results: [] });
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (!q) return res.json({ success: true, configured: true, results: [] });
  try {
    const results = await searchTmdbForAi(apiKey, q, typeof req.query.lang === 'string' ? req.query.lang : undefined);
    return res.json({
      success: true,
      configured: true,
      results: results.map((r) => ({
        id: r.id,
        mediaType: r.mediaType,
        title: r.title,
        year: r.year,
        posterUrl: r.posterUrl,
        rating: r.rating,
      })),
    });
  } catch (err: any) {
    return res.status(502).json({ success: false, configured: true, error: err?.message || 'TMDB request failed.' });
  }
});

// TVmaze 剧集补充：免费免密钥；匹配不到返回 matched:false，前端回退 TMDB 剧集数据
app.get('/api/tvmaze/episodes', async (req, res) => {
  const imdbId = typeof req.query.imdbId === 'string' ? req.query.imdbId.trim().slice(0, 20) : '';
  const tvdbId = Number(req.query.tvdbId || 0) || null;
  const name = typeof req.query.name === 'string' ? req.query.name.trim().slice(0, 120) : '';
  const year = typeof req.query.year === 'string' ? req.query.year.trim().slice(0, 8) : '';
  if (!imdbId && !tvdbId && !name) return res.json({ success: true, matched: false, episodes: [] });
  try {
    const out = await getTvmazeEpisodes({ imdbId: imdbId || null, tvdbId, name, year });
    return res.json({ success: true, matched: out.matched, episodes: out.episodes });
  } catch (err: any) {
    return res.json({ success: true, matched: false, episodes: [], error: err?.message || 'TVmaze request failed.' });
  }
});

// OMDb 评分补充：密钥未配置时 configured:false，前端不显示评分区块
app.get('/api/omdb/ratings', async (req, res) => {
  const apiKey = store.omdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, ratings: null });
  const imdbId = typeof req.query.imdbId === 'string' ? req.query.imdbId.trim().slice(0, 20) : '';
  if (!imdbId) return res.json({ success: true, configured: true, ratings: null });
  try {
    const ratings = await getOmdbRatings(apiKey, imdbId);
    return res.json({ success: true, configured: true, ratings });
  } catch (err: any) {
    return res.json({ success: true, configured: true, ratings: null, error: err?.message || 'OMDb request failed.' });
  }
});

// 影视收藏：按登录用户隔离（夫妻固定账号与普通会员各自独立）
app.get('/api/video/favorites', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
  return res.json({ success: true, favorites: store.listVideoFavorites(user.id) });
});

app.post('/api/video/favorites', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
  const mediaType = req.body?.mediaType === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(req.body?.tmdbId || 0);
  if (!tmdbId) return res.status(400).json({ success: false, error: '缺少作品编号。' });
  let favorite: any;
  await store.mutate(async () => {
    favorite = store.addVideoFavorite(user.id, {
      mediaType,
      tmdbId,
      title: String(req.body?.title || ''),
      originalTitle: String(req.body?.originalTitle || ''),
      year: String(req.body?.year || ''),
      posterUrl: typeof req.body?.posterUrl === 'string' ? req.body.posterUrl : null,
      rating: Number(req.body?.rating || 0),
    });
  });
  return res.json({ success: true, favorite, favorites: store.listVideoFavorites(user.id) });
});

app.post('/api/video/favorites/remove', async (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ success: false, error: '请先登录。' });
  const mediaType = req.body?.mediaType === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(req.body?.tmdbId || 0);
  if (!tmdbId) return res.status(400).json({ success: false, error: '缺少作品编号。' });
  await store.mutate(async () => {
    store.removeVideoFavorite(user.id, mediaType, tmdbId);
  });
  return res.json({ success: true, favorites: store.listVideoFavorites(user.id) });
});

app.get('/api/tmdb/season', async (req, res) => {
  const apiKey = store.tmdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, episodes: [] });
  const id = Number(req.query.id || 0);
  const season = Number(req.query.season || 0);
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'zh';
  if (!id || !season) return res.status(400).json({ success: false, error: '缺少剧集编号或季数。' });
  try {
    const episodes = await getTmdbSeasonEpisodes(apiKey, id, season, lang);
    return res.json({ success: true, configured: true, episodes });
  } catch (err: any) {
    const code = String(err?.message || '');
    if (code === 'TMDB_NOT_FOUND') return res.status(404).json({ success: false, error: '没有找到这一季。' });
    if (code === 'TMDB_API_KEY_INVALID') return res.json({ success: false, configured: true, error: 'TMDB 密钥无效，请在 Boss 后台检查搜剧目录设置。' });
    return res.status(502).json({ success: false, configured: true, error: '搜剧服务暂时不可用，请稍后重试。' });
  }
});

// 站内正版播放匹配：只返回可信正片（B站官方/YouTube官方/Internet Archive 公版），
// 匹配不到返回空数组，前端显示「站内暂无正片，去正版平台看」。打分规则见 server/videoPlayable.ts。
app.get('/api/video/playable', async (req, res) => {
  const title = typeof req.query.title === 'string' ? req.query.title.trim().slice(0, 120) : '';
  if (!title) return res.json({ success: true, sources: [] });
  const regionCtx = resolveRegionFromRequest(req);
  try {
    const sources = await findPlayableSources({
      title,
      originalTitle: typeof req.query.originalTitle === 'string' ? req.query.originalTitle.trim().slice(0, 120) : '',
      year: typeof req.query.year === 'string' ? req.query.year.trim().slice(0, 8) : '',
      runtimeMinutes: Number(req.query.runtime || 0) || null,
      mediaType: req.query.mediaType === 'tv' ? 'tv' : 'movie',
      season: Number(req.query.season || 0) || null,
      episode: Number(req.query.episode || 0) || null,
      episodeRuntimeMinutes: Number(req.query.episodeRuntime || 0) || null,
      region: regionCtx.region,
    });
    return res.json({
      success: true,
      sources: sources.map((s) => ({ ...s.video, sourceLabel: s.sourceLabel, matchScore: s.matchScore })),
    });
  } catch (err: any) {
    return res.json({ success: true, sources: [], error: err?.message || 'playable lookup failed' });
  }
});

// 经典老片：Internet Archive 公版/CC 馆藏热门电影（官方嵌入播放，许可明确才收录）
app.get('/api/video/classics', async (req, res) => {
  const regionCtx = resolveRegionFromRequest(req);
  try {
    const films = await getArchiveOrgClassics(18);
    const videos = films.map((f) => ({
      ...archiveFilmToVideo(f, regionCtx.region),
      sourceLabel: `Internet Archive · ${f.licenseLabel}`,
      archiveYear: f.year,
      archiveLicense: f.licenseLabel,
    }));
    return res.json({ success: true, videos });
  } catch (err: any) {
    return res.json({ success: true, videos: [], error: err?.message || 'classics failed' });
  }
});

// Unified quick typeahead for debounced search (>3 chars): returns top hits from TMDB
app.get('/api/media/quick-suggest', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'zh';
  const limit = Math.max(1, Math.min(5, Number(req.query.limit || 3) || 3));
  const apiKey = store.tmdbApiKey();
  if (!q) {
    return res.json({ success: true, query: '', tmdbConfigured: Boolean(apiKey), items: [] });
  }

  const abortCtrl = new AbortController();
  res.on('close', () => abortCtrl.abort());

  try {
    const tmdbResults = apiKey
      ? await searchTmdbTitles(apiKey, q, lang).catch(() => [])
      : [];
    if (abortCtrl.signal.aborted || res.writableEnded) return;

    type QuickItem = {
      key: string;
      kind: 'tmdb';
      title: string;
      subtitle: string;
      year: string;
      posterUrl: string | null;
      mediaType?: 'movie' | 'tv';
      tmdbId?: number;
      rating?: number;
      sourceName: string;
      remarks?: string;
    };

    const toTmdbQuick = (t: (typeof tmdbResults)[number]): QuickItem => ({
      key: `tmdb:${t.mediaType}:${t.id}`,
      kind: 'tmdb',
      title: t.title,
      subtitle: t.originalTitle && t.originalTitle !== t.title ? t.originalTitle : t.mediaType === 'tv' ? (lang === 'zh' ? '剧集' : 'TV') : (lang === 'zh' ? '电影' : 'Movie'),
      year: t.year || '',
      posterUrl: t.posterUrl,
      mediaType: t.mediaType,
      tmdbId: t.id,
      rating: t.rating,
      sourceName: 'TMDB',
      remarks: t.rating > 0 ? `★ ${t.rating.toFixed(1)}` : undefined,
    });

    const items = tmdbResults.slice(0, limit).map(toTmdbQuick);

    return res.json({
      success: true,
      query: q,
      tmdbConfigured: Boolean(apiKey),
      items,
    });
  } catch (err: any) {
    return res.json({
      success: true,
      query: q,
      tmdbConfigured: Boolean(apiKey),
      items: [],
      error: err?.message || 'quick suggest failed',
    });
  }
});

// 每日推荐：TMDB trending/popular 以日期为种子轮换；前 12 部做站内可播检查（带缓存），
// 可播的排前面并带 playable 标记。整包响应缓存 30 分钟，避免反复查 B站/YouTube。
const dailyResponseCache = new Map<string, { expiresAt: number; payload: any }>();
app.get('/api/tmdb/daily', async (req, res) => {
  const apiKey = store.tmdbApiKey();
  if (!apiKey) return res.json({ success: true, configured: false, results: [] });
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'zh';
  const regionCtx = resolveRegionFromRequest(req);
  const cacheKey = `daily:${lang}:${regionCtx.region}`;
  const hit = dailyResponseCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return res.json(hit.payload);
  try {
    const { date, results } = await getTmdbDailyRecommendations(apiKey, lang, 24);
    const checkCount = Math.min(12, results.length);
    const flags = await Promise.all(
      results.slice(0, checkCount).map(async (r) => {
        try {
          return await Promise.race([
            hasPlayableSource({
              title: r.title,
              originalTitle: r.originalTitle,
              year: r.year,
              mediaType: r.mediaType,
              region: regionCtx.region,
            }),
            new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 8000)),
          ]);
        } catch {
          return false;
        }
      })
    );
    const enriched = results.map((r, i) => ({ ...r, playable: i < checkCount ? Boolean(flags[i]) : false }));
    const ordered = [...enriched].sort((a, b) => Number(b.playable) - Number(a.playable));
    const payload = { success: true, configured: true, date, results: ordered };
    if (dailyResponseCache.size > 20) dailyResponseCache.clear();
    dailyResponseCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, payload });
    return res.json(payload);
  } catch (err: any) {
    const code = String(err?.message || '');
    if (code === 'TMDB_API_KEY_INVALID') return res.json({ success: false, configured: true, error: 'TMDB 密钥无效，请在 Boss 后台检查搜剧目录设置。', results: [] });
    return res.status(502).json({ success: false, configured: true, error: '每日推荐暂时不可用，请稍后重试。', results: [] });
  }
});

app.get('/api/media/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const mediaType = req.query.mediaType === 'video' ? 'video' : 'music';
  const genre = typeof req.query.genre === 'string' ? req.query.genre : undefined;
  const limit = Math.max(4, Math.min(30, Number(req.query.limit) || 18));
  const regionCtx = resolveRegionFromRequest(req);

  try {
    if (mediaType === 'video') {
      const result = await dispatchUnifiedVideoSearch({
        query: q,
        region: regionCtx.region,
        limit,
        storeVideos: getCombinedEnrichedVideos(store.videos, regionCtx.region),
      });
      return res.json({
        success: true,
        mediaType: 'video',
        region: regionCtx.region,
        mode: regionCtx.mode,
        query: q,
        count: result.videos.length,
        videos: result.videos,
        providersQueried: result.providersQueried,
      });
    }

    const result = await dispatchUnifiedMusicSearch({
      query: q,
      genre,
      region: regionCtx.region,
      limit,
    });
    return res.json({
      success: true,
      mediaType: 'music',
      region: regionCtx.region,
      mode: regionCtx.mode,
      query: q,
      count: result.tracks.length,
      tracks: result.tracks,
      providersQueried: result.providersQueried,
      dispatchMode: result.mode,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Unified media search failed' });
  }
});

app.get('/api/music/tracks', async (req, res) => {
  const { genre } = req.query;
  const regionCtx = resolveRegionFromRequest(req);
  const genreStr = typeof genre === 'string' ? genre : 'all';
  try {
    const result = await dispatchUnifiedMusicSearch({
      query: '',
      genre: genreStr,
      region: regionCtx.region,
      limit: 20,
    });
    res.json({
      success: true,
      region: regionCtx.region,
      tracks: result.tracks,
      providersQueried: result.providersQueried,
      mode: 'youtube-bilibili',
    });
  } catch (err: any) {
    res.json({ success: false, region: regionCtx.region, tracks: [], error: err?.message || 'Crawler failed' });
  }
});

app.get('/api/music/search', async (req, res) => {
  const { q, genre } = req.query;
  const queryStr = typeof q === 'string' ? q.trim() : '';
  const genreStr = typeof genre === 'string' ? genre : undefined;
  const regionCtx = resolveRegionFromRequest(req);

  try {
    const dispatched = await dispatchUnifiedMusicSearch({
      query: queryStr,
      genre: genreStr,
      region: regionCtx.region,
      limit: 20,
    });
    res.json({
      success: true,
      region: regionCtx.region,
      query: queryStr,
      count: dispatched.tracks.length,
      tracks: dispatched.tracks,
      providersQueried: dispatched.providersQueried,
      mode: dispatched.mode,
    });
  } catch {
    const fallbackResults = musicStore
      .searchTracks(queryStr, genreStr)
      .map((t) => enrichMusicTrack(t, regionCtx.region));
    res.json({
      success: true,
      region: regionCtx.region,
      query: queryStr,
      count: fallbackResults.length,
      tracks: fallbackResults,
    });
  }
});

app.get('/api/music/youtube-search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  if (q.length > 200) return res.status(400).json({ success: false, error: 'Search query must be 200 characters or fewer' });
  const limit = Math.max(1, Math.min(24, Number(req.query.limit) || 12));
  const regionCtx = resolveRegionFromRequest(req);
  try {
    const direct = await resolveMusicEmbedUrlAsync(q);
    const rawTracks = direct ? [direct] : await searchYouTubeMusic(q, limit);
    const tracks = rawTracks.map((t) => enrichMusicTrack(t, regionCtx.region));
    res.json({ success: true, region: regionCtx.region, query: q, tracks, mode: direct ? 'embed-url' : 'search' });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || 'Music search failed' });
  }
});

app.get('/api/bilibili/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  const limit = Math.max(1, Math.min(30, Number(req.query.limit) || 20));
  const regionCtx = resolveRegionFromRequest(req);
  try {
    const results = await searchBilibiliVideos(q, limit);
    const enriched = results.map((b) =>
      enrichVideoItem(
        {
          ...b,
          embedUrl: buildBilibiliEmbedUrl(b.bvid, false),
          source: 'Bilibili',
        },
        regionCtx.region
      )
    );
    res.json({ success: true, region: regionCtx.region, query: q, count: enriched.length, results: enriched, videos: enriched });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || 'Bilibili search failed' });
  }
});

app.post('/api/music/crawl', async (req, res) => {
  const { keyword, query, genre } = req.body || {};
  const q = String(keyword || query || '热门音乐').trim();
  const regionCtx = resolveRegionFromRequest(req);
  try {
    const result = await dispatchUnifiedMusicSearch({
      query: q,
      genre: typeof genre === 'string' ? genre : 'all',
      region: regionCtx.region,
      limit: 20,
    });
    res.json({
      success: result.tracks.length > 0,
      crawledCount: result.tracks.length,
      savedCount: result.tracks.length,
      newTracks: result.tracks,
      tracks: result.tracks,
      providersQueried: result.providersQueried,
      mode: 'youtube-bilibili',
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Music crawl failed',
      errors: [err?.message || 'Music crawl failed'],
      crawledCount: 0,
      savedCount: 0,
      newTracks: [],
      tracks: [],
    });
  }
});

// -------------------------------------------------------------
// 8. DIGITAL LIBRARY (CHAPTER 5)
// -------------------------------------------------------------

// Provider registry is read-only; enable/disable settings are applied from server environment.

// 读者界面隐藏来源（Boss 2026-12-14）：接口只回 ONE 书库，来源只留服务端内部记录。
const liveBookTokens = new Map<string, any>();
function publicBookRecord(r: any): any {
  const token = publicBookToken(r.id || `${r.source}:${r.externalId}`);
  liveBookTokens.set(token, r);
  if (liveBookTokens.size > 5000) { const k = liveBookTokens.keys().next().value; if (k) liveBookTokens.delete(k); }
  const cover = typeof r.coverImage === 'string' && r.coverImage.startsWith('http')
    ? `/api/library/cover-proxy?u=${encodeURIComponent(r.coverImage)}` : r.coverImage;
  const inSiteReadable = Boolean(
    r.canImport ||
    ['qurangallery', 'shamela', 'turath', 'islamhouse', 'waqfeya', 'aco', 'one', 'gutenberg', 'standardebooks', 'hindawi', 'ctext', 'shuge', 'doab', 'gutendex', 'unpaywall'].includes(String(r.source || '')) ||
    r.pdfUrl || r.textUrl || r.epubUrl
  );
  const safeOfficial = typeof r.sourceUrl === 'string' && r.sourceUrl.startsWith('https://') ? r.sourceUrl : '';
  return {
    id: token, externalId: token, source: String(r.source || 'one'),
    sourceName: '',
    sourceUrl: safeOfficial, officialUrl: safeOfficial,
    title: r.title, author: r.author || '', language: r.language || '', year: r.year, publisher: r.publisher,
    description: r.description || '', coverImage: cover, category: r.category,
    pdfUrl: typeof r.pdfUrl === 'string' && r.pdfUrl.startsWith('/') ? r.pdfUrl : undefined,
    pageCount: typeof r.pageCount === 'number' && r.pageCount > 0 ? r.pageCount : undefined,
    isCompleteBook: Boolean(r.isCompleteBook || (typeof r.pageCount === 'number' && r.pageCount >= 150)),
    format: r.pdfUrl || r.source === 'waqfeya' || r.source === 'aco' || r.source === 'one' ? 'PDF' : r.epubUrl ? 'EPUB' : 'TEXT',
    rights: r.rights, rightsNote: '', canImport: inSiteReadable, inSiteReadable,
  };
}
app.get('/api/library/cover-proxy', async (req, res) => {
  const raw = typeof req.query.u === 'string' ? req.query.u : '';
  let url: URL;
  try { url = new URL(raw); } catch { return res.status(400).end(); }
  const host = url.hostname.toLowerCase();
  const allowed = ['gutenberg.org','openlibrary.org','hindawi.org','standardebooks.org','wikimedia.org','wikisource.org','googleusercontent.com','books.google.com','nyu.edu','shamela.ws','qurangallery.com','turath.io','islamhouse.com','waqfeya.net','archive.org','alwaraq.net','islamweb.net','noor-book.com','qdl.qa','ctext.org','shuge.org','doabooks.org','oapen.org'];
  if (url.protocol !== 'https:' || !allowed.some(d => host === d || host.endsWith(`.${d}`))) return res.status(403).end();
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'EARTH-ONE-Library/1.0' } });
    const type = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !type.startsWith('image/')) return res.status(502).end();
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch { return res.status(502).end(); }
});

app.get('/api/library/connectors', (_req, res) => { res.json({ success: true, sources: [] }); });

app.get('/api/library/booklists', (_req, res) => {
  res.json({ success: true, booklists: store.getBooklists() });
});

app.post('/api/library/booklists', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { title, description, languageScope, initialEntry } = req.body || {};
  if (typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ success: false, error: 'Booklist title is required' });
  }
  const booklist = store.createBooklist(user.id, user.displayName || user.username, {
    title,
    description: typeof description === 'string' ? description : '',
    languageScope: ['all', 'ar', 'zh', 'en', 'multilingual'].includes(languageScope) ? languageScope : 'multilingual',
    initialEntry: initialEntry && typeof initialEntry.title === 'string' ? initialEntry : undefined
  });
  res.json({ success: true, booklist });
});

app.post('/api/library/booklists/:id/items', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const entry = req.body;
  if (!entry || typeof entry.title !== 'string' || !entry.title.trim()) {
    return res.status(400).json({ success: false, error: 'Book title is required' });
  }
  const updated = store.addBooklistEntry(req.params.id, user.id, {
    title: entry.title,
    author: String(entry.author || 'Unknown Author'),
    language: typeof entry.language === 'string' ? entry.language : undefined,
    year: typeof entry.year === 'string' ? entry.year : undefined,
    coverImage: typeof entry.coverImage === 'string' ? entry.coverImage : undefined,
    source: typeof entry.source === 'string' ? entry.source : undefined,
    sourceUrl: typeof entry.sourceUrl === 'string' ? entry.sourceUrl : undefined,
    bookId: typeof entry.bookId === 'string' ? entry.bookId : undefined,
    externalId: typeof entry.externalId === 'string' ? entry.externalId : undefined,
    formatHint: typeof entry.formatHint === 'string' ? entry.formatHint : undefined,
    note: typeof entry.note === 'string' ? entry.note : undefined
  });
  if (!updated) return res.status(404).json({ success: false, error: 'Booklist not found or unauthorized' });
  res.json({ success: true, booklist: updated });
});

app.delete('/api/library/booklists/:id/items/:entryId', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const updated = store.removeBooklistEntry(req.params.id, req.params.entryId, user.id);
  if (!updated) return res.status(404).json({ success: false, error: 'Booklist entry not found or unauthorized' });
  res.json({ success: true, booklist: updated });
});

app.delete('/api/library/booklists/:id', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const deleted = store.deleteBooklist(req.params.id, user.id);
  if (!deleted) return res.status(404).json({ success: false, error: 'Booklist not found or cannot be deleted' });
  res.json({ success: true });
});


// Search enabled sources in parallel; metadata-only records remain externally linked.
// 2026-12-11 外部书源搜索对游客开放：只读元数据搜索，不含私书；按 IP 轻量防刷（30 次/分钟）。
// 导入（POST /api/library/ingest）仍须登录。
app.get('/api/library/search', async (req, res) => {
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkAuthRateLimit(`lib-search:${clientIp}`, 30, 60 * 1000)) {
    return res.status(429).json({ success: false, error: '搜索过于频繁，请稍后再试。' });
  }
  const q = req.query.q;
  if (typeof q !== 'string' || !q.trim()) {
    return res.status(400).json({ success: false, error: 'Search query required' });
  }
  if (q.trim().length > 200) return res.status(400).json({ success: false, error: 'Search query must be 200 characters or fewer' });
  if (isExcludedCommunistContent(q)) {
    return res.json({ success: true, query: q.trim(), results: [], facets: buildLibraryFacets([]) });
  }
  try {
    const knownSources: Array<LibrarySource | 'one'> = ['one', 'openlibrary', 'archive', 'gutenberg', 'googlebooks', 'europeana', 'wikisource', 'ar_wikisource', 'openalex', 'crossref', 'arxiv', 'europepmc', 'pmc', 'pubmed', 'shamela', 'qurangallery', 'loc', 'doaj', 'semanticscholar', 'core', 'hindawi', 'turath', 'islamhouse', 'standardebooks', 'aco', 'waqfeya', 'alwaraq', 'islamweb', 'noorbook', 'qdl', 'qaf', 'ctext', 'shuge', 'doab', 'gutendex', 'unpaywall'];
    let selectedSources: LibrarySource[] | undefined;
    const sourceParam = req.query.sources ?? req.query.source;
    if (typeof sourceParam === 'string' && sourceParam.trim()) {
      const parsed = sourceParam.split(',').map(value => value.trim()).filter(Boolean);
      if (parsed.some(value => !knownSources.includes(value as LibrarySource))) {
        return res.status(400).json({ success: false, error: 'Unknown library source' });
      }
      selectedSources = parsed as LibrarySource[];
    }
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 8;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(10, Math.floor(rawLimit))) : 8;
    const defaultSearchSources: LibrarySource[] = ['qurangallery','shamela','turath','islamhouse','waqfeya','aco','gutenberg','standardebooks','hindawi','openlibrary','ctext','shuge','doab','gutendex', ...(process.env.QAF_AI_API_KEY?.trim() ? ['qaf' as LibrarySource] : [])];
    const result = await searchLibrary(q.trim(), { sources: (selectedSources || defaultSearchSources).filter(s => s !== 'archive' && s !== 'wikisource' && s !== 'ar_wikisource') as LibrarySource[], limit, timeoutMs: 7000 });
    const cleanResults = result.results.filter(r => r.source !== 'archive' && r.source !== 'wikisource' && r.source !== 'ar_wikisource' && !isJunkBook(r.title, r.author, r.source, r.description) && (r.canImport || ['qurangallery','shamela','turath','islamhouse','waqfeya','aco','ctext','shuge','doab','gutendex','unpaywall'].includes(r.source) || r.pdfUrl || r.textUrl || r.epubUrl));
    try { absorbExternalRecords(cleanResults); } catch { /* 入库失败不挡搜索 */ }
    res.json({ success: true, query: q.trim(), results: cleanResults.map(publicBookRecord), facets: buildLibraryFacets(cleanResults) });
  } catch (err: any) {
    console.error('Library connector search failed:', err);
    res.status(502).json({ success: false, error: 'Library search failed; retry later.' });
  }
});

// 全部书籍轮换（Boss 2026-12-14）：每 5 分钟换一组，中文+阿文+英文组合。
// 服务端缓存轮换池 6 小时，页面只取当前组，不狂打外部接口。
let rotatingPoolCache: { at: number; zh: ExternalLibraryRecord[]; ar: ExternalLibraryRecord[]; en: ExternalLibraryRecord[] } | null = null;
let rotatingPoolInflight: Promise<void> | null = null;
async function refreshRotatingPool(): Promise<void> {
  if (rotatingPoolInflight) return rotatingPoolInflight;
  rotatingPoolInflight = (async () => {
    const pick = (records: ExternalLibraryRecord[]) => {
      const seen = new Set<string>();
      return records
        .filter(r => r.title && r.title.trim().length > 1 && !seen.has(r.id) && seen.add(r.id))
        .sort((a, b) => Number(Boolean(b.coverImage)) - Number(Boolean(a.coverImage)) || Number(b.canImport) - Number(a.canImport))
        .slice(0, 60);
    };
    const [zh1, zh2, ar1, ar2, en1, en2] = await Promise.all([
      searchLibrary('文学', { sources: ['wikisource', 'openlibrary'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
      searchLibrary('历史', { sources: ['wikisource'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
      searchLibrary('الأدب', { sources: ['hindawi', 'ar_wikisource'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
      searchLibrary('التاريخ', { sources: ['hindawi', 'turath'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
      searchLibrary('classic literature', { sources: ['gutenberg', 'standardebooks'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
      searchLibrary('philosophy', { sources: ['gutenberg', 'standardebooks', 'openlibrary'], limit: 10, timeoutMs: 8000 }).catch(() => ({ results: [] as ExternalLibraryRecord[] })),
    ]);
    const next = {
      at: Date.now(),
      zh: pick([...zh1.results, ...zh2.results]),
      ar: pick([...ar1.results, ...ar2.results]),
      en: pick([...en1.results, ...en2.results]),
    };
    if (next.zh.length + next.ar.length + next.en.length > 0) rotatingPoolCache = next;
  })().finally(() => { rotatingPoolInflight = null; });
  return rotatingPoolInflight;
}
app.get('/api/library/rotating-books', async (_req, res) => {
  try {
    if (!rotatingPoolCache || Date.now() - rotatingPoolCache.at > 6 * 60 * 60 * 1000) {
      await refreshRotatingPool();
    }
    const pool = rotatingPoolCache || { at: 0, zh: [], ar: [], en: [] };
    const slot = Math.floor(Date.now() / (5 * 60 * 1000));
    const take = (list: ExternalLibraryRecord[], n: number, offset: number) => {
      if (!list.length) return [];
      const start = (slot * n + offset) % list.length;
      return Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(start + i) % list.length]);
    };
    const resourceGroup = rotatingResourceGroup(slot).map(withCover);
    const group = resourceGroup.length >= 6 ? resourceGroup : [...take(pool.zh, 3, 0), ...take(pool.ar, 3, 1), ...take(pool.en, 2, 2)];
    res.json({ success: true, slot, nextAt: (slot + 1) * 5 * 60 * 1000, resourceCounts: resourceCounts(), books: group.map(publicBookRecord) });
  } catch (err: any) {
    res.status(502).json({ success: false, error: 'Rotating books unavailable', books: [] });
  }
});

// ONE 自有资源库：站内搜索 + 状态 + Shamela 站内读（官方无钥匙 MCP）
// 分片存放的大 PDF（圣学复苏第四卷）：拼回完整文件站内读/下载
app.get('/books/shengxue-fusu-4.pdf', (_req, res) => {
  try {
    const parts = [1, 2].map(n => {
      for (const base of [path.resolve(process.cwd(), 'dist', 'books'), path.resolve(process.cwd(), 'public', 'books')]) {
        const file = path.join(base, `shengxue-fusu-4.pdf.part${n}.b64.txt`);
        if (fs.existsSync(file)) return fs.readFileSync(file, 'utf-8').trim();
      }
      return '';
    });
    if (!parts[0] || !parts[1]) return res.status(404).json({ success: false, error: 'Book file not found' });
    const buf = Buffer.from(parts.join(''), 'base64');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(buf.byteLength));
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Book file failed' });
  }
});
app.get('/api/library/cover.svg', (req, res) => {
  const title = typeof req.query.t === 'string' ? req.query.t : 'ONE';
  const author = typeof req.query.a === 'string' ? req.query.a : '';
  const lang = typeof req.query.l === 'string' ? req.query.l : 'en';
  const category = typeof req.query.c === 'string' ? req.query.c : '';
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.send(coverSvg(title, author, lang, category));
});
app.get('/api/library/resource-status', (_req, res) => {
  loadResourceLibrary();
  res.json({ success: true, counts: resourceCounts(), categories: resourceCategories(), targetPerLang: 10000 });
});
app.get('/api/library/resource-search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  if (isExcludedCommunistContent(q)) {
    return res.json({ success: true, query: q, results: [], counts: resourceCounts() });
  }
  const results = searchResourceLibrary(q, 24).map(withCover).map(publicBookRecord);
  res.json({ success: true, query: q, results, counts: resourceCounts() });
});

app.get('/api/library/home-curated', (_req, res) => {
  loadResourceLibrary();
  const counts = resourceCounts();
  if ((counts.total || 0) < 36) {
    void crawlResourceBatch().catch(() => {});
  }
  const slot = Math.floor(Date.now() / (5 * 60 * 1000));
  const shelves = curatedHomeShelves(slot).map((shelf) => ({
    id: shelf.id,
    title: shelf.title,
    subtitle: shelf.subtitle,
    books: shelf.books.map(withCover).map(publicBookRecord),
  }));
  res.json({
    success: true,
    slot,
    shelves,
    counts,
    categories: resourceCategories(),
  });
});

app.get('/api/library/resource-browse', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : '全部';
  const lang = typeof req.query.lang === 'string' ? req.query.lang : 'all';
  const slot = Math.floor(Date.now() / (5 * 60 * 1000));
  const books = browseResourceLibrary(category, lang, slot, 24).map(withCover).map(publicBookRecord);
  res.json({ success: true, category, lang, books, counts: resourceCounts(), categories: resourceCategories() });
});
app.get('/api/library/resource-read', async (req, res) => {
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  const book = getResourceBookByToken(id) || getResourceBook(id) || liveBookTokens.get(id);
  if (!book) return res.status(404).json({ success: false, error: '这本书暂时读不到，稍后再试。' });
  if (book.source === 'shamela' || book.source === 'qurangallery') {
    try {
      const parts = String(book.externalId || '').split(/[:/]/);
      const page = await readShamelaPage(parts[0], book.pageId || book.metadata?.pageId || Number(parts[1]) || undefined);
      return res.json({ success: true, title: page.title || book.title, text: page.text });
    } catch (err: any) {
      return res.status(502).json({ success: false, error: err?.message || 'Shamela read failed' });
    }
  }
  if (book.pdfUrl && !book.pdfUrl.startsWith('/')) {
    return res.json({ success: true, title: book.title, text: '', pdfUrl: `/api/library/pdf-proxy?token=${encodeURIComponent(id)}` });
  }
  if (book.pdfUrl?.startsWith('/')) return res.json({ success: true, title: book.title, text: '', pdfUrl: book.pdfUrl });
  if (['wikisource','ar_wikisource','gutenberg','standardebooks','hindawi','turath','islamhouse','ctext'].includes(book.source)) {
    try {
      const connector = getLibraryConnector(book.source);
      const full = connector ? await connector.getFullText({ id: book.externalId, pageTitle: book.pageTitle || book.externalId, language: book.language }) : null;
      if (full?.status === 'ok' && full.data) {
        return res.json({ success: true, title: book.title, text: full.data.chapters.map((c: any) => `${c.title}\n${c.content}`).join('\n\n').slice(0, 60000) });
      }
    } catch { /* fall through */ }
  }
  return res.json({ success: true, title: book.title, text: book.description || '', importable: book.canImport });
});
app.get('/api/library/pdf-proxy', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const book: any = liveBookTokens.get(token) || getResourceBookByToken(token);
  if (!book?.pdfUrl || book.source === 'archive') return res.status(404).json({ success: false, error: '这本书暂时读不到。' });
  try {
    const upstream = await fetch(book.pdfUrl, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'EARTH-ONE-Library/1.0' } });
    if (!upstream.ok) return res.status(502).json({ success: false, error: '这本书暂时读不到。' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch { return res.status(502).json({ success: false, error: '这本书暂时读不到。' }); }
});
app.post('/api/library/resource-crawl', async (req, res) => {
  const sessionUser = requireSessionUser(req, res);
  if (!sessionUser?.isBoss) return res.status(403).json({ success: false, error: 'Boss only' });
  const result = await crawlResourceBatch();
  res.json({ success: true, ...result, categories: resourceCategories() });
});

// --- Official open-access PDF import (academic sources + Hindawi + Google
// Books public domain + Internet Archive PDF-only items). The PDF URL always
// comes from the revalidated provider record, never from client input. The
// download is SSRF-guarded (public hostnames only, DNS checked against
// private ranges, redirects revalidated hop by hop), size-capped, and the
// payload must carry the %PDF magic before it lands in the local vault.
const PDF_IMPORT_MAX_BYTES = 60 * 1024 * 1024;

function isPrivateIpAddress(ip: string): boolean {
  const value = ip.toLowerCase();
  if (value.includes(':')) {
    return value === '::1'
      || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')
      || value.startsWith('fc') || value.startsWith('fd')
      || value.startsWith('::ffff:127.') || value.startsWith('::ffff:10.') || value.startsWith('::ffff:192.168.')
      || /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(value)
      || /^::ffff:169\.254\./.test(value);
  }
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 10 || a === 127 || a === 0
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || (a === 100 && b >= 64 && b <= 127)
    || a >= 224;
}

function publicHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    // Official OA PDF links use public hostnames; reject localhost, .local
    // and bare IP literals outright.
    if (host === 'localhost' || host.endsWith('.local') || host === '::1' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return null;
    return url;
  } catch {
    return null;
  }
}

async function downloadOfficialPdfBuffer(startUrl: string): Promise<Buffer> {
  let current = startUrl;
  for (let hop = 0; hop <= 5; hop++) {
    const url = publicHttpUrl(current);
    if (!url) throw new Error('Official PDF link failed safety validation');
    const addresses = await dnsLookup(url.hostname, { all: true });
    if (!addresses.length || addresses.some(entry => isPrivateIpAddress(entry.address))) {
      throw new Error('Official PDF host does not resolve to a public address');
    }
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(45_000),
      headers: { 'User-Agent': 'EarthOne-Library/1.0', Accept: 'application/pdf,*/*' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Official PDF link redirected without a location');
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`Official PDF download failed (HTTP ${response.status})`);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) throw new Error('Official PDF link returned a web page, not a PDF file');
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > PDF_IMPORT_MAX_BYTES) throw new Error('Official PDF exceeds the in-site import size limit (60 MB)');
      chunks.push(Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.byteLength < 1024 || !buf.subarray(0, 8).toString('ascii').includes('%PDF')) {
      throw new Error('Official PDF link did not return a valid PDF file');
    }
    return buf;
  }
  throw new Error('Official PDF link redirected too many times');
}

async function ingestOfficialPdf(
  res: any,
  sessionUser: { id: string },
  source: LibrarySource,
  record: ExternalLibraryRecord,
  clientMeta: { title?: unknown; author?: unknown; coverImage?: unknown; description?: unknown; language?: unknown }
) {
  const stableKey = record.externalId || record.identifier || record.pageTitle || record.id;
  const hash = createHash('sha256').update(`${source}:${stableKey}`).digest('hex').slice(0, 24);
  const bookId = `${source}_${hash}`;
  const filename = `${source}_${hash}.pdf`;
  const localUrl = `/api/library/local-pdfs/${filename}`;
  const existing = store.books.find(b => b.id === bookId);
  if (existing && existing.externalReadUrl === localUrl) {
    store.addToBookShelf(sessionUser.id, existing.id, 'reading');
    return res.json({ success: true, book: attachUnifiedEpubMeta({ ...existing, pdfUrl: localUrl, externalReadUrl: localUrl, rightsNote: '' }), pdfImported: true, alreadyImported: true });
  }
  if (!record.pdfUrl) return res.status(422).json({ success: false, error: '这本书没有可下载的 PDF，点「站内读」。' });
  let buf: Buffer;
  try {
    buf = await downloadOfficialPdfBuffer(record.pdfUrl);
  } catch (err: any) {
    return res.status(502).json({ success: false, error: err?.message || 'Official PDF download failed; use the official source link instead.' });
  }
  const vaultDir = path.resolve(process.cwd(), 'data', 'pdfs');
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.writeFileSync(path.join(vaultDir, filename), buf);
  const sourceLabel = (SOURCE_DISPLAY_LABELS[source] || 'ONE 书库') as any;
  const book: import('./src/types/index.ts').Book = {
    id: bookId,
    title: sanitizeImportedChapterTitle(record.title || (typeof clientMeta.title === 'string' ? clientMeta.title : '') || 'Untitled', 'Untitled'),
    author: record.author || (typeof clientMeta.author === 'string' ? clientMeta.author : '') || 'Unknown Author',
    category: 'literature',
    language: record.language !== 'und' ? record.language : (typeof clientMeta.language === 'string' ? clientMeta.language : 'en'),
    source: sourceLabel,
    year: record.year,
    publisher: record.publisher,
    isbn: record.isbn?.[0],
    coverImage: record.coverImage || (typeof clientMeta.coverImage === 'string' ? clientMeta.coverImage : undefined),
    description: sanitizeImportedBookText(
      record.description || (typeof clientMeta.description === 'string' ? clientMeta.description : '') || '',
      { preserveBlankLines: false }
    ),
    readProgress: 0,
    chapters: [],
    externalReadUrl: localUrl,
    sourceUrl: record.sourceUrl,
    connectorId: source,
    externalId: record.externalId,
    licenseUrl: record.licenseUrl,
    rightsClassification: record.rights,
    rightsNote: record.rightsNote,
    textAvailability: 'full_text',
    formatType: 'pdf',
    copyrightStatus: record.rights === RightsCategory.PUBLIC_DOMAIN ? 'public_domain' : record.rights === RightsCategory.OPEN_LICENSE ? 'licensed' : 'copyrighted'
  };
  const saved = store.addBook(book);
  store.addToBookShelf(sessionUser.id, saved.id, 'reading');
  return res.json({ success: true, book: attachUnifiedEpubMeta(saved), pdfImported: true, sizeBytes: buf.byteLength });
}

// Import only after server-side provider metadata and reuse rights are revalidated.
app.post('/api/library/ingest', async (req, res) => {
  // 游客免登录导入（Boss 2026-12-14）：游客进临时书架3天，登录永久。
  const sessionUser = requireShelfUser(req, res);
  if (!sessionUser) return;
  const tokenRecord = typeof req.body?.token === 'string'
    ? (liveBookTokens.get(req.body.token) || getResourceBookByToken(req.body.token)) : undefined;
  if (typeof req.body?.token === 'string' && !tokenRecord) {
    return res.status(404).json({ success: false, error: '这本书暂时导入不了，重新搜索再试。' });
  }
  const mergedBody = tokenRecord ? { ...req.body, source: tokenRecord.source, externalId: tokenRecord.externalId, identifier: tokenRecord.identifier || tokenRecord.externalId, pageTitle: tokenRecord.pageTitle, doi: tokenRecord.doi, language: tokenRecord.language, textUrl: tokenRecord.textUrl, epubUrl: tokenRecord.epubUrl, title: tokenRecord.title, author: tokenRecord.author, coverImage: tokenRecord.coverImage, description: tokenRecord.description } : req.body;
  const { textUrl, pageTitle, epubUrl, source: rawSource, title, author, coverImage, description, language, identifier, externalId } = mergedBody;
  const knownSources: Array<LibrarySource | 'one'> = ['one', 'openlibrary', 'archive', 'gutenberg', 'googlebooks', 'europeana', 'wikisource', 'ar_wikisource', 'openalex', 'crossref', 'arxiv', 'europepmc', 'pmc', 'pubmed', 'shamela', 'qurangallery', 'loc', 'doaj', 'semanticscholar', 'core', 'hindawi', 'turath', 'islamhouse', 'standardebooks', 'aco', 'waqfeya', 'alwaraq', 'islamweb', 'noorbook', 'qdl', 'qaf', 'ctext', 'shuge', 'doab', 'gutendex', 'unpaywall'];
  if (typeof rawSource !== 'string' || !knownSources.includes(rawSource as LibrarySource)) {
    return res.status(400).json({ success: false, error: '这本书暂时导入不了，重新搜索再试。' });
  }
  if (rawSource === 'archive') return res.status(403).json({ success: false, error: '这本书暂时不能在站内读。' });
  const source = rawSource as LibrarySource;
  if ((rawSource as string) !== 'one' && !isLibraryConnectorEnabled(source)) return res.status(503).json({ success: false, error: '这本书暂时导入不了。' });
  if ((rawSource as string) === 'one' && tokenRecord?.pdfUrl && String(tokenRecord.pdfUrl).startsWith('/books/')) {
    const bookId = `one_${createHash('sha256').update(String(tokenRecord.externalId || tokenRecord.id)).digest('hex').slice(0, 24)}`;
    const book: import('./src/types/index.ts').Book = {
      id: bookId,
      title: sanitizeImportedChapterTitle(tokenRecord.title || title || 'ONE 典藏', 'ONE 典藏'),
      author: tokenRecord.author || author || '',
      category: 'philosophy',
      language: tokenRecord.language || language || 'zh',
      source: 'ONE 典藏',
      coverImage: tokenRecord.coverImage || coverImage,
      description: tokenRecord.description || description || '',
      readProgress: 0,
      chapters: [],
      pdfUrl: tokenRecord.pdfUrl,
      externalReadUrl: tokenRecord.pdfUrl,
      rightsClassification: 'OPEN_ACCESS',
      textAvailability: 'full_text',
      formatType: 'pdf',
      copyrightStatus: 'open_access',
    } as any;
    const saved = store.addBook(book);
    store.addToBookShelf(sessionUser.id, saved.id, 'reading');
    return res.json({ success: true, book: saved });
  }
  if (source === 'shamela' || source === 'qurangallery') {
    // 沙米拉典籍直连站内阅读器：优先通过 QuranGallery Shamela MCP 拉取多页完整章节，降级 mcp.shamela.ws。
    try {
      const parts = String(externalId || identifier || '').split(/[:/]/);
      const bookId = `shamela_${createHash('sha256').update(String(parts[0])).digest('hex').slice(0, 24)}`;
      const existingShamela = store.books.find((b) => b.id === bookId);
      if (existingShamela) {
        const hydrated = existingShamela;
        if (Array.isArray(hydrated.chapters) && hydrated.chapters.length > 0) {
          store.addToBookShelf(sessionUser.id, hydrated.id, 'reading');
          return res.json({ success: true, book: hydrated, alreadyImported: true });
        }
      }
      const startPage = Number(parts[1]) || 1;
      const readRes = await readShamelaBookChapters(parts[0], startPage, 20);
      if (!readRes.chapters.length && !readRes.text) {
        return res.status(502).json({ success: false, error: '这本书暂时读不到，稍后再试。' });
      }
      const chapters = readRes.chapters.length > 0
        ? readRes.chapters.map((ch, idx) => ({
            id: `ch${idx + 1}`,
            title: sanitizeImportedChapterTitle(ch.title, `القسم ${idx + 1}`),
            content: sanitizeImportedBookText(ch.content, { preserveBlankLines: true }),
          }))
        : [{ id: 'ch1', title: readRes.title || title || 'الصفحة', content: readRes.text }];
      const book: import('./src/types/index.ts').Book = {
        id: bookId,
        title: sanitizeImportedChapterTitle(title || readRes.title || 'كتاب', 'كتاب'),
        author: author || readRes.author || '',
        category: 'literature',
        language: 'ar',
        source: SOURCE_DISPLAY_LABELS[source] || 'Shamela',
        coverImage: coverImage || tokenRecord?.coverImage,
        description: description || tokenRecord?.description || '',
        externalReadUrl: readRes.sourceUrl,
        sourceUrl: readRes.sourceUrl,
        connectorId: 'shamela',
        externalId: parts[0],
        shamelaBookId: parts[0],
        shamelaNextPage: readRes.nextPageId,
        shamelaHasMore: readRes.hasMore,
        readProgress: 0,
        chapters,
        rightsClassification: 'OPEN_ACCESS',
        textAvailability: 'full_text',
        formatType: 'text',
        copyrightStatus: 'open_access',
      } as any;
      const saved = store.addBook(book);
      store.addToBookShelf(sessionUser.id, saved.id, 'reading');
      return res.json({ success: true, book: saved });
    } catch {
      return res.status(502).json({ success: false, error: '这本书暂时读不到，稍后再试。' });
    }
  }
  if (['alwaraq', 'islamweb', 'noorbook', 'qdl', 'qaf'].includes(source)) {
    const officialUrl = typeof tokenRecord?.sourceUrl === 'string' && tokenRecord.sourceUrl.startsWith('https://') ? tokenRecord.sourceUrl : undefined;
    return res.status(422).json({
      success: false,
      officialUrl,
      error: '该典籍由官方图书馆原站提供高清阅览，点击即可前往原站阅读。',
    });
  }
  if (source === 'openlibrary') return res.status(403).json({ success: false, error: '这本书暂时只能站内读，点「站内读」。' });
  if (source === 'loc') return res.status(403).json({ success: false, error: 'Library of Congress provides discovery metadata; item rights vary, so read digitized items on loc.gov.' });
  if (source === 'europeana') return res.status(403).json({ success: false, error: 'Europeana search provides cultural-heritage metadata and an official source link; item media and full-text import are not enabled.' });
  if (source === 'pmc' || source === 'pubmed') {
    return res.status(403).json({ success: false, error: 'PubMed/PMC records are discovery metadata here; open-access full text for the same articles is imported via Europe PMC when an official PDF link is reported.' });
  }
  // Academic open-access sources (arXiv, OpenAlex, Crossref, Europe PMC,
  // DOAJ, Semantic Scholar, CORE) and Google Books public-domain volumes
  // fall through: the connector revalidates the provider record below and
  // only records with an official open-access/public-domain PDF link pass
  // the canImport gate into the in-site PDF import branch.

  let recordLocator: { id?: string; identifier?: string; pageTitle?: string; language?: string; doi?: string };
  if (source === 'gutenberg') {
    let gutId = typeof externalId === 'string' ? externalId.replace(/^gutenberg_/, '') : typeof identifier === 'string' ? identifier.replace(/^gutenberg_/, '') : '';
    if (!/^\d{1,8}$/.test(gutId)) {
      const candidate = typeof textUrl === 'string' ? textUrl : typeof epubUrl === 'string' ? epubUrl : '';
      try {
        const url = new URL(candidate);
        if (url.protocol === 'https:' && (url.hostname === 'gutenberg.org' || url.hostname.endsWith('.gutenberg.org'))) {
          gutId = url.pathname.match(/\/(?:ebooks|files|cache\/epub)\/(\d+)(?:\/|$)/)?.[1] || '';
        }
      } catch { /* invalid client URL is ignored; the provider ID remains required */ }
    }
    if (!/^\d{1,8}$/.test(gutId)) return res.status(400).json({ success: false, error: '这本书暂时导入不了，重新搜索再试。' });
    recordLocator = { id: gutId };
  } else if (source === 'wikisource' || source === 'ar_wikisource') {
    const title = typeof pageTitle === 'string' ? pageTitle : '';
    if (!title || title.length > 500) return res.status(400).json({ success: false, error: '这本书暂时导入不了，重新搜索再试。' });
    recordLocator = { pageTitle: title, language: typeof language === 'string' ? language : undefined };
  } else {
    // Academic open-access / PDF sources: locate by provider ID or DOI. The
    // connector revalidates rights and derives the official PDF link
    // server-side; client-sent URLs are never used for the download.
    recordLocator = {
      id: typeof externalId === 'string' ? externalId : undefined,
      identifier: typeof identifier === 'string' ? identifier : undefined,
      doi: typeof mergedBody?.doi === 'string' ? mergedBody.doi : undefined,
    };
  }

  try {
    const connector = getLibraryConnector(source);
    if (!connector) return res.status(404).json({ success: false, error: '这本书暂时导入不了。' });
    const locator = { ...recordLocator, record: undefined };
    const providerRecord = await connector.getBook(locator);
    if (providerRecord.status !== 'ok' || !providerRecord.data) {
      const status = providerRecord.status === 'unsupported' ? 403 : 502;
      return res.status(status).json({ success: false, error: providerRecord.reason || 'Could not verify the provider record' });
    }
    const record = providerRecord.data;
    if (!record.canImport) {
      const fallbackEmbedUrl =
        false && record.identifier
          ? `https://archive.org/embed/${encodeURIComponent(String(record.identifier || ''))}`
          : undefined;
      if (fallbackEmbedUrl) {
        return res.status(422).json({
          success: false,
          fallbackEmbedUrl,
          error: '该档案仅提供原版扫描页，正在为你直接打开在线扫描阅览器。'
        });
      }
      return res.status(403).json({ success: false, error: '这本书点「站内读」直接读。' });
    }

    // Official open-access PDF import: sources whose full text is the
    // provider's own PDF (academic OA, Hindawi, Google Books public domain)
    // download into the local vault and land on the reader's shelf.
    const pdfOnlySource = !record.textUrl && source !== 'wikisource' && source !== 'ar_wikisource' && source !== 'gutenberg';
    if (record.pdfUrl && pdfOnlySource) {
      return await ingestOfficialPdf(res, sessionUser, source, record, { title, author, coverImage, description, language });
    }

    let fullText: { title: string; author: string; chapters: { title: string; content: string }[] };
    const hasText = !!record.textUrl || source === 'turath' || source === 'ctext' || source === 'wikisource' || source === 'ar_wikisource';
    if (hasText) {
      const textResult = await connector.getFullText(locator);
      if (textResult.status !== 'ok' || !textResult.data) {
        // Scanned items without OCR text but with an official PDF file
        // (e.g. Internet Archive) import the PDF in-site instead.
        if (textResult.status === 'unsupported' && record.pdfUrl) {
          return await ingestOfficialPdf(res, sessionUser, source, record, { title, author, coverImage, description, language });
        }
        const status = textResult.status === 'unsupported' ? 422 : 502;
        const fallbackEmbedUrl =
          false && record.identifier
            ? `https://archive.org/embed/${encodeURIComponent(String(record.identifier || ''))}`
            : undefined;
        return res.status(status).json({
          success: false,
          fallbackEmbedUrl,
          error: textResult.reason || 'Provider did not make readable full text available'
        });
      }
      fullText = textResult.data;
    } else if ((source === 'gutenberg' || source === 'standardebooks' || source === 'gutendex') && record.epubUrl) {
      fullText = { title: record.title, author: record.author, chapters: [] };
    } else {
      return res.status(403).json({ success: false, error: '这本书暂时读不到，换一本试试。' });
    }

    const stableKey = record.externalId || record.identifier || record.pageTitle || record.id;
    const bookId = `${source}_${createHash('sha256').update(`${source}:${stableKey}`).digest('hex').slice(0, 24)}`;
    const sourceLabel = 'ONE 书库' as const;
    let category: import('./src/types/index.ts').Book['category'] = 'literature';
    const book: import('./src/types/index.ts').Book = {
      id: bookId,
      title: sanitizeImportedChapterTitle(record.title || fullText.title || title || 'Untitled', 'Untitled'),
      author: record.author || fullText.author || author || 'Unknown Author',
      category,
      language: record.language !== 'und' ? record.language : language || 'en',
      source: sourceLabel,
      year: record.year,
      publisher: record.publisher,
      isbn: record.isbn?.[0],
      coverImage: record.coverImage || coverImage,
      description: sanitizeImportedBookText(
        record.description || description || '',
        { preserveBlankLines: false }
      ),
      readProgress: 0,
      chapters: fullText.chapters
        .map((ch, i) => ({
          id: `ch${i + 1}`,
          title: sanitizeImportedChapterTitle(ch.title, `Chapter ${i + 1}`),
          content: sanitizeImportedBookText(ch.content, { preserveBlankLines: true }),
        }))
        .filter((ch) => ch.content.length > 0),
      epubUrl: record.epubUrl || undefined,
      externalReadUrl: record.sourceUrl,
      sourceUrl: record.sourceUrl,
      connectorId: source,
      externalId: record.externalId,
      licenseUrl: record.licenseUrl,
      rightsClassification: record.rights,
      rightsNote: record.rightsNote,
      textAvailability: fullText.chapters.length > 0 ? 'full_text' : 'metadata_only',
      formatType: record.epubUrl && fullText.chapters.length === 0 ? 'epub' : 'text',
      copyrightStatus: record.rights === RightsCategory.PUBLIC_DOMAIN ? 'public_domain' : record.rights === RightsCategory.OPEN_LICENSE ? 'licensed' : 'copyrighted'
    };
    const saved = store.addBook(book);
    store.addToBookShelf(sessionUser.id, saved.id, 'reading');
    res.json({ success: true, book: attachUnifiedEpubMeta({ ...saved, externalReadUrl: saved.externalReadUrl && saved.externalReadUrl.startsWith('/') ? saved.externalReadUrl : undefined, rightsNote: '' }) });
  } catch (err: any) {
    res.status(502).json({ success: false, error: '导入失败，稍后再试。' });
  }
});

// EPUB proxy: download an EPUB from a legal source or local vault and stream it back
// (same-origin) so the browser epub.js reader is not blocked by CORS.
app.get('/api/library/local-pdfs/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-zA-Z0-9_.-]+\.pdf$/.test(filename)) return res.status(400).end();
  const vaultDir = path.resolve(process.cwd(), 'data', 'pdfs');
  const filePath = path.resolve(vaultDir, filename);
  if (!filePath.startsWith(vaultDir + path.sep) || !fs.existsSync(filePath)) return res.status(404).end();
  const wantDownload = req.query.download === '1' || req.query.download === 'true';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${wantDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
  return res.sendFile(filePath);
});

app.get('/api/library/epub-proxy', async (req, res) => {
  const { url, bookId } = req.query;
  if (!bookId || typeof bookId !== 'string') {
    return res.status(400).json({ success: false, code: 'EPUB_BOOK_REQUIRED', error: 'bookId is required' });
  }
  const dailySnapshot = loadDailyLibraryCatalogFromDisk() || loadAnyDailyLibraryCatalogFromDisk();
  const dailyBook = dailySnapshot
    ? (Object.values(dailySnapshot.disciplines || {})
        .flatMap((d) => d.books || [])
        .find((b) => b.id === bookId) ||
      Object.values(dailySnapshot.exhibitions || {})
        .flatMap((ex) => ex.books || [])
        .find((b) => b.id === bookId))
    : undefined;
  const book = store.books.find(b => b.id === bookId) || dailyBook;
  if (!book) {
    return res.status(404).json({ success: false, code: 'EPUB_BOOK_NOT_FOUND', error: 'Book not found' });
  }
  const targetUrl = typeof url === 'string' && url ? url : book.epubUrl;
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ success: false, error: 'url required' });
  }

  // Serve locally uploaded EPUBs from the vault (same-origin, no external fetch).
  const localEpubMatch = targetUrl.match(/^\/api\/library\/local-epubs\/([a-zA-Z0-9_-]+\.epub)$/);
  if (localEpubMatch) {
    try {
      const localPath = path.resolve(process.cwd(), 'data', 'epubs', localEpubMatch[1]);
      const vaultDir = path.resolve(process.cwd(), 'data', 'epubs');
      if (!localPath.startsWith(vaultDir + path.sep) || !fs.existsSync(localPath)) {
        return res.status(404).json({ success: false, error: 'Local EPUB not found' });
      }
      const buf = fs.readFileSync(localPath);
      res.setHeader('Content-Type', 'application/epub+zip');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(buf.byteLength));
      return res.send(buf);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Failed to read local EPUB' });
    }
  }

  // Restrict transport to known library hosts and validate redirects/size/archive.
  let parsedUrl: URL;
  try { parsedUrl = new URL(targetUrl); } catch { return res.status(400).json({ success: false, error: 'Invalid URL' }); }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
    return res.status(403).json({ success: false, error: 'Only credential-free HTTPS EPUB sources are allowed' });
  }
  try {
    const upstream = await fetchAllowedEpubResponse(parsedUrl);
    if (!upstream.ok || !upstream.body) {
      return res.status(502).json({ success: false, error: `Upstream ${upstream.status}` });
    }
    const archive = await readBoundedEpubArchive(upstream.body, upstream.headers.get('content-length'));
    res.setHeader('Content-Type', 'application/epub+zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Length', String(archive.byteLength));
    res.send(archive);
  } catch (err: any) {
    if (err instanceof EpubArchiveError) {
      const status = err.code === 'EPUB_TOO_LARGE' ? 413 :
        err.code === 'EPUB_SOURCE_NOT_ALLOWED' || err.code === 'EPUB_REDIRECT_BLOCKED' ? 403 : 502;
      return res.status(status).json({ success: false, code: err.code, error: err.message });
    }
    res.status(502).json({ success: false, error: err.message || 'EPUB proxy failed' });
  }
});

// -------------------------------------------------------------
// Admin library management (strictly Boss/Admin authenticated)
// -------------------------------------------------------------
app.put('/api/library/books/:id', (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const boss = requireBossUser(req, res);
  if (!boss) return;
  const { title, author, category, language, year, publisher, isbn, description, coverImage, copyrightStatus, source } = req.body;
  const updates: Partial<import('./src/types/index.ts').Book> = {};
  if (title !== undefined) updates.title = title;
  if (author !== undefined) updates.author = author;
  if (category !== undefined) updates.category = category;
  if (language !== undefined) updates.language = language;
  if (year !== undefined) updates.year = year;
  if (publisher !== undefined) updates.publisher = publisher;
  if (isbn !== undefined) updates.isbn = isbn;
  if (description !== undefined) updates.description = description;
  if (coverImage !== undefined) updates.coverImage = coverImage;
  if (copyrightStatus !== undefined) updates.copyrightStatus = copyrightStatus;
  if (source !== undefined) updates.source = source;
  const updated = store.updateBook(req.params.id, updates);
  if (!updated) return res.status(404).json({ success: false, error: 'Book not found' });
  res.json({ success: true, book: updated });
});

app.delete('/api/library/books/:id', (req, res) => {
  if (!verifyMutationOrigin(req, res)) return;
  const user = requireShelfUser(req, res);
  if (!user) return;
  const book = store.books.find((b) => b.id === req.params.id);
  if (!book) return res.status(404).json({ success: false, error: 'Book not found' });
  const sessionUser = getSessionUser(req);
  let isBoss = false;
  try {
    isBoss = Boolean(sessionUser && isOneAiAdmin(sessionUser as any));
  } catch {}
  const ownsBook =
    Boolean(book.ownerId) &&
    (book.ownerId === user.id || (isGuestTempUserId(user.id) && book.ownerId === 'guest'));
  if (!isBoss && !ownsBook) {
    return res.status(403).json({ success: false, error: 'Permission denied' });
  }
  const removed = store.deleteBook(req.params.id);
  res.json({ success: removed });
});

// -------------------------------------------------------------
// Personal bookshelf (authenticated, per-user ownership)
// -------------------------------------------------------------
// 用户自传书隔离：ownerId 有值时仅本人与 Boss 可见；无 ownerId 为公开书目。
// 所有书库内容接口（书目/详情/段落/进度/批注/阅读 AI/文件直链）共用此门禁。
function resolveBookViewer(req: express.Request): { id: string } | null {
  const session = getSessionUser(req);
  if (session) return session;
  const guestId = shelfUserId(req);
  return guestId ? { id: guestId } : null;
}

function isBookVisibleToViewer(book: { ownerId?: string } | undefined | null, viewer: { id: string } | undefined | null): boolean {
  if (!book) return false;
  if (!book.ownerId) return true;
  if (!viewer) return false;
  if (book.ownerId === viewer.id) return true;
  if (isGuestTempUserId(viewer.id) && book.ownerId === 'guest') return true;
  try {
    return isOneAiAdmin(viewer as any);
  } catch {
    return false;
  }
}

function requireVisibleBook(req: express.Request, res: express.Response, bookId: string): import('./src/types/index.ts').Book | null {
  const book = store.books.find(b => b.id === bookId);
  if (!book || !isBookVisibleToViewer(book, resolveBookViewer(req))) {
    res.status(404).json({ success: false, error: 'Book not found' });
    return null;
  }
  return book;
}

app.get('/api/library/shelf', (req, res) => {
  // 2026-12-13 游客临时书架：按前端游客 ID 隔离（不读共享 guest 桶，不串人），3 天清空。
  const userId = shelfUserId(req);
  const items = userId ? store.getBookShelf(userId) : [];
  const books = items
    .map(item => {
      const book = store.books.find(b => b.id === item.bookId);
      return book ? { ...item, book: attachUnifiedEpubMeta(stripBookContent(book)) } : null;
    })
    .filter(Boolean);
  res.json({
    success: true,
    items: books,
    guestTemp: isGuestTempUserId(userId),
    guestTempNotice: isGuestTempUserId(userId) ? GUEST_TEMP_NOTICE_ZH : undefined,
  });
});

// 主页小书架（2026-12-15 纠正定版）：只放 001 本人自己上传的 PDF/EPUB，
// 不放别人/外部添加的书。最新 20 本滚动，新加一本挤掉最旧一本。
// 他发来收进书库的本地 PDF（/books/，无 ownerId 的旧书）也算他上传的。
app.get('/api/library/home-shelf', (req, res) => {
  const saved = new Map<string, { savedAt: string; progress: number }>();
  const viewerShelfId = shelfUserId(req);
  if (viewerShelfId) {
    for (const item of store.getBookShelf(viewerShelfId)) {
      saved.set(item.bookId, { savedAt: String(item.savedAt || item.updatedAt || ''), progress: Number(item.progress || 0) });
    }
  }
  // 001 本人所有可能的 ownerId 写法：boss 固定 id、会员号、users 里 boss/00001 的 id
  const ownerIds = new Set<string>([BOSS_USER_ID, '00001', legacyBossUserId()].filter(Boolean));
  for (const u of store.users as any[]) {
    if (isBossUser(u) || String(u?.memberNumber || u?.earthId || '') === '00001') {
      if (u?.id) ownerIds.add(String(u.id));
    }
  }
  const isOwnUpload = (book: any): boolean => {
    const owner = String(book.ownerId || book.uploadedByUserId || '');
    const legacyLocalPdf = typeof book.pdfUrl === 'string' && book.pdfUrl.startsWith('/books/');
    if (!ownerIds.has(owner) && !legacyLocalPdf) return false;
    if (legacyLocalPdf && !owner) return true;
    const fmt = String(book.formatType || '');
    const urls = [book.pdfUrl, book.epubUrl, book.externalReadUrl].filter(Boolean).join(' ');
    return (
      fmt === 'pdf' || fmt === 'epub' ||
      urls.includes('/api/library/local-pdfs/') || urls.includes('/api/library/local-epubs/') ||
      String(book.id || '').startsWith('book_pdf_') || String(book.id || '').startsWith('book_epub_')
    );
  };
  const norm = (v: unknown) => String(v || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const seen = new Set<string>();
  const books = store.books
    .map((book, index) => ({ book, index }))
    .filter(({ book }) => {
      if (!isOwnUpload(book)) return false;
      const key = `${norm(book.title)}|${norm(book.author)}`;
      if (!norm(book.title) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      const ta = Date.parse(String((a.book as any).importedAt || '')) || 0;
      const tb = Date.parse(String((b.book as any).importedAt || '')) || 0;
      if (tb !== ta) return tb - ta;
      return a.index - b.index; // store 新书 unshift 在前，无时间戳时按入库顺序新到旧
    })
    .slice(0, 20)
    .map(({ book }) => {
      const { ownerId: _ownerId, uploadedByUserId: _uploadedBy, ...rest } = attachUnifiedEpubMeta(stripBookContent(book)) as any;
      return {
        ...rest,
        homeShelf: {
          saved: saved.has(book.id),
          savedAt: saved.get(book.id)?.savedAt || (book as any).importedAt || '',
          progress: saved.get(book.id)?.progress || 0,
        },
      };
    });
  res.json({ success: true, books, cap: 20, source: 'own_uploads' });
});

app.post('/api/library/shelf', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const { bookId, status } = req.body;
  if (!bookId) return res.status(400).json({ success: false, error: 'bookId required' });
  if (!requireVisibleBook(req, res, bookId)) return;
  if (
    isGuestTempUserId(user.id) &&
    !store.getBookShelfItem(user.id, bookId) &&
    store.getBookShelf(user.id).length >= GUEST_TEMP_SHELF_CAP
  ) {
    return res.status(413).json({ success: false, error: `游客临时书架最多放 ${GUEST_TEMP_SHELF_CAP} 本，已满；登录后可永久保存更多。` });
  }
  const item = store.addToBookShelf(user.id, bookId, status || 'want_to_read');
  res.json({ success: true, item });
});

app.delete('/api/library/shelf/:bookId', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const removed = store.removeFromBookShelf(user.id, req.params.bookId);
  res.json({ success: removed });
});

app.post('/api/library/shelf/:bookId/progress', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const { progress } = req.body;
  const item = store.updateBookShelfProgress(user.id, req.params.bookId, Number(progress) || 0);
  res.json({ success: !!item, item });
});

app.post('/api/library/shelf/:bookId/meta', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const { isFavorite, collections, status } = req.body || {};
  const item = store.updateBookShelfMeta(user.id, req.params.bookId, {
    isFavorite: typeof isFavorite === 'boolean' ? isFavorite : undefined,
    collections: Array.isArray(collections) ? collections : undefined,
    status: typeof status === 'string' ? (status as any) : undefined,
  });
  res.json({ success: true, item });
});

app.post('/api/library/shelf/:bookId/reading-state', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const book = store.books.find(b => b.id === req.params.bookId);
  if (!book) return res.status(404).json({ success: false, error: 'Book not found' });
  const { chapterId } = req.body;
  const progress = req.body.progress;
  if (typeof chapterId !== 'string' || !book.chapters.some(chapter => chapter.id === chapterId)) {
    return res.status(400).json({ success: false, error: 'A chapter belonging to this book is required' });
  }
  if (typeof progress !== 'number' || !Number.isFinite(progress)) {
    return res.status(400).json({ success: false, error: 'A valid reading progress percentage is required' });
  }
  const item = store.updateBookShelfReadingState(user.id, book.id, chapterId, progress);
  if (!item) return res.status(404).json({ success: false, error: 'Book is not on this user’s bookshelf' });
  res.json({ success: true, item });
});

app.post('/api/library/shelf/:bookId/epub-reading-state', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  if (req.body.ownerId !== user.id && !(isGuestTempUserId(user.id) && req.body.ownerId === 'guest')) {
    return res.status(403).json({ success: false, error: 'Reading state account does not match the active session' });
  }
  const book = store.books.find(b => b.id === req.params.bookId);
  if (!book) return res.status(404).json({ success: false, error: 'Book not found' });
  const { cfi, progress, clientUpdatedAt } = req.body;
  if (!isSyntacticallyValidEpubCfi(cfi)) {
    return res.status(400).json({ success: false, error: 'A valid EPUB CFI location is required' });
  }
  if (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 100) {
    return res.status(400).json({ success: false, error: 'A valid reading progress percentage is required' });
  }
  const safeClientUpdatedAt = typeof clientUpdatedAt === 'string' && Number.isFinite(Date.parse(clientUpdatedAt))
    ? clientUpdatedAt
    : undefined;
  const item = store.updateBookShelfEpubReadingState(user.id, book.id, cfi, progress, safeClientUpdatedAt);
  if (!item) return res.status(404).json({ success: false, error: 'Book is not on this user’s bookshelf' });
  res.json({ success: true, item });
});

app.get('/api/library/books', (req, res) => {
  const { category, search } = req.query;
  const viewer = resolveBookViewer(req);
  // 用户自传书仅本人与 Boss 可见：先按可见性过滤，再筛分类/关键词。
  let books = store.books.filter(b => {
    if (!isBookVisibleToViewer(b, viewer)) return false;
    const isUserOwned = (b as any).origin === 'user_upload' || Boolean((b as any).uploadedByUserId) || String(b.id || '').startsWith('local_') || (typeof (b as any).pdfUrl === 'string' && (b as any).pdfUrl.startsWith('/books/'));
    return isUserOwned || !isJunkBook(b.title, b.author, (b as any).connectorId || b.source, b.description);
  });
  if (category && category !== 'all') {
    books = books.filter(b => b.category === category);
  }
  if (search && typeof search === 'string') {
    const q = search.toLowerCase();
    books = books.filter(b => b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q));
  }
  // List endpoints return metadata only; full text is fetched per-book.
  res.json({ success: true, books: books.map((b) => attachUnifiedEpubMeta(stripBookContent(b))) });
});

function splitParagraphForVirtualSegments(text: string, maxChars = 900): string[] {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const pieces: string[] = [];
  let cursor = 0;
  while (cursor < cleaned.length) {
    if (cleaned.length - cursor <= maxChars) {
      const tail = cleaned.slice(cursor).trim();
      if (tail) pieces.push(tail);
      break;
    }
    const windowStr = cleaned.slice(cursor, cursor + maxChars);
    let cut = -1;
    for (let i = windowStr.length - 1; i >= Math.floor(maxChars * 0.45); i--) {
      const ch = windowStr[i];
      if ('。！？；.!?\n،؛؟'.includes(ch)) {
        cut = i + 1;
        break;
      }
    }
    if (cut === -1) {
      const lastSpace = windowStr.lastIndexOf(' ');
      cut = lastSpace > Math.floor(maxChars * 0.5) ? lastSpace + 1 : maxChars;
    }
    const chunk = cleaned.slice(cursor, cursor + cut).trim();
    if (chunk) pieces.push(chunk);
    cursor += cut;
  }
  return pieces.length > 0 ? pieces : [cleaned];
}

function buildBookSegments(book: any) {
  const chapters = Array.isArray(book.chapters) ? book.chapters : [];
  const outline: Array<{
    id: string;
    title: string;
    index: number;
    charCount: number;
    segmentCount: number;
    startSegmentIndex: number;
  }> = [];
  const segments: Array<{
    index: number;
    id: string;
    chapterIndex: number;
    chapterId: string;
    chapterTitle: string;
    paragraphIndex: number;
    isChapterStart: boolean;
    text: string;
  }> = [];

  chapters.forEach((ch: any, chapterIndex: number) => {
    const startSegmentIndex = segments.length;
    const rawContent = String(ch?.content || '').replace(/\r\n/g, '\n').trim();
    const rawParagraphs = rawContent
      ? rawContent
          .split(/\n{2,}/)
          .map((p: string) => p.trim())
          .filter(Boolean)
      : [];

    const expandedParagraphs: string[] = [];
    for (const para of rawParagraphs) {
      if (para.length > 900 && !para.startsWith('[[ONE_FIG:')) {
        expandedParagraphs.push(...splitParagraphForVirtualSegments(para, 820));
      } else {
        expandedParagraphs.push(para);
      }
    }

    if (expandedParagraphs.length === 0) {
      expandedParagraphs.push('');
    }

    expandedParagraphs.forEach((paraText, paragraphIndex) => {
      const idx = segments.length;
      segments.push({
        index: idx,
        id: `${ch.id || `ch_${chapterIndex}`}_seg_${paragraphIndex}`,
        chapterIndex,
        chapterId: ch.id || `ch_${chapterIndex}`,
        chapterTitle: ch.title || `第 ${chapterIndex + 1} 章`,
        paragraphIndex,
        isChapterStart: paragraphIndex === 0,
        text: paraText,
      });
    });

    outline.push({
      id: ch.id || `ch_${chapterIndex}`,
      title: ch.title || `第 ${chapterIndex + 1} 章`,
      index: chapterIndex,
      charCount: rawContent.length,
      segmentCount: segments.length - startSegmentIndex,
      startSegmentIndex,
    });
  });

  return { outline, segments };
}

/**
 * 分段结果缓存（2026-11-30 提速轮）：此前每次 segments 请求都全书重建分段，
 * 大书在小服务器上每次翻页/跳章都要付全书切分成本。按书内容指纹缓存，
 * 内容变了（章节数/总字数/各章首尾片段变化）自动失效。LRU 上限 6 本防内存膨胀。
 */
const bookSegmentsCache = new Map<string, { fingerprint: string; outline: any[]; segments: any[] }>();

function bookSegmentsFingerprint(book: any): string {
  const chapters = Array.isArray(book?.chapters) ? book.chapters : [];
  let total = 0;
  let probe = '';
  for (const ch of chapters) {
    const content = String(ch?.content || '');
    total += content.length;
    probe += `${ch?.id || ''}:${content.length}:${content.slice(0, 24)}|`;
  }
  return `${chapters.length}:${total}:${probe.length}:${probe.slice(0, 400)}`;
}

function getCachedBookSegments(book: any) {
  const key = String(book?.id || '');
  const fingerprint = bookSegmentsFingerprint(book);
  const hit = bookSegmentsCache.get(key);
  if (hit && hit.fingerprint === fingerprint) {
    bookSegmentsCache.delete(key);
    bookSegmentsCache.set(key, hit);
    return hit;
  }
  const built = buildBookSegments(book);
  const entry = { fingerprint, outline: built.outline, segments: built.segments };
  bookSegmentsCache.set(key, entry);
  while (bookSegmentsCache.size > 6) {
    const firstKey = bookSegmentsCache.keys().next().value;
    if (!firstKey) break;
    bookSegmentsCache.delete(firstKey);
  }
  return entry;
}


// 沙米拉典籍站内续载后续页面（追加新章节至书架同一本书，保留笔记、高亮与阅读进度）
app.post('/api/library/books/:id/load-more-shamela', async (req, res) => {
  const sessionUser = requireShelfUser(req, res);
  if (!sessionUser) return;
  const book: any = requireVisibleBook(req, res, req.params.id);
  if (!book) return;
  const shamelaId = String(book.shamelaBookId || book.externalId || '').split(/[:/]/)[0];
  if (!shamelaId || !/^\d+$/.test(shamelaId)) {
    return res.status(400).json({ success: false, error: '该书籍不支持沙米拉分页续载。' });
  }
  const nextPage = Math.max(1, Number(book.shamelaNextPage || 21));
  try {
    const more = await readShamelaBookChapters(shamelaId, nextPage, 20);
    if (!more.chapters.length) {
      store.updateBook(book.id, { shamelaHasMore: false } as any);
      return res.json({ success: true, book, addedChapters: 0, hasMore: false });
    }
    const existing = Array.isArray(book.chapters) ? book.chapters : [];
    const baseIdx = existing.length;
    const appended = more.chapters
      .map((ch, idx) => ({
        id: `ch${baseIdx + idx + 1}`,
        title: sanitizeImportedChapterTitle(ch.title, `القسم ${baseIdx + idx + 1}`),
        content: sanitizeImportedBookText(ch.content, { preserveBlankLines: true }),
      }))
      .filter((ch) => ch.content.length > 0);
    const updated = store.updateBook(book.id, {
      chapters: [...existing, ...appended],
      shamelaNextPage: more.nextPageId,
      shamelaHasMore: more.hasMore,
    } as any);
    return res.json({ success: true, book: updated, addedChapters: appended.length, hasMore: more.hasMore });
  } catch {
    return res.status(502).json({ success: false, error: '续载后续页面失败，请稍后重试。' });
  }
});

const emptyBookHealLocks = new Map<string, Promise<void>>();

async function tryAutoHealEmptyBook(book: import('./src/types/index.ts').Book): Promise<void> {
  if (Array.isArray(book.chapters) && book.chapters.some(c => String(c?.content || '').trim().length > 20)) return;
  const candidateUrls = [
    String((book as any).sourceUrl || ''),
    String(book.externalReadUrl || ''),
    String(book.epubUrl || ''),
  ];
  let gutenbergId: string | null = null;
  for (const u of candidateUrls) {
    const m = u.match(/gutenberg\.org\/ebooks\/(\d{1,8})/i);
    if (m?.[1]) {
      gutenbergId = m[1];
      break;
    }
  }
  if (!gutenbergId) return;
  const existingLock = emptyBookHealLocks.get(book.id);
  if (existingLock) {
    await existingLock;
    return;
  }
  const job = (async () => {
    try {
      const recovered = await fetchBookFullText(`https://www.gutenberg.org/ebooks/${gutenbergId}.txt.utf-8`);
      if (recovered?.chapters && recovered.chapters.length > 0) {
        const nextChapters = recovered.chapters
          .map((ch, idx) => ({
            id: `ch${idx + 1}`,
            title: sanitizeImportedChapterTitle(ch.title, `Chapter ${idx + 1}`),
            content: sanitizeImportedBookText(ch.content, { preserveBlankLines: true }),
          }))
          .filter(ch => ch.content.length > 0);
        if (nextChapters.length > 0) {
          book.chapters = nextChapters;
          store.updateBook(book.id, { chapters: nextChapters });
        }
      }
    } catch {
      // keep silent; caller will gracefully fall back to EPUB or friendly empty notice
    } finally {
      emptyBookHealLocks.delete(book.id);
    }
  })();
  emptyBookHealLocks.set(book.id, job);
  await job;
}

app.get('/api/library/books/:id/segments', async (req, res) => {
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;

  if (!Array.isArray(book.chapters) || book.chapters.length === 0) {
    await tryAutoHealEmptyBook(book);
  }

  const userId = shelfUserId(req) || getSessionUser(req)?.id || 'guest';
  const { outline, segments } = getCachedBookSegments(book);
  const totalSegments = segments.length;

  // 前端历史参数名为 start，与 offset 等价（此前 start 被忽略，续读/跳章永远从 0 拉）
  let offset = Math.max(0, Number.parseInt(String(req.query.offset ?? req.query.start ?? '0'), 10) || 0);
  if (req.query.chapterIndex !== undefined) {
    const chIdx = Math.max(0, Math.min(outline.length - 1, Number.parseInt(String(req.query.chapterIndex), 10) || 0));
    if (outline[chIdx]) {
      offset = outline[chIdx].startSegmentIndex;
    }
  }

  const rawLimit = Number.parseInt(String(req.query.limit ?? '40'), 10);
  const limit = Math.min(300, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 40));
  const clampedOffset = Math.min(offset, Math.max(0, totalSegments));
  const slice = segments.slice(clampedOffset, clampedOffset + limit);
  const nextOffset = clampedOffset + slice.length;
  const hasMore = nextOffset < totalSegments;

  const readingProgress = store.getBookShelfItem(userId, book.id) || null;
  const annotations = clampedOffset === 0 || req.query.includeMeta === '1'
    ? store.getAnnotations(book.id, getSessionUser(req)?.id)
    : undefined;

  res.json({
    success: true,
    bookId: book.id,
    bookMeta: clampedOffset === 0 || req.query.includeMeta === '1' ? stripBookContent(book) : undefined,
    outline,
    segments: slice,
    offset: clampedOffset,
    limit,
    totalSegments,
    totalChapters: outline.length,
    hasMore,
    nextOffset,
    readingProgress,
    ...(annotations ? { annotations } : {}),
  });
});

app.get('/api/library/books/:id/reading-progress', (req, res) => {
  const userId = shelfUserId(req);
  const bookId = req.params.id;
  const book = store.books.find(b => b.id === bookId);
  if (book && !isBookVisibleToViewer(book, resolveBookViewer(req))) {
    return res.status(404).json({ success: false, error: 'Book not found' });
  }
  const item = userId ? store.getBookShelfItem(userId, bookId) || null : null;
  res.json({
    success: true,
    item,
    // 只读本人的书架进度；不再回落共享 book.readProgress（他人读同一本书会串进度）。
    bookProgress: item?.progress ?? 0,
  });
});

app.post('/api/library/books/:id/reading-progress', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  if (!requireVisibleBook(req, res, req.params.id)) return;
  const userId = user.id;
  const bookId = req.params.id;
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  if (
    typeof body.expectedOwnerId === 'string' &&
    body.expectedOwnerId.trim() &&
    body.expectedOwnerId.trim() !== userId &&
    !(isGuestTempUserId(userId) && body.expectedOwnerId.trim() === 'guest')
  ) {
    return res.status(403).json({ success: false, error: 'Account changed before reading progress could be saved.' });
  }
  const progress = Number(body.progress);
  if (!Number.isFinite(progress)) {
    return res.status(400).json({ success: false, error: 'A valid reading progress percentage is required' });
  }
  const item = store.saveBookReadingProgress(userId, bookId, {
    progress,
    chapterId: typeof body.chapterId === 'string' ? body.chapterId : undefined,
    pageNumber: body.pageNumber !== undefined ? Number(body.pageNumber) : undefined,
    totalPages: body.totalPages !== undefined ? Number(body.totalPages) : undefined,
    scrollRatio: body.scrollRatio !== undefined ? Number(body.scrollRatio) : undefined,
    segmentIndex: body.segmentIndex !== undefined ? Number(body.segmentIndex) : undefined,
    cfi: typeof body.cfi === 'string' ? body.cfi : undefined,
    clientUpdatedAt:
      typeof body.clientUpdatedAt === 'string' && Number.isFinite(Date.parse(body.clientUpdatedAt))
        ? body.clientUpdatedAt
        : undefined,
    // Locator 化位置（增量字段）：store 层清洗 + last-write-wins；旧客户端不传则行为不变
    locator: body.locator !== undefined ? body.locator : undefined,
    readerLocation: body.readerLocation !== undefined ? body.readerLocation : undefined,
  });
  try {
    const book = store.books.find((b) => b.id === bookId);
    const chapter =
      typeof body.chapterId === 'string' && book?.chapters
        ? book.chapters.find((c) => c.id === body.chapterId)
        : undefined;
    if (book) {
      if (!isGuestTempUserId(userId)) recordReadingEvent({
        userId,
        bookId: book.id,
        bookTitle: book.title,
        author: book.author || '',
        chapterTitle: chapter?.title || (typeof body.chapterTitle === 'string' ? body.chapterTitle : ''),
        pageNumber: body.pageNumber !== undefined && Number.isFinite(Number(body.pageNumber)) ? Number(body.pageNumber) : null,
        percent: Number.isFinite(progress) ? (progress <= 1 && progress > 0 ? Math.round(progress * 100) : progress) : null,
        excerpt: typeof body.excerpt === 'string' ? body.excerpt : (chapter?.content || '').slice(0, 320),
        eventKind: 'read',
      });
    }
  } catch {}
  res.json({ success: true, item });
});

function attachUnifiedEpubMeta<T extends Record<string, any>>(book: T): T {
  if (!book || !book.id) return book;
  const unifiedEpubUrl = `/api/library/books/${encodeURIComponent(String(book.id))}/epub`;
  return {
    ...book,
    epubDownloadUrl: unifiedEpubUrl,
    originalPdfUrl:
      typeof book.pdfUrl === 'string' && book.pdfUrl
        ? book.pdfUrl
        : typeof book.externalReadUrl === 'string' && (/\.pdf(\?|$)/i.test(book.externalReadUrl) || book.externalReadUrl.includes('/local-pdfs/'))
          ? book.externalReadUrl
          : undefined,
  };
}

// 统一 EPUB 3 转换与流式分发接口：
// 无论原书为原生 EPUB、本地/远端 PDF（含扫描版），还是章节文本典籍，阅读时统一返回标准 EPUB 3，
// 同时完整保留原始 PDF 文件不受影响。
app.get('/api/library/books/:id/epub', async (req, res) => {
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;

  const wantDownload = req.query.download === '1' || req.query.download === 'true';
  const safeBaseName = String(book.title || 'book').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 80) || 'book';
  const sendEpubBuffer = (buf: Buffer) => {
    res.setHeader('Content-Type', 'application/epub+zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader(
      'Content-Disposition',
      `${wantDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeBaseName + '.epub')}`
    );
    res.setHeader('Content-Length', String(buf.byteLength));
    return res.send(buf);
  };

  try {
    // 1. 优先命中本地上传原生 EPUB 文件
    const rawEpubUrl = typeof book.epubUrl === 'string' ? book.epubUrl : '';
    const localEpubMatch = rawEpubUrl.match(/^\/api\/library\/local-epubs\/([a-zA-Z0-9_-]+\.epub)$/);
    if (localEpubMatch) {
      const vaultDir = path.resolve(process.cwd(), 'data', 'epubs');
      const localPath = path.resolve(vaultDir, localEpubMatch[1]);
      if (localPath.startsWith(vaultDir + path.sep) && fs.existsSync(localPath)) {
        return sendEpubBuffer(fs.readFileSync(localPath));
      }
    }

    // 2. 命中已转换/已代理的本地 EPUB 3 缓存
    const cached = readCachedEpub(book.id);
    if (cached) {
      return sendEpubBuffer(cached);
    }

    // 3. 原生远端 HTTPS EPUB（如 Gutenberg EPUB3）：严格校验域名后代理并落盘缓存
    if (rawEpubUrl && rawEpubUrl.startsWith('https://')) {
      try {
        const parsedUrl = new URL(rawEpubUrl);
        if (parsedUrl.protocol === 'https:' && !parsedUrl.username && !parsedUrl.password) {
          const upstream = await fetchAllowedEpubResponse(parsedUrl);
          if (upstream.ok && upstream.body) {
            const archive = await readBoundedEpubArchive(upstream.body, upstream.headers.get('content-length'));
            const savedBuf = writeCachedEpub(book.id, archive);
            return sendEpubBuffer(savedBuf);
          }
        }
      } catch {
        // 远端 EPUB 拉取失败时继续降级由本地章节/PDF 实时生成 EPUB 3
      }
    }

    // 4. PDF 原书自动转换为标准 EPUB 3（文字层流式精排；纯扫描版自动高清图文分页，原版 PDF 完整保留）
    const candidatePdfUrl = String((book as any).pdfUrl || book.externalReadUrl || '');
    const isPdfCandidate =
      (book as any).formatType === 'pdf' ||
      /\.pdf(\?|$)/i.test(candidatePdfUrl) ||
      candidatePdfUrl.includes('/api/library/local-pdfs/') ||
      candidatePdfUrl.startsWith('/books/');

    if (isPdfCandidate && candidatePdfUrl) {
      let pdfBytes: Buffer | null = null;
      let pdfFilePath: string | undefined;

      const localPdfMatch = candidatePdfUrl.match(/^\/api\/library\/local-pdfs\/([a-zA-Z0-9_.-]+\.pdf)$/);
      const publicBookPdfMatch = candidatePdfUrl.match(/^\/books\/([a-zA-Z0-9_.-]+\.pdf)$/);
      const messengerFileMatch = candidatePdfUrl.match(/^\/api\/messenger\/files\/([a-zA-Z0-9_-]+)$/);

      if (localPdfMatch) {
        const vaultDir = path.resolve(process.cwd(), 'data', 'pdfs');
        const resolved = path.resolve(vaultDir, localPdfMatch[1]);
        if (resolved.startsWith(vaultDir + path.sep) && fs.existsSync(resolved)) {
          pdfFilePath = resolved;
          pdfBytes = fs.readFileSync(resolved);
        }
      } else if (publicBookPdfMatch) {
        const pubDir = path.resolve(process.cwd(), 'public', 'books');
        const resolved = path.resolve(pubDir, publicBookPdfMatch[1]);
        if (resolved.startsWith(pubDir + path.sep) && fs.existsSync(resolved)) {
          pdfFilePath = resolved;
          pdfBytes = fs.readFileSync(resolved);
        }
      } else if (messengerFileMatch && ATT_ID_RE.test(messengerFileMatch[1])) {
        const found = findAttachmentMeta(messengerFileMatch[1]);
        if (found?.meta?.path) {
          const resolved = path.resolve(String(found.meta.path));
          const ownerDir = path.resolve(UPLOAD_DIR, found.owner);
          if (resolved.startsWith(ownerDir + path.sep) && fs.existsSync(resolved)) {
            pdfFilePath = resolved;
            pdfBytes = fs.readFileSync(resolved);
          }
        }
      } else if (candidatePdfUrl.startsWith('https://')) {
        try {
          pdfBytes = await downloadOfficialPdfBuffer(candidatePdfUrl);
        } catch {
          // fallback below if chapters exist
        }
      }

      if (pdfBytes && pdfBytes.byteLength > 64) {
        const converted = await convertPdfBufferToEpub3(
          {
            id: book.id,
            title: book.title,
            author: book.author,
            language: book.language,
            description: book.description,
          },
          pdfBytes,
          { pdfFilePath, maxScannedPages: 80 }
        );
        return sendEpubBuffer(converted);
      }
    }

    // 5. 章节文本典籍（如 Shamela / Turath / Gutenberg 文本 / TXT）实时封装为标准 EPUB 3 并缓存
    const chapters = Array.isArray(book.chapters) ? book.chapters : [];
    const generated = ensureBookEpubFromChapters(
      {
        id: book.id,
        title: book.title,
        author: book.author,
        language: book.language,
        description: book.description,
      },
      chapters
    );
    return sendEpubBuffer(generated);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'EPUB conversion failed' });
  }
});

app.get('/api/library/books/:id', (req, res) => {
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;
  const annotations = store.getAnnotations(book.id, getSessionUser(req)?.id);
  const userId = getSessionUser(req)?.id;
  const readingProgress = userId ? store.getBookShelfItem(userId, book.id) || null : null;
  res.json({ success: true, book: attachUnifiedEpubMeta(book), annotations, readingProgress });
});

// Grounded reading uses only server-stored, source-verified text. Client-supplied
// book metadata is never used to construct the citation or the AI evidence.
app.post('/api/library/books/:id/ai-reading', async (req, res) => {
  // 2026-12-13 Boss 定版：AI 完全开放，伴读精讲不需登录。游客走
  // guest:<ip> 每日 1000 次桶防刷；私书仍由 requireVisibleBook 隔离。
  const reqUser = getSessionUser(req);
  const quota = checkUserQuota(reqUser, req.ip || 'unknown');
  if (!quota.allowed) {
    return res.status(429).json({ success: false, error: quota.reason || '今天的免费次数用完了，明天会自动恢复。' });
  }
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;
  const evidenceResult = resolveReadingEvidence(book, req.body.chapterId, req.body.selectedText, req.body.contextText);
  if (!evidenceResult.ok) {
    return res.status(evidenceResult.status).json({ success: false, code: evidenceResult.code, error: evidenceResult.error });
  }

  const evidence = evidenceResult.evidence;
  const allowedActions = new Set([
    'explain',
    'translate',
    'fact_check',
    'vocabulary',
    'grammar',
    'arabic_grammar',
    'background',
    'summarize',
    'ask',
    'study_material',
  ]);
  const requestedAction = typeof req.body.action === 'string' && allowedActions.has(req.body.action)
    ? req.body.action
    : 'explain';
  const requestedReplyLang = typeof req.body.replyLanguage === 'string' ? req.body.replyLanguage : 'zh';
  const requestedTargetLang = typeof req.body.targetLanguage === 'string' ? req.body.targetLanguage : undefined;
  const shouldSimplifyZh =
    requestedReplyLang.toLowerCase().startsWith('zh') ||
    (requestedAction === 'translate' && (requestedTargetLang || requestedReplyLang).toLowerCase().startsWith('zh'));
  const { prompt, systemInstruction } = buildReadingPrompt(evidence, requestedReplyLang, {
    action: requestedAction as any,
    question: typeof req.body.question === 'string' ? req.body.question : undefined,
    targetLanguage: requestedTargetLang,
    translationStyle:
      req.body.translationStyle === 'literal' || req.body.translationStyle === 'academic'
        ? req.body.translationStyle
        : 'idiomatic',
    pageNumber: typeof req.body.pageNumber === 'number' ? req.body.pageNumber : undefined,
    readerLocation: sanitizeBookReadingPosition(req.body.readerLocation) || undefined,
    readerFormat: ['epub', 'pdf', 'text'].includes(req.body.readerFormat) ? req.body.readerFormat : undefined,
  });
  const safeHistory = Array.isArray(req.body.history)
    ? req.body.history
        .filter((h: any) => (h?.role === 'user' || h?.role === 'assistant') && typeof h?.content === 'string')
        .slice(-6)
        .map((h: any) => ({ role: h.role as 'user' | 'assistant', content: String(h.content).slice(0, 1200) }))
    : [];
  const wantsStream =
    req.body?.stream === true || String(req.headers.accept || '').includes('text/event-stream');
  const cacheKey =
    safeHistory.length === 0
      ? buildLibraryAiCacheKey({ route: 'ai-reading', bookId: book.id, action: requestedAction, sys: systemInstruction, prompt })
      : '';
  const cachedReply = cacheKey ? libraryAiResponseCache.get(cacheKey)?.content : undefined;

  if (wantsStream) {
    req.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (cachedReply) {
      sendEvent('meta', { cached: true, notice: evidence.notice });
      sendEvent('delta', { text: cachedReply });
      sendEvent('done', {
        text: cachedReply,
        message: { content: cachedReply },
        citation: evidence.citation,
        coverage: evidence.coverage,
        notice: evidence.notice,
      });
      return res.end();
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', onClose);

    if (evidence.notice) {
      sendEvent('meta', { notice: evidence.notice });
    }

    const guard = createConfidentialityStreamGuard(24);
    try {
      const raced = await runLibraryAiStreamRace(
        {
          systemInstruction,
          prompt,
          history: safeHistory,
          speed: 'fast',
          mode: 'library-reading',
          maxTokens: 2048,
          subjectKey: reqUser ? `user:${reqUser.id}` : `guest:${req.ip || 'unknown'}`,
          signal: controller.signal,
        },
        (delta: string) => {
          const safeChunk = guard.push(delta);
          if (safeChunk) {
            sendEvent('delta', { text: shouldSimplifyZh ? normalizeChineseScript(safeChunk) : safeChunk });
          }
        },
      );
      const tail = guard.flush();
      if (tail) sendEvent('delta', { text: shouldSimplifyZh ? normalizeChineseScript(tail) : tail });

      let replyContent = raced.success ? raced.content.trim() : '';
      if (!replyContent) {
        sendEvent('error', { error: '伴读精讲这会儿没出来，请再点一次试试。' });
      } else {
        replyContent = filterConfidentialityLeak(replyContent).text;
        if (shouldSimplifyZh) replyContent = normalizeChineseScript(replyContent);
        if (cacheKey && replyContent) libraryAiResponseCache.set(cacheKey, replyContent);
        sendEvent('done', {
          text: replyContent,
          message: { content: replyContent },
          citation: evidence.citation,
          coverage: evidence.coverage,
          notice: evidence.notice,
        });
      }
    } catch {
      if (!controller.signal.aborted) {
        sendEvent('error', { error: '伴读精讲连接中断，请稍后重试。' });
      }
    } finally {
      res.off('close', onClose);
      if (!res.writableEnded) res.end();
    }
    return;
  }

  if (cachedReply) {
    return res.json({
      success: true,
      message: { content: cachedReply },
      citation: evidence.citation,
      coverage: evidence.coverage,
      notice: evidence.notice,
      cached: true,
    });
  }

  const raced = await runLibraryAiRace({
    systemInstruction,
    prompt,
    speed: 'fast',
    mode: 'library-reading',
    maxTokens: 2048,
    subjectKey: reqUser ? `user:${reqUser.id}` : `guest:${req.ip || 'unknown'}`,
  });
  let replyContent = raced.success ? raced.content.trim() : '';

  if (!replyContent) {
    return res.status(503).json({
      success: false,
      error: '伴读精讲这会儿没出来，你再点一次试试。',
      citation: evidence.citation,
      coverage: evidence.coverage,
      notice: evidence.notice
    });
  }

  replyContent = filterConfidentialityLeak(replyContent).text;
  if (shouldSimplifyZh) replyContent = normalizeChineseScript(replyContent);
  if (cacheKey && replyContent) libraryAiResponseCache.set(cacheKey, replyContent);

  res.json({
    success: true,
    message: { content: replyContent },
    citation: evidence.citation,
    coverage: evidence.coverage,
    notice: evidence.notice
  });
});

// AI reading notes are private to the authenticated account and cite a source
// freshly revalidated from the stored book, not citation fields from the client.
app.post('/api/library/books/:id/knowledge-notes', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ success: false, error: 'Login is required to save a private reading note.' });
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;
  const evidenceResult = resolveReadingEvidence(book, req.body.chapterId, req.body.selectedText);
  if (!evidenceResult.ok) {
    return res.status(evidenceResult.status).json({ success: false, code: evidenceResult.code, error: evidenceResult.error });
  }
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  const aiExplanation = typeof req.body.aiExplanation === 'string' ? req.body.aiExplanation.trim() : '';
  if (!aiExplanation || aiExplanation.length > 20000 || note.length > 4000) {
    return res.status(400).json({ success: false, error: 'A reading answer (maximum 20,000 characters) and an optional note (maximum 4,000 characters) are required.' });
  }
  const annotation = store.addUserAnnotation(
    user.id,
    book.id,
    evidenceResult.evidence.chapter.id,
    evidenceResult.evidence.selectedPassage,
    note,
    aiExplanation,
    evidenceResult.evidence.citation
  );
  try {
    if (!isGuestTempUserId(user.id)) recordReadingEvent({
      userId: user.id,
      bookId: book.id,
      bookTitle: book.title,
      author: book.author || '',
      chapterTitle: evidenceResult.evidence.chapter.title || '',
      excerpt: evidenceResult.evidence.selectedPassage || '',
      note: note || aiExplanation.slice(0, 400),
      eventKind: 'note',
    });
  } catch {}
  res.json({ success: true, annotation });
});

app.post('/api/library/books/:id/progress', (req, res) => {
  const user = requireShelfUser(req, res);
  if (!user) return;
  const { progress } = req.body;
  const book = requireVisibleBook(req, res, req.params.id);
  if (!book) return;
  // 进度只写本人的书架项；不再写共享 book.readProgress（他人读同一本书会串进度）。
  const item = store.saveBookReadingProgress(user.id, req.params.id, {
    progress: Number(progress),
  });
  try {
    if (!isGuestTempUserId(user.id)) recordReadingEvent({
      userId: user.id,
      bookId: book.id,
      bookTitle: book.title,
      author: book.author || '',
      percent: Number.isFinite(Number(progress)) ? Number(progress) : null,
      eventKind: 'read',
    });
  } catch {}
  res.json({ success: true, readProgress: item?.progress ?? (Number(progress) || 0) });
});

app.get('/api/library/books/:id/annotations', (req, res) => {
  const user = getSessionUser(req);
  if (!requireVisibleBook(req, res, req.params.id)) return;
  const annotations = store.getAnnotations(req.params.id, user?.id);
  res.json({ success: true, annotations });
});

app.post('/api/library/books/:id/annotations', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  if (!requireVisibleBook(req, res, req.params.id)) return;
  const { chapterId, selectedText, note, aiExplanation, color, kind, pageIndex, readerLocation, quoteContext } = req.body || {};
  if (!selectedText || typeof selectedText !== 'string') {
    return res.status(400).json({ success: false, error: 'Selected text required' });
  }
  const ann = store.addAnnotation(
    req.params.id,
    String(chapterId || 'ch1'),
    selectedText.slice(0, 2000),
    typeof note === 'string' ? note.slice(0, 4000) : '',
    typeof aiExplanation === 'string' ? aiExplanation.slice(0, 8000) : undefined,
    user?.id,
    {
      color: ['yellow', 'green', 'blue', 'pink', 'purple'].includes(color) ? color : undefined,
      kind: ['highlight', 'bookmark', 'note'].includes(kind) ? kind : undefined,
      pageIndex: typeof pageIndex === 'number' && Number.isFinite(pageIndex) ? pageIndex : undefined,
      readerLocation: sanitizeBookReadingPosition(readerLocation) || undefined,
      quoteContext: sanitizeQuoteContext(quoteContext),
    }
  );
  try {
    const book = store.books.find((b) => b.id === req.params.id);
    const ch = book?.chapters?.find((c) => c.id === String(chapterId || 'ch1'));
    if (!isGuestTempUserId(user.id)) recordReadingEvent({
      userId: user.id,
      bookId: req.params.id,
      bookTitle: book?.title || '图书馆书籍',
      author: book?.author || '',
      chapterTitle: ch?.title || '',
      pageNumber: typeof pageIndex === 'number' && Number.isFinite(pageIndex) ? pageIndex : null,
      excerpt: selectedText.slice(0, 1200),
      note: typeof note === 'string' ? note.slice(0, 800) : '',
      eventKind: kind === 'note' || (typeof note === 'string' && note.trim()) ? 'note' : 'highlight',
    });
  } catch {}
  res.json({ success: true, annotation: ann });
});

app.delete('/api/library/books/:id/annotations/:annotationId', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  if (!requireVisibleBook(req, res, req.params.id)) return;
  const removed = store.deleteAnnotation(req.params.id, req.params.annotationId, user?.id);
  if (!removed) return res.status(404).json({ success: false, error: 'Annotation not found' });
  res.json({ success: true });
});

// Mount Noor / Islamic Multi-Format Library APIs (IslamHouse 12,724+ Books/Quran/Audios/Videos/Articles/Khotab/Fatwa,
// Archive.org resolver, CORS-free streaming & download proxy, and direct download-to-bookshelf vault)
registerNoorIslamicLibraryRoutes(app, store, getSessionUser);

// Mount Authoritative Cambridge/Oxford Bilingual Dictionary & Autocomplete APIs
registerAuthoritativeDictionaryRoutes(app);

// Mount Language Center real-exam APIs (random papers, grading, score history, wrong-answer book)
registerLanguageExamRoutes(app, { getSessionUser, verifyMutationOrigin });

// -------------------------------------------------------------
// ONE AUTONOMOUS INTELLIGENCE（2026-11-28）：Runtime/Scheduler/Orchestrator/
// Workspace/Browser/Sentinel/Memory/Developer。全部开关默认关（见
// docs/one-agent/autonomous-intelligence-architecture.md），关时路由 404/503、
// worker 不启动，现有行为不变。
// -------------------------------------------------------------
const agentIsBoss = (req: express.Request): boolean => {
  const u = getSessionUser(req) as any;
  return !!u && isBossUser(u);
};
registerAgentRuntimeRoutes(app, {
  getSessionUser,
  isBoss: agentIsBoss,
  verifyMutationOrigin,
  getWorkerStatus: () =>
    getActiveRuntimeHandles()?.worker.getStatus() ?? {
      running: false,
      workerId: '',
      activeCount: 0,
      concurrency: 0,
    },
});
// 编排器/工作空间的 isBoss 收的是 user 对象（非 req），按各自签名适配
registerAgentOrchestratorRoutes(app, {
  getSessionUser,
  isBoss: (user: any) => !!user && isBossUser(user),
});
registerAgentWorkspaceRoutes(app, {
  getSessionUser,
  isBoss: (user: any) => !!user && isBossUser(user),
});
registerAgentBrowserRoutes(app, { getSessionUser, isBoss: agentIsBoss, verifyMutationOrigin });
registerRemoteBrowserRoutes(app, { getSessionUser, verifyMutationOrigin });
registerAgentSecurityRoutes(app, { getSessionUser });
registerAgentMemoryRoutes(app, {
  getSessionUser,
  isBoss: agentIsBoss,
  resolveMemoryUserId: (req: express.Request) => {
    const profileKeyRaw =
      (typeof (req as any).query?.profileKey === 'string' ? (req as any).query.profileKey : '') ||
      (typeof (req as any).body?.profileKey === 'string' ? (req as any).body.profileKey : '');
    return resolveAiMemoryOwnerId(
      (getSessionUser(req) as any)?.id,
      profileKeyRaw || undefined,
      extractMemoryToken(req)
    );
  },
});
registerAgentDeveloperRoutes(app, { getSessionUser, isBoss: agentIsBoss });
registerRealtimePerceptionRoutes(app, { getSessionUser, verifyMutationOrigin });
registerMcpAndUnifiedRuntimeRoutes(app, {
  getSessionUser,
  isBoss: (user: any) => !!user && isBossUser(user),
  verifyMutationOrigin,
});
registerPersistentMemoryRoutes(app, { getSessionUser, verifyMutationOrigin });
registerSovereignAiRoutes(app, {
  getSessionUser,
  resolveGuestOwnerId: (req: express.Request) => {
    const profileKeyRaw =
      (typeof (req as any).headers?.['x-one-profile-key'] === 'string'
        ? String((req as any).headers['x-one-profile-key'])
        : '') ||
      (typeof (req as any).query?.profileKey === 'string' ? String((req as any).query.profileKey) : '');
    return resolveAiMemoryOwnerId(
      (getSessionUser(req) as any)?.id,
      profileKeyRaw || undefined,
      extractMemoryToken(req),
    );
  },
  verifyMutationOrigin,
});
registerUnifiedCoreRoutes(app, {
  store,
  getSessionUser,
  verifyMutationOrigin,
});
registerOneCoreRoutes(app, {
  getSessionUser,
  verifyMutationOrigin,
});
registerNexusRoutes(app, {
  getAuthUser: (req) => {
    const u = getAuthUser(req);
    return u ? { id: u.id, isBoss: isBossUser(u) } : null;
  },
  verifyMutationOrigin,
});

// -------------------------------------------------------------
// 9. WEB CRAWLER & CONTENT INGESTION (CHAPTER 6)
// -------------------------------------------------------------
app.get('/api/crawler/tasks', (req, res) => {
  res.json({ success: true, tasks: store.crawlerTasks });
});

app.post('/api/crawler/tasks', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { name, targetDomain, startUrl, maxPages } = req.body || {};
  if (!name || !targetDomain || !startUrl) {
    return res.status(400).json({ success: false, error: 'Task name, targetDomain, and startUrl are required.' });
  }
  try {
    await assertSafePublicUrl(startUrl);
  } catch {
    return res.status(400).json({ success: false, error: 'A safe public HTTP(S) startUrl is required.' });
  }
  const task = store.createCrawlerTask(name, targetDomain, startUrl, maxPages);
  res.json({ success: true, task });
});

app.post('/api/crawler/tasks/:id/run', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const result = await store.executeCrawl(req.params.id);
  // Asynchronously trigger Ollama large model extraction on new pending pages
  const newPages = store.crawledPages.filter(p => p.taskId === req.params.id && !p.aiSummary);
  if (newPages.length > 0) {
    (async () => {
      for (const p of newPages.slice(0, 3)) {
        try {
          const ext = await aiGateway.runCrawlerExtraction({ title: p.title, content: p.cleanContent, url: p.url });
          if (ext.success && ext.extraction) {
            p.aiSummary = ext.extraction;
            p.aiModelUsed = ext.modelUsed;
            store.saveToDisk();
          }
        } catch {}
      }
    })();
  }
  res.json(result);
});

app.post('/api/crawler/ai-extract', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { title, content, url } = req.body || {};
  if (!content) return res.status(400).json({ success: false, error: 'Page content is required' });
  const result = await aiGateway.runCrawlerExtraction({
    title: title || 'Web Document',
    content,
    url: url || 'local://crawler'
  });
  res.json(result);
});

app.get('/api/crawler/pages', (req, res) => {
  res.json({ success: true, pages: store.crawledPages });
});

app.post('/api/crawler/pages/:id/approve', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const approved = store.approveCrawledPage(req.params.id);
  if (!approved) return res.status(404).json({ success: false, error: 'Page not found' });
  res.json({ success: true, page: approved });
});

// -------------------------------------------------------------
// 10. WEB BROWSER WORKSPACE & KNOWLEDGE BRIDGE (CHAPTER 7 & 8)
// -------------------------------------------------------------
app.get('/api/browser/bookmarks', (req, res) => {
  res.json({ success: true, bookmarks: store.browserBookmarks });
});

app.post('/api/browser/bookmarks', (req, res) => {
  const { title, url, category } = req.body;
  if (!title || !url) return res.status(400).json({ success: false, error: 'Title and URL required' });
  const bm = store.addBookmark({ title, url, category });
  res.json({ success: true, bookmark: bm });
});

app.get('/api/browser/saved-articles', (req, res) => {
  res.json({ success: true, articles: store.savedArticles });
});

app.post('/api/browser/save-article', (req, res) => {
  const authUser = getAuthUser(req);
  const saved = store.saveArticleToKnowledge(req.body, authUser?.id || 'guest');
  res.json({ success: true, article: saved });
});

app.delete('/api/browser/saved-articles/:id', (req, res) => {
  const deleted = store.deleteSavedArticle(req.params.id);
  res.json({ success: deleted });
});

app.post('/api/browser/fetch-preview', async (req, res) => {
  if (!requireBrowserUserJson(req, res)) return;
  const { url } = req.body || {};
  let safeUrl: URL;
  try {
    safeUrl = await assertSafePublicUrl(url);
  } catch {
    return res.status(400).json({ success: false, error: '网址不对，需要 http 或 https 开头的完整网址', reason: 'badurl' });
  }

  try {
    const extracted = await fetchAndExtract(safeUrl.toString());
    // 读不到正文（如需登录的面板页）明确标 readable=false，前端据此中文如实说明，
    // 不把英文 "No extractable text ..." 原样甩进聊天。
    const readable = !/^No extractable text/i.test(String(extracted.content || '').trim());
    res.json({ success: true, ...extracted, readable, hostname: safeUrl.hostname });
  } catch (err: any) {
    const failure = classifyProxyFailure({ status: typeof err?.status === 'number' ? err.status : undefined, error: err, finalUrl: safeUrl.toString() });
    res.status(502).json({ success: false, error: failure.message, reason: failure.kind, title: failure.title });
  }
});

app.get('/api/browser/raw-html', async (req, res) => {
  if (!requireBrowserUserHtml(req, res)) return;
  const targetUrl = req.query.url;
  let safeUrl: URL;
  try {
    safeUrl = await assertSafePublicUrl(typeof targetUrl === 'string' ? targetUrl : '');
  } catch {
    return res.status(400).type('text/plain; charset=utf-8').send('网址不对，需要 http 或 https 开头的完整网址');
  }

  try {
    const html = await fetchRawHtml(safeUrl.toString());
    const baseHref = escapeHtml(`${safeUrl.protocol}//${safeUrl.host}${safeUrl.pathname.substring(0, safeUrl.pathname.lastIndexOf('/') + 1)}`);
    const withBase = /<head([^>]*)>/i.test(html)
      ? html.replace(/<head([^>]*)>/i, `<head$1><base href="${baseHref}">`)
      : `<base href="${baseHref}">${html}`;
    const cleaned = withBase
      .replace(/<meta[^>]+http-equiv=["']?X-Frame-Options["']?[^>]*>/gi, '')
      .replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '');
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('text/html; charset=utf-8').send(cleaned);
  } catch (err: any) {
    res.status(502).type('text/plain; charset=utf-8').send(err?.message || 'Unable to fetch this URL');
  }
});

// Interactive Web Content Proxy for Browser Viewport（与 /api/browser/page 同一实现）
const browserLegacyProxyHandler = createBrowserProxyHandler({
  resolveUser: (req) => {
    const sessionKey = browserSessionKey(req);
    return sessionKey ? { sessionKey } : undefined;
  },
  proxyPath: '/api/browser/proxy',
});
app.get('/api/browser/proxy', browserLegacyProxyHandler);
app.post('/api/browser/proxy', browserRawBodyParser, browserLegacyProxyHandler);
app.options('/api/browser/proxy', browserLegacyProxyHandler);

// Live web search (Bing / DuckDuckGo / Wikipedia)
app.get('/api/browser/search', async (req, res) => {
  if (!requireBrowserUserJson(req, res)) return;
  const { q, engine, lang } = req.query;
  if (!q || typeof q !== 'string' || !q.trim()) {
    return res.status(400).json({ success: false, error: 'Search query required' });
  }
  const engineParam = engine === 'bing' || engine === 'duckduckgo' || engine === 'wikipedia' ? engine : 'auto';
  const langParam = lang === 'zh' || lang === 'ar' || lang === 'es' || lang === 'fr' || lang === 'ru' ? lang : 'en';
  try {
    const results = await searchWeb(q, 10, engineParam, langParam);
    res.json({ success: true, query: q, results, engine: engineParam, lang: langParam });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || 'Search failed' });
  }
});

// Saturn-style multi-source open book crawler (metadata + official/open links)
app.get('/api/library/crawl', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  if (q.length > 200) return res.status(400).json({ success: false, error: 'Search query must be 200 characters or fewer' });
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 12;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(24, Math.floor(rawLimit))) : 12;
  try {
    const data = await crawlOpenBooks(q, limit);
    res.json({ success: true, query: q, ...data });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || 'Book crawl failed' });
  }
});

// Multi-source open image crawler (NASA, Wikimedia Commons, Met Museum)
app.get('/api/images/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 16;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(30, Math.floor(rawLimit))) : 16;
  const source = req.query.source === 'nasa' || req.query.source === 'wikimedia' || req.query.source === 'met' ? req.query.source : 'all';
  try {
    const data = await searchOpenImages(q, limit, source);
    res.json({ success: true, query: q, ...data });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || 'Image search failed' });
  }
});

// -------------------------------------------------------------
// UNIFIED DISCOVERY ENGINE ENDPOINTS (Phase 2, 3, 5)
// -------------------------------------------------------------
app.get('/api/discovery/search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const planet = typeof req.query.planet === 'string' ? (req.query.planet as any) : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const resourceType = typeof req.query.resourceType === 'string' ? (req.query.resourceType as any) : undefined;
    const accessType = typeof req.query.accessType === 'string' ? (req.query.accessType as any) : undefined;
    const language = typeof req.query.language === 'string' ? req.query.language : undefined;
    const page = typeof req.query.page === 'string' ? parseInt(req.query.page, 10) : 1;
    const limit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 20;
    const includeExternal = req.query.includeExternal === 'true' || req.query.includeExternal === '1';
    const useAiIntent = req.query.useAiIntent === 'true' || req.query.useAiIntent === '1';

    const result = await executeUnifiedSearch({
      q,
      planet,
      category,
      resourceType,
      accessType,
      language,
      page,
      limit,
      includeExternal,
      useAiIntent
    });
    if (Array.isArray((result as any)?.results)) {
      (result as any).results = (result as any).results.filter(
        (r: any) => !isExcludedCommunistContent(`${r?.name || ''} ${r?.title || ''} ${r?.description || ''} ${r?.url || ''}`),
      );
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Search execution failed' });
  }
});

app.get('/api/discovery/stats', (_req, res) => {
  try {
    const planetStats = discoveryDb.getPlanetStats();
    const total = discoveryDb.getTotalResourceCount();
    const sources = discoveryDb.getAllSources();
    res.json({ success: true, total, planetStats, sourcesCount: sources.length });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/resources', (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const planet = typeof req.query.planet === 'string' ? (req.query.planet as any) : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const resourceType = typeof req.query.resourceType === 'string' ? (req.query.resourceType as any) : undefined;
    const page = typeof req.query.page === 'string' ? parseInt(req.query.page, 10) : 1;
    const limit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 20;

    const result = discoveryDb.searchResources({
      q,
      planet,
      category,
      resourceType,
      page,
      limit
    });
    if (Array.isArray((result as any)?.resources)) {
      (result as any).resources = (result as any).resources.filter(
        (r: any) => !isExcludedCommunistContent(`${r?.name || ''} ${r?.title || ''} ${r?.description || ''} ${r?.url || ''}`),
      );
    }
    res.json({ success: true, ...result, page, limit });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/resources/add', (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { url, name, description, primaryPlanet, category, tags, resourceType, accessType } = req.body || {};
  if (!url || !primaryPlanet) {
    return res.status(400).json({ success: false, error: 'url and primaryPlanet are required.' });
  }
  const safeParsed = parseSafePublicUrlSync(url);
  if (!safeParsed) {
    return res.status(400).json({ success: false, error: 'A safe public HTTP(S) URL is required.' });
  }
  try {
    const result = discoveryDb.insertOrUpdateResource({
      url: safeParsed.toString(),
      name: name || safeParsed.hostname,
      description,
      primaryPlanet,
      category,
      tags: Array.isArray(tags) ? tags : [],
      resourceType,
      accessType,
      source: 'user_submission'
    });
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/crawl-url', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  const { url, planet, category, tags } = req.body || {};
  if (!url || !planet) {
    return res.status(400).json({ success: false, error: 'url and planet are required.' });
  }
  try {
    await assertSafePublicUrl(url);
    const result = await harvestPublicWebUrl(url, { planet, category, tags });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sources', (_req, res) => {
  try {
    const sources = discoveryDb.getAllSources();
    res.json({ success: true, sources });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/tasks/run-health', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  try {
    const result = await runLinkHealthCheck(20);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/tasks/run-rss', async (req, res) => {
  const user = requireSessionUser(req, res);
  if (!user) return;
  try {
    const result = await runRssSync();
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/jupiter/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q || q.length > 300) {
    return res.status(400).json({ success: false, error: 'Search query must contain 1–300 characters.' });
  }
  const lang = req.query.lang === 'zh' || req.query.lang === 'ar' || req.query.lang === 'es' ||
    req.query.lang === 'fr' || req.query.lang === 'ru' ? req.query.lang : 'en';
  const engine = req.query.engine === 'google' || req.query.engine === 'bing' || req.query.engine === 'duckduckgo' ||
    req.query.engine === 'wikipedia' || req.query.engine === 'github' ? req.query.engine : 'auto';
  const searchCategories = ['all', 'images', 'videos', 'news', 'pdf', 'audio', 'books', 'academic'] as const;
  const requestedCategory = typeof req.query.type === 'string' ? req.query.type : '';
  if (requestedCategory && !(searchCategories as readonly string[]).includes(requestedCategory)) {
    return res.status(400).json({ success: false, error: 'Unsupported JUPITER search type.' });
  }
  const category = (requestedCategory || 'all') as typeof searchCategories[number];
  const cacheKey = `${category}\u0000${lang}\u0000${engine}\u0000${q.toLocaleLowerCase()}`;
  const cached = getCachedJupiterSearch(cacheKey);
  if (cached) return res.json({ success: true, query: q, results: cached, cached: true, sources: [...new Set(cached.map(result => result.source))] });

  try {
    let internalResults: JupiterResult[];
    let externalResults: SearchResult[];
    if (category === 'images') {
      const imageSearch = await searchGoogleImages(q, 20, lang);
      if (!imageSearch.configured) {
        return res.status(503).json({
          success: false,
          error: '图片搜索尚未配置。请在服务端设置 SERPER_API_KEY；不会用普通网页结果冒充图片结果。'
        });
      }
      internalResults = searchEarthImages(q, store, 10);
      externalResults = imageSearch.results;
    } else if (category === 'all') {
      internalResults = searchEarthIndex(q, store, 10);
      externalResults = engine === 'github'
        ? await searchGitHubRepositories(q, 10)
        : engine === 'auto'
          ? await searchWebProviders(q, 10, lang)
          : await searchWeb(q, 10, engine, lang);
    } else if (category === 'news' || category === 'pdf' || category === 'academic') {
      const verticalSearch = await searchGoogleCategory(q, category as JupiterExternalSearchCategory, 20, lang);
      if (!verticalSearch.configured) {
        return res.status(503).json({
          success: false,
          error: `${category} 搜索尚未配置。请在服务端设置 SERPER_API_KEY；不会用普通网页结果冒充该分类结果。`
        });
      }
      internalResults = searchEarthIndex(q, store, 50);
      externalResults = verticalSearch.results;
    } else if (category === 'videos') {
      // Aggregate public video discovery (Saturn-style): YouTube metadata + open web providers.
      // Shows results that can be found; playable sources open in JUPITER when embed/direct playback is allowed.
      const indexedResults = searchEarthIndex(q, store, 50);
      internalResults = indexedResults.filter(result => result.kind === 'video').slice(0, 10);
      const [yt, web] = await Promise.all([
        searchYouTubeVideos(q, 16).catch(() => []),
        searchWebProviders(`${q} 8K 4K video site:youtube.com OR site:vimeo.com OR site:dailymotion.com OR site:bilibili.com OR site:twitch.tv`, 16, lang).catch(() => [])
      ]);
      const seen = new Set<string>();
      externalResults = [...yt, ...web].filter(r => {
        const u = String(r?.url || '');
        if (!u || seen.has(u)) return false;
        seen.add(u);
        return true;
      });
    } else if (category === 'books') {
      const indexedResults = searchEarthIndex(q, store, 50);
      internalResults = indexedResults.filter(result => result.kind === 'book').slice(0, 10);
      // Safe discovery fallback: web search for book-related pages (external links only, no scraping).
      const discovery = await searchZLibraryDiscovery(q, 20, lang);
      externalResults = discovery;
    } else {
      internalResults = searchEarthAudio(q, store, 10);
      externalResults = await searchWebProviders(`${q} audio music`, 20, lang);
    }
    const enrichedExternal = externalResults.map((result, index) => {
      let domain = '';
      try { domain = new URL(result.sourceUrl || result.url).hostname.replace(/^www\./, ''); } catch { /* Invalid provider links are removed below. */ }
      const playable = /youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|dailymotion\.com|bilibili\.com|twitch\.tv/i.test(domain) || /\.(?:m4v|mov|mp4|ogv|webm)$/i.test(new URL(result.url).pathname);
      return {
        ...result,
        id: `web:${domain}:${index}:${result.url}`,
        source: result.source === 'github' ? 'github' as const : 'web' as const,
        kind: (category === 'videos' || result.category === 'videos' || playable) ? 'video' as const : 'web' as const,
        category: category !== 'all' ? category : result.category,
        domain
      };
    }).filter(result => Boolean(result.domain));
    let results = mergeAndRankJupiterResults(q, [...internalResults, ...enrichedExternal], 20);
    if (category === 'videos') {
      results = results
        .map(r => ({ ...r, kind: r.source === 'earth' ? r.kind : 'video' as const, category: 'videos' as const }))
        .sort((a, b) => {
          const aPlay = /youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|\.(mp4|webm|m4v|mov|ogv)(?:$|\?)/i.test(a.url) ? 1 : 0;
          const bPlay = /youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|instagram\.com|\.(mp4|webm|m4v|mov|ogv)(?:$|\?)/i.test(b.url) ? 1 : 0;
          return bPlay - aPlay;
        })
        .slice(0, 24);
    }
    cacheJupiterSearch(cacheKey, results);
    res.json({
      success: true,
      query: q,
      results,
      cached: false,
      sources: [...new Set(results.map(result => result.source))]
    });
  } catch (err) {
    res.status(502).json({ success: false, error: err instanceof Error ? err.message : 'JUPITER search failed.' });
  }
});

app.get('/api/jupiter/content/:kind/:id', (req, res) => {
  const kind = req.params.kind;
  if (kind !== 'article' && kind !== 'video' && kind !== 'book' && kind !== 'post') {
    return res.status(400).json({ success: false, error: 'Unsupported EARTH content type.' });
  }
  const content = getJupiterEarthContent(kind, req.params.id, store);
  if (!content) return res.status(404).json({ success: false, error: 'Content is unavailable in the public EARTH index.' });
  return res.json({ success: true, content });
});

// -------------------------------------------------------------
// 8. ADVERTISEMENTS & SPONSORS
// -------------------------------------------------------------
app.get('/api/ads', (req, res) => {
  res.json({ success: true, ads: store.ads });
});

app.post('/api/ads/:id/click', (req, res) => {
  const ad = store.ads.find(a => a.id === req.params.id);
  if (ad) ad.clicks += 1;
  res.json({ success: true });
});

// -------------------------------------------------------------
// 8b. KNOWLEDGE UNIVERSE (knowledge graph)
// -------------------------------------------------------------
app.get('/api/knowledge/search', (req, res) => {
  const { q, category } = req.query;
  let nodes = searchKnowledge(typeof q === 'string' ? q : '', 20);
  if (category && typeof category === 'string' && category !== 'all') {
    nodes = nodes.filter(n => n.type === category);
  }
  res.json({ success: true, query: q || '', nodes });
});

app.get('/api/knowledge/nodes', (req, res) => {
  const { category, country } = req.query;
  let nodes = getAllKnowledgeNodes();
  if (category && typeof category === 'string' && category !== 'all') {
    nodes = nodes.filter(n => n.type === category);
  }
  if (country && typeof country === 'string') {
    nodes = nodes.filter(n => n.countryCode?.toUpperCase() === country.toUpperCase());
  }
  res.json({ success: true, nodes });
});

app.get('/api/knowledge/nodes/:id', (req, res) => {
  const node = getKnowledgeNode(req.params.id);
  if (!node) return res.status(404).json({ success: false, error: 'Knowledge node not found' });

  const related = getRelatedNodes(node.id);
  const relatedBooks = (node.bookIds || [])
    .map(bookId => store.books.find(b => b.id === bookId))
    .filter((b): b is import('./src/types/index.ts').Book => Boolean(b));

  res.json({ success: true, node, related, relatedBooks });
});

// -------------------------------------------------------------
// 8b2. ISLAMIC DIGITAL LIBRARIES & ARABIC MANUSCRIPTS CRAWLER
// -------------------------------------------------------------
app.get('/api/learning/arabic/islamic-libraries', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const category = typeof req.query.category === 'string' ? (req.query.category as IslamicLibraryCategory) : undefined;
  const source = typeof req.query.source === 'string' ? (req.query.source as IslamicLibrarySource) : undefined;
  const limit = req.query.limit ? Math.min(50, Math.max(1, parseInt(String(req.query.limit), 10))) : 24;

  try {
    const data = await crawlIslamicLibraries(q, { category, source, limit });
    res.json({ success: true, ...data });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/learning/arabic/islamic-libraries/featured', (_req, res) => {
  const books = getFeaturedIslamicBooks();
  res.json({ success: true, books, total: books.length });
});

app.post('/api/learning/arabic/islamic-libraries/crawl', async (req, res) => {
  const query = typeof req.body?.query === 'string' ? req.body.query : 'grammar';
  const category = typeof req.body?.category === 'string' ? (req.body.category as IslamicLibraryCategory) : undefined;

  try {
    const result = await crawlIslamicLibraries(query, { category, limit: 30 });
    res.json({
      success: true,
      message: `成功抓取各大伊斯兰图书馆，共索引 ${result.count} 部经典典籍与手稿`,
      ...result
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// 8b3. ENGLISH LEARNING ENGINE (Dictionary, Phonetics & Corpus)
// -------------------------------------------------------------
app.get('/api/learning/english/lookup', async (req, res) => {
  const rawWord = typeof req.query.word === 'string' ? req.query.word.trim().toLowerCase() : '';
  const word = rawWord.replace(/[^a-z'-]/g, '');
  if (!word) {
    return res.status(400).json({ success: false, error: 'Valid English word is required' });
  }

  try {
    const auth = await lookupAuthoritativeDictionary(word);
    const meanings = auth.senses.map((s) => ({
      partOfSpeech: s.partOfSpeech,
      cefr: s.cefr,
      guideword: s.guideword,
      definitions: [
        {
          definition: s.definitionEn || s.definitionZh || '',
          definitionZh: s.definitionZh,
          example: s.examples[0]?.en,
          exampleZh: s.examples[0]?.zh,
        },
      ],
    }));

    return res.json({
      success: true,
      entry: {
        word: auth.word,
        phonetic: auth.usPhonetic || auth.ukPhonetic || auth.reading || undefined,
        ukPhonetic: auth.ukPhonetic,
        usPhonetic: auth.usPhonetic,
        audioUrl: auth.audioUrl || auth.usAudioUrl || auth.ukAudioUrl,
        ukAudioUrl: auth.ukAudioUrl,
        usAudioUrl: auth.usAudioUrl,
        cefrLevel: auth.cefrLevel,
        usageNote: auth.usageNote,
        collocations: auth.collocations,
        meanings,
        related: auth.synonyms.length > 0 ? auth.synonyms : auth.related,
        source: meanings.length > 0 ? 'live' : 'fallback',
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Dictionary lookup failed' });
  }
});

app.get('/api/learning/english/reading', async (req, res) => {
  const topic = typeof req.query.topic === 'string' ? req.query.topic.trim() : 'Astronomy';
  try {
    const wikiRes = await fetch(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`,
      {
        headers: { 'User-Agent': 'EarthOneLanguageEngine/1.0' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (wikiRes.ok) {
      const data = await wikiRes.json();
      if (data?.extract) {
        return res.json({
          success: true,
          article: {
            title: String(data.title || topic),
            description: String(data.description || 'Encyclopedia Corpus'),
            extract: String(data.extract),
            sourceUrl: data.content_urls?.desktop?.page || undefined,
          },
        });
      }
    }
    return res.json({ success: false, error: 'Article unavailable' });
  } catch {
    return res.json({ success: false, error: 'Reading corpus fetch timeout' });
  }
});

// -------------------------------------------------------------
// 8b2. LIVE LANGUAGE STUDIO (Quiz Pack, Situational Spoken Roleplay, Instant Rescue)
// -------------------------------------------------------------
app.get('/api/learning/language/catalog', (_req, res) => {
  res.json({
    success: true,
    languages: LANGUAGE_CATALOG,
    scenarios: ROLEPLAY_SCENARIOS,
  });
});

// 2026-12-01 Boss 定版：语言中心用户侧永不出现额度墙与内部报错原文。
// 凡额度/配额/密钥/限流/模型名类内部状态一律换成本路由的自然兜底文案。
const sanitizeCoachErrorMessage = (err: any, fallback: string): string => {
  const msg = String(err?.message || '').trim();
  if (!msg || msg.length > 60) return fallback;
  if (/额度|配额|quota|RESOURCE_EXHAUSTED|rate[- ]?limit|DEEPSEEK_API_KEY|API Key|429|gemini|deepseek|openrouter|ollama|http|fetch|ECONN|timeout/i.test(msg)) return fallback;
  return msg;
};

app.post('/api/learning/language/quiz-pack', async (req, res) => {
  try {
    const targetLang = normalizeStudyLang(req.body?.targetLang || req.body?.language || 'en');
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 120) : '';
    const count = Math.max(4, Math.min(8, Number(req.body?.count) || 6));
    const pack = await generateLanguageQuizPack({ targetLang, level, topic, count });
    return res.json({ success: true, ...pack });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '题目这会儿没生成出来，你再点一次试试。'),
    });
  }
});

app.post('/api/learning/language/roleplay/start', async (req, res) => {
  try {
    const targetLang = normalizeStudyLang(req.body?.targetLang || req.body?.language || 'en');
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const scenarioId = typeof req.body?.scenarioId === 'string' ? req.body.scenarioId.trim() : undefined;
    const customScenario = typeof req.body?.customScenario === 'string' ? req.body.customScenario.trim().slice(0, 160) : undefined;
    const session = await startRoleplaySession({ targetLang, scenarioId, customScenario, level });
    return res.json({ success: true, session });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '实景对话这会儿没打开，你再点一次试试。'),
    });
  }
});

app.post('/api/learning/language/roleplay/turn', async (req, res) => {
  try {
    const targetLang = normalizeStudyLang(req.body?.targetLang || req.body?.language || 'en');
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const scenarioId = typeof req.body?.scenarioId === 'string' ? req.body.scenarioId.trim() : 'custom';
    const scenarioTitle = typeof req.body?.scenarioTitle === 'string' ? req.body.scenarioTitle.trim() : '实景口语对话';
    const npcRole = typeof req.body?.npcRole === 'string' ? req.body.npcRole.trim() : 'Native Speaker';
    const userMessage = typeof req.body?.userMessage === 'string' ? req.body.userMessage.trim() : '';
    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const missions = Array.isArray(req.body?.missions) ? req.body.missions : [];
    if (!userMessage) {
      return res.status(400).json({ success: false, error: '请先输入或说出你的回复内容。' });
    }
    const turn = await continueRoleplayTurn({
      targetLang,
      scenarioId,
      scenarioTitle,
      npcRole,
      level,
      history,
      userMessage,
      missions,
    });
    return res.json({ success: true, turn });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '这句回复这会儿没生成出来，你再说一遍试试。'),
    });
  }
});

app.post('/api/learning/language/rescue', async (req, res) => {
  try {
    const targetLang = normalizeStudyLang(req.body?.targetLang || req.body?.language || 'en');
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const situation = typeof req.body?.situation === 'string' ? req.body.situation.trim().slice(0, 180) : undefined;
    const lastNpcLine = typeof req.body?.lastNpcLine === 'string' ? req.body.lastNpcLine.trim().slice(0, 400) : undefined;
    const userIntentZh = typeof req.body?.userIntentZh === 'string' ? req.body.userIntentZh.trim().slice(0, 300) : undefined;
    const rescue = await generateSpokenRescue({ targetLang, situation, lastNpcLine, userIntentZh, level });
    return res.json({ success: true, rescue });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '急救提示这会儿没生成出来，你再点一次试试。'),
    });
  }
});

app.post('/api/learning/arabic-live/analyze', async (req, res) => {
  try {
    const userText = typeof req.body?.userText === 'string' ? req.body.userText.trim().slice(0, 600) : '';
    if (!userText) {
      return res.status(400).json({ success: false, error: '请先说一句阿拉伯语或中文表达。' });
    }
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const correction = await analyzeArabicLiveUtterance({ userText, scenario, level });
    return res.json({ success: true, correction });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '纠错分析这会儿没出来，你再说一遍试试。'),
    });
  }
});

app.post('/api/learning/arabic-live/turn', async (req, res) => {
  try {
    const userText = typeof req.body?.userText === 'string' ? req.body.userText.trim().slice(0, 600) : '';
    if (!userText) {
      return res.status(400).json({ success: false, error: '请先说一句或输入一句阿拉伯语。' });
    }
    const level: StudyLevel =
      req.body?.level === 'beginner' || req.body?.level === 'advanced' ? req.body.level : 'intermediate';
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const history = Array.isArray(req.body?.history)
      ? req.body.history
          .slice(-8)
          .map((h: any) => ({
            role: h?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            text: String(h?.text || '').trim().slice(0, 400),
          }))
          .filter((h: any) => Boolean(h.text))
      : [];
    const turn = await runArabicLiveFallbackTurn({ userText, history, scenario, level });
    return res.json({ success: true, turn });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '这句回复这会儿没出来，你再说一遍试试。'),
    });
  }
});

const parseWorldLiveHistory = (raw: unknown): Array<{ role: 'user' | 'assistant'; text: string }> =>
  Array.isArray(raw)
    ? raw
        .slice(-8)
        .map((h: any) => ({
          role: h?.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          text: String(h?.text || '').trim().slice(0, 400),
        }))
        .filter((h) => Boolean(h.text))
    : [];

const parsePreviousSuggestions = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? raw
        // 取最近 12 条（2026-12-03 修复：旧写法 slice(0,6) 只留最旧 6 条，
        // 近期展示过的建议句不在去重名单里，导致同一句隔轮重复上屏）
        .slice(-12)
        .map((s: any) => String(s || '').trim().slice(0, 200))
        .filter(Boolean)
    : [];

const parseStudyLevel = (raw: unknown): StudyLevel =>
  raw === 'beginner' || raw === 'intermediate' || raw === 'advanced' ? raw : 'beginner';

app.post('/api/learning/world-live/coach', async (req, res) => {
  try {
    const tutorText = typeof req.body?.tutorText === 'string' ? req.body.tutorText.trim().slice(0, 800) : '';
    if (!tutorText) {
      return res.status(400).json({ success: false, error: 'tutorText is required' });
    }
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().slice(0, 12) : 'ar';
    const level = parseStudyLevel(req.body?.level);
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const lastUserText =
      typeof req.body?.lastUserText === 'string' ? req.body.lastUserText.trim().slice(0, 400) : undefined;
    const history = parseWorldLiveHistory(req.body?.history);
    const previousSuggestions = parsePreviousSuggestions(req.body?.previousSuggestions);
    const coach = await coachWorldTutorUtterance({
      tutorText,
      lastUserText,
      history,
      previousSuggestions,
      targetLang,
      scenario,
      level,
    });
    return res.json({ success: true, coach });
  } catch (err: any) {
    const isQuota = Boolean(err?.isQuotaExceeded || err?.statusCode === 429);
    return res.status(isQuota ? 429 : 500).json({
      success: false,
      isQuotaExceeded: isQuota,
      error: sanitizeCoachErrorMessage(err, '下一句提示这会儿没出来，点「换一批教我」马上就有。'),
    });
  }
});

app.post('/api/learning/world-live/fast-next', async (req, res) => {
  try {
    const tutorDraftText =
      typeof req.body?.tutorDraftText === 'string' ? req.body.tutorDraftText.trim().slice(0, 600) : '';
    const lastUserText =
      typeof req.body?.lastUserText === 'string' ? req.body.lastUserText.trim().slice(0, 400) : '';
    if (!tutorDraftText && !lastUserText) {
      return res.status(400).json({ success: false, error: 'tutorDraftText or lastUserText is required' });
    }
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().slice(0, 12) : 'ar';
    const level = parseStudyLevel(req.body?.level);
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const history = parseWorldLiveHistory(req.body?.history);
    const previousSuggestions = parsePreviousSuggestions(req.body?.previousSuggestions);
    const fast = await draftFastNextSuggestions({
      tutorDraftText,
      lastUserText,
      history,
      previousSuggestions,
      targetLang,
      scenario,
      level,
    });
    return res.json({ success: true, ...fast });
  } catch (err: any) {
    const isQuota = Boolean(err?.isQuotaExceeded || err?.statusCode === 429);
    return res.status(isQuota ? 429 : 500).json({
      success: false,
      isQuotaExceeded: isQuota,
      error: sanitizeCoachErrorMessage(err, '下一句提示这会儿没出来，马上就好。'),
    });
  }
});

// 即时下一句（2026-12-02 定版）：零 LLM 调用毫秒级返回缓存/内置精选句，
// 前端先上屏、fast-next 的 AI 句并行回来后无感替换，保证下一句先于 AI 回答出现。
app.post('/api/learning/world-live/fast-next-instant', async (req, res) => {
  try {
    const tutorDraftText =
      typeof req.body?.tutorDraftText === 'string' ? req.body.tutorDraftText.trim().slice(0, 600) : '';
    const lastUserText =
      typeof req.body?.lastUserText === 'string' ? req.body.lastUserText.trim().slice(0, 400) : '';
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().slice(0, 12) : 'ar';
    const level = parseStudyLevel(req.body?.level);
    const history = parseWorldLiveHistory(req.body?.history);
    const previousSuggestions = parsePreviousSuggestions(req.body?.previousSuggestions);
    const instant = draftInstantNextSuggestions({
      tutorDraftText,
      lastUserText,
      history,
      previousSuggestions,
      targetLang,
      level,
    });
    return res.json({ success: true, ...instant });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '下一句提示这会儿没出来，马上就好。'),
    });
  }
});

app.post('/api/learning/world-live/analyze', async (req, res) => {
  try {
    const userText = typeof req.body?.userText === 'string' ? req.body.userText.trim().slice(0, 600) : '';
    if (!userText) {
      return res.status(400).json({ success: false, error: '请先说一句目标语言或中文表达。' });
    }
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().slice(0, 12) : 'ar';
    const level = parseStudyLevel(req.body?.level);
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const history = parseWorldLiveHistory(req.body?.history);
    const previousSuggestions = parsePreviousSuggestions(req.body?.previousSuggestions);
    const correction = await analyzeWorldLiveUtterance({
      userText,
      history,
      previousSuggestions,
      targetLang,
      scenario,
      level,
    });
    return res.json({ success: true, correction });
  } catch (err: any) {
    const isQuota = Boolean(err?.isQuotaExceeded || err?.statusCode === 429);
    return res.status(isQuota ? 429 : 500).json({
      success: false,
      isQuotaExceeded: isQuota,
      error: sanitizeCoachErrorMessage(err, '纠错鼓励这会儿没出来，你再说一遍试试。'),
    });
  }
});

app.post('/api/learning/world-live/turn', async (req, res) => {
  try {
    const userText = typeof req.body?.userText === 'string' ? req.body.userText.trim().slice(0, 600) : '';
    if (!userText) {
      return res.status(400).json({ success: false, error: '请先说一句或输入一句对话内容。' });
    }
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().slice(0, 12) : 'ar';
    const level = parseStudyLevel(req.body?.level);
    const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.trim().slice(0, 120) : undefined;
    const history = parseWorldLiveHistory(req.body?.history);
    const previousSuggestions = parsePreviousSuggestions(req.body?.previousSuggestions);
    const turn = await runWorldLiveFallbackTurn({
      userText,
      targetLang,
      history,
      previousSuggestions,
      scenario,
      level,
    });
    return res.json({ success: true, turn });
  } catch (err: any) {
    const isQuota = Boolean(err?.isQuotaExceeded || err?.statusCode === 429);
    return res.status(isQuota ? 429 : 500).json({
      success: false,
      isQuotaExceeded: isQuota,
      error: sanitizeCoachErrorMessage(err, '这句回复这会儿没出来，你再说一遍试试。'),
    });
  }
});

// -------------------------------------------------------------
// 语言基础（2026-11-30 Boss 下达）：每种语言的基础课程目录 + AI 生成课
// （生成后落盘缓存复用；开关 ONE_LANGUAGE_BASICS 关时 404）
// -------------------------------------------------------------
app.get('/api/learning/basics/catalog', (req, res) => {
  if (!isOneAiSwitchOn('ONE_LANGUAGE_BASICS')) {
    return res.status(404).json({ success: false, error: 'disabled' });
  }
  const lang = typeof req.query?.lang === 'string' ? req.query.lang.trim().slice(0, 12) : 'ar';
  const catalog = getBasicsCatalog(lang);
  return res.json({ success: true, ...catalog });
});

app.post('/api/learning/basics/unit', async (req, res) => {
  try {
    if (!isOneAiSwitchOn('ONE_LANGUAGE_BASICS')) {
      return res.status(404).json({ success: false, error: 'disabled' });
    }
    const lang = typeof req.body?.lang === 'string' ? req.body.lang.trim().slice(0, 12) : 'ar';
    const unitId = typeof req.body?.unitId === 'string' ? req.body.unitId.trim().slice(0, 64) : '';
    const unit = unitId ? findBasicsUnit(lang, unitId) : null;
    if (!unit) {
      return res.status(400).json({ success: false, error: '课程不存在' });
    }
    if (unit.builtIn) {
      return res.json({ success: true, builtIn: true, unitId });
    }
    const content = await getBasicsUnit(lang, unitId);
    if (!content) {
      return res.status(503).json({
        success: false,
        error: '课程这会儿没生成出来，你再点一次试试。',
      });
    }
    return res.json({ success: true, unit: content });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '课程这会儿没生成出来，你再点一次试试。'),
    });
  }
});

// -------------------------------------------------------------
// 8b3. FREE-QUOTA RECOMPOSED AI IMAGE & DIALOGUE ILLUSTRATION POOL
// -------------------------------------------------------------
app.get('/api/ai/image-pool/status', (_req, res) => {
  // 2026-12-11 生图下线：图片池已停用，代码保留。
  res.status(410).json({ success: false, error: '本站已没有生图功能。' });
});

app.post('/api/ai/generate-image', async (req, res) => {
  // 2026-12-11 生图下线：不再生成图片，代码保留。
  return res.status(410).json({ success: false, error: '本站已没有生图功能。' });
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 600) : '';
    if (!prompt) {
      return res.status(400).json({ success: false, error: '请描述想生成的画面内容。' });
    }
    const aspectRatio: ImageAspectRatio =
      req.body?.aspectRatio === '1:1' ||
      req.body?.aspectRatio === '16:9' ||
      req.body?.aspectRatio === '4:3' ||
      req.body?.aspectRatio === '3:4'
        ? req.body.aspectRatio
        : '4:3';
    const mode: ImageGenMode = req.body?.mode === 'dialogue_scene' ? 'dialogue_scene' : 'standalone';
    const dialogueContext = typeof req.body?.dialogueContext === 'string' ? req.body.dialogueContext.slice(0, 800) : undefined;
    const style = typeof req.body?.style === 'string' ? req.body.style.slice(0, 80) : undefined;

    const image = await generateAiImage({ prompt, mode, dialogueContext, style, aspectRatio });
    return res.json({ success: true, image });
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      error: sanitizeCoachErrorMessage(err, '画这会儿没画出来，你再点一次试试。'),
    });
  }
});

// Auto-calibrate normalized 0..1 facial landmarks for any uploaded live portrait photo
app.post('/api/ai/avatar-landmarks', async (req, res) => {
  try {
    const rawB64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'image/jpeg';
    if (!rawB64 || rawB64.length > 3_200_000) {
      return res.status(400).json({ success: false, error: 'Invalid or oversized portrait image' });
    }
    if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) {
      return res.status(400).json({ success: false, error: 'Unsupported image MIME type' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ success: false, error: 'Vision landmark service unavailable' });
    }

    const clampCoord = (v: unknown, fallback: number, lo = 0.05, hi = 0.95) => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
      return Math.max(lo, Math.min(hi, n));
    };

    const prompt = [
      'Detect precise facial landmarks in this square portrait image in normalized 0.0 to 1.0 coordinates (x=0 left to 1 right, y=0 top to 1 bottom).',
      'Return ONLY valid JSON with these exact keys:',
      '{',
      '  "headCx": number, "headCy": number, "headRx": number, "headRy": number, "neckY": number,',
      '  "leftEye": { "cx": number, "cy": number, "rx": number, "ry": number },',
      '  "rightEye": { "cx": number, "cy": number, "rx": number, "ry": number },',
      '  "browY": number,',
      '  "leftCheek": { "cx": number, "cy": number, "r": number },',
      '  "rightCheek": { "cx": number, "cy": number, "r": number },',
      '  "mouth": { "cx": number, "cy": number, "rx": number, "ry": number },',
      '  "chinY": number,',
      '  "mouthStyle": "photo" | "human" | "mascot"',
      '}',
      'Notes: leftEye is viewer-left eye, rightEye is viewer-right eye. mouth.rx is half-width of lips (~0.06-0.10), mouth.ry is half-height of lips (~0.02-0.035). Use mouthStyle="photo" for real photographs of humans, "human" for illustrated human anime/chibi characters, "mascot" for cartoon animals/bears/pets.',
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { data: rawB64, mimeType } },
            { text: prompt },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    });

    const rawText = response.text || '';
    const parsed = JSON.parse(rawText);
    const mouthStyle: 'photo' | 'human' | 'mascot' =
      parsed.mouthStyle === 'human' || parsed.mouthStyle === 'mascot' ? parsed.mouthStyle : 'photo';

    const headCx = clampCoord(parsed.headCx, 0.50, 0.25, 0.75);
    const headCy = clampCoord(parsed.headCy, 0.45, 0.20, 0.72);
    const headRx = clampCoord(parsed.headRx, 0.27, 0.12, 0.44);
    const headRy = clampCoord(parsed.headRy, 0.29, 0.14, 0.44);
    const neckY = clampCoord(parsed.neckY, Math.min(0.88, headCy + headRy * 0.92), 0.35, 0.92);

    const leftEye = {
      cx: clampCoord(parsed.leftEye?.cx, headCx - 0.095, 0.15, 0.55),
      cy: clampCoord(parsed.leftEye?.cy, headCy - 0.045, 0.15, 0.65),
      rx: clampCoord(parsed.leftEye?.rx, 0.056, 0.025, 0.11),
      ry: clampCoord(parsed.leftEye?.ry, mouthStyle === 'photo' ? 0.025 : 0.05, 0.015, 0.09),
    };
    const rightEye = {
      cx: clampCoord(parsed.rightEye?.cx, headCx + 0.095, 0.45, 0.85),
      cy: clampCoord(parsed.rightEye?.cy, headCy - 0.045, 0.15, 0.65),
      rx: clampCoord(parsed.rightEye?.rx, 0.056, 0.025, 0.11),
      ry: clampCoord(parsed.rightEye?.ry, mouthStyle === 'photo' ? 0.025 : 0.05, 0.015, 0.09),
    };
    const browY = clampCoord(parsed.browY, Math.min(leftEye.cy, rightEye.cy) - 0.058, 0.10, 0.58);
    const mouth = {
      cx: clampCoord(parsed.mouth?.cx, headCx, 0.25, 0.75),
      cy: clampCoord(parsed.mouth?.cy, headCy + 0.14, 0.30, 0.82),
      rx: clampCoord(parsed.mouth?.rx, mouthStyle === 'photo' ? 0.082 : 0.048, 0.03, 0.14),
      ry: clampCoord(parsed.mouth?.ry, mouthStyle === 'photo' ? 0.028 : 0.028, 0.015, 0.065),
    };
    const chinY = clampCoord(parsed.chinY, Math.min(0.92, mouth.cy + 0.11), mouth.cy + 0.04, 0.94);

    const faceRig = {
      headCx,
      headCy,
      headRx,
      headRy,
      neckY,
      leftEye,
      rightEye,
      browY,
      leftCheek: {
        cx: clampCoord(parsed.leftCheek?.cx, leftEye.cx - 0.025, 0.14, 0.50),
        cy: clampCoord(parsed.leftCheek?.cy, (leftEye.cy + mouth.cy) * 0.56, 0.25, 0.75),
        r: clampCoord(parsed.leftCheek?.r, 0.068, 0.03, 0.11),
      },
      rightCheek: {
        cx: clampCoord(parsed.rightCheek?.cx, rightEye.cx + 0.025, 0.50, 0.86),
        cy: clampCoord(parsed.rightCheek?.cy, (rightEye.cy + mouth.cy) * 0.56, 0.25, 0.75),
        r: clampCoord(parsed.rightCheek?.r, 0.068, 0.03, 0.11),
      },
      mouth,
      chinY,
      mouthStyle,
      lipLineColor: mouthStyle === 'mascot' ? '#402c28' : '#8d4c4c',
      upperLipColor: mouthStyle === 'mascot' ? '#5c3c31' : '#cf7d7a',
      cavityColor: '#5c232b',
      tongueColor: '#cc6e78',
      blushColor: 'rgba(236, 114, 126, 0.28)',
    };

    // Auto-frame: if head is small in photo, gently zoom in toward headCy so circular avatar centers on face
    const frameScale = headRy < 0.22 ? 1.24 : 1.07;
    const frameOriginY = `${Math.round(clampCoord(headCy, 0.48, 0.12, 0.65) * 100)}%`;

    return res.json({ success: true, faceRig, frameScale, frameOriginY });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Landmark calibration failed',
    });
  }
});

// -------------------------------------------------------------
// 8c. GLOBAL UNIFIED SEARCH (across all modules)
// -------------------------------------------------------------
app.get('/api/search/global', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.status(400).json({ success: false, error: 'Search query required' });
  const viewer = getSessionUser(req);
  const lower = q.toLowerCase();

  const users = store.users.filter(u => {
    if (store.getAccountStatus(u) === 'deleted') return false;
    if (!store.canViewerSeeFixedUser(viewer?.id, u)) return false;
    if (viewer && u.id === viewer.id) {
      // keep self out of global people results like legacy behavior
    }
    const isFriend = viewer ? store.getFriendIds(viewer.id).includes(u.id) : false;
    const blockedEither = viewer ? store.isBlockedEither(viewer.id, u.id) : false;
    const priv = store.getPrivacySettings(u.id);
    if (!canViewProfileByPolicy(false, isFriend, blockedEither, priv)) return false;
    const byField = canSearchByField(q, { id: u.id, username: u.username, displayName: u.displayName }, priv) || String((u as any).earthId || '').toLowerCase().includes(lower);
    const labelMatch = String(u.location?.countryName || '').toLowerCase().includes(lower) || String(u.location?.cityName || '').toLowerCase().includes(lower);
    if (!byField && !labelMatch) return false;
    return true;
  }).map(u => {
    const view = viewer ? (store.getPublicProfileView(viewer.id, u.id) as any)?.user : null;
    return view || toPublicUser(u, { privacy: store.getPrivacySettings(u.id) });
  }).slice(0, 5);

  const posts = store.posts
    .filter(p => !store.isHiddenFromViewer(viewer?.id, p.userId) && p.content.toLowerCase().includes(lower))
    .slice(0, 5);

  const books = store.books
    .filter(b => b.title.toLowerCase().includes(lower) || b.author.toLowerCase().includes(lower))
    .slice(0, 5);

  const communities = store.communities
    .filter(c => c.name.toLowerCase().includes(lower) || c.description.toLowerCase().includes(lower))
    .slice(0, 5);

  const knowledge = searchKnowledge(q, 5);
  const discovery = discoveryDb.searchResources({ q, limit: 6 }).items;

  res.json({
    success: true,
    query: q,
    results: { users, posts, books, communities, knowledge, resources: discovery }
  });
});

// -------------------------------------------------------------
// 9. VITE SPA MIDDLEWARE / PRODUCTION STATIC SERVING
// -------------------------------------------------------------
async function startServer() {
  // 流锁启动清残留（2026-11-29 流锁泄漏修复）：锁只在内存里，新进程本为空，显式清一次兜底。
  resetStreamLocks();
  const httpServer = http.createServer(app);

  // ONE LIBRARY INTELLIGENCE：智能图书馆挂载（ONE_LIBRARY_INTEL 开关控制；
  // 关时只挂 404 兜底零行为变化，开时组装服务+注册 /api/library-intel/* 路由）。
  // 必须在 vite 中间件/SPA fallback 之前注册，否则会被开发中间件先拦截。
  let libraryIntelHandles: Awaited<ReturnType<typeof mountLibraryIntel>> | undefined;
  try {
    libraryIntelHandles = await mountLibraryIntel(app, {
      getSessionUser,
      verifyMutationOrigin,
      // 第 4 批：fileRef 文件上传打通（此前未注入恒 501）；解析器只认用户自己的文件区
      resolveFilePath: resolveLibraryFilePath,
    });
  } catch (err) {
    console.warn('[ONE Library Intelligence] 挂载失败（不影响主服务）:', err);
  }

  // 将现有个人书架的正文显式加入私有知识索引。只复制可见且确实在当前用户书架中的书，
  // 不修改原书、不触碰原始文件；所有索引均按当前 session user.id 写入 owner_id。
  app.post('/api/library-intel/sync-existing-book/:bookId', async (req, res) => {
    if (!libraryIntelHandles?.isEnabled || !libraryIntelHandles.db) {
      return res.status(404).json({ success: false, error: '图书智能索引当前未启用。' });
    }
    const user = requireSessionUser(req, res);
    if (!user) return;
    if (!verifyMutationOrigin(req, res)) return;

    const book = requireVisibleBook(req, res, String(req.params.bookId || ''));
    if (!book) return;
    const isSavedToCurrentShelf = store.getBookShelf(user.id).some((item) => item.bookId === book.id);
    if (!isSavedToCurrentShelf) {
      return res.status(404).json({ success: false, error: '这本书不在当前账号的个人书架中。' });
    }

    const sourceChapters = Array.isArray(book.chapters) ? book.chapters : [];
    const readableChapters = sourceChapters
      .map((chapter) => ({
        title: String(chapter.title || '').trim(),
        content: String(chapter.content || '').trim(),
      }))
      .filter((chapter) => chapter.content.length > 0);
    if (readableChapters.length === 0) {
      return res.status(422).json({
        success: false,
        code: 'NO_EXTRACTED_TEXT',
        error: '这本书目前没有可建立索引的正文。扫描 PDF 请先完成 OCR，外部书籍请先取得可用全文。',
      });
    }

    const text = readableChapters
      .map((chapter) => [chapter.title, chapter.content].filter(Boolean).join('\n'))
      .join('\n\n');
    const byteLength = Buffer.byteLength(text, 'utf8');
    if (byteLength > 64 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: '正文超过 64MB 索引上限，请拆分后再索引。' });
    }

    try {
      const { ingestDocument } = await import('./server/libraryIntel/ingest.ts');
      const result = await ingestDocument(libraryIntelHandles.db, {
        userId: user.id,
        title: book.title,
        author: book.author || undefined,
        source: 'one-library-shelf',
        visibility: 'private',
        fileName: 'one-library-shelf-book.txt',
        buffer: Buffer.from(text, 'utf8'),
      });
      return res.status(result.deduped ? 200 : 201).json({
        success: true,
        docId: result.docId,
        status: result.status,
        deduplicated: result.deduped,
        notice: result.deduped
          ? '这本书的知识索引已经存在，无需重复建立。'
          : '已为当前账号建立独立的全文检索索引；原书与书架数据保持不变。',
      });
    } catch (err) {
      console.error('[ONE Library Intelligence] Existing shelf indexing failed:', err);
      return res.status(422).json({
        success: false,
        error: err instanceof Error ? err.message.slice(0, 240) : '建立索引失败。',
      });
    }
  });

  // ONE LANGUAGE INTELLIGENCE：语言智能挂载（ONE_LANGUAGE_INTEL 开关控制；
  // 关时直接 return 不挂载任何路由零行为变化；必须在 vite 中间件/SPA fallback 之前）。
  try {
    await mountLanguageIntel(app, { getSessionUser, verifyMutationOrigin });
  } catch (err) {
    console.warn('[ONE Language Intelligence] 挂载失败（不影响主服务）:', err);
  }
  // ONE READING ENGINE：统一 AI 阅读核心挂载（ONE_READING_ENGINE 开关控制，默认开，Boss 2026-11-29 批准；
  // 关时只挂 status + 404 兜底零行为变化；必须在 vite 中间件/SPA fallback 之前）。
  try {
    await mountReadingEngine(app, { getSessionUser, verifyMutationOrigin });
  } catch (err) {
    console.warn('[ONE Reading Engine] 挂载失败（不影响主服务）:', err);
  }
  // ONE LEARNING LOOP：图书馆 ↔ 语言中心 ↔ AI 中心三方学习闭环 + 定时多套复习卷引擎
  try {
    mountLearningLoop(app, { getSessionUser, verifyMutationOrigin });
  } catch (err) {
    console.warn('[ONE Learning Loop] 挂载失败（不影响主服务）:', err);
  }
  // ONE MUSE STATE：AI 中心专属空间（Spaces）与多线程会话服务端 SQLite 持久化
  try {
    mountMuseState(app, { getSessionUser, verifyMutationOrigin });
  } catch (err) {
    console.warn('[ONE Muse State] 挂载失败（不影响主服务）:', err);
  }
  // ONE INTERPRETER：实时同声传译与双语档案系统
  try {
    mountInterpreterRoutes(app, {
      getSessionUser,
      verifyMutationOrigin,
      isBossUser,
      searchLocalBooks: (query: string, limit = 3) => {
        const q = String(query || "").trim().toLowerCase();
        if (!q) return [];
        const tokens = q.split(/[\s,，、·《》「」"'()（）]+/).filter((t) => t.length >= 2);
        const scored: Array<{ score: number; hit: any }> = [];
        for (const book of store.books || []) {
          const title = String(book.title || "");
          const author = String(book.author || "");
          const desc = String(book.description || "");
          const hay = `${title} ${author} ${desc}`.toLowerCase();
          let score = 0;
          if (hay.includes(q)) score += 10;
          for (const tok of tokens) {
            if (title.toLowerCase().includes(tok)) score += 4;
            else if (author.toLowerCase().includes(tok)) score += 3;
            else if (desc.toLowerCase().includes(tok)) score += 1;
          }
          let matchedChapter = "";
          let matchedExcerpt = desc.slice(0, 260);
          if (Array.isArray(book.chapters) && (score > 0 || tokens.length > 0)) {
            for (const ch of book.chapters.slice(0, 60)) {
              const chTitle = String(ch?.title || "");
              const chText = String(ch?.content || "");
              const chHay = `${chTitle} ${chText.slice(0, 2000)}`.toLowerCase();
              const hitTok = tokens.find((tok) => chHay.includes(tok));
              if (hitTok) {
                score += chTitle.toLowerCase().includes(hitTok) ? 4 : 2;
                matchedChapter = chTitle;
                const pos = chText.toLowerCase().indexOf(hitTok);
                if (pos >= 0) {
                  matchedExcerpt = chText.slice(Math.max(0, pos - 60), pos + 200).replace(/\s+/g, " ").trim();
                } else {
                  matchedExcerpt = chText.slice(0, 240).replace(/\s+/g, " ").trim();
                }
                break;
              }
            }
          }
          if (score >= 3) {
            scored.push({
              score,
              hit: {
                bookId: String(book.id || ""),
                title,
                author,
                category: String(book.category || ""),
                chapterTitle: matchedChapter || undefined,
                excerpt: matchedExcerpt || title,
              },
            });
          }
        }
        return scored
          .sort((a, b) => b.score - a.score)
          .slice(0, limit)
          .map((s) => s.hit);
      },
      searchWeb: async (query: string, limit = 3, lang = "zh") => {
        const safeLang = (
          ["ar", "en", "es", "fr", "ru", "zh"].includes(lang) ? lang : "zh"
        ) as "ar" | "en" | "es" | "fr" | "ru" | "zh";
        const hits = await searchWebProviders(query, limit, safeLang).catch(() => []);
        return (hits || []).slice(0, limit).map((h: any) => ({
          title: String(h?.title || ""),
          url: typeof h?.url === "string" ? h.url : undefined,
          snippet: String(h?.snippet || h?.description || ""),
          source: typeof h?.source === "string" ? h.source : undefined,
        }));
      },
    });
  } catch (err) {
    console.warn('[ONE Interpreter] 挂载失败（不影响主服务）:', err);
  }
  // ONE-ULI：自主语言智能内核（增量端点 /api/uli/*，不影响现有主翻译链路）
  try {
    mountOneUliRoutes(app, {
      getSessionUser,
      verifyMutationOrigin,
      isBossUser,
    });
  } catch (err) {
    console.warn('[ONE-ULI] 挂载失败（不影响主服务）:', err);
  }
  // 2026-12-13 游客临时档案 3 天清空：书架/生词/同传录音，每小时真删过期 guesttemp 数据。
  startGuestTempSweep([
    () => store.purgeExpiredGuestShelf(guestTempCutoffIso()),
    () => purgeExpiredGuestVocab(guestTempCutoffIso()),
    () => interpreterDb.purgeExpiredGuestTempSessions(guestTempCutoffIso()),
  ]);
  const wss = new WebSocketServer({ noServer: true });
  attachMessengerWs(wss as any);
  const aiLiveWss = new WebSocketServer({ noServer: true });
  attachAiLiveWs(aiLiveWss as any, (wsReq) => {
    const u = getAuthUser(wsReq as any) as any;
    return u ? { id: u.id, name: u.displayName || u.username, memberNumber: String(u.memberNumber || u.earthId || '') } : undefined;
  });
  const interpreterWss = new WebSocketServer({ noServer: true });
  attachInterpreterWs(
    interpreterWss as any,
    (wsReq) => {
      const u = getAuthUser(wsReq as any) as any;
      if (u) return { id: u.id, name: u.displayName || u.username, isBoss: isBossUser(u) };
      const fwd = (wsReq as any).headers?.['x-forwarded-for'];
      const fwdParts =
        typeof fwd === 'string'
          ? fwd.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      const ip = String(fwdParts[fwdParts.length - 1] || (wsReq as any).socket?.remoteAddress || '')
        .trim()
        .replace(/^::ffff:/i, '');
      try {
        const q = new URL((wsReq as any).url || '', 'http://localhost').searchParams;
        const tempId = guestTempUserIdFromRaw(q.get('guestId'));
        if (tempId) return { id: tempId, name: 'Guest', isBoss: false, guestIp: ip };
      } catch {}
      return { id: `guest:${ip}`, name: 'Guest', isBoss: false, guestIp: ip };
    },
    (token) => {
      const u = store.getUserByToken(token) as any;
      return u ? { id: u.id, name: u.displayName || u.username, isBoss: isBossUser(u) } : undefined;
    },
  );
  const interpreterCompanionWss = new WebSocketServer({ noServer: true });
  companionRoomHub.attachCompanionWs(interpreterCompanionWss as any);
  const aiCompanionWss = new WebSocketServer({ noServer: true });
  attachAiCompanionWs(aiCompanionWss as any);
  const jarvisDesktopWss = new WebSocketServer({
    noServer: true,
    maxPayload: 50 * 1024 * 1024,
    handleProtocols: (protocols) => (protocols.has('jarvis-relay.v1') ? 'jarvis-relay.v1' : false),
  });
  attachJarvisDesktopRelayWs(jarvisDesktopWss);
  try {
    const recovered = recoverOrphanedJarvisTasksOnBoot();
    if (recovered > 0) {
      console.log(`[jarvis-durable] Recovered ${recovered} interrupted task(s) to paused state with checkpoints intact.`);
    }
  } catch (err: any) {
    console.warn('[jarvis-durable] boot recovery warning:', String(err?.message || err));
  }

  httpServer.on('upgrade', (request, socket, head) => {
    const reqPath = (request.url || '').split('?')[0];
    if (reqPath === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqPath === '/ws/ai-live') {
      aiLiveWss.handleUpgrade(request, socket, head, (ws) => {
        aiLiveWss.emit('connection', ws, request);
      });
    } else if (reqPath === '/ws/jarvis-desktop') {
      jarvisDesktopWss.handleUpgrade(request, socket, head, (ws) => {
        jarvisDesktopWss.emit('connection', ws, request);
      });
    } else if (reqPath === '/ws/interpreter') {
      interpreterWss.handleUpgrade(request, socket, head, (ws) => {
        interpreterWss.emit('connection', ws, request);
      });
    } else if (reqPath === '/ws/interpreter-companion') {
      interpreterCompanionWss.handleUpgrade(request, socket, head, (ws) => {
        interpreterCompanionWss.emit('connection', ws, request);
      });
    } else if (reqPath === '/ws/ai-companion') {
      aiCompanionWss.handleUpgrade(request, socket, head, (ws) => {
        aiCompanionWss.emit('connection', ws, request);
      });
    }
  });

  // Serve pdfjs-dist v6 WASM decoders (JBIG2 / OpenJPEG / QCMS), CMaps, standard fonts & ICC profiles
  // so Archive.org scanned Arabic & multi-language PDFs decode crisply on iOS Safari, Android & Desktop.
  const pdfjsRoot = path.resolve(process.cwd(), 'node_modules/pdfjs-dist');
  for (const sub of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
    const dir = path.join(pdfjsRoot, sub);
    if (fs.existsSync(dir)) {
      app.use(
        `/pdfjs-assets/${sub}`,
        express.static(dir, {
          maxAge: '1d',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('.wasm')) {
              res.setHeader('Content-Type', 'application/wasm');
            }
          },
        })
      );
    }
  }

  const isProd = process.env.NODE_ENV === 'production' || process.env.EARTH_ONE_SERVE_DIST === 'true';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    // Force zero-cache on Service Worker, registerSW, manifest & HTML across browsers + Cloudflare CDN
    app.get(['/sw.js', '/registerSW.js', '/manifest.webmanifest'], (req, res, next) => {
      const target = path.join(distDir, req.path.replace(/^\//, ''));
      if (!fs.existsSync(target)) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
      res.setHeader('CDN-Cache-Control', 'no-store');
      res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.sendFile(target);
    });
    // 入口与 SW 永不缓存（保证每次都是新版）；带哈希的静态资源长缓存
    app.use(express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
          res.setHeader('CDN-Cache-Control', 'no-store');
          res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
        } else if (/\.(js|css|woff2?|png|jpg|jpeg|svg|ico)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    // SPA fallback for client routes (do not intercept API, websocket, or pdfjs asset paths)
    app.get(/^(?!\/api|\/ws|\/pdfjs-assets).*/, (req, res, next) => {
      if (req.method !== 'GET') return next();
      // 静态资源缺失必须 404，绝不能回首页 HTML：部署换哈希后旧客户端请求旧分块，
      // 回 HTML(200) 会被 SW 当 JS 缓存、分块永久加载失败（2026-12-01 AI 中心打不开根因）
      if (req.path.startsWith('/assets/') || /\.(?:js|css|woff2?|png|jpe?g|svg|ico|webp|wasm|map)$/i.test(req.path)) {
        return res.status(404).type('text/plain').send('Not Found');
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(indexPath);
      }
      return next();
    });
  } else {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
        forwardConsole: false,
      },
      appType: 'spa',
    });
    if (disableHmr) {
      // Serve a WebSocket-free /@vite/client shim when HMR is disabled so Vite 8
      // never opens broken HMR sockets or throws in ws.send() / forwardConsole.
      const noHmrViteClient = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
const { HTMLElement: BaseHTMLElement = class {} } = globalThis;
export class ErrorOverlay extends BaseHTMLElement {}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(noHmrViteClient);
      });
    }
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🌍 地球计划 Server listening on http://0.0.0.0:${PORT} (${isProd ? 'production/dist' : 'vite-dev'})`);

    // Defer heavy background seeding/harvesting slightly after bind so HTTP healthchecks
    // and first page requests respond immediately without event-loop starvation.
    const postBootTimer = setTimeout(() => {
      if (process.env.EARTH_ONE_SKIP_BOOK_HARVEST !== 'true' && !store.libraryClearVersion) {
        const runHarvest = async () => {
          try {
            const log = await runBookHarvest();
            console.log(log);
          } catch (err) {
            console.warn('[BookHarvest] harvest run failed (non-fatal):', err);
          }
        };

        void runHarvest();
        const harvestInterval = setInterval(runHarvest, 60 * 60 * 1000);
        harvestInterval.unref?.();
      }

      startResourceCrawler();

      // Pre-seed Islamic Digital Library classics into Discovery engine
      try {
        seedIslamicLibraryToDiscovery();
      } catch (err) {
        console.warn('[Discovery] seedIslamicLibraryToDiscovery failed (non-fatal):', err);
      }

      // Start AI Daily Library Curator daemon (50+ real-cover books/discipline & unique exhibitions rotated daily)
      try {
        startDailyLibraryCuratorDaemon(store);
      } catch (err) {
        console.warn('[LibraryCurator] daemon failed (non-fatal):', err);
      }

      // Start Discovery background maintenance daemon
      try {
        startDiscoveryScheduler();
    startWechatPublishScheduler({ getConfig: () => store.wechatPublishConfig(), getLastSlot: () => store.wechatPublishSettings.lastSlot, setLastSlot: (slot) => store.setWechatPublishSettings({ lastSlot: slot }), saveThumb: (id) => store.setWechatPublishSettings({ thumbMediaId: id }) });
      } catch (err) {
        console.warn('[Discovery] scheduler failed (non-fatal):', err);
      }
    }, 15_000);
    postBootTimer.unref?.();
  });

  // Automated ONE AI model discovery & real-probe activation daemon (15s after boot + every 12h)
  if (process.env.EARTH_ONE_SKIP_AI_DISCOVERY !== 'true') {
    const runAiDiscoveryAndActivation = async () => {
      try {
        const res = await autoActivateReadyEndpoints(undefined, 'system_boot');
        console.log(
          `[ONE AI] Auto-activation complete: probed=${res.probed}, activated=${res.activated}, alreadyApproved=${res.alreadyApproved}, skipped=${res.failed}`
        );
      } catch (err) {
        console.warn('[ONE AI] Auto-activation background error:', err);
      }
    };
    const startupTimer = setTimeout(() => {
      void runAiDiscoveryAndActivation();
    }, 15_000);
    startupTimer.unref?.();

    const aiDiscoveryInterval = setInterval(() => {
      void runAiDiscoveryAndActivation();
    }, 12 * 60 * 60 * 1000);
    aiDiscoveryInterval.unref?.();
  }

  // 同传翻译冷启动预热：启动后后台暖免费翻译路+Router 免费池，空闲保活；
  // 失败不影响主服务（模块内全部吞错只记日志）。
  try {
    startLiveTranslationWarmup();
  } catch (err) {
    console.warn('[live-warmup] 启动失败（不影响主服务）:', err);
  }

  // Periodic missed-call / stale-ringing cleanup sweep (every 30s)
  const callSweepInterval = setInterval(() => {
    try { runCallSweep(); } catch {}
  }, 30_000);
  callSweepInterval.unref?.();

  // ONE AUTONOMOUS INTELLIGENCE：后台任务引擎（ONE_AGENT_RUNTIME 开关关时为空转）
  // 图书馆研究任务（payload.libraryIntel==='research'）分发到研究管线，其余走默认执行器
  try {
    startAgentRuntime({
      executor: async (task, ctx) => {
        const payload = parseJsonSafe<Record<string, unknown>>(task.payload_json) ?? {};
        if (libraryIntelHandles?.researchExecutor && payload.libraryIntel === 'research') {
          return libraryIntelHandles.researchExecutor(task as any, ctx as any);
        }
        return defaultRuntimeExecutor(task, ctx);
      },
    });
  } catch (err) {
    console.warn('[ONE Agent Runtime] 启动失败（不影响主服务）:', err);
  }
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

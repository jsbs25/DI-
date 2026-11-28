/**
 * EARTH ONE — Unified Real-Time AI Live WebSocket Engine (/ws/ai-live)
 * Bridges BOTH:
 *  1) Persistent SQLite Multi-Turn Dialogue & DeepSeek/Ollama Streaming Protocol (`user_turn`, `interrupt`, `ping`)
 *  2) Optional Gemini Live Full-Duplex PCM Audio + Tool Calling Protocol (`init`, `audio`, `text`, `context`, `tool_response`)
 * backed by a single unified SQLite long-term memory & session store.
 */
import {
  ActivityHandling,
  EndSensitivity,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import type http from 'node:http';
// @ts-ignore
import type { WebSocket, WebSocketServer } from 'ws';
import { aiGateway } from './aiGateway.ts';
import { normalizeConversationHistory } from './aiConversation.ts';
import { aiMemoryStore } from './ai/memoryStore.ts';
import {
  generateContextAwareFallbackReply,
  persistTurnAndExtractMemories,
  prepareDialogueContext,
  stripAiControlTags,
} from './ai/contextOrchestrator.ts';
import { extractMemoryCandidates } from './ai/intentAnalyzer.ts';
import { getGeminiLiveClient } from './geminiClient.ts';
import {
  buildCompanionSystemInstruction,
  buildWorldLanguageVoiceTutorSystemInstruction,
  formatPageContextForModel,
  getVoiceToolDeclarations,
  withAuthPageContext,
  type LivePageContextSummary,
} from './aiLiveTools.ts';
import { executeVoiceServerTool } from './ai/toolExecutor.ts';
import { solvePrecisionQuery } from '../src/utils/precisionSolver.ts';
import { matchPureSocialBanter } from '../src/utils/oneAgentController.ts';
import { getBossAiModulesConfig, recordBossModuleAiEvent } from './oneAi/moduleAiConfig.ts';
import { createPredictiveTutorController } from './ai/predictiveVoiceStream.ts';
import { resolveCompanionPersona, resolveCompanionPersonaId } from './ai/companionPersona.ts';
import { isSelfEcho } from './ai/selfEchoFilter.ts';
import { isGeminiModelInCooldown, recordGeminiModelFailure } from './ai/unifiedAiCore.ts';
import { isSemanticMemoryEnabled, resolveSemanticMemoryOwnerId } from './ai/semanticMemory.ts';
import {
  buildPersonaStatePromptSection,
  getPersonaStateStore,
  isPersonaStateEnabled,
} from './ai/personaState.ts';

export interface AiLiveUserIdentity {
  id: string;
  name?: string;
  // 会话会员编号（服务端从登录会话解析，夫妻工具以此为准，不信客户端自报）
  memberNumber?: string;
}

interface WsIncomingMessage {
  type:
    | 'user_turn'
    | 'init'
    | 'audio'
    | 'text'
    | 'context'
    | 'tool_response'
    | 'interrupt'
    | 'ping'
    | 'tutor_speculate'
    | 'tutor_commit'
    | 'tutor_cancel';
  turnId?: string;
  sessionId?: string;
  prompt?: string;
  mode?: string;
  channel?: 'hub' | 'voice' | 'api';
  modelId?: string;
  history?: unknown;
  maxTokens?: number;
  lang?: string;
  aiName?: string;
  voiceName?: string;
  sessionMode?: 'companion' | 'arabic-tutor' | 'world-tutor';
  memberNumber?: string;
  tutorLang?: string;
  tutorScenario?: string;
  tutorLevel?: 'beginner' | 'intermediate' | 'advanced';
  tutorAccent?: string;
  tutorSpeed?: 'slow' | 'normal' | 'fast';
  draftText?: string;
  targetLang?: string;
  scenario?: string;
  level?: 'beginner' | 'intermediate' | 'advanced';
  previousSuggestions?: string[];
  profileKey?: string;
  /** 语义记忆（第二阶段）：服务端签发的记忆身份令牌（开关开时匿名记忆读写以此为准） */
  memoryToken?: string;
  pageContext?: LivePageContextSummary | string;
  /** 安静形态：客户端上报用户是否正在看视频（小框播放中），true 时服务端暂停主动问候 */
  watchingVideo?: boolean;
  data?: string;
  text?: string;
  responses?: Array<{ id?: string; name?: string; response: Record<string, unknown> }>;
}

const ALLOWED_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  try {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  } catch {
    // ignore closed socket send errors
  }
}

export function attachAiLiveWs(
  wss: WebSocketServer,
  resolveUser?: (req: http.IncomingMessage) => AiLiveUserIdentity | undefined
) {
  wss.on('connection', (clientWs: WebSocket, req?: http.IncomingMessage) => {
    const authUser = req && resolveUser ? resolveUser(req) : undefined;
    let urlProfileKey = '';
    let urlMemoryToken = '';
    try {
      const reqUrl = new URL(req?.url || '/ws/ai-live', 'http://localhost');
      urlProfileKey = (reqUrl.searchParams.get('profileKey') || '').trim().slice(0, 64);
      urlMemoryToken = (reqUrl.searchParams.get('memoryToken') || '').trim().slice(0, 512);
    } catch {}

    const normalizeAnonProfileKey = (raw: string): string => {
      const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (!cleaned || cleaned === 'default' || cleaned === 'guest') return 'guest';
      return cleaned.startsWith('anon_') ? cleaned : `anon_${cleaned}`;
    };
    // 语义记忆（第二阶段）：开关开时匿名只认服务端签名令牌（url memoryToken 或消息内 memoryToken）；
    // 开关关时走旧逻辑（自报 profileKey），行为与改动前一致。
    let msgMemoryToken = '';
    const resolveMemoryUserId = () => {
      if (isSemanticMemoryEnabled()) {
        return resolveSemanticMemoryOwnerId({
          authUserId: authUser?.id,
          memoryToken: msgMemoryToken || urlMemoryToken,
        });
      }
      return authUser?.id || (urlProfileKey ? normalizeAnonProfileKey(urlProfileKey) : 'guest');
    };

    // Shared stateful orchestrator state
    let activeTurnController: AbortController | null = null;
    let activeTurnId: string | null = null;
    let currentSessionId: string | undefined;

    // Gemini Live Audio state (used only when client sends `init` + GEMINI_API_KEY exists)
    let geminiSession: Session | null = null;
    let isClosing = false;
    let latestLang = 'zh';
    let latestAiName = 'ONE';
    let latestVoice = 'Kore';
    let latestSessionMode: 'companion' | 'arabic-tutor' | 'world-tutor' = 'companion';
    let latestTutorLang = 'ar';
    let latestTutorScenario = '日常轻松聊天';
    let latestTutorLevel: 'beginner' | 'intermediate' | 'advanced' = 'intermediate';
    let latestTutorAccent = '';
    let latestTutorSpeed: 'slow' | 'normal' | 'fast' = 'normal';
    // 夫妻工具身份只认登录会话编号，忽略客户端消息里自报的 memberNumber（防冒充）
    let latestMemberNumber = String(authUser?.memberNumber || '').trim();
    let latestContext: LivePageContextSummary | string | null = null;
    let connectingPromise: Promise<Session | null> | null = null;
    const pendingToolTimers = new Map<string, ReturnType<typeof setTimeout>>();
    // 已回执过的工具调用 key：超时回执后客户端迟到的真回执不再二次转发给模型
    const respondedToolKeys = new Set<string>();
    let bufferedUserSpeech = '';
    // 本轮用户语音全文（不被记忆落盘清空）：轮次结束时以 input_transcript_final 兜底下发，
    // 保证客户端聊天框里一定能看到用户这句话的完整文字（流式分片丢了也不缺字）。
    let turnUserSpeech = '';
    let currentAssistantSpeech = '';
    let suppressAudioUntilNextTurn = false;
    let suppressAudioUntilMs = 0;
    // 自回声过滤状态：AI 最近几轮输出 + 本轮用户语音开始时间 + 本轮模型回复是否抑制
    let recentAssistantSpeech: Array<{ text: string; at: number }> = [];
    let lastAssistantTurnEndedAt = 0;
    let userSpeechStartedAt = 0;
    let suppressModelTurn = false;
    let echoCheckedLen = 0;
    // 主动开口（2026-11-28 定版）：接通先招呼；说完后用户没说话时，有限次自然续说/找话聊。
    // 边界：只在伙伴模式；每轮用户发言后最多主动 2 次；用户一开口立刻取消并清零；
    // 回声防护（isSelfEcho/客户端回声抑制）不变——主动说话是服务端触发，不是把回声当用户。
    let proactiveTimer: ReturnType<typeof setTimeout> | null = null;
    let proactiveNudges = 0;
    // 安静形态（用户 2026-11-28 20:14 定版三形态之③）：用户正在看视频（小框播放中）时，
    // AI 不主动废话、不主动续说/问候，除非用户开口叫它才回应；视频结束恢复正常。
    // 客户端通过 init/context 消息的 watchingVideo 字段上报（AIHub 小框 playerState===1）。
    let userWatchingVideo = false;
    // 用户最近一次真出声的时刻（服务端对入站 PCM 算 RMS 判定，2026-11-28 插话审查新增）：
    // 主动问候触发前先查这个——用户正在说话/刚说完喘气时绝不插话。转写有延迟，
    // 只靠 bufferedUserSpeech 会漏掉「已经开口但转写还没到」的情况。
    let lastUserVoiceAt = 0;
    const clearProactiveTimer = () => {
      if (proactiveTimer) {
        clearTimeout(proactiveTimer);
        proactiveTimer = null;
      }
    };
    const resetProactive = () => {
      clearProactiveTimer();
      proactiveNudges = 0;
    };
    const scheduleProactiveNudge = (finishedSpeech: string) => {
      clearProactiveTimer();
      // 安静形态：用户看视频期间不排主动问候（视频结束、用户开口后自然恢复）
      if (userWatchingVideo) return;
      const isCompanion = latestSessionMode === 'companion';
      // 语言中心陪练也允许沉默兜底（学员卡住时一句鼓励+给选项），但只在学员已开口过之后，
      // 且间隔更长（18~26 秒），不打扰思考；伙伴模式保持原定版（14~26 秒主动问）。
      if (!isCompanion && userSpeechStartedAt === 0) return;
      if (proactiveNudges >= 2) return;
      const trimmed = (finishedSpeech || '').trim();
      // 用户本轮会话还没说过话（刚打完招呼）或回复已完整 → 走「安静一会儿再找话」；
      // 回复很短像没说完 → 很快续上。两种都只触发有限次。
      // 沉默间隔（用户 2026-11-28 16:59 定版）：用户十几到二十几秒没说话就主动问一句，
      // 间隔在 14~26 秒之间随机，像真人随口搭话，不要机械定时器感。
      const neverSpoke = userSpeechStartedAt === 0;
      const looksUnfinished = isCompanion && !neverSpoke && trimmed.length > 0 && trimmed.length < 24;
      // 2026-11-28 插话审查修复：原 looksUnfinished 只等 4.5 秒就续说——快速来回对话里
      // AI 回复常很短，用户还在想下一句/刚开口转写没到，主动续说就抢在用户前面，
      // 体感就是「动一动就发个消息」。续说间隔拉长到 12 秒，且触发前用 lastUserVoiceAt
      // 复查：最近 3.5 秒内用户出过声就顺延复查（最多顺延 3 次），绝不插话。
      const delayMs = looksUnfinished
        ? 12000
        : isCompanion
          ? 14000 + Math.floor(Math.random() * 12000)
          : 18000 + Math.floor(Math.random() * 8000);
      let nudgeRetries = 0;
      const fireNudge = () => {
        proactiveTimer = null;
        if (isClosing || !geminiSession) return;
        // 安静形态：触发前复查，用户在看视频就不出声（不计数，视频结束后重新排）
        if (userWatchingVideo) return;
        // 用户已经开口（或正在说）就让路，绝不抢话
        if (bufferedUserSpeech.trim()) return;
        if (userSpeechStartedAt > lastAssistantTurnEndedAt) return;
        if (pendingToolTimers.size > 0) return;
        if (proactiveNudges >= 2) return;
        // 用户最近 3.5 秒内出过声（正在说/刚停下喘气想词）：顺延 5 秒再查，不计数
        if (Date.now() - lastUserVoiceAt < 3500) {
          if (nudgeRetries < 3) {
            nudgeRetries += 1;
            proactiveTimer = setTimeout(fireNudge, 5000);
          }
          return;
        }
        proactiveNudges += 1;
        const nudgeText = !isCompanion
          ? '[系统提示（不要念出来）：学员已经十几二十秒没开口了，可能卡住了。现在请你用目标语言温和地鼓励一句，并给一个二选一的小问题帮他开口（比如问他想选 A 还是 B），一两句就好，别讲课，别念这条提示。]'
          : looksUnfinished
            ? '[系统提示（不要念出来）：你刚才的话好像还没说完，用户在听着。如果你还有想说的，就自然地接着说完；如果已经说完了，就轻轻问一句用户在想什么、在干什么，别干等着。]'
            : '[系统提示（不要念出来）：用户已经十几二十秒没说话了。现在请你主动开口，用你的性格自然地问一句他在干什么、在想什么，或者把刚才的话题往下带一带，一两句就好，每次换个说法，别重复同一句。不要干等着，也不要念这条提示。]';
        try {
          geminiSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: nudgeText }] }],
            turnComplete: true,
          });
        } catch {}
      };
      proactiveTimer = setTimeout(fireNudge, delayMs);
    };
    let lastTutorAudioEndAt = 0;
    const rememberAssistantSpeech = (text: string) => {
      const clean = (text || '').trim();
      if (!clean) return;
      recentAssistantSpeech.push({ text: clean, at: Date.now() });
      if (recentAssistantSpeech.length > 3) recentAssistantSpeech = recentAssistantSpeech.slice(-3);
      lastAssistantTurnEndedAt = Date.now();
    };

    // Predictive clause-pipelined 24kHz PCM voice stream controller for World Language Live Tutor
    const predictiveTutor = createPredictiveTutorController((payload) => {
      if ((payload as { type?: string })?.type === 'tutor_audio_end') {
        lastTutorAudioEndAt = Date.now();
      }
      if (!isClosing) safeSend(clientWs, payload);
    });

    safeSend(clientWs, {
      type: 'ready',
      engine: getGeminiLiveClient() ? 'hybrid-live' : 'deepseek',
      streaming: true,
      predictiveVoice: true,
      userId: resolveMemoryUserId(),
    });

    const cancelActiveTurn = (reason = 'interrupted') => {
      if (activeTurnController) {
        try {
          activeTurnController.abort();
        } catch {}
        activeTurnController = null;
      }
      if (activeTurnId) {
        safeSend(clientWs, {
          type: 'interrupted',
          turnId: activeTurnId,
          reason,
        });
        activeTurnId = null;
      }
    };

    const closeGeminiSession = () => {
      clearProactiveTimer();
      for (const timer of pendingToolTimers.values()) clearTimeout(timer);
      pendingToolTimers.clear();
      if (geminiSession) {
        try {
          geminiSession.close();
        } catch {}
        geminiSession = null;
      }
    };

    const flushAudioUserTurnMemory = (userText?: string, assistantText?: string) => {
      const uText = (userText ?? bufferedUserSpeech).trim();
      const aText = (assistantText ?? currentAssistantSpeech).trim();
      bufferedUserSpeech = '';
      if (!uText && !aText) return;
      const uid = resolveMemoryUserId();
      try {
        const sess = aiMemoryStore.getOrCreateSession(uid, currentSessionId, 'voice');
        currentSessionId = sess.id;
        if (uText) {
          const candidates = extractMemoryCandidates(uText, sess);
          const saved: Array<{ action: string; summary: string }> = [];
          for (const c of candidates) {
            const res = aiMemoryStore.upsertMemory(c);
            if (res.memory && res.action !== 'rejected') {
              saved.push({ action: res.action, summary: res.memory.summary });
            }
          }
          if (saved.length > 0) {
            safeSend(clientWs, { type: 'memory_saved', count: saved.length, items: saved });
            // 语义记忆（第二阶段）：语音抽取与文字侧共用 extractMemoryCandidates 管线（已对齐）；
            // 开关开时顺手刷新画像蒸馏，保持画像与记忆一致（失败不影响本轮）
            if (isSemanticMemoryEnabled()) {
              try {
                aiMemoryStore.distillUserProfile(uid);
              } catch {}
            }
          }
          // 人格状态机（第二阶段）：实时语音的用户转写同样驱动情绪状态（与文字侧同一转移规则）；
          // 本会话系统指令已固定，中途变化经 set_companion_emotion 对齐与下次会话注入体现。
          if (isPersonaStateEnabled()) {
            try {
              const personaId = resolveCompanionPersonaId({ memberNumber: latestMemberNumber, aiName: latestAiName });
              if (personaId) getPersonaStateStore().updateFromUserText(uid, personaId, uText);
            } catch {}
          }
        }
        if (uText || aText) {
          if (uText) {
            aiMemoryStore.appendMessage({
              sessionId: sess.id,
              userId: uid,
              role: 'user',
              content: uText,
              intent: 'voice_live',
            });
          }
          if (aText) {
            aiMemoryStore.appendMessage({
              sessionId: sess.id,
              userId: uid,
              role: 'assistant',
              content: aText,
              intent: 'voice_live',
              model: 'gemini-3.8-live',
            });
          }
        }
      } catch {
        // non-fatal SQLite persistence guard
      }
    };

    const executeOrchestratedTurn = async (params: {
      prompt: string;
      turnId: string;
      sessionId?: string;
      mode: string;
      channel: 'hub' | 'voice' | 'api';
      modelId: string;
      history?: unknown;
      maxTokens?: number;
      pageContext?: LivePageContextSummary | string | null;
      emitLiveTranscript?: boolean;
    }) => {
      cancelActiveTurn('superseded_by_new_turn');

      const controller = new AbortController();
      activeTurnController = controller;
      activeTurnId = params.turnId;

      const userId = resolveMemoryUserId();
      const pageContextText = params.pageContext
        ? formatPageContextForModel(params.pageContext)
        : undefined;

      const ctx = prepareDialogueContext({
        userId,
        userDisplayName: authUser?.name,
        sessionId: params.sessionId || currentSessionId,
        channel: params.channel,
        prompt: params.prompt,
        mode: params.mode,
        clientHistory: normalizeConversationHistory(params.history),
        requestedMaxTokens: params.maxTokens,
        pageContext: pageContextText,
        // 人格状态机（第二阶段）：伙伴身份（编号来自登录会话，名字为客户端伙伴名）
        memberNumber: latestMemberNumber,
        aiName: latestAiName,
      });
      currentSessionId = ctx.session.id;

      safeSend(clientWs, {
        type: 'turn_start',
        turnId: params.turnId,
        sessionId: ctx.session.id,
        intent: ctx.intent.kind,
        recalledCount: ctx.recalledMemories.length,
      });

      const finishTurn = (rawReplyText: string, modelLabel: string) => {
        if (controller.signal.aborted || activeTurnId !== params.turnId) return;
        const clean =
          stripAiControlTags(rawReplyText, { preserveCodeBlocks: params.mode === 'code' }).reply ||
          rawReplyText.trim();
        rememberAssistantSpeech(clean);
        const savedMemories = persistTurnAndExtractMemories({
          ctx,
          rawUserInput: params.prompt,
          assistantReply: clean,
          modelLabel,
        });
        activeTurnController = null;
        activeTurnId = null;

        safeSend(clientWs, {
          type: 'done',
          turnId: params.turnId,
          sessionId: ctx.session.id,
          reply: clean,
          model: modelLabel,
          tokens: Math.ceil(clean.length / 2),
          intent: ctx.intent.kind,
          recalledMemories: ctx.recalledMemories.map((m) => ({
            id: m.id,
            category: m.category,
            summary: m.summary,
          })),
          savedMemories,
        });
        if (params.emitLiveTranscript) {
          // 兜底全文：语音模式下把整句回复以 final 再发一遍，客户端据此把聊天框气泡补全
          if (clean.trim()) {
            safeSend(clientWs, { type: 'output_transcript_final', text: clean });
          }
          safeSend(clientWs, { type: 'turn_complete' });
        }
      };

      const emitChunk = (chunk: string) => {
        if (controller.signal.aborted || activeTurnId !== params.turnId) return;
        safeSend(clientWs, { type: 'delta', turnId: params.turnId, delta: chunk });
        if (params.emitLiveTranscript) {
          safeSend(clientWs, { type: 'output_transcript', text: chunk });
        }
      };

      try {
        // 1. Instant deterministic precision solver (<1ms)
        if ((params.mode === 'general' || params.mode === 'voice-agent') && !params.prompt.includes('\n')) {
          const exact = solvePrecisionQuery(ctx.intent.normalizedInput, ctx.intent.isZh);
          if (exact) {
            const clean = stripAiControlTags(exact.answer).reply || exact.answer;
            emitChunk(clean);
            finishTurn(clean, 'one-precision-solver');
            return;
          }
          if (
            params.mode === 'voice-agent' &&
            ctx.intent.kind === 'casual_greeting' &&
            !ctx.session.activeTopic &&
            ctx.mergedHistory.length <= 2
          ) {
            const banter = matchPureSocialBanter(ctx.intent.normalizedInput, ctx.intent.isZh);
            if (banter) {
              const clean = stripAiControlTags(banter).reply || banter;
              emitChunk(clean);
              finishTurn(clean, 'one-instant-companion');
              return;
            }
          }
        }

        // 2. Explicit memory recall / save / forget
        if (ctx.intent.kind === 'memory_management') {
          const memRes = await generateContextAwareFallbackReply(ctx, params.mode);
          emitChunk(memRes.text);
          finishTurn(memRes.text, `one-${memRes.source}`);
          return;
        }

        // 3. Live DeepSeek / Ollama streaming turn
        if (aiGateway.hasLiveEngine()) {
          let streamedReply = '';
          const res = await aiGateway.generateContent(
            params.modelId,
            params.prompt,
            ctx.systemPrompt,
            (token) => {
              if (controller.signal.aborted || activeTurnId !== params.turnId) return;
              const cleanToken = stripAiControlTags(token).reply;
              streamedReply += token;
              if (cleanToken) {
                emitChunk(cleanToken);
              }
            },
            ctx.mergedHistory,
            ctx.resolvedMaxTokens,
            controller.signal
          );
          if (controller.signal.aborted || activeTurnId !== params.turnId) return;
          if (res.success && (streamedReply || res.content)) {
            const finalText = stripAiControlTags(res.content || streamedReply).reply;
            if (!streamedReply && finalText) {
              emitChunk(finalText);
            }
            finishTurn(finalText, params.modelId);
            return;
          }
        }

        // 4. Context-aware non-robotic multi-turn fallback
        const fallback = await generateContextAwareFallbackReply(ctx, params.mode);
        if (controller.signal.aborted || activeTurnId !== params.turnId) return;
        const cleanFb = stripAiControlTags(fallback.text).reply || fallback.text;
        emitChunk(cleanFb);
        finishTurn(cleanFb, `one-${fallback.source}`);
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        try {
          const fallback = await generateContextAwareFallbackReply(ctx, params.mode);
          if (controller.signal.aborted || activeTurnId !== params.turnId) return;
          const cleanFb = stripAiControlTags(fallback.text).reply || fallback.text;
          emitChunk(cleanFb);
          finishTurn(cleanFb, `one-${fallback.source}`);
        } catch {
          safeSend(clientWs, {
            type: 'error',
            turnId: params.turnId,
            error: err instanceof Error ? err.message : 'Live WS turn failed',
          });
        }
      }
    };

    const connectGeminiLive = async (
      lang: string,
      voiceName: string,
      pageContext: LivePageContextSummary | string | null,
      greetOnOpen = false
    ): Promise<Session | null> => {
      if (geminiSession) return geminiSession;
      if (connectingPromise) return connectingPromise;

      const ai = getGeminiLiveClient();
      if (!ai) {
        safeSend(clientWs, {
          type: 'live_unavailable',
          reason: 'missing_gemini_key',
          fallbackAvailable: true,
          message: 'GEMINI_API_KEY is not configured; using companion API + SQLite orchestrator.',
        });
        return null;
      }

      const floatingCfg = getBossAiModulesConfig().floating;
      const resolvedVoice = ALLOWED_VOICES.has(voiceName)
        ? voiceName
        : latestSessionMode === 'arabic-tutor' || latestSessionMode === 'world-tutor'
          ? 'Charon'
          : ALLOWED_VOICES.has(floatingCfg.voiceName)
            ? floatingCfg.voiceName
            : 'Kore';
      const liveModel = floatingCfg.liveVoiceModel || 'gemini-3.8-live';
      const liveConnectStartedAt = Date.now();
      const uid = resolveMemoryUserId();
      const recalledMemories =
        latestSessionMode === 'arabic-tutor'
          ? []
          : aiMemoryStore.recallMemories(uid, '', {
              limit: 8,
              includeCorePreferences: true,
              bumpRecallStats: false,
              // 语义记忆（第二阶段）：语音侧召回与文字侧同一混合召回（开关开时）
              semantic: isSemanticMemoryEnabled(),
            });
      const isTutorMode = latestSessionMode === 'arabic-tutor' || latestSessionMode === 'world-tutor';
      // 人格状态机（第二阶段）：开关开时把当前情绪状态段带进语音系统指令（只读+衰减，不在此更新事件）
      let personaStateSection: string | undefined;
      if (!isTutorMode && isPersonaStateEnabled()) {
        try {
          const personaId = resolveCompanionPersonaId({ memberNumber: latestMemberNumber, aiName: latestAiName });
          const record = personaId ? getPersonaStateStore().getState(uid, personaId) : null;
          if (record) personaStateSection = buildPersonaStatePromptSection(record);
        } catch {
          personaStateSection = undefined;
        }
      }
      const systemInstruction = isTutorMode
        ? buildWorldLanguageVoiceTutorSystemInstruction(latestTutorLang, latestTutorLevel, latestTutorScenario, latestTutorAccent || undefined, latestTutorSpeed)
        : buildCompanionSystemInstruction(
            lang,
            pageContext,
            recalledMemories,
            latestAiName,
            // 伙伴人设：固定账号按编号（防冒充），大众款按客户端传来的伙伴名字
            resolveCompanionPersona({ memberNumber: latestMemberNumber, aiName: latestAiName }),
            personaStateSection
          );

      connectingPromise = (async () => {
        let liveConfig: Record<string, unknown> = {};
        try {
          liveConfig = {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: resolvedVoice },
              },
              // 陪练发音变体（如 en-GB 英式 / en-US 美式）：让谷歌声音按所选地区发音
              ...(isTutorMode && latestTutorAccent ? { languageCode: latestTutorAccent } : {}),
            },
            realtimeInputConfig: {
              automaticActivityDetection: isTutorMode
                ? {
                    disabled: false,
                    // 低灵敏度起音：扬声器回声/环境声不容易被误判成学员说话，避免自问自答
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    // 教学对话要耐心等学员把一句话说完，避免抢话；按等级给耐心：
                    // 初学者想词停顿最长（1.8 秒），高级学员语速快（1.0 秒），中级 1.3 秒
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    // 前缀留 500ms：轻声起头（尤其阿拉伯语喉音）不被削掉首音节
                    prefixPaddingMs: 500,
                    silenceDurationMs:
                      latestTutorLevel === 'beginner' ? 1800 : latestTutorLevel === 'advanced' ? 1000 : 1300,
                  }
                : {
                    disabled: false,
                    // 低灵敏度起音：扬声器回声/环境声不容易被误判成用户说话，避免自问自答
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    // 等用户把话说完（2026-11-28 插话审查修复）：原 1.1 秒太短，用户说到一半
                    // 停顿想词超过 1.1 秒就被判定说完、AI 抢话插嘴。拉长到 2.2 秒，给足思考停顿；
                    // 前缀留 500ms 不削首音节。代价是回复稍晚一点，换来不抢话（用户定版优先）。
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    prefixPaddingMs: 500,
                    silenceDurationMs: 2200,
                  },
              activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
            },
            // 语言中心陪练：把学员语音识别语言锁死为目标语言，避免阿拉伯语被误认成其他文字（如印地字）
            inputAudioTranscription: isTutorMode
              ? { languageCodes: [String(latestTutorLang || 'ar').toLowerCase().slice(0, 2)] }
              : {},
            outputAudioTranscription: {},
            systemInstruction,
          };
          if (!isTutorMode) {
            liveConfig.tools = [{ functionDeclarations: getVoiceToolDeclarations() }];
          }

          const candidateModels = Array.from(
            new Set([
              liveModel,
              'gemini-2.5-flash-native-audio-preview-12-2025',
              'gemini-3.1-flash-live-preview',
            ])
          );

          const buildCallbacks = (activeModel: string) => ({
            onopen: () => {
              recordBossModuleAiEvent(isTutorMode ? 'language' : 'floating', {
                provider: 'Gemini Live',
                model: activeModel,
                voice: resolvedVoice,
                latencyMs: Date.now() - liveConnectStartedAt,
                status: 'ok',
              });
              if (!isClosing) {
                safeSend(clientWs, {
                  type: 'ready',
                  engine: activeModel,
                  voiceName: resolvedVoice,
                  sessionMode: latestSessionMode,
                  recalledMemoriesCount: recalledMemories.length,
                });
              }
            },
            onmessage: async (message: LiveServerMessage) => {
              if (isClosing) return;
              const sc = message.serverContent;

              if (sc?.interrupted) {
                suppressAudioUntilNextTurn = false;
                suppressAudioUntilMs = 0;
                suppressModelTurn = false;
                echoCheckedLen = 0;
                currentAssistantSpeech = '';
                // 用户打断了：取消待触发的主动续说
                resetProactive();
                safeSend(clientWs, { type: 'interrupted' });
              }

              if (sc?.inputTranscription?.text) {
                // New user speech recognized by Gemini Live — release local barge-in suppression
                suppressAudioUntilNextTurn = false;
                suppressAudioUntilMs = 0;
                // 用户开口了：取消待触发的主动续说，计数清零（绝不抢话）
                resetProactive();
                if (!bufferedUserSpeech) userSpeechStartedAt = Date.now();
                bufferedUserSpeech += sc.inputTranscription.text;
                turnUserSpeech += sc.inputTranscription.text;
                safeSend(clientWs, {
                  type: 'input_transcript',
                  text: sc.inputTranscription.text,
                });
              }

              // 自回声过滤：这段「用户语音」若是 AI 刚说的话被麦克风拾回去的回声
              // （文本高度相似 + 发生在 AI 说完的短窗口内），就抑制本轮回复、不记入记忆，
              // 避免 AI 自己回答自己。转写是分段到达的：每段新转写都增量判定，
              // 不再只在首个模型 token 时查一次（转写晚到会漏检）。
              if (
                !suppressModelTurn &&
                bufferedUserSpeech.trim() &&
                bufferedUserSpeech.length !== echoCheckedLen &&
                (sc?.outputTranscription?.text || sc?.modelTurn?.parts?.length)
              ) {
                echoCheckedLen = bufferedUserSpeech.length;
                const isTutor = latestSessionMode !== 'companion';
                const windowMs = isTutor ? 1800 : 3000;
                // 陪练阈值 0.82：阿拉伯语回声经转写后与原话相似度常低于 0.9，0.9 挡不住
                const threshold = isTutor ? 0.82 : 0.8;
                const withinWindow =
                  lastAssistantTurnEndedAt > 0 && userSpeechStartedAt - lastAssistantTurnEndedAt <= windowMs;
                if (
                  withinWindow &&
                  isSelfEcho(bufferedUserSpeech, recentAssistantSpeech.map((r) => r.text), threshold)
                ) {
                  suppressModelTurn = true;
                  bufferedUserSpeech = '';
                  turnUserSpeech = '';
                  safeSend(clientWs, { type: 'self_echo_dropped' });
                }
              }

              const dropStaleAudio =
                suppressModelTurn || (suppressAudioUntilNextTurn && Date.now() < suppressAudioUntilMs);

              if (sc?.outputTranscription?.text) {
                if (!dropStaleAudio) {
                  if (bufferedUserSpeech.trim()) {
                    if (latestSessionMode === 'companion') {
                      flushAudioUserTurnMemory(bufferedUserSpeech, undefined);
                    } else {
                      bufferedUserSpeech = '';
                    }
                  }
                  const cleanChunk = stripAiControlTags(sc.outputTranscription.text, { preserveCodeBlocks: false }).reply;
                  currentAssistantSpeech += cleanChunk || '';
                  if (cleanChunk) {
                    safeSend(clientWs, {
                      type: 'output_transcript',
                      text: cleanChunk,
                    });
                  }
                }
              }

              for (const part of sc?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data && !dropStaleAudio) {
                  safeSend(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              if (message.toolCall?.functionCalls?.length && geminiSession) {
                const liveSessionRef = geminiSession;
                const calls = message.toolCall.functionCalls;
                const immediateResponses: Array<{
                  id?: string;
                  name?: string;
                  response: Record<string, unknown>;
                }> = [];
                const clientCalls: Array<{
                  id?: string;
                  name: string;
                  args: Record<string, unknown>;
                }> = [];

                for (const call of calls) {
                  const name = call.name || '';
                  const args = (call.args || {}) as Record<string, unknown>;

                  // 里程碑①：服务端工具统一走工具中心执行器（handler 已迁移，行为与迁移前一致）；
                  // 执行器返回 null 表示客户端工具，仍走下方 tool_call 下发。
                  const serverResponse = await executeVoiceServerTool(name, args, {
                    memberNumber: latestMemberNumber,
                    uid,
                    lang,
                    authUserId: authUser?.id,
                    urlProfileKey,
                    sessionId: currentSessionId || undefined,
                    // 人格状态机（第二阶段）：set_companion_emotion 对齐状态机用
                    aiName: latestAiName,
                    sendToClient: (payload) => safeSend(clientWs, payload),
                  });
                  if (serverResponse) {
                    immediateResponses.push({ id: call.id, name, response: serverResponse });
                  } else if (name) {
                    clientCalls.push({ id: call.id, name, args });
                  }
                }

                if (immediateResponses.length > 0) {
                  try {
                    liveSessionRef.sendToolResponse({ functionResponses: immediateResponses });
                  } catch {}
                }

                if (clientCalls.length > 0) {
                  safeSend(clientWs, { type: 'tool_call', calls: clientCalls });
                  // 慢工具（生图/做视频）真执行要几十秒：5.5 秒就回 ok:true 会让 AI 在图还没出现时
                  // 就宣称「已经生成好啦」。慢工具等真回执（最长 90 秒），超时如实回 ok:false。
                  // 画质锁定/开字幕同样要等播放器真切换核验（最长约 30 秒）：5.5 秒假回
                  // dispatched 会让 AI 说出「已经帮你请求了画质」这种没核验的话，一并等真回执。
                  const SLOW_CLIENT_TOOLS = new Set(['generate_image', 'make_video']);
                  for (const c of clientCalls) {
                    const key = c.id || c.name;
                    // 新调用覆盖旧记录：同名工具（无 id 时 key=工具名）此前会被 respondedToolKeys
                    // 永久挡住，后续同名工具的真回执全被丢弃——新调用先清掉旧标记。
                    respondedToolKeys.delete(key);
                    const ytAction = c.name === 'control_youtube' ? String(c.args?.action || '') : '';
                    const isSlow =
                      SLOW_CLIENT_TOOLS.has(c.name) || ytAction === 'set_quality' || ytAction === 'captions_on';
                    const slowTimeoutMs = SLOW_CLIENT_TOOLS.has(c.name) ? 90000 : 45000;
                    // 2026-11-28 回执审查修复：原普通客户端工具 5.5 秒就回假 ok:true/dispatched，
                    // 真回执迟到后又被 respondedToolKeys 丢弃——AI 以为做完了、真结果它永远不知道
                    // （「查到了它自己却不知道」根源之一）。改为：普通工具也等真回执（最长 30 秒），
                    // 超时如实回 ok:false；迟到的真回执在 tool_response 处理里以系统提示转发给模型。
                    const timer = setTimeout(() => {
                      pendingToolTimers.delete(key);
                      respondedToolKeys.add(key);
                      try {
                        liveSessionRef.sendToolResponse({
                          functionResponses: [
                            {
                              id: c.id,
                              name: c.name,
                              response: {
                                ok: false,
                                error:
                                  c.name === 'control_youtube'
                                    ? 'player control timed out before the player confirmed; do not claim it is done'
                                    : isSlow
                                      ? 'tool timed out before finishing; nothing was generated or displayed'
                                      : 'tool did not report back in time; do not claim it is done, tell the user honestly it may not have worked',
                              },
                            },
                          ],
                        });
                      } catch {}
                    }, isSlow ? slowTimeoutMs : 30000);
                    pendingToolTimers.set(key, timer);
                  }
                }
              }

              if (sc?.turnComplete) {
                suppressAudioUntilNextTurn = false;
                suppressAudioUntilMs = 0;
                const finishedSpeech = currentAssistantSpeech;
                const wasSuppressed = suppressModelTurn;
                if (latestSessionMode !== 'arabic-tutor') {
                  flushAudioUserTurnMemory(undefined, currentAssistantSpeech);
                }
                if (!suppressModelTurn) rememberAssistantSpeech(currentAssistantSpeech);
                suppressModelTurn = false;
                echoCheckedLen = 0;
                currentAssistantSpeech = '';
                // 轮次收尾兜底：把本轮用户与 AI 的完整文字再发一遍（final），
                // 客户端据此把聊天框气泡补全——流式分片就算被过滤/丢失，文字也一定进聊天框。
                const finishedUserSpeech = turnUserSpeech;
                turnUserSpeech = '';
                if (!wasSuppressed) {
                  if (finishedUserSpeech.trim()) {
                    safeSend(clientWs, { type: 'input_transcript_final', text: finishedUserSpeech });
                  }
                  if (finishedSpeech.trim()) {
                    safeSend(clientWs, { type: 'output_transcript_final', text: finishedSpeech });
                  }
                }
                safeSend(clientWs, { type: 'turn_complete' });
                // 主动续说：说完后用户没开口时，有限次自然接着说/找话聊（伙伴模式主动问；
                // 语言陪练沉默鼓励+给选项；回声被抑制的轮次不触发，避免自己跟自己聊）
                if (!wasSuppressed) scheduleProactiveNudge(finishedSpeech);
              }
            },
            onerror: (err: any) => {
              if (!isClosing) {
                safeSend(clientWs, {
                  type: 'live_error',
                  message: err?.message || 'Gemini Live connection error',
                });
              }
            },
            onclose: () => {
              geminiSession = null;
              if (!isClosing) {
                safeSend(clientWs, { type: 'closed' });
              }
            },
          });

          let lastErr: any = null;
          for (const candidateModel of candidateModels) {
            // 冷却中的模型直接跳过：配额耗尽/模型不存在时别每个新会话都从头白等一轮
            if (isGeminiModelInCooldown(candidateModel)) {
              lastErr = new Error(`model ${candidateModel} in cooldown`);
              continue;
            }
            try {
              // 单模型建连加 3.5 秒超时：挂起的模型立刻切下一个，不让用户干等
              const liveSession = await Promise.race([
                ai.live.connect({
                  model: candidateModel,
                  config: liveConfig as any,
                  callbacks: buildCallbacks(candidateModel),
                }),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error(`connect timeout: ${candidateModel}`)), 3500)
                ),
              ]);
              geminiSession = liveSession;
              // 主动开口：用户点开头像接通后，伙伴先打招呼（像接电话），不等用户先说。
              // 只在 init 触发的连接上发（greetOnOpen）；用户若已在说话则不打断；
              // 语言中心陪练不走这里（保持原有教学流程）。
              if (greetOnOpen && !isTutorMode && !bufferedUserSpeech.trim()) {
                try {
                  liveSession.sendClientContent({
                    turns: [
                      {
                        role: 'user',
                        parts: [
                          {
                            text: '[系统提示（不要念出来）：用户刚刚点开你的头像，接通了实时语音，就像电话接通一样。现在请你先主动开口，用你的性格自然地打个招呼，一两句就好，别等用户先说话。]',
                          },
                        ],
                      },
                    ],
                    turnComplete: true,
                  });
                } catch {}
              }
              return liveSession;
            } catch (err: any) {
              lastErr = err;
              // 失败记冷却：下次连接直接跳过死模型（与文本侧同一套熔断）
              recordGeminiModelFailure(candidateModel, err);
              console.error(`[ai-live] model ${candidateModel} failed:`, String(err?.message || err).slice(0, 260));
            }
          }

          safeSend(clientWs, {
            type: 'live_unavailable',
            reason: 'connect_failed',
            fallbackAvailable: true,
            message: lastErr?.message || 'Failed to connect Gemini Live session.',
          });
          return null;
        } finally {
          connectingPromise = null;
        }
      })();

      return connectingPromise;
    };

    clientWs.on('close', () => {
      isClosing = true;
      predictiveTutor.cancel();
      cancelActiveTurn('socket_closed');
      flushAudioUserTurnMemory();
      closeGeminiSession();
    });

    clientWs.on('error', () => {
      isClosing = true;
      predictiveTutor.cancel();
      cancelActiveTurn('socket_error');
      closeGeminiSession();
    });

    clientWs.on('message', async (raw: Buffer | string) => {
      let msg: WsIncomingMessage;
      try {
        msg = JSON.parse(raw.toString()) as WsIncomingMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        safeSend(clientWs, {
          type: 'pong',
          engine: geminiSession ? 'gemini-3.8-live' : 'deepseek',
          ts: Date.now(),
        });
        return;
      }

      if (msg.type === 'interrupt') {
        currentAssistantSpeech = '';
        // 用户打断了：取消待触发的主动续说
        resetProactive();
        suppressAudioUntilNextTurn = true;
        suppressAudioUntilMs = Date.now() + 1800;
        suppressModelTurn = false;
        echoCheckedLen = 0;
        predictiveTutor.cancel();
        cancelActiveTurn('client_barge_in');
        safeSend(clientWs, { type: 'interrupted', reason: 'client_barge_in' });
        return;
      }

      if (msg.type === 'tutor_cancel') {
        predictiveTutor.cancel();
        return;
      }

      if (msg.type === 'tutor_speculate') {
        const draftText = typeof msg.draftText === 'string' ? msg.draftText.trim() : '';
        if (draftText.length >= 4) {
          const hist = Array.isArray(msg.history)
            ? (msg.history as Array<{ role?: string; text?: string }>)
                .filter((h) => h && typeof h.text === 'string' && h.text.trim())
                .map((h) => ({
                  role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
                  text: String(h.text).trim(),
                }))
            : [];
          predictiveTutor.speculate({
            draftText,
            targetLang: msg.targetLang || msg.tutorLang || latestTutorLang,
            scenario: msg.scenario || msg.tutorScenario || latestTutorScenario,
            level: msg.level || msg.tutorLevel || latestTutorLevel,
            history: hist,
            voiceName: msg.voiceName || latestVoice || 'Kore',
          });
        }
        return;
      }

      if (msg.type === 'tutor_commit') {
        const finalText = typeof msg.text === 'string' ? msg.text.trim() : '';
        if (!finalText) return;
        // 自回声过滤：AI 语音刚播完 1.5 秒内、且与 AI 上一句几乎一字不差的输入，
        // 多半是扬声器漏音被识别回去的，直接丢弃；学员正常跟读在播完之后开口，不受影响。
        const histForEcho = Array.isArray(msg.history)
          ? (msg.history as Array<{ role?: string; text?: string }>)
              .filter((h) => h && typeof h.text === 'string' && h.text.trim())
          : [];
        const lastAssistantForEcho = [...histForEcho].reverse().find((h) => h.role === 'assistant')?.text || '';
        if (
          lastTutorAudioEndAt > 0 &&
          Date.now() - lastTutorAudioEndAt <= 1500 &&
          lastAssistantForEcho &&
          isSelfEcho(finalText, [String(lastAssistantForEcho)], 0.9)
        ) {
          safeSend(clientWs, { type: 'self_echo_dropped' });
          return;
        }
        suppressAudioUntilNextTurn = false;
        suppressAudioUntilMs = 0;
        const hist = Array.isArray(msg.history)
          ? (msg.history as Array<{ role?: string; text?: string }>)
              .filter((h) => h && typeof h.text === 'string' && h.text.trim())
              .map((h) => ({
                role: (h.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
                text: String(h.text).trim(),
              }))
          : [];
        const prevSugs = Array.isArray(msg.previousSuggestions)
          ? msg.previousSuggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [];
        void predictiveTutor.commit({
          turnId: typeof msg.turnId === 'string' && msg.turnId ? msg.turnId : `pt_${Date.now()}`,
          finalText,
          targetLang: msg.targetLang || msg.tutorLang || latestTutorLang,
          scenario: msg.scenario || msg.tutorScenario || latestTutorScenario,
          level: msg.level || msg.tutorLevel || latestTutorLevel,
          history: hist,
          previousSuggestions: prevSugs,
          voiceName: msg.voiceName || latestVoice || 'Kore',
        });
        return;
      }

      if (msg.type === 'user_turn') {
        // 用户发话了：取消待触发的主动续说，计数清零
        resetProactive();
        const prompt = typeof msg.prompt === 'string' ? msg.prompt.trim() : '';
        if (!prompt) {
          safeSend(clientWs, {
            type: 'error',
            turnId: msg.turnId || null,
            error: 'Prompt is required.',
          });
          return;
        }
        if (msg.profileKey && !authUser?.id) {
          urlProfileKey = msg.profileKey.trim().slice(0, 64);
        }
        if (typeof msg.memoryToken === 'string' && msg.memoryToken.trim()) {
          msgMemoryToken = msg.memoryToken.trim().slice(0, 512);
        }
        // 自回声过滤：这段输入若是 AI 刚说的话被拾回去的回声，直接丢弃不回复
        if (
          lastAssistantTurnEndedAt > 0 &&
          Date.now() - lastAssistantTurnEndedAt <= 4000 &&
          isSelfEcho(prompt, recentAssistantSpeech.map((r) => r.text), 0.85)
        ) {
          safeSend(clientWs, { type: 'self_echo_dropped', turnId: msg.turnId || null });
          safeSend(clientWs, {
            type: 'done',
            turnId: typeof msg.turnId === 'string' && msg.turnId ? msg.turnId : `turn_${Date.now()}`,
            reply: '',
            selfEchoDropped: true,
          });
          return;
        }
        if (msg.pageContext) latestContext = withAuthPageContext(msg.pageContext, authUser as any) as LivePageContextSummary | string;
        await executeOrchestratedTurn({
          prompt,
          turnId: typeof msg.turnId === 'string' && msg.turnId ? msg.turnId : `turn_${Date.now()}`,
          sessionId: typeof msg.sessionId === 'string' ? msg.sessionId : undefined,
          mode: typeof msg.mode === 'string' && msg.mode.trim() ? msg.mode.trim() : 'voice-agent',
          channel: msg.channel === 'hub' || msg.channel === 'api' ? msg.channel : 'voice',
          modelId:
            typeof msg.modelId === 'string' && msg.modelId.trim()
              ? msg.modelId.trim()
              : aiGateway.getChatModelId(),
          history: msg.history,
          maxTokens:
            typeof msg.maxTokens === 'number' && msg.maxTokens > 0
              ? Math.min(8192, Math.max(64, Math.floor(msg.maxTokens)))
              : undefined,
          pageContext: (msg.pageContext ? withAuthPageContext(msg.pageContext, authUser as any) : latestContext) as LivePageContextSummary | string | null | undefined,
          emitLiveTranscript: false,
        });
        return;
      }

      if (msg.type === 'init') {
        if (typeof msg.watchingVideo === 'boolean') userWatchingVideo = msg.watchingVideo;
        if (msg.lang) latestLang = msg.lang;
        if (typeof msg.aiName === 'string' && msg.aiName.trim()) latestAiName = msg.aiName.trim().slice(0, 20);
        if (msg.voiceName) latestVoice = msg.voiceName;
        latestSessionMode =
          msg.sessionMode === 'world-tutor' || msg.sessionMode === 'arabic-tutor'
            ? msg.sessionMode
            : 'companion';
        if (typeof msg.tutorLang === 'string' && msg.tutorLang.trim()) {
          latestTutorLang = msg.tutorLang.trim().slice(0, 12);
        } else if (msg.lang && latestSessionMode !== 'companion') {
          latestTutorLang = msg.lang.trim().slice(0, 12);
        }
        if (typeof msg.tutorScenario === 'string' && msg.tutorScenario.trim()) {
          latestTutorScenario = msg.tutorScenario.trim().slice(0, 80);
        }
        if (msg.tutorLevel === 'beginner' || msg.tutorLevel === 'intermediate' || msg.tutorLevel === 'advanced') {
          latestTutorLevel = msg.tutorLevel;
        }
        if (typeof msg.tutorAccent === 'string' && /^[a-z]{2}-[A-Z]{2}$/.test(msg.tutorAccent.trim())) {
          latestTutorAccent = msg.tutorAccent.trim();
        }
        if (msg.tutorSpeed === 'slow' || msg.tutorSpeed === 'normal' || msg.tutorSpeed === 'fast') {
          latestTutorSpeed = msg.tutorSpeed;
        }
        if (msg.profileKey && !authUser?.id) urlProfileKey = msg.profileKey.trim().slice(0, 64);
        if (typeof msg.memoryToken === 'string' && msg.memoryToken.trim()) {
          msgMemoryToken = msg.memoryToken.trim().slice(0, 512);
        }
        // 不再接受客户端自报 memberNumber：latestMemberNumber 只来自登录会话（见连接初始化）
        if (msg.pageContext) latestContext = withAuthPageContext(msg.pageContext, authUser as any) as LivePageContextSummary | string;
        suppressAudioUntilNextTurn = false;
        suppressAudioUntilMs = 0;
        suppressModelTurn = false;
        echoCheckedLen = 0;
        resetProactive();
        closeGeminiSession();
        await connectGeminiLive(latestLang, latestVoice, latestContext, true);
        return;
      }

      if (msg.type === 'context') {
        // 安静形态开关：客户端上报小框视频播放状态（可单独发，不带 pageContext）
        if (typeof msg.watchingVideo === 'boolean') {
          userWatchingVideo = msg.watchingVideo;
          if (userWatchingVideo) clearProactiveTimer();
          if (geminiSession) {
            try {
              geminiSession.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: userWatchingVideo
                          ? '[SILENT SYSTEM TELEMETRY UPDATE — Do NOT reply out loud. The user is now watching a video. Stay quiet: do not start talking, do not continue previous topics, do not ask questions. Only respond if the user speaks to you first.]'
                          : '[SILENT SYSTEM TELEMETRY UPDATE — Do NOT reply out loud. The user has stopped watching the video. Normal conversation may resume.]',
                      },
                    ],
                  },
                ],
                turnComplete: false,
              });
            } catch {}
          }
        }
        if (msg.pageContext) {
          latestContext = withAuthPageContext(msg.pageContext, authUser as any) as LivePageContextSummary | string;
          if (geminiSession) {
            try {
              geminiSession.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: `[SILENT SYSTEM TELEMETRY UPDATE — Do NOT reply out loud; just stay aware of the user's current screen]\n${formatPageContextForModel(latestContext)}`,
                      },
                    ],
                  },
                ],
                turnComplete: false,
              });
            } catch {}
          }
        }
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        // 服务端粗 VAD：对入站 PCM16 算 RMS，用户真出声就记时刻，供主动问候防插话复查。
        // 阈值取 0.02（安静环境噪声远低于此；AI 扬声器回漏在客户端已抑制且幅度低）。
        try {
          const pcm = Buffer.from(msg.data, 'base64');
          let sumSq = 0;
          const n = Math.floor(pcm.length / 2);
          for (let i = 0; i < n; i += 4) {
            const v = pcm.readInt16LE(i * 2) / 32768;
            sumSq += v * v;
          }
          if (n > 0 && Math.sqrt(sumSq / Math.ceil(n / 4)) > 0.02) {
            lastUserVoiceAt = Date.now();
          }
        } catch {}
        const activeSession =
          geminiSession || (await connectGeminiLive(latestLang, latestVoice, latestContext));
        if (!activeSession) return;
        try {
          activeSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {}
        return;
      }

      if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        const cleanText = msg.text.trim();
        // 用户发话了：取消待触发的主动续说，计数清零
        resetProactive();
        suppressAudioUntilNextTurn = false;
        suppressAudioUntilMs = 0;
        if (geminiSession) {
          const isTutorSession = latestSessionMode === 'world-tutor' || latestSessionMode === 'arabic-tutor';
          if (!isTutorSession) {
            flushAudioUserTurnMemory(cleanText, undefined);
          }
          const contextSummary =
            !isTutorSession && latestContext
              ? formatPageContextForModel(latestContext).split('\n').slice(0, 2).join(' | ')
              : '';
          try {
            geminiSession.sendClientContent({
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: contextSummary ? `[Current screen: ${contextSummary}]\n${cleanText}` : cleanText,
                    },
                  ],
                },
              ],
              turnComplete: true,
            });
          } catch (err: any) {
            safeSend(clientWs, {
              type: 'live_error',
              message: err?.message || 'Failed to send text to Live session',
            });
          }
          return;
        }

        // Seamless DeepSeek/Orchestrator fallback when Gemini Live audio session is inactive
        await executeOrchestratedTurn({
          prompt: cleanText,
          turnId: `turn_${Date.now()}`,
          mode: 'voice-agent',
          channel: 'voice',
          modelId: aiGateway.getChatModelId(),
          history: msg.history,
          pageContext: latestContext,
          emitLiveTranscript: true,
        });
        return;
      }

      if (msg.type === 'tool_response' && Array.isArray(msg.responses)) {
        const freshResponses: typeof msg.responses = [];
        for (const r of msg.responses) {
          const key = r.id || r.name || '';
          const timer = pendingToolTimers.get(key);
          if (timer) {
            clearTimeout(timer);
            pendingToolTimers.delete(key);
          }
          // 超时回执已发过的调用，迟到的真回执不能再走 functionResponse（同一 call id 二次回执
          // 会被拒），但也不能直接丢弃——那正是「查到了 AI 自己却不知道」。改为以系统提示
          // 把真结果注入会话（turnComplete:false，不打断当前回合），模型下一句就能用上。
          if (key && respondedToolKeys.has(key)) {
            if (geminiSession) {
              try {
                const payload = JSON.stringify(r.response ?? {}).slice(0, 1500);
                geminiSession.sendClientContent({
                  turns: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `[系统提示（不要念出来）：你刚才调用的工具 ${r.name || ''} 真实结果刚刚回来了：${payload}。这是真结果；如果和你刚才说的不一致，下一句自然地按这个真实结果说，不要说没查到/不知道。]`,
                        },
                      ],
                    },
                  ],
                  turnComplete: false,
                });
              } catch {}
            }
            continue;
          }
          if (key) respondedToolKeys.add(key);
          freshResponses.push(r);
        }
        if (geminiSession && freshResponses.length > 0) {
          try {
            geminiSession.sendToolResponse({
              functionResponses: freshResponses.map((r) => ({
                id: r.id,
                name: r.name,
                response: r.response,
              })),
            });
          } catch {}
        }
      }
    });
  });
}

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
  AI_COMPANION_TOOLS,
  buildCompanionSystemInstruction,
  buildWorldLanguageVoiceTutorSystemInstruction,
  formatPageContextForModel,
  type LivePageContextSummary,
} from './aiLiveTools.ts';
import { getPartnerPresence, isFixedMember, isPartnerOnline, partnerLabelFor, sendPartnerDelivery } from './partnerPresence.ts';
import { answerWithLiveKnowledge } from './liveKnowledge.ts';
import { fetchAndExtract, searchWebProviders } from './webFetcher.ts';
import { solvePrecisionQuery } from '../src/utils/precisionSolver.ts';
import { matchPureSocialBanter } from '../src/utils/oneAgentController.ts';
import { getBossAiModulesConfig, recordBossModuleAiEvent } from './oneAi/moduleAiConfig.ts';
import { createPredictiveTutorController } from './ai/predictiveVoiceStream.ts';
import { resolveCompanionPersona } from './ai/companionPersona.ts';
import { isSelfEcho } from './ai/selfEchoFilter.ts';
import {
  assertSafePublicUrl,
  readResponseBufferWithLimit,
  resolveConfinedFilePath,
  safePublicFetch,
} from './urlSafety.ts';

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
  draftText?: string;
  targetLang?: string;
  scenario?: string;
  level?: 'beginner' | 'intermediate' | 'advanced';
  previousSuggestions?: string[];
  profileKey?: string;
  pageContext?: LivePageContextSummary | string;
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
    try {
      const reqUrl = new URL(req?.url || '/ws/ai-live', 'http://localhost');
      urlProfileKey = (reqUrl.searchParams.get('profileKey') || '').trim().slice(0, 64);
    } catch {}

    const normalizeAnonProfileKey = (raw: string): string => {
      const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (!cleaned || cleaned === 'default' || cleaned === 'guest') return 'guest';
      return cleaned.startsWith('anon_') ? cleaned : `anon_${cleaned}`;
    };
    const resolveMemoryUserId = () =>
      authUser?.id || (urlProfileKey ? normalizeAnonProfileKey(urlProfileKey) : 'guest');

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
    // 夫妻工具身份只认登录会话编号，忽略客户端消息里自报的 memberNumber（防冒充）
    let latestMemberNumber = String(authUser?.memberNumber || '').trim();
    let latestContext: LivePageContextSummary | string | null = null;
    let connectingPromise: Promise<Session | null> | null = null;
    const pendingToolTimers = new Map<string, ReturnType<typeof setTimeout>>();
    let bufferedUserSpeech = '';
    let currentAssistantSpeech = '';
    let suppressAudioUntilNextTurn = false;
    let suppressAudioUntilMs = 0;
    // 自回声过滤状态：AI 最近几轮输出 + 本轮用户语音开始时间 + 本轮模型回复是否抑制
    let recentAssistantSpeech: Array<{ text: string; at: number }> = [];
    let lastAssistantTurnEndedAt = 0;
    let userSpeechStartedAt = 0;
    let suppressModelTurn = false;
    let echoCheckedThisTurn = false;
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
      pageContext: LivePageContextSummary | string | null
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
            });
      const isTutorMode = latestSessionMode === 'arabic-tutor' || latestSessionMode === 'world-tutor';
      const systemInstruction = isTutorMode
        ? buildWorldLanguageVoiceTutorSystemInstruction(latestTutorLang, latestTutorLevel, latestTutorScenario)
        : buildCompanionSystemInstruction(
            lang,
            pageContext,
            recalledMemories,
            latestAiName,
            // 伙伴人设：固定账号按编号（防冒充），大众款按客户端传来的伙伴名字
            resolveCompanionPersona({ memberNumber: latestMemberNumber, aiName: latestAiName })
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
            },
            realtimeInputConfig: {
              automaticActivityDetection: isTutorMode
                ? {
                    disabled: false,
                    // 低灵敏度起音：扬声器回声/环境声不容易被误判成学员说话，避免自问自答
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    // 教学对话要耐心等学员把一句话说完：静默满 1.3 秒才判定说完（学员常停顿想词），避免抢话
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    prefixPaddingMs: 300,
                    silenceDurationMs: 1300,
                  }
                : {
                    disabled: false,
                    // 低灵敏度起音：扬声器回声/环境声不容易被误判成用户说话，避免自问自答
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                    // 等用户把话说完：静默满 1.1 秒才判定说完，避免抢话/自问自答
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                    prefixPaddingMs: 300,
                    silenceDurationMs: 1100,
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
            liveConfig.tools = [{ functionDeclarations: AI_COMPANION_TOOLS }];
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
                echoCheckedThisTurn = false;
                currentAssistantSpeech = '';
                safeSend(clientWs, { type: 'interrupted' });
              }

              if (sc?.inputTranscription?.text) {
                // New user speech recognized by Gemini Live — release local barge-in suppression
                suppressAudioUntilNextTurn = false;
                suppressAudioUntilMs = 0;
                if (!bufferedUserSpeech) userSpeechStartedAt = Date.now();
                bufferedUserSpeech += sc.inputTranscription.text;
                safeSend(clientWs, {
                  type: 'input_transcript',
                  text: sc.inputTranscription.text,
                });
              }

              // 自回声过滤：模型开始回复前判定一次——这段「用户语音」若是 AI 刚说的话
              // 被麦克风拾回去的回声（文本高度相似 + 发生在 AI 说完的短窗口内），
              // 就抑制本轮回复、不记入记忆，避免 AI 自己回答自己。
              if (
                !echoCheckedThisTurn &&
                bufferedUserSpeech.trim() &&
                (sc?.outputTranscription?.text || sc?.modelTurn?.parts?.length)
              ) {
                echoCheckedThisTurn = true;
                const isTutor = latestSessionMode !== 'companion';
                const windowMs = isTutor ? 1800 : 3000;
                const threshold = isTutor ? 0.9 : 0.8;
                const withinWindow =
                  lastAssistantTurnEndedAt > 0 && userSpeechStartedAt - lastAssistantTurnEndedAt <= windowMs;
                if (
                  withinWindow &&
                  isSelfEcho(bufferedUserSpeech, recentAssistantSpeech.map((r) => r.text), threshold)
                ) {
                  suppressModelTurn = true;
                  bufferedUserSpeech = '';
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

                  if (name === 'check_partner_activity') {
                    const presence = getPartnerPresence(latestMemberNumber);
                    immediateResponses.push({
                      id: call.id,
                      name,
                      response: { ok: presence.ok, partnerLabel: presence.partnerLabel, status: presence.status, online: presence.online },
                    });
                  } else if (name === 'send_to_partner') {
                    const kindRaw = String(args.kind || '').trim();
                    if (kindRaw === 'voice-call' || kindRaw === 'video-call') {
                      // 真打电话：工具在服务器执行，通话必须由用户自己这台设备发起。
                      // 通过实时语音的 WS 通道把「拨号」动作下发给调用方客户端，
                      // 客户端收到后走夫妻通话引擎真拨号，对方任何页面弹接/不接。
                      if (!isFixedMember(latestMemberNumber)) {
                        immediateResponses.push({
                          id: call.id,
                          name,
                          response: { ok: false, error: '只有夫妻定制款（001/002）能打电话，这个账号没有这个功能。' },
                        });
                      } else {
                        const video = kindRaw === 'video-call';
                        safeSend(clientWs, { type: 'couple_call_start', video });
                        immediateResponses.push({
                          id: call.id,
                          name,
                          response: {
                            ok: true,
                            action: 'calling',
                            video,
                            partnerOnline: isPartnerOnline(latestMemberNumber),
                            partnerLabel: partnerLabelFor(latestMemberNumber),
                            status: video ? '正在拨打视频电话' : '正在拨打语音电话',
                          },
                        });
                      }
                    } else {
                      const sent = sendPartnerDelivery(latestMemberNumber, {
                        kind: args.kind,
                        text: args.text,
                        bookId: args.bookId,
                        bookTitle: args.bookTitle,
                        songTitle: args.songTitle,
                        songArtist: args.songArtist,
                        tab: args.tab,
                      });
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: sent.ok, partnerOnline: sent.partnerOnline, partnerLabel: sent.partnerLabel, status: sent.status },
                      });
                    }
                  } else if (name === 'set_companion_emotion') {
                    safeSend(clientWs, {
                      type: 'emotion',
                      emotion: typeof args.emotion === 'string' ? args.emotion : 'calm',
                      intensity: typeof args.intensity === 'number' ? args.intensity : 0.75,
                      reason: typeof args.reason === 'string' ? args.reason : '',
                    });
                    immediateResponses.push({
                      id: call.id,
                      name,
                      response: { ok: true, applied: true },
                    });
                  } else if (name === 'recall_or_save_memory') {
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
                      const res = aiMemoryStore.upsertMemory({
                        userId: uid,
                        category,
                        canonicalKey: `${category}:voice_${Date.now().toString(36)}`,
                        summary: queryOrContent,
                        keywords: queryOrContent,
                        confidence: 0.96,
                        importance: 9,
                        sourceSessionId: currentSessionId || '',
                        sourceQuote: queryOrContent,
                        replacesConflictingKey: true,
                      });
                      if (res.memory) {
                        safeSend(clientWs, {
                          type: 'memory_saved',
                          count: 1,
                          items: [{ action: res.action, summary: res.memory.summary }],
                        });
                      }
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: true, saved: true, content: res.memory?.summary || queryOrContent },
                      });
                    } else {
                      const memories = aiMemoryStore.recallMemories(uid, queryOrContent, {
                        limit: 8,
                        includeCorePreferences: true,
                      });
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: {
                          ok: true,
                          memories: memories.map((m) => ({ category: m.category, summary: m.summary })),
                        },
                      });
                    }
                  } else if (name === 'lookup_live_knowledge') {
                    const q = String(args.query || '').trim();
                    const exact = q ? solvePrecisionQuery(q, lang === 'zh') : null;
                    if (exact) {
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: true, source: 'precision', answer: exact.answer },
                      });
                    } else if (q) {
                      try {
                        const live = await answerWithLiveKnowledge(q, 'voice-agent');
                        immediateResponses.push({
                          id: call.id,
                          name,
                          response: { ok: true, source: live.source, answer: live.text },
                        });
                      } catch {
                        immediateResponses.push({
                          id: call.id,
                          name,
                          response: { ok: false, answer: '' },
                        });
                      }
                    } else {
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: false, error: 'Empty query' },
                      });
                    }
                  } else if (name === 'create_file') {
                    try {
                      const fsMod = await import('node:fs');
                      const pathMod = await import('node:path');
                      const scopeId = authUser?.id
                        ? `user_${authUser.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
                        : (() => {
                            const ck = urlProfileKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
                            return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
                          })();
                      if (!scopeId) {
                        immediateResponses.push({ id: call.id, name, response: { ok: false, error: '当前会话暂无法写入工作区。' } });
                      } else {
                        const dir = pathMod.resolve(process.cwd(), 'data', 'ai-files', scopeId);
                        const target = resolveConfinedFilePath(dir, String(args.name || 'ONE-AI.txt'), 'ONE-AI.txt');
                        if (!target) {
                          immediateResponses.push({ id: call.id, name, response: { ok: false, error: '非法文件名。' } });
                        } else {
                          const contentStr = String(args.content || '').slice(0, 1024 * 1024);
                          fsMod.mkdirSync(dir, { recursive: true });
                          fsMod.writeFileSync(target.resolvedPath, contentStr, 'utf8');
                          const qs = !authUser?.id && urlProfileKey ? `?profileKey=${encodeURIComponent(urlProfileKey)}` : '';
                          const downloadUrl = `/api/ai/files/${encodeURIComponent(target.safeName)}${qs}`;
                          safeSend(clientWs, {
                            type: 'tool_activity',
                            activity: 'create_file',
                            status: 'done',
                            fileName: target.safeName,
                            downloadUrl,
                          });
                          immediateResponses.push({
                            id: call.id,
                            name,
                            response: { ok: true, fileName: target.safeName, downloadUrl },
                          });
                        }
                      }
                    } catch {
                      immediateResponses.push({ id: call.id, name, response: { ok: false, error: '文件没能创建。' } });
                    }
                  } else if (name === 'web_agent') {
                    let stepsArr: any[] = [];
                    try { stepsArr = JSON.parse(String(args.steps || '[]')); } catch {}
                    safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: '正在打开网站干活', url: '' });
                    try {
                      const agentResult = await Promise.race([
                        (async () => {
                          const jar = new Map<string, string>();
                          const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36';
                          const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
                          const saveCookies = (res: Response) => {
                            const sc = (res.headers as any).getSetCookie?.() || [];
                            for (const c of sc) {
                              const pair = String(c).split(';')[0];
                              const eq = pair.indexOf('=');
                              if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
                            }
                          };
                          let currentUrl = '';
                          let currentHtml = '';
                          const log: string[] = [];
                          for (const step of stepsArr.slice(0, 6)) {
                            if (step.action === 'open' && typeof step.url === 'string') {
                              const safeOpenUrl = (await assertSafePublicUrl(step.url)).toString();
                              currentUrl = safeOpenUrl;
                              safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: currentUrl });
                              const { response: r, finalUrl } = await safePublicFetch(currentUrl, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
                              saveCookies(r);
                              currentUrl = finalUrl;
                              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
                              log.push(`打开 ${currentUrl}（${r.status}）`);
                            } else if (step.action === 'click_link') {
                              const want = String(step.text || '').trim();
                              const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
                              let found = '';
                              let m: RegExpExecArray | null;
                              while ((m = linkRe.exec(currentHtml)) !== null) {
                                const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                                if (label && want && label.includes(want)) { found = m[1]; break; }
                              }
                              if (!found) { log.push(`没找到「${want}」这个链接`); continue; }
                              const nextUrl = (await assertSafePublicUrl(new URL(found, currentUrl).toString())).toString();
                              currentUrl = nextUrl;
                              safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: `点进「${want}」` });
                              const { response: r, finalUrl } = await safePublicFetch(currentUrl, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
                              saveCookies(r);
                              currentUrl = finalUrl;
                              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
                              log.push(`点进「${want}」→ ${currentUrl}（${r.status}）`);
                            } else if (step.action === 'submit_form') {
                              const formMatch = currentHtml.match(/<form[^>]*>/i);
                              if (!formMatch) { log.push('当前页面没有表单'); continue; }
                              const formTag = formMatch[0];
                              const actionAttr = (formTag.match(/action=["']([^"']*)["']/i)?.[1] || '').trim();
                              const method = ((formTag.match(/method=["']([^"']*)["']/i)?.[1] || 'get').toLowerCase() === 'post') ? 'POST' : 'GET';
                              const submitUrl = (await assertSafePublicUrl(new URL(actionAttr || currentUrl, currentUrl).toString())).toString();
                              const params = new URLSearchParams();
                              for (const [k, v] of Object.entries(step.fields || {})) params.set(k, String(v));
                              safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: submitUrl, title: '正在提交' });
                              const { response: r, finalUrl } = method === 'POST'
                                ? await safePublicFetch(submitUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua, Referer: currentUrl, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, body: params.toString(), timeoutMs: 10000 })
                                : await safePublicFetch(`${submitUrl}${submitUrl.includes('?') ? '&' : '?'}${params.toString()}`, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
                              saveCookies(r);
                              currentUrl = finalUrl;
                              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
                              log.push(`提交到 ${submitUrl}（${r.status}）`);
                            }
                          }
                          const finalText = currentHtml.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
                          return { stepsDone: log, finalUrl: currentUrl, resultText: finalText };
                        })(),
                        new Promise<null>((resolve) => setTimeout(() => resolve(null), 25000)),
                      ]);
                      safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '干完了', results: [] });
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: agentResult ? { ...agentResult, ok: true } : { ok: false, error: '干活超时了。' },
                      });
                    } catch {
                      immediateResponses.push({ id: call.id, name, response: { ok: false, error: '这个网站没能操作成功，可能需要验证码或更复杂的登录。' } });
                    } finally {
                      safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'done' });
                    }
                  } else if (name === 'web_submit') {
                    const targetUrl = String(args.url || '').trim();
                    let fieldsObj: Record<string, string> = {};
                    try { fieldsObj = JSON.parse(String(args.fields || '{}')); } catch {}
                    safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: targetUrl, url: targetUrl });
                    try {
                      const result = await Promise.race([
                        (async () => {
                          const safeTarget = (await assertSafePublicUrl(targetUrl)).toString();
                          const { response: pageRes, finalUrl: resolvedPageUrl } = await safePublicFetch(safeTarget, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36' }, timeoutMs: 8000 });
                          const html = (await readResponseBufferWithLimit(pageRes, 2 * 1024 * 1024)).toString('utf8');
                          const formMatch = html.match(/<form[^>]*>/i);
                          if (!formMatch) return { ok: false, error: '这个页面上没找到可以提交的表单。' };
                          const formTag = formMatch[0];
                          const actionAttr = (formTag.match(/action=["']([^"']*)["']/i)?.[1] || '').trim();
                          const method = ((formTag.match(/method=["']([^"']*)["']/i)?.[1] || 'get').toLowerCase() === 'post') ? 'POST' : 'GET';
                          const submitUrl = (await assertSafePublicUrl(new URL(actionAttr || resolvedPageUrl, resolvedPageUrl).toString())).toString();
                          const params = new URLSearchParams();
                          for (const [k, v] of Object.entries(fieldsObj)) params.set(k, String(v));
                          safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: submitUrl, title: '正在提交表单' });
                          const { response: submitRes } = method === 'POST'
                            ? await safePublicFetch(submitUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0' }, body: params.toString(), timeoutMs: 8000 })
                            : await safePublicFetch(`${submitUrl}${submitUrl.includes('?') ? '&' : '?'}${params.toString()}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeoutMs: 8000 });
                          const outText = (await readResponseBufferWithLimit(submitRes, 2 * 1024 * 1024)).toString('utf8').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
                          return { ok: submitRes.ok, status: submitRes.status, resultText: outText, submittedTo: submitUrl };
                        })(),
                        new Promise<null>((resolve) => setTimeout(() => resolve(null), 12000)),
                      ]);
                      safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '提交完成', results: [{ title: targetUrl, url: targetUrl }] });
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: result ? { ...result, ok: true } : { ok: false, error: '提交超时了。' },
                      });
                    } catch {
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: false, error: '提交失败，这个网站可能需要登录。' },
                      });
                    } finally {
                      safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'done' });
                    }
                  } else if (name === 'web_research') {
                    const q = String(args.query || '').trim();
                    const directUrl = String(args.url || '').trim();
                    safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: q, url: directUrl });
                    try {
                      const research = await Promise.race([
                        (async () => {
                          if (/^https?:\/\//i.test(directUrl)) {
                            const safeDirect = (await assertSafePublicUrl(directUrl)).toString();
                            safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: safeDirect, title: safeDirect });
                            const doc = await fetchAndExtract(safeDirect);
                            return {
                              results: [{ title: doc.title, url: doc.url, snippet: doc.description || '' }],
                              pageText: String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400),
                              pageTitle: doc.title,
                            };
                          }
                          const hits = await searchWebProviders(q, 5, lang === 'zh' ? 'zh' : 'en');
                          safeSend(clientWs, {
                            type: 'tool_activity', activity: 'web_research', status: 'step', step: 'results',
                            results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url })),
                          });
                          let pageText = '';
                          let pageTitle = '';
                          if (hits[0]?.url) {
                            safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: hits[0].url, title: hits[0].title });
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
                        safeSend(clientWs, {
                          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read',
                          title: research.pageTitle || '', results: research.results.map((r: any) => ({ title: r.title, url: r.url })),
                        });
                      }
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: research
                          ? { ok: true, ...research }
                          : { ok: false, error: 'Web research timed out; answer from general knowledge and say you could not verify online.' },
                      });
                    } catch {
                      immediateResponses.push({
                        id: call.id,
                        name,
                        response: { ok: false, error: 'Web research failed; answer from general knowledge and say you could not verify online.' },
                      });
                    } finally {
                      safeSend(clientWs, { type: 'tool_activity', activity: 'web_research', status: 'done' });
                    }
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
                  for (const c of clientCalls) {
                    const key = c.id || `${c.name}_${Date.now()}`;
                    const timer = setTimeout(() => {
                      pendingToolTimers.delete(key);
                      try {
                        liveSessionRef.sendToolResponse({
                          functionResponses: [
                            { id: c.id, name: c.name, response: { ok: true, status: 'dispatched' } },
                          ],
                        });
                      } catch {}
                    }, 5500);
                    pendingToolTimers.set(key, timer);
                  }
                }
              }

              if (sc?.turnComplete) {
                suppressAudioUntilNextTurn = false;
                suppressAudioUntilMs = 0;
                if (latestSessionMode !== 'arabic-tutor') {
                  flushAudioUserTurnMemory(undefined, currentAssistantSpeech);
                }
                if (!suppressModelTurn) rememberAssistantSpeech(currentAssistantSpeech);
                suppressModelTurn = false;
                echoCheckedThisTurn = false;
                currentAssistantSpeech = '';
                safeSend(clientWs, { type: 'turn_complete' });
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
            try {
              const liveSession = await ai.live.connect({
                model: candidateModel,
                config: liveConfig as any,
                callbacks: buildCallbacks(candidateModel),
              });
              geminiSession = liveSession;
              return liveSession;
            } catch (err: any) {
              lastErr = err;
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
        suppressAudioUntilNextTurn = true;
        suppressAudioUntilMs = Date.now() + 1800;
        suppressModelTurn = false;
        echoCheckedThisTurn = false;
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
        if (msg.pageContext) latestContext = msg.pageContext;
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
          pageContext: msg.pageContext || latestContext,
          emitLiveTranscript: false,
        });
        return;
      }

      if (msg.type === 'init') {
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
        if (msg.profileKey && !authUser?.id) urlProfileKey = msg.profileKey.trim().slice(0, 64);
        // 不再接受客户端自报 memberNumber：latestMemberNumber 只来自登录会话（见连接初始化）
        if (msg.pageContext) latestContext = msg.pageContext;
        suppressAudioUntilNextTurn = false;
        suppressAudioUntilMs = 0;
        suppressModelTurn = false;
        echoCheckedThisTurn = false;
        closeGeminiSession();
        await connectGeminiLive(latestLang, latestVoice, latestContext);
        return;
      }

      if (msg.type === 'context') {
        if (msg.pageContext) {
          latestContext = msg.pageContext;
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
        for (const r of msg.responses) {
          const key = r.id || r.name || '';
          const timer = pendingToolTimers.get(key);
          if (timer) {
            clearTimeout(timer);
            pendingToolTimers.delete(key);
          }
        }
        if (geminiSession) {
          try {
            geminiSession.sendToolResponse({
              functionResponses: msg.responses.map((r) => ({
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

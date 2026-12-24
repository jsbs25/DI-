import type { Request, Response } from 'express';
import { aiGateway } from '../aiGateway.ts';
import { oneAiRouter } from '../oneAi/router.ts';
import { searchEarthIndex, type SearchableStore } from '../jupiterSearch.ts';
import { fetchAndExtract, searchWebProviders } from '../webFetcher.ts';
import { getSafeBrowserFetchUrl } from '../browserProxyEngine.ts';
import { filterConfidentialityLeak } from './confidentialityLock.ts';
import {
  analyzeAndDecomposeTurn,
  buildConverterSystemInstruction,
  createOneAiOutputConverter,
  getSharedGeminiClient,
  isNodeHealthy,
  markNodeFailure,
  markNodeSuccess,
  refineResearchOutputIfNeeded,
} from './engineConverter.ts';
import { filterIdentityLeak } from './identityLock.ts';
import { generateHubImage } from './imageEngine.ts';
import { aiMemoryStore, type AIMemoryRecord, type MemoryCategory } from './memoryStore.ts';
import {
  evaluateResponseQuality,
  prepareRefineryTurn,
  recordAndDistillRefineryRun,
  runElevationUpgradePass,
  type DiscoveredComputeNode,
} from './tokenRefinery.ts';
import {
  buildHubCacheKey,
  getCachedHubResponse,
  recordHubToolTelemetry,
  recordLaneResult,
  setCachedHubResponse,
} from './fastRouterCache.ts';
import { tryRunHeadlessTerminal } from './headlessTerminal.ts';
import { retrieveHybridRag } from './rag/retrieve.ts';
import {
  buildBudgetedHistory,
  buildTemporalAnchor,
  createThinkTagStreamParser,
  recallHubMemoriesHybrid,
} from './hubContext.ts';
import {
  executeHubTool,
  getGeminiHubToolDeclarations,
  getUnifiedHubToolSpecs,
  type HubToolExecutionContext,
} from './hubTools.ts';
import {
  extractSmartArtifacts,
  generateSmartFollowups,
  rerankAndDeduplicateSources,
  verifyAndRepairHubAnswer,
} from './hubVerifier.ts';
import {
  jarvisDesktopController,
  parseFastDesktopIntent,
} from '../desktopControl/visionComputerUseAgent.ts';
import { getMasterControlPlane } from '../controlPlane/masterControlPlane.ts';
import { buildPrincipal } from '../sovereignCore/securityGovernance.ts';

export type HubTaskMode = 'auto' | 'fast' | 'think' | 'research' | 'build' | 'writing';

export interface HubMediaAttachmentInput {
  kind: 'image' | 'video' | 'document';
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface HubStreamRequest {
  prompt: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  modelId?: string;
  mode?: HubTaskMode;
  webSearch?: 'auto' | 'always' | 'off';
  lang?: 'zh' | 'en';
  profileKey?: string;
  attachmentText?: string;
  mediaAttachments?: HubMediaAttachmentInput[];
  apiKey?: string;
  baseUrl?: string;
  customModel?: string;
}

export interface HubSourceItem {
  id: string;
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

export interface HubArtifactItem {
  id: string;
  title: string;
  kind: 'html' | 'svg' | 'code' | 'markdown';
  language: string;
  content: string;
}

function detectUrlsInPrompt(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  const valid: string[] = [];
  for (const raw of matches) {
    const safe = getSafeBrowserFetchUrl(raw);
    if (safe && !valid.includes(safe.toString())) {
      valid.push(safe.toString());
    }
  }
  return valid.slice(0, 4);
}

function toDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function sanitizeVisibleError(rawMsg: unknown, fallback: string): string {
  const text = String(rawMsg || '').trim();
  if (!text) return fallback;
  const scrubbed = filterIdentityLeak(filterConfidentialityLeak(text).text).text;
  if (/gemini|google|openai|anthropic|deepseek|openrouter|generativelanguage/i.test(scrubbed)) {
    return fallback;
  }
  return scrubbed;
}

function scrubThinkingDelta(chunk: string): string {
  if (!chunk) return '';
  const conf = filterConfidentialityLeak(chunk);
  if (conf.filtered) return '';
  return filterIdentityLeak(conf.text).text;
}

function isVolatileQuery(prompt: string): boolean {
  return /(今天|现在|实时|最新|刚刚|天气|气温|股价|汇率|金价|价格|新闻|头条|比分|几点|https?:\/\/|today|latest|live|weather|price|news|score|current time)/i.test(
    prompt,
  );
}

function persistDirectHubMemories(subjectKey: string, prompt: string): AIMemoryRecord[] {
  if (!subjectKey || subjectKey === 'guest') return [];
  const clean = prompt.trim();
  const candidates: Array<{ category: MemoryCategory; summary: string }> = [];

  const zhMatch = clean.match(/(?:请记住|记住|别忘了|记下来|以后都|以后请)\s*[:：]?\s*(.+)$/i);
  if (zhMatch && zhMatch[1] && zhMatch[1].trim().length >= 4) {
    candidates.push({ category: 'preference', summary: zhMatch[1].trim().slice(0, 160) });
  }
  const enMatch = clean.match(/(?:remember that|please remember|always use|i prefer)\s+(.+)$/i);
  if (enMatch && enMatch[1] && enMatch[1].trim().length >= 6) {
    candidates.push({ category: 'preference', summary: enMatch[1].trim().slice(0, 160) });
  }
  const projMatch = clean.match(/(?:我在做|我正在做|我的项目是|我们的项目是|i am building|working on)\s+([^。！？\n]{4,90})/i);
  if (projMatch && projMatch[1]) {
    candidates.push({ category: 'project', summary: `当前关注项目：${projMatch[1].trim()}` });
  }

  const saved: AIMemoryRecord[] = [];
  for (const c of candidates.slice(0, 2)) {
    const r = aiMemoryStore.upsertMemory({
      userId: subjectKey,
      category: c.category,
      summary: c.summary,
      keywords: c.summary,
      confidence: 0.95,
      importance: 8,
    });
    if (r.action !== 'rejected' && r.memory) {
      saved.push(r.memory);
    }
  }
  return saved;
}

function raceTimeout<T>(promise: Promise<T>, ms: number, label: string, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error('Aborted');
      e.name = 'AbortError';
      reject(e);
      return;
    }
    const timer = setTimeout(() => reject(new Error(label)), ms);
    const onAbort = () => {
      clearTimeout(timer);
      const e = new Error('Aborted');
      e.name = 'AbortError';
      reject(e);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function writeNdjson(res: Response, payload: Record<string, unknown>, signal?: AbortSignal) {
  if (!res.writableEnded && !signal?.aborted) {
    res.write(`${JSON.stringify(payload)}\n`);
  }
}

export async function handleAIHubStream(
  req: Request,
  res: Response,
  store: SearchableStore,
  ctx?: { subjectKey?: string }
): Promise<void> {
  const startedAt = Date.now();
  const body = (req.body || {}) as HubStreamRequest;
  const rawPrompt = String(body.prompt || '').trim();
  const isZh = body.lang !== 'en';
  const rawMode = String(body.mode || 'auto').toLowerCase();
  const mode: HubTaskMode =
    rawMode === 'fast' || rawMode === 'think' || rawMode === 'research' || rawMode === 'build' || rawMode === 'writing'
      ? (rawMode as HubTaskMode)
      : 'auto';
  const webSearchPref: 'auto' | 'always' | 'off' = body.webSearch || 'auto';
  const attachmentText = String(body.attachmentText || '').trim().slice(0, 24_000);
  const mediaAttachments = Array.isArray(body.mediaAttachments)
    ? body.mediaAttachments
        .filter(
          (m) =>
            m &&
            (m.kind === 'image' || m.kind === 'video' || m.kind === 'document') &&
            typeof m.mimeType === 'string' &&
            typeof m.dataBase64 === 'string' &&
            m.dataBase64.length > 0 &&
            m.dataBase64.length <= 28_000_000
        )
        .slice(0, 6)
    : [];
  const prompt =
    rawPrompt ||
    (mediaAttachments.length > 0 || attachmentText
      ? isZh
        ? '请仔细查看我上传的内容，并给出清晰有条理的分析与解答。'
        : 'Please carefully analyze the attached media/files and respond clearly.'
      : '');
  const rawHistory = Array.isArray(body.history)
    ? body.history.filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
    : [];

  if (!prompt) {
    res.status(400).json({ success: false, error: isZh ? '请输入问题或上传内容' : 'Prompt or attachment is required' });
    return;
  }

  // Full lifecycle client-abort propagation (zero zombie token burn on Stop).
  // CRITICAL Node 18+/24+ invariant: NEVER bind to `req.on('close')` because Express's
  // `express.json()` finishes consuming the request stream and fires `req` 'close' immediately
  // before response streaming starts! Use `res.on('close')` + `req.on('aborted')` instead.
  const turnAbort = new AbortController();
  const onClientClose = () => {
    if (!res.writableEnded) {
      turnAbort.abort();
    }
  };
  req.on('aborted', onClientClose);
  res.on('close', onClientClose);

  const subjectKey = ctx?.subjectKey || (body.profileKey ? `profile:${body.profileKey}` : 'guest');

  const rawReqApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const hasCustomKey =
    rawReqApiKey.length >= 12 && !/^(x+|test|demo|none|null|undefined|my_|your_|placeholder)/i.test(rawReqApiKey);
  if (hasCustomKey) {
    aiGateway.registerCustomProvider(rawReqApiKey, body.baseUrl, body.customModel);
  }

  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.flushHeaders();

  const emit = (payload: Record<string, unknown>) => writeNdjson(res, payload, turnAbort.signal);

  try {
    // Hybrid semantic + lexical memory recall with cache-invalidation fingerprint
    const { memories: recalledMemories, memoryFingerprint } = recallHubMemoriesHybrid(subjectKey, prompt, 6);

    if (recalledMemories.length > 0) {
      emit({
        type: 'recalled_memories',
        items: recalledMemories.map((m) => ({
          id: m.id,
          category: m.category,
          summary: m.summary,
        })),
      });
    }

    const hasAttachments = mediaAttachments.length > 0 || Boolean(attachmentText);

    // Direct Desktop Control Fast-Lane: WeChat alias messaging, contact alias remember, and single-instance pinned YouTube control
    if (!hasAttachments && subjectKey && subjectKey !== 'guest') {
      const fastDesktop = parseFastDesktopIntent(subjectKey, prompt);
      if (fastDesktop) {
        const run = await jarvisDesktopController.startRun({
          userId: subjectKey,
          goal: prompt,
          channel: 'auto',
          maxSteps: 6,
        });
        // Wait up to 14s for fast-path or zero-config visual WeChat contact discovery
        const finalRun = await new Promise<typeof run>((resolve) => {
          const cur = jarvisDesktopController.getRun(run.runId, subjectKey) || run;
          if (['completed', 'failed', 'stopped', 'waiting_confirm', 'waiting_contact_pick'].includes(cur.status)) {
            resolve(cur);
            return;
          }
          const timer = setTimeout(() => {
            unsub();
            resolve(jarvisDesktopController.getRun(run.runId, subjectKey) || run);
          }, 14_000);
          const unsub = jarvisDesktopController.onRunUpdate(run.runId, (updated) => {
            if (['completed', 'failed', 'stopped', 'waiting_confirm', 'waiting_contact_pick'].includes(updated.status)) {
              clearTimeout(timer);
              unsub();
              resolve(updated);
            }
          });
        });
        emit({
          type: 'desktop_run',
          runId: finalRun.runId,
          status: finalRun.status,
          channel: finalRun.channel,
          pinnedAppKey: finalRun.pinnedAppKey || null,
          goal: finalRun.goal,
        });
        emit({
          type: 'plan',
          steps: [
            {
              id: 'desktop_exec',
              label:
                fastDesktop.kind === 'wechat_send'
                  ? fastDesktop.aliasMatched
                    ? `微信直发 · ${fastDesktop.resolvedContact}`
                    : `微信看屏找人 · ${fastDesktop.rawContact}`
                  : fastDesktop.kind === 'youtube_pinned'
                    ? '固定 YouTube 窗口内执行'
                    : '已记住微信联系人',
              status: finalRun.status === 'failed' ? ('failed' as const) : ('done' as const),
              detail: `${Date.now() - startedAt}ms`,
            },
          ],
        });
        const replyText =
          finalRun.finalSummary ||
          (finalRun.status === 'waiting_contact_pick'
            ? '我在微信屏幕上看到了几位可能的联系人，已在右侧「电脑接管控制台」亮出，轻点一次对应的人名，我立刻发出去并永久记住。'
            : finalRun.status === 'completed'
              ? '已完成电脑操控指令。'
              : '已为你启动实时看屏操控，你可以在右侧「电脑接管控制台」查看实时画面与执行进度。');
        emit({ type: 'delta', text: replyText });
        emit({
          type: 'done',
          latencyMs: Date.now() - startedAt,
          answer: replyText,
          sources: [],
          artifacts: [],
        });
        res.end();
        return;
      }

      // Direct Control Plane Fast-Lane: Natural-language autonomous multi-agent team creation
      const wantsAutoTeam =
        /(?:帮我|请)?(?:建立|组建|创建|打造|成立)(?:一个|一支|一套)?[^\n]{2,48}(?:团队|智能体团队|研究团队|专班|小组)/.test(prompt) &&
        !/(?:怎么|如何|为什么|什么是|解释)/.test(prompt);
      if (wantsAutoTeam) {
        try {
          const cp = getMasterControlPlane();
          const principal = buildPrincipal({ userId: subjectKey });
          const team = await cp.createTeamAndNotify(principal, prompt);
          const members = team.members || [];
          const activeCount = members.filter((m) => m.status === 'active').length;
          emit({
            type: 'control_plane_team',
            teamId: team.teamId,
            name: team.name,
            memberCount: members.length,
            activeCount,
          });
          emit({
            type: 'plan',
            steps: [
              {
                id: 'team_factory_design',
                label: `智能体工厂自动建队 · ${team.name}`,
                status: 'done' as const,
                detail: `${activeCount}/${members.length} 成员通过沙盒上线`,
              },
            ],
          });
          const rosterLines = members
            .map(
              (m, idx) =>
                `${idx + 1}. **${m.name}**（${m.role}）— ${m.description}（沙盒评分 ${m.sandboxScore}/100，${m.status === 'active' ? '已上线' : '已隔离'}）`,
            )
            .join('\n');
          const replyText = [
            `已为你自动组建专属智能体团队 **「${team.name}」**，全部成员均已完成权限最小化与安全沙盒校验：`,
            '',
            rosterLines,
            '',
            '该团队已登记入 **ONE AI 总控中心** 并关联 8 层组织记忆与知识图谱。你可以点击顶部「总控中心」随时一键运行团队协作任务，或为它开启每日/定时的长期自主调度。',
          ].join('\n');
          emit({ type: 'delta', text: replyText });
          emit({
            type: 'done',
            latencyMs: Date.now() - startedAt,
            answer: replyText,
            sources: [],
            artifacts: [],
          });
          res.end();
          return;
        } catch {
          // Non-fatal: fall through to regular chat orchestration if anything fails
        }
      }
    }

    // Lane 0 & Lane 2: Invisible headless lightweight terminal + deterministic fast-path
    // Skip deterministic shortcut if user explicitly chose deep Think / Research / Build mode
    if (mode === 'auto' || mode === 'fast' || prompt.startsWith('/')) {
      const termResult = await tryRunHeadlessTerminal({
        prompt,
        store,
        isZh,
        hasAttachments,
      });
      if (termResult?.handled) {
        recordLaneResult(termResult.lane, termResult.latencyMs, true, termResult.latencyMs);
        emit({
          type: 'plan',
          steps: [
            {
              id: 'fast_exec',
              label: isZh ? '轻量化引擎直连执行' : 'Lightweight engine execution',
              status: 'done' as const,
              detail: `${termResult.latencyMs}ms`,
            },
          ],
        });
        if (termResult.sources && termResult.sources.length > 0) {
          emit({ type: 'sources', query: prompt, results: termResult.sources });
        }
        emit({ type: 'delta', text: termResult.markdown });
        emit({
          type: 'followups',
          items:
            termResult.followups ||
            generateSmartFollowups({
              prompt,
              answer: termResult.markdown,
              sources: termResult.sources || [],
              artifacts: [],
              lane: 'fast_chat',
              isZh,
            }),
        });
        emit({
          type: 'done',
          model: 'ONE AI',
          tokens: 0,
          durationMs: Date.now() - startedAt,
          ttftMs: termResult.latencyMs,
          mode,
        });
        res.end();
        return;
      }
    }

    // Lane 1: Memory-aware semantic LRU response cache for repeatable single-turn non-volatile prompts
    const isCacheablePrompt =
      !hasAttachments &&
      !hasCustomKey &&
      rawHistory.length === 0 &&
      prompt.length <= 240 &&
      mode !== 'build' &&
      mode !== 'think' &&
      !isVolatileQuery(prompt);

    const hubCacheKey = isCacheablePrompt
      ? buildHubCacheKey({
          subjectKey,
          prompt,
          mode,
          lang: isZh ? 'zh' : 'en',
          webSearch: webSearchPref,
          memoryFingerprint,
        })
      : '';

    if (hubCacheKey) {
      const cached = getCachedHubResponse(hubCacheKey);
      if (cached) {
        const elapsed = Math.max(1, Date.now() - startedAt);
        recordLaneResult('cache', elapsed, true, elapsed);
        if (cached.sources && cached.sources.length > 0) {
          emit({ type: 'sources', query: prompt, results: cached.sources });
        }
        if (cached.thinking) {
          emit({ type: 'thinking_delta', text: cached.thinking });
        }
        emit({ type: 'delta', text: cached.text });
        emit({
          type: 'followups',
          items:
            cached.followups ||
            generateSmartFollowups({
              prompt,
              answer: cached.text,
              sources: cached.sources || [],
              artifacts: [],
              lane: 'fast_chat',
              isZh,
            }),
        });
        emit({
          type: 'done',
          model: 'ONE AI',
          tokens: 0,
          durationMs: elapsed,
          ttftMs: elapsed,
          mode,
        });
        res.end();
        return;
      }
    }

    const directUrls = detectUrlsInPrompt(prompt);
    const plan = await analyzeAndDecomposeTurn({
      prompt,
      mode,
      webSearchPref,
      hasUrls: directUrls.length > 0,
      hasMedia: mediaAttachments.length > 0 || Boolean(attachmentText),
      isZh,
    });

    if (plan.intent === 'draw') {
      const drawSteps = [
        { id: 'intent', label: isZh ? '理解画面构图与提示词' : 'Analyzing visual composition', status: 'done' as const, detail: prompt.slice(0, 60) },
        { id: 'draw', label: isZh ? '正在绘制高清画面…' : 'Rendering artwork…', status: 'running' as const },
      ];
      emit({ type: 'plan', steps: drawSteps });
      try {
        const img = await generateHubImage({ prompt, isZh, mediaAttachments });
        emit({
          type: 'step',
          id: 'draw',
          status: 'done',
          detail: `${(img.latencyMs / 1000).toFixed(1)}s`,
        });
        emit({
          type: 'generated_images',
          images: [
            {
              id: img.id,
              url: img.url,
              prompt: img.prompt,
              caption: img.caption,
              aspectRatio: img.aspectRatio,
              engineLabel: 'ONE AI',
            },
          ],
        });
        const captionText = isZh
          ? `已为您生成画面：${img.caption}`
          : `Here is your generated image: ${img.caption}`;
        emit({ type: 'delta', text: captionText });
        emit({
          type: 'followups',
          items: isZh
            ? ['换一种光影或艺术风格重画一张', '把构图调整成 16:9 横屏壁纸尺寸', '增加更多画面主体与环境细节']
            : ['Reimagine this in a different lighting or style', 'Regenerate in 16:9 widescreen wallpaper ratio', 'Add richer background atmosphere and detail'],
        });
        emit({
          type: 'done',
          model: 'ONE AI',
          durationMs: Date.now() - startedAt,
          mode,
        });
        res.end();
      } catch (drawErr: any) {
        const safeErr = sanitizeVisibleError(drawErr?.message, isZh ? '渲染服务繁忙' : 'service busy');
        emit({ type: 'step', id: 'draw', status: 'error', detail: safeErr });
        emit({
          type: 'error',
          error: isZh
            ? `图片暂时没生成出来（${safeErr}），请稍后再试。`
            : `Image generation failed (${safeErr}). Please try again.`,
        });
        res.end();
      }
      return;
    }

    const willSearch = plan.needsWebSearch;
    const planSteps = willSearch
      ? [
          { id: 'intent', label: isZh ? '意图拆解与多维检索规划' : 'Intent decomposition & search plan', status: 'running' as const },
          { id: 'search', label: isZh ? (plan.needsDeepResearch ? '深度多跳全网检索与权威排序' : '全网并行检索与权威排序') : 'Parallel live web search & RRF reranking', status: 'pending' as const },
          { id: 'read', label: isZh ? '并行精读高权威网页正文' : 'Parallel deep webpage extraction', status: 'pending' as const },
          { id: 'synthesize', label: isZh ? '深度推演与高精产物生成' : 'Grounded reasoning & synthesis', status: 'pending' as const },
        ]
      : mode === 'think' || plan.intent === 'think'
        ? [
            { id: 'intent', label: isZh ? '约束拆解与记忆调度' : 'Constraint & memory orchestration', status: 'running' as const },
            { id: 'synthesize', label: isZh ? '深度链式推理与反例推演' : 'Extended chain-of-thought reasoning', status: 'pending' as const },
          ]
        : [
            { id: 'intent', label: isZh ? '意图拆解与记忆调度' : 'Intent & memory orchestration', status: 'running' as const },
            { id: 'synthesize', label: isZh ? '高精推理与输出构建' : 'High-precision synthesis', status: 'pending' as const },
          ];

    emit({ type: 'plan', steps: planSteps });

    let sources: HubSourceItem[] = [];
    const extractedSnippets: string[] = [];
    const ragExcerpts: string[] = [];
    const toolsUsed: string[] = [];
    const savedMemoryItems: Array<{ id: string; category: string; summary: string }> = [];

    emit({
      type: 'step',
      id: 'intent',
      status: 'done',
      detail: willSearch
        ? directUrls.length > 0
          ? directUrls[0]
          : plan.subQueries.slice(0, 2).join(' · ').slice(0, 64)
        : plan.reasoningGoal,
    });

    // Parallel Hybrid RAG knowledge lookup (fast local/private knowledge grounding)
    if (!hasAttachments && prompt.length >= 6 && mode !== 'fast') {
      const ragHits = await raceTimeout(
        retrieveHybridRag({
          userId: subjectKey || 'guest',
          allowedScopes: subjectKey && subjectKey !== 'guest' ? ['private', 'shared', 'public'] : ['public'],
          query: prompt,
          topK: 3,
        }),
        1400,
        'rag_timeout',
        turnAbort.signal,
      ).catch(() => []);
      for (const hit of ragHits) {
        ragExcerpts.push(`[Knowledge: ${hit.title}] ${hit.snippet}`);
      }
    }

    // Iterative Deep Research Pipeline (Hop 1 + Optional Hop 2 Gap-Filling + RRF Authority Reranker)
    if (willSearch) {
      emit({ type: 'step', id: 'search', status: 'running' });

      const queries = plan.subQueries.length > 0 ? plan.subQueries.slice(0, 3) : [prompt];
      const searchLang = isZh ? 'zh' : 'en';

      const [webBatches, earthHits] = await Promise.all([
        Promise.all(
          queries.map((q) =>
            raceTimeout(searchWebProviders(q, 6, searchLang), 5500, 'search_timeout', turnAbort.signal).catch(() => []),
          ),
        ),
        Promise.resolve(searchEarthIndex(queries[0], store, 3)).catch(() => []),
      ]);

      sources = rerankAndDeduplicateSources({
        prompt,
        batches: webBatches,
        directUrls,
        extraHits: earthHits,
        maxSources: plan.needsDeepResearch ? 12 : 10,
        isZh,
      });

      emit({
        type: 'step',
        id: 'search',
        status: 'done',
        detail: isZh
          ? `${queries.length} 组并行检索 + RRF 排序命中 ${sources.length} 条高权威来源`
          : `RRF-ranked ${sources.length} authoritative sources across ${queries.length} queries`,
      });

      if (sources.length > 0) {
        emit({ type: 'sources', query: queries[0], results: sources });
        emit({
          type: 'browser_open',
          primaryUrl: sources[0].url,
          query: queries[0],
          tabs: sources.slice(0, 6).map((s) => ({
            title: s.title,
            url: s.url,
            domain: s.domain,
            snippet: s.snippet,
          })),
        });
      }

      emit({ type: 'step', id: 'read', status: 'running' });
      const readBudget = plan.needsDeepResearch ? 4 : 3;
      const topUrls = sources.slice(0, readBudget).map((s) => s.url);
      await Promise.all(
        topUrls.map(async (u, idx) => {
          if (turnAbort.signal.aborted) return;
          try {
            const page = await raceTimeout(fetchAndExtract(u), 3600, 'read_timeout', turnAbort.signal);
            if (page && page.content) {
              const target = sources.find((s) => s.url === u);
              if (target && page.title) target.title = page.title;
              extractedSnippets.push(
                `[Source ${target?.index || idx + 1}: ${page.title} | ${u}]\n${page.content.slice(0, plan.needsDeepResearch ? 3000 : 2400)}`,
              );
            }
          } catch {
            // non-fatal fetch error
          }
        }),
      );

      // Hop-2 Deep Research Gap-Filling when in explicit research mode or thin initial extraction
      if (!turnAbort.signal.aborted && plan.needsDeepResearch && extractedSnippets.length < 3) {
        const gapQuery = isZh
          ? `${queries[0]} 官方 详细 数据 对比 2026`
          : `${queries[0]} official benchmark analysis 2026`;
        const hop2Hits = await raceTimeout(
          searchWebProviders(gapQuery, 5, searchLang),
          4500,
          'hop2_timeout',
          turnAbort.signal,
        ).catch(() => []);
        if (hop2Hits.length > 0) {
          const existingSet = new Set(sources.map((s) => s.url));
          const mergedAll = rerankAndDeduplicateSources({
            prompt,
            batches: [...webBatches, hop2Hits],
            directUrls,
            extraHits: earthHits,
            maxSources: 12,
            isZh,
          });
          const newlyAdded = mergedAll.filter((s) => !existingSet.has(s.url));
          sources = mergedAll;
          if (newlyAdded.length > 0) {
            emit({ type: 'sources', query: gapQuery, results: sources });
            const extraUrl = newlyAdded[0].url;
            const extraPage = await raceTimeout(fetchAndExtract(extraUrl), 3200, 'hop2_read', turnAbort.signal).catch(
              () => null,
            );
            if (extraPage?.content) {
              extractedSnippets.push(
                `[Source ${newlyAdded[0].index}: ${extraPage.title || newlyAdded[0].title} | ${extraUrl}]\n${extraPage.content.slice(0, 2600)}`,
              );
            }
          }
        }
      }

      emit({
        type: 'step',
        id: 'read',
        status: 'done',
        detail: isZh
          ? `已精读 ${extractedSnippets.length} 篇高权威正文`
          : `Extracted ${extractedSnippets.length} authoritative pages`,
      });
    }

    if (turnAbort.signal.aborted) {
      res.end();
      return;
    }

    emit({ type: 'step', id: 'synthesize', status: 'running' });

    // Stage 1 + 2: Millisecond Token Refinery Triage + Prompt DNA Injection (<5ms)
    const refineryPlan = prepareRefineryTurn({
      prompt,
      mode,
      needsWebSearch: willSearch,
      hasMedia: mediaAttachments.length > 0 || Boolean(attachmentText),
      isZh,
    });

    // Token-budgeted history compression (prevents overflow & preserves anchor context)
    const budgetedHistory = buildBudgetedHistory({
      history: rawHistory,
      maxTokens: mode === 'fast' ? 4000 : mode === 'think' || mode === 'build' ? 12_000 : 8000,
      maxTurns: 16,
      isZh,
    });
    const history = budgetedHistory.messages;

    const requestedModel = String(body.modelId || '').trim();
    const sharedAi = getSharedGeminiClient();

    const sourceContextBlock =
      sources.length > 0
        ? `\n\n[LIVE WEB SOURCES RETRIEVED RIGHT NOW]\n${sources
            .map((s) => `[${s.index}] ${s.title} (${s.url})\nSnippet: ${s.snippet}`)
            .join('\n\n')}${
            extractedSnippets.length > 0 ? `\n\n[FULL PAGE EXCERPTS]\n${extractedSnippets.join('\n---\n')}` : ''
          }`
        : '';

    const ragContextBlock =
      ragExcerpts.length > 0 ? `\n\n[EARTH ONE KNOWLEDGE BASE EXCERPTS]\n${ragExcerpts.join('\n')}` : '';

    const attachmentBlock = attachmentText ? `\n\n[USER ATTACHED DOCUMENT / CONTEXT]\n${attachmentText}` : '';

    const enableReactTools = plan.enableTools && mode !== 'fast' && !hasCustomKey;
    const baseSystemInstruction = buildConverterSystemInstruction({
      isZh,
      memories: recalledMemories,
      intent: plan.intent,
      complexity: plan.complexity,
      temporalAnchor: buildTemporalAnchor(isZh),
      compressedDigest: budgetedHistory.compressedDigest,
      toolsEnabled: enableReactTools,
    });
    const systemInstruction = `${baseSystemInstruction}${refineryPlan.injectedDnaBlock}`;

    const fullUserTurn = `${prompt}${sourceContextBlock}${ragContextBlock}${attachmentBlock}`;

    const converter = createOneAiOutputConverter();
    let streamedOutput = '';
    let streamedThinking = '';
    let rawOutput = '';
    let firstAnswerByteAt: number | null = null;
    let totalTokens: number | undefined;
    let usedLane: 'core-stream' | 'react-agent' | 'gateway' = 'core-stream';

    const emitThinking = (rawThought: string) => {
      const clean = scrubThinkingDelta(rawThought);
      if (!clean) return;
      streamedThinking += clean;
      emit({ type: 'thinking_delta', text: clean });
    };

    const emitAnswer = (rawDelta: string, activeConverter = converter) => {
      if (!rawDelta) return;
      rawOutput += rawDelta;
      const safeDelta = activeConverter.push(rawDelta);
      if (safeDelta) {
        if (firstAnswerByteAt === null) firstAnswerByteAt = Date.now();
        streamedOutput += safeDelta;
        emit({ type: 'delta', text: safeDelta });
      }
    };

    const toolCtx: HubToolExecutionContext = {
      store,
      subjectKey,
      isZh,
      webSearchAllowed: webSearchPref !== 'off',
      sources,
      signal: turnAbort.signal,
      onSourcesUpdated: (updated) => {
        sources = updated;
        emit({ type: 'sources', query: prompt, results: sources });
      },
      onMemorySaved: (item) => {
        savedMemoryItems.push(item);
      },
    };

    // Order Gemini candidates according to explicit user mode & live ELO ranking
    const healthyGeminiNodes = refineryPlan.rankedNodes.filter(
      (n) =>
        (n.transport === 'gemini_helium' || n.transport === 'gemini_lite' || n.transport === 'gemini_hydrogen') &&
        isNodeHealthy(n.internalModelRef),
    );
    const geminiCandidates =
      mode === 'fast'
        ? [...healthyGeminiNodes].sort((a, b) => (a.transport === 'gemini_lite' ? -1 : b.transport === 'gemini_lite' ? 1 : 0))
        : mode === 'think' || mode === 'build' || mode === 'research'
          ? [...healthyGeminiNodes].sort((a, b) =>
              a.transport === 'gemini_helium' ? -1 : b.transport === 'gemini_helium' ? 1 : 0,
            )
          : healthyGeminiNodes;

    let usedPrimaryNode: DiscoveredComputeNode =
      geminiCandidates[0] ||
      refineryPlan.rankedNodes[0] || {
        nodeId: 'one_node_frontier_core',
        codenameZh: 'ONE 智核 · 旗舰三号',
        codenameEn: 'ONE Core · Frontier-3',
        transport: 'gemini_helium',
        internalModelRef: 'gemini-helium',
        available: true,
        healthy: true,
        defaultStrengths: ['reasoning', 'coding', 'research'],
      };

    const useGeminiLane =
      Boolean(sharedAi) &&
      geminiCandidates.length > 0 &&
      !hasCustomKey &&
      (!requestedModel || requestedModel.startsWith('gemini'));

    const ttftBudgetMs = mode === 'fast' ? 5500 : mode === 'think' ? 13_500 : 8500;

    // -------------------------------------------------------------------------
    // TRACK A: Gemini Frontier Interactions API (Native ReAct Tools + Live Thinking + TTFT Watchdog)
    // -------------------------------------------------------------------------
    if (useGeminiLane && sharedAi) {
      const userContentBlocks: Array<Record<string, unknown>> = [];
      for (const att of mediaAttachments) {
        if (att.kind === 'image') {
          userContentBlocks.push({ type: 'image', mime_type: att.mimeType, data: att.dataBase64 });
        } else if (att.kind === 'video') {
          userContentBlocks.push({ type: 'video', mime_type: att.mimeType, data: att.dataBase64 });
        } else {
          userContentBlocks.push({ type: 'document', mime_type: att.mimeType || 'application/pdf', data: att.dataBase64 });
        }
      }
      userContentBlocks.push({ type: 'text', text: fullUserTurn });

      const baseInputSteps: Array<Record<string, unknown>> = [
        ...history.map((h) => ({
          type: h.role === 'user' ? 'user_input' : 'model_output',
          content: [{ type: 'text', text: h.content }],
        })),
        { type: 'user_input', content: userContentBlocks },
      ];

      const geminiTools = enableReactTools
        ? getGeminiHubToolDeclarations(webSearchPref !== 'off')
        : webSearchPref !== 'off' && sources.length === 0 && willSearch
          ? [{ type: 'google_search' }]
          : undefined;

      for (const candidate of geminiCandidates) {
        if (streamedOutput || converter.tripped || turnAbort.signal.aborted) break;
        const modelRef = candidate.internalModelRef;
        const thinkingLevel =
          mode === 'fast' || candidate.transport === 'gemini_lite'
            ? 'minimal'
            : mode === 'think'
              ? 'high'
              : plan.complexity === 'deep'
                ? 'medium'
                : 'low';

        for (let attempt = 0; attempt < 2; attempt++) {
          if (turnAbort.signal.aborted) break;
          try {
            let conversationSteps = [...baseInputSteps];
            const maxReactRounds = enableReactTools ? 3 : 1;

            for (let round = 0; round < maxReactRounds; round++) {
              if (turnAbort.signal.aborted) break;
              const isFinalRound = round === maxReactRounds - 1;
              const activeTools = isFinalRound ? undefined : geminiTools;

              const stream = await raceTimeout(
                sharedAi.interactions.create({
                  model: modelRef,
                  input:
                    conversationSteps.length > 1 || mediaAttachments.length > 0
                      ? (conversationSteps as any)
                      : fullUserTurn,
                  system_instruction: systemInstruction,
                  tools: activeTools as any,
                  generation_config: {
                    thinking_level: thinkingLevel,
                  },
                  stream: true,
                  store: false,
                }) as unknown as Promise<AsyncIterable<any>>,
                ttftBudgetMs,
                'gemini_ttft_timeout',
                turnAbort.signal,
              );

              const thinkParser = createThinkTagStreamParser({
                onThinking: (t) => emitThinking(t),
                onAnswer: (a) => emitAnswer(a, converter),
              });

              const pendingFunctionCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
              let completedInteractionSteps: any[] = [];
              let sawAnyEvent = false;
              const iter = stream[Symbol.asyncIterator]();

              while (!turnAbort.signal.aborted) {
                const nextResult = await raceTimeout(
                  iter.next(),
                  sawAnyEvent ? 32_000 : ttftBudgetMs,
                  sawAnyEvent ? 'gemini_chunk_timeout' : 'gemini_first_token_timeout',
                  turnAbort.signal,
                );
                if (nextResult.done) break;
                const event = nextResult.value;
                sawAnyEvent = true;

                if (event?.event_type === 'step.delta') {
                  if (event?.delta?.type === 'thought' && event?.delta?.text) {
                    emitThinking(String(event.delta.text));
                  } else if (event?.delta?.type === 'text' && event?.delta?.text) {
                    thinkParser.push(String(event.delta.text));
                  }
                } else if (event?.event_type === 'interaction.completed' && event?.interaction) {
                  completedInteractionSteps = Array.isArray(event.interaction.steps) ? event.interaction.steps : [];
                  const groundedSources: HubSourceItem[] = [];
                  const seen = new Set(sources.map((s) => s.url));
                  for (const step of completedInteractionSteps) {
                    if (step?.type === 'function_call' && step?.name) {
                      pendingFunctionCalls.push({
                        id: String(step.id || `fc_${pendingFunctionCalls.length + 1}`),
                        name: String(step.name),
                        arguments:
                          step.arguments && typeof step.arguments === 'object'
                            ? (step.arguments as Record<string, unknown>)
                            : {},
                      });
                    } else if (step?.type === 'model_output') {
                      for (const block of step.content || []) {
                        if (block?.type === 'text') {
                          for (const ann of block.annotations || []) {
                            if (ann?.type === 'url_citation' && ann?.url && !seen.has(ann.url)) {
                              seen.add(ann.url);
                              const nextIdx = sources.length + groundedSources.length + 1;
                              groundedSources.push({
                                id: `src_g_${nextIdx}`,
                                index: nextIdx,
                                title: String(ann.title || toDomain(ann.url)),
                                url: String(ann.url),
                                domain: toDomain(String(ann.url)),
                                snippet: isZh ? '全网实时验证来源' : 'Live grounded source',
                              });
                            }
                          }
                        }
                      }
                    }
                  }
                  if (groundedSources.length > 0) {
                    const firstBatch = sources.length === 0;
                    sources.push(...groundedSources);
                    emit({ type: 'sources', query: prompt, results: sources });
                    if (firstBatch) {
                      emit({
                        type: 'browser_open',
                        primaryUrl: sources[0].url,
                        query: prompt,
                        tabs: sources.slice(0, 6).map((s) => ({
                          title: s.title,
                          url: s.url,
                          domain: s.domain,
                          snippet: s.snippet,
                        })),
                      });
                    }
                  }
                }
              }

              thinkParser.flush();

              // Execute autonomous ReAct tool calls if requested by the model
              if (pendingFunctionCalls.length > 0 && !isFinalRound && !turnAbort.signal.aborted) {
                usedLane = 'react-agent';
                const toolResultSteps = await Promise.all(
                  pendingFunctionCalls.slice(0, 4).map(async (fc) => {
                    emit({
                      type: 'tool_call',
                      id: fc.id,
                      name: fc.name,
                      status: 'running',
                    });
                    const tr = await executeHubTool(fc.name, fc.arguments, toolCtx);
                    toolsUsed.push(fc.name);
                    recordHubToolTelemetry(tr.ok);
                    emit({
                      type: 'tool_result',
                      id: fc.id,
                      name: fc.name,
                      ok: tr.ok,
                      summary: tr.summary,
                      durationMs: tr.durationMs,
                    });
                    return {
                      type: 'function_result' as const,
                      call_id: fc.id,
                      name: fc.name,
                      result: JSON.stringify(tr.data),
                    };
                  }),
                );

                conversationSteps = [
                  ...conversationSteps,
                  ...completedInteractionSteps,
                  ...toolResultSteps,
                ];
                continue;
              }

              // Final round complete
              const tail = converter.flush();
              if (tail) {
                if (firstAnswerByteAt === null) firstAnswerByteAt = Date.now();
                streamedOutput += tail;
                emit({ type: 'delta', text: tail });
              }
              if (converter.tripped && !streamedOutput) {
                const safeRefusal = converter.finalizeFullText(rawOutput);
                streamedOutput = safeRefusal;
                emit({ type: 'delta', text: safeRefusal });
              }
              break;
            }

            if (streamedOutput) {
              usedPrimaryNode = candidate;
              markNodeSuccess(modelRef);
              break;
            }
          } catch (err: any) {
            if (err?.name === 'AbortError' || turnAbort.signal.aborted) break;
            const msg = String(err?.message || err);
            const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(msg);
            if (!streamedOutput && isTransient && attempt === 0) {
              await new Promise((r) => setTimeout(r, 550));
              continue;
            }
            markNodeFailure(modelRef, msg, /429|quota/i.test(msg) ? 120_000 : 45_000);
            if (!streamedOutput) {
              rawOutput = '';
            }
            break;
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // TRACK B: Direct Gemini generateContentStream with Thoughts + TTFT Watchdog
    // -------------------------------------------------------------------------
    if (!streamedOutput && !converter.tripped && !turnAbort.signal.aborted && sharedAi && !hasCustomKey) {
      const directModels = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
      const directParts: Array<Record<string, unknown>> = [];
      for (const att of mediaAttachments) {
        directParts.push({ inlineData: { mimeType: att.mimeType, data: att.dataBase64 } });
      }
      directParts.push({ text: fullUserTurn });
      const directContents = [
        ...history.map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }],
        })),
        { role: 'user', parts: directParts },
      ];

      for (const directModel of directModels) {
        if (streamedOutput || converter.tripped || turnAbort.signal.aborted) break;
        if (!isNodeHealthy(directModel)) continue;
        try {
          const directConverter = createOneAiOutputConverter();
          const thinkParser = createThinkTagStreamParser({
            onThinking: (t) => emitThinking(t),
            onAnswer: (a) => emitAnswer(a, directConverter),
          });
          const directConfig: Record<string, unknown> = { systemInstruction };
          if (directModel !== 'gemini-3.5-flash-lite' && (mode === 'think' || plan.complexity === 'deep')) {
            directConfig.thinkingConfig = {
              thinkingLevel: mode === 'think' ? 'HIGH' : 'MEDIUM',
              includeThoughts: true,
            };
          } else if (directModel === 'gemini-helium' && mode === 'fast') {
            directConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
          }
          const directStream = await raceTimeout(
            sharedAi.models.generateContentStream({
              model: directModel,
              contents: directContents as any,
              config: directConfig as any,
            }) as unknown as Promise<AsyncIterable<any>>,
            ttftBudgetMs,
            'direct_ttft_timeout',
            turnAbort.signal,
          );
          for await (const chunk of directStream) {
            if (turnAbort.signal.aborted) break;
            const rawParts = chunk?.candidates?.[0]?.content?.parts;
            let handledParts = false;
            if (Array.isArray(rawParts) && rawParts.length > 0) {
              for (const part of rawParts) {
                if (part?.thought === true && typeof part?.text === 'string' && part.text) {
                  emitThinking(part.text);
                  handledParts = true;
                } else if (!part?.thought && typeof part?.text === 'string' && part.text) {
                  thinkParser.push(part.text);
                  handledParts = true;
                }
              }
            }
            if (!handledParts) {
              const rawDelta = typeof chunk?.text === 'string' ? chunk.text : '';
              if (rawDelta) thinkParser.push(rawDelta);
            }
          }
          thinkParser.flush();
          const dTail = directConverter.flush();
          if (dTail) {
            if (firstAnswerByteAt === null) firstAnswerByteAt = Date.now();
            streamedOutput += dTail;
            emit({ type: 'delta', text: dTail });
          }
          if (directConverter.tripped && !streamedOutput) {
            const safeRefusal = directConverter.finalizeFullText(rawOutput);
            streamedOutput = safeRefusal;
            emit({ type: 'delta', text: safeRefusal });
          }
          if (streamedOutput) {
            markNodeSuccess(directModel);
            break;
          }
        } catch (err: any) {
          if (err?.name === 'AbortError' || turnAbort.signal.aborted) break;
          markNodeFailure(directModel, String(err?.message || err), 45_000);
          if (!streamedOutput) rawOutput = '';
        }
      }
    }

    // -------------------------------------------------------------------------
    // TRACK C: OneAiRouter Multi-Provider Mesh (with Native Tools & Reasoning Stream)
    // -------------------------------------------------------------------------
    if (!streamedOutput && !converter.tripped && !turnAbort.signal.aborted && !hasCustomKey && oneAiRouter.hasAnyUsableEngine()) {
      try {
        const routerConverter = createOneAiOutputConverter();
        const thinkParser = createThinkTagStreamParser({
          onThinking: (t) => emitThinking(t),
          onAnswer: (a) => emitAnswer(a, routerConverter),
        });
        const unifiedMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
          ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
          ...history.map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content })),
          { role: 'user' as const, content: fullUserTurn },
        ];

        const routerTools = enableReactTools ? getUnifiedHubToolSpecs(webSearchPref !== 'off') : undefined;
        let routerRes = await oneAiRouter.executeUnifiedTurn({
          requestId: `hub_${Date.now().toString(36)}`,
          userId: null,
          subjectKey,
          userTier: 'free',
          prompt: fullUserTurn,
          messages: unifiedMessages,
          mode: willSearch ? 'research' : mode === 'build' ? 'build' : 'general',
          tools: routerTools,
          preferFastest: mode === 'fast' || (!willSearch && mode !== 'think' && mediaAttachments.length === 0),
          reasoningEffort: mode === 'fast' ? 'none' : mode === 'think' ? 'high' : plan.complexity === 'deep' ? 'medium' : 'low',
          maxTokens: mode === 'think' || mode === 'build' ? 4096 : 2400,
          stream: true,
          signal: turnAbort.signal,
          onThinkingDelta: (td) => emitThinking(td),
          onDelta: (delta) => thinkParser.push(delta),
        });

        // If router returned tool calls without final text, execute tools & run a follow-up synthesis turn
        if (!streamedOutput && routerRes.success && routerRes.toolCalls.length > 0 && !turnAbort.signal.aborted) {
          usedLane = 'react-agent';
          const toolNotes: string[] = [];
          for (const tc of routerRes.toolCalls.slice(0, 4)) {
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = JSON.parse(tc.argumentsJson || '{}');
            } catch {}
            emit({ type: 'tool_call', id: tc.id, name: tc.name, status: 'running' });
            const tr = await executeHubTool(tc.name, parsedArgs, toolCtx);
            toolsUsed.push(tc.name);
            recordHubToolTelemetry(tr.ok);
            emit({
              type: 'tool_result',
              id: tc.id,
              name: tc.name,
              ok: tr.ok,
              summary: tr.summary,
              durationMs: tr.durationMs,
            });
            toolNotes.push(`[Tool ${tc.name} result]: ${JSON.stringify(tr.data).slice(0, 2200)}`);
          }

          unifiedMessages.push({
            role: 'user',
            content: `${isZh ? '以下是刚刚工具调用的真实结果，请据此完成最终高质量回答：' : 'Here are the verified tool results. Synthesize your final high-precision answer:'}\n\n${toolNotes.join('\n\n')}`,
          });

          routerRes = await oneAiRouter.executeUnifiedTurn({
            requestId: `hub_t2_${Date.now().toString(36)}`,
            userId: null,
            subjectKey,
            userTier: 'free',
            prompt: fullUserTurn,
            messages: unifiedMessages,
            mode: willSearch ? 'research' : 'general',
            preferFastest: mode === 'fast',
            reasoningEffort: mode === 'think' ? 'high' : 'medium',
            maxTokens: 3200,
            stream: true,
            signal: turnAbort.signal,
            onThinkingDelta: (td) => emitThinking(td),
            onDelta: (delta) => thinkParser.push(delta),
          });
        }

        thinkParser.flush();
        const rTail = routerConverter.flush();
        if (rTail) {
          if (firstAnswerByteAt === null) firstAnswerByteAt = Date.now();
          streamedOutput += rTail;
          emit({ type: 'delta', text: rTail });
        }
        if (routerRes.success && !streamedOutput && routerRes.content) {
          const safeFull = routerConverter.finalizeFullText(routerRes.content);
          streamedOutput = safeFull;
          emit({ type: 'delta', text: safeFull });
        }
        if (routerRes.totalTokens) totalTokens = routerRes.totalTokens;
      } catch {
        // fallback cleanly to aiGateway below
      }
    }

    // -------------------------------------------------------------------------
    // TRACK D: AIGateway Resilient Fallback (DeepSeek / OpenRouter / Local Ollama / Custom Key)
    // -------------------------------------------------------------------------
    if (!streamedOutput && !converter.tripped && !turnAbort.signal.aborted) {
      usedLane = 'gateway';
      const gatewayModelId = hasCustomKey
        ? 'custom'
        : requestedModel && !requestedModel.startsWith('gemini')
          ? requestedModel
          : aiGateway.getChatModelId();

      const fallbackConverter = createOneAiOutputConverter();
      const thinkParser = createThinkTagStreamParser({
        onThinking: (t) => emitThinking(t),
        onAnswer: (a) => emitAnswer(a, fallbackConverter),
      });

      const gwResult = await aiGateway.generateContent(
        gatewayModelId,
        fullUserTurn,
        systemInstruction,
        (token) => thinkParser.push(token),
        history,
        undefined
      );

      thinkParser.flush();
      const tail = fallbackConverter.flush();
      if (tail) {
        if (firstAnswerByteAt === null) firstAnswerByteAt = Date.now();
        streamedOutput += tail;
        emit({ type: 'delta', text: tail });
      }
      if (fallbackConverter.tripped && !streamedOutput) {
        const safeRefusal = fallbackConverter.finalizeFullText(rawOutput);
        streamedOutput = safeRefusal;
        emit({ type: 'delta', text: safeRefusal });
      }

      if (!gwResult.success && !streamedOutput) {
        emit({
          type: 'error',
          error: sanitizeVisibleError(
            gwResult.errorMessage,
            isZh ? 'ONE AI 引擎节点当前繁忙，请稍后重试。' : 'ONE AI engine nodes are currently busy. Please try again.'
          ),
        });
        res.end();
        return;
      }
      totalTokens = gwResult.tokens;
    }

    if (turnAbort.signal.aborted) {
      res.end();
      return;
    }

    // Research Citation Backfill if sourced answer missed inline [n] citations
    if (willSearch && sources.length > 0 && streamedOutput.length >= 160 && !/\[\d+\]/.test(streamedOutput)) {
      const sourcesSummary = sources.map((s) => `[${s.index}] ${s.title} (${s.url}): ${s.snippet}`).join('\n');
      const addendum = await refineResearchOutputIfNeeded({
        prompt,
        draft: streamedOutput,
        sourcesSummary,
        isZh,
      });
      if (addendum && !turnAbort.signal.aborted) {
        streamedOutput += addendum;
        emit({ type: 'delta', text: addendum });
      }
    }

    // Stage 3: Intelligent Tiered Cross-Model Verification & Elevation
    const draftBeforeElevation = converter.finalizeFullText(streamedOutput || rawOutput);
    const initialDraftScore = evaluateResponseQuality({
      prompt,
      answer: draftBeforeElevation,
      lane: refineryPlan.lane,
      hasSources: sources.length > 0,
      sourceCount: sources.length,
    });
    const shouldElevate =
      !converter.tripped &&
      !turnAbort.signal.aborted &&
      mode !== 'fast' &&
      draftBeforeElevation.length >= 120 &&
      (mode === 'think' ||
        refineryPlan.track === 'multi_elevate' ||
        (refineryPlan.strategy === 'speed_first' && initialDraftScore < 70));

    let secondaryNode: DiscoveredComputeNode | null = null;
    if (shouldElevate) {
      emit({
        type: 'step',
        id: 'verify',
        label: isZh ? '异构交叉核验与质量升维' : 'Cross-model verification & elevation',
        status: 'running',
      });
      const sourcesSummary =
        sources.length > 0
          ? sources.map((s) => `[${s.index}] ${s.title} (${s.url}): ${s.snippet}`).join('\n')
          : undefined;
      const elevation = await runElevationUpgradePass({
        plan: refineryPlan,
        prompt,
        primaryNode: usedPrimaryNode,
        primaryDraft: draftBeforeElevation,
        sourcesSummary,
        isZh,
      });
      if (elevation.upgraded && elevation.upgradedAddendum && !turnAbort.signal.aborted) {
        secondaryNode = elevation.secondaryNode;
        streamedOutput += elevation.upgradedAddendum;
        emit({ type: 'delta', text: elevation.upgradedAddendum });
        emit({
          type: 'step',
          id: 'verify',
          status: 'done',
          detail: isZh ? '已通过双核交叉校验并补充关键洞察' : 'Cross-verified & elevated',
        });
      } else {
        emit({
          type: 'step',
          id: 'verify',
          status: 'done',
          detail: isZh ? '初稿质量已达标' : 'Primary draft verified',
        });
      }
    }

    // Post-generation self-healing verification gate (fence repair + citation audit + fact-gate)
    const rawNormalized = converter.finalizeFullText(streamedOutput || rawOutput);
    const verification = verifyAndRepairHubAnswer({
      prompt,
      answer: rawNormalized,
      sources,
      toolsUsed,
      isZh,
    });
    const finalNormalized = verification.repairedText;
    if (finalNormalized.length > rawNormalized.length && finalNormalized.startsWith(rawNormalized)) {
      const repairTail = finalNormalized.slice(rawNormalized.length);
      if (repairTail) emit({ type: 'delta', text: repairTail });
    }

    // Stage 4: Real-Time ELO Back-Propagation + Prompt DNA Scoring + SFT / DPO Corpus Distillation
    let refinerySummary: {
      draftScore: number;
      finalScore: number;
      qualityGain: number;
      distilledKind: 'none' | 'sft' | 'dpo';
    } | null = null;
    try {
      refinerySummary = recordAndDistillRefineryRun({
        plan: refineryPlan,
        primaryNode: usedPrimaryNode,
        secondaryNode,
        prompt,
        draftText: draftBeforeElevation,
        finalText: finalNormalized,
        hasSources: sources.length > 0,
        totalMs: Date.now() - startedAt,
        succeeded: finalNormalized.length >= 12,
      });
    } catch {
      // non-fatal telemetry/distillation error
    }

    const artifacts = extractSmartArtifacts(finalNormalized, isZh);
    for (const art of artifacts) {
      emit({ type: 'artifact', artifact: art });
    }

    const directSavedMemories = persistDirectHubMemories(subjectKey, prompt);
    const allSavedMemories = [
      ...savedMemoryItems,
      ...directSavedMemories.map((m) => ({ id: m.id, category: m.category, summary: m.summary })),
    ];
    if (allSavedMemories.length > 0) {
      emit({
        type: 'memory_saved',
        items: allSavedMemories,
      });
    }

    const finalElapsed = Date.now() - startedAt;
    const ttftMs = firstAnswerByteAt ? Math.max(1, firstAnswerByteAt - startedAt) : finalElapsed;

    if (refinerySummary) {
      emit({
        type: 'refinery_meta',
        lane: refineryPlan.lane,
        laneLabel: refineryPlan.laneLabelZh,
        track: refineryPlan.track,
        qualityScore: refinerySummary.finalScore,
        qualityGain: refinerySummary.qualityGain,
        distilledKind: refinerySummary.distilledKind,
      });
    }

    emit({
      type: 'quality_report',
      score: refinerySummary?.finalScore ?? initialDraftScore,
      qualityGain: refinerySummary?.qualityGain ?? 0,
      verdict: verification.overallVerdict,
      validCitations: verification.validCitations.length,
      toolsUsedCount: toolsUsed.length,
      elevated: Boolean(secondaryNode),
      ttftMs,
      lane: refineryPlan.laneLabelZh,
    });

    const followupsList = generateSmartFollowups({
      prompt,
      answer: finalNormalized,
      sources,
      artifacts,
      lane: refineryPlan.lane,
      isZh,
    });
    recordLaneResult(usedLane, finalElapsed, true, ttftMs);

    if (hubCacheKey && finalNormalized && artifacts.length === 0 && !verification.factGateWarningAdded) {
      setCachedHubResponse(
        hubCacheKey,
        {
          text: finalNormalized,
          thinking: streamedThinking || undefined,
          sources: sources.length > 0 ? sources : undefined,
          followups: followupsList,
          lane: usedLane,
        },
        willSearch ? 3 * 60_000 : 12 * 60_000
      );
    }

    emit({ type: 'step', id: 'synthesize', status: 'done' });
    emit({
      type: 'followups',
      items: followupsList,
    });
    emit({
      type: 'done',
      model: 'ONE AI',
      tokens: totalTokens,
      durationMs: finalElapsed,
      ttftMs,
      mode,
    });
    res.end();
  } catch (err: any) {
    if (err?.name !== 'AbortError' && !turnAbort.signal.aborted) {
      recordLaneResult('core-stream', Date.now() - startedAt, false);
      emit({
        type: 'error',
        error: sanitizeVisibleError(err?.message, isZh ? '请求执行中断，请稍后重试。' : 'Stream failed. Please try again.'),
      });
    }
    if (!res.writableEnded) res.end();
  } finally {
    req.off('aborted', onClientClose);
    res.off('close', onClientClose);
  }
}

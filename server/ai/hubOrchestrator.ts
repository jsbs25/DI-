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
  recordLaneResult,
  setCachedHubResponse,
} from './fastRouterCache.ts';
import { tryRunHeadlessTerminal } from './headlessTerminal.ts';

export type HubTaskMode = 'auto' | 'research' | 'build' | 'writing';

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

function extractArtifactsFromMarkdown(text: string): HubArtifactItem[] {
  const artifacts: HubArtifactItem[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let idx = 1;
  while ((match = fenceRe.exec(text)) !== null) {
    const lang = (match[1] || 'text').toLowerCase();
    const content = (match[2] || '').trim();
    if (!content) continue;
    const isHtml = lang === 'html' || /<(!DOCTYPE|html|body|div|script|style)/i.test(content);
    const isSvg = lang === 'svg' || (/^\s*<svg[\s>]/i.test(content) && content.includes('</svg>'));
    const isLongCode = content.split('\n').length >= 10 || content.length >= 280;
    if (!isHtml && !isSvg && !isLongCode) continue;

    const kind: HubArtifactItem['kind'] = isHtml
      ? 'html'
      : isSvg
        ? 'svg'
        : lang === 'md' || lang === 'markdown'
          ? 'markdown'
          : 'code';

    artifacts.push({
      id: `art_${idx}_${Date.now().toString(36)}`,
      title:
        kind === 'html'
          ? `交互网页预览 #${idx}`
          : kind === 'svg'
            ? `矢量图形预览 #${idx}`
            : kind === 'markdown'
              ? `结构化文档 #${idx}`
              : `代码产物 (${lang || 'text'}) #${idx}`,
      kind,
      language: lang || 'text',
      content,
    });
    idx += 1;
  }

  if (artifacts.length === 0 && text.length >= 800 && (/^#{1,3}\s+/m.test(text) || /\|.+\|\n\|[-:\s|]+\|/m.test(text))) {
    const headingMatch = text.match(/^#{1,3}\s+(.+)$/m);
    artifacts.push({
      id: `art_doc_${Date.now().toString(36)}`,
      title: headingMatch ? headingMatch[1].trim().slice(0, 48) : '深度研究报告',
      kind: 'markdown',
      language: 'markdown',
      content: text,
    });
  }

  return artifacts;
}

function buildFollowups(prompt: string, hasSearch: boolean, hasArtifacts: boolean, isZh: boolean): string[] {
  if (isZh) {
    const list: string[] = [];
    if (hasSearch) {
      list.push('提炼上述参考网页的核心结论对比表');
      list.push('再深挖相关官方一手来源或最新动态');
    } else if (hasArtifacts) {
      list.push('继续优化当前产物的交互细节与边界处理');
      list.push('为这份方案补充可执行的验证步骤');
    } else {
      list.push('把这个结论拆解成可立即落地的行动清单');
      list.push('搜索公开资料交叉核验关键细节');
    }
    if (prompt.length < 40) {
      list.push('从实战角度举一个具体例子说明');
    }
    return list.slice(0, 3);
  }
  return [
    hasSearch ? 'Compare key takeaways across those sources' : 'Break this down into concrete action steps',
    hasArtifacts ? 'Refine this artifact with edge-case handling' : 'Verify the key claims against live web sources',
    'Show a practical real-world example',
  ];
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

function writeNdjson(res: Response, payload: Record<string, unknown>) {
  if (!res.writableEnded) {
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
  const mode: HubTaskMode = body.mode || 'auto';
  const webSearchPref: 'auto' | 'always' | 'off' = body.webSearch || 'auto';
  const attachmentText = String(body.attachmentText || '').trim().slice(0, 18_000);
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
  const history = Array.isArray(body.history)
    ? body.history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
        .slice(-12)
    : [];

  if (!prompt) {
    res.status(400).json({ success: false, error: isZh ? '请输入问题或上传内容' : 'Prompt or attachment is required' });
    return;
  }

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

  const recalledMemories =
    subjectKey && subjectKey !== 'guest'
      ? aiMemoryStore.recallMemories(subjectKey, prompt, { limit: 6, includeCorePreferences: true })
      : [];

  if (recalledMemories.length > 0) {
    writeNdjson(res, {
      type: 'recalled_memories',
      items: recalledMemories.map((m) => ({
        id: m.id,
        category: m.category,
        summary: m.summary,
      })),
    });
  }

  const hasAttachments = mediaAttachments.length > 0 || Boolean(attachmentText);

  // Lane 0 & Lane 2: Invisible headless lightweight terminal + pure natural-language tool fast-path
  const termResult = await tryRunHeadlessTerminal({
    prompt,
    store,
    isZh,
    hasAttachments,
  });
  if (termResult?.handled) {
    recordLaneResult(termResult.lane, termResult.latencyMs, true);
    writeNdjson(res, {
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
      writeNdjson(res, { type: 'sources', query: prompt, results: termResult.sources });
    }
    writeNdjson(res, { type: 'delta', text: termResult.markdown });
    writeNdjson(res, {
      type: 'followups',
      items: termResult.followups || buildFollowups(prompt, Boolean(termResult.sources?.length), false, isZh),
    });
    writeNdjson(res, {
      type: 'done',
      model: 'ONE AI',
      tokens: 0,
      durationMs: Date.now() - startedAt,
    });
    res.end();
    return;
  }

  // Lane 1: Bounded LRU response cache for repeatable single-turn text prompts
  const isCacheablePrompt =
    !hasAttachments && !hasCustomKey && history.length === 0 && prompt.length <= 240 && mode !== 'build';
  const hubCacheKey = isCacheablePrompt
    ? buildHubCacheKey({
        subjectKey,
        prompt,
        mode,
        lang: isZh ? 'zh' : 'en',
        webSearch: webSearchPref,
      })
    : '';

  if (hubCacheKey) {
    const cached = getCachedHubResponse(hubCacheKey);
    if (cached) {
      const elapsed = Math.max(1, Date.now() - startedAt);
      recordLaneResult('cache', elapsed, true);
      if (cached.sources && cached.sources.length > 0) {
        writeNdjson(res, { type: 'sources', query: prompt, results: cached.sources });
      }
      writeNdjson(res, { type: 'delta', text: cached.text });
      writeNdjson(res, {
        type: 'followups',
        items: cached.followups || buildFollowups(prompt, Boolean(cached.sources?.length), false, isZh),
      });
      writeNdjson(res, {
        type: 'done',
        model: 'ONE AI',
        tokens: 0,
        durationMs: elapsed,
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
    writeNdjson(res, { type: 'plan', steps: drawSteps });
    try {
      const img = await generateHubImage({ prompt, isZh, mediaAttachments });
      writeNdjson(res, {
        type: 'step',
        id: 'draw',
        status: 'done',
        detail: `${(img.latencyMs / 1000).toFixed(1)}s`,
      });
      writeNdjson(res, {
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
      writeNdjson(res, { type: 'delta', text: captionText });
      writeNdjson(res, {
        type: 'followups',
        items: isZh
          ? ['换一种光影或艺术风格重画一张', '把构图调整成 16:9 横屏壁纸尺寸', '增加更多画面主体与环境细节']
          : ['Reimagine this in a different lighting or style', 'Regenerate in 16:9 widescreen wallpaper ratio', 'Add richer background atmosphere and detail'],
      });
      writeNdjson(res, {
        type: 'done',
        model: 'ONE AI',
        durationMs: Date.now() - startedAt,
      });
      res.end();
    } catch (drawErr: any) {
      const safeErr = sanitizeVisibleError(drawErr?.message, isZh ? '渲染服务繁忙' : 'service busy');
      writeNdjson(res, { type: 'step', id: 'draw', status: 'error', detail: safeErr });
      writeNdjson(res, {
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
        { id: 'intent', label: isZh ? '意图拆解与检索规划' : 'Intent decomposition & search plan', status: 'running' as const },
        { id: 'search', label: isZh ? '全网多维实时检索与打开' : 'Parallel live web search & launch', status: 'pending' as const },
        { id: 'read', label: isZh ? '并行精读核心网页正文' : 'Parallel deep webpage extraction', status: 'pending' as const },
        { id: 'synthesize', label: isZh ? '事实核验与高精产物生成' : 'Fact-checked synthesis & artifacts', status: 'pending' as const },
      ]
    : [
        { id: 'intent', label: isZh ? '意图拆解与记忆调度' : 'Intent & memory orchestration', status: 'running' as const },
        { id: 'synthesize', label: isZh ? '高精推理与输出构建' : 'High-precision synthesis', status: 'pending' as const },
      ];

  writeNdjson(res, { type: 'plan', steps: planSteps });

  const sources: HubSourceItem[] = [];
  const extractedSnippets: string[] = [];

  try {
    writeNdjson(res, {
      type: 'step',
      id: 'intent',
      status: 'done',
      detail: willSearch
        ? directUrls.length > 0
          ? directUrls[0]
          : plan.subQueries.slice(0, 2).join(' · ').slice(0, 64)
        : plan.reasoningGoal,
    });

    if (willSearch) {
      writeNdjson(res, { type: 'step', id: 'search', status: 'running' });

      for (const u of directUrls) {
        sources.push({
          id: `src_direct_${sources.length + 1}`,
          index: sources.length + 1,
          title: toDomain(u),
          url: u,
          domain: toDomain(u),
          snippet: isZh ? '用户指定实时打开的网页地址' : 'Directly requested URL',
        });
      }

      const queries = plan.subQueries.length > 0 ? plan.subQueries.slice(0, 3) : [prompt];
      const searchLang = isZh ? 'zh' : 'en';

      const [webBatches, earthHits] = await Promise.all([
        Promise.all(queries.map((q) => searchWebProviders(q, 6, searchLang).catch(() => []))),
        Promise.resolve(searchEarthIndex(queries[0], store, 3)),
      ]);

      const merged: Array<{ title?: string; url?: string; snippet?: string }> = [];
      const maxBatchLen = Math.max(0, ...webBatches.map((b) => b.length));
      for (let i = 0; i < maxBatchLen; i++) {
        for (const batch of webBatches) {
          if (batch[i]) merged.push(batch[i]);
        }
      }
      merged.push(...earthHits);

      const seenUrl = new Set(sources.map((s) => s.url));
      for (const hit of merged) {
        if (!hit?.url || seenUrl.has(hit.url)) continue;
        if (!/^https?:\/\//i.test(hit.url)) continue;
        seenUrl.add(hit.url);
        sources.push({
          id: `src_${sources.length + 1}`,
          index: sources.length + 1,
          title: String(hit.title || toDomain(hit.url)).trim(),
          url: hit.url,
          domain: toDomain(hit.url),
          snippet: String(hit.snippet || '').trim().slice(0, 260),
        });
        if (sources.length >= 10) break;
      }

      writeNdjson(res, {
        type: 'step',
        id: 'search',
        status: 'done',
        detail: isZh
          ? `${queries.length} 组并行检索命中 ${sources.length} 条来源`
          : `${sources.length} sources across ${queries.length} queries`,
      });

      if (sources.length > 0) {
        writeNdjson(res, { type: 'sources', query: queries[0], results: sources });
        writeNdjson(res, {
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

      writeNdjson(res, { type: 'step', id: 'read', status: 'running' });
      const topUrls = sources.slice(0, 3).map((s) => s.url);
      await Promise.all(
        topUrls.map(async (u, idx) => {
          try {
            const page = await Promise.race([
              fetchAndExtract(u),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3200)),
            ]);
            if (page && page.content) {
              const target = sources.find((s) => s.url === u);
              if (target && page.title) target.title = page.title;
              extractedSnippets.push(`[Source ${idx + 1}: ${page.title} | ${u}]\n${page.content.slice(0, 2400)}`);
            }
          } catch {
            // non-fatal fetch error
          }
        })
      );
      writeNdjson(res, {
        type: 'step',
        id: 'read',
        status: 'done',
        detail: isZh ? `已精读 ${extractedSnippets.length} 篇网页正文` : `Extracted ${extractedSnippets.length} full pages`,
      });
    }

    writeNdjson(res, { type: 'step', id: 'synthesize', status: 'running' });

    // Stage 1 + 2: Millisecond Token Refinery Triage + Prompt DNA Injection (<5ms)
    const refineryPlan = prepareRefineryTurn({
      prompt,
      mode,
      needsWebSearch: willSearch,
      hasMedia: mediaAttachments.length > 0 || Boolean(attachmentText),
      isZh,
    });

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

    const attachmentBlock = attachmentText ? `\n\n[USER ATTACHED DOCUMENT / CONTEXT]\n${attachmentText}` : '';

    const baseSystemInstruction = buildConverterSystemInstruction({
      isZh,
      memories: recalledMemories,
      intent: plan.intent,
      complexity: plan.complexity,
    });
    const systemInstruction = `${baseSystemInstruction}${refineryPlan.injectedDnaBlock}`;

    const fullUserTurn = `${prompt}${sourceContextBlock}${attachmentBlock}`;

    const converter = createOneAiOutputConverter();
    let streamedOutput = '';
    let rawOutput = '';
    let totalTokens: number | undefined;
    let usedPrimaryNode: DiscoveredComputeNode =
      refineryPlan.rankedNodes[0] || {
        nodeId: 'one_node_flash_swift',
        codenameZh: 'ONE 智核 · 迅捷一号',
        codenameEn: 'ONE Core · Swift-1',
        transport: 'gemini_lite',
        internalModelRef: 'gemini-3.5-flash-lite',
        available: true,
        healthy: true,
        defaultStrengths: ['fast_chat'],
      };

    // Try ranked free Gemini nodes in ELO-sorted order (gemini-3.5-flash-lite with 503 retry -> gemini-4-hydrogen)
    const geminiCandidates = refineryPlan.rankedNodes.filter(
      (n) => (n.transport === 'gemini_lite' || n.transport === 'gemini_hydrogen') && isNodeHealthy(n.internalModelRef),
    );
    const useGeminiLane =
      Boolean(sharedAi) &&
      geminiCandidates.length > 0 &&
      !hasCustomKey &&
      (!requestedModel || requestedModel.startsWith('gemini'));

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

      const inputSteps = [
        ...history.map((h) => ({
          type: (h.role === 'user' ? 'user_input' : 'model_output') as any,
          content: [{ type: 'text' as const, text: h.content }],
        })),
        { type: 'user_input' as const, content: userContentBlocks },
      ];

      for (const candidate of geminiCandidates) {
        if (streamedOutput || converter.tripped) break;
        const modelRef = candidate.internalModelRef;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const stream = await sharedAi.interactions.create({
              model: modelRef,
              input:
                inputSteps.length > 1 || mediaAttachments.length > 0
                  ? (inputSteps as any)
                  : fullUserTurn,
              system_instruction: systemInstruction,
              tools: webSearchPref !== 'off' && sources.length === 0 && willSearch ? [{ type: 'google_search' }] : undefined,
              generation_config: {
                thinking_level:
                  candidate.transport === 'gemini_lite'
                    ? 'minimal'
                    : plan.complexity === 'deep'
                      ? 'medium'
                      : 'low',
              },
              stream: true,
              store: false,
            });

            for await (const event of stream as any) {
              if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event?.delta?.text) {
                const rawDelta = String(event.delta.text);
                rawOutput += rawDelta;
                const safeDelta = converter.push(rawDelta);
                if (safeDelta) {
                  streamedOutput += safeDelta;
                  writeNdjson(res, { type: 'delta', text: safeDelta });
                }
              } else if (event?.event_type === 'interaction.completed' && event?.interaction) {
                const steps = event.interaction.steps || [];
                const groundedSources: HubSourceItem[] = [];
                const seen = new Set(sources.map((s) => s.url));
                for (const step of steps) {
                  if (step?.type === 'model_output') {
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
                  writeNdjson(res, { type: 'sources', query: prompt, results: sources });
                  if (firstBatch) {
                    writeNdjson(res, {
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

            const tail = converter.flush();
            if (tail) {
              streamedOutput += tail;
              writeNdjson(res, { type: 'delta', text: tail });
            }
            if (converter.tripped && !streamedOutput) {
              const safeRefusal = converter.finalizeFullText(rawOutput);
              streamedOutput = safeRefusal;
              writeNdjson(res, { type: 'delta', text: safeRefusal });
            }
            if (streamedOutput) {
              usedPrimaryNode = candidate;
              markNodeSuccess(modelRef);
              break;
            }
          } catch (err: any) {
            const msg = String(err?.message || err);
            const isTransient = err?.status === 503 || /503|UNAVAILABLE/i.test(msg);
            if (!streamedOutput && isTransient && attempt === 0) {
              await new Promise((r) => setTimeout(r, 650));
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

    // Resilient fallback: if Interactions API did not yield output (e.g., on keys/regions where interactions beta is unavailable),
    // try direct streaming via sharedAi.models.generateContentStream with canonical Gemini models.
    if (!streamedOutput && !converter.tripped && sharedAi && !hasCustomKey) {
      const directModels = ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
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
        if (streamedOutput || converter.tripped) break;
        try {
          const directConverter = createOneAiOutputConverter();
          const directStream = await sharedAi.models.generateContentStream({
            model: directModel,
            contents: directContents as any,
            config: {
              systemInstruction,
            },
          });
          for await (const chunk of directStream as any) {
            const rawDelta = typeof chunk?.text === 'string' ? chunk.text : '';
            if (!rawDelta) continue;
            rawOutput += rawDelta;
            const safeDelta = directConverter.push(rawDelta);
            if (safeDelta) {
              streamedOutput += safeDelta;
              writeNdjson(res, { type: 'delta', text: safeDelta });
            }
          }
          const dTail = directConverter.flush();
          if (dTail) {
            streamedOutput += dTail;
            writeNdjson(res, { type: 'delta', text: dTail });
          }
          if (directConverter.tripped && !streamedOutput) {
            const safeRefusal = directConverter.finalizeFullText(rawOutput);
            streamedOutput = safeRefusal;
            writeNdjson(res, { type: 'delta', text: safeRefusal });
          }
          if (streamedOutput) {
            markNodeSuccess(directModel);
            break;
          }
        } catch (err: any) {
          markNodeFailure(directModel, String(err?.message || err), 45_000);
          if (!streamedOutput) rawOutput = '';
        }
      }
    }

    if (!streamedOutput && !converter.tripped && !hasCustomKey && oneAiRouter.hasAnyUsableEngine()) {
      try {
        const routerConverter = createOneAiOutputConverter();
        const unifiedMessages = [
          ...(systemInstruction ? [{ role: 'system' as const, content: systemInstruction }] : []),
          ...history.map((h) => ({ role: h.role as 'user' | 'assistant', content: h.content })),
          { role: 'user' as const, content: fullUserTurn },
        ];
        const routerRes = await oneAiRouter.executeUnifiedTurn({
          requestId: `hub_${Date.now().toString(36)}`,
          userId: null,
          subjectKey,
          userTier: 'free',
          prompt: fullUserTurn,
          messages: unifiedMessages,
          mode: willSearch ? 'research' : 'general',
          preferFastest: !willSearch && mediaAttachments.length === 0,
          reasoningEffort: plan.complexity === 'deep' ? 'medium' : 'low',
          stream: true,
          onDelta: (delta) => {
            rawOutput += delta;
            const safeDelta = routerConverter.push(delta);
            if (safeDelta) {
              streamedOutput += safeDelta;
              writeNdjson(res, { type: 'delta', text: safeDelta });
            }
          },
        });
        const rTail = routerConverter.flush();
        if (rTail) {
          streamedOutput += rTail;
          writeNdjson(res, { type: 'delta', text: rTail });
        }
        if (routerRes.success && !streamedOutput && routerRes.content) {
          const safeFull = routerConverter.finalizeFullText(routerRes.content);
          streamedOutput = safeFull;
          writeNdjson(res, { type: 'delta', text: safeFull });
        }
        if (routerRes.totalTokens) totalTokens = routerRes.totalTokens;
      } catch {
        // fallback cleanly to aiGateway below
      }
    }

    if (!streamedOutput && !converter.tripped) {
      const gatewayModelId = hasCustomKey
        ? 'custom'
        : requestedModel && !requestedModel.startsWith('gemini')
          ? requestedModel
          : aiGateway.getChatModelId();

      const fallbackConverter = createOneAiOutputConverter();
      const gwResult = await aiGateway.generateContent(
        gatewayModelId,
        fullUserTurn,
        systemInstruction,
        (token) => {
          rawOutput += token;
          const safeToken = fallbackConverter.push(token);
          if (safeToken) {
            streamedOutput += safeToken;
            writeNdjson(res, { type: 'delta', text: safeToken });
          }
        },
        history,
        undefined
      );

      const tail = fallbackConverter.flush();
      if (tail) {
        streamedOutput += tail;
        writeNdjson(res, { type: 'delta', text: tail });
      }
      if (fallbackConverter.tripped && !streamedOutput) {
        const safeRefusal = fallbackConverter.finalizeFullText(rawOutput);
        streamedOutput = safeRefusal;
        writeNdjson(res, { type: 'delta', text: safeRefusal });
      }

      if (!gwResult.success && !streamedOutput) {
        writeNdjson(res, {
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

    if (willSearch && sources.length > 0 && streamedOutput.length >= 160 && !/\[\d+\]/.test(streamedOutput)) {
      const sourcesSummary = sources.map((s) => `[${s.index}] ${s.title} (${s.url}): ${s.snippet}`).join('\n');
      const addendum = await refineResearchOutputIfNeeded({
        prompt,
        draft: streamedOutput,
        sourcesSummary,
        isZh,
      });
      if (addendum) {
        streamedOutput += addendum;
        writeNdjson(res, { type: 'delta', text: addendum });
      }
    }

    // Stage 3: Intelligent Tiered Elevation (complex tasks under `smart`, all under `max_refine`, or low-score `speed_first`)
    const draftBeforeElevation = converter.finalizeFullText(streamedOutput || rawOutput);
    const initialDraftScore = evaluateResponseQuality({
      prompt,
      answer: draftBeforeElevation,
      lane: refineryPlan.lane,
      hasSources: sources.length > 0,
    });
    const shouldElevate =
      !converter.tripped &&
      draftBeforeElevation.length >= 100 &&
      (refineryPlan.track === 'multi_elevate' ||
        (refineryPlan.strategy === 'speed_first' && initialDraftScore < 70));

    let secondaryNode: DiscoveredComputeNode | null = null;
    if (shouldElevate) {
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
      if (elevation.upgraded && elevation.upgradedAddendum) {
        secondaryNode = elevation.secondaryNode;
        streamedOutput += elevation.upgradedAddendum;
        writeNdjson(res, { type: 'delta', text: elevation.upgradedAddendum });
      }
    }

    const finalNormalized = converter.finalizeFullText(streamedOutput || rawOutput);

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

    const artifacts = extractArtifactsFromMarkdown(finalNormalized);
    for (const art of artifacts) {
      writeNdjson(res, { type: 'artifact', artifact: art });
    }

    const savedMemories = persistDirectHubMemories(subjectKey, prompt);
    if (savedMemories.length > 0) {
      writeNdjson(res, {
        type: 'memory_saved',
        items: savedMemories.map((m) => ({
          id: m.id,
          category: m.category,
          summary: m.summary,
        })),
      });
    }

    if (refinerySummary) {
      writeNdjson(res, {
        type: 'refinery_meta',
        lane: refineryPlan.lane,
        laneLabel: refineryPlan.laneLabelZh,
        track: refineryPlan.track,
        qualityGain: refinerySummary.qualityGain,
        distilledKind: refinerySummary.distilledKind,
      });
    }

    const finalElapsed = Date.now() - startedAt;
    const followupsList = buildFollowups(prompt, sources.length > 0, artifacts.length > 0, isZh);
    recordLaneResult((totalTokens ?? 0) > 0 ? 'gateway' : 'core-stream', finalElapsed, true);

    if (hubCacheKey && finalNormalized && artifacts.length === 0) {
      setCachedHubResponse(
        hubCacheKey,
        {
          text: finalNormalized,
          sources: sources.length > 0 ? sources : undefined,
          followups: followupsList,
          lane: (totalTokens ?? 0) > 0 ? 'gateway' : 'core-stream',
        },
        willSearch ? 3 * 60_000 : 12 * 60_000
      );
    }

    writeNdjson(res, { type: 'step', id: 'synthesize', status: 'done' });
    writeNdjson(res, {
      type: 'followups',
      items: followupsList,
    });
    writeNdjson(res, {
      type: 'done',
      model: 'ONE AI',
      tokens: totalTokens,
      durationMs: finalElapsed,
    });
    res.end();
  } catch (err: any) {
    recordLaneResult('core-stream', Date.now() - startedAt, false);
    writeNdjson(res, {
      type: 'error',
      error: sanitizeVisibleError(err?.message, isZh ? '请求执行中断，请稍后重试。' : 'Stream failed. Please try again.'),
    });
    res.end();
  }
}

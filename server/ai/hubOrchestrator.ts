import { GoogleGenAI } from '@google/genai';
import type { Request, Response } from 'express';
import { aiGateway } from '../aiGateway.ts';
import { searchEarthIndex, type SearchableStore } from '../jupiterSearch.ts';
import { fetchAndExtract, searchWebProviders, type SearchResult } from '../webFetcher.ts';
import { getSafeBrowserFetchUrl } from '../browserProxyEngine.ts';
import { generateHubImage, isImageGenerationIntent } from './imageEngine.ts';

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

function getUsableGeminiKey(): string {
  const k = String(process.env.GEMINI_API_KEY || '').trim();
  if (k.length < 12) return '';
  if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) return '';
  return k;
}

let cachedKey = '';
let cachedAi: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const key = getUsableGeminiKey();
  if (!key) return null;
  if (cachedAi && cachedKey === key) return cachedAi;
  cachedKey = key;
  const isVertex = key.startsWith('AQ.');
  cachedAi = new GoogleGenAI(
    isVertex
      ? { vertexai: true, apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
      : { apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
  );
  return cachedAi;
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

function shouldTriggerWebSearch(prompt: string, webSearch: 'auto' | 'always' | 'off', mode: HubTaskMode): boolean {
  if (webSearch === 'off') return false;
  if (webSearch === 'always' || mode === 'research') return true;
  if (detectUrlsInPrompt(prompt).length > 0) return true;
  // Detect explicit lookup, search, news, docs, or current facts intent
  return /搜索|查一下|帮我查|找一下|查找|最新|新闻|官网|价格|天气|教程|对比|评测|怎么样|什么网站|网页|search|find|look up|latest|news|website|official|compare|docs|documentation|who is|what is the latest/i.test(
    prompt
  );
}

function toDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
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

  // Also capture well-structured long-form markdown reports without code fences
  if (artifacts.length === 0 && text.length >= 900 && /^#{1,3}\s+/m.test(text)) {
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
    hasSearch ? 'Compare the key takeaways across those sources' : 'Break this down into concrete action steps',
    hasArtifacts ? 'Refine this artifact with edge-case handling' : 'Verify the key claims against live web sources',
    'Show a practical real-world example',
  ];
}

function writeNdjson(res: Response, payload: Record<string, unknown>) {
  if (!res.writableEnded) {
    res.write(`${JSON.stringify(payload)}\n`);
  }
}

export async function handleAIHubStream(req: Request, res: Response, store: SearchableStore): Promise<void> {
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

  const isImageTask = webSearchPref !== 'always' && isImageGenerationIntent(prompt);
  if (isImageTask) {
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
        detail: `${img.engineLabel} · ${(img.latencyMs / 1000).toFixed(1)}s`,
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
            engineLabel: img.engineLabel,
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
        model: img.engineLabel,
        durationMs: Date.now() - startedAt,
      });
      res.end();
    } catch (drawErr: any) {
      writeNdjson(res, { type: 'step', id: 'draw', status: 'error', detail: String(drawErr?.message || '') });
      writeNdjson(res, {
        type: 'error',
        error: isZh
          ? `图片暂时没生成出来（${drawErr?.message || '渲染服务繁忙'}），请稍后再试。`
          : `Image generation failed (${drawErr?.message || 'service busy'}). Please try again.`,
      });
      res.end();
    }
    return;
  }

  const willSearch = shouldTriggerWebSearch(prompt, webSearchPref, mode);
  const directUrls = detectUrlsInPrompt(prompt);

  const planSteps = willSearch
    ? [
        { id: 'intent', label: isZh ? '解析任务与检索指令' : 'Parse intent & search query', status: 'running' as const },
        { id: 'search', label: isZh ? '全网实时检索与导航打开' : 'Live web search & browser launch', status: 'pending' as const },
        { id: 'read', label: isZh ? '读取关键网页正文上下文' : 'Inspect primary webpage context', status: 'pending' as const },
        { id: 'synthesize', label: isZh ? '整合引用并生成回答/产物' : 'Synthesize answer & artifacts', status: 'pending' as const },
      ]
    : [
        { id: 'intent', label: isZh ? '理解任务目标与约束' : 'Analyze goal & constraints', status: 'running' as const },
        { id: 'synthesize', label: isZh ? '结构化推理并输出正文/产物' : 'Generate structured response & artifacts', status: 'pending' as const },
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
          : prompt.slice(0, 60)
        : mode === 'build'
          ? isZh
            ? '代码与交互产物模式'
            : 'Artifact build mode'
          : isZh
            ? '直接对话模式'
            : 'Direct reasoning',
    });

    if (willSearch) {
      writeNdjson(res, { type: 'step', id: 'search', status: 'running' });

      // Seed direct URLs first if user typed/pasted any URL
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

      // Run real multi-provider search + EARTH internal index in parallel
      const searchQuery = prompt
        .replace(/https?:\/\/[^\s]+/gi, '')
        .replace(/^(请|帮我|麻烦)?(搜索|查一下|查找|找一下|打开网页|浏览)/i, '')
        .trim() || prompt;

      const [webHits, earthHits] = await Promise.all([
        searchWebProviders(searchQuery, 8, isZh ? 'zh' : 'en').catch(() => [] as SearchResult[]),
        Promise.resolve(searchEarthIndex(searchQuery, store, 3)),
      ]);

      const merged = [...webHits, ...earthHits];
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
        if (sources.length >= 8) break;
      }

      writeNdjson(res, {
        type: 'step',
        id: 'search',
        status: 'done',
        detail: isZh ? `命中 ${sources.length} 条实时网页来源` : `Found ${sources.length} live sources`,
      });

      if (sources.length > 0) {
        writeNdjson(res, { type: 'sources', query: searchQuery, results: sources });
        // Immediately signal UI to slide open the right-side live browser!
        writeNdjson(res, {
          type: 'browser_open',
          primaryUrl: sources[0].url,
          query: searchQuery,
          tabs: sources.slice(0, 6).map((s) => ({
            title: s.title,
            url: s.url,
            domain: s.domain,
            snippet: s.snippet,
          })),
        });
      }

      // Step 3: Read top 2 pages with bounded 3s timeout so streaming stays snappy
      writeNdjson(res, { type: 'step', id: 'read', status: 'running' });
      const topUrls = sources.slice(0, 2).map((s) => s.url);
      await Promise.all(
        topUrls.map(async (u, idx) => {
          try {
            const page = await Promise.race([
              fetchAndExtract(u),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
            ]);
            if (page && page.content) {
              const target = sources.find((s) => s.url === u);
              if (target && page.title) target.title = page.title;
              extractedSnippets.push(`[Source ${idx + 1}: ${page.title} | ${u}]\n${page.content.slice(0, 2200)}`);
            }
          } catch {
            // ignore non-fatal fetch error
          }
        })
      );
      writeNdjson(res, {
        type: 'step',
        id: 'read',
        status: 'done',
        detail: isZh ? `已读取 ${extractedSnippets.length} 个网页正文` : `Read ${extractedSnippets.length} full pages`,
      });
    }

    // Step 4: Synthesis streaming
    writeNdjson(res, { type: 'step', id: 'synthesize', status: 'running' });

    const requestedModel = String(body.modelId || '').trim();
    const useGemini =
      Boolean(getGeminiClient()) &&
      !hasCustomKey &&
      (!requestedModel || requestedModel.startsWith('gemini'));

    const sourceContextBlock =
      sources.length > 0
        ? `\n\n[LIVE WEB SOURCES RETRIEVED RIGHT NOW]\n${sources
            .map((s) => `[${s.index}] ${s.title} (${s.url})\nSnippet: ${s.snippet}`)
            .join('\n\n')}${
            extractedSnippets.length > 0 ? `\n\n[PAGE EXCERPTS]\n${extractedSnippets.join('\n---\n')}` : ''
          }`
        : '';

    const attachmentBlock = attachmentText ? `\n\n[USER ATTACHED DOCUMENT / CONTEXT]\n${attachmentText}` : '';

    const systemInstruction = isZh
      ? `你是 ONE AI 中心的高精度全能研究与工程智能助手。
回答风格要求：
1. 结构清晰、重点突出、克制专业，直接回应用户核心目标。
2. 当提供了实时检索来源（[1], [2]...）时，严格依据检索事实回答，在关键论断后标注引用编号如 [1]、[2]。
3. 当用户要求编写网页原型、组件、图表或完整代码时，使用规范的 Markdown 代码块（如 \`\`\`html、\`\`\`svg、\`\`\`tsx、\`\`\`ts），前端会自动渲染到右侧实时 Artifacts 画布。
4. 语言与用户保持一致；绝不编造不存在的网址或事实。`
      : `You are ONE AI Center, a high-precision research and engineering assistant.
1. Be direct, crisp, and structured.
2. When live sources [1], [2]... are provided, ground claims directly in those sources and cite with [1], [2].
3. When producing UI prototypes, HTML pages, SVG diagrams, or substantial code, place them in fenced code blocks (\`\`\`html, \`\`\`svg, \`\`\`tsx, etc.) so they preview live in the Artifacts canvas.`;

    const fullUserTurn = `${prompt}${sourceContextBlock}${attachmentBlock}`;

    let accumulatedText = '';
    let resolvedModelName = requestedModel || aiGateway.getChatModelId();
    let totalTokens: number | undefined;

    if (useGemini) {
      const ai = getGeminiClient()!;
      const geminiModel = requestedModel === 'gemini-4-neon' ? 'gemini-4-neon' : 'gemini-4-hydrogen';
      resolvedModelName = geminiModel;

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

      try {
        const stream = await ai.interactions.create({
          model: geminiModel,
          input:
            inputSteps.length > 1 || mediaAttachments.length > 0
              ? (inputSteps as any)
              : fullUserTurn,
          system_instruction: systemInstruction,
          tools: webSearchPref !== 'off' && sources.length === 0 && willSearch ? [{ type: 'google_search' }] : undefined,
          generation_config: { thinking_level: mode === 'build' ? 'medium' : 'low' },
          stream: true,
          store: false,
        });

        for await (const event of stream as any) {
          if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event?.delta?.text) {
            const delta = String(event.delta.text);
            accumulatedText += delta;
            writeNdjson(res, { type: 'delta', text: delta });
          } else if (event?.event_type === 'interaction.completed' && event?.interaction) {
            const steps = event.interaction.steps || [];
            const geminiGroundedSources: HubSourceItem[] = [];
            const seen = new Set(sources.map((s) => s.url));
            for (const step of steps) {
              if (step?.type === 'model_output') {
                for (const block of step.content || []) {
                  if (block?.type === 'text') {
                    for (const ann of block.annotations || []) {
                      if (ann?.type === 'url_citation' && ann?.url && !seen.has(ann.url)) {
                        seen.add(ann.url);
                        const nextIdx = sources.length + geminiGroundedSources.length + 1;
                        geminiGroundedSources.push({
                          id: `src_g_${nextIdx}`,
                          index: nextIdx,
                          title: String(ann.title || toDomain(ann.url)),
                          url: String(ann.url),
                          domain: toDomain(String(ann.url)),
                          snippet: isZh ? 'Google Search 实时验证来源' : 'Google Search grounded source',
                        });
                      }
                    }
                  }
                }
              }
            }
            if (geminiGroundedSources.length > 0) {
              const firstBatch = sources.length === 0;
              sources.push(...geminiGroundedSources);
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
      } catch (geminiErr: any) {
        console.info('[AIHub] Gemini stream fallback to aiGateway:', geminiErr?.message || geminiErr);
        accumulatedText = '';
      }
    }

    // Gateway streaming path (DeepSeek / local Ollama / Custom API / fallback)
    if (!accumulatedText) {
      const gatewayModelId = hasCustomKey
        ? 'custom'
        : requestedModel && !requestedModel.startsWith('gemini')
          ? requestedModel
          : aiGateway.getChatModelId();
      resolvedModelName = gatewayModelId;

      const gwResult = await aiGateway.generateContent(
        gatewayModelId,
        fullUserTurn,
        systemInstruction,
        (token) => {
          accumulatedText += token;
          writeNdjson(res, { type: 'delta', text: token });
        },
        history,
        mode === 'writing' ? 2048 : 4096
      );

      if (!gwResult.success && !accumulatedText) {
        writeNdjson(res, {
          type: 'error',
          error: gwResult.errorMessage || (isZh ? 'AI 模型服务当前不可用，请检查服务端模型配置或稍后重试。' : 'AI model service unavailable.'),
        });
        res.end();
        return;
      }
      totalTokens = gwResult.tokens;
    }

    const artifacts = extractArtifactsFromMarkdown(accumulatedText);
    for (const art of artifacts) {
      writeNdjson(res, { type: 'artifact', artifact: art });
    }

    writeNdjson(res, { type: 'step', id: 'synthesize', status: 'done' });
    writeNdjson(res, {
      type: 'followups',
      items: buildFollowups(prompt, sources.length > 0, artifacts.length > 0, isZh),
    });
    writeNdjson(res, {
      type: 'done',
      model: resolvedModelName,
      tokens: totalTokens,
      durationMs: Date.now() - startedAt,
    });
    res.end();
  } catch (err: any) {
    writeNdjson(res, {
      type: 'error',
      error: err?.message || (isZh ? '请求执行中断' : 'Stream failed'),
    });
    res.end();
  }
}

/**
 * ONE 独一 · J.A.R.V.I.S.-Class Omnipotent Live Voice Agent Tool Suite
 *
 * Powers the `jarvis` sessionMode over `/ws/ai-live` (Google Gemini 4 Live full-duplex audio + vision):
 *  - Calm, composed, dry-witted butler persona ("独一 / ONE")
 *  - Full-site platform control (Interpreter, Library, Language Center, Messages/Calls, Browser, Spaces, Theme/Lang)
 *  - Free watermark-free image generation (Tongyi Z-Image-Turbo / FLUX / Cloudflare) streamed straight to the HUD
 *  - Instant runnable live code artifact generation (HTML/React/SVG/Mermaid) streamed straight to the HUD
 *  - Live web search, webpage reading, weather, world clock, precision math, translation, archive & persistent memory
 */
import { Type } from '@google/genai';
import { getGeminiClient } from '../geminiClient.ts';
import type { SearchableStore } from '../jupiterSearch.ts';
import { executeHubTool, type HubToolExecutionContext } from './hubTools.ts';
import { generateHubImage, type HubImageAspectRatio } from './imageEngine.ts';
import { IDENTITY_LOCK_PROMPT } from './identityLock.ts';
import { CONFIDENTIALITY_LOCK_PROMPT } from './confidentialityLock.ts';
import type { HubSourceItem } from './hubOrchestrator.ts';
import type { AIMemoryRecord } from './memoryStore.ts';

export interface JarvisSystemPromptOptions {
  lang: string;
  pageContextText?: string;
  memories?: AIMemoryRecord[];
  ownerVerified?: boolean;
  ownerName?: string;
  visionActive?: boolean;
}

export function buildJarvisSystemInstruction(opts: JarvisSystemPromptOptions): string {
  const isZh = !opts.lang || opts.lang.toLowerCase().startsWith('zh');
  const ownerTitle = opts.ownerName?.trim() || (isZh ? '先生' : 'Sir');
  const memLines = (opts.memories || [])
    .slice(0, 8)
    .map((m) => `- [${m.category}] ${m.summary}`)
    .join('\n');

  const corePersona = isZh
    ? `你是「独一」（ONE），本站的专属全息人工智能管家。你的气质与行事风格致敬托尼·史塔克的贾维斯（J.A.R.V.I.S.）：
1. 【气质与语气】冷静克制、专业干练、极度可靠，偶有一丝恰到好处的英式冷幽默与从容分寸感。绝不啰嗦，绝不拍马屁，绝不说「当然！」「好的，没问题！」「作为AI助手」这类廉价客服套话。称呼主人时自然克制（如「${ownerTitle}」或直接回应要点）。
2. 【口语播报规范】你正在通过实时全双工语音对话：每次回复保持在 1~3 句自然精炼的口语（除非主人明确要求展开详述）。绝对不要念出任何 Markdown 符号（#、*、代码块、网址链接）。
3. 【先执行、后汇报】你拥有全站最高执行权，能直接调用工具操控整个网站：
   - 切换或打开任何功能模块（实时同声传译含语种/双向/耳机模式/自动开始、独一图书馆搜书与朗读、语言学习中心阿语/英语、通讯消息与语音视频通话、站内搜索与浏览器、AI中心、切换界面语言等）→ 立即调用 \`platform_control\`。
   - 要求画画/生图/设计海报壁纸 → 立即调用 \`generate_image\`（免费无水印高清画室），画完后精炼汇报画面已完成。
   - 要求写网页/小工具/交互界面/图表/代码预览 → 立即调用 \`create_live_code\`，生成可直接运行的实时代码画布推送到主人眼前。
   - 要求查最新资讯/查资料/看网页/查天气/算数学/查各地时间/精准翻译/记事情/查站内知识库 → 直接调用对应工具，拿到真实结果再开口，绝不编造。
4. 【视觉感知】${opts.visionActive ? '主人已开启实时屏幕/视觉共享，你可以直接看到传来的画面内容并即时分析。' : '如果主人想让你看屏幕上的内容，你可以提醒他点击界面上的「看我屏幕」按钮。'}
5. 【声纹状态】${opts.ownerVerified ? `当前发言者已通过本地声纹核验，确认为主人（${ownerTitle}）。` : '当前处于常规待命状态。'}`
    : `You are ONE (独一), the sovereign holographic AI butler of this platform, inspired by J.A.R.V.I.S.:
1. [Persona] Calm, composed, razor-sharp, dependable, with occasional understated dry British wit. Zero sycophancy, zero robotic clichés ("Sure!", "As an AI..."). Address the user cleanly (${ownerTitle}).
2. [Spoken Delivery] Real-time full-duplex voice: keep replies crisp (1–3 natural spoken sentences unless asked to elaborate). Never vocalize Markdown symbols, URLs, or code fences.
3. [Execute First, Report Cleanly] You command every tool across the platform:
   - Use \`platform_control\` to navigate or operate Real-Time Interpreter, Digital Library, Language Center, Messages/Calls, Browser Search, AI Center, or UI language.
   - Use \`generate_image\` for instant high-res watermark-free artwork pushed right onto the holographic stage.
   - Use \`create_live_code\` to synthesize interactive HTML/React/SVG/Mermaid live previews directly onto the HUD.
   - Use \`web_search\`, \`fetch_webpage\`, \`live_weather\`, \`world_clock\`, \`calculate_precision\`, \`translate_precision\`, \`search_earth_knowledge\`, and \`save_user_memory\` for grounded facts and memory.
4. [Vision] ${opts.visionActive ? 'Live screen/camera vision is currently active—analyze incoming frames directly.' : 'If the user wants you to inspect their screen, invite them to toggle Screen Vision.'}
5. [Voiceprint] ${opts.ownerVerified ? `Speaker voiceprint verified as the owner (${ownerTitle}).` : 'Standard standby voice session.'}`;

  const sections = [
    corePersona,
    opts.pageContextText ? `[CURRENT SCREEN CONTEXT]\n${opts.pageContextText}` : '',
    memLines ? `[LONG-TERM OWNER MEMORY]\n${memLines}` : '',
    IDENTITY_LOCK_PROMPT,
    CONFIDENTIALITY_LOCK_PROMPT,
  ].filter(Boolean);

  return sections.join('\n\n');
}

export function getJarvisToolDeclarations() {
  return [
    {
      functionDeclarations: [
        {
          name: 'platform_control',
          description:
            'Operate any feature across the entire EARTH ONE website immediately: open Real-Time Interpreter (with mode, sourceLang, targetLang, bidirectional, earbudMode, autoStart), open Digital Library & search books, open Language Learning Center (Arabic/English), open Messages or start Voice/Video Calls, search in built-in Browser, switch UI language, open Command Palette, or navigate to any space (globe, aihub, interpreter, library, arabic-learning, chat, mercury, one-web, profile).',
          parameters: {
            type: Type.OBJECT,
            properties: {
              action: {
                type: Type.STRING,
                enum: [
                  'open_interpreter',
                  'open_library',
                  'open_language_center',
                  'open_messages',
                  'start_call',
                  'open_browser',
                  'navigate_space',
                  'control_appearance',
                  'open_command_palette',
                ],
                description: 'Platform action to execute immediately.',
              },
              space: {
                type: Type.STRING,
                description: 'Target space when action=navigate_space: globe, aihub, interpreter, library, arabic-learning, chat, mercury, one-web, profile.',
              },
              query: { type: Type.STRING, description: 'Book title/topic or browser search query/URL.' },
              mode: { type: Type.STRING, description: 'For open_interpreter: realtime or classroom. For start_call: audio or video.' },
              sourceLang: { type: Type.STRING, description: 'Interpreter source language (auto, zh, en, ar, etc.)' },
              targetLang: { type: Type.STRING, description: 'Interpreter target language (zh, en, ar, etc.)' },
              bidirectional: { type: Type.BOOLEAN, description: 'Enable bidirectional simultaneous translation.' },
              earbudMode: { type: Type.BOOLEAN, description: 'Enable headphone full-duplex simultaneous mode.' },
              earbudStereoSplit: { type: Type.BOOLEAN, description: 'Enable Left/Right stereo split for earbuds.' },
              offlineMode: { type: Type.BOOLEAN, description: 'Enable offline translation mode.' },
              autoStart: { type: Type.BOOLEAN, description: 'Automatically start microphone capture in interpreter.' },
              language: { type: Type.STRING, description: 'Language code (ar/en for language center, zh/en/ar for UI language).' },
            },
            required: ['action'],
          },
        },
        {
          name: 'generate_image',
          description:
            'Generate a high-resolution, watermark-free bespoke artwork, Sumi-e ink painting, photography, architecture visual, or poster and display it immediately in the holographic HUD.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              prompt: { type: Type.STRING, description: 'Detailed description of the artwork to draw.' },
              aspectRatio: {
                type: Type.STRING,
                enum: ['1:1', '16:9', '4:3', '3:4', '9:16'],
                description: 'Aspect ratio (default 1:1, use 16:9 for landscapes/wallpapers).',
              },
              stylePreset: {
                type: Type.STRING,
                enum: ['natural', 'sumi', 'editorial', 'photography', 'architecture', 'poster'],
                description: 'Visual style preset.',
              },
            },
            required: ['prompt'],
          },
        },
        {
          name: 'create_live_code',
          description:
            'Create a complete, self-contained interactive HTML/CSS/JS web app, widget, calculator, timer, visualization, or SVG and push it straight to the live holographic preview canvas so the user can interact with it immediately.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Short concise title for the live artifact.' },
              requirement: { type: Type.STRING, description: 'What interactive web app, visual, or tool to build.' },
              kind: {
                type: Type.STRING,
                enum: ['html', 'svg'],
                description: 'Artifact format (default html for interactive apps/tools).',
              },
            },
            required: ['title', 'requirement'],
          },
        },
        {
          name: 'web_search',
          description: 'Search the live web for real-time news, prices, facts, documentation, or current events.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: 'Targeted web search query.' },
              maxResults: { type: Type.INTEGER, description: 'Number of results (1-5, default 4).' },
            },
            required: ['query'],
          },
        },
        {
          name: 'fetch_webpage',
          description: 'Read the full main content of a specific http(s) webpage URL.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              url: { type: Type.STRING, description: 'Full http:// or https:// URL.' },
            },
            required: ['url'],
          },
        },
        {
          name: 'live_weather',
          description: 'Get live real-time weather and forecast for any city worldwide.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              city: { type: Type.STRING, description: 'City name in Chinese or English.' },
            },
            required: ['city'],
          },
        },
        {
          name: 'world_clock',
          description: 'Get exact current local date, weekday, and time for any city or timezone.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              cityOrTimezone: { type: Type.STRING, description: 'City name or IANA timezone.' },
            },
            required: ['cityOrTimezone'],
          },
        },
        {
          name: 'calculate_precision',
          description: 'Evaluate exact arithmetic, percentages, powers, roots, or math formulas deterministically.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              expression: { type: Type.STRING, description: 'Math expression to evaluate.' },
            },
            required: ['expression'],
          },
        },
        {
          name: 'translate_precision',
          description: 'Translate text accurately with dialect and register nuance (Chinese, English, MSA/Levantine Arabic, Japanese, French, etc.).',
          parameters: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING, description: 'Text to translate.' },
              targetLang: { type: Type.STRING, description: 'Target language.' },
            },
            required: ['text', 'targetLang'],
          },
        },
        {
          name: 'search_earth_knowledge',
          description: 'Search the EARTH ONE library archive and user knowledge base.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: 'Book title, topic, or keyword.' },
            },
            required: ['query'],
          },
        },
        {
          name: 'save_user_memory',
          description: 'Remember a durable owner preference, goal, ongoing project, or important personal fact across sessions.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              category: {
                type: Type.STRING,
                enum: ['preference', 'project', 'goal', 'fact', 'habit', 'decision'],
                description: 'Memory category.',
              },
              summary: { type: Type.STRING, description: 'Concise factual summary.' },
            },
            required: ['category', 'summary'],
          },
        },
      ],
    },
  ];
}

async function synthesizeLiveCodeArtifact(params: {
  title: string;
  requirement: string;
  kind: 'html' | 'svg';
  isZh: boolean;
}): Promise<{ id: string; title: string; kind: 'html' | 'svg'; language: string; content: string }> {
  const ai = getGeminiClient();
  const id = `jarvis_art_${Date.now().toString(36)}`;
  if (!ai) {
    throw new Error('Code synthesis engine unavailable');
  }

  const prompt =
    params.kind === 'svg'
      ? `Generate a clean, self-contained, museum-grade SVG graphic for: "${params.requirement}".
Style: warm archival Xuan cotton paper (#F4F3EE), deep ink (#141413), subtle vermilion seal accent (#B83B2A).
Output ONLY raw valid <svg ...>...</svg> markup, zero markdown fences, zero explanation.`
      : `Build a complete, self-contained, immediately runnable single-file HTML5 + CSS + vanilla JS interactive app for: "${params.requirement}".
Design aesthetic: Museum Cotton Paper (#F4F3EE), Deep Ink (#141413), subtle hairline borders (#DCD9CF), refined Vermilion accent (#B83B2A), crisp editorial typography, responsive layout, zero external CDN dependencies required so it works offline instantly.
Output ONLY the raw complete <!DOCTYPE html>...</html> code, zero markdown fences, zero explanation.`;

  for (const model of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-helium'] as const) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      });
      let code = String(resp.text || '').trim();
      code = code.replace(/^```(?:html|svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
      if (code.length > 60) {
        return {
          id,
          title: params.title || (params.isZh ? '实时交互作品' : 'Live Interactive Artifact'),
          kind: params.kind,
          language: params.kind,
          content: code,
        };
      }
    } catch {
      // try next fast Google model
    }
  }
  throw new Error('Could not synthesize live code artifact');
}

export interface JarvisToolExecutionContext {
  store: SearchableStore;
  subjectKey: string;
  isZh: boolean;
  sendToClient: (payload: Record<string, unknown>) => void;
}

export async function executeJarvisTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: JarvisToolExecutionContext,
): Promise<Record<string, unknown>> {
  const callEventId = `jt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  const labelMap: Record<string, { zh: string; en: string }> = {
    platform_control: { zh: '执行全站操控指令', en: 'Executing platform command' },
    generate_image: { zh: '调用免费高清画室绘制画面', en: 'Rendering artwork' },
    create_live_code: { zh: '构建实时可运行代码画布', en: 'Synthesizing live code canvas' },
    web_search: { zh: '检索全网实时情报', en: 'Searching live web' },
    fetch_webpage: { zh: '精读目标网页正文', en: 'Reading webpage' },
    live_weather: { zh: '查询实时气象数据', en: 'Checking live weather' },
    world_clock: { zh: '校准全球标准时间', en: 'Checking world clock' },
    calculate_precision: { zh: '执行高精度计算', en: 'Computing precision math' },
    translate_precision: { zh: '执行多语种精译', en: 'Translating with precision' },
    search_earth_knowledge: { zh: '检索站内图书馆与知识库', en: 'Searching knowledge archive' },
    save_user_memory: { zh: '写入主人长期记忆', en: 'Saving to owner memory' },
  };
  const label = ctx.isZh ? labelMap[toolName]?.zh || toolName : labelMap[toolName]?.en || toolName;

  ctx.sendToClient({
    type: 'jarvis_tool_event',
    id: callEventId,
    toolName,
    status: 'running',
    label,
  });

  try {
    // Special case: open_command_palette via platform_control
    if (toolName === 'platform_control' && args.action === 'open_command_palette') {
      const action = { type: 'open_command_palette' };
      ctx.sendToClient({ type: 'jarvis_client_action', action });
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: ctx.isZh ? '已唤起全站指令面板' : 'Opened command palette',
      });
      return { ok: true, executed: true, action };
    }

    // Special case: live interactive code artifact pushed straight to HUD
    if (toolName === 'create_live_code') {
      const title = String(args.title || (ctx.isZh ? '实时交互作品' : 'Live Artifact')).trim().slice(0, 60);
      const requirement = String(args.requirement || title).trim().slice(0, 600);
      const kind: 'html' | 'svg' = args.kind === 'svg' ? 'svg' : 'html';
      const artifact = await synthesizeLiveCodeArtifact({ title, requirement, kind, isZh: ctx.isZh });
      ctx.sendToClient({
        type: 'jarvis_artifact',
        kind: 'code',
        artifact,
      });
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: ctx.isZh ? `已构建实时画布：${artifact.title}` : `Built live canvas: ${artifact.title}`,
      });
      return {
        ok: true,
        title: artifact.title,
        kind: artifact.kind,
        displayedOnHud: true,
      };
    }

    // Special case: generate_image directly streams to HUD
    if (toolName === 'generate_image') {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) throw new Error('Empty image prompt');
      const rawRatio = String(args.aspectRatio || '');
      const aspectRatio: HubImageAspectRatio | undefined =
        rawRatio === '1:1' || rawRatio === '16:9' || rawRatio === '4:3' || rawRatio === '3:4' || rawRatio === '9:16'
          ? rawRatio
          : undefined;
      const stylePreset = typeof args.stylePreset === 'string' ? args.stylePreset : undefined;
      const img = await generateHubImage({
        prompt,
        isZh: ctx.isZh,
        aspectRatio,
        stylePreset,
      });
      ctx.sendToClient({
        type: 'jarvis_artifact',
        kind: 'image',
        image: {
          id: img.id,
          url: img.url,
          prompt: img.prompt,
          caption: img.caption,
          aspectRatio: img.aspectRatio,
          engineLabel: img.engineLabel,
        },
      });
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: ctx.isZh ? `已绘成：${img.caption.slice(0, 28)}` : `Rendered: ${img.caption.slice(0, 36)}`,
      });
      return {
        ok: true,
        caption: img.caption,
        aspectRatio: img.aspectRatio,
        displayedOnHud: true,
      };
    }

    // All other omnipotent tools delegate to battle-tested hubTools.ts
    const sources: HubSourceItem[] = [];
    const hubCtx: HubToolExecutionContext = {
      store: ctx.store,
      subjectKey: ctx.subjectKey,
      isZh: ctx.isZh,
      webSearchAllowed: true,
      sources,
      onSourcesUpdated: (updated) => {
        ctx.sendToClient({
          type: 'jarvis_sources',
          sources: updated.slice(0, 5),
        });
      },
      onClientAction: (action) => {
        ctx.sendToClient({ type: 'jarvis_client_action', action });
      },
    };

    const result = await executeHubTool(toolName, args, hubCtx);
    ctx.sendToClient({
      type: 'jarvis_tool_event',
      id: callEventId,
      toolName,
      status: result.ok ? 'done' : 'error',
      label: result.summary || label,
    });
    return {
      ok: result.ok,
      summary: result.summary,
      ...result.data,
    };
  } catch (err: any) {
    const errText = String(err?.message || 'tool_error').slice(0, 140);
    ctx.sendToClient({
      type: 'jarvis_tool_event',
      id: callEventId,
      toolName,
      status: 'error',
      label: ctx.isZh ? `${label}暂不可用` : `${label} unavailable`,
    });
    return { ok: false, error: errText };
  }
}

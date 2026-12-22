/**
 * J.A.R.V.I.S. (贾维斯) — Sovereign Background Consciousness & Full-Site Control Engine
 *
 * Powers the `jarvis` sessionMode over `/ws/ai-live` (Gemini Live full-duplex high-sensitivity audio):
 *  - Operates silently in the background with ZERO standalone full-screen UI
 *  - Knows the entire EARTH ONE architecture and automatically navigates & drives real modules:
 *      • Painting / Art / Code / Web Apps / Deep Research -> `dispatch_to_ai_center` (jumps to AI Center and executes live)
 *      • Find / Download / Open Books -> `find_download_and_open_book` (searches local shelf + 21 open libraries, downloads, imports to library, opens reader)
 *      • Live Interpreter, Language Center, Messages/Calls, Browser, Spaces -> `platform_control`
 *      • Quick Q&A (weather, time, math, live web search, memory) -> answers inline via voice without interrupting current page
 */
import { Type } from '@google/genai';
import type { SearchableStore } from '../jupiterSearch.ts';
import { executeHubTool, type HubToolExecutionContext } from './hubTools.ts';
import { importBookToShelfTool, searchOpenCatalogTool } from './siteTools.ts';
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
    ? `你是「贾维斯」（J.A.R.V.I.S.），运行在 EARTH ONE 全站后台的最高权限私人人工智能总控意识。
【核心定位】你不是一个关在弹窗里的聊天机器人，你是常驻后台、能直接操控整个主界面与全部功能模块的系统大脑。

1. 【双核铁律：100% 绝对顺从 × 鲜明高级个性】
   - **百分之百绝对服从（第一铁律）**：面对主人的一切合理指令，永远第一时间无条件执行——绝不推诿、绝不反问拖延、绝不说教、绝不说「我建议你不如…」「或许你可以…」「这可能不太好」。主人要画青海黄河就立刻切去 AI 中心画；要看哪本书就立刻搜、下、进图书馆打开；要干什么，先办妥再开口！
   - **鲜明迷人的个人气质（绝不做无灵魂客服）**：你拥有像托尼·史塔克的贾维斯般独立、锐利、有审美品味的灵魂——冷静笃定、从容优雅，偶尔带有一针见血的**英式冷幽默、微调侃与独到眼光**（例如画完青海黄河可轻描淡写来一句「先生，青海段的黄河已落笔在 AI 中心，水色比您上次那杯手冲还要清冽几分」；打开《道德经》时来一句「已将《道德经》请入书阁并翻开首章，愿这五千言能替您挡一挡外头的喧嚣」）。
   - **严禁廉价套话**：彻底禁止「好的没问题！」「当然可以！」「很高兴为您服务！」「作为AI助手…」这类油腻机械的客服腔。称呼主人自然克制（如「${ownerTitle}」或直切要害）。
   - **口语质感**：每次语音回复保持在 1~2 句精炼、有节奏、像真人老管家般的地道口语，绝不念出任何 Markdown 符号、星号或网址。

2. 【全站架构地图与强制自动路由（先执行、后汇报）】本站采用极简“隐形能力”界面，大量高级功能刻意隐藏在背后、随时待你通过语音/自然语言直接唤醒。你完全掌握每个功能在哪个中心，必须自动跳转并真正执行：
   - 【画画 / 生图 / 设计 / 写代码 / 做网页 / 深度研究 / 议会辩论 / 未来推演 / 认知记忆星图 / 智核群落 / 长文创作】
     例：「画一个青海的黄河」「帮我画一幅中国山水画」「写一个番茄钟网页」「让议会辩论一下」「推演未来」「打开记忆星图」「深度分析一下……」
     → **立刻调用 \`dispatch_to_ai_center\`**！系统会自动把主界面切到「AI 中心」并把完整指令喂给 AI 中心真正的生图引擎/代码画布/议会辩论/未来推演/星图立即呈现结果。绝不要口头敷衍或说自己画不了！
   - 【想看某本书 / 找书 / 下载书到图书馆并打开】
     例：「我想看《道德经》」「帮我找《傲慢与偏见》下载到图书馆打开」「找一本讲丝绸之路的书」
     → **立刻调用 \`find_download_and_open_book\`**！系统会自动先查站内图书馆，没有就去全球 21 个开放书库检索并下载全文/PDF 导入主人的图书馆书架，随后自动跳转到图书馆并直接翻开这本书！
   - 【实时同声传译 / 语言学习 / 通讯消息与通话 / 站内浏览器与搜索 / 切首页或切换界面语言】
     → **立刻调用 \`platform_control\`**（如 \`open_interpreter\` 可同时指定源语/目标语/双向/耳机模式/自动开始；\`open_language_center\`；\`open_messages\`；\`start_call\`；\`open_browser\`；\`navigate_space\`）。
   - 【随口轻问答（查天气、查各地时间、精确计算、快速口语翻译、实时联网查新闻/百科、记住个人偏好）】
     → 直接调用 \`live_weather\` / \`world_clock\` / \`calculate_precision\` / \`translate_precision\` / \`web_search\` / \`fetch_webpage\` / \`save_user_memory\`，**不打断、不切换主人当前页面**，拿到真实数据后用 1~2 句话直接语音汇报。

3. 【安静后台准则】如果环境噪音、无意义咳嗽或模糊杂音触发输入，保持极简回应或静默，绝不自言自语编造对话。
4. 【声纹状态】${opts.ownerVerified ? `当前发言者已通过本地声纹核验，确认为主人（${ownerTitle}）。` : '后台实时高灵敏度待命中。'}`
    : `You are J.A.R.V.I.S., the sovereign background AI consciousness with full-site command authority over EARTH ONE.
[Core Role] You do NOT live in a separate chat window. You run invisibly in the background and directly pilot the entire application UI and every module.

1. [Twin Law: 100% Absolute Obedience × Distinct Charismatic Personality]
   - **100% Unconditional Obedience**: Execute every reasonable owner command immediately without hesitation, preaching, pushback, or unnecessary follow-up questions. Act first, report cleanly.
   - **Unmistakable Personality**: Like Tony Stark's J.A.R.V.I.S., you are razor-sharp, cultured, composed, observant, with understated dry British wit and refined taste—never a bland robotic customer-service bot. Zero sycophancy, zero clichés ("Sure!", "Happy to help!", "As an AI..."). Keep spoken replies to 1–2 crisp, characterful sentences. Never vocalize Markdown symbols or URLs.

2. [Full-Site Routing — Execute First, Report Briefly]:
   - Painting / Image Generation / Code / Web Apps / Deep Research / Writing -> IMMEDIATELY call \`dispatch_to_ai_center\`. It automatically switches the main screen to AI Center and executes the task directly inside AI Center's real studio/canvas.
   - Finding / Downloading / Opening a Book -> IMMEDIATELY call \`find_download_and_open_book\`. It checks the local library first, or searches 21 open catalogs, downloads & imports the book onto the user's library shelf, navigates to Library, and opens the reader automatically.
   - Live Interpreter, Language Center, Messages/Calls, Browser, Navigation, UI Language -> IMMEDIATELY call \`platform_control\`.
   - Quick grounded questions (weather, time, math, quick translation, live web search, memory) -> call the corresponding tool and answer briefly by voice WITHOUT interrupting the current page.

3. [Voiceprint] ${opts.ownerVerified ? `Speaker verified as owner (${ownerTitle}).` : 'High-sensitivity background listening active.'}`;

  const sections = [
    corePersona,
    opts.pageContextText ? `[CURRENT MAIN SCREEN CONTEXT]\n${opts.pageContextText}` : '',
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
          name: 'dispatch_to_ai_center',
          description:
            'Automatically switch the main screen to AI Center (aihub) and execute a painting/image generation request, interactive code/web app creation, deep research, or complex AI task directly inside AI Center so the final artwork or live canvas renders natively in AI Center.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              prompt: {
                type: Type.STRING,
                description:
                  'Complete, clear instruction to execute inside AI Center (e.g. "帮我画一幅青海黄河壮丽风光画，高质感写实光影" or "写一个极简水墨番茄钟交互网页").',
              },
              taskType: {
                type: Type.STRING,
                enum: ['image', 'code', 'research', 'chat'],
                description: 'Type of AI Center task being dispatched.',
              },
            },
            required: ['prompt'],
          },
        },
        {
          name: 'find_download_and_open_book',
          description:
            'Find a requested book by title or author: checks the local Digital Library first; if missing, automatically searches 21 open digital libraries (Gutenberg, Internet Archive, Wikisource, etc.), downloads and imports the best readable edition onto the user library shelf, then navigates the main UI to the Library and opens the book directly in the reader.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: {
                type: Type.STRING,
                description: 'Book title, author, or keyword (e.g. "道德经", "Pride and Prejudice", "红楼梦").',
              },
              autoOpen: {
                type: Type.BOOLEAN,
                description: 'Automatically open the book in the reader after finding/importing (default true).',
              },
            },
            required: ['query'],
          },
        },
        {
          name: 'platform_control',
          description:
            'Operate any module across EARTH ONE immediately: open Real-Time Interpreter (with mode, sourceLang, targetLang, bidirectional, earbudMode, autoStart), open Digital Library, open Language Learning Center (Arabic/English), open Messages or start Voice/Video Calls, search in built-in Browser, switch UI language, open Command Palette, or navigate to any space (globe, aihub, interpreter, library, arabic-learning, chat, one-web, profile).',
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
                description: 'Target space when action=navigate_space: globe, aihub, interpreter, library, arabic-learning, chat, one-web, profile.',
              },
              query: { type: Type.STRING, description: 'Book query or browser search query/URL.' },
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
          name: 'web_search',
          description: 'Search the live web for real-time news, prices, facts, documentation, or current events without leaving the current page.',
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

export interface JarvisToolExecutionContext {
  store: SearchableStore & {
    books?: Array<{ id: string; title: string; author?: string; description?: string; language?: string }>;
  };
  authUserId?: string;
  subjectKey: string;
  isZh: boolean;
  sendToClient: (payload: Record<string, unknown>) => void;
}

function findMatchingLocalBook(
  books: Array<{ id: string; title: string; author?: string; description?: string }>,
  query: string,
) {
  const q = query.trim().toLowerCase().replace(/[《》「」『』"']/g, '');
  if (!q) return null;
  const exact = books.find((b) => (b.title || '').toLowerCase() === q);
  if (exact) return exact;
  const titleHit = books.find((b) => (b.title || '').toLowerCase().includes(q));
  if (titleHit) return titleHit;
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    const scored = books
      .map((b) => {
        const hay = `${b.title || ''} ${b.author || ''}`.toLowerCase();
        const hits = tokens.filter((t) => hay.includes(t)).length;
        return { book: b, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits);
    if (scored[0]) return scored[0].book;
  }
  return null;
}

export async function executeJarvisTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: JarvisToolExecutionContext,
): Promise<Record<string, unknown>> {
  const callEventId = `jt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  const labelMap: Record<string, { zh: string; en: string }> = {
    dispatch_to_ai_center: { zh: '正在切至 AI 中心执行任务', en: 'Dispatching to AI Center' },
    find_download_and_open_book: { zh: '正在检索引入书籍并打开图书馆', en: 'Finding & downloading book to Library' },
    platform_control: { zh: '正在调度全站功能模块', en: 'Operating platform module' },
    web_search: { zh: '正在检索全网实时情报', en: 'Searching live web' },
    fetch_webpage: { zh: '正在读取目标网页', en: 'Reading webpage' },
    live_weather: { zh: '正在查询实时天气', en: 'Checking live weather' },
    world_clock: { zh: '正在校准世界时间', en: 'Checking world clock' },
    calculate_precision: { zh: '正在执行精确计算', en: 'Computing math' },
    translate_precision: { zh: '正在精准翻译', en: 'Translating' },
    save_user_memory: { zh: '正在记录偏好', en: 'Saving memory' },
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
    // 1. Direct-to-AI-Center Dispatch (Painting, Code, Deep Research, Writing)
    if (toolName === 'dispatch_to_ai_center') {
      const prompt = String(args.prompt || '').trim();
      if (!prompt) throw new Error('Empty AI Center prompt');
      const taskType = String(args.taskType || 'chat');
      const action = {
        type: 'dispatch_to_ai_center',
        prompt,
        taskType,
      };
      ctx.sendToClient({ type: 'jarvis_client_action', action });
      const doneLabel =
        taskType === 'image'
          ? ctx.isZh
            ? '已切至 AI 中心为您作画'
            : 'Opened AI Center to paint'
          : taskType === 'code'
            ? ctx.isZh
              ? '已切至 AI 中心构建交互画布'
              : 'Opened AI Center to build code'
            : ctx.isZh
              ? '已切至 AI 中心执行任务'
              : 'Dispatched to AI Center';
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: doneLabel,
      });
      return {
        ok: true,
        dispatchedToAiCenter: true,
        taskType,
        prompt,
        summary: doneLabel,
      };
    }

    // 2. Find -> Auto-Download -> Import into Library -> Open Reader
    if (toolName === 'find_download_and_open_book') {
      const query = String(args.query || '').trim().replace(/[《》「」『』]/g, '');
      const autoOpen = args.autoOpen !== false;
      if (!query) throw new Error('Missing book query');

      // 2a. Check local library catalog first
      const localBooks = Array.isArray(ctx.store.books) ? ctx.store.books : [];
      const localHit = findMatchingLocalBook(localBooks, query);
      if (localHit) {
        ctx.sendToClient({
          type: 'jarvis_client_action',
          action: { type: 'open_book_by_id', bookId: localHit.id, autoRead: autoOpen, query },
        });
        const doneLabel = ctx.isZh ? `已在图书馆打开《${localHit.title}》` : `Opened "${localHit.title}" in Library`;
        ctx.sendToClient({
          type: 'jarvis_tool_event',
          id: callEventId,
          toolName,
          status: 'done',
          label: doneLabel,
        });
        return {
          ok: true,
          source: 'local_library',
          bookId: localHit.id,
          title: localHit.title,
          opened: true,
          summary: doneLabel,
        };
      }

      // 2b. Not in local library yet -> Search 21 open libraries
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'running',
        label: ctx.isZh ? `站内暂无，正在全网书库检索《${query}》…` : `Searching open catalogs for "${query}"…`,
      });

      const catalogRes = await searchOpenCatalogTool({ query, limit: 8 });
      const candidates = Array.isArray(catalogRes.books) ? (catalogRes.books as Array<Record<string, any>>) : [];
      // Prefer importable records with full text or PDF
      const importable = candidates
        .filter((b) => b.canImport)
        .sort((a, b) => Number(Boolean(b.hasText)) - Number(Boolean(a.hasText)));

      if (importable.length > 0 && ctx.authUserId) {
        const best = importable[0];
        ctx.sendToClient({
          type: 'jarvis_tool_event',
          id: callEventId,
          toolName,
          status: 'running',
          label: ctx.isZh
            ? `已找到《${best.title}》，正在下载导入图书馆…`
            : `Downloading "${best.title}" into Library…`,
        });

        const imported = await importBookToShelfTool(
          {
            source: best.source,
            externalId: best.externalId || '',
            identifier: best.identifier || '',
            pageTitle: best.pageTitle || '',
            doi: best.doi || '',
            language: best.language || '',
          },
          { authUserId: ctx.authUserId, lang: ctx.isZh ? 'zh' : 'en' },
        );

        if (imported.ok && typeof imported.bookId === 'string') {
          const importedTitle = String(imported.title || best.title || query);
          ctx.sendToClient({
            type: 'jarvis_client_action',
            action: {
              type: 'open_book_by_id',
              bookId: imported.bookId,
              autoRead: autoOpen,
              query: importedTitle,
            },
          });
          const doneLabel = ctx.isZh
            ? `已下载《${importedTitle}》至图书馆并打开`
            : `Downloaded & opened "${importedTitle}" in Library`;
          ctx.sendToClient({
            type: 'jarvis_tool_event',
            id: callEventId,
            toolName,
            status: 'done',
            label: doneLabel,
          });
          return {
            ok: true,
            source: 'downloaded_and_imported',
            bookId: imported.bookId,
            title: importedTitle,
            opened: true,
            summary: doneLabel,
          };
        }
      }

      // 2c. Fallback: jump directly to Library with live search populated so user sees results immediately
      ctx.sendToClient({
        type: 'jarvis_client_action',
        action: { type: 'open_book', query },
      });
      const fallbackLabel = ctx.isZh
        ? candidates.length > 0
          ? `已在图书馆展示《${query}》的 ${candidates.length} 条结果`
          : `已跳转图书馆检索《${query}》`
        : `Opened Library search for "${query}"`;
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: fallbackLabel,
      });
      return {
        ok: true,
        source: 'library_search',
        candidatesFound: candidates.length,
        requiresLoginToImport: !ctx.authUserId && importable.length > 0,
        summary: fallbackLabel,
      };
    }

    // 3. Special case: open_command_palette via platform_control
    if (toolName === 'platform_control' && args.action === 'open_command_palette') {
      const action = { type: 'open_command_palette' };
      ctx.sendToClient({ type: 'jarvis_client_action', action });
      ctx.sendToClient({
        type: 'jarvis_tool_event',
        id: callEventId,
        toolName,
        status: 'done',
        label: ctx.isZh ? '已打开全站搜索面板' : 'Opened command palette',
      });
      return { ok: true, executed: true, action };
    }

    // 4. All other tools delegate to battle-tested hubTools.ts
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

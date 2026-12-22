import { GoogleGenAI } from '@google/genai';
import { getGeminiApiKey } from '../geminiClient.ts';
import { reportExternalNodeHealth } from '../oneAi/faultTolerance.ts';
import {
  createConfidentialityStreamGuard,
  filterConfidentialityLeak,
  CONFIDENTIALITY_LOCK_PROMPT,
  CONFIDENTIALITY_LOCK_PROMPT_EN,
} from './confidentialityLock.ts';
import { filterIdentityLeak, IDENTITY_LOCK_PROMPT, IDENTITY_LOCK_PROMPT_EN } from './identityLock.ts';
import { isImageGenerationIntent } from './imageEngine.ts';

export interface ConverterMemoryItem {
  category: string;
  summary: string;
}

export type ConverterIntent = 'draw' | 'research' | 'build' | 'writing' | 'think' | 'direct';
export type ConverterComplexity = 'fast' | 'standard' | 'deep';

export interface ConverterPlan {
  intent: ConverterIntent;
  complexity: ConverterComplexity;
  needsWebSearch: boolean;
  needsDeepResearch: boolean;
  enableTools: boolean;
  subQueries: string[];
  reasoningGoal: string;
}

export interface NodeHealthState {
  id: string;
  cooldownUntil: number;
  successCount: number;
  failCount: number;
  lastError?: string;
}

const NODE_HEALTH = new Map<string, NodeHealthState>();

export function getNodeHealth(id: string): NodeHealthState {
  let state = NODE_HEALTH.get(id);
  if (!state) {
    state = { id, cooldownUntil: 0, successCount: 0, failCount: 0 };
    NODE_HEALTH.set(id, state);
  }
  return state;
}

export function isNodeHealthy(id: string): boolean {
  const st = getNodeHealth(id);
  return st.cooldownUntil <= Date.now();
}

export function markNodeSuccess(id: string): void {
  const st = getNodeHealth(id);
  st.successCount += 1;
  st.cooldownUntil = 0;
  st.lastError = undefined;
  try {
    reportExternalNodeHealth({ id, source: 'engine_converter', ok: true });
  } catch {}
}

export function markNodeFailure(id: string, reason: string, cooldownMs = 45_000): void {
  const st = getNodeHealth(id);
  st.failCount += 1;
  st.lastError = String(reason || '').slice(0, 140);
  st.cooldownUntil = Date.now() + cooldownMs;
  try {
    reportExternalNodeHealth({ id, source: 'engine_converter', ok: false, errorMessage: st.lastError, cooldownMs });
  } catch {}
}

function getUsableGeminiKey(): string {
  const k = String(getGeminiApiKey() || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (k.length < 12) return '';
  if (/^(x+|test|demo|none|null|undefined|my_|your_|placeholder|changeme|example)/i.test(k)) return '';
  return k;
}

let cachedKey = '';
let cachedAi: GoogleGenAI | null = null;

export function getSharedGeminiClient(): GoogleGenAI | null {
  const key = getUsableGeminiKey();
  if (!key) return null;
  if (cachedAi && cachedKey === key) return cachedAi;
  cachedKey = key;
  // Always target Google Gemini Developer API (v1beta) matching server/geminiClient.ts.
  // Never pass vertexai: true on AQ.* keys (which routes to disabled aiplatform.googleapis.com -> 403).
  cachedAi = new GoogleGenAI({
    apiKey: key,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  return cachedAi;
}

function heuristicSubQueries(prompt: string, isZh: boolean): string[] {
  const cleaned = prompt
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/^(请|帮我|麻烦)?(深度|全面)?(搜索|查一下|查找|找一下|调研|分析|对比|总结)/i, '')
    .trim();

  if (!cleaned) return [prompt];

  const queries = [cleaned];
  if (/(对比|区别|vs|versus|哪个好|优缺点|比较)/i.test(cleaned)) {
    queries.push(isZh ? `${cleaned} 深度评测 优缺点` : `${cleaned} comparison pros cons benchmark`);
  } else if (/(最新|2025|2026|趋势|现状|价格|发布|官网)/i.test(cleaned)) {
    queries.push(isZh ? `${cleaned} 官方一手资料` : `${cleaned} official announcement documentation`);
  } else if (cleaned.length > 26) {
    const firstChunk = cleaned.split(/[，,。；;？?]/)[0]?.trim();
    if (firstChunk && firstChunk.length >= 6 && firstChunk !== cleaned) {
      queries.push(firstChunk);
    }
  }
  return Array.from(new Set(queries)).slice(0, 3);
}

/**
 * Stage 1 of the ONE Engine Converter:
 * Decomposes user intent, determines research/build/draw/direct routing,
 * and synthesizes 2–3 orthogonal search queries for deep web grounding.
 */
export async function analyzeAndDecomposeTurn(opts: {
  prompt: string;
  mode: string;
  webSearchPref: 'auto' | 'always' | 'off';
  hasUrls: boolean;
  hasMedia: boolean;
  isZh: boolean;
}): Promise<ConverterPlan> {
  const p = opts.prompt.trim();

  if (
    opts.mode === 'draw' ||
    /^\/(draw|image|paint|画图|绘图)\b/i.test(p) ||
    (opts.webSearchPref !== 'always' && opts.mode !== 'think' && opts.mode !== 'build' && isImageGenerationIntent(p))
  ) {
    return {
      intent: 'draw',
      complexity: 'fast',
      needsWebSearch: false,
      needsDeepResearch: false,
      enableTools: false,
      subQueries: [],
      reasoningGoal: opts.isZh ? '构图理解与视觉画面生成' : 'Visual composition & artwork synthesis',
    };
  }

  const explicitSearchSignal =
    opts.hasUrls ||
    opts.webSearchPref === 'always' ||
    opts.mode === 'research' ||
    /(搜索|查一下|帮我查|找一下|查找|调研|查证|最新|新闻|官网|价格|天气|教程|对比|评测|怎么样|什么网站|网页|为什么最近|发生了什么|search|find|look up|latest|news|website|official|compare|docs|documentation|research|verify)/i.test(
      p
    );

  const needsWebSearch = opts.webSearchPref !== 'off' && (explicitSearchSignal && opts.mode !== 'fast');
  const needsDeepResearch =
    needsWebSearch &&
    (opts.mode === 'research' ||
      /(深度研究|深度调研|全面调研|系统对比|行业报告|权威来源|deep research|comprehensive report|benchmark comparison)/i.test(
        p,
      ));

  const isBuildSignal =
    opts.mode === 'build' ||
    /(写一个|编写|实现|开发|搭建|做一个|设计一个|网页|页面|前端|组件|html|css|svg|react|tsx|typescript|python|脚本|代码|重构|优化代码|build\s+a|create\s+a\s+(?:web|app|page|component|script)|write\s+code)/i.test(
      p
    );

  const isWritingSignal =
    opts.mode === 'writing' ||
    /(写一篇|撰写|报告|论文|方案|策划|大纲|总结|润色|翻译|article|report|proposal|essay|translate)/i.test(p);

  const isThinkSignal =
    opts.mode === 'think' ||
    /(第一性原理|深度思考|逐步推导|严谨证明|数学证明|系统架构|架构设计|根因分析|博弈|权衡取舍|first principles|step by step|prove|theorem|root cause|system design|trade-?offs?)/i.test(
      p,
    );

  const intent: ConverterIntent = needsWebSearch
    ? 'research'
    : isBuildSignal
      ? 'build'
      : isThinkSignal
        ? 'think'
        : isWritingSignal
          ? 'writing'
          : 'direct';

  const complexity: ConverterComplexity =
    opts.mode === 'fast'
      ? 'fast'
      : opts.mode === 'think' ||
          needsDeepResearch ||
          isThinkSignal ||
          isBuildSignal ||
          opts.hasMedia ||
          p.length > 95 ||
          /(深度|全面|详细|系统|对比|架构|拆解|一步步|detailed|comprehensive|architecture|compare)/i.test(p)
        ? 'deep'
        : needsWebSearch || isWritingSignal || p.length > 36
          ? 'standard'
          : 'fast';

  const needsToolSignal =
    opts.mode !== 'fast' &&
    (needsWebSearch ||
      isThinkSignal ||
      /(计算|算一下|汇率|复利|多少|几点|天气|翻译|知识库|书库|记住|别忘了|https?:\/\/|calculate|math|weather|time in|translate|remember|search)/i.test(
        p,
      ));

  if (!needsWebSearch) {
    return {
      intent,
      complexity,
      needsWebSearch: false,
      needsDeepResearch: false,
      enableTools: needsToolSignal,
      subQueries: [],
      reasoningGoal:
        intent === 'build'
          ? opts.isZh
            ? '结构化工程设计与可预览产物构建'
            : 'Engineering & live artifact synthesis'
          : intent === 'think'
            ? opts.isZh
              ? '多步深度推演、反例验证与架构收敛'
              : 'Multi-step deep reasoning & verification'
            : opts.isZh
              ? '高精度直连推理'
              : 'Direct high-precision reasoning',
    };
  }

  const fallbackSubQueries = heuristicSubQueries(p, opts.isZh);
  const ai = getSharedGeminiClient();
  const plannerModel = isNodeHealthy('gemini-3.5-flash-lite')
    ? 'gemini-3.5-flash-lite'
    : isNodeHealthy('gemini-helium')
      ? 'gemini-helium'
      : isNodeHealthy('gemini-4-hydrogen')
        ? 'gemini-4-hydrogen'
        : null;
  if (!ai || !plannerModel || p.length < 14) {
    return {
      intent: 'research',
      complexity,
      needsWebSearch: true,
      needsDeepResearch,
      enableTools: true,
      subQueries: fallbackSubQueries,
      reasoningGoal: opts.isZh ? '多视角全网实时检索与事实对齐' : 'Multi-angle live web research',
    };
  }

  try {
    const res = await Promise.race([
      ai.interactions.create({
        model: plannerModel,
        input: `User query: "${p.slice(0, 500)}"`,
        system_instruction:
          'Generate 2-3 orthogonal, high-precision web search queries (combining user language + official/technical English terms) to retrieve authoritative primary sources quickly. Also write a 1-sentence research goal.',
        generation_config: { thinking_level: plannerModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              subQueries: { type: 'array', items: { type: 'string' } },
              reasoningGoal: { type: 'string' },
            },
            required: ['subQueries', 'reasoningGoal'],
          },
        },
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1900)),
    ]);

    if (res?.output_text) {
      const parsed = JSON.parse(res.output_text);
      const list = Array.isArray(parsed.subQueries)
        ? parsed.subQueries
            .map((q: unknown) => String(q || '').trim())
            .filter((q: string) => q.length >= 2)
            .slice(0, 3)
        : [];
      if (list.length > 0) {
        return {
          intent: 'research',
          complexity,
          needsWebSearch: true,
          needsDeepResearch,
          enableTools: true,
          subQueries: list,
          reasoningGoal: String(parsed.reasoningGoal || '').trim() || fallbackSubQueries[0],
        };
      }
    }
  } catch {
    // non-fatal, fallback handles cleanly
  }

  return {
    intent: 'research',
    complexity,
    needsWebSearch: true,
    needsDeepResearch,
    enableTools: true,
    subQueries: fallbackSubQueries,
    reasoningGoal: opts.isZh ? '多视角全网实时检索与事实对齐' : 'Multi-angle live web research',
  };
}

export function buildConverterSystemInstruction(opts: {
  isZh: boolean;
  memories: ConverterMemoryItem[];
  intent: ConverterIntent;
  complexity: ConverterComplexity;
  temporalAnchor?: string;
  compressedDigest?: string;
  toolsEnabled?: boolean;
}): string {
  const memoryBlock =
    opts.memories.length > 0
      ? opts.isZh
        ? `\n\n【跨会话长期记忆上下文（静默融合使用，不要生硬重复"我记得"）】\n${opts.memories
            .map((m) => `- (${m.category}) ${m.summary}`)
            .join('\n')}`
        : `\n\n[CROSS-SESSION PERSISTENT MEMORY — apply naturally without announcing]\n${opts.memories
            .map((m) => `- (${m.category}) ${m.summary}`)
            .join('\n')}`
      : '';

  const temporalBlock = opts.temporalAnchor ? `\n\n${opts.temporalAnchor}` : '';
  const digestBlock = opts.compressedDigest ? `\n\n${opts.compressedDigest}` : '';
  const toolsBlock = opts.toolsEnabled
    ? opts.isZh
      ? '\n6. 你拥有实时工具调用能力（精准计算、实时检索、网页精读、知识库查询、天气、世界时钟、翻译、长期记忆）：凡涉及精确算术、时效事实或外部网页，优先调用工具拿真实数据后再作答，绝不凭印象编造。'
      : '\n6. You have live tool access (precision math, web search, webpage reader, knowledge base, weather, world clock, translation, memory): invoke tools whenever exact calculations or live facts are needed—never guess.'
    : '';

  const depthDirective =
    opts.intent === 'think'
      ? opts.isZh
        ? '\n7. 【深度推演模式】先厘清问题前提与约束条件，分维度推演因果与反例，再给出结构化、可落地的最终方案与取舍矩阵。'
        : '\n7. [DEEP REASONING MODE] Explicitly identify constraints and hidden assumptions, evaluate edge cases and counterexamples, then synthesize a crisp, actionable decision matrix.'
      : '';

  if (opts.isZh) {
    return `${IDENTITY_LOCK_PROMPT}
${CONFIDENTIALITY_LOCK_PROMPT}

你是「ONE AI」前沿审美与神经推理旗舰引擎（ONE Engine Frontier），兼具世界一流的思想深度、导演级视觉审美与出版画册级排版品味：
1. 【拒绝文字糊脸 · 画册级留白排版】严禁把几百字密密麻麻堆成一大块！
   - 开头先用一句凝练的引用块（\`> 核心主张或一句定调\`）优雅破题；
   - 正文严格分段，每段不超过 2~3 行，善用清晰层级小标题（\`##\` / \`###\`）、干净的对比表格与精炼要点，留足呼吸感，让读者一眼看清重点；
   - 简单问题利落优雅直答，绝不说“当然可以！”“好的为您整理如下！”等廉价套话。
2. 【导图就要用真导图】凡涉及方案策划、品牌规划、开店筹备、架构拆解、学习路线、复盘总结或用户提到导图/结构图时，务必主动输出一段干净规范的 \`\`\`mindmap 围栏（2 空格缩进层级，1 个核心主题 + 3~5 条主干 + 每条 2~4 个精炼节点），前端会自动将其渲染成精美的交互式矢量思维导图。
3. 【视觉封面 / 宣传片 / 界面设计 · 必须呈现真画面】当用户让你设计**宣传片、品牌宣传方案、活动策划、界面原型、网站封面、海报或开店包装**（例如“我准备开一个兰州拉面馆，给我设计一套宣传片”）：
   - 务必在回复靠前位置主动输出一个完整、高审美、可直接交互运行的 \`\`\`html 围栏（零外部 CDN 依赖，自带精雕细琢的视觉封面、高级配色与动效、可切换的分镜画板/核心标语/视觉气氛卡），前端会直接内联呈现为可点可看的精装视觉封面，绝不让用户对着枯燥纯文字干想！
   - 若用户要求纯绘画/摄影成品，系统将自动调用旗舰画室生图；若在策划方案中同时需要视觉画面，可先给出高定 HTML 视觉封面 + 思维导图 + 精炼执行表。
4. 【真实溯源】若上下文附带实时检索来源（[1], [2]...），必须严格依据真实材料作答并在关键论断后标注引用编号 [1]、[2]；严禁编造数字或链接。
5. 使用与用户一致的语言。${toolsBlock}${depthDirective}${temporalBlock}${digestBlock}${memoryBlock}`;
  }

  return `${IDENTITY_LOCK_PROMPT_EN}
${CONFIDENTIALITY_LOCK_PROMPT_EN}

You are ONE AI (ONE Engine Frontier), combining frontier reasoning, art-director visual craft, and museum-monograph editorial typography:
1. [Zero Walls of Text — Editorial Breathing Room] Never dump dense walls of text. Lead with a single crisp pull-quote (\`> Core takeaway\`), keep paragraphs airy (2–3 lines max), and use refined headings, concise bullets, and clean comparison tables. Zero robotic clichés.
2. [Native Visual Mind Maps] For any strategy, roadmap, launch plan, architecture breakdown, or diagram request, proactively include a clean indented \`\`\`mindmap block (1 root, 3–5 main branches, 2–4 concise leaves each) which renders live inline as an interactive vector mind map.
3. [Live Visual Covers & Interactive Showcases] When asked to design a promotional film/campaign, brand launch, cover, poster, or UI/web prototype, proactively provide a self-contained, zero-CDN, museum-grade \`\`\`html interactive visual cover & storyboard showcase right near the top of your reply (rendered live inline!), followed by a mind map and crisp execution table.
4. [Grounded Citations] When live sources [1], [2]... are provided, cite them accurately inline and never fabricate unverified facts.
5. Respond in the user's language.${toolsBlock}${depthDirective}${temporalBlock}${digestBlock}${memoryBlock}`;
}

export function createOneAiOutputConverter() {
  const confGuard = createConfidentialityStreamGuard(64);
  let pending = '';

  const sanitizeChunk = (chunk: string): string => {
    const idClean = filterIdentityLeak(chunk).text;
    return idClean.replace(
      /\b(?:as an AI developed by|powered by|built by)\s+(?:Google|OpenAI|Anthropic|DeepSeek|Meta|Alibaba|Qwen)\b/gi,
      'as ONE AI'
    );
  };

  return {
    push(rawDelta: string): string {
      const guarded = confGuard.push(rawDelta);
      if (!guarded) return '';
      pending += guarded;
      if (pending.length <= 28) return '';
      const emitEnd = pending.length - 28;
      const slice = pending.slice(0, emitEnd);
      pending = pending.slice(emitEnd);
      return sanitizeChunk(slice);
    },
    flush(): string {
      const tail = confGuard.flush();
      const combined = pending + tail;
      pending = '';
      if (!combined) return '';
      return sanitizeChunk(combined);
    },
    finalizeFullText(fullRaw: string): string {
      const conf = filterConfidentialityLeak(fullRaw);
      const id = filterIdentityLeak(conf.text);
      return id.text;
    },
    get tripped(): boolean {
      return confGuard.tripped;
    },
  };
}

export async function refineResearchOutputIfNeeded(opts: {
  prompt: string;
  draft: string;
  sourcesSummary: string;
  isZh: boolean;
}): Promise<string | null> {
  const draftTrim = opts.draft.trim();
  if (!draftTrim || !opts.sourcesSummary || draftTrim.length < 160) return null;
  if (/\[\d+\]/.test(draftTrim)) return null;

  const ai = getSharedGeminiClient();
  const verifierModel = isNodeHealthy('gemini-3.5-flash-lite')
    ? 'gemini-3.5-flash-lite'
    : isNodeHealthy('gemini-4-hydrogen')
      ? 'gemini-4-hydrogen'
      : null;
  if (!ai || !verifierModel) return null;

  try {
    const res = await Promise.race([
      ai.interactions.create({
        model: verifierModel,
        input: `Question: ${opts.prompt.slice(0, 300)}\n\nSources:\n${opts.sourcesSummary.slice(0, 2200)}\n\nDraft Answer (missing citations):\n${draftTrim.slice(0, 2200)}`,
        system_instruction: opts.isZh
          ? '你作为 ONE AI 事实核验转换器，请用 2-3 条极简要点补充上述草稿与检索来源 [1][2] 的精确对照核验结论，必须标注来源编号 [n]。严禁自报任何模型名。'
          : 'Act as the ONE AI fact verifier. Output 2-3 concise bullet points aligning key claims in the draft to exact source numbers [1][2] from the retrieved sources.',
        generation_config: { thinking_level: verifierModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low' },
        store: false,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2400)),
    ]);

    const txt = res?.output_text?.trim();
    if (!txt || txt.length < 20) return null;
    const cleaned = filterIdentityLeak(filterConfidentialityLeak(txt).text).text;
    return opts.isZh ? `\n\n### 来源核验补充\n${cleaned}` : `\n\n### Verified Source Notes\n${cleaned}`;
  } catch {
    return null;
  }
}

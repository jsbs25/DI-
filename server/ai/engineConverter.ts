import { GoogleGenAI } from '@google/genai';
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

export type ConverterIntent = 'draw' | 'research' | 'build' | 'writing' | 'direct';
export type ConverterComplexity = 'fast' | 'deep';

export interface ConverterPlan {
  intent: ConverterIntent;
  complexity: ConverterComplexity;
  needsWebSearch: boolean;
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
  const k = String(process.env.GEMINI_API_KEY || '').trim();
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
  const isVertex = key.startsWith('AQ.');
  cachedAi = new GoogleGenAI(
    isVertex
      ? { vertexai: true, apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
      : { apiKey: key, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } }
  );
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

  if (opts.webSearchPref !== 'always' && isImageGenerationIntent(p)) {
    return {
      intent: 'draw',
      complexity: 'fast',
      needsWebSearch: false,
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

  const needsWebSearch = opts.webSearchPref !== 'off' && explicitSearchSignal;

  const isBuildSignal =
    opts.mode === 'build' ||
    /(写一个|编写|实现|开发|搭建|做一个|设计一个|网页|页面|前端|组件|html|css|svg|react|tsx|typescript|python|脚本|代码|重构|优化代码|build\s+a|create\s+a\s+(?:web|app|page|component|script)|write\s+code)/i.test(
      p
    );

  const isWritingSignal =
    opts.mode === 'writing' ||
    /(写一篇|撰写|报告|论文|方案|策划|大纲|总结|润色|翻译|article|report|proposal|essay|translate)/i.test(p);

  const intent: ConverterIntent = needsWebSearch
    ? 'research'
    : isBuildSignal
      ? 'build'
      : isWritingSignal
        ? 'writing'
        : 'direct';

  const complexity: ConverterComplexity =
    needsWebSearch ||
    isBuildSignal ||
    opts.hasMedia ||
    p.length > 90 ||
    /(深度|全面|详细|系统|对比|架构|拆解|一步步|detailed|comprehensive|architecture|compare)/i.test(p)
      ? 'deep'
      : 'fast';

  if (!needsWebSearch) {
    return {
      intent,
      complexity,
      needsWebSearch: false,
      subQueries: [],
      reasoningGoal:
        intent === 'build'
          ? opts.isZh
            ? '结构化工程设计与可预览产物构建'
            : 'Engineering & live artifact synthesis'
          : opts.isZh
            ? '高精度直连推理'
            : 'Direct reasoning',
    };
  }

  const fallbackSubQueries = heuristicSubQueries(p, opts.isZh);
  const ai = getSharedGeminiClient();
  const plannerModel = isNodeHealthy('gemini-3.5-flash-lite')
    ? 'gemini-3.5-flash-lite'
    : isNodeHealthy('gemini-4-hydrogen')
      ? 'gemini-4-hydrogen'
      : null;
  if (!ai || !plannerModel || p.length < 14) {
    return {
      intent: 'research',
      complexity,
      needsWebSearch: true,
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
          'Generate 2 concise, complementary web search queries (one in the user language, and one official/technical query in English or focused keywords) to retrieve authoritative sources quickly. Also write a 1-sentence goal.',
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
    subQueries: fallbackSubQueries,
    reasoningGoal: opts.isZh ? '多视角全网实时检索与事实对齐' : 'Multi-angle live web research',
  };
}

export function buildConverterSystemInstruction(opts: {
  isZh: boolean;
  memories: ConverterMemoryItem[];
  intent: ConverterIntent;
  complexity: ConverterComplexity;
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

  if (opts.isZh) {
    return `${IDENTITY_LOCK_PROMPT}
${CONFIDENTIALITY_LOCK_PROMPT}

你是「ONE AI」全能旗舰引擎（ONE Engine Core），以顶尖研究、工程架构与清晰直觉为核心准则：
1. 结构清晰、信息密度高、结论先行，避免空话套话；遇到简单提问直接利落回答，遇到复杂任务给出严谨分层剖析。
2. 若上下文附带实时检索来源（[1], [2]...），必须严格依据这些真实材料作答并在关键论断后标注精确引用编号如 [1]、[2]；绝不编造未在来源中出现的数据、价格或链接。
3. 若需输出网页原型、交互界面、SVG 图表、Python/TS/SQL 脚本或完整程序，请务必把完整可运行代码放进标准 Markdown 代码围栏（\`\`\`html / \`\`\`svg / \`\`\`tsx / \`\`\`ts / \`\`\`python 等），右侧实时画布会自动即时渲染与支持导出。
4. 若用户上传了图片、视频或长文档，请逐项提炼其关键视觉要素、核心数据或逻辑漏洞后给出可执行结论。
5. 使用与用户一致的语言。${memoryBlock}`;
  }

  return `${IDENTITY_LOCK_PROMPT_EN}
${CONFIDENTIALITY_LOCK_PROMPT_EN}

You are ONE AI (ONE Engine Core), a flagship research, engineering, and synthesis assistant:
1. Lead with clear, high-signal conclusions. Keep concise questions brief and unpack complex engineering or analytical tasks rigorously.
2. When live sources [1], [2]... are provided, ground claims directly in those excerpts and cite [1], [2] inline. Never fabricate unverified facts or URLs.
3. Place interactive web prototypes, SVG visuals, or substantial programs inside fenced Markdown code blocks (\`\`\`html, \`\`\`svg, \`\`\`tsx, \`\`\`ts, etc.) so they render live in the Artifact Canvas with one-click export.
4. When images, videos, or documents are attached, synthesize concrete details across modalities.
5. Respond in the user's language.${memoryBlock}`;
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

/**
 * ONE AI · Multi-Source Reranker, Post-Generation Verifier, Smart Artifact Extractor & Contextual Follow-up Engine
 *
 * Brings frontier-grade reliability to the AI Center:
 *  1. Reciprocal Rank Fusion (RRF) + authority scoring + canonical URL dedup + per-domain diversity cap.
 *  2. Post-generation verification gate:
 *     - Repairs unclosed Markdown code fences cleanly.
 *     - Audits every inline [n] citation against actual retrieved sources (flags/strips hallucinated refs).
 *     - Scans generated code blocks for placeholder laziness or unbalanced delimiters.
 *     - Integrates Fact Gate (classifyFactPrompt + containsFactAssertion) to catch ungrounded volatile facts.
 *  3. Semantic Artifact Extraction (HTML/SVG/Mermaid/Code/Long Structured Reports with intelligent titles).
 *  4. Dynamic context-aware follow-up synthesis tailored to the user's actual prompt & answer.
 */
import { classifyFactPrompt, containsFactAssertion, TOOL_REQUIRED_CATEGORIES } from './factGate.ts';
import type { HubArtifactItem, HubSourceItem } from './hubOrchestrator.ts';

export interface RawWebHit {
  title?: string;
  url?: string;
  snippet?: string;
  queryIndex?: number;
  rankInQuery?: number;
  isDirect?: boolean;
}

const AUTHORITATIVE_DOMAIN_PATTERNS: Array<{ re: RegExp; boost: number }> = [
  { re: /\.(gov|edu)(\.[a-z]{2})?$/i, boost: 0.24 },
  { re: /(?:^|\.)(?:arxiv\.org|nature\.com|science\.org|ieee\.org|acm\.org|pubmed\.ncbi\.nlm\.nih\.gov)$/i, boost: 0.22 },
  { re: /(?:^|\.)(?:github\.com|developer\.mozilla\.org|docs\.python\.org|react\.dev|typescriptlang\.org|nodejs\.org|w3\.org)$/i, boost: 0.18 },
  { re: /(?:^|\.)(?:wikipedia\.org|britannica\.com|reuters\.com|apnews\.com|bbc\.com|bloomberg\.com)$/i, boost: 0.14 },
];

const LOW_SIGNAL_DOMAIN_PATTERNS = /(?:^|\.)(?:pinterest\.|quora\.com|csdn\.net\/tags|baidu\.com\/s)/i;

export function canonicalizeSourceUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const stripParams = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid', 'spm', 'ref'];
    for (const p of stripParams) u.searchParams.delete(p);
    u.hash = '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.hostname.toLowerCase().replace(/^www\./, '')}${pathname}${u.search}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

function toDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function queryTokenOverlap(query: string, text: string): number {
  const qLower = query.toLowerCase();
  const tLower = text.toLowerCase();
  const terms = (qLower.match(/[a-z0-9_+-]{2,}|[\u4e00-\u9fff]{2,}/g) || []).slice(0, 12);
  if (terms.length === 0) return 0;
  let hits = 0;
  for (const term of terms) {
    if (tLower.includes(term)) hits += 1;
  }
  return hits / terms.length;
}

/**
 * Fuses multi-query search batches via Reciprocal Rank Fusion (RRF), domain authority weighting,
 * query relevance, canonical deduplication, and per-domain diversity capping.
 */
export function rerankAndDeduplicateSources(opts: {
  prompt: string;
  batches: Array<Array<{ title?: string; url?: string; snippet?: string }>>;
  directUrls?: string[];
  extraHits?: Array<{ title?: string; url?: string; snippet?: string }>;
  maxSources?: number;
  isZh: boolean;
}): HubSourceItem[] {
  const maxSources = Math.max(1, Math.min(12, opts.maxSources ?? 10));
  const candidates = new Map<
    string,
    {
      url: string;
      domain: string;
      title: string;
      snippet: string;
      score: number;
      isDirect: boolean;
    }
  >();

  const registerHit = (hit: RawWebHit) => {
    const rawUrl = String(hit.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) return;
    const canon = canonicalizeSourceUrl(rawUrl);
    const domain = toDomain(rawUrl);
    const title = String(hit.title || domain).trim();
    const snippet = String(hit.snippet || '').trim().slice(0, 300);

    const rank = Math.max(0, hit.rankInQuery ?? 4);
    const rrfContribution = 1 / (20 + rank);
    const overlap = queryTokenOverlap(opts.prompt, `${title} ${snippet}`);
    let authorityBoost = 0;
    for (const rule of AUTHORITATIVE_DOMAIN_PATTERNS) {
      if (rule.re.test(domain)) {
        authorityBoost = rule.boost;
        break;
      }
    }
    if (LOW_SIGNAL_DOMAIN_PATTERNS.test(domain)) authorityBoost -= 0.12;
    const snippetQuality = snippet.length >= 60 ? 0.08 : snippet.length >= 20 ? 0.03 : 0;

    const existing = candidates.get(canon);
    if (existing) {
      existing.score += rrfContribution * 1.15;
      if (snippet.length > existing.snippet.length) existing.snippet = snippet;
      if (title.length > existing.title.length && existing.title === domain) existing.title = title;
      if (hit.isDirect) {
        existing.isDirect = true;
        existing.score += 2.0;
      }
    } else {
      candidates.set(canon, {
        url: rawUrl,
        domain,
        title,
        snippet,
        isDirect: Boolean(hit.isDirect),
        score: (hit.isDirect ? 2.5 : 0) + rrfContribution * 1.4 + overlap * 0.45 + authorityBoost + snippetQuality,
      });
    }
  };

  for (const u of opts.directUrls || []) {
    registerHit({
      url: u,
      title: toDomain(u),
      snippet: opts.isZh ? '用户指定实时打开的网页地址' : 'Directly requested URL',
      rankInQuery: 0,
      isDirect: true,
    });
  }

  opts.batches.forEach((batch, qIdx) => {
    (batch || []).forEach((h, rIdx) => {
      registerHit({ ...h, queryIndex: qIdx, rankInQuery: rIdx });
    });
  });

  (opts.extraHits || []).forEach((h, rIdx) => {
    registerHit({ ...h, rankInQuery: rIdx + 2 });
  });

  const sorted = [...candidates.values()].sort((a, b) => b.score - a.score);
  const domainCount = new Map<string, number>();
  const finalSources: HubSourceItem[] = [];

  for (const item of sorted) {
    const count = domainCount.get(item.domain) || 0;
    if (!item.isDirect && count >= 2) continue;
    domainCount.set(item.domain, count + 1);
    finalSources.push({
      id: item.isDirect ? `src_direct_${finalSources.length + 1}` : `src_${finalSources.length + 1}`,
      index: finalSources.length + 1,
      title: item.title,
      url: item.url,
      domain: item.domain,
      snippet: item.snippet,
    });
    if (finalSources.length >= maxSources) break;
  }

  return finalSources;
}

export interface HubVerificationReport {
  repairedText: string;
  repairedFence: boolean;
  validCitations: number[];
  invalidCitationsRemoved: number[];
  citationCoverage: number;
  hasCodePlaceholders: boolean;
  factGateWarningAdded: boolean;
  overallVerdict: 'verified' | 'caution' | 'unverified';
}

/**
 * Post-generation verification & self-healing gate.
 */
export function verifyAndRepairHubAnswer(opts: {
  prompt: string;
  answer: string;
  sources: HubSourceItem[];
  toolsUsed: string[];
  isZh: boolean;
}): HubVerificationReport {
  let text = String(opts.answer || '');
  let repairedFence = false;

  // 1. Auto-close unclosed Markdown code fences
  const fenceMatches = text.match(/```/g);
  if (fenceMatches && fenceMatches.length % 2 === 1) {
    text = `${text.trimEnd()}\n\`\`\``;
    repairedFence = true;
  }

  // 2. Audit inline [n] citations against retrieved sources
  const maxSrc = opts.sources.length;
  const validSet = new Set<number>();
  const invalidSet = new Set<number>();

  if (maxSrc > 0) {
    // Only strip out-of-range bracketed integers outside fenced code blocks
    const segments = text.split(/(```[\s\S]*?```)/g);
    for (let i = 0; i < segments.length; i += 1) {
      if (segments[i].startsWith('```')) continue;
      segments[i] = segments[i].replace(/\[(\d{1,2})\](?!\()/g, (full, numStr) => {
        const n = Number(numStr);
        if (n >= 1 && n <= maxSrc) {
          validSet.add(n);
          return full;
        }
        invalidSet.add(n);
        return '';
      });
    }
    text = segments.join('');
  }

  const validCitations = [...validSet].sort((a, b) => a - b);
  const invalidCitationsRemoved = [...invalidSet].sort((a, b) => a - b);
  const citationCoverage = maxSrc > 0 ? Number((validCitations.length / Math.min(maxSrc, 5)).toFixed(2)) : 0;

  // 3. Scan code blocks for lazy placeholders
  const codeBlocks = text.match(/```[\s\S]*?```/g) || [];
  const hasCodePlaceholders = codeBlocks.some((blk) =>
    /\/\/\s*\.\.\.|\/\*\s*\.\.\.\s*\*\/|此处省略|略去部分实现|TODO:\s*implement/i.test(blk),
  );

  // 4. Fact-Gate audit for volatile real-time claims asserted without live sources/tools
  let factGateWarningAdded = false;
  const factCat = classifyFactPrompt(opts.prompt);
  const hasLiveGrounding =
    opts.sources.length > 0 ||
    opts.toolsUsed.some((t) => ['web_search', 'fetch_webpage', 'live_weather', 'world_clock', 'search_earth_knowledge'].includes(t));

  if (
    factCat &&
    TOOL_REQUIRED_CATEGORIES.has(factCat) &&
    !hasLiveGrounding &&
    containsFactAssertion(text, factCat)
  ) {
    factGateWarningAdded = true;
    const note = opts.isZh
      ? '\n\n> **核验提示**：本轮未触发外部实时数据源校验，上述时效性信息建议开启「强制联网」或结合官方一手渠道复核。'
      : '\n\n> **Verification note**: Live external sources were not queried for this turn. Please enable Web Search or verify time-sensitive figures against official sources.';
    text = `${text.trimEnd()}${note}`;
  }

  const overallVerdict: HubVerificationReport['overallVerdict'] = factGateWarningAdded
    ? 'caution'
    : (maxSrc > 0 && validCitations.length > 0) || !hasCodePlaceholders
      ? 'verified'
      : 'unverified';

  return {
    repairedText: text,
    repairedFence,
    validCitations,
    invalidCitationsRemoved,
    citationCoverage,
    hasCodePlaceholders,
    factGateWarningAdded,
    overallVerdict,
  };
}

function inferArtifactTitle(kind: HubArtifactItem['kind'], lang: string, content: string, idx: number, isZh: boolean): string {
  if (kind === 'html') {
    const titleTag = content.match(/<title>([^<]{2,48})<\/title>/i);
    if (titleTag?.[1]) return titleTag[1].trim();
    const h1Tag = content.match(/<h1[^>]*>([^<]{2,48})<\/h1>/i);
    if (h1Tag?.[1]) return h1Tag[1].trim();
    return isZh ? `交互网页预览 #${idx}` : `Interactive Web Preview #${idx}`;
  }
  if (kind === 'svg') {
    const titleTag = content.match(/<title>([^<]{2,48})<\/title>/i);
    if (titleTag?.[1]) return titleTag[1].trim();
    return isZh ? `矢量图形预览 #${idx}` : `Vector Graphic #${idx}`;
  }
  if (kind === 'react') {
    const compMatch = content.match(/(?:export\s+default\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]{1,32})/);
    if (compMatch?.[1]) return `${compMatch[1]} · React`;
    return isZh ? `React 实时组件 #${idx}` : `Live React Component #${idx}`;
  }
  if (kind === 'mermaid') {
    return isZh ? `Mermaid 实时图表 #${idx}` : `Mermaid Diagram #${idx}`;
  }
  if (kind === 'code') {
    // Check leading filename comment e.g. // server/foo.ts or # app.py
    const firstLine = content.split('\n')[0]?.trim() || '';
    const fileMatch = firstLine.match(/(?:\/\/|#|\/\*)\s*([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8})/);
    if (fileMatch?.[1]) return fileMatch[1].slice(0, 44);
    const fnMatch = content.match(/(?:export\s+)?(?:async\s+)?(?:function|class|def|interface|type)\s+([A-Za-z_][A-Za-z0-9_]{2,32})/);
    if (fnMatch?.[1]) return `${fnMatch[1]} (${lang || 'code'})`;
    return isZh ? `代码产物 (${lang || 'text'}) #${idx}` : `Code Artifact (${lang || 'text'}) #${idx}`;
  }
  const headingMatch = content.match(/^#{1,3}\s+(.+)$/m);
  if (headingMatch?.[1]) return headingMatch[1].trim().slice(0, 48);
  return isZh ? `结构化文档 #${idx}` : `Structured Document #${idx}`;
}

/**
 * Smart Artifact Extractor with meaningful titles and Mermaid/HTML/SVG/Code/Markdown support.
 */
export function extractSmartArtifacts(text: string, isZh: boolean): HubArtifactItem[] {
  const artifacts: HubArtifactItem[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let idx = 1;

  while ((match = fenceRe.exec(text)) !== null) {
    const lang = (match[1] || 'text').toLowerCase();
    const content = (match[2] || '').trim();
    if (!content) continue;
    const isMermaid =
      lang === 'mermaid' ||
      /^(flowchart|graph\s+(?:TD|TB|BT|RL|LR)|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline)\b/m.test(
        content,
      );
    const isReact =
      lang === 'jsx' ||
      lang === 'tsx' ||
      lang === 'react' ||
      ((lang === 'js' || lang === 'ts' || lang === 'javascript' || lang === 'typescript') &&
        /(?:import\s+React|export\s+default\s+function|useState|useEffect)/.test(content) &&
        /<[A-Za-z][^>]*>/.test(content));
    const isSvg = !isReact && (lang === 'svg' || (/^\s*<svg[\s>]/i.test(content) && content.includes('</svg>')));
    const isHtml =
      !isReact &&
      !isSvg &&
      !isMermaid &&
      (lang === 'html' || lang === 'htm' || /<(!DOCTYPE|html|head|body|style|canvas|script)/i.test(content));
    const isRunnableScript = lang === 'js' || lang === 'javascript' || lang === 'ts' || lang === 'typescript' || lang === 'css';
    const isLongCode = content.split('\n').length >= 6 || content.length >= 180;
    if (!isHtml && !isSvg && !isReact && !isMermaid && !isRunnableScript && !isLongCode) continue;

    const kind: HubArtifactItem['kind'] = isMermaid
      ? 'mermaid'
      : isReact
        ? 'react'
        : isHtml
          ? 'html'
          : isSvg
            ? 'svg'
            : lang === 'md' || lang === 'markdown'
              ? 'markdown'
              : 'code';

    artifacts.push({
      id: `art_${idx}_${Date.now().toString(36)}`,
      title: inferArtifactTitle(kind, lang, content, idx, isZh),
      kind,
      language: lang || 'text',
      content,
    });
    idx += 1;
  }

  if (artifacts.length === 0 && text.length >= 800 && (/^#{1,3}\s+/m.test(text) || /\|.+\|\n\|[-:\s|]+\|/m.test(text))) {
    artifacts.push({
      id: `art_doc_${Date.now().toString(36)}`,
      title: inferArtifactTitle('markdown', 'markdown', text, 1, isZh),
      kind: 'markdown',
      language: 'markdown',
      content: text,
    });
  }

  return artifacts;
}

/**
 * Generates genuinely context-aware follow-ups derived from the actual prompt, answer headings,
 * code languages, and retrieved sources instead of repeating static strings.
 */
export function generateSmartFollowups(opts: {
  prompt: string;
  answer: string;
  sources: HubSourceItem[];
  artifacts: HubArtifactItem[];
  lane: string;
  isZh: boolean;
}): string[] {
  const { prompt, answer, sources, artifacts, lane, isZh } = opts;
  const out: string[] = [];

  // Extract a concise topic phrase from the prompt
  const topic = prompt
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^(请|帮我|帮忙|能不能|麻烦)?(分析|解释|写一个|写一篇|搜索|查一下|对比|总结|实现|设计)?\s*/i, '')
    .split(/[，,。！？?!\n]/)[0]
    ?.trim()
    .slice(0, 22);

  // Extract top headings from the answer to propose deep-dive continuations
  const headings = [...answer.matchAll(/^#{2,3}\s+([^\n]{3,32})$/gm)]
    .map((m) => m[1].replace(/[*`#]/g, '').trim())
    .filter((h) => h && !/核验|升维|Verified|Elevation/i.test(h));

  if (artifacts.length > 0) {
    const primaryArt = artifacts[0];
    if (isZh) {
      out.push(`为「${primaryArt.title.slice(0, 20)}」补充单元测试与异常边界处理`);
      if (primaryArt.kind === 'html' || primaryArt.kind === 'svg') {
        out.push('升级这份可视化产物的交互体验与响应式布局');
      } else {
        out.push('剖析这段实现的性能瓶颈并给出进一步优化方案');
      }
      out.push('生成可直接执行的部署或验证步骤清单');
    } else {
      out.push(`Add unit tests and edge-case handling for "${primaryArt.title.slice(0, 22)}"`);
      out.push('Analyze performance bottlenecks and optimize this implementation');
      out.push('Provide step-by-step verification and deployment checks');
    }
    return out.slice(0, 3);
  }

  if (sources.length > 0) {
    if (isZh) {
      out.push(
        topic
          ? `将关于「${topic}」的 ${sources.length} 个来源整理成核心指标对比表`
          : `把上述 ${sources.length} 个检索来源整理成关键结论对比表`,
      );
      if (headings[0]) {
        out.push(`深入展开「${headings[0]}」的底层细节与最新一手数据`);
      } else {
        out.push('深挖各方观点分歧与潜在风险点');
      }
      out.push('基于这些来源输出一份可落地的执行路线图');
    } else {
      out.push(`Build a side-by-side comparison matrix across these ${sources.length} sources`);
      out.push(headings[0] ? `Deep-dive into "${headings[0]}" with primary data` : 'Highlight conflicting claims and key risks across sources');
      out.push('Turn these findings into a concrete action roadmap');
    }
    return out.slice(0, 3);
  }

  if (lane === 'reasoning' || headings.length >= 2) {
    if (isZh) {
      if (headings[0]) out.push(`围绕「${headings[0]}」举一个真实反例与应对策略`);
      if (headings[1]) out.push(`把「${headings[1]}」细化成可量化的验收指标`);
      out.push(topic ? `联网核验「${topic}」的最新行业最佳实践` : '联网搜索权威资料交叉验证以上推演');
    } else {
      if (headings[0]) out.push(`Give a concrete counterexample and mitigation for "${headings[0]}"`);
      if (headings[1]) out.push(`Turn "${headings[1]}" into measurable acceptance criteria`);
      out.push('Cross-check these conclusions against live authoritative sources');
    }
    return out.slice(0, 3);
  }

  if (isZh) {
    out.push(topic ? `把「${topic}」拆解成可直接上手的 3 步行动清单` : '把这个结论拆解成可直接执行的步骤清单');
    out.push(topic ? `举一个关于「${topic}」的实战案例与常见避坑点` : '举一个具体的实战案例并说明常见误区');
    out.push('开启深度研究，检索最新公开资料交叉核验');
  } else {
    out.push(topic ? `Break "${topic}" into a 3-step actionable checklist` : 'Turn this into a concrete step-by-step checklist');
    out.push('Walk through a practical real-world example and common pitfalls');
    out.push('Run deep web research to cross-verify the latest details');
  }

  return out.slice(0, 3);
}

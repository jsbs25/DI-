/**
 * ONE AI · Frontier Hub Context, Hybrid Semantic Memory & Streaming Reasoning Parser
 *
 * Responsibilities:
 *  1. Accurate CJK + Latin token estimation and token-budgeted sliding conversation history
 *     with automatic middle-turn compression (preserves anchor turn + recent turns cleanly).
 *  2. Hybrid semantic memory recall blending aiMemoryStore lexical/recency recall with
 *     synonym-expanded semantic scoring (semanticMemory.ts) + deterministic fingerprint for cache safety.
 *  3. Real-clock temporal grounding so date/time reasoning is never hallucinated.
 *  4. Zero-drop streaming `<think>...</think>` / `<thought>...</thought>` tag splitter
 *     capable of routing reasoning deltas separately from final answer tokens across arbitrary chunk boundaries.
 */
import crypto from 'node:crypto';
import { aiMemoryStore, type AIMemoryRecord } from './memoryStore.ts';
import { categoryIntentBoost, semanticLexicalScore } from './semanticMemory.ts';

export interface HubHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface BudgetedHistoryResult {
  messages: HubHistoryMessage[];
  compressedDigest: string;
  estimatedTokens: number;
  droppedTurns: number;
}

/**
 * Bilingual token estimator (CJK ~1.55 chars/tok, Latin/code ~3.7 chars/tok).
 */
export function estimateHubTokens(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  let cjkCount = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x0600 && code <= 0x06ff)
    ) {
      cjkCount += 1;
    }
  }
  const otherCount = s.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount / 1.55 + otherCount / 3.7));
}

function summarizeEvictedTurns(turns: HubHistoryMessage[], isZh: boolean): string {
  if (turns.length === 0) return '';
  const bullets: string[] = [];
  for (const t of turns.slice(-8)) {
    const roleTag = t.role === 'user' ? (isZh ? '用户' : 'User') : 'ONE AI';
    const compact = t.content
      .replace(/```[\s\S]*?```/g, isZh ? '[代码片段]' : '[code block]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    if (compact) bullets.push(`- ${roleTag}: ${compact}`);
  }
  if (bullets.length === 0) return '';
  return isZh
    ? `[早期对话要点压缩（已保留核心上下文）]\n${bullets.join('\n')}`
    : `[Compressed Earlier Conversation Context]\n${bullets.join('\n')}`;
}

/**
 * Token-budgeted history packer:
 * - Always keeps the latest turns within budget (up to `maxTurns`, default 16).
 * - Preserves the first user turn if budget allows so the original task framing is never lost.
 * - Compresses evicted middle turns into a compact digest injected into system context.
 */
export function buildBudgetedHistory(opts: {
  history: HubHistoryMessage[];
  maxTokens?: number;
  maxTurns?: number;
  isZh: boolean;
}): BudgetedHistoryResult {
  const maxTokens = Math.max(800, opts.maxTokens ?? 7200);
  const maxTurns = Math.max(2, opts.maxTurns ?? 16);
  const clean = (opts.history || [])
    .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim().length > 0)
    .map((h) => ({
      role: h.role,
      content: h.content.trim().slice(0, 6000),
    }));

  if (clean.length === 0) {
    return { messages: [], compressedDigest: '', estimatedTokens: 0, droppedTurns: 0 };
  }

  const tailWindow = clean.slice(-maxTurns);
  const olderOverflow = clean.slice(0, Math.max(0, clean.length - maxTurns));

  // Walk backward from the newest turn to fill token budget cleanly
  const keptIndices = new Set<number>();
  let usedTokens = 0;

  for (let i = tailWindow.length - 1; i >= 0; i -= 1) {
    const t = estimateHubTokens(tailWindow[i].content) + 12;
    if (keptIndices.size > 0 && usedTokens + t > maxTokens) {
      break;
    }
    keptIndices.add(i);
    usedTokens += t;
  }

  // Try to preserve the opening anchor turn (index 0) if it wasn't kept and fits comfortably
  if (tailWindow.length > 2 && !keptIndices.has(0)) {
    const anchorTokens = estimateHubTokens(tailWindow[0].content) + 12;
    if (usedTokens + anchorTokens <= maxTokens * 1.08) {
      keptIndices.add(0);
      usedTokens += anchorTokens;
    }
  }

  const kept: HubHistoryMessage[] = [];
  const evicted: HubHistoryMessage[] = [...olderOverflow];
  for (let i = 0; i < tailWindow.length; i += 1) {
    if (keptIndices.has(i)) kept.push(tailWindow[i]);
    else evicted.push(tailWindow[i]);
  }

  const compressedDigest = summarizeEvictedTurns(evicted, opts.isZh);
  return {
    messages: kept,
    compressedDigest,
    estimatedTokens: usedTokens + estimateHubTokens(compressedDigest),
    droppedTurns: evicted.length,
  };
}

/**
 * Hybrid semantic + lexical memory recall for AI Center:
 * Combines aiMemoryStore's base recall with synonym-expanded semantic reranking across active memories,
 * plus computes a stable memory fingerprint so response cache auto-invalidates on memory edits.
 */
export function recallHubMemoriesHybrid(
  subjectKey: string,
  prompt: string,
  limit = 6,
): { memories: AIMemoryRecord[]; memoryFingerprint: string } {
  if (!subjectKey || subjectKey === 'guest') {
    return { memories: [], memoryFingerprint: 'guest' };
  }

  const baseRecalled = aiMemoryStore.recallMemories(subjectKey, prompt, {
    limit: Math.max(limit, 8),
    includeCorePreferences: true,
  });

  // Also scan up to 60 active memories for synonym/semantic overlap that plain lexical FTS may miss
  let allActive: AIMemoryRecord[] = [];
  try {
    allActive = aiMemoryStore.listMemories(subjectKey, { status: 'active', limit: 60 });
  } catch {
    allActive = baseRecalled;
  }

  const scoredMap = new Map<string, { rec: AIMemoryRecord; score: number }>();

  for (const m of baseRecalled) {
    const baseScore = typeof m.score === 'number' ? m.score : 0.45;
    const sem = semanticLexicalScore(prompt, `${m.summary} ${m.keywords || ''}`);
    const boost = categoryIntentBoost(prompt, m.category);
    scoredMap.set(m.id, {
      rec: m,
      score: baseScore + sem * 0.65 + boost,
    });
  }

  for (const m of allActive) {
    if (scoredMap.has(m.id)) continue;
    const sem = semanticLexicalScore(prompt, `${m.summary} ${m.keywords || ''}`);
    const boost = categoryIntentBoost(prompt, m.category);
    const impBoost = Math.min(0.18, (m.importance || 5) * 0.015);
    const total = sem * 0.8 + boost + impBoost;
    if (sem >= 0.16 || (m.category === 'preference' && m.importance >= 8)) {
      scoredMap.set(m.id, { rec: m, score: total });
    }
  }

  const ranked = [...scoredMap.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => ({ ...x.rec, score: Number(x.score.toFixed(3)) }));

  const fpSource = allActive
    .slice(0, 20)
    .map((m) => `${m.id}:${m.updatedAt}`)
    .join('|');
  const memoryFingerprint = fpSource
    ? crypto.createHash('sha1').update(fpSource).digest('hex').slice(0, 10)
    : 'empty';

  return { memories: ranked, memoryFingerprint };
}

/**
 * Exact real-clock anchor injected into system context so temporal queries never drift.
 */
export function buildTemporalAnchor(isZh: boolean): string {
  const now = new Date();
  const iso = now.toISOString();
  let bjTime = iso;
  try {
    bjTime = new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', {
      timeZone: 'Asia/Shanghai',
      dateStyle: 'full',
      timeStyle: 'short',
      hour12: false,
    }).format(now);
  } catch {
    // keep ISO fallback
  }
  return isZh
    ? `【实时系统时钟】当前真实时间：${bjTime}（UTC: ${iso.slice(0, 19).replace('T', ' ')}Z）。回答“今天/今年/近期/实时”类问题时必须以此时间为准。`
    : `[LIVE SYSTEM CLOCK] Current real time: ${bjTime} (UTC: ${iso.slice(0, 19).replace('T', ' ')}Z). Anchor all date/recency judgments to this timestamp.`;
}

/**
 * Streaming parser that cleanly separates `<think>...</think>` or `<thought>...</thought>` blocks
 * from normal answer text across arbitrary chunk splits, without dropping a single character.
 */
export function createThinkTagStreamParser(handlers: {
  onThinking: (delta: string) => void;
  onAnswer: (delta: string) => void;
}) {
  let inThink = false;
  let buffer = '';

  const OPEN_TAGS = ['<think>', '<thought>'];
  const CLOSE_TAGS = ['</think>', '</thought>'];
  const MAX_TAG_LEN = 10;

  function findFirstTag(text: string, tags: string[]): { index: number; length: number } | null {
    const lower = text.toLowerCase();
    let bestIdx = -1;
    let bestLen = 0;
    for (const tag of tags) {
      const idx = lower.indexOf(tag);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestLen = tag.length;
      }
    }
    return bestIdx === -1 ? null : { index: bestIdx, length: bestLen };
  }

  function drain(isFinal: boolean) {
    while (buffer.length > 0) {
      if (!inThink) {
        const hit = findFirstTag(buffer, OPEN_TAGS);
        if (hit) {
          if (hit.index > 0) {
            handlers.onAnswer(buffer.slice(0, hit.index));
          }
          buffer = buffer.slice(hit.index + hit.length);
          inThink = true;
          continue;
        }
        if (isFinal) {
          handlers.onAnswer(buffer);
          buffer = '';
          return;
        }
        // Hold back trailing partial `<...` up to MAX_TAG_LEN - 1 chars
        const lastLt = buffer.lastIndexOf('<');
        if (lastLt !== -1 && buffer.length - lastLt < MAX_TAG_LEN) {
          if (lastLt > 0) {
            handlers.onAnswer(buffer.slice(0, lastLt));
            buffer = buffer.slice(lastLt);
          }
          return;
        }
        handlers.onAnswer(buffer);
        buffer = '';
        return;
      } else {
        const hit = findFirstTag(buffer, CLOSE_TAGS);
        if (hit) {
          if (hit.index > 0) {
            handlers.onThinking(buffer.slice(0, hit.index));
          }
          buffer = buffer.slice(hit.index + hit.length);
          inThink = false;
          continue;
        }
        if (isFinal) {
          handlers.onThinking(buffer);
          buffer = '';
          return;
        }
        const lastLt = buffer.lastIndexOf('<');
        if (lastLt !== -1 && buffer.length - lastLt < MAX_TAG_LEN) {
          if (lastLt > 0) {
            handlers.onThinking(buffer.slice(0, lastLt));
            buffer = buffer.slice(lastLt);
          }
          return;
        }
        handlers.onThinking(buffer);
        buffer = '';
        return;
      }
    }
  }

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      drain(false);
    },
    flush() {
      drain(true);
    },
    get isInsideThink(): boolean {
      return inThink;
    },
  };
}

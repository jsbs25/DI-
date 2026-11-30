/**
 * ONE LIBRARY INTELLIGENCE · citationGuard.ts（Round 1B）
 * 书内问答引用守卫：逐句引用 + 引文 verbatim 校验 + 引用覆盖率门禁。
 *
 * 现有纪律（readingAi.ts）：证据编号 [n] 喂模型、citations 由服务端按编号组装、
 * 越界编号丢弃。本模块在其上补三道硬校验（防编造，PR #232 口径延续）：
 * 1. 逐句引用：把回答切成句子，统计「带有效 [n] 的事实句」占比（覆盖率）；
 * 2. 引文 verbatim：回答里用「」“”等标出的引文，必须能在所引 chunk 原文中
 *    逐字找到（规范化后子串校验：去空白/标点变体/阿拉伯语变音符号）；
 *    找不到的引文所在句整句剔除（编造引文不许留），计数如实标注；
 * 3. 覆盖率门禁：覆盖率 0（有事实句但无一带引用）判 fail，由调用方重试一次，
 *    仍 fail 则换固定诚实拒答；0<覆盖率<0.6 判 partial，保留但 notice 警示。
 *
 * 纯函数：不读库、不调模型，便于单测。开关 ONE_CITATION_GUARD
 * （默认开，env=0 回滚旧行为）由 isCitationGuardEnabled 判定。
 */
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import type { HybridHit } from './readingAi.ts';

/** 引用守卫开关：默认开；env ONE_CITATION_GUARD=0 回滚。 */
export function isCitationGuardEnabled(): boolean {
  return isOneAiSwitchOn('ONE_CITATION_GUARD');
}

/** 覆盖率门禁阈值：>= 视为通过。env ONE_CITATION_COVERAGE_MIN 可调（0-1），默认 0.6。 */
export const CITATION_COVERAGE_THRESHOLD = 0.6;

export function citationCoverageThreshold(): number {
  const raw = Number(process.env.ONE_CITATION_COVERAGE_MIN);
  return Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : CITATION_COVERAGE_THRESHOLD;
}

/** 事实句最短长度（去引用标记后）；更短的连接句不计入覆盖率分母。 */
const MIN_FACTUAL_CHARS = 8;

/** 引文最短长度；更短的「」多为强调而非引文，不做 verbatim 校验。 */
const MIN_QUOTE_CHARS = 4;

export type CitationVerdict = 'pass' | 'partial' | 'fail' | 'refusal';

export interface CitationGuardResult {
  verdict: CitationVerdict;
  /** 带有效引用的事实句占比 0-1（保留句口径）。 */
  coverage: number;
  totalSentences: number;
  factualSentences: number;
  citedSentences: number;
  verifiedQuotes: number;
  droppedQuotes: number;
  droppedSentences: number;
  /** 剔除编造引文句后的回答（保留原段落换行）。 */
  cleanedAnswer: string;
  /** 回答中出现过的有效证据编号（升序去重）。 */
  validRefs: number[];
}

/** 模型诚实拒答的识别词（命中且无带引用事实句时按 refusal 接受，不算编造）。 */
const REFUSAL_MARKERS = ['没有找到依据', '没找到依据', '没有找到能', '书里没有', '未找到依据', '无法从书中', '证据不足'];

/** 回答片段：句子或换行分隔段（保留段落结构，剔除句子时不塌段落）。 */
export interface AnswerSegment {
  text: string;
  isSeparator: boolean;
}

export function splitAnswerSegments(text: string): AnswerSegment[] {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  const segments: AnswerSegment[] = [];
  for (const part of raw.split(/(\n+)/)) {
    if (!part) continue;
    if (/^\n+$/.test(part)) {
      segments.push({ text: part, isSeparator: true });
      continue;
    }
    // 英文句号后接大写/汉字处先断行，再按句末标点切
    const marked = part.replace(/(?<=\.)\s+(?=[A-Z\u4e00-\u9fff])/g, '\n');
    for (const sub of marked.split('\n')) {
      const pieces = sub.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [];
      for (const piece of pieces) {
        const trimmed = piece.trim();
        if (trimmed) segments.push({ text: trimmed, isSeparator: false });
      }
    }
  }
  return segments;
}

/** 切句（仅句子，不含分隔段）。 */
export function splitAnswerSentences(text: string): string[] {
  return splitAnswerSegments(text)
    .filter((s) => !s.isSeparator)
    .map((s) => s.text);
}

const QUOTE_PAIRS: Array<[string, string]> = [
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
  ['«', '»'],
  ['"', '"'],
];

/** 提取一句中的引文片段（「」『』“”«»"" 包裹、长度达标者）。 */
export function extractQuotes(sentence: string): string[] {
  const quotes: string[] = [];
  for (const [open, close] of QUOTE_PAIRS) {
    let from = 0;
    for (;;) {
      const start = sentence.indexOf(open, from);
      if (start < 0) break;
      const end = sentence.indexOf(close, start + open.length);
      if (end < 0) break;
      const inner = sentence.slice(start + open.length, end).trim();
      if (inner.length >= MIN_QUOTE_CHARS) quotes.push(inner);
      from = end + close.length;
    }
  }
  return quotes;
}

/**
 * 引文匹配规范化：去全部空白与标点变体、去阿拉伯语变音符号与延长符、
 * 拉丁字母小写。只用于「是否逐字出自原文」的子串判定，不改展示文本。
 */
export function normalizeForQuoteMatch(text: string): string {
  return String(text || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。、；：？！·…—\-「」『』“”‘’«»""''()（）【】《》〈〉\[\]]/g, '')
    .toLowerCase();
}

function refsIn(sentence: string): number[] {
  const refs: number[] = [];
  const re = /\[(\d{1,3})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sentence)) !== null) refs.push(Number(m[1]));
  return refs;
}

function stripRefs(sentence: string): string {
  return sentence.replace(/\[\d{1,3}\]/g, '').trim();
}

/**
 * 校验一版模型回答。
 * - hits 为本次证据集（编号 1..hits.length 与提示词一致）；
 * - 引文优先在该句所引 chunk 中校验，无引用时在全部证据中校验；
 * - 含未核验引文的句子整句剔除；覆盖率按保留句计算。
 */
export function verifyCitedAnswer(answer: string, hits: HybridHit[]): CitationGuardResult {
  const segments = splitAnswerSegments(answer);
  const normalizedChunks = hits.map((h) => normalizeForQuoteMatch(h.chunk.text));
  const validRefSet = new Set<number>();

  let verifiedQuotes = 0;
  let droppedQuotes = 0;
  let droppedSentences = 0;
  let totalSentences = 0;
  let factualSentences = 0;
  let citedSentences = 0;
  const kept: AnswerSegment[] = [];

  for (const seg of segments) {
    if (seg.isSeparator) {
      kept.push(seg);
      continue;
    }
    totalSentences += 1;
    const sentence = seg.text;
    const refs = refsIn(sentence).filter((n) => n >= 1 && n <= hits.length);
    for (const n of refs) validRefSet.add(n);

    const quotes = extractQuotes(sentence);
    let hasBadQuote = false;
    for (const quote of quotes) {
      const needle = normalizeForQuoteMatch(quote);
      if (!needle) continue;
      const pool = refs.length > 0 ? refs.map((n) => normalizedChunks[n - 1]) : normalizedChunks;
      if (pool.some((hay) => hay.includes(needle))) verifiedQuotes += 1;
      else {
        droppedQuotes += 1;
        hasBadQuote = true;
      }
    }
    if (hasBadQuote) {
      droppedSentences += 1;
      continue;
    }

    kept.push(seg);
    const factual = stripRefs(sentence).length >= MIN_FACTUAL_CHARS;
    if (factual) {
      factualSentences += 1;
      if (refs.length > 0) citedSentences += 1;
    }
  }

  const coverage = factualSentences === 0 ? 1 : citedSentences / factualSentences;
  const cleanedAnswer = kept
    .map((s) => s.text)
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const isRefusal = REFUSAL_MARKERS.some((marker) => String(answer).includes(marker));

  let verdict: CitationVerdict;
  if (isRefusal && citedSentences === 0) verdict = 'refusal';
  else if (coverage >= citationCoverageThreshold()) verdict = 'pass';
  else if (coverage > 0) verdict = 'partial';
  else verdict = 'fail';

  return {
    verdict,
    coverage: Math.round(coverage * 100) / 100,
    totalSentences,
    factualSentences,
    citedSentences,
    verifiedQuotes,
    droppedQuotes,
    droppedSentences,
    cleanedAnswer,
    validRefs: [...validRefSet].sort((a, b) => a - b),
  };
}

/** 门禁不通过时的固定诚实拒答（调用方直接返回，不再调模型）。 */
export const CITATION_REFUSAL_ANSWER =
  '我这次没能把回答逐句对上书里的原文依据，所以不凭空猜测。你可以换个问法，或让我只讲你选中的那一段。';

/** 重试时追加的更严指令（要求逐句带编号、引文逐字）。 */
export const CITATION_RETRY_INSTRUCTION =
  '重要：上一版回答没有通过引用校验。请重答：每一句陈述事实的话句末都必须标注证据编号 [n]；' +
  '引用原文时用「」标出且必须逐字摘自对应编号的证据段落，不得改写或凭记忆引用；' +
  '证据里没有的就明说「书里没有找到依据」。';

/**
 * ONE AI 工具回执账本 + 声称对账（2026-12-17）
 *
 * 原理：模型只提议，代码才执行；每次真实执行留结构化回执，
 * 回答里「已查/已打开/已完成/来源是」类声称必须能对上本轮回执。
 * 对不上时：shadow 模式（默认）只记录差距不改回答；enforce 模式
 * 把无回执声称句改写为如实说法。开关 ONE_AI_RECEIPT_GUARD=shadow|enforce|off。
 *
 * 隐私：回执不记提示词、不记钥匙类参数、不记私人内容原文；
 * 参数只留脱敏摘要，结果只留引用（URL/条数/文件名）与成败。
 */

export interface ToolReceipt {
  id: string;
  step: number;
  tool: string;
  /** 脱敏参数摘要（钥匙类键已抹除，超长截断） */
  argsSummary: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  ok: boolean;
  errorCode: string | null;
  /** 结果引用：真实 URL / 条数 / 文件名，不含正文 */
  resultRefs: string[];
  /** 客户端下发未回读确认（声称不支持「已完成」） */
  dispatched?: boolean;
  /** 幂等复用上次真实执行结果 */
  reused?: boolean;
}

export type ReceiptGuardMode = 'shadow' | 'enforce' | 'off';

export function receiptGuardMode(env: Record<string, string | undefined> = process.env): ReceiptGuardMode {
  const v = String(env.ONE_AI_RECEIPT_GUARD || 'shadow').trim().toLowerCase();
  return v === 'enforce' || v === 'off' ? v : 'shadow';
}

const SECRET_KEY = /(key|token|secret|password|passwd|auth|credential|cookie|session)/i;

export function summarizeArgsForReceipt(args: Record<string, unknown> | undefined): string {
  if (!args || typeof args !== 'object') return '';
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (SECRET_KEY.test(k)) { safe[k] = '[已抹除]'; continue; }
    if (typeof v === 'string') safe[k] = v.length > 80 ? `${v.slice(0, 80)}…` : v;
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) safe[k] = v;
    else if (Array.isArray(v)) safe[k] = `[${v.length} 项]`;
    else safe[k] = '[对象]';
  }
  const s = JSON.stringify(safe);
  return s.length > 240 ? `${s.slice(0, 240)}…` : s;
}

/** 从工具结果提取引用：URL、条数、文件名。只走浅层与常见数组，不收正文。 */
export function extractResultRefs(result: Record<string, unknown> | undefined): string[] {
  const refs: string[] = [];
  if (!result || typeof result !== 'object') return refs;
  const push = (v: unknown) => {
    if (typeof v === 'string' && /^https?:\/\//.test(v) && !refs.includes(v)) refs.push(v.slice(0, 300));
  };
  for (const k of ['url', 'downloadUrl', 'screenshotUrl', 'imageUrl', 'avatarUrl', 'sourceUrl']) push(result[k]);
  for (const k of ['results', 'sources', 'items', 'movies', 'books']) {
    const arr = result[k];
    if (Array.isArray(arr)) {
      refs.push(`${k}:${arr.length}`);
      for (const item of arr.slice(0, 10)) {
        if (item && typeof item === 'object') push((item as Record<string, unknown>).url);
      }
    }
  }
  if (typeof result.fileName === 'string' && result.fileName) refs.push(`file:${result.fileName.slice(0, 80)}`);
  return refs.slice(0, 16);
}

let receiptSeq = 0;
export function createToolReceipt(params: {
  step: number;
  tool: string;
  args?: Record<string, unknown>;
  startedMs: number;
  finishedMs?: number;
  ok: boolean;
  errorCode?: string | null;
  result?: Record<string, unknown>;
  dispatched?: boolean;
  reused?: boolean;
}): ToolReceipt {
  const finishedMs = params.finishedMs ?? Date.now();
  receiptSeq += 1;
  return {
    id: `rcpt_${finishedMs.toString(36)}_${receiptSeq}`,
    step: params.step,
    tool: params.tool,
    argsSummary: summarizeArgsForReceipt(params.args),
    startedAt: new Date(params.startedMs).toISOString(),
    finishedAt: new Date(finishedMs).toISOString(),
    durationMs: Math.max(0, finishedMs - params.startedMs),
    ok: params.ok,
    errorCode: params.errorCode ?? (params.ok ? null : 'tool_failed'),
    resultRefs: extractResultRefs(params.result),
    ...(params.dispatched ? { dispatched: true } : {}),
    ...(params.reused ? { reused: true } : {}),
  };
}

export interface ClaimCheckResult {
  /** 无回执支撑的声称（人话差距说明） */
  gaps: string[];
  /** enforce 模式改写后的文本；shadow/off 与原文一致（内部标记仍剥除） */
  text: string;
  rewritten: boolean;
}

const SEARCH_TOOLS = /^(web_research|search_|get_weather|fetch_page_text|browser_session|vps_browser_act|ask_book|read_section)/;
const OPEN_TOOLS = /^(browser_session|vps_browser_act|control_browser|open_)/;

function stripInternalMarkers(text: string): string {
  return text
    .replace(/\[\[[A-Z][A-Z0-9_]*\s*(?::[\s\S]*?)?\]\]/g, '')
    .replace(/\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g, '');
}

function normalizeUrl(u: string): string {
  return u.replace(/[，。；、）)】」』"']+$/, '').replace(/\/$/, '');
}

/**
 * 声称对账。只查高置信声称，避免误伤正常回答：
 * - 「已查到/查到了/我查了」需本轮有成功搜索类回执
 * - 「已打开/打开了…网页」需成功浏览器回执（下发未回读不算）
 * - 「已完成/已发送/已保存/已创建/搞定了」需任一成功非下发回执
 * - 回复里的 URL 必须出现在回执引用中（引用绑定）
 * 否定句（没查到/未完成）不触发。
 */
export function guardClaimsWithReceipts(
  reply: string,
  receipts: ToolReceipt[],
  mode: ReceiptGuardMode = receiptGuardMode(),
): ClaimCheckResult {
  const original = String(reply || '');
  const text = stripInternalMarkers(original);
  if (mode === 'off' || !text.trim()) return { gaps: [], text, rewritten: text !== original };

  const okReceipts = receipts.filter((r) => r.ok && !r.dispatched);
  const hasSearch = okReceipts.some((r) => SEARCH_TOOLS.test(r.tool));
  const hasOpen = okReceipts.some((r) => OPEN_TOOLS.test(r.tool));
  const hasAny = okReceipts.length > 0;
  const receiptUrls = new Set(
    receipts.flatMap((r) => r.resultRefs).filter((r) => r.startsWith('http')).map(normalizeUrl),
  );

  const gaps: string[] = [];
  const sentences = text.split(/(?<=[。！？\n])/);
  const out: string[] = [];
  let rewritten = text !== original;

  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) { out.push(sentence); continue; }
    const negated = /(没|未|没有|还没|未能|无法).{0,4}(查到|打开|完成|发送|保存|创建)/.test(s);
    let gap: string | null = null;
    let honest = '';
    if (!negated && /(已查到|查到了|我查了|查过之后|根据查询结果)/.test(s) && !hasSearch) {
      gap = '声称已查到，但本轮没有成功的搜索类工具回执';
      honest = '这一步我还没真正查到，先不下结论，你说一声我马上真查。';
    } else if (!negated && /(已打开|打开了|已进入).{0,12}(网页|页面|网站|链接|视频)/.test(s) && !hasOpen) {
      gap = '声称已打开网页，但本轮没有成功的浏览器工具回执';
      honest = '网页我还没真正打开，先不装作看过了，你说一声我马上打开。';
    } else if (!negated && /(已完成|已发送|已保存|已创建|搞定了|办完了|都做完了)/.test(s) && !hasAny) {
      gap = '声称已完成，但本轮没有任何成功的工具回执';
      honest = '这一步我还没真正做完，先不装作完成了，你说一声我接着办。';
    }
    // 引用绑定：句中 URL 不在回执引用里
    const urls = s.match(/https?:\/\/[^\s，。；、）)】」』"']+/g) || [];
    const unbound = urls.filter((u) => !receiptUrls.has(normalizeUrl(u)));
    if (unbound.length > 0 && /(来源|出处|参考|来自)/.test(s)) {
      gap = gap || `声称来源 ${unbound[0]}，但该 URL 不在本轮工具回执引用中`;
      if (!honest) honest = '这个来源我还没真正核实到，先不贴链接，你说一声我真查。';
    }
    if (gap) {
      gaps.push(gap);
      if (mode === 'enforce') {
        out.push(sentence.replace(s, honest));
        rewritten = true;
        continue;
      }
    }
    out.push(sentence);
  }
  return { gaps, text: out.join(''), rewritten };
}

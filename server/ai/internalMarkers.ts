/**
 * 内部动作标记解析/剥离（2026-11-30 Boss 截图实证修复）。
 *
 * 病灶：模型幻觉出 [[BROWSER_ACTION: search query="约旦 天气" max_results=3]]
 * 这类内部标记，服务端没有任何解析器认识它（只认 [[TOOL:{...}]] 与
 * [[ACTION:{...}]]），于是原样漏进聊天正文，还伴随「查好了」假完成——
 * 动作没真跑、结果没回喂、标记原文直接念给用户看。
 *
 * 本模块负责三件事：
 * 1) 把可识别的动作标记解析成结构化动作，调用方映射成真工具调用去执行
 *    （执行事件驱动小浏览器/工作台可视化，用户实时看见在查哪个站）；
 * 2) 把一切 [[大写内部标记]] 从可见文本剥掉（完整标记 + 未闭合尾巴）；
 * 3) 流式分片安全剥离：标记跨 chunk 边界时先扣住尾巴，绝不先漏半截。
 *
 * 边界：只认大写标记名（ACTION/EMO/TOOL/BROWSER_ACTION/CREATE_FILE 一类），
 * 正文里的 [[1]]、[[note]] 等普通双括号内容不碰。
 */

export interface MarkerAction {
  kind: 'search' | 'open';
  query?: string;
  url?: string;
  maxResults?: number;
  raw: string;
}

/** 完整标记：[[NAME]] 或 [[NAME: ...]]，NAME 为大写字母开头的内部标记名 */
const COMPLETE_MARKER_RE = /\[\[([A-Z][A-Z0-9_]*)\s*(?::([\s\S]*?))?\]\]/g;
/** 未闭合尾巴（流式分片留下的半截标记） */
const UNCLOSED_TAIL_RE = /\[\[[A-Z][\s\S]*$/;
/** 只有动作类标记才解析成真动作；其余（EMO 等）只剥离 */
const ACTION_NAME_RE = /(ACTION|SEARCH|BROWSER|OPEN|RESEARCH|WEB)/;

function parseMarkerArgs(body: string): { query?: string; url?: string; maxResults?: number; verb?: string } {
  const out: { query?: string; url?: string; maxResults?: number; verb?: string } = {};
  const text = String(body || '').trim();
  if (!text) return out;

  // JSON 形态：{"action":"search","query":"..."} / {"query":"...","url":"..."}
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      if (typeof obj.query === 'string') out.query = obj.query.trim();
      if (typeof obj.url === 'string') out.url = obj.url.trim();
      const mr = obj.max_results ?? obj.maxResults ?? obj.limit;
      if (typeof mr === 'number' && Number.isFinite(mr)) out.maxResults = Math.trunc(mr);
      const verb = obj.action ?? obj.type ?? obj.verb;
      if (typeof verb === 'string') out.verb = verb.trim().toLowerCase();
      return out;
    } catch {
      // 落到 key=value 解析
    }
  }

  // key=value 形态：search query="约旦 天气" max_results=3
  const kvRe = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  let m: RegExpExecArray | null;
  while ((m = kvRe.exec(text)) !== null) {
    const key = m[1].toLowerCase();
    const value = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (key === 'query' || key === 'q' || key === 'keyword' || key === 'keywords') out.query = value;
    else if (key === 'url' || key === 'link' || key === 'href') out.url = value;
    else if (key === 'max_results' || key === 'maxresults' || key === 'limit' || key === 'count') {
      const n = Number.parseInt(value, 10);
      if (Number.isFinite(n)) out.maxResults = n;
    } else if (key === 'action' || key === 'type' || key === 'verb' || key === 'mode') out.verb = value.toLowerCase();
  }
  if (out.query || out.url) return out;

  // 动词形态：search 约旦 天气 / open https://example.com
  const verbMatch = text.match(/^(search|open|visit|browse|research|lookup|查|搜|打开)\s+([\s\S]+)$/i);
  if (verbMatch) {
    out.verb = verbMatch[1].toLowerCase();
    const rest = verbMatch[2].trim().replace(/^["']|["']$/g, '');
    if (/^https?:\/\//i.test(rest)) out.url = rest;
    else out.query = rest;
    return out;
  }

  // 裸 URL / 裸关键词
  if (/^https?:\/\/\S+$/i.test(text)) out.url = text;
  return out;
}

function toMarkerAction(name: string, body: string, raw: string): MarkerAction | null {
  if (!ACTION_NAME_RE.test(name)) return null;
  const parsed = parseMarkerArgs(body);
  const verb = parsed.verb || '';
  const wantsOpen = /open|visit|browse/.test(verb) || name.includes('OPEN');
  if (parsed.url && (wantsOpen || !parsed.query)) {
    return { kind: 'open', url: parsed.url, raw };
  }
  if (parsed.query) {
    return { kind: 'search', query: parsed.query, maxResults: parsed.maxResults, raw };
  }
  if (parsed.url) return { kind: 'open', url: parsed.url, raw };
  return null;
}

/**
 * 解析文本里的动作标记：可识别的转成结构化动作，其余标记一律剥离。
 * 返回的 cleanText 保证不含任何 [[大写标记]] 残留。
 */
export function parseActionMarkers(text: string): { cleanText: string; actions: MarkerAction[] } {
  const actions: MarkerAction[] = [];
  const withoutComplete = String(text || '').replace(COMPLETE_MARKER_RE, (all, name: string, body?: string) => {
    const action = toMarkerAction(String(name || ''), String(body || ''), all);
    if (action) actions.push(action);
    return '';
  });
  return { cleanText: stripInternalMarkers(withoutComplete), actions };
}

/** 裸内部标记名（无 [[ ]] 包裹）：BROWSER_ACTION / CREATE_FILE 等大写标记词本身绝不许进可见文本 */
const BARE_MARKER_RE = /\b(?:BROWSER_ACTION|CREATE_FILE|TOOL_CALL)\b\s*[:：]?/g;

/** 只剥离：完整标记 + 裸标记名 + 未闭合尾巴 + 结尾孤儿 [[ / [（流式残片） */
export function stripInternalMarkers(text: string): string {
  return String(text || '')
    .replace(COMPLETE_MARKER_RE, '')
    .replace(BARE_MARKER_RE, '')
    .replace(UNCLOSED_TAIL_RE, '')
    .replace(/\[\[$/, '')
    .replace(/\[$/, '');
}

/**
 * 流式安全剥离器：逐 chunk 喂入，只吐「不可能再被后续分片吃掉」的干净前缀。
 * 标记跨 chunk 边界时扣住 [[ 之后的部分，闭合后整段剥掉，未闭合在 flush 时剥掉。
 */
export function createMarkerStreamStripper(): { push: (chunk: string) => string; flush: () => string } {
  let acc = '';
  let emitted = 0;
  const compute = (flushAll: boolean): string => {
    let work = acc;
    if (!flushAll) {
      const lastOpen = work.lastIndexOf('[[');
      if (lastOpen >= 0 && !work.slice(lastOpen).includes(']]')) {
        work = work.slice(0, lastOpen);
      } else if (work.endsWith('[')) {
        work = work.slice(0, -1);
      }
    }
    const cleaned = stripInternalMarkers(work);
    const out = cleaned.slice(emitted);
    emitted = cleaned.length;
    return out;
  };
  return {
    push(chunk: string) {
      acc += String(chunk || '');
      return compute(false);
    },
    flush() {
      return compute(true);
    },
  };
}

/**
 * 未真执行不许说已完成：动作刚被解析出来（还没跑、更没拿到结果）时，
 * 把回复里的完成声称改成进行时。只动搜索/打开类声称，不动普通聊天措辞。
 */
export function neutralizePrematureActionClaims(text: string, pendingKinds: Array<'search' | 'open'>): string {
  let out = String(text || '');
  if (pendingKinds.includes('search')) {
    out = out
      .replace(/(已经|已)?查好了/g, '正在查')
      .replace(/(已经|已)?查到了/g, '正在查')
      .replace(/(已经|已)?搜好了/g, '正在搜')
      .replace(/(已经|已)?搜到了/g, '正在搜')
      .replace(/查好了/g, '正在查')
      .replace(/搜好了/g, '正在搜');
  }
  if (pendingKinds.includes('open')) {
    out = out
      .replace(/(已经|已)?打开好了/g, '正在打开')
      .replace(/(已经|已)?打开了/g, '正在打开');
  }
  return out;
}

/** 伙伴通道（companion-turn）映射：动作 → 前端真执行的工具调用（小浏览器可视化） */
export function markerActionToCompanionToolCall(
  action: MarkerAction
): { name: string; args: Record<string, unknown> } | null {
  if (action.kind === 'search' && action.query) {
    return { name: 'browser_and_search', args: { mode: 'search', query: action.query } };
  }
  if (action.kind === 'open' && action.url) {
    return { name: 'open_browser', args: { url: action.url } };
  }
  return null;
}

/** 自主执行引擎映射：动作 → 服务端真执行的工具调用（结果回喂模型后再回复） */
export function markerActionToAgentToolCall(
  action: MarkerAction
): { name: string; args: Record<string, unknown> } | null {
  if (action.kind === 'search' && action.query) {
    return { name: 'web_research', args: { query: action.query } };
  }
  if (action.kind === 'open' && action.url) {
    return { name: 'web_research', args: { query: action.url, url: action.url } };
  }
  return null;
}

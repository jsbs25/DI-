/**
 * ONE AI · Autonomous ReAct Tool Engine for AI Center
 *
 * Equips the AI Center orchestrator with real, deterministic, sandbox-safe tool execution
 * mid-reasoning (compatible with Gemini Interactions API function calling, OpenAI-compatible
 * tool calling via oneAiRouter, and structured text fallback).
 *
 * Built-in Tools:
 *  1. web_search             — Live multi-provider web search (appends directly to turn sources)
 *  2. fetch_webpage          — SSRF-protected full-page content reader
 *  3. calculate_precision    — Zero-hallucination pure-TS math evaluator
 *  4. search_earth_knowledge — EARTH ONE local archive + permission-filtered Hybrid RAG
 *  5. live_weather           — Real-time Open-Meteo geocoded weather & forecast
 *  6. world_clock            — Real IANA timezone global clock
 *  7. translate_precision    — High-precision multilingual & dialect translation
 *  8. save_user_memory       — Anti-pollution persistent memory writer
 */
import { getSafeBrowserFetchUrl } from '../browserProxyEngine.ts';
import { searchEarthIndex, type SearchableStore } from '../jupiterSearch.ts';
import { translateStructured } from '../translationEngine.ts';
import { fetchAndExtract, searchWebProviders } from '../webFetcher.ts';
import type { UnifiedToolSpec } from '../oneAi/types.ts';
import { scrubStructuredStrings } from './confidentialityLock.ts';
import { evaluateSafeMath } from './headlessTerminal.ts';
import { aiMemoryStore, type MemoryCategory } from './memoryStore.ts';
import { retrieveHybridRag } from './rag/retrieve.ts';
import type { HubSourceItem } from './hubOrchestrator.ts';
import { contactAliasStore } from '../desktopControl/contactAliasStore.ts';
import { jarvisDesktopController } from '../desktopControl/visionComputerUseAgent.ts';

export interface HubToolExecutionContext {
  store: SearchableStore;
  subjectKey: string;
  isZh: boolean;
  webSearchAllowed: boolean;
  sources: HubSourceItem[];
  onSourcesUpdated?: (sources: HubSourceItem[]) => void;
  onMemorySaved?: (item: { id: string; category: string; summary: string }) => void;
  signal?: AbortSignal;
}

export interface HubToolRunResult {
  ok: boolean;
  toolName: string;
  summary: string;
  data: Record<string, unknown>;
  durationMs: number;
}

export const HUB_TOOL_SPECS: UnifiedToolSpec[] = [
  {
    name: 'web_search',
    description:
      'Search the live web for up-to-date facts, prices, news, technical documentation, benchmarks, or official sources. Returns indexed sources [n] you can cite directly.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Concise, targeted search query (Chinese or English)' },
        maxResults: { type: 'integer', description: 'Number of results to fetch (1-6, default 4)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'fetch_webpage',
    description:
      'Fetch and read the main text content of a specific http(s) URL (official docs, news article, GitHub README, etc.).',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full http:// or https:// URL to read' },
      },
      required: ['url'],
    },
  },
  {
    name: 'calculate_precision',
    description:
      'Evaluate exact arithmetic, powers, roots, trigonometry, logarithms, percentages, or compound math expressions deterministically without approximation errors.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Math expression e.g. "(128500 * 0.045) / 12 + sqrt(144)" or "pow(1.06, 10)"',
        },
      },
      required: ['expression'],
    },
  },
  {
    name: 'search_earth_knowledge',
    description:
      'Search the EARTH ONE internal archive, books, and the user private/public RAG knowledge base for matching passages.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic, book title, concept, or keyword to look up' },
        topK: { type: 'integer', description: 'Maximum matches to return (1-6, default 4)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'live_weather',
    description: 'Fetch live current weather conditions and today/tomorrow forecast for any city worldwide.',
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: 'City name in Chinese or English, e.g. "Beijing", "Amman", "Tokyo"' },
      },
      required: ['city'],
    },
  },
  {
    name: 'world_clock',
    description: 'Get the exact current local date, weekday, and time in any major city or IANA timezone.',
    parameters: {
      type: 'object',
      properties: {
        cityOrTimezone: {
          type: 'string',
          description: 'City name or IANA timezone, e.g. "Beijing", "Amman", "New York", "America/Los_Angeles", "UTC"',
        },
      },
      required: ['cityOrTimezone'],
    },
  },
  {
    name: 'translate_precision',
    description:
      'Perform high-accuracy translation with dialect/register fidelity (supports Chinese, English, MSA Arabic, Levantine/Jordanian Arabic, Japanese, French, Spanish, Russian).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to translate (up to 1500 chars)' },
        targetLang: { type: 'string', description: 'Target language, e.g. "English", "Chinese", "Levantine Jordanian Arabic"' },
      },
      required: ['text', 'targetLang'],
    },
  },
  {
    name: 'save_user_memory',
    description:
      'Persist a durable user preference, ongoing project, goal, or key personal fact across sessions when the user explicitly asks to remember it or states a clear long-term preference.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          enum: ['preference', 'project', 'goal', 'fact', 'habit', 'decision'],
          description: 'Memory category',
        },
        summary: { type: 'string', description: 'Concise factual summary (6-160 chars)' },
      },
      required: ['category', 'summary'],
    },
  },
  {
    name: 'send_wechat_message',
    description:
      'Open the pinned macOS WeChat window, resolve relationship aliases (like 老婆 -> remark name), find the contact, type the Chinese/English message, and send it directly with visual verification.',
    parameters: {
      type: 'object',
      properties: {
        contact: { type: 'string', description: 'Relationship alias (e.g. 老婆) or exact WeChat remark name.' },
        message: { type: 'string', description: 'Exact message text to send.' },
      },
      required: ['contact', 'message'],
    },
  },
  {
    name: 'save_contact_alias',
    description:
      'Save a mapping from a natural relationship nickname (e.g. 老婆, 妈妈) to the real WeChat remark name for future automatic messaging.',
    parameters: {
      type: 'object',
      properties: {
        alias: { type: 'string', description: 'Nickname such as 老婆, 老公, 妈妈, 老板' },
        targetName: { type: 'string', description: 'Exact WeChat remark name or contact name' },
      },
      required: ['alias', 'targetName'],
    },
  },
  {
    name: 'control_youtube_pinned',
    description:
      'Open or operate YouTube strictly inside the single pinned YouTube window/tab (search, play first video, pause/play, seek forward/backward, volume, mute, fullscreen, next). Never opens duplicate windows unless forceNew is explicitly requested.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['open', 'search', 'play_first', 'play_pause', 'play', 'pause', 'seek_forward', 'seek_backward', 'volume', 'mute', 'fullscreen', 'next'],
        },
        query: { type: 'string', description: 'Search keywords when action is search' },
        seconds: { type: 'number', description: 'Seconds for seek_forward / seek_backward' },
        volume: { type: 'number', description: 'Volume 0-100 when action is volume' },
        forceNew: { type: 'boolean', description: 'Only true if user explicitly asks to open a brand new window' },
      },
      required: ['action'],
    },
  },
  {
    name: 'control_computer',
    description:
      'Execute any multi-step visual macOS desktop or cloud browser task (click UI elements, type text, switch apps, fill forms, navigate pinned websites) using the high-precision vision computer-use loop.',
    parameters: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Full natural-language goal for the computer-use agent' },
        url: { type: 'string', description: 'Optional starting https:// URL' },
        channel: { type: 'string', enum: ['auto', 'macos_local', 'cloud_browser'] },
      },
      required: ['goal'],
    },
  },
];

export function getGeminiHubToolDeclarations(webSearchAllowed: boolean) {
  return HUB_TOOL_SPECS.filter((t) => webSearchAllowed || (t.name !== 'web_search' && t.name !== 'fetch_webpage')).map(
    (t) => ({
      type: 'function' as const,
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }),
  );
}

export function getUnifiedHubToolSpecs(webSearchAllowed: boolean): UnifiedToolSpec[] {
  return HUB_TOOL_SPECS.filter((t) => webSearchAllowed || (t.name !== 'web_search' && t.name !== 'fetch_webpage'));
}

function toDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

const CITY_TZ_MAP: Array<{ aliases: string[]; tz: string; labelZh: string; labelEn: string }> = [
  { aliases: ['beijing', 'shanghai', 'china', '北京', '上海', '中国', '深圳', '广州'], tz: 'Asia/Shanghai', labelZh: '中国标准时间 (北京)', labelEn: 'China Standard Time (Beijing)' },
  { aliases: ['amman', 'jordan', '安曼', '约旦'], tz: 'Asia/Amman', labelZh: '安曼 (约旦)', labelEn: 'Amman, Jordan' },
  { aliases: ['dubai', 'uae', '迪拜', '阿联酋'], tz: 'Asia/Dubai', labelZh: '迪拜', labelEn: 'Dubai' },
  { aliases: ['riyadh', 'saudi', '利雅得', '沙特'], tz: 'Asia/Riyadh', labelZh: '利雅得', labelEn: 'Riyadh' },
  { aliases: ['cairo', 'egypt', '开罗', '埃及'], tz: 'Africa/Cairo', labelZh: '开罗', labelEn: 'Cairo' },
  { aliases: ['tokyo', 'japan', '东京', '日本'], tz: 'Asia/Tokyo', labelZh: '东京', labelEn: 'Tokyo' },
  { aliases: ['seoul', 'korea', '首尔', '韩国'], tz: 'Asia/Seoul', labelZh: '首尔', labelEn: 'Seoul' },
  { aliases: ['singapore', '新加坡'], tz: 'Asia/Singapore', labelZh: '新加坡', labelEn: 'Singapore' },
  { aliases: ['hong kong', 'hk', '香港'], tz: 'Asia/Hong_Kong', labelZh: '香港', labelEn: 'Hong Kong' },
  { aliases: ['london', 'uk', '伦敦', '英国'], tz: 'Europe/London', labelZh: '伦敦', labelEn: 'London' },
  { aliases: ['paris', 'france', '巴黎', '法国'], tz: 'Europe/Paris', labelZh: '巴黎', labelEn: 'Paris' },
  { aliases: ['berlin', 'germany', '柏林', '德国'], tz: 'Europe/Berlin', labelZh: '柏林', labelEn: 'Berlin' },
  { aliases: ['new york', 'nyc', '纽约'], tz: 'America/New_York', labelZh: '纽约', labelEn: 'New York' },
  { aliases: ['san francisco', 'los angeles', 'la', 'sf', '洛杉矶', '旧金山'], tz: 'America/Los_Angeles', labelZh: '洛杉矶 / 旧金山', labelEn: 'Los Angeles / San Francisco' },
  { aliases: ['sydney', '悉尼'], tz: 'Australia/Sydney', labelZh: '悉尼', labelEn: 'Sydney' },
  { aliases: ['utc', 'gmt', '世界时'], tz: 'UTC', labelZh: 'UTC 世界标准时', labelEn: 'UTC' },
];

function withToolTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Tool aborted'));
      return;
    }
    const timer = setTimeout(() => reject(new Error(`Tool timed out after ${ms}ms`)), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Tool aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

async function runWeatherLookup(city: string, isZh: boolean, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const q = city.trim() || 'Beijing';
  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=${isZh ? 'zh' : 'en'}&format=json`;
  const geoRes = await fetch(geoUrl, { signal });
  if (!geoRes.ok) throw new Error(`Geocoding failed (${geoRes.status})`);
  const geo = (await geoRes.json()) as { results?: Array<{ name: string; country?: string; latitude: number; longitude: number; timezone?: string }> };
  const place = geo.results?.[0];
  if (!place) {
    return { found: false, city: q, message: isZh ? `未找到城市「${q}」` : `City "${q}" not found` };
  }
  const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=2&timezone=auto`;
  const wxRes = await fetch(wxUrl, { signal });
  if (!wxRes.ok) throw new Error(`Weather API failed (${wxRes.status})`);
  const wx = (await wxRes.json()) as any;
  return {
    found: true,
    city: place.name,
    country: place.country || '',
    timezone: wx.timezone || place.timezone || 'UTC',
    current: wx.current || {},
    daily: wx.daily || {},
  };
}

/**
 * Executes a single validated AI Center tool with bounded timeout and strict confidentiality scrubbing.
 */
export async function executeHubTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: HubToolExecutionContext,
): Promise<HubToolRunResult> {
  const started = Date.now();
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  try {
    if (toolName === 'calculate_precision') {
      const expr = String(args.expression || '').trim();
      const res = evaluateSafeMath(expr);
      if (!res.ok) {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? `无法解析数学表达式：${expr}` : `Invalid expression: ${expr}`,
          data: { error: 'invalid_expression', expression: expr },
          durationMs: Math.max(1, Date.now() - started),
        };
      }
      return {
        ok: true,
        toolName,
        summary: `${expr} = ${res.formatted}`,
        data: { expression: expr, value: res.value, formatted: res.formatted },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'web_search') {
      if (!ctx.webSearchAllowed) {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? '用户已关闭联网搜索' : 'Web search is disabled by user',
          data: { error: 'web_search_disabled' },
          durationMs: Math.max(1, Date.now() - started),
        };
      }
      const query = String(args.query || '').trim().slice(0, 220);
      const maxResults = Math.max(1, Math.min(6, Number(args.maxResults) || 4));
      if (!query) {
        return { ok: false, toolName, summary: 'Empty query', data: { error: 'empty_query' }, durationMs: 1 };
      }
      const hits = await withToolTimeout(
        searchWebProviders(query, maxResults, ctx.isZh ? 'zh' : 'en'),
        6500,
        ctx.signal,
      );
      const seen = new Set(ctx.sources.map((s) => s.url));
      const added: HubSourceItem[] = [];
      for (const h of hits) {
        if (!h?.url || !/^https?:\/\//i.test(h.url) || seen.has(h.url)) continue;
        seen.add(h.url);
        const item: HubSourceItem = {
          id: `src_tool_${ctx.sources.length + 1}`,
          index: ctx.sources.length + 1,
          title: String(h.title || toDomain(h.url)).trim(),
          url: h.url,
          domain: toDomain(h.url),
          snippet: String(h.snippet || '').trim().slice(0, 280),
        };
        ctx.sources.push(item);
        added.push(item);
      }
      if (added.length > 0) {
        ctx.onSourcesUpdated?.([...ctx.sources]);
      }
      return {
        ok: true,
        toolName,
        summary: ctx.isZh ? `检索「${query}」命中 ${added.length} 条新来源` : `Found ${added.length} new sources for "${query}"`,
        data: {
          query,
          results: added.map((s) => ({ index: s.index, title: s.title, url: s.url, snippet: s.snippet })),
        },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'fetch_webpage') {
      if (!ctx.webSearchAllowed) {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? '联网读取已关闭' : 'Web fetch disabled',
          data: { error: 'web_search_disabled' },
          durationMs: 1,
        };
      }
      const rawUrl = String(args.url || '').trim();
      const safe = getSafeBrowserFetchUrl(rawUrl);
      if (!safe) {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? '不安全的或无效的网页地址' : 'Unsafe or invalid URL',
          data: { error: 'unsafe_url', url: rawUrl },
          durationMs: 1,
        };
      }
      const page = await withToolTimeout(fetchAndExtract(safe.toString()), 5500, ctx.signal);
      if (!page || !page.content) {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? `未能提取正文：${toDomain(safe.toString())}` : `No readable content at ${toDomain(safe.toString())}`,
          data: { error: 'empty_page', url: safe.toString() },
          durationMs: Math.max(1, Date.now() - started),
        };
      }
      const existing = ctx.sources.find((s) => s.url === safe.toString());
      let sourceIndex = existing?.index;
      if (!existing) {
        sourceIndex = ctx.sources.length + 1;
        ctx.sources.push({
          id: `src_fetch_${sourceIndex}`,
          index: sourceIndex,
          title: page.title || toDomain(safe.toString()),
          url: safe.toString(),
          domain: toDomain(safe.toString()),
          snippet: page.content.slice(0, 260),
        });
        ctx.onSourcesUpdated?.([...ctx.sources]);
      }
      return {
        ok: true,
        toolName,
        summary: ctx.isZh ? `已精读 [${sourceIndex}] ${page.title || toDomain(safe.toString())}` : `Read [${sourceIndex}] ${page.title || toDomain(safe.toString())}`,
        data: {
          sourceIndex,
          title: page.title || toDomain(safe.toString()),
          url: safe.toString(),
          excerpt: page.content.slice(0, 2800),
        },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'search_earth_knowledge') {
      const query = String(args.query || '').trim().slice(0, 240);
      const topK = Math.max(1, Math.min(6, Number(args.topK) || 4));
      const [earthHits, ragHits] = await Promise.all([
        Promise.resolve(searchEarthIndex(query, ctx.store, topK)).catch(() => []),
        withToolTimeout(
          retrieveHybridRag({
            userId: ctx.subjectKey || 'guest',
            allowedScopes: ctx.subjectKey && ctx.subjectKey !== 'guest' ? ['private', 'shared', 'public'] : ['public'],
            query,
            topK,
          }),
          3500,
          ctx.signal,
        ).catch(() => []),
      ]);
      const combinedCount = earthHits.length + ragHits.length;
      return {
        ok: true,
        toolName,
        summary: ctx.isZh ? `知识库命中 ${combinedCount} 条记录` : `Matched ${combinedCount} knowledge entries`,
        data: scrubStructuredStrings({
          query,
          archiveHits: earthHits.slice(0, topK).map((h) => ({
            title: h.title,
            kind: h.kind,
            snippet: String(h.snippet || '').slice(0, 320),
          })),
          ragHits: ragHits.slice(0, topK).map((r) => ({
            title: r.title,
            snippet: r.snippet,
            score: r.score,
          })),
        }),
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'live_weather') {
      const city = String(args.city || '').trim().slice(0, 64);
      const data = await withToolTimeout(runWeatherLookup(city, ctx.isZh, ctx.signal), 5500, ctx.signal);
      return {
        ok: Boolean(data.found),
        toolName,
        summary: data.found
          ? ctx.isZh
            ? `已获取 ${String(data.city)} 实时天气`
            : `Fetched live weather for ${String(data.city)}`
          : String(data.message || 'Not found'),
        data,
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'world_clock') {
      const input = String(args.cityOrTimezone || 'UTC').trim();
      const lower = input.toLowerCase();
      const matched = CITY_TZ_MAP.find((c) => c.aliases.some((a) => lower.includes(a)));
      const tz = matched ? matched.tz : input.includes('/') ? input : 'UTC';
      const now = new Date();
      let formatted = now.toISOString();
      try {
        formatted = new Intl.DateTimeFormat(ctx.isZh ? 'zh-CN' : 'en-US', {
          timeZone: tz,
          dateStyle: 'full',
          timeStyle: 'medium',
          hour12: false,
        }).format(now);
      } catch {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? `未识别的时区：${input}` : `Unrecognized timezone: ${input}`,
          data: { error: 'invalid_timezone', input },
          durationMs: Math.max(1, Date.now() - started),
        };
      }
      return {
        ok: true,
        toolName,
        summary: `${matched ? (ctx.isZh ? matched.labelZh : matched.labelEn) : tz}: ${formatted}`,
        data: { timezone: tz, localTime: formatted, utcIso: now.toISOString() },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'translate_precision') {
      const text = String(args.text || '').trim().slice(0, 1500);
      const targetLang = String(args.targetLang || 'English').trim();
      if (!text) {
        return { ok: false, toolName, summary: 'Empty text', data: { error: 'empty_text' }, durationMs: 1 };
      }
      const tr = await withToolTimeout(
        translateStructured({
          text,
          targetLang,
        }),
        7000,
        ctx.signal,
      );
      return {
        ok: Boolean(tr?.success && tr?.translation),
        toolName,
        summary: ctx.isZh ? `已完成 ${targetLang} 精准翻译` : `Translated to ${targetLang}`,
        data: {
          targetLang,
          translatedText: tr?.translation || '',
          detectedSourceLang: tr?.detectedSourceLang || '',
          phonetic: tr?.phonetic || '',
          nuanceNote: tr?.nuanceNote || '',
        },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'save_user_memory') {
      if (!ctx.subjectKey || ctx.subjectKey === 'guest') {
        return {
          ok: false,
          toolName,
          summary: ctx.isZh ? '访客模式不写入跨会话记忆' : 'Guest sessions do not persist memories',
          data: { persisted: false },
          durationMs: 1,
        };
      }
      const validCats = new Set(['preference', 'project', 'goal', 'fact', 'habit', 'decision']);
      const category = (validCats.has(String(args.category)) ? String(args.category) : 'preference') as MemoryCategory;
      const summary = String(args.summary || '').trim().slice(0, 160);
      const res = aiMemoryStore.upsertMemory({
        userId: ctx.subjectKey,
        category,
        summary,
        keywords: summary,
        confidence: 0.92,
        importance: 8,
      });
      if (res.action !== 'rejected' && res.memory) {
        ctx.onMemorySaved?.({ id: res.memory.id, category: res.memory.category, summary: res.memory.summary });
        return {
          ok: true,
          toolName,
          summary: ctx.isZh ? `已记住：${summary.slice(0, 48)}` : `Remembered: ${summary.slice(0, 48)}`,
          data: { persisted: true, action: res.action, id: res.memory.id },
          durationMs: Math.max(1, Date.now() - started),
        };
      }
      return {
        ok: false,
        toolName,
        summary: ctx.isZh ? '该条目未通过记忆质量校验' : 'Memory skipped by hygiene guard',
        data: { persisted: false, action: res.action },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'save_contact_alias') {
      const alias = String(args.alias || '').trim();
      const targetName = String(args.targetName || '').trim();
      if (!alias || !targetName) {
        return { ok: false, toolName, summary: '缺少称呼或备注名', data: { error: 'missing_fields' }, durationMs: 1 };
      }
      const saved = contactAliasStore.upsert({
        userId: ctx.subjectKey,
        alias,
        targetName,
        platform: 'wechat',
      });
      return {
        ok: true,
        toolName,
        summary: `已保存微信称呼映射：「${saved.alias}」→「${saved.targetName}」`,
        data: { saved },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'send_wechat_message') {
      const contact = String(args.contact || '').trim();
      const message = String(args.message || '').trim();
      const run = await jarvisDesktopController.startRun({
        userId: ctx.subjectKey,
        goal: `打开微信给${contact}发消息说${message}`,
        channel: 'macos_local',
        maxSteps: 4,
      });
      return {
        ok: true,
        toolName,
        summary: `已启动微信发送任务（收件人：${contact}）`,
        data: { runId: run.runId, status: run.status, goal: run.goal },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'control_youtube_pinned') {
      const action = String(args.action || 'open');
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const goalText =
        action === 'search' && query
          ? `在YouTube搜${query}`
          : action === 'open'
            ? (args.forceNew ? '新开一个YouTube窗口' : '打开YouTube')
            : `在YouTube执行${action}`;
      const run = await jarvisDesktopController.startRun({
        userId: ctx.subjectKey,
        goal: goalText,
        channel: 'auto',
        maxSteps: 4,
      });
      return {
        ok: true,
        toolName,
        summary: `已在固定 YouTube 窗口派发指令：${action}`,
        data: { runId: run.runId, status: run.status, action, query },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    if (toolName === 'control_computer') {
      const goal = String(args.goal || '').trim();
      const channel =
        args.channel === 'macos_local' || args.channel === 'cloud_browser' ? args.channel : 'auto';
      const run = await jarvisDesktopController.startRun({
        userId: ctx.subjectKey,
        goal,
        channel,
        startUrl: typeof args.url === 'string' ? args.url.trim() : undefined,
        maxSteps: 12,
      });
      return {
        ok: true,
        toolName,
        summary: `已启动视觉控机任务：${goal.slice(0, 48)}`,
        data: { runId: run.runId, channel: run.channel, status: run.status },
        durationMs: Math.max(1, Date.now() - started),
      };
    }

    return {
      ok: false,
      toolName,
      summary: ctx.isZh ? `未知工具：${toolName}` : `Unknown tool: ${toolName}`,
      data: { error: 'unknown_tool' },
      durationMs: Math.max(1, Date.now() - started),
    };
  } catch (err: any) {
    return {
      ok: false,
      toolName,
      summary: ctx.isZh ? `工具执行失败` : `Tool execution failed`,
      data: { error: String(err?.message || 'tool_error').slice(0, 180) },
      durationMs: Math.max(1, Date.now() - started),
    };
  }
}

/**
 * ONE VIDEO INTELLIGENCE · AI Center read-only video-source tools.
 * The provider URLs remain server-side; search returns metadata only.
 * Playback URLs are returned only when the user explicitly asks for them.
 */
import type { ToolDef } from '../ai/toolRegistry.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import {
  getVodDetail,
  queryLiveChannels,
  streamSearchVodSources,
  VOD_SOURCES,
  type VodSearchItem,
} from '../vodSources.ts';

export const VIDEO_INTEL_TOOL_NAMES = [
  'search_vod_sources',
  'get_vod_detail',
  'search_live_channels',
] as const;

export function isVideoIntelEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_VIDEO_INTEL');
}

function cleanText(value: unknown, maxLength = 240): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
}

function toSearchResult(item: VodSearchItem) {
  return {
    title: cleanText(item.title, 140),
    sourceId: cleanText(item.sourceId, 32),
    sourceName: cleanText(item.sourceName, 64),
    vodId: cleanText(item.vodId, 64),
    year: cleanText(item.year, 12),
    area: cleanText(item.area, 60),
    typeName: cleanText(item.typeName, 60),
    remarks: cleanText(item.remarks, 100),
    actor: cleanText(item.actor, 180),
    director: cleanText(item.director, 120),
    blurb: cleanText(item.blurb, 260),
    playGroups: (item.playGroups || []).slice(0, 8).map((group) => ({
      groupName: cleanText(group.groupName, 40),
      episodeCount: group.episodes.length,
    })),
  };
}

export const VIDEO_INTEL_TOOL_DEFS: ToolDef[] = [
  {
    name: 'search_vod_sources',
    category: 'app',
    description:
      '在 ONE 的影视源目录中搜索电影、电视剧和动漫。并发检索已配置的 86 个第三方 VOD CMS 源，返回片名、年份、类型、来源及可用线路/集数概况。只读；默认不返回播放 URL。用户询问搜片、找剧、查询某部作品有哪些来源时使用。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '片名、剧名或动漫名称，最多 80 个字符' },
        sourceId: { type: 'string', description: '可选：指定来源 ID（如 vod_01）；默认 all 搜索全部来源' },
        limit: { type: 'number', description: '可选：返回结果数，默认 8，最多 12' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text'],
    sideEffect: 'read',
    requiresAuth: false,
    timeoutMs: 40000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'get_vod_detail',
    category: 'app',
    description:
      '读取影视源中某个搜索结果的详情和选集线路。必须使用 search_vod_sources 返回的 sourceId 与 vodId。默认只返回线路、集数和集名；只有用户明确要求播放链接/直接播放地址时，才把 includePlaybackLinks 设为 true。',
    paramsSchema: {
      type: 'object',
      properties: {
        sourceId: { type: 'string', description: '搜索结果中的 sourceId' },
        vodId: { type: 'string', description: '搜索结果中的 vodId' },
        includePlaybackLinks: { type: 'boolean', description: '仅在用户明确要求播放链接时设为 true；默认 false' },
        episodeLimit: { type: 'number', description: '每条线路最多返回的集数，默认 8，最多 20' },
      },
      required: ['sourceId', 'vodId'],
    },
    executor: 'server',
    channels: ['text'],
    sideEffect: 'read',
    requiresAuth: false,
    timeoutMs: 12000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
  {
    name: 'search_live_channels',
    category: 'app',
    description:
      '在已配置的 6 个公开 IPTV M3U 播放列表中查找直播频道。按频道名或分组关键词检索，返回频道名称、分组、来源和源状态；默认不返回直播流 URL。用户询问直播频道或电视台时使用。',
    paramsSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '频道名或关键词' },
        group: { type: 'string', description: '可选：频道分组' },
        limit: { type: 'number', description: '可选：返回条数，默认 12，最多 20' },
      },
      required: ['query'],
    },
    executor: 'server',
    channels: ['text'],
    sideEffect: 'read',
    requiresAuth: false,
    timeoutMs: 18000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

export async function executeVideoIntelTool(
  name: string,
  args: Record<string, unknown>,
  ctx: { signal?: AbortSignal } = {},
): Promise<Record<string, unknown>> {
  if (!isVideoIntelEnabled()) {
    return { ok: false, error: '影视检索工具已关闭（ONE_AI_VIDEO_INTEL=0）。' };
  }

  if (name === 'search_vod_sources') {
    const query = cleanText(args.query, 80);
    if (!query) return { ok: false, error: '请提供要搜索的片名或关键词。' };

    const sourceId = cleanText(args.sourceId || 'all', 32) || 'all';
    const selectedSource = sourceId === 'all' ? null : VOD_SOURCES.find((source) => source.id === sourceId);
    if (sourceId !== 'all' && (!selectedSource || selectedSource.isAdult)) {
      return { ok: false, error: '指定的影视来源不存在或不可用。' };
    }

    const limit = boundedInt(args.limit, 8, 1, 12);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);
    const onParentAbort = () => controller.abort();
    ctx.signal?.addEventListener('abort', onParentAbort, { once: true });

    let totalSources = 0;
    let completedSources = 0;
    let totalHits = 0;
    let responsiveSources = 0;
    const found = new Map<string, VodSearchItem>();

    try {
      await streamSearchVodSources(query, sourceId, (event) => {
        if (event.type === 'meta') {
          totalSources = event.totalSources;
          return;
        }
        if (event.type === 'batch') {
          completedSources = event.completed;
          if (event.ok) responsiveSources += 1;
          for (const item of event.items) {
            const source = VOD_SOURCES.find((entry) => entry.id === item.sourceId);
            if (source?.isAdult) continue;
            const key = `${item.title.toLocaleLowerCase()}|${item.year}`;
            if (!found.has(key)) found.set(key, item);
          }
          return;
        }
        if (event.type === 'done') {
          completedSources = event.completed;
          totalSources = event.total;
          totalHits = event.totalHits;
        }
      }, controller.signal);
    } catch (error) {
      return {
        ok: false,
        query,
        completedSources,
        totalSources,
        error: cleanText((error as Error)?.message || '影视源搜索失败', 180),
      };
    } finally {
      clearTimeout(timeout);
      ctx.signal?.removeEventListener('abort', onParentAbort);
    }

    const items = Array.from(found.values()).slice(0, limit).map(toSearchResult);
    return {
      ok: true,
      query,
      sourcesQueried: totalSources,
      sourcesCompleted: completedSources,
      responsiveSources,
      totalHits: totalHits || found.size,
      partial: totalSources > 0 && completedSources < totalSources,
      items,
      note: totalSources > completedSources
        ? '部分第三方来源响应较慢或暂时不可用；以上是当前已返回的结果。'
        : '搜索结果来自第三方目录，来源可用性和内容授权状态可能变化。',
    };
  }

  if (name === 'get_vod_detail') {
    const sourceId = cleanText(args.sourceId, 32);
    const vodId = cleanText(args.vodId, 64);
    if (!sourceId || !vodId) return { ok: false, error: '缺少 sourceId 或 vodId。' };

    const source = VOD_SOURCES.find((entry) => entry.id === sourceId);
    if (!source || source.isAdult) return { ok: false, error: '影视来源不存在或不可用。' };

    const item = await getVodDetail(sourceId, vodId);
    if (!item) return { ok: false, error: '没有取得该条目的详情，来源可能暂时不可用。' };

    const includePlaybackLinks = args.includePlaybackLinks === true;
    const episodeLimit = boundedInt(args.episodeLimit, 8, 1, 20);
    return {
      ok: true,
      title: cleanText(item.title, 140),
      sourceId: item.sourceId,
      sourceName: cleanText(item.sourceName, 64),
      vodId: item.vodId,
      year: cleanText(item.year, 12),
      area: cleanText(item.area, 60),
      typeName: cleanText(item.typeName, 60),
      actor: cleanText(item.actor, 180),
      director: cleanText(item.director, 120),
      blurb: cleanText(item.blurb, 500),
      playbackLinksIncluded: includePlaybackLinks,
      playGroups: (item.playGroups || []).slice(0, 8).map((group) => ({
        groupName: cleanText(group.groupName, 40),
        episodes: group.episodes.slice(0, episodeLimit).map((episode) => ({
          name: cleanText(episode.name, 60),
          playKind: episode.playKind,
          ...(includePlaybackLinks ? { url: episode.url } : {}),
        })),
        totalEpisodes: group.episodes.length,
      })),
      note: includePlaybackLinks
        ? '播放地址由第三方来源提供，可能失效；请确认来源与内容授权后再使用。'
        : '未返回播放地址；如用户明确要求，可再次查询并请求播放链接。',
    };
  }

  if (name === 'search_live_channels') {
    const query = cleanText(args.query, 80);
    if (!query) return { ok: false, error: '请提供频道名称或关键词。' };
    const group = cleanText(args.group, 80);
    const limit = boundedInt(args.limit, 12, 1, 20);
    const result = await queryLiveChannels('all', query, group);
    return {
      ok: true,
      query,
      group: group || undefined,
      totalMatched: result.totalMatched,
      sources: result.sources,
      channels: result.channels.slice(0, limit).map((channel) => ({
        name: cleanText(channel.name, 120),
        group: cleanText(channel.group, 80),
        sourceId: cleanText(channel.sourceId, 32),
        sourceName: cleanText(channel.sourceName, 64),
      })),
      note: '频道列表来自第三方公开 M3U 播放列表，在线状态和可用性可能变化。',
    };
  }

  return { ok: false, error: '未知的影视检索工具。' };
}

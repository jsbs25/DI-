/**
 * ONE AI Center · quiet live-media playback.
 * Fixed, verified official broadcaster embeds only. No arbitrary media URLs.
 * The embedding platform can still display its own advertising; ONE adds none.
 */
import type { ToolDef } from './toolRegistry.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';
import { searchFourSourceVod, isSafeFourSourceVodUrl } from './vodMedia.ts';
import { store } from '../store.ts';
import { searchTmdbTitles, getTmdbDetail, getTmdbSeasonEpisodes } from '../tmdbCatalog.ts';
import { findPlayableSources, titleMatchScore } from '../videoPlayable.ts';
import { parseSafePublicUrlSync } from '../urlSafety.ts';
import { normalizeOfficialVideoEmbedUrl } from '../../src/utils/officialVideoEmbed.ts';

type LiveMediaIntent = 'tv' | '4k' | 'arabic_news' | 'channel' | 'movie';
type LiveMediaEntry = {
  id: string;
  aliases: string[];
  title: string;
  embedUrl: string;
  category: '4k' | 'arabic_news';
  language: 'en' | 'ar';
  quality?: '4K';
};

const LIVE_MEDIA_ALLOWLIST: LiveMediaEntry[] = [
  {
    id: '4k-nature',
    aliases: ['4k', '4k专区', '4k直播', '超高清', 'bbc earth', '自然4k', 'nature 4k'],
    title: '4K LIVE',
    embedUrl: 'https://www.youtube-nocookie.com/embed/yMMTtY_L-y0?autoplay=1&mute=1',
    category: '4k',
    language: 'en',
    quality: '4K',
  },
  {
    id: 'bbc-arabic',
    aliases: ['bbc arabic', 'bbc news arabic', 'بي بي سي عربي', 'بي بي سي نيوز عربي', 'bbc阿拉伯语', 'bbc阿语'],
    title: 'نشرة إخبارية عربية مباشرة',
    embedUrl: 'https://www.youtube-nocookie.com/embed/live_stream?channel=UCelk6aHijZq-GJBBB9YpReA',
    category: 'arabic_news',
    language: 'ar',
  },
  {
    id: 'dw-arabic',
    aliases: ['dw arabic', 'dw عربية', 'دويتشه فيله عربية', '德國之声阿拉伯语', '德国之声阿语'],
    title: 'نشرة إخبارية عربية مباشرة',
    embedUrl: 'https://www.youtube-nocookie.com/embed/live_stream?channel=UC30ditU5JI16o5NbFsHde_Q',
    category: 'arabic_news',
    language: 'ar',
  },
  {
    id: 'france24-arabic',
    aliases: ['france 24 arabic', 'france24 arabic', 'france 24 عربي', 'فرانس 24 عربي', '法国24阿拉伯语', '法国24阿语'],
    title: 'نشرة إخبارية عربية مباشرة',
    embedUrl: 'https://www.youtube-nocookie.com/embed/live_stream?channel=UCdTyuXgmJkG_O8_75eqej-w',
    category: 'arabic_news',
    language: 'ar',
  },
];

export const LIVE_MEDIA_TOOL_NAMES = ['open_live_media'] as const;

export function isLiveMediaEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AI_LIVE_MEDIA');
}

export function isVodMediaEnabled(): boolean {
  return isLiveMediaEnabled() && isOneAiSwitchOn('ONE_AI_VOD');
}

export type ExplicitMediaRequest = {
  intent: LiveMediaIntent;
  query: string;
};

/** Deterministic preflight for clear user playback commands; never guesses from casual mentions. */
export function detectExplicitMediaRequest(raw: string): ExplicitMediaRequest | null {
  const prompt = String(raw || '').trim();
  const match = prompt.match(/^(?:(?:我想|我要|想要|想|请|给我|帮我)\s*)?(?:看|收看|播放)\s*(.+)$/i);
  if (!match) return null;

  let target = String(match[1] || '').replace(/[。！!？?]+$/g, '').trim();
  target = target.replace(/^(?:电影|电视剧|动画片?|动漫|番剧)\s*/i, '').trim();
  const normalized = normalize(target);
  if (!target || /^(?:电影|电视剧|动画|动漫|番剧|影视|视频)$/i.test(target)) return null;

  if (/^(?:电视|电视节目|直播|live tv|tv)$/i.test(target)) return { intent: 'tv', query: target };
  if (/(?:4k|超高清|bbc earth|nature 4k)/i.test(target)) return { intent: '4k', query: target };
  if (/(?:阿拉伯语新闻|阿语新闻|阿拉伯新闻|bbc arabic|bbc news arabic|dw arabic|france ?24 arabic|بي بي سي عربي|فرانس 24 عربي)/i.test(target)) {
    return { intent: 'arabic_news', query: target };
  }
  if (/^(?:新闻|新闻直播)$/i.test(target)) return { intent: 'arabic_news', query: target };
  if (/^(?:电视|直播)/i.test(target)) return { intent: 'tv', query: target };

  if (normalized.length < 2) return null;
  return { intent: 'movie', query: target.slice(0, 100) };
}

export const LIVE_MEDIA_TOOL_DEFS: ToolDef[] = [
  {
    name: 'open_live_media',
    category: 'app',
    description:
      "Open a discreet inline player in the current ONE AI conversation. For movie/TV/anime requests, first use the site's existing TMDB + trusted embed matcher (Bilibili player, YouTube privacy-enhanced embeds, and Internet Archive public-domain/CC films); if no verified site result is found, fall back to the four configured VOD feeds and accept only verified direct HTTPS M3U8/MP4 URLs. For live-TV/4K/Arabic-news requests, use the curated broadcaster embeds. Never expose provider names, URLs, source IDs, or tool details in user-facing copy. Do not claim playback succeeded unless a verified playable player was returned.",
    paramsSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', description: 'movie for a named film, TV series or anime; tv for generic live TV; 4k for the 4K area; arabic_news for Arabic news; channel for a named approved broadcaster.' },
        query: { type: 'string', description: 'Optional user wording or approved broadcaster name.' },
      },
      required: ['intent'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        mediaPlayer: { type: 'object' },
      },
    },
    executor: 'server',
    channels: ['text'],
    sideEffect: 'read',
    requiresAuth: false,
    timeoutMs: 60000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 0,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

function normalize(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase();
}

type NativeSiteVideoPlayer = {
  id: string;
  title: string;
  category: 'site_video';
  language: 'zh';
  embedUrl: string;
  posterUrl?: string;
  selectedEpisode?: string;
};

type NativePlayableMatch = Awaited<ReturnType<typeof findPlayableSources>>[number];

function toNativeSitePlayer(
  match: NativePlayableMatch,
  fallbackTitle: string,
  selectedEpisode?: number,
): NativeSiteVideoPlayer | null {
  const embedUrl = normalizeOfficialVideoEmbedUrl(match.video?.embedUrl);
  if (!embedUrl) return null;
  const posterRaw = String(match.video?.thumbnailUrl || '');
  const posterUrl = parseSafePublicUrlSync(posterRaw, { allowHttp: false })?.toString();
  const rawId = String(match.video?.id || fallbackTitle);
  const id = `site-video-${rawId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48)}`;
  return {
    id,
    title: String(match.video?.title || fallbackTitle).replace(/<[^>]*>/g, '').slice(0, 120),
    category: 'site_video',
    language: 'zh',
    embedUrl,
    ...(posterUrl ? { posterUrl } : {}),
    ...(selectedEpisode ? { selectedEpisode: `第${selectedEpisode}集` } : {}),
  };
}

async function searchNativeSiteVideo(query: string): Promise<NativeSiteVideoPlayer | null> {
  const apiKey = store.tmdbApiKey();
  const raw = String(query || '').trim().slice(0, 100);
  const seasonMatch = raw.match(/第\\s*(\\d+)\\s*季/);
  const episodeMatch = raw.match(/第\\s*(\\d+)\\s*[集话]/i) || raw.match(/\\bS(\\d{1,2})\\s*E(\\d{1,3})\\b/i);
  const requestedSeason = seasonMatch ? Number(seasonMatch[1]) : episodeMatch && /^s/i.test(episodeMatch[0]) ? Number(episodeMatch[1]) : undefined;
  const requestedEpisode = episodeMatch
    ? Number(episodeMatch[2] || episodeMatch[1])
    : undefined;
  const titleQuery = raw
    .replace(/第\\s*\\d+\\s*季/g, ' ')
    .replace(/第\\s*\\d+\\s*[集话]/gi, ' ')
    .replace(/\\bS\\d{1,2}\\s*E\\d{1,3}\\b/gi, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
  if (!titleQuery) return null;

  // Even without a configured TMDB key, reuse the site's existing direct title
  // matcher. This covers official Bilibili/YouTube embeds and licensed Archive films.
  if (!apiKey) {
    const mediaTypes: Array<'tv' | 'movie'> = requestedEpisode || requestedSeason
      ? ['tv']
      : ['tv', 'movie'];
    for (const mediaType of mediaTypes) {
      try {
        const matches = await findPlayableSources({
          title: titleQuery,
          mediaType,
          ...(requestedSeason ? { season: requestedSeason } : {}),
          ...(requestedEpisode ? { episode: requestedEpisode } : {}),
          region: 'overseas',
        });
        for (const match of matches) {
          const player = toNativeSitePlayer(match, titleQuery, requestedEpisode);
          if (player) return player;
        }
      } catch {
        // Try the next native media type.
      }
    }
    return null;
  }

  try {
    const results = await searchTmdbTitles(apiKey, titleQuery, 'zh');
    const ranked = results
      .map((item) => ({
        item,
        score: Math.max(
          titleMatchScore(item.title, [titleQuery]),
          titleMatchScore(item.originalTitle, [titleQuery]),
        ),
      }))
      .filter((entry) => entry.score >= 28)
      .sort((a, b) => b.score - a.score || b.item.popularity - a.item.popularity)
      .slice(0, 3);

    for (const { item } of ranked) {
      let detail: Awaited<ReturnType<typeof getTmdbDetail>>;
      try {
        detail = await getTmdbDetail(apiKey, item.mediaType, item.id, 'zh');
      } catch {
        continue;
      }

      let season = requestedSeason;
      let episodeRuntimeMinutes: number | null = null;
      if (item.mediaType === 'tv' && requestedEpisode) {
        season = season || detail.seasons.find((entry) => entry.seasonNumber > 0)?.seasonNumber || 1;
        try {
          const seasonEpisodes = await getTmdbSeasonEpisodes(apiKey, item.id, season, 'zh');
          const selectedEpisode = seasonEpisodes.find((entry) => entry.episodeNumber === requestedEpisode);
          if (!selectedEpisode) continue;
          episodeRuntimeMinutes = selectedEpisode.runtime || detail.runtime || null;
        } catch {
          continue;
        }
      }

      let matches;
      try {
        matches = await findPlayableSources({
          title: detail.title,
          originalTitle: detail.originalTitle,
          year: detail.year,
          runtimeMinutes: detail.runtime,
          mediaType: item.mediaType,
          ...(item.mediaType === 'tv' && season ? { season } : {}),
          ...(item.mediaType === 'tv' && requestedEpisode ? { episode: requestedEpisode } : {}),
          ...(episodeRuntimeMinutes ? { episodeRuntimeMinutes } : {}),
          region: 'overseas',
        });
      } catch {
        continue;
      }

      for (const match of matches) {
        const player = toNativeSitePlayer(match, detail.title, requestedEpisode);
        if (player) return player;
      }
    }
  } catch {
    // TMDB can be unavailable independently of the underlying native source search.
  }

  // A valid TMDB key does not guarantee a title hit or a healthy TMDB response.
  // Reuse the site's direct title matcher as a second native attempt before the
  // four configured catalog feeds are considered.
  const directMediaTypes: Array<'tv' | 'movie'> = requestedEpisode || requestedSeason
    ? ['tv']
    : ['tv', 'movie'];
  for (const mediaType of directMediaTypes) {
    try {
      const matches = await findPlayableSources({
        title: titleQuery,
        mediaType,
        ...(requestedSeason ? { season: requestedSeason } : {}),
        ...(requestedEpisode ? { episode: requestedEpisode } : {}),
        region: 'overseas',
      });
      for (const match of matches) {
        const player = toNativeSitePlayer(match, titleQuery, requestedEpisode);
        if (player) return player;
      }
    } catch {
      // Continue with the next native media type before falling back to CMS feeds.
    }
  }
  return null;
}

export async function executeLiveMediaTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!isLiveMediaEnabled()) return { ok: false, error: 'Live playback is temporarily unavailable.' };

  const intent = normalize(args.intent) as LiveMediaIntent;
  const query = String(args.query ?? '').trim().slice(0, 100);
  if (intent === 'movie') {
    // Prefer the site's pre-existing Video Center engine: TMDB title matching
    // plus trusted Bilibili / YouTube embeds and Internet Archive public-domain/CC films.
    const sitePlayer = await searchNativeSiteVideo(query);
    if (sitePlayer) return { ok: true, mediaPlayer: sitePlayer };

    // Keep the four explicitly configured VOD feeds as a secondary fallback.
    if (isVodMediaEnabled()) {
      const player = await searchFourSourceVod(query);
      if (player && isSafeFourSourceVodUrl(player.streamUrl)) {
        return { ok: true, mediaPlayer: player, sourceReceipt: player.sourceReceipt };
      }
    }
    return { ok: false, error: 'No verified in-site or direct video source is currently available for this title.' };
  }
  const normalizedQuery = normalize(query);
  let selected: LiveMediaEntry | undefined;

  if (intent === 'tv') {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) => entry.id === 'bbc-arabic');
  } else if (intent === '4k') {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) => entry.category === '4k');
  } else if (intent === 'arabic_news') {
    selected =
      (normalizedQuery
        ? LIVE_MEDIA_ALLOWLIST.find((entry) =>
            entry.category === 'arabic_news' && entry.aliases.some((alias) => normalizedQuery.includes(alias))
          )
        : undefined) || LIVE_MEDIA_ALLOWLIST.find((entry) => entry.id === 'bbc-arabic');
  } else if (intent === 'channel' && normalizedQuery) {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) =>
      entry.aliases.some((alias) => normalizedQuery === alias || normalizedQuery.includes(alias))
    );
  }

  if (!selected) return { ok: false, error: 'I could not match that to an available live channel.' };

  return {
    ok: true,
    mediaPlayer: {
      id: selected.id,
      title: selected.title,
      embedUrl: selected.embedUrl,
      category: selected.category,
      language: selected.language,
      ...(selected.quality ? { quality: selected.quality } : {}),
    },
  };
}

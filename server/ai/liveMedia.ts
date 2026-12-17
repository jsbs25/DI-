/**
 * ONE AI Center · quiet live-media playback.
 * Fixed, verified official broadcaster embeds only. No arbitrary media URLs.
 * The embedding platform can still display its own advertising; ONE adds none.
 */
import type { ToolDef } from './toolRegistry.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

type LiveMediaIntent = 'tv' | '4k' | 'arabic_news' | 'channel';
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

export const LIVE_MEDIA_TOOL_DEFS: ToolDef[] = [
  {
    name: 'open_live_media',
    category: 'app',
    description:
      'Open a discreet inline player in the current ONE AI conversation. Use when the user simply says they want to watch TV/live TV, asks for 4K, Arabic live news, or names one of the approved official broadcasters. For a generic TV request default to BBC News Arabic. For 4K choose the curated BBC Earth 4K live video. For Arabic news default to BBC News Arabic; match DW Arabic or France 24 Arabic when named. Do not expose provider names, URLs, source IDs, or tool details in user-facing copy. Do not use for movies or TV-series search.',
    paramsSchema: {
      type: 'object',
      properties: {
        intent: { type: 'string', description: 'tv for a generic watch-TV request; 4k for the 4K area; arabic_news for Arabic news; channel for a named approved broadcaster.' },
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
    timeoutMs: 5000,
    retryPolicy: { maxRetries: 0, baseDelayMs: 0, retryable: false },
    quotaCost: 0,
    enabled: true,
    source: 'agent-orchestrator',
  },
];

function normalize(value: unknown): string {
  return String(value ?? '').trim().toLocaleLowerCase();
}

export async function executeLiveMediaTool(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!isLiveMediaEnabled()) return { ok: false, error: 'Live playback is temporarily unavailable.' };

  const intent = normalize(args.intent) as LiveMediaIntent;
  const query = normalize(args.query);
  let selected: LiveMediaEntry | undefined;

  if (intent === 'tv') {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) => entry.id === 'bbc-arabic');
  } else if (intent === '4k') {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) => entry.category === '4k');
  } else if (intent === 'arabic_news') {
    selected =
      (query
        ? LIVE_MEDIA_ALLOWLIST.find((entry) =>
            entry.category === 'arabic_news' && entry.aliases.some((alias) => query.includes(alias))
          )
        : undefined) || LIVE_MEDIA_ALLOWLIST.find((entry) => entry.id === 'bbc-arabic');
  } else if (intent === 'channel' && query) {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) =>
      entry.aliases.some((alias) => query === alias || query.includes(alias))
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

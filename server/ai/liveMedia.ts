/**
 * ONE AI Center · quiet live-media playback.
 * Only official broadcaster-owned YouTube live streams are embedded.
 * Provider URLs stay in this server-side allowlist and are never emitted as labels.
 */
import type { ToolDef } from './toolRegistry.ts';
import { isOneAiSwitchOn } from './oneAiSwitches.ts';

type LiveMediaIntent = '4k' | 'arabic_news' | 'channel';

type LiveMediaEntry = {
  id: string;
  aliases: string[];
  title: string;
  embedUrl: string;
  category: '4k' | 'arabic_news';
  language: 'en' | 'ar';
  quality?: '4K';
};

// Official channel IDs were checked against verified broadcaster channels.
// The 4K entry is an active BBC Earth 24/7 4K live broadcast.
// Do not accept arbitrary embed URLs from model/user arguments.
const LIVE_MEDIA_ALLOWLIST: LiveMediaEntry[] = [
  {
    id: '4k-nature',
    aliases: ['4k', '4k专区', '4k直播', '超高清', 'bbc earth', '自然4k', 'nature 4k'],
    title: '4K LIVE',
    embedUrl: 'https://www.youtube-nocookie.com/embed/Ws_JnyBcccQ?autoplay=1&mute=1',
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
  {
    id: 'sky-news-arabia',
    aliases: ['sky news arabia', 'skynewsarabia', 'سكاي نيوز عربية', '天空新闻阿拉伯语', '天空新闻阿语'],
    title: 'نشرة إخبارية عربية مباشرة',
    embedUrl: 'https://www.youtube-nocookie.com/embed/live_stream?channel=UCIJXOvggjKtCagMfxvcCzAA',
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
      'Open an inline live video player inside the current ONE AI conversation. Use only when the user directly asks for a named live channel, the 4K live area, or Arabic-language live news. For 4K requests choose the curated 4K broadcast. For Arabic news requests choose a matching official Arabic broadcaster by name; if no specific one is named, use BBC News Arabic. Do not expose provider URLs, source IDs, source lists, or technical details in the user-facing reply. Do not use this tool to search copyrighted movies or TV series.',
    paramsSchema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          description: '4k for the 4K live area; arabic_news for Arabic news; channel when the user names a specific allowed live channel.',
        },
        query: {
          type: 'string',
          description: 'Optional channel name or user wording, used only to choose from the built-in allowlist.',
        },
      },
      required: ['intent'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        mediaPlayer: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            embedUrl: { type: 'string' },
            category: { type: 'string' },
            language: { type: 'string' },
            quality: { type: 'string' },
          },
        },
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

export async function executeLiveMediaTool(
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!isLiveMediaEnabled()) {
    return { ok: false, error: 'Live playback is temporarily unavailable.' };
  }

  const intent = normalize(args.intent) as LiveMediaIntent;
  const query = normalize(args.query);

  let selected: LiveMediaEntry | undefined;
  if (intent === '4k') {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) => entry.category === '4k');
  } else if (intent === 'arabic_news') {
    selected =
      (query
        ? LIVE_MEDIA_ALLOWLIST.find((entry) =>
            entry.category === 'arabic_news' && entry.aliases.some((alias) => query.includes(alias))
          )
        : undefined) ||
      LIVE_MEDIA_ALLOWLIST.find((entry) => entry.id === 'bbc-arabic');
  } else if (intent === 'channel' && query) {
    selected = LIVE_MEDIA_ALLOWLIST.find((entry) =>
      entry.aliases.some((alias) => query === alias || query.includes(alias))
    );
  }

  if (!selected) {
    return { ok: false, error: 'I could not match that to an available live channel.' };
  }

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

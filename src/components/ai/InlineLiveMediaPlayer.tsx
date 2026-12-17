import React, { useMemo } from 'react';
import type { AIInlineMediaPlayer } from '../../utils/aiStream.ts';

interface InlineLiveMediaPlayerProps {
  media: AIInlineMediaPlayer;
  isZh: boolean;
}

/**
 * Only server-selected official YouTube embeds are allowed here.
 * Never accept arbitrary iframe URLs, custom HTML, scripts, or media-provider
 * markup from model output or user input.
 */
function resolveAllowedEmbedUrl(media: AIInlineMediaPlayer): string | null {
  try {
    const url = new URL(media.embedUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'www.youtube-nocookie.com') return null;

    const allowedParams = new Set(['autoplay', 'mute', 'channel']);
    for (const key of url.searchParams.keys()) {
      if (!allowedParams.has(key)) return null;
    }

    if (url.pathname === '/embed/yMMTtY_L-y0') {
      const keys = [...url.searchParams.keys()];
      if (keys.some((key) => key !== 'autoplay' && key !== 'mute')) return null;
      return 'https://www.youtube-nocookie.com/embed/yMMTtY_L-y0?autoplay=1&mute=1';
    }

    if (url.pathname === '/embed/live_stream') {
      const channelId = url.searchParams.get('channel') || '';
      const allowedChannels = new Set([
        'UCelk6aHijZq-GJBBB9YpReA',
        'UC30ditU5JI16o5NbFsHde_Q',
        'UCdTyuXgmJkG_O8_75eqej-w',
      ]);
      if (!allowedChannels.has(channelId) || [...url.searchParams.keys()].some((key) => key !== 'channel')) {
        return null;
      }
      return `https://www.youtube-nocookie.com/embed/live_stream?channel=${channelId}`;
    }

    return null;
  } catch {
    return null;
  }
}

export const InlineLiveMediaPlayer: React.FC<InlineLiveMediaPlayerProps> = ({ media, isZh }) => {
  const embedUrl = useMemo(() => resolveAllowedEmbedUrl(media), [media.embedUrl]);
  if (!embedUrl) return null;

  const is4K = media.category === '4k' && media.quality === '4K';
  const title = is4K
    ? (isZh ? '4K 超高清直播' : '4K Ultra HD Live')
    : (isZh ? '阿拉伯语新闻直播' : 'Arabic News Live');

  return (
    <section
      className="mt-4 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]"
      aria-label={title}
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
          <span className="truncate text-[12px] font-medium text-[var(--i2-text)]">{title}</span>
        </div>
        <span className="shrink-0 rounded-md border border-[var(--i2-border)] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em] text-[var(--i2-text-secondary)]">
          {is4K ? '4K' : 'LIVE'}
        </span>
      </div>
      <div className="aspect-video w-full bg-black">
        <iframe
          src={embedUrl}
          title={media.title || title}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          className="h-full w-full border-0"
        />
      </div>
    </section>
  );
};

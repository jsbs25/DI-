import React, { useEffect, useMemo, useState } from 'react';
import type { AIInlineMediaPlayer } from '../../utils/aiStream.ts';
import { normalizeOfficialVideoEmbedUrl } from '../../utils/officialVideoEmbed.ts';

interface InlineLiveMediaPlayerProps {
  media: AIInlineMediaPlayer;
  isZh: boolean;
}

const BLOCKED_VOD_HOSTS = new Set([
  'localhost',
  'ffzyplayer.com',
  'lziplayer.com',
  'jsjiexi.com',
  'jisuzyjx.com',
  'jisuzyjiexi.com',
  'jx.xllmcms.com',
  'jx.wujinkk.com',
]);

function resolveAllowedEmbedUrl(media: AIInlineMediaPlayer): string | null {
  if (!media.embedUrl) return null;
  if (media.category === 'site_video') return normalizeOfficialVideoEmbedUrl(media.embedUrl);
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

function resolveAllowedVodUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (BLOCKED_VOD_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) return null;
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) return null;
    if (!/\.(?:m3u8|mp4)$/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const VodInlinePlayer: React.FC<{ media: AIInlineMediaPlayer; isZh: boolean }> = ({ media, isZh }) => {
  const safePrimaryUrl = resolveAllowedVodUrl(media.streamUrl);
  const safeEpisodes = useMemo(
    () => (media.episodes || [])
      .map((episode) => ({ ...episode, streamUrl: resolveAllowedVodUrl(episode.streamUrl) || '' }))
      .filter((episode) => Boolean(episode.streamUrl))
      .slice(0, 80),
    [media.episodes]
  );
  const episodes = safeEpisodes.length
    ? safeEpisodes
    : safePrimaryUrl
      ? [{ label: media.selectedEpisode || (isZh ? '播放' : 'Play'), streamUrl: safePrimaryUrl }]
      : [];
  const initialIndex = Math.max(0, episodes.findIndex((episode) => episode.label === media.selectedEpisode));
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const [playbackError, setPlaybackError] = useState(false);

  useEffect(() => {
    setSelectedIndex(Math.max(0, episodes.findIndex((episode) => episode.label === media.selectedEpisode)));
    setPlaybackError(false);
  }, [media.id, media.selectedEpisode, media.streamUrl, episodes.length]);

  const activeEpisode = episodes[selectedIndex];
  if (!activeEpisode) return null;

  return (
    <section
      className="mt-4 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]"
      aria-label={isZh ? 'ONE 影视播放中心' : 'ONE media player'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--i2-border)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
          <span className="truncate text-[12px] font-medium text-[var(--i2-text)]">{media.title}</span>
        </div>
        <span className="shrink-0 rounded-md border border-[var(--i2-border)] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em] text-[var(--i2-text-secondary)]">
          {isZh ? '正在播放' : 'PLAYING'}
        </span>
      </div>
      {episodes.length > 1 && (
        <div className="flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-3.5 py-2">
          <span className="text-[11px] text-[var(--i2-text-secondary)]">{isZh ? '选择集数' : 'Episode'}</span>
          <select
            value={String(selectedIndex)}
            onChange={(event) => {
              setSelectedIndex(Number(event.target.value));
              setPlaybackError(false);
            }}
            className="max-w-[65%] rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1.5 text-xs text-[var(--i2-text)] outline-none"
            aria-label={isZh ? '选择集数' : 'Select episode'}
          >
            {episodes.map((episode, index) => (
              <option key={episode.streamUrl} value={String(index)}>{episode.label}</option>
            ))}
          </select>
        </div>
      )}
      <div className="aspect-video w-full bg-black">
        <video
          key={activeEpisode.streamUrl}
          src={activeEpisode.streamUrl}
          poster={media.posterUrl}
          controls
          autoPlay
          playsInline
          preload="metadata"
          controlsList="nodownload noremoteplayback"
          disablePictureInPicture
          onError={() => setPlaybackError(true)}
          className="h-full w-full"
        />
      </div>
      {playbackError && (
        <p className="px-3.5 py-2.5 text-xs leading-relaxed text-[var(--i2-text-secondary)]">
          {isZh
            ? '这一集暂时无法播放。可以换一集试试；部分浏览器可能不支持该视频流格式，Safari 对 M3U8 的原生支持通常更好。'
            : 'This episode is temporarily unavailable. Try another episode; some browsers do not natively support this stream format.'}
        </p>
      )}
    </section>
  );
};

const SiteVideoInlinePlayer: React.FC<{ media: AIInlineMediaPlayer; isZh: boolean; embedUrl: string }> = ({ media, isZh, embedUrl }) => (
  <section
    className="mt-4 overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-elevated)]"
    aria-label={isZh ? 'ONE 站内视频播放器' : 'ONE in-site video player'}
  >
    <div className="flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-3.5 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
        <span className="truncate text-[12px] font-medium text-[var(--i2-text)]">{media.title}</span>
      </div>
      <span className="shrink-0 rounded-md border border-[var(--i2-border)] px-1.5 py-0.5 font-mono text-[9px] tracking-[0.12em] text-[var(--i2-text-secondary)]">
        {isZh ? (media.selectedEpisode || '站内播放') : 'PLAY'}
      </span>
    </div>
    <div className="aspect-video w-full bg-black">
      <iframe
        src={embedUrl}
        title={media.title}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write"
        allowFullScreen
        className="h-full w-full border-0"
      />
    </div>
  </section>
);

export const InlineLiveMediaPlayer: React.FC<InlineLiveMediaPlayerProps> = ({ media, isZh }) => {
  const embedUrl = useMemo(() => resolveAllowedEmbedUrl(media), [media.embedUrl, media.category]);
  if (media.category === 'vod') return <VodInlinePlayer media={media} isZh={isZh} />;
  if (media.category === 'site_video') {
    return embedUrl ? <SiteVideoInlinePlayer media={media} isZh={isZh} embedUrl={embedUrl} /> : null;
  }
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

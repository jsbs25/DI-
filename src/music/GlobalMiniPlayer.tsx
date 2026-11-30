import React, { useEffect, useRef, useState } from 'react';
import { Disc3, Pause, Play, SkipForward, X } from 'lucide-react';
import { usePlayerContext } from './PlayerContext.tsx';
import { getEmbedSrc } from './playback/embedAdapter.ts';
import type { Language } from '../types/index.ts';

function buildEmbedSrc(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (!/youtube/.test(raw)) return raw;
  const sep = raw.includes('?') ? '&' : '?';
  // Muted autoplay is allowed on iOS; we unmute via postMessage once the
  // player reports it is actually playing (avatar tap already unlocked audio).
  return `${raw}${sep}autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1`;
}

interface GlobalMiniPlayerProps {
  currentTab: string;
  lang: Language;
  onOpenMusic: () => void;
}

/**
 * Persistent high-tech frosted glass mini player so when music starts in Music Space
 * and the user returns to Home or opens any other workspace, playback stays visible and controllable.
 */
export const GlobalMiniPlayer: React.FC<GlobalMiniPlayerProps> = ({
  currentTab,
  lang,
  onOpenMusic,
}) => {
  const { state, currentTrack, sessionActivated, togglePlay, playNext, stopPlayback } = usePlayerContext();

  const embedRaw = currentTrack?.playback.kind === 'embed' ? getEmbedSrc(currentTrack) : undefined;
  const isEmbed = Boolean(embedRaw);
  const embedSrc = buildEmbedSrc(embedRaw);
  const isYouTubeEmbed = Boolean(embedRaw && /youtube/.test(embedRaw));
  const embedFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [embedPlaying, setEmbedPlaying] = useState(false);
  const embedTrackId = isEmbed ? currentTrack?.id : undefined;

  const postToEmbed = (func: string, args: unknown[] = []) => {
    try {
      embedFrameRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        '*'
      );
    } catch {}
  };

  // Sync icon with the embed player's REAL state; unmute once truly playing.
  useEffect(() => {
    setEmbedPlaying(false);
    if (!isYouTubeEmbed || !embedTrackId) return;
    const onMessage = (e: MessageEvent) => {
      if (typeof e.origin !== 'string' || !e.origin.includes('youtube')) return;
      try {
        const msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        const ps =
          msg?.event === 'onStateChange'
            ? Number(msg?.info)
            : msg?.event === 'infoDelivery'
              ? Number(msg?.info?.playerState)
              : NaN;
        if (ps === 1) {
          setEmbedPlaying(true);
          postToEmbed('unMute');
          postToEmbed('setVolume', [100]);
        } else if (ps === 2 || ps === 0) {
          setEmbedPlaying(false);
        }
      } catch {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTubeEmbed, embedTrackId]);

  // Follow play/pause intent for embeds.
  useEffect(() => {
    if (!isYouTubeEmbed || !embedTrackId) return;
    if (state.isPlaying) postToEmbed('playVideo');
    else postToEmbed('pauseVideo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTubeEmbed, embedTrackId, state.isPlaying]);

  if (!currentTrack || !sessionActivated || currentTab === 'venus') {
    return null;
  }

  const effectivePlaying = isEmbed ? embedPlaying : state.isPlaying;

  const handleToggle = () => {
    if (isYouTubeEmbed) {
      postToEmbed(embedPlaying ? 'pauseVideo' : 'playVideo');
      if (!embedPlaying) {
        postToEmbed('unMute');
        postToEmbed('setVolume', [100]);
      }
    }
    togglePlay();
  };

  const progressPct =
    state.durationSec > 0
      ? Math.min(100, Math.max(0, (state.positionSec / state.durationSec) * 100))
      : 0;

  // 阶段 3：手机底部导航常驻后，迷你播放器在所有有导航的页签都抬到导航上方；桌面无底部导航，贴底
  const navVisibleTabs = ['globe', 'library', 'arabic-learning', 'venus', 'video', 'settings', 'profile', 'call'];
  const bottomOffsetClass = navVisibleTabs.includes(currentTab)
    ? 'bottom-[calc(4.9rem+env(safe-area-inset-bottom))] sm:bottom-[calc(5.2rem+env(safe-area-inset-bottom))] lg:bottom-5'
    : 'bottom-[calc(4.6rem+env(safe-area-inset-bottom))] lg:bottom-5';

  return (
    <div
      className={`fixed left-1/2 -translate-x-1/2 z-[53] w-[calc(100%-1.5rem)] max-w-[380px] pointer-events-auto ${bottomOffsetClass}`}
      role="region"
      aria-label={lang === 'zh' ? '正在播放音乐' : 'Now Playing'}
    >
      <div
        className="i2-glass-nav relative overflow-hidden rounded-2xl border text-[var(--i2-text)]"
      >
        <div className="flex items-center gap-2.5 px-3 py-2">
          <button
            type="button"
            onClick={onOpenMusic}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer group"
            title={lang === 'zh' ? '返回音乐中心' : 'Open Music'}
          >
            <div className="i2-cover relative h-9 w-9 shrink-0 overflow-hidden rounded-xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)]">
              {currentTrack.coverUrl ? (
                <img
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[var(--i2-play)] text-white">
                  <Disc3 className={`h-4 w-4 ${effectivePlaying ? 'animate-spin' : ''}`} />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-[var(--i2-text)] group-hover:text-[var(--i2-brand)] transition-colors">
                {currentTrack.title}
              </div>
              <div className="truncate text-[11px] text-[var(--i2-text-secondary)]">
                {currentTrack.artist || (lang === 'zh' ? 'ONE 独一 音乐' : 'ONE Music')}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleToggle}
              aria-label={effectivePlaying ? 'Pause' : 'Play'}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--i2-border)] bg-[var(--i2-brand-soft)] text-[var(--i2-brand)] hover:bg-[var(--i2-fill)] transition-[background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer"
            >
              <span className="i2-icon-swap" aria-hidden="true">
                <span data-state={effectivePlaying ? 'on' : 'off'} className="inline-flex"><Pause className="h-3.5 w-3.5" /></span>
                <span data-state={effectivePlaying ? 'off' : 'on'} className="inline-flex"><Play className="h-3.5 w-3.5 translate-x-[0.5px]" /></span>
              </span>
            </button>
            <button
              type="button"
              onClick={playNext}
              aria-label="Next track"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill)] hover:text-[var(--i2-text)] transition-[background-color,color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={stopPlayback}
              aria-label="Stop music"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] transition-[background-color,color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="i2-progress h-[2px] w-full">
          <div
            className="h-full w-full origin-left transition-transform duration-300 ease-linear"
            style={{ transform: `scaleX(${progressPct / 100})` }}
          />
        </div>
      </div>

      {/* Embed tracks (YouTube/Bilibili) have no audio-element playback;
          render the official iframe hidden here so voice-triggered music
          actually sounds outside the Music page too. */}
      {isEmbed && embedSrc && (
        <iframe
          ref={embedFrameRef}
          key={embedTrackId}
          src={embedSrc}
          title={currentTrack.title || 'music'}
          allow="autoplay; encrypted-media"
          aria-hidden="true"
          tabIndex={-1}
          style={{
            position: 'fixed',
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: 'none',
            left: -9999,
            top: 0,
          }}
        />
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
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
 * Route-scoped embed audio host (Boss 2026-11-30: 「音乐里的这个框只能固定在音乐界面」).
 * The visible player UI lives only on the music interface (VenusMusicSpace full
 * deck + companion-hosted stage iframe docked into #venus-stage-slot). Off the
 * music route this component renders NO floating bar/box at all — it only keeps
 * the hidden embed iframe mounted so embed playback continues in the background
 * (sound uninterrupted, zero cross-page UI).
 */
export const GlobalMiniPlayer: React.FC<GlobalMiniPlayerProps> = ({ currentTab }) => {
  const { state, currentTrack, sessionActivated } = usePlayerContext();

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

  // Route scope: on the music interface the full player deck owns the UI, so
  // this host renders nothing there. Off-route it must not show any floating
  // bar/box either — only the hidden embed audio iframe below stays mounted
  // so playback continues in the background without cross-page UI.
  if (!currentTrack || !sessionActivated || currentTab === 'venus') {
    return null;
  }

  return (
    <>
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
    </>
  );
};

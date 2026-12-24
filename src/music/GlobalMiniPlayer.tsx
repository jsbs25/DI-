import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePlayerContext } from './PlayerContext.tsx';
import { getEmbedSrc } from './playback/embedAdapter.ts';
import type { Language } from '../types/index.ts';

function buildEmbedSrc(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (!/youtube/i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    u.searchParams.set('autoplay', '1');
    u.searchParams.set('mute', '0');
    u.searchParams.set('playsinline', '1');
    u.searchParams.set('rel', '0');
    u.searchParams.set('enablejsapi', '1');
    u.searchParams.set('widgetid', '1');
    if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
      u.searchParams.set('origin', window.location.origin);
    }
    return u.toString();
  } catch {
    const sep = raw.includes('?') ? '&' : '?';
    return `${raw}${sep}autoplay=1&mute=0&playsinline=1&rel=0&enablejsapi=1`;
  }
}

interface GlobalMiniPlayerProps {
  currentTab: string;
  lang: Language;
  onOpenMusic: () => void;
}

/**
 * Headless embed audio host (zero visible UI off the /venus route).
 * Uses an invisible in-viewport iframe (opacity 0.001, pointer-events: none) so
 * Chrome/Safari never throttle offscreen 1x1 iframes, plus proper YouTube
 * postMessage handshake (`listening` -> `unMute` -> `setVolume` -> `playVideo`).
 */
export const GlobalMiniPlayer: React.FC<GlobalMiniPlayerProps> = ({ currentTab }) => {
  const { state, currentTrack, sessionActivated } = usePlayerContext();

  const embedRaw = currentTrack?.playback.kind === 'embed' ? getEmbedSrc(currentTrack) : undefined;
  const isEmbed = Boolean(embedRaw);
  const embedSrc = buildEmbedSrc(embedRaw);
  const isYouTubeEmbed = Boolean(embedRaw && /youtube/i.test(embedRaw));
  const embedFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [embedPlaying, setEmbedPlaying] = useState(false);
  const embedReadyRef = useRef(false);
  const embedPlayingRef = useRef(false);
  const embedTrackId = isEmbed ? currentTrack?.id : undefined;

  const postRaw = useCallback((payload: Record<string, unknown>) => {
    try {
      embedFrameRef.current?.contentWindow?.postMessage(JSON.stringify(payload), '*');
    } catch {}
  }, []);

  const postToEmbed = useCallback(
    (func: string, args: unknown[] = []) => {
      postRaw({ event: 'command', func, args });
    },
    [postRaw],
  );

  const sendListeningHandshake = useCallback(() => {
    postRaw({ event: 'listening', id: 1, channel: 'widget' });
  }, [postRaw]);

  const forcePlayUnmuted = useCallback(() => {
    const vol = Math.round(Math.min(1, Math.max(0, state.volume ?? 0.85)) * 100);
    if (state.muted) postToEmbed('mute');
    else postToEmbed('unMute');
    postToEmbed('setVolume', [vol]);
    postToEmbed('playVideo');
  }, [postToEmbed, state.muted, state.volume]);

  // Listen for real YouTube IFrame API messages + stall / autoplay-block detection
  useEffect(() => {
    setEmbedPlaying(false);
    embedReadyRef.current = false;
    embedPlayingRef.current = false;
    if (!isYouTubeEmbed || !embedTrackId || !sessionActivated) return;

    const onMessage = (e: MessageEvent) => {
      if (typeof e.origin !== 'string' || !e.origin.includes('youtube')) return;
      try {
        const msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
        if (msg?.event === 'onReady') {
          embedReadyRef.current = true;
          if (state.isPlaying) {
            forcePlayUnmuted();
          }
          return;
        }
        const ps =
          msg?.event === 'onStateChange'
            ? Number(msg?.info)
            : msg?.event === 'infoDelivery' && msg?.info?.playerState !== undefined
              ? Number(msg.info.playerState)
              : NaN;
        if (!Number.isNaN(ps)) {
          embedReadyRef.current = true;
        }
        if (ps === 1) {
          embedPlayingRef.current = true;
          setEmbedPlaying(true);
          if (!state.muted) postToEmbed('unMute');
          postToEmbed('setVolume', [Math.round((state.volume ?? 0.85) * 100)]);
          window.dispatchEvent(
            new CustomEvent('one-jarvis-embed-status', {
              detail: { status: 'playing', trackId: embedTrackId },
            }),
          );
        } else if (ps === 2 || ps === 0) {
          embedPlayingRef.current = false;
          setEmbedPlaying(false);
        }
      } catch {}
    };

    window.addEventListener('message', onMessage);

    // Retry YouTube listening handshake a few times after mount so postMessage channel binds reliably
    const handshakeTimers = [350, 900, 1700, 2800].map((ms) =>
      window.setTimeout(() => {
        sendListeningHandshake();
        if (state.isPlaying && !embedPlayingRef.current) {
          forcePlayUnmuted();
        }
      }, ms),
    );

    // Watchdog: if YouTube never starts playing within 5s, either prompt 1-tap (autoplay blocked) or auto-fallback to direct audio
    const watchdog = window.setTimeout(() => {
      if (!state.isPlaying || embedPlayingRef.current) return;
      if (embedReadyRef.current) {
        // Player loaded fine, likely blocked by mobile autoplay policy -> surface Play tap hint on Jarvis Island
        window.dispatchEvent(
          new CustomEvent('one-jarvis-embed-status', {
            detail: { status: 'needs_tap', trackId: embedTrackId },
          }),
        );
      } else {
        // Unreachable/blocked embed -> automatically advance to next playable source (direct MP3/M4A)
        window.dispatchEvent(
          new CustomEvent('one-jarvis-embed-status', {
            detail: { status: 'stalled', trackId: embedTrackId, reason: 'YouTube 嵌入连接超时' },
          }),
        );
      }
    }, 5200);

    return () => {
      window.removeEventListener('message', onMessage);
      handshakeTimers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(watchdog);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTubeEmbed, embedTrackId, sessionActivated]);

  // Synchronous user-gesture bridge when user taps Play/Pause on Jarvis Music Island
  useEffect(() => {
    if (!isYouTubeEmbed || !embedTrackId) return;
    const onGesture = (ev: Event) => {
      const action = (ev as CustomEvent<{ action?: string }>).detail?.action;
      sendListeningHandshake();
      if (action === 'play') {
        forcePlayUnmuted();
      } else if (action === 'pause') {
        postToEmbed('pauseVideo');
      }
    };
    window.addEventListener('one-jarvis-embed-gesture', onGesture);
    return () => window.removeEventListener('one-jarvis-embed-gesture', onGesture);
  }, [isYouTubeEmbed, embedTrackId, forcePlayUnmuted, postToEmbed, sendListeningHandshake]);

  // Follow play/pause & volume/mute intent for YouTube embeds
  useEffect(() => {
    if (!isYouTubeEmbed || !embedTrackId) return;
    const vol = Math.round(Math.min(1, Math.max(0, state.volume ?? 0.85)) * 100);
    if (state.muted) postToEmbed('mute');
    else postToEmbed('unMute');
    postToEmbed('setVolume', [vol]);
    if (state.isPlaying) postToEmbed('playVideo');
    else postToEmbed('pauseVideo');
  }, [isYouTubeEmbed, embedTrackId, state.isPlaying, state.volume, state.muted, postToEmbed]);

  if (!currentTrack || !sessionActivated || currentTab === 'venus') {
    return null;
  }

  return (
    <>
      {isEmbed && embedSrc && (
        <iframe
          ref={embedFrameRef}
          key={embedTrackId}
          src={embedSrc}
          title={currentTrack.title || 'music'}
          allow="autoplay; encrypted-media; fullscreen"
          aria-hidden="true"
          tabIndex={-1}
          onLoad={() => {
            if (isYouTubeEmbed) {
              sendListeningHandshake();
              if (state.isPlaying) {
                forcePlayUnmuted();
              }
            }
          }}
          style={{
            position: 'fixed',
            right: 0,
            bottom: 0,
            width: 220,
            height: 124,
            opacity: 0.001,
            pointerEvents: 'none',
            zIndex: -1,
            border: 0,
          }}
          data-embed-playing={embedPlaying ? '1' : '0'}
        />
      )}
    </>
  );
};

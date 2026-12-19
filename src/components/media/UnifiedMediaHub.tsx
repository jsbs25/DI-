/**
 * ONE 3.0 — Unified Media Space (Quiet Intelligence)
 * Brings Music (`VenusMusicSpace`) and Video/Cinema (`SaturnSpace`) together
 * under a clean tabbed workspace with cross-page persistent playback state,
 * subtitle language preference, and seamless handoff to GlobalMiniPlayer.
 */

import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Film, Music2, Subtitles } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import type { SaturnAgentAction, VenusAgentAction } from '../../utils/oneAgentController.ts';
import { useOptionalPlayerContext } from '../../music/PlayerContext.tsx';
import { oneCoreBus, type MediaPlaybackState } from '../../core/unifiedCore.ts';

const VenusMusicSpace = lazy(() =>
  import('../../universe/VenusMusicSpace.tsx').then((m) => ({ default: m.VenusMusicSpace })),
);
const SaturnSpace = lazy(() =>
  import('../../universe/SaturnSpace.tsx').then((m) => ({ default: m.SaturnSpace })),
);

const MEDIA_PREF_KEY = 'one-v3-media-prefs';

interface UnifiedMediaHubProps {
  lang: Language;
  authenticated: boolean;
  memberNumber?: string;
  initialMode?: 'music' | 'video';
  venusQuickAction?: VenusAgentAction | null;
  saturnQuickAction?: SaturnAgentAction | null;
  onBack: () => void;
}

function readLocalMediaPref(): { subtitleLang: 'off' | 'zh' | 'en' | 'ar'; lastState: MediaPlaybackState | null } {
  if (typeof window === 'undefined') return { subtitleLang: 'zh', lastState: null };
  try {
    const raw = window.localStorage.getItem(MEDIA_PREF_KEY);
    if (!raw) return { subtitleLang: 'zh', lastState: null };
    const parsed = JSON.parse(raw);
    return {
      subtitleLang:
        parsed?.subtitleLang === 'off' ||
        parsed?.subtitleLang === 'zh' ||
        parsed?.subtitleLang === 'en' ||
        parsed?.subtitleLang === 'ar'
          ? parsed.subtitleLang
          : 'zh',
      lastState: parsed?.lastState || null,
    };
  } catch {
    return { subtitleLang: 'zh', lastState: null };
  }
}

export const UnifiedMediaHub: React.FC<UnifiedMediaHubProps> = ({
  lang,
  authenticated,
  memberNumber,
  initialMode = 'music',
  venusQuickAction,
  saturnQuickAction,
  onBack,
}) => {
  const isZh = lang === 'zh';
  const isAr = lang === 'ar';
  const [mode, setMode] = useState<'music' | 'video'>(initialMode);
  const initialPref = readLocalMediaPref();
  const [subtitleLang, setSubtitleLang] = useState<'off' | 'zh' | 'en' | 'ar'>(initialPref.subtitleLang);
  const [savedState, setSavedState] = useState<MediaPlaybackState | null>(initialPref.lastState);

  const player = useOptionalPlayerContext();

  // Hydrate server-side playback state when authenticated
  useEffect(() => {
    if (!authenticated) return;
    let alive = true;
    fetch('/api/unified/media/state', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.state) return;
        setSavedState(d.state as MediaPlaybackState);
        if (d.state.subtitleLang) setSubtitleLang(d.state.subtitleLang);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [authenticated]);

  // Persist active playback progress cleanly on track/subtitle changes
  useEffect(() => {
    const track = player?.currentTrack;
    const nextState: MediaPlaybackState | null = track
      ? {
          kind: 'music',
          itemId: String(track.id),
          title: String(track.title || 'Track'),
          artistOrChannel: track.artist ? String(track.artist) : undefined,
          positionSec: Math.round(Number(player?.state.positionSec || 0)),
          durationSec: Math.round(Number(player?.state.durationSec || 0)),
          subtitleLang,
          updatedAt: new Date().toISOString(),
        }
      : savedState
        ? { ...savedState, subtitleLang, updatedAt: new Date().toISOString() }
        : null;

    try {
      window.localStorage.setItem(
        MEDIA_PREF_KEY,
        JSON.stringify({ subtitleLang, lastState: nextState }),
      );
    } catch {}

    if (nextState) {
      oneCoreBus.emit('one:media:state', nextState);
      if (authenticated) {
        const timer = window.setTimeout(() => {
          void fetch('/api/unified/media/state', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nextState),
          }).catch(() => {});
        }, 1200);
        return () => window.clearTimeout(timer);
      }
    }
  }, [player?.currentTrack?.id, Math.floor((player?.state.positionSec || 0) / 15), subtitleLang, authenticated]);

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-[calc(100dvh-var(--one-topbar-h))] w-full bg-[var(--qi-bg)] text-[var(--qi-ink)]"
    >
      {/* Clean Quiet Intelligence Media Switcher Strip */}
      <div className="border-b border-[var(--qi-border)] bg-[var(--qi-surface)]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-1 rounded-lg border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] p-0.5">
            <button
              type="button"
              onClick={() => setMode('music')}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'music'
                  ? 'bg-[var(--qi-surface)] text-[var(--qi-ink)] border border-[var(--qi-border)]'
                  : 'text-[var(--qi-ink-muted)] hover:text-[var(--qi-ink)]'
              }`}
            >
              <Music2 className={`h-3.5 w-3.5 ${mode === 'music' ? 'text-[var(--qi-bronze)]' : ''}`} />
              <span>{isZh ? '音乐空间' : isAr ? 'الموسيقى' : 'Music'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('video')}
              className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'video'
                  ? 'bg-[var(--qi-surface)] text-[var(--qi-ink)] border border-[var(--qi-border)]'
                  : 'text-[var(--qi-ink-muted)] hover:text-[var(--qi-ink)]'
              }`}
            >
              <Film className={`h-3.5 w-3.5 ${mode === 'video' ? 'text-[var(--qi-bronze)]' : ''}`} />
              <span>{isZh ? '纪录片与视频' : isAr ? 'الفيديو' : 'Video & Cinema'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--qi-ink-muted)]">
            {savedState && (
              <span className="hidden md:inline truncate max-w-[260px] qi-tabular">
                {isZh ? '上次播放' : 'Last played'}: <strong className="text-[var(--qi-ink)]">{savedState.title}</strong>
                {savedState.positionSec > 0 ? ` · ${Math.floor(savedState.positionSec / 60)}:${String(savedState.positionSec % 60).padStart(2, '0')}` : ''}
              </span>
            )}
            <label className="inline-flex items-center gap-1.5">
              <Subtitles className="h-3.5 w-3.5 text-[var(--qi-bronze)]" />
              <span>{isZh ? '字幕' : 'Subtitles'}</span>
              <select
                value={subtitleLang}
                onChange={(e) => setSubtitleLang(e.target.value as any)}
                className="h-8 rounded-md border border-[var(--qi-border)] bg-[var(--qi-surface-warm)] px-2 text-xs text-[var(--qi-ink)]"
              >
                <option value="off">{isZh ? '关闭' : 'Off'}</option>
                <option value="zh">中文</option>
                <option value="en">English</option>
                <option value="ar">العربية</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Existing Proven Music & Video Engines */}
      <Suspense
        fallback={
          <div className="mx-auto max-w-5xl px-6 py-12 text-xs text-[var(--qi-ink-muted)]">
            {isZh ? '正在载入媒体引擎…' : 'Loading media engine…'}
          </div>
        }
      >
        {mode === 'music' ? (
          <VenusMusicSpace
            lang={lang}
            onBack={onBack}
            quickAction={venusQuickAction}
            memberNumber={memberNumber}
          />
        ) : (
          <SaturnSpace lang={lang} onBack={onBack} quickAction={saturnQuickAction} />
        )}
      </Suspense>
    </section>
  );
};

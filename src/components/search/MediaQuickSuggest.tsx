import React, { useEffect, useState } from 'react';
import { ChevronRight, Clapperboard, Film, Loader2, Sparkles, Star, Tv } from 'lucide-react';
import type { Language } from '../../types/index.ts';

export interface VodQuickEpisode {
  name: string;
  url: string;
  playKind: 'hls' | 'mp4' | 'iframe';
  proxyUrl?: string;
}

export interface VodQuickPlayGroup {
  groupName: string;
  episodes: VodQuickEpisode[];
}

export interface VodQuickItemPayload {
  vodId: string;
  sourceId: string;
  sourceName: string;
  title: string;
  pic: string;
  remarks: string;
  year: string;
  area: string;
  typeName: string;
  actor: string;
  director: string;
  blurb: string;
  updatedAt: string;
  playGroups?: VodQuickPlayGroup[];
  matchScore?: number;
}

export interface MediaQuickSuggestItem {
  key: string;
  kind: 'tmdb' | 'vod';
  title: string;
  subtitle: string;
  year: string;
  posterUrl: string | null;
  mediaType?: 'movie' | 'tv';
  tmdbId?: number;
  rating?: number;
  sourceId?: string;
  sourceName: string;
  remarks?: string;
  vodItem?: VodQuickItemPayload;
}

export type MovieQuickActionInput =
  | { mediaType: 'movie' | 'tv'; id: number; title: string }
  | { vodItem: VodQuickItemPayload };

export type MovieQuickAction =
  | { seq: number; mediaType: 'movie' | 'tv'; id: number; title: string }
  | { seq: number; vodItem: VodQuickItemPayload };

export function toMovieQuickActionInput(item: MediaQuickSuggestItem): MovieQuickActionInput | null {
  if (item.kind === 'tmdb' && item.tmdbId) {
    return {
      mediaType: item.mediaType === 'tv' ? 'tv' : 'movie',
      id: item.tmdbId,
      title: item.title,
    };
  }
  if (item.kind === 'vod' && item.vodItem) {
    return { vodItem: item.vodItem };
  }
  return null;
}

export function useMediaQuickSuggest(
  query: string,
  lang: Language,
  enabled = true,
  delayMs = 320
): { items: MediaQuickSuggestItem[]; loading: boolean; active: boolean } {
  const trimmed = query.trim();
  const active = enabled && trimmed.length > 3;
  const [items, setItems] = useState<MediaQuickSuggestItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!active) {
      setItems([]);
      setLoading(false);
      return;
    }

    const ctrl = new AbortController();
    setLoading(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/media/quick-suggest?q=${encodeURIComponent(trimmed)}&lang=${lang}&limit=3`,
          { signal: ctrl.signal }
        );
        const data = await res.json().catch(() => ({}));
        if (ctrl.signal.aborted) return;
        if (data?.success && Array.isArray(data.items)) {
          setItems((data.items as MediaQuickSuggestItem[]).slice(0, 3));
        } else {
          setItems([]);
        }
      } catch {
        if (!ctrl.signal.aborted) setItems([]);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [active, trimmed, lang, delayMs]);

  return { items, loading, active };
}

interface SuggestListProps {
  items: MediaQuickSuggestItem[];
  loading: boolean;
  lang: Language;
  onSelect: (item: MediaQuickSuggestItem) => void;
}

export const MediaQuickSuggestList: React.FC<SuggestListProps> = ({
  items,
  loading,
  lang,
  onSelect,
}) => {
  const isZh = lang === 'zh';

  if (loading && items.length === 0) {
    return (
      <div className="flex items-center gap-2.5 px-4 py-3.5 text-xs text-[var(--i2-text-secondary)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)]" />
        <span>
          {isZh
            ? '正在检索 TMDB 与 6 大影视源（非凡、无尽、量子等）…'
            : 'Searching TMDB & curated VOD sources…'}
        </span>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="px-4 py-3.5 text-xs text-[var(--i2-text-tertiary)]">
        {isZh ? '暂无实时匹配结果，可继续输入或按回车搜索全部' : 'No live matches yet — keep typing or press Enter.'}
      </div>
    );
  }

  return (
    <div className="divide-y divide-[var(--i2-border)]">
      {items.slice(0, 3).map((item) => {
        const isTmdb = item.kind === 'tmdb';
        return (
          <button
            key={item.key}
            type="button"
            onMouseDown={(e) => {
              // Prevent input blur before click triggers
              e.preventDefault();
            }}
            onClick={() => onSelect(item)}
            className="group flex w-full cursor-pointer items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--i2-brand-soft)]"
          >
            <div className="relative h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-[var(--i2-surface-sunken)] border border-[var(--i2-border)]">
              {item.posterUrl ? (
                <img
                  src={item.posterUrl}
                  alt={item.title}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                  {item.mediaType === 'tv' ? (
                    <Tv className="h-4 w-4" />
                  ) : isTmdb ? (
                    <Clapperboard className="h-4 w-4" />
                  ) : (
                    <Film className="h-4 w-4" />
                  )}
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold text-[var(--i2-text)] group-hover:text-[var(--i2-brand)]">
                  {item.title}
                </span>
                {item.year && (
                  <span className="shrink-0 text-[11px] text-[var(--i2-text-tertiary)]">
                    {item.year}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                    isTmdb
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {item.sourceName}
                </span>

                {isTmdb && item.rating && item.rating > 0 ? (
                  <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-300">
                    <Star className="h-3 w-3 fill-current" />
                    {item.rating.toFixed(1)}
                  </span>
                ) : item.remarks ? (
                  <span className="truncate text-[var(--i2-text-secondary)]">{item.remarks}</span>
                ) : null}

                {item.subtitle && (
                  <span className="truncate text-[var(--i2-text-tertiary)]">
                    · {item.subtitle}
                  </span>
                )}
              </div>
            </div>

            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--i2-fill-secondary)] px-2.5 py-1 text-[11px] font-medium text-[var(--i2-text-secondary)] group-hover:bg-[var(--i2-brand)] group-hover:text-[var(--i2-on-brand)]">
              <span>{isZh ? '详情' : 'Open'}</span>
              <ChevronRight className="h-3 w-3" />
            </span>
          </button>
        );
      })}
    </div>
  );
};

interface PopoverProps extends SuggestListProps {
  visible: boolean;
}

export const MediaQuickSuggestPopover: React.FC<PopoverProps> = ({
  visible,
  items,
  loading,
  lang,
  onSelect,
}) => {
  if (!visible) return null;
  const isZh = lang === 'zh';

  return (
    <div
      role="listbox"
      aria-label={isZh ? '实时影视推荐结果' : 'Live movie & TV matches'}
      className="i2-card-elevated i2-fade-in absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-[20px] border border-[var(--i2-border-strong)] shadow-2xl backdrop-blur-xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] px-3.5 py-2 text-[11px] font-medium text-[var(--i2-text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
          <span>{isZh ? 'TMDB & 聚合片源实时匹配（前 3 条）' : 'TMDB & VOD Live Matches (Top 3)'}</span>
        </span>
        {loading && <Loader2 className="h-3 w-3 animate-spin text-[var(--i2-brand)]" />}
      </div>
      <MediaQuickSuggestList items={items} loading={loading} lang={lang} onSelect={onSelect} />
    </div>
  );
};

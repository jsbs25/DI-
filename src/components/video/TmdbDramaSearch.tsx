import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VideoItem, Language, VideoFavorite } from '../../types/index.ts';
import type { ResolvedRegion } from '../../types/media.ts';
import {
  AlertTriangle,
  CalendarDays,
  Clapperboard,
  ExternalLink,
  Heart,
  Loader2,
  Play,
  Search,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {
  MediaQuickSuggestItem,
  MediaQuickSuggestPopover,
  MovieQuickAction,
  useMediaQuickSuggest,
} from '../search/MediaQuickSuggest.tsx';

// TMDB 搜剧看片（正规版）：TMDB 只提供目录数据（海报/简介/选集/演员/正版平台），
// 播放走服务端正片匹配（/api/video/playable）：只认 B站官方/YouTube官方/Internet Archive 公版，
// 匹配不到可信正片时只显示正版平台信息，不拿垃圾视频充数。
// 数据经本站服务端 /api/tmdb/* 代理，TMDB 密钥不下发前端。

interface TmdbSummary {
  id: number;
  mediaType: 'movie' | 'tv';
  title: string;
  originalTitle: string;
  year: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number;
  overview: string;
  popularity: number;
}

interface TmdbProvider {
  name: string;
  logoUrl: string | null;
}

interface TmdbDetail extends TmdbSummary {
  genres: string[];
  runtime: number | null;
  status: string;
  cast: Array<{ name: string; character: string; profileUrl: string | null }>;
  seasons: Array<{ seasonNumber: number; name: string; episodeCount: number; airDate: string | null }>;
  watchProviders: {
    region: string;
    link: string | null;
    flatrate: TmdbProvider[];
    free: TmdbProvider[];
    ads: TmdbProvider[];
    rent: TmdbProvider[];
    buy: TmdbProvider[];
  } | null;
  imdbId: string | null;
  tvdbId: number | null;
}

interface OmdbRatings {
  imdbRating: string | null;
  imdbVotes: string | null;
  rottenTomatoes: string | null;
  metacritic: string | null;
}

interface TvmazeEpisode {
  season: number;
  episode: number;
  name: string;
  airDate: string | null;
  overview: string;
  stillUrl: string | null;
  runtime: number | null;
}

// 站内正片（服务端打分匹配后的可信源，带来源标注）
type PlayableVideo = VideoItem & { sourceLabel?: string; matchScore?: number };
type DailyItem = TmdbSummary & { playable?: boolean };

const WATCH_REGION_LABELS: Record<string, string> = {
  JO: '约旦',
  US: '美国',
  GB: '英国',
  AE: '阿联酋',
  SA: '沙特',
  EG: '埃及',
  CN: '中国大陆',
  TW: '台湾',
  HK: '香港',
};

interface TmdbEpisode {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  stillUrl: string | null;
  runtime: number | null;
}

interface TmdbDramaSearchProps {
  lang: Language;
  region: ResolvedRegion;
  tmdbConfigured: boolean;
  onPlayVideo: (video: VideoItem) => void;
  openDetailRequest?: MovieQuickAction | null;
}

const TMDB_LOGO_URL =
  'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg';

export const TmdbAttribution: React.FC<{ isZh: boolean }> = ({ isZh }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 i2-glass rounded-2xl px-4 py-3">
    <img src={TMDB_LOGO_URL} alt="TMDB" className="h-4 w-auto shrink-0" loading="lazy" />
    <p className="text-[11px] leading-relaxed text-[var(--i2-text-secondary)]">
      This product uses the TMDB API but is not endorsed or certified by TMDB.
      {isZh
        ? ' 本站搜剧数据由 TMDB 提供，未获 TMDB 背书或认证；播放平台信息由 JustWatch 提供，剧集补充信息由 TVmaze 提供；经典老片来自 Internet Archive 公版/CC 馆藏，站内播放均使用各平台官方嵌入播放器。'
        : ' Watch provider data by JustWatch; episode data supplemented by TVmaze; classic films from the Internet Archive public-domain/CC collection. All playback uses official platform embeds.'}
    </p>
  </div>
);

export const TmdbDramaSearch: React.FC<TmdbDramaSearchProps> = ({
  lang,
  region,
  tmdbConfigured,
  onPlayVideo,
  openDetailRequest,
}) => {
  const isZh = lang === 'zh';

  // Single TMDB search box state
  const [query, setQuery] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<TmdbSummary[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { items: quickItems, loading: quickLoading, active: quickActive } = useMediaQuickSuggest(query, lang, quickOpen);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setQuickOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  // TMDB Detail Modal state
  const [detail, setDetail] = useState<TmdbDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [season, setSeason] = useState(1);
  const [episodes, setEpisodes] = useState<TmdbEpisode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);

  // Official embeds (Bilibili / YouTube / Internet Archive)
  const [playable, setPlayable] = useState<PlayableVideo[]>([]);
  const [playableLoading, setPlayableLoading] = useState(false);
  const [playableChecked, setPlayableChecked] = useState(false);
  const [playableLabel, setPlayableLabel] = useState('');
  const playableSeqRef = useRef(0);

  // Daily recommendations & Classics
  const [daily, setDaily] = useState<DailyItem[]>([]);
  const [dailyDate, setDailyDate] = useState('');
  const [dailyLoading, setDailyLoading] = useState(false);
  const [classics, setClassics] = useState<PlayableVideo[]>([]);

  const [tvmazeEpisodes, setTvmazeEpisodes] = useState<TvmazeEpisode[]>([]);
  const [omdbRatings, setOmdbRatings] = useState<OmdbRatings | null>(null);

  const [favorites, setFavorites] = useState<VideoFavorite[]>([]);
  const [favEnabled, setFavEnabled] = useState(false);
  const [showFavorites, setShowFavorites] = useState(false);

  const handleSearch = useCallback(
    async (override?: string) => {
      const q = (override ?? query).trim();
      if (!q) {
        setQuery('');
        setResults([]);
        setSearched(false);
        setError(null);
        return;
      }

      setShowFavorites(false);
      setError(null);
      setSearching(true);
      try {
        const res = await fetch(`/api/tmdb/search?q=${encodeURIComponent(q)}&lang=${lang}`);
        const data = await res.json().catch(() => ({}));
        if (data?.success && Array.isArray(data.results)) {
          setResults(data.results);
          setSearched(true);
        } else {
          setResults([]);
          setSearched(true);
          setError(data?.error || (isZh ? '搜索失败，请稍后重试。' : 'Search failed, please retry.'));
        }
      } catch {
        setError(isZh ? '网络错误，搜索失败。' : 'Network error, search failed.');
      } finally {
        setSearching(false);
      }
    },
    [query, lang, isZh]
  );

  // Official embed match (Bilibili / YouTube / Internet Archive)
  const lookupPlayable = useCallback(
    async (d: TmdbDetail, ep?: TmdbEpisode) => {
      const seq = ++playableSeqRef.current;
      setPlayableLoading(true);
      setPlayableChecked(false);
      setPlayable([]);
      setPlayableLabel(
        d.mediaType === 'tv' && ep ? `${d.title} · ${isZh ? `第${ep.episodeNumber}集` : `E${ep.episodeNumber}`}` : d.title
      );
      try {
        const params = new URLSearchParams({
          title: d.title,
          originalTitle: d.originalTitle || '',
          year: d.year || '',
          mediaType: d.mediaType,
          region,
        });
        if (d.runtime) params.set('runtime', String(d.runtime));
        if (d.mediaType === 'tv' && ep) {
          params.set('season', String(season));
          params.set('episode', String(ep.episodeNumber));
          if (ep.runtime) params.set('episodeRuntime', String(ep.runtime));
        }
        const res = await fetch(`/api/video/playable?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (playableSeqRef.current !== seq) return;
        if (data?.success && Array.isArray(data.sources)) {
          setPlayable(data.sources);
        }
      } catch {
        // ignore
      } finally {
        if (playableSeqRef.current === seq) {
          setPlayableLoading(false);
          setPlayableChecked(true);
        }
      }
    },
    [region, season, isZh]
  );

  const openDetail = useCallback(
    async (item: TmdbSummary) => {
      setDetail(null);
      setDetailLoading(true);
      setEpisodes([]);
      setPlayable([]);
      setPlayableChecked(false);
      setError(null);
      try {
        const res = await fetch(`/api/tmdb/detail?type=${item.mediaType}&id=${item.id}&lang=${lang}`);
        const data = await res.json().catch(() => ({}));
        if (data?.success && data.detail) {
          const d = data.detail as TmdbDetail;
          setDetail(d);
          const initialSeason = d.mediaType === 'tv' && d.seasons.length > 0 ? d.seasons[0].seasonNumber : null;
          if (initialSeason !== null) setSeason(initialSeason);
          if (d.mediaType === 'movie') {
            void lookupPlayable(d);
          }
        } else {
          setError(data?.error || (isZh ? '详情加载失败。' : 'Failed to load details.'));
        }
      } catch {
        setError(isZh ? '网络错误，详情加载失败。' : 'Network error.');
      } finally {
        setDetailLoading(false);
      }
    },
    [lang, isZh, lookupPlayable]
  );

  useEffect(() => {
    if (!detail || detail.mediaType !== 'tv') return;
    let cancelled = false;
    setEpisodesLoading(true);
    fetch(`/api/tmdb/season?id=${detail.id}&season=${season}&lang=${lang}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.episodes)) setEpisodes(data.episodes);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setEpisodesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detail?.id, detail?.mediaType, season, lang]);

  // TVmaze supplement
  useEffect(() => {
    setTvmazeEpisodes([]);
    if (!detail || detail.mediaType !== 'tv') return;
    let cancelled = false;
    const params = new URLSearchParams();
    if (detail.imdbId) params.set('imdbId', detail.imdbId);
    if (detail.tvdbId) params.set('tvdbId', String(detail.tvdbId));
    params.set('name', detail.originalTitle || detail.title);
    if (detail.year) params.set('year', detail.year);
    fetch(`/api/tvmaze/episodes?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.episodes)) setTvmazeEpisodes(data.episodes);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail?.id, detail?.mediaType, detail?.imdbId, detail?.tvdbId, detail?.originalTitle, detail?.title, detail?.year]);

  // OMDb ratings
  useEffect(() => {
    setOmdbRatings(null);
    if (!detail?.imdbId) return;
    let cancelled = false;
    fetch(`/api/omdb/ratings?imdbId=${encodeURIComponent(detail.imdbId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success && data.ratings) setOmdbRatings(data.ratings);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detail?.id, detail?.imdbId]);

  // User video favorites
  useEffect(() => {
    let cancelled = false;
    fetch('/api/video/favorites')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success) return;
        setFavEnabled(true);
        setFavorites(Array.isArray(data.favorites) ? data.favorites : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // AI / quick-suggest action opens TMDB detail directly
  const openDetailRequestSeqRef = useRef(0);
  useEffect(() => {
    if (!openDetailRequest || openDetailRequest.seq === openDetailRequestSeqRef.current) return;
    openDetailRequestSeqRef.current = openDetailRequest.seq;
    void openDetail({
      id: openDetailRequest.id,
      mediaType: openDetailRequest.mediaType,
      title: openDetailRequest.title,
      originalTitle: '',
      year: '',
      posterUrl: null,
      backdropUrl: null,
      rating: 0,
      overview: '',
      popularity: 0,
    });
  }, [openDetailRequest, openDetail]);

  const isFavorite = (mediaType: 'movie' | 'tv', id: number) =>
    favorites.some((f) => f.mediaType === mediaType && f.tmdbId === id);

  const toggleFavorite = useCallback(
    async (item: {
      mediaType: 'movie' | 'tv';
      id: number;
      title: string;
      originalTitle?: string;
      year?: string;
      posterUrl?: string | null;
      rating?: number;
    }) => {
      const fav = isFavorite(item.mediaType, item.id);
      try {
        const res = await fetch(fav ? '/api/video/favorites/remove' : '/api/video/favorites', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            fav
              ? { mediaType: item.mediaType, tmdbId: item.id }
              : {
                  mediaType: item.mediaType,
                  tmdbId: item.id,
                  title: item.title,
                  originalTitle: item.originalTitle || '',
                  year: item.year || '',
                  posterUrl: item.posterUrl || null,
                  rating: item.rating || 0,
                }
          ),
        });
        const data = await res.json().catch(() => ({}));
        if (data?.success && Array.isArray(data.favorites)) setFavorites(data.favorites);
      } catch {
        // non-blocking
      }
    },
    [favorites]
  );

  // Daily recommendations + Classic Films
  useEffect(() => {
    let cancelled = false;
    if (tmdbConfigured) {
      setDailyLoading(true);
      fetch(`/api/tmdb/daily?lang=${lang}&region=${region}`)
        .then((r) => r.json())
        .then((data) => {
          if (cancelled || !data?.success) return;
          setDaily(Array.isArray(data.results) ? data.results : []);
          setDailyDate(String(data.date || ''));
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setDailyLoading(false);
        });
    } else {
      setDaily([]);
    }
    fetch(`/api/video/classics?region=${region}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success && Array.isArray(data.videos)) setClassics(data.videos);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [lang, region, tmdbConfigured]);

  const closeDetail = () => {
    playableSeqRef.current += 1;
    setDetail(null);
    setDetailLoading(false);
    setPlayable([]);
    setPlayableChecked(false);
  };

  const playEpisodeFromTmdb = (ep: TmdbEpisode) => {
    if (!detail) return;
    void lookupPlayable(detail, ep);
  };

  const handleSelectQuickSuggest = (item: MediaQuickSuggestItem) => {
    setQuickOpen(false);
    if (item.kind === 'tmdb' && item.tmdbId) {
      void openDetail({
        id: item.tmdbId,
        mediaType: item.mediaType === 'tv' ? 'tv' : 'movie',
        title: item.title,
        originalTitle: '',
        year: item.year || '',
        posterUrl: item.posterUrl,
        backdropUrl: null,
        rating: item.rating || 0,
        overview: '',
        popularity: 0,
      });
    }
  };

  const providerGroups = detail?.watchProviders
    ? [
        { key: 'flatrate', zh: '订阅观看', en: 'Stream', items: detail.watchProviders.flatrate },
        { key: 'free', zh: '免费观看', en: 'Free', items: detail.watchProviders.free },
        { key: 'ads', zh: '免费（含广告）', en: 'Free with ads', items: detail.watchProviders.ads },
        { key: 'rent', zh: '租赁', en: 'Rent', items: detail.watchProviders.rent },
        { key: 'buy', zh: '购买', en: 'Buy', items: detail.watchProviders.buy },
      ].filter((g) => g.items.length > 0)
    : [];

  // TMDB & TVmaze episodes merged
  const displayEpisodes: TmdbEpisode[] = (() => {
    const byKey = new Map(tvmazeEpisodes.map((e) => [`${e.season}-${e.episode}`, e]));
    if (episodes.length > 0) {
      return episodes.map((ep) => {
        const tv = byKey.get(`${season}-${ep.episodeNumber}`);
        if (!tv) return ep;
        return {
          ...ep,
          name: ep.name || tv.name,
          overview: ep.overview || tv.overview,
          airDate: ep.airDate || tv.airDate,
          stillUrl: ep.stillUrl || tv.stillUrl,
          runtime: ep.runtime || tv.runtime,
        };
      });
    }
    return tvmazeEpisodes
      .filter((e) => e.season === season)
      .map((e) => ({
        episodeNumber: e.episode,
        name: e.name,
        overview: e.overview,
        airDate: e.airDate,
        stillUrl: e.stillUrl,
        runtime: e.runtime,
      }));
  })();

  return (
    <div className="space-y-5">
      {/* Single TMDB Search Box */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div ref={searchBoxRef} className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
          <input
            value={query}
            onFocus={() => setQuickOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setQuickOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuickOpen(false);
              } else if (e.key === 'Enter') {
                setQuickOpen(false);
                void handleSearch();
              }
            }}
            placeholder={isZh ? '搜电视剧、电影片名，如：繁花、流浪地球…' : 'Search TV shows & movies…'}
            className="i2-input h-10 w-full rounded-full pl-10 pr-9 text-base sm:text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuickOpen(false);
                void handleSearch('');
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <MediaQuickSuggestPopover
            visible={quickActive}
            items={quickItems}
            loading={quickLoading}
            lang={lang}
            onSelect={handleSelectQuickSuggest}
          />
        </div>
        <button
          type="button"
          onClick={() => void handleSearch()}
          disabled={searching}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--i2-brand)] px-5 text-xs font-semibold text-[var(--i2-on-brand)] transition hover:bg-[var(--i2-brand-hover)] disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          <span>{isZh ? '搜剧' : 'Search'}</span>
        </button>
        {favEnabled && (
          <button
            type="button"
            onClick={() => setShowFavorites((v) => !v)}
            className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition ${
              showFavorites
                ? 'bg-rose-500 text-white hover:bg-rose-400'
                : 'i2-glass text-[var(--i2-text)] hover:text-[var(--i2-danger)]'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${showFavorites ? 'fill-current' : ''}`} />
            <span>
              {isZh ? '我的收藏' : 'Favorites'}
              {favorites.length > 0 ? ` (${favorites.length})` : ''}
            </span>
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-fill-secondary)] px-4 py-3 text-xs text-[var(--i2-danger)] dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Favorites */}
      {showFavorites &&
        (favorites.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 sm:gap-5">
            {favorites.map((fav) => (
              <div key={fav.id} className="i2-card group relative flex flex-col overflow-hidden rounded-[20px] text-left">
                <button
                  type="button"
                  onClick={() =>
                    void openDetail({
                      id: fav.tmdbId,
                      mediaType: fav.mediaType,
                      title: fav.title,
                      originalTitle: fav.originalTitle,
                      year: fav.year,
                      posterUrl: fav.posterUrl,
                      backdropUrl: null,
                      rating: fav.rating,
                      overview: '',
                      popularity: 0,
                    })
                  }
                  className="flex cursor-pointer flex-col text-left"
                >
                  <div className="relative aspect-[2/3] overflow-hidden bg-[var(--i2-surface-sunken)]">
                    {fav.posterUrl ? (
                      <img src={fav.posterUrl} alt={fav.title} loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                        {fav.mediaType === 'tv' ? <Tv className="h-8 w-8" /> : <Clapperboard className="h-8 w-8" />}
                      </div>
                    )}
                    {fav.rating > 0 && (
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
                        <Star className="h-3 w-3 fill-current" />
                        {fav.rating.toFixed(1)}
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5 p-3">
                    <h3 className="line-clamp-1 text-sm font-semibold text-[var(--i2-text)]">{fav.title}</h3>
                    <p className="text-[11px] text-[var(--i2-text-secondary)]">{fav.year || '—'}</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void toggleFavorite({ mediaType: fav.mediaType, id: fav.tmdbId, title: fav.title })}
                  className="absolute right-2 top-2 rounded-lg bg-black/55 p-1.5 text-white backdrop-blur-sm transition hover:bg-rose-500"
                  aria-label={isZh ? '取消收藏' : 'Remove favorite'}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-[24px] border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] py-14 text-center text-sm text-[var(--i2-text-secondary)]">
            {isZh ? '还没有收藏。搜到喜欢的片子，点详情右上角的爱心收藏。' : 'No favorites yet. Tap the heart in a title detail to save it.'}
          </div>
        ))}

      {/* Results: TMDB cards */}
      {!showFavorites && results.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 sm:gap-5">
          {results.map((item) => (
            <button
              key={`${item.mediaType}-${item.id}`}
              type="button"
              onClick={() => void openDetail(item)}
              className="i2-card group flex cursor-pointer flex-col overflow-hidden rounded-[20px] text-left transition hover:border-[var(--i2-border-strong)]"
            >
              <div className="relative aspect-[2/3] overflow-hidden bg-[var(--i2-surface-sunken)]">
                {item.posterUrl ? (
                  <img
                    src={item.posterUrl}
                    alt={item.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                    {item.mediaType === 'tv' ? <Tv className="h-8 w-8" /> : <Clapperboard className="h-8 w-8" />}
                  </div>
                )}
                <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                  {item.mediaType === 'tv' ? (isZh ? '剧集' : 'TV') : isZh ? '电影' : 'Movie'}
                </span>
                {item.rating > 0 && (
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
                    <Star className="h-3 w-3 fill-current" />
                    {item.rating.toFixed(1)}
                  </span>
                )}
              </div>
              <div className="space-y-0.5 p-3">
                <h3 className="line-clamp-1 text-sm font-semibold text-[var(--i2-text)]">{item.title}</h3>
                <p className="text-[11px] text-[var(--i2-text-secondary)]">
                  {item.year || '—'}
                  {item.originalTitle && item.originalTitle !== item.title ? ` · ${item.originalTitle}` : ''}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : (
        !showFavorites &&
        searched &&
        !searching && (
          <div className="rounded-[24px] border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] py-16 text-center text-sm text-[var(--i2-text-secondary)]">
            {isZh ? '没搜到这部作品，换个片名试试。' : 'No titles matched. Try another name.'}
          </div>
        )
      )}

      {/* TMDB Daily Picks + Classic Films when not searching */}
      {!showFavorites && !searched && !searching && (
        <div className="space-y-8">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h2 className="qh-serif text-base font-semibold text-[var(--i2-text)]">
                {isZh ? '每日推荐' : 'Daily Picks'}
              </h2>
              {dailyDate && (
                <span className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--i2-text-secondary)]">
                  {dailyDate}
                </span>
              )}
              {dailyLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-text-tertiary)]" />}
            </div>
            {daily.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 sm:gap-5">
                {daily.map((item) => (
                  <button
                    key={`daily-${item.mediaType}-${item.id}`}
                    type="button"
                    onClick={() => void openDetail(item)}
                    className="i2-card group flex cursor-pointer flex-col overflow-hidden rounded-[20px] text-left transition hover:border-[var(--i2-border-strong)]"
                  >
                    <div className="relative aspect-[2/3] overflow-hidden bg-[var(--i2-surface-sunken)]">
                      {item.posterUrl ? (
                        <img
                          src={item.posterUrl}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                          {item.mediaType === 'tv' ? <Tv className="h-8 w-8" /> : <Clapperboard className="h-8 w-8" />}
                        </div>
                      )}
                      <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                        {item.mediaType === 'tv' ? (isZh ? '剧集' : 'TV') : isZh ? '电影' : 'Movie'}
                      </span>
                      {item.playable && (
                        <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-md bg-emerald-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                          <Play className="h-2.5 w-2.5 fill-current" />
                          {isZh ? '站内可播' : 'Watch here'}
                        </span>
                      )}
                      {item.rating > 0 && (
                        <span className="absolute bottom-2 right-2 inline-flex items-center gap-0.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 backdrop-blur-sm">
                          <Star className="h-3 w-3 fill-current" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5 p-3">
                      <h3 className="line-clamp-1 text-sm font-semibold text-[var(--i2-text)]">{item.title}</h3>
                      <p className="text-[11px] text-[var(--i2-text-secondary)]">
                        {item.year || '—'}
                        {item.originalTitle && item.originalTitle !== item.title ? ` · ${item.originalTitle}` : ''}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              !dailyLoading && (
                <div className="rounded-[24px] border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] py-10 text-center text-sm text-[var(--i2-text-secondary)]">
                  {isZh
                    ? '输入片名搜剧：出海报、简介和选集，点进去直接播。'
                    : 'Search a title to see posters, synopsis, and direct playback.'}
                </div>
              )
            )}
          </div>

          {classics.length > 0 && (
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="qh-serif text-base font-semibold text-[var(--i2-text)]">
                  {isZh ? '经典老片' : 'Classic Films'}
                </h2>
                <span className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--i2-text-secondary)]">
                  Internet Archive · {isZh ? '公版/CC · 站内直接播' : 'Public domain / CC'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 sm:gap-5">
                {classics.map((vid) => (
                  <button
                    key={vid.id}
                    type="button"
                    onClick={() => onPlayVideo(vid)}
                    className="i2-card group flex cursor-pointer flex-col overflow-hidden rounded-[20px] text-left transition hover:border-[var(--i2-border-strong)]"
                  >
                    <div className="relative aspect-[4/3] overflow-hidden bg-[var(--i2-surface-sunken)]">
                      <img
                        src={vid.thumbnailUrl}
                        alt={vid.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/10">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-lg transition-transform group-hover:scale-105">
                          <Play className="ml-0.5 h-4 w-4 fill-current" />
                        </div>
                      </div>
                      {vid.duration && vid.duration !== '00:00' && (
                        <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white backdrop-blur-sm">
                          {vid.duration}
                        </span>
                      )}
                    </div>
                    <div className="space-y-0.5 p-3">
                      <h3 className="line-clamp-1 text-sm font-semibold text-[var(--i2-text)]">{vid.title}</h3>
                      <p className="text-[11px] text-[var(--i2-text-secondary)]">
                        {(vid as any).archiveYear || ''}
                        {(vid as any).archiveLicense ? ` · ${(vid as any).archiveLicense}` : ''}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}


      <TmdbAttribution isZh={isZh} />

      {/* TMDB Detail Modal */}
      {(detail || detailLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(24,20,15,0.65)] p-3 sm:p-4 backdrop-blur-md">
          <div className="i2-card-elevated max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-[24px] shadow-2xl">
            {detailLoading || !detail ? (
              <div className="flex items-center justify-center gap-2 py-24 text-sm text-[var(--i2-text-secondary)]">
                <Loader2 className="h-5 w-5 animate-spin" />
                {isZh ? '正在加载详情…' : 'Loading details…'}
              </div>
            ) : (
              <>
                  <div className="relative">
                    {detail.backdropUrl ? (
                      <img src={detail.backdropUrl} alt={detail.title} className="aspect-video w-full object-cover" />
                    ) : (
                      <div className="aspect-video w-full bg-[var(--i2-surface-sunken)]" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                    {favEnabled && (
                      <button
                        type="button"
                        onClick={() =>
                          void toggleFavorite({
                            mediaType: detail.mediaType,
                            id: detail.id,
                            title: detail.title,
                            originalTitle: detail.originalTitle,
                            year: detail.year,
                            posterUrl: detail.posterUrl,
                            rating: detail.rating,
                          })
                        }
                        className="absolute right-14 top-3 rounded-xl bg-black/50 p-2 text-white hover:bg-black/70"
                        aria-label={isZh ? '收藏' : 'Favorite'}
                      >
                        <Heart className={`h-5 w-5 ${isFavorite(detail.mediaType, detail.id) ? 'fill-rose-500 text-rose-500' : ''}`} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closeDetail}
                      className="absolute right-3 top-3 rounded-xl bg-black/50 p-2 text-white hover:bg-black/70"
                    >
                      <X className="h-5 w-5" />
                    </button>
                    <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-3">
                      <div className="flex min-w-0 items-end gap-3">
                        {detail.posterUrl && (
                          <img
                            src={detail.posterUrl}
                            alt={detail.title}
                            className="hidden h-28 w-auto rounded-xl border border-white/25 object-cover shadow-lg sm:block"
                          />
                        )}
                        <div className="min-w-0 text-white">
                          <h2 className="qh-serif text-xl font-semibold leading-tight drop-shadow">{detail.title}</h2>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/85">
                            <span>{detail.mediaType === 'tv' ? (isZh ? '剧集' : 'TV Series') : isZh ? '电影' : 'Movie'}</span>
                            {detail.year && <span>· {detail.year}</span>}
                            {detail.rating > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-amber-300">
                                · <Star className="h-3 w-3 fill-current" /> {detail.rating.toFixed(1)}
                              </span>
                            )}
                            {detail.runtime ? <span>· {detail.runtime} {isZh ? '分钟' : 'min'}</span> : null}
                            {detail.genres.length > 0 && <span>· {detail.genres.join(' / ')}</span>}
                          </div>
                        </div>
                      </div>

                    </div>
                  </div>

                <div className="space-y-5 p-5">
                  {omdbRatings && (omdbRatings.imdbRating || omdbRatings.rottenTomatoes || omdbRatings.metacritic) && (
                    <div className="flex flex-wrap gap-2">
                      {omdbRatings.imdbRating && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/60 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-300">
                          <Star className="h-3 w-3 fill-current" />
                          IMDb {omdbRatings.imdbRating}
                          {omdbRatings.imdbVotes ? <span className="font-normal opacity-70">({omdbRatings.imdbVotes})</span> : null}
                        </span>
                      )}
                      {omdbRatings.rottenTomatoes && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-300/60 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300">
                          {isZh ? '烂番茄' : 'Rotten Tomatoes'} {omdbRatings.rottenTomatoes}
                        </span>
                      )}
                      {omdbRatings.metacritic && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/60 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                          Metacritic {omdbRatings.metacritic}
                        </span>
                      )}
                    </div>
                  )}

                  {detail.overview && (
                    <p className="text-sm leading-relaxed text-[var(--i2-text-secondary)]">{detail.overview}</p>
                  )}

                  {detail.cast.length > 0 && (
                    <div>
                      <h3 className="mb-2 qh-label">{isZh ? '演员' : 'Cast'}</h3>
                      <div className="flex flex-wrap gap-2">
                        {detail.cast.map((c, i) => (
                          <span
                            key={`${c.name}-${i}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] py-1 pl-1 pr-2.5 text-xs text-[var(--i2-text)]"
                          >
                            {c.profileUrl ? (
                              <img src={c.profileUrl} alt={c.name} className="h-5 w-5 rounded-full object-cover" loading="lazy" />
                            ) : (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--i2-fill)] text-[10px] font-semibold text-[var(--i2-text-secondary)]">
                                {c.name.slice(0, 1)}
                              </span>
                            )}
                            {c.name}
                            {c.character ? <span className="text-[var(--i2-text-tertiary)]">· {c.character}</span> : null}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {detail.mediaType === 'tv' && detail.seasons.length > 0 && (
                    <div>
                      <h3 className="mb-2 qh-label">{isZh ? '选集（点击直接播放）' : 'Episodes (Click to Play)'}</h3>
                      <div className="mb-3 flex flex-wrap gap-1.5">
                        {detail.seasons.map((s) => (
                          <button
                            key={s.seasonNumber}
                            type="button"
                            onClick={() => {
                              setSeason(s.seasonNumber);
                            }}
                            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                              season === s.seasonNumber
                                ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                                : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
                            }`}
                          >
                            {isZh ? `第${s.seasonNumber}季` : `Season ${s.seasonNumber}`}
                            <span className="ml-1 opacity-70">({s.episodeCount})</span>
                          </button>
                        ))}
                      </div>
                      {episodesLoading ? (
                        <div className="flex items-center gap-2 py-4 text-xs text-[var(--i2-text-secondary)]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {isZh ? '正在加载剧集…' : 'Loading episodes…'}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {displayEpisodes.map((ep) => (
                            <button
                              key={ep.episodeNumber}
                              type="button"
                              onClick={() => playEpisodeFromTmdb(ep)}
                              className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5 text-left transition hover:border-[var(--i2-brand)]"
                            >
                              {ep.stillUrl ? (
                                <img src={ep.stillUrl} alt={ep.name} className="h-12 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />
                              ) : (
                                <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded-lg bg-[var(--i2-surface-sunken)] text-[var(--i2-text-tertiary)]">
                                  <Play className="h-4 w-4" />
                                </span>
                              )}
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[var(--i2-text)]">
                                  {isZh ? `第${ep.episodeNumber}集` : `Episode ${ep.episodeNumber}`}
                                  {ep.name ? ` · ${ep.name}` : ''}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--i2-text-secondary)]">
                                  {ep.airDate && (
                                    <>
                                      <CalendarDays className="h-3 w-3" /> {ep.airDate}
                                    </>
                                  )}
                                  {ep.runtime ? <span>· {ep.runtime} {isZh ? '分钟' : 'min'}</span> : null}
                                </span>
                                {ep.overview && (
                                  <span className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--i2-text-secondary)]">
                                    {ep.overview}
                                  </span>
                                )}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Official Bilibili / YouTube / Archive Backup Sources */}
                  {(playableLoading || playable.length > 0) && (
                    <div>
                      <h3 className="mb-2 qh-label">
                        {isZh ? '官方嵌入备用正片' : 'Official Embed Backup'}
                        {playableLabel && detail.mediaType === 'tv' ? ` · ${playableLabel}` : ''}
                      </h3>
                      {playableLoading ? (
                        <div className="flex items-center gap-2 py-2 text-xs text-[var(--i2-text-secondary)]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {isZh ? '正在查 B站/YouTube/档案馆正片…' : 'Checking official embeds…'}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {playable.map((vid) => (
                            <button
                              key={vid.id}
                              type="button"
                              onClick={() => onPlayVideo(vid)}
                              className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-2.5 text-left transition hover:border-[var(--i2-brand)]"
                            >
                              <span className="relative shrink-0">
                                <img
                                  src={vid.thumbnailUrl}
                                  alt={vid.title}
                                  referrerPolicy="no-referrer"
                                  className="h-12 w-20 rounded-lg object-cover"
                                  loading="lazy"
                                />
                                <span className="absolute inset-0 flex items-center justify-center">
                                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/95 text-slate-900">
                                    <Play className="ml-0.5 h-3 w-3 fill-current" />
                                  </span>
                                </span>
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[var(--i2-text)]">{vid.title}</span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--i2-text-secondary)]">
                                  <span className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                    {vid.sourceLabel || vid.source || vid.providerName || ''}
                                  </span>
                                  {vid.duration ? <span>{vid.duration}</span> : null}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {providerGroups.length > 0 && (
                    <div>
                      <h3 className="mb-2 qh-label">
                        {isZh ? '在哪里看' : 'Where to Watch'}
                        {detail.watchProviders?.region
                          ? ` · ${isZh ? WATCH_REGION_LABELS[detail.watchProviders.region] || detail.watchProviders.region : detail.watchProviders.region}`
                          : ''}
                      </h3>
                      <div className="space-y-2">
                        {providerGroups.map((g) => (
                          <div key={g.key} className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-medium text-[var(--i2-text-tertiary)]">{isZh ? g.zh : g.en}</span>
                            {g.items.map((p) => (
                              <span
                                key={p.name}
                                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] py-1 pl-1 pr-2.5 text-xs text-[var(--i2-text)]"
                              >
                                {p.logoUrl && <img src={p.logoUrl} alt={p.name} className="h-5 w-5 rounded-full object-cover" loading="lazy" />}
                                {p.name}
                              </span>
                            ))}
                          </div>
                        ))}
                        {detail.watchProviders?.link && (
                          <a
                            href={detail.watchProviders.link}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--i2-brand)] hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            {isZh ? '查看全部正版观看方式（TMDB）' : 'All official ways to watch (TMDB)'}
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  <TmdbAttribution isZh={isZh} />
                </div>
              </>
            )}
          </div>
        </div>
      )}

    </div>
  );
};

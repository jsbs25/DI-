import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VideoItem, Language } from '../../types/index.ts';
import type { ResolvedRegion } from '../../types/media.ts';
import {
  AlertTriangle,
  CalendarDays,
  Clapperboard,
  ExternalLink,
  Loader2,
  Play,
  Search,
  Star,
  Tv,
  X,
} from 'lucide-react';

// TMDB 搜剧看片（正规版）：TMDB 只提供目录数据（海报/简介/选集/演员/正版平台），
// 播放一律走站内媒体搜索命中的 YouTube/B站官方嵌入；找不到可播源时只显示正版平台信息。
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
}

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
  onPlayVideo: (video: VideoItem) => void;
}

const TMDB_LOGO_URL =
  'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg';

export const TmdbAttribution: React.FC<{ isZh: boolean }> = ({ isZh }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-4 py-3">
    <img src={TMDB_LOGO_URL} alt="TMDB" className="h-4 w-auto shrink-0" loading="lazy" />
    <p className="text-[11px] leading-relaxed text-[var(--color-one-text-muted)]">
      This product uses the TMDB API but is not endorsed or certified by TMDB.
      {isZh ? ' 本站搜剧数据由 TMDB 提供，未获 TMDB 背书或认证。' : ''}
    </p>
  </div>
);

export const TmdbDramaSearch: React.FC<TmdbDramaSearchProps> = ({ lang, region, onPlayVideo }) => {
  const isZh = lang === 'zh';
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<TmdbSummary[]>([]);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<TmdbDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [season, setSeason] = useState(1);
  const [episodes, setEpisodes] = useState<TmdbEpisode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);

  const [playable, setPlayable] = useState<VideoItem[]>([]);
  const [playableLoading, setPlayableLoading] = useState(false);
  const [playableChecked, setPlayableChecked] = useState(false);
  const [playableLabel, setPlayableLabel] = useState('');
  const playableSeqRef = useRef(0);

  const handleSearch = useCallback(
    async (override?: string) => {
      const q = (override ?? query).trim();
      if (!q) return;
      setSearching(true);
      setError(null);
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

  const lookupPlayable = useCallback(
    async (queries: string[], label: string) => {
      const seq = ++playableSeqRef.current;
      setPlayableLoading(true);
      setPlayableChecked(false);
      setPlayable([]);
      setPlayableLabel(label);
      try {
        for (const q of queries) {
          if (!q.trim()) continue;
          const res = await fetch(
            `/api/media/search?mediaType=video&q=${encodeURIComponent(q.trim())}&region=${region}&limit=8`
          );
          const data = await res.json().catch(() => ({}));
          if (playableSeqRef.current !== seq) return;
          if (data?.success && Array.isArray(data.videos) && data.videos.length > 0) {
            setPlayable(data.videos);
            break;
          }
        }
      } catch {
        // 查不到就走正版平台信息
      } finally {
        if (playableSeqRef.current === seq) {
          setPlayableLoading(false);
          setPlayableChecked(true);
        }
      }
    },
    [region]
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
          if (d.mediaType === 'movie') {
            void lookupPlayable([d.title, d.originalTitle], d.title);
          } else if (d.seasons.length > 0) {
            setSeason(d.seasons[0].seasonNumber);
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

  const playEpisode = (ep: TmdbEpisode) => {
    if (!detail) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const queries = isZh
      ? [
          `${detail.title} 第${ep.episodeNumber}集`,
          `${detail.title} S${pad(season)}E${pad(ep.episodeNumber)}`,
          detail.title,
        ]
      : [
          `${detail.title} S${pad(season)}E${pad(ep.episodeNumber)}`,
          `${detail.originalTitle} S${pad(season)}E${pad(ep.episodeNumber)}`,
          detail.title,
        ];
    void lookupPlayable(queries, `${detail.title} · ${isZh ? `第${ep.episodeNumber}集` : `E${ep.episodeNumber}`}`);
  };

  const closeDetail = () => {
    playableSeqRef.current += 1;
    setDetail(null);
    setDetailLoading(false);
    setPlayable([]);
    setPlayableChecked(false);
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

  return (
    <div className="space-y-5">
      {/* Search */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSearch();
            }}
            placeholder={isZh ? '搜电视剧、电影片名，如：繁花、流浪地球…' : 'Search TV shows & movies…'}
            className="h-10 w-full rounded-full border border-slate-200 bg-white pl-10 pr-9 text-base sm:text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-white/15 dark:bg-white/5 dark:text-white"
          />
          {query && (
            <button
              onClick={() => {
                setQuery('');
                setResults([]);
                setSearched(false);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          onClick={() => void handleSearch()}
          disabled={searching}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-sky-600 px-5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50 dark:bg-white dark:text-slate-900"
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          <span>{isZh ? '搜剧' : 'Search'}</span>
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Results */}
      {results.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
          {results.map((item) => (
            <button
              key={`${item.mediaType}-${item.id}`}
              type="button"
              onClick={() => void openDetail(item)}
              className="group flex cursor-pointer flex-col overflow-hidden rounded-[20px] border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-left shadow-[var(--shadow-one-sm)] transition hover:border-[var(--color-one-border-strong)]"
            >
              <div className="relative aspect-[2/3] overflow-hidden bg-slate-900">
                {item.posterUrl ? (
                  <img
                    src={item.posterUrl}
                    alt={item.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-500">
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
                <h3 className="line-clamp-1 text-sm font-semibold text-slate-900 dark:text-white">{item.title}</h3>
                <p className="text-[11px] text-[var(--color-one-text-muted)]">
                  {item.year || '—'}
                  {item.originalTitle && item.originalTitle !== item.title ? ` · ${item.originalTitle}` : ''}
                </p>
              </div>
            </button>
          ))}
        </div>
      ) : (
        searched &&
        !searching && (
          <div className="rounded-[24px] border border-dashed border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] py-16 text-center text-sm text-[var(--color-one-text-muted)]">
            {isZh ? '没搜到这部作品，换个片名试试。' : 'No titles matched. Try another name.'}
          </div>
        )
      )}

      {!searched && !searching && (
        <div className="rounded-[24px] border border-dashed border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] py-14 text-center text-sm text-[var(--color-one-text-muted)]">
          {isZh
            ? '输入片名搜剧：出海报、简介和选集，站内能播的直接播。'
            : 'Search a title to see posters, synopsis and episodes.'}
        </div>
      )}

      <TmdbAttribution isZh={isZh} />

      {/* Detail modal */}
      {(detail || detailLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-3 sm:p-4 backdrop-blur-md">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-[24px] border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface)] shadow-2xl">
            {detailLoading || !detail ? (
              <div className="flex items-center justify-center gap-2 py-24 text-sm text-[var(--color-one-text-muted)]">
                <Loader2 className="h-5 w-5 animate-spin" />
                {isZh ? '正在加载详情…' : 'Loading details…'}
              </div>
            ) : (
              <>
                <div className="relative">
                  {detail.backdropUrl ? (
                    <img src={detail.backdropUrl} alt={detail.title} className="aspect-video w-full object-cover" />
                  ) : (
                    <div className="aspect-video w-full bg-slate-900" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                  <button
                    onClick={closeDetail}
                    className="absolute right-3 top-3 rounded-xl bg-black/50 p-2 text-white hover:bg-black/70"
                  >
                    <X className="h-5 w-5" />
                  </button>
                  <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
                    {detail.posterUrl && (
                      <img
                        src={detail.posterUrl}
                        alt={detail.title}
                        className="hidden h-28 w-auto rounded-xl border border-white/25 object-cover shadow-lg sm:block"
                      />
                    )}
                    <div className="min-w-0 text-white">
                      <h2 className="text-xl font-semibold leading-tight drop-shadow">{detail.title}</h2>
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

                <div className="space-y-5 p-5">
                  {detail.overview && (
                    <p className="text-sm leading-relaxed text-[var(--color-one-text-muted)]">{detail.overview}</p>
                  )}

                  {detail.cast.length > 0 && (
                    <div>
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-one-text-dim)]">
                        {isZh ? '演员' : 'Cast'}
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {detail.cast.map((c, i) => (
                          <span
                            key={`${c.name}-${i}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] py-1 pl-1 pr-2.5 text-xs text-[var(--color-one-text)]"
                          >
                            {c.profileUrl ? (
                              <img src={c.profileUrl} alt={c.name} className="h-5 w-5 rounded-full object-cover" loading="lazy" />
                            ) : (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-300 text-[10px] font-semibold text-slate-700 dark:bg-white/15 dark:text-white">
                                {c.name.slice(0, 1)}
                              </span>
                            )}
                            {c.name}
                            {c.character ? <span className="text-[var(--color-one-text-dim)]">· {c.character}</span> : null}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {detail.mediaType === 'tv' && detail.seasons.length > 0 && (
                    <div>
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-one-text-dim)]">
                        {isZh ? '选集' : 'Episodes'}
                      </h3>
                      <div className="mb-3 flex flex-wrap gap-1.5">
                        {detail.seasons.map((s) => (
                          <button
                            key={s.seasonNumber}
                            onClick={() => setSeason(s.seasonNumber)}
                            className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                              season === s.seasonNumber
                                ? 'bg-sky-600 text-white dark:bg-sky-500'
                                : 'border border-slate-200 bg-white text-slate-600 hover:border-sky-300 dark:border-white/10 dark:bg-white/5 dark:text-slate-300'
                            }`}
                          >
                            {isZh ? `第${s.seasonNumber}季` : `Season ${s.seasonNumber}`}
                            <span className="ml-1 opacity-70">({s.episodeCount})</span>
                          </button>
                        ))}
                      </div>
                      {episodesLoading ? (
                        <div className="flex items-center gap-2 py-4 text-xs text-[var(--color-one-text-muted)]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {isZh ? '正在加载剧集…' : 'Loading episodes…'}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {episodes.map((ep) => (
                            <button
                              key={ep.episodeNumber}
                              onClick={() => playEpisode(ep)}
                              className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-2.5 text-left transition hover:border-sky-400/50"
                            >
                              {ep.stillUrl ? (
                                <img src={ep.stillUrl} alt={ep.name} className="h-12 w-20 shrink-0 rounded-lg object-cover" loading="lazy" />
                              ) : (
                                <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-slate-500 dark:bg-white/10">
                                  <Play className="h-4 w-4" />
                                </span>
                              )}
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[var(--color-one-text)]">
                                  {isZh ? `第${ep.episodeNumber}集` : `Episode ${ep.episodeNumber}`}
                                  {ep.name ? ` · ${ep.name}` : ''}
                                </span>
                                <span className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--color-one-text-muted)]">
                                  {ep.airDate && (
                                    <>
                                      <CalendarDays className="h-3 w-3" /> {ep.airDate}
                                    </>
                                  )}
                                  {ep.runtime ? <span>· {ep.runtime} {isZh ? '分钟' : 'min'}</span> : null}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Playable sources / watch providers */}
                  <div>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-one-text-dim)]">
                      {isZh ? '站内播放' : 'Watch In-App'}
                      {playableLabel && detail.mediaType === 'tv' ? ` · ${playableLabel}` : ''}
                    </h3>
                    {playableLoading ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-[var(--color-one-text-muted)]">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {isZh ? '正在找站内可播的正版源…' : 'Looking for playable sources…'}
                      </div>
                    ) : playable.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {playable.map((vid) => (
                          <button
                            key={vid.id}
                            onClick={() => onPlayVideo(vid)}
                            className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] p-2.5 text-left transition hover:border-sky-400/50"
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
                              <span className="block truncate text-xs font-semibold text-[var(--color-one-text)]">{vid.title}</span>
                              <span className="mt-0.5 block text-[11px] text-[var(--color-one-text-muted)]">
                                {vid.source || vid.providerName || ''}
                                {vid.duration ? ` · ${vid.duration}` : ''}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : playableChecked ? (
                      <div className="space-y-3">
                        <p className="text-xs text-[var(--color-one-text-muted)]">
                          {detail.mediaType === 'tv' && !playableLabel
                            ? isZh
                              ? '点上面任意一集，找站内可播的正版源。'
                              : 'Pick an episode above to find playable sources.'
                            : isZh
                              ? '站内暂时没有这部作品的可播源，可以去下面这些正版平台看。'
                              : 'No in-app source for this title yet. Watch it on these official platforms:'}
                        </p>
                        {providerGroups.length > 0 && (
                          <div className="space-y-2">
                            {providerGroups.map((g) => (
                              <div key={g.key} className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-medium text-[var(--color-one-text-dim)]">
                                  {isZh ? g.zh : g.en}
                                </span>
                                {g.items.map((p) => (
                                  <span
                                    key={p.name}
                                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)] py-1 pl-1 pr-2.5 text-xs text-[var(--color-one-text)]"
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
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                              >
                                <ExternalLink className="h-3 w-3" />
                                {isZh ? '查看正版观看方式（TMDB）' : 'Where to watch (TMDB)'}
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--color-one-text-muted)]">
                        {isZh ? '点任意一集，找站内可播的正版源。' : 'Pick an episode to find playable sources.'}
                      </p>
                    )}
                  </div>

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

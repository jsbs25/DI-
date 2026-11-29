import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VideoItem, Language, VideoFavorite } from '../../types/index.ts';
import type { ResolvedRegion } from '../../types/media.ts';
import {
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  Clapperboard,
  ExternalLink,
  Film,
  Heart,
  Layers,
  Loader2,
  Play,
  Search,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import { HlsVideoPlayer } from './HlsVideoPlayer.tsx';
import {
  MediaQuickSuggestItem,
  MediaQuickSuggestPopover,
  MovieQuickAction,
  useMediaQuickSuggest,
} from '../search/MediaQuickSuggest.tsx';

// TMDB 影视中心（已融入 6 大直连片源：非凡/无尽/量子/闪电/优酷/电影天堂）：
// 页面只保留单一的 TMDB 搜索框与干净的 TMDB 影视海报网格；
// 点进任意作品详情页，自动匹配 6 大片源播放线路与全集选集，站内直接播放。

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

interface VodEpisode {
  name: string;
  url: string;
  playKind: 'hls' | 'mp4' | 'iframe';
  proxyUrl?: string;
}

interface VodPlayGroup {
  groupName: string;
  episodes: VodEpisode[];
}

interface VodItem {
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
  playGroups?: VodPlayGroup[];
  matchScore?: number;
}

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
        ? ' 本站搜剧数据由 TMDB 提供，未获 TMDB 背书或认证；剧集补充由 TVmaze 提供；播放已融入非凡、无尽、量子、闪电、优酷、电影天堂片源，经典老片来自 Internet Archive 公版馆藏。'
        : ' Watch provider data by JustWatch; episode data by TVmaze; playback integrated with 6 curated VOD sources; classics from Internet Archive.'}
    </p>
  </div>
);

function findVodEpisodeIndex(episodes: VodEpisode[], epNum: number): number {
  if (episodes.length === 0) return 0;
  const padded = String(epNum).padStart(2, '0');
  const exactCn = new RegExp(`第\\s*0?${epNum}\\s*集`);
  const exactEp = new RegExp(`(?:^|\\b)EP?\\s*0?${epNum}(?:\\b|$)`, 'i');
  const exactNum = new RegExp(`^0?${epNum}$`);
  for (let i = 0; i < episodes.length; i++) {
    const name = episodes[i].name.trim();
    if (exactCn.test(name) || exactEp.test(name) || exactNum.test(name)) return i;
  }
  const suffixNum = new RegExp(`(?:^|[^\\d])${padded}$`);
  for (let i = 0; i < episodes.length; i++) {
    if (suffixNum.test(episodes[i].name.trim())) return i;
  }
  if (epNum - 1 >= 0 && epNum - 1 < episodes.length) return epNum - 1;
  return 0;
}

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

  // Fallback direct VOD list ONLY used when TMDB API key is not configured yet
  const [fallbackVodItems, setFallbackVodItems] = useState<VodItem[]>([]);
  const [fallbackVodLoading, setFallbackVodLoading] = useState(false);
  const [selectedFallbackVod, setSelectedFallbackVod] = useState<VodItem | null>(null);
  const [loadingFallbackDetail, setLoadingFallbackDetail] = useState(false);
  const [fallbackVodError, setFallbackVodError] = useState<string | null>(null);
  const [fallbackGroupIdx, setFallbackGroupIdx] = useState(0);
  const [fallbackEpIdx, setFallbackEpIdx] = useState(0);
  const fallbackAbortRef = useRef<AbortController | null>(null);

  // TMDB Detail Modal state
  const [detail, setDetail] = useState<TmdbDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [season, setSeason] = useState(1);
  const [episodes, setEpisodes] = useState<TmdbEpisode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);

  // Integrated 6 VOD sources inside TMDB Detail Modal
  const [tmdbVodMatches, setTmdbVodMatches] = useState<VodItem[]>([]);
  const [tmdbVodLoading, setTmdbVodLoading] = useState(false);
  const [tmdbVodChecked, setTmdbVodChecked] = useState(false);
  const [activeVodIdx, setActiveVodIdx] = useState(0);
  const [activeVodGroupIdx, setActiveVodGroupIdx] = useState(0);
  const [activeVodEpIdx, setActiveVodEpIdx] = useState(0);
  const [vodPlayerOpen, setVodPlayerOpen] = useState(false);
  const tmdbVodSeqRef = useRef(0);

  // Backup official embeds (Bilibili / YouTube / Internet Archive)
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

  // When TMDB key isn't configured yet, seamlessly populate the clean grid from the 6 VOD sources
  const loadFallbackLatest = useCallback(async () => {
    setFallbackVodLoading(true);
    try {
      const res = await fetch('/api/vod/latest?sourceId=all&page=1');
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setFallbackVodItems(data.items);
      }
    } catch {
      // ignore
    } finally {
      setFallbackVodLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!tmdbConfigured && !searched) {
      void loadFallbackLatest();
    }
  }, [tmdbConfigured, searched, loadFallbackLatest]);

  useEffect(() => {
    return () => {
      fallbackAbortRef.current?.abort();
    };
  }, []);

  const runFallbackVodSearch = useCallback(async (q: string) => {
    fallbackAbortRef.current?.abort();
    const ctrl = new AbortController();
    fallbackAbortRef.current = ctrl;
    setFallbackVodItems([]);
    setSearching(true);
    try {
      const res = await fetch(`/api/vod/search-stream?q=${encodeURIComponent(q)}&sourceId=all`, {
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        setSearching(false);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const seen = new Set<string>();
      const collected: VodItem[] = [];
      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'batch' && Array.isArray(ev.items)) {
            let added = false;
            for (const it of ev.items as VodItem[]) {
              const k = `${it.sourceId}:${it.vodId}`;
              if (!seen.has(k)) {
                seen.add(k);
                collected.push(it);
                added = true;
              }
            }
            if (added) setFallbackVodItems([...collected]);
          }
        } catch {
          // ignore
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) processLine(l);
      }
      if (buf.trim()) processLine(buf);
    } catch {
      // ignore abort
    } finally {
      if (fallbackAbortRef.current === ctrl) setSearching(false);
    }
  }, []);

  const handleSearch = useCallback(
    async (override?: string) => {
      const q = (override ?? query).trim();
      if (!q) {
        fallbackAbortRef.current?.abort();
        setQuery('');
        setResults([]);
        setSearched(false);
        setError(null);
        if (!tmdbConfigured) void loadFallbackLatest();
        return;
      }

      setShowFavorites(false);
      setError(null);

      if (!tmdbConfigured) {
        setSearched(true);
        await runFallbackVodSearch(q);
        return;
      }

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
    [query, tmdbConfigured, lang, isZh, loadFallbackLatest, runFallbackVodSearch]
  );

  // Match the 6 VOD sources for an opened TMDB detail
  const lookupTmdbVodMatches = useCallback(
    async (d: TmdbDetail, targetSeason?: number | null) => {
      const seq = ++tmdbVodSeqRef.current;
      setTmdbVodLoading(true);
      setTmdbVodChecked(false);
      try {
        const params = new URLSearchParams({
          title: d.title,
          originalTitle: d.originalTitle || '',
          year: d.year || '',
          mediaType: d.mediaType,
        });
        if (d.mediaType === 'tv' && targetSeason && targetSeason > 0) {
          params.set('season', String(targetSeason));
        }
        const res = await fetch(`/api/vod/match-tmdb?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (tmdbVodSeqRef.current !== seq) return;
        const matches: VodItem[] = data?.success && Array.isArray(data.matches) ? data.matches : [];
        setTmdbVodMatches(matches);
        setActiveVodIdx(0);
        setActiveVodGroupIdx(0);
        setActiveVodEpIdx(0);
      } catch {
        if (tmdbVodSeqRef.current === seq) setTmdbVodMatches([]);
      } finally {
        if (tmdbVodSeqRef.current === seq) {
          setTmdbVodLoading(false);
          setTmdbVodChecked(true);
        }
      }
    },
    []
  );

  // Backup official embed match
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
      setTmdbVodMatches([]);
      setTmdbVodChecked(false);
      setVodPlayerOpen(false);
      setActiveVodIdx(0);
      setActiveVodGroupIdx(0);
      setActiveVodEpIdx(0);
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
          void lookupTmdbVodMatches(d, initialSeason);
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
    [lang, isZh, lookupTmdbVodMatches, lookupPlayable]
  );

  // Direct VOD detail & player modal opener (used when clicking a VOD hit or when TMDB API key isn't configured)
  const openFallbackVod = useCallback(
    async (item: VodItem) => {
      setSelectedFallbackVod(item);
      setFallbackVodError(null);
      setFallbackGroupIdx(0);
      setFallbackEpIdx(0);
      if (item.playGroups && item.playGroups.length > 0) return;
      setLoadingFallbackDetail(true);
      try {
        const res = await fetch(
          `/api/vod/detail?sourceId=${encodeURIComponent(item.sourceId)}&vodId=${encodeURIComponent(item.vodId)}`
        );
        const data = await res.json();
        if (data?.success && data.item) setSelectedFallbackVod(data.item);
        else setFallbackVodError(data?.error || (isZh ? '详情加载失败。' : 'Failed to load detail.'));
      } catch {
        setFallbackVodError(isZh ? '无法连接该片源详情接口。' : 'Unable to reach source API.');
      } finally {
        setLoadingFallbackDetail(false);
      }
    },
    [isZh]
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

  // AI / quick-suggest action opens TMDB or VOD detail directly
  const openDetailRequestSeqRef = useRef(0);
  useEffect(() => {
    if (!openDetailRequest || openDetailRequest.seq === openDetailRequestSeqRef.current) return;
    openDetailRequestSeqRef.current = openDetailRequest.seq;
    if ('vodItem' in openDetailRequest) {
      void openFallbackVod(openDetailRequest.vodItem as VodItem);
      return;
    }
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
  }, [openDetailRequest, openDetail, openFallbackVod]);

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
    tmdbVodSeqRef.current += 1;
    setDetail(null);
    setDetailLoading(false);
    setTmdbVodMatches([]);
    setTmdbVodChecked(false);
    setVodPlayerOpen(false);
    setPlayable([]);
    setPlayableChecked(false);
  };

  // Active matched VOD playback derived values inside TMDB Detail Modal
  const activeTmdbVod = tmdbVodMatches[activeVodIdx] || null;
  const activeTmdbVodGroups = activeTmdbVod?.playGroups || [];
  const activeTmdbVodGroup = activeTmdbVodGroups[activeVodGroupIdx] || null;
  const activeTmdbVodEp = activeTmdbVodGroup?.episodes?.[activeVodEpIdx] || null;

  const playEpisodeFromTmdb = (ep: TmdbEpisode) => {
    if (!detail) return;
    if (tmdbVodMatches.length > 0) {
      const targetVod = tmdbVodMatches[activeVodIdx] || tmdbVodMatches[0];
      const grp = targetVod?.playGroups?.[activeVodGroupIdx] || targetVod?.playGroups?.[0];
      if (grp && grp.episodes.length > 0) {
        const matchedIdx = findVodEpisodeIndex(grp.episodes, ep.episodeNumber);
        setActiveVodEpIdx(matchedIdx);
        setVodPlayerOpen(true);
      }
    }
    void lookupPlayable(detail, ep);
  };

  const handleTmdbVodErrorFallback = () => {
    if (activeVodGroupIdx + 1 < activeTmdbVodGroups.length) {
      setActiveVodGroupIdx(activeVodGroupIdx + 1);
      setActiveVodEpIdx((cur) =>
        Math.min(cur, Math.max(0, (activeTmdbVodGroups[activeVodGroupIdx + 1]?.episodes?.length || 1) - 1))
      );
      return;
    }
    if (activeVodIdx + 1 < tmdbVodMatches.length) {
      const nextIdx = activeVodIdx + 1;
      const nextItem = tmdbVodMatches[nextIdx];
      const nextEps = nextItem?.playGroups?.[0]?.episodes || [];
      setActiveVodIdx(nextIdx);
      setActiveVodGroupIdx(0);
      setActiveVodEpIdx((cur) => Math.min(cur, Math.max(0, nextEps.length - 1)));
    }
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
      return;
    }
    if (item.vodItem) {
      void openFallbackVod(item.vodItem as VodItem);
    }
  };

  const fallbackGroups = selectedFallbackVod?.playGroups || [];
  const fallbackActiveGroup = fallbackGroups[fallbackGroupIdx] || null;
  const fallbackActiveEpisode = fallbackActiveGroup?.episodes?.[fallbackEpIdx] || null;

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
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Favorites */}
      {showFavorites &&
        (favorites.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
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

      {/* Results: Pure TMDB cards (or 6-VOD-source fallback cards if TMDB API key not yet configured) */}
      {!showFavorites && tmdbConfigured && results.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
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
      ) : !showFavorites && !tmdbConfigured && fallbackVodItems.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
          {fallbackVodItems.map((it) => (
            <button
              key={`${it.sourceId}:${it.vodId}`}
              type="button"
              onClick={() => void openFallbackVod(it)}
              className="i2-card group flex cursor-pointer flex-col overflow-hidden rounded-[20px] text-left transition hover:border-[var(--i2-border-strong)]"
            >
              <div className="relative aspect-[2/3] overflow-hidden bg-[var(--i2-surface-sunken)]">
                {it.pic ? (
                  <img
                    src={it.pic}
                    alt={it.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                    <Film className="h-8 w-8" />
                  </div>
                )}
                <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                  {it.sourceName}
                </span>
                {it.remarks && (
                  <span className="absolute bottom-2 left-2 right-2 truncate rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 backdrop-blur-sm">
                    {it.remarks}
                  </span>
                )}
              </div>
              <div className="space-y-0.5 p-3">
                <h3 className="line-clamp-1 text-sm font-semibold text-[var(--i2-text)]">{it.title}</h3>
                <p className="text-[11px] text-[var(--i2-text-secondary)]">
                  {it.year || '—'}
                  {it.typeName ? ` · ${it.typeName}` : ''}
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
      {!showFavorites && !searched && !searching && tmdbConfigured && (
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
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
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
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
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

      {!showFavorites && !tmdbConfigured && fallbackVodLoading && fallbackVodItems.length === 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="i2-card aspect-[2/3] animate-pulse rounded-[20px] bg-[var(--i2-surface-sunken)]" />
          ))}
        </div>
      )}

      <TmdbAttribution isZh={isZh} />

      {/* TMDB Detail Modal — with 6 Curated VOD Sources Integrated Inside */}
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
                {vodPlayerOpen && activeTmdbVodEp ? (
                  <div className="relative">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--i2-border)] px-4 py-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded-full bg-[var(--i2-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--i2-brand)]">
                          {activeTmdbVod?.sourceName}
                        </span>
                        <h2 className="truncate text-sm font-semibold text-[var(--i2-text)]">{detail.title}</h2>
                        <span className="hidden shrink-0 items-center gap-0.5 text-xs text-[var(--i2-text-tertiary)] sm:inline-flex">
                          <ChevronRight className="h-3.5 w-3.5" />
                          {activeTmdbVodEp.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setVodPlayerOpen(false)}
                          className="rounded-full border border-[var(--i2-border)] px-3 py-1 text-xs font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]"
                        >
                          {isZh ? '返回封面' : 'Cover'}
                        </button>
                        <button
                          type="button"
                          onClick={closeDetail}
                          className="rounded-xl p-1.5 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]"
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>
                    </div>
                    <div className="aspect-video w-full bg-black">
                      <HlsVideoPlayer
                        url={activeTmdbVodEp.url}
                        proxyUrl={activeTmdbVodEp.proxyUrl}
                        playKind={activeTmdbVodEp.playKind}
                        title={`${detail.title} - ${activeTmdbVodEp.name}`}
                        poster={detail.backdropUrl || detail.posterUrl || undefined}
                        isZh={isZh}
                        onErrorFallback={
                          activeVodGroupIdx + 1 < activeTmdbVodGroups.length || activeVodIdx + 1 < tmdbVodMatches.length
                            ? handleTmdbVodErrorFallback
                            : undefined
                        }
                      />
                    </div>
                  </div>
                ) : (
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

                      {activeTmdbVodEp && (
                        <button
                          type="button"
                          onClick={() => setVodPlayerOpen(true)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--i2-brand)] px-4 py-2 text-xs font-semibold text-[var(--i2-on-brand)] shadow-lg transition hover:bg-[var(--i2-brand-hover)]"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>{isZh ? '立即播放' : 'Play Now'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-5 p-5">
                  {/* Integrated 6-Source VOD Playback Controls */}
                  <div className="space-y-3 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4 text-[var(--i2-brand)]" />
                        <h3 className="text-xs font-semibold text-[var(--i2-text)]">
                          {isZh ? '站内直连片源（非凡 / 无尽 / 量子 / 闪电 / 优酷 / 电影天堂）' : 'Watch In-App (6 VOD Sources)'}
                        </h3>
                      </div>
                      {activeTmdbVodGroup && activeVodEpIdx + 1 < activeTmdbVodGroup.episodes.length && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveVodEpIdx(activeVodEpIdx + 1);
                            setVodPlayerOpen(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--i2-brand)] hover:opacity-85"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          {isZh ? '下一集' : 'Next Ep'}
                        </button>
                      )}
                    </div>

                    {tmdbVodLoading ? (
                      <div className="flex items-center gap-2 py-2 text-xs text-[var(--i2-text-secondary)]">
                        <Loader2 className="h-4 w-4 animate-spin text-[var(--i2-brand)]" />
                        {isZh ? '正在从 6 大片源实时匹配片源与选集…' : 'Matching across 6 VOD sources…'}
                      </div>
                    ) : tmdbVodMatches.length > 0 ? (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {tmdbVodMatches.map((m, idx) => {
                            const selected = idx === activeVodIdx;
                            return (
                              <button
                                key={`${m.sourceId}:${m.vodId}`}
                                type="button"
                                onClick={() => {
                                  const nextEps = m.playGroups?.[0]?.episodes || [];
                                  setActiveVodIdx(idx);
                                  setActiveVodGroupIdx(0);
                                  setActiveVodEpIdx((cur) => Math.min(cur, Math.max(0, nextEps.length - 1)));
                                  setVodPlayerOpen(true);
                                }}
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                                  selected
                                    ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                                    : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
                                }`}
                              >
                                <Play className="h-3 w-3 fill-current" />
                                <span>{m.sourceName}</span>
                                {m.remarks && <span className="opacity-80">· {m.remarks}</span>}
                              </button>
                            );
                          })}
                        </div>

                        {activeTmdbVodGroups.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[var(--i2-text-tertiary)]">{isZh ? '线路：' : 'Lines:'}</span>
                            {activeTmdbVodGroups.map((grp, idx) => (
                              <button
                                key={`${grp.groupName}-${idx}`}
                                type="button"
                                onClick={() => {
                                  setActiveVodGroupIdx(idx);
                                  setActiveVodEpIdx((cur) => Math.min(cur, Math.max(0, grp.episodes.length - 1)));
                                  setVodPlayerOpen(true);
                                }}
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                                  idx === activeVodGroupIdx
                                    ? 'bg-[var(--i2-text)] text-[var(--i2-surface)]'
                                    : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]'
                                }`}
                              >
                                {grp.groupName} ({grp.episodes.length})
                              </button>
                            ))}
                          </div>
                        )}

                        {activeTmdbVodGroup && activeTmdbVodGroup.episodes.length > 0 && (
                          <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                            {activeTmdbVodGroup.episodes.map((ep, idx) => {
                              const isCur = vodPlayerOpen && idx === activeVodEpIdx;
                              return (
                                <button
                                  key={`${ep.name}-${idx}`}
                                  type="button"
                                  onClick={() => {
                                    setActiveVodEpIdx(idx);
                                    setVodPlayerOpen(true);
                                  }}
                                  className={`rounded-xl px-2.5 py-1 text-[11px] font-medium transition ${
                                    isCur
                                      ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] shadow-sm'
                                      : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)] hover:text-[var(--i2-text)]'
                                  }`}
                                >
                                  {ep.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : tmdbVodChecked ? (
                      <p className="text-xs text-[var(--i2-text-secondary)]">
                        {isZh ? '6 大片源暂未自动匹配到该片资源，可尝试下方官方备用源或观看渠道。' : 'No match found in the 6 VOD sources.'}
                      </p>
                    ) : null}
                  </div>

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
                              void lookupTmdbVodMatches(detail, s.seasonNumber);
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

      {/* Fallback Player Modal (when TMDB API key not configured yet) */}
      {selectedFallbackVod && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,15,20,0.68)] p-2.5 sm:p-4 backdrop-blur-md">
          <div className="i2-card-elevated max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-[24px] shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-full bg-[var(--i2-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--i2-brand)]">
                  {selectedFallbackVod.sourceName}
                </span>
                <h2 className="truncate text-sm font-semibold text-[var(--i2-text)] sm:text-base">
                  {selectedFallbackVod.title}
                </h2>
                {fallbackActiveEpisode && (
                  <span className="hidden shrink-0 items-center gap-0.5 text-xs text-[var(--i2-text-tertiary)] sm:inline-flex">
                    <ChevronRight className="h-3.5 w-3.5" />
                    {fallbackActiveEpisode.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedFallbackVod(null)}
                className="rounded-xl p-2 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="relative aspect-video w-full bg-black">
              {loadingFallbackDetail ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-white">
                  <Loader2 className="h-7 w-7 animate-spin" />
                  <span className="text-xs text-white/80">
                    {isZh ? '正在获取选集与播放地址…' : 'Fetching episodes and stream URLs…'}
                  </span>
                </div>
              ) : fallbackActiveEpisode ? (
                <HlsVideoPlayer
                  url={fallbackActiveEpisode.url}
                  proxyUrl={fallbackActiveEpisode.proxyUrl}
                  playKind={fallbackActiveEpisode.playKind}
                  title={`${selectedFallbackVod.title} - ${fallbackActiveEpisode.name}`}
                  poster={selectedFallbackVod.pic}
                  isZh={isZh}
                  onErrorFallback={
                    fallbackGroupIdx + 1 < fallbackGroups.length
                      ? () => {
                          setFallbackGroupIdx(fallbackGroupIdx + 1);
                          setFallbackEpIdx(0);
                        }
                      : undefined
                  }
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/80">
                  <span>{fallbackVodError || (isZh ? '当前源暂无可播放地址' : 'No playable episodes available')}</span>
                </div>
              )}
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {fallbackGroups.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--i2-border)] pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-[var(--i2-text-secondary)]">
                      {isZh ? '播放线路：' : 'Lines:'}
                    </span>
                    {fallbackGroups.map((grp, idx) => (
                      <button
                        key={`${grp.groupName}-${idx}`}
                        type="button"
                        onClick={() => {
                          setFallbackGroupIdx(idx);
                          setFallbackEpIdx((cur) => Math.min(cur, Math.max(0, grp.episodes.length - 1)));
                        }}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          idx === fallbackGroupIdx
                            ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                            : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
                        }`}
                      >
                        {grp.groupName} ({grp.episodes.length})
                      </button>
                    ))}
                  </div>
                  {fallbackActiveGroup && fallbackEpIdx + 1 < fallbackActiveGroup.episodes.length && (
                    <button
                      type="button"
                      onClick={() => setFallbackEpIdx(fallbackEpIdx + 1)}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1 text-xs font-semibold text-[var(--i2-brand)] hover:opacity-85"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      {isZh ? '下一集' : 'Next Ep'}
                    </button>
                  )}
                </div>
              )}

              {fallbackActiveGroup && fallbackActiveGroup.episodes.length > 0 && (
                <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                  {fallbackActiveGroup.episodes.map((ep, idx) => (
                    <button
                      key={`${ep.name}-${idx}`}
                      type="button"
                      onClick={() => setFallbackEpIdx(idx)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                        idx === fallbackEpIdx
                          ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)] shadow-sm'
                          : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
                      }`}
                    >
                      {ep.name}
                    </button>
                  ))}
                </div>
              )}

              {selectedFallbackVod.blurb && (
                <p className="border-t border-[var(--i2-border)] pt-3 text-xs leading-relaxed text-[var(--i2-text-secondary)]">
                  {selectedFallbackVod.blurb}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

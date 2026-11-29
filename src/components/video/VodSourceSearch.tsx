import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Database,
  Film,
  Layers,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Tv,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { HlsVideoPlayer } from './HlsVideoPlayer.tsx';

export interface VodEpisode {
  name: string;
  url: string;
  playKind: 'hls' | 'mp4' | 'iframe';
  proxyUrl?: string;
}

export interface VodPlayGroup {
  groupName: string;
  episodes: VodEpisode[];
}

export interface VodItem {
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
}

interface VodSourceMeta {
  id: string;
  name: string;
  isHttps: boolean;
  health: {
    okCount: number;
    failCount: number;
    avgLatencyMs: number;
    status: 'ok' | 'degraded' | 'unknown';
  };
}

interface LiveSourceMeta {
  id: string;
  name: string;
}

interface LiveChannel {
  id: string;
  name: string;
  group: string;
  logo: string;
  url: string;
  proxyUrl: string;
  sourceId: string;
  sourceName: string;
}

interface VodSourceSearchProps {
  lang: Language;
  subMode: 'vod' | 'live';
}

const HOT_QUERIES_ZH = ['庆余年', '流浪地球', '三体', '唐朝诡事录', '繁花', '奥本海默', '海贼王', '甄嬛传'];
const HOT_QUERIES_EN = ['Dune', 'Oppenheimer', 'Interstellar', 'Three-Body', 'One Piece', 'Inception'];

export const VodSourceSearch: React.FC<VodSourceSearchProps> = ({ lang, subMode }) => {
  const isZh = lang === 'zh';

  // Source registry metadata
  const [vodSources, setVodSources] = useState<VodSourceMeta[]>([]);
  const [liveSources, setLiveSources] = useState<LiveSourceMeta[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('all');
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [sourceFilterText, setSourceFilterText] = useState('');

  // VOD Search state
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<VodItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number; hits: number; okSources: number }>({
    completed: 0,
    total: 0,
    hits: 0,
    okSources: 0,
  });
  const [resultSourceFilter, setResultSourceFilter] = useState<string>('all');
  const searchAbortRef = useRef<AbortController | null>(null);

  // Detail & Player Modal state
  const [selectedItem, setSelectedItem] = useState<VodItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeGroupIdx, setActiveGroupIdx] = useState(0);
  const [activeEpIdx, setActiveEpIdx] = useState(0);

  // Live IPTV state
  const [liveSourceId, setLiveSourceId] = useState<string>('all');
  const [liveQuery, setLiveQuery] = useState('');
  const [liveGroup, setLiveGroup] = useState('');
  const [liveChannels, setLiveChannels] = useState<LiveChannel[]>([]);
  const [liveGroups, setLiveGroups] = useState<string[]>([]);
  const [liveTotal, setLiveTotal] = useState(0);
  const [liveSourceStats, setLiveSourceStats] = useState<Array<{ id: string; name: string; ok: boolean; count: number }>>([]);
  const [loadingLive, setLoadingLive] = useState(false);
  const [activeChannel, setActiveChannel] = useState<LiveChannel | null>(null);

  // Fetch all configured sources once
  useEffect(() => {
    let cancelled = false;
    fetch('/api/vod/sources')
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success) {
          if (Array.isArray(data.vodSources)) setVodSources(data.vodSources);
          if (Array.isArray(data.liveSources)) setLiveSources(data.liveSources);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Load latest playable VOD items when entering VOD mode with empty search
  const loadLatest = useCallback(async (srcId: string) => {
    setLoadingLatest(true);
    try {
      const res = await fetch(`/api/vod/latest?sourceId=${encodeURIComponent(srcId)}&page=1`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setItems(data.items);
      }
    } catch {
      // keep existing
    } finally {
      setLoadingLatest(false);
    }
  }, []);

  useEffect(() => {
    if (subMode === 'vod' && !activeQuery) {
      void loadLatest(selectedSourceId);
    }
  }, [subMode, selectedSourceId, activeQuery, loadLatest]);

  // Cancel any in-flight search stream on unmount
  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const stopSearch = () => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setSearching(false);
  };

  const runVodSearch = async (overrideQuery?: string, overrideSourceId?: string) => {
    const q = (overrideQuery ?? query).trim();
    const srcId = overrideSourceId ?? selectedSourceId;

    if (!q) {
      stopSearch();
      setActiveQuery('');
      setResultSourceFilter('all');
      void loadLatest(srcId);
      return;
    }

    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;

    setQuery(q);
    setActiveQuery(q);
    setResultSourceFilter('all');
    setItems([]);
    setSearching(true);
    setProgress({ completed: 0, total: srcId === 'all' ? vodSources.length || 6 : 1, hits: 0, okSources: 0 });

    try {
      const res = await fetch(
        `/api/vod/search-stream?q=${encodeURIComponent(q)}&sourceId=${encodeURIComponent(srcId)}`,
        { signal: ctrl.signal }
      );
      if (!res.ok || !res.body) {
        setSearching(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      const seenKeys = new Set<string>();
      const collected: VodItem[] = [];
      let okSources = 0;

      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'meta') {
            setProgress((prev) => ({ ...prev, total: Number(ev.totalSources || prev.total) }));
          } else if (ev.type === 'batch') {
            if (ev.ok) okSources += 1;
            const batch: VodItem[] = Array.isArray(ev.items) ? ev.items : [];
            let added = false;
            for (const it of batch) {
              const key = `${it.sourceId}:${it.vodId}`;
              if (seenKeys.has(key)) continue;
              seenKeys.add(key);
              collected.push(it);
              added = true;
            }
            setProgress({
              completed: Number(ev.completed || 0),
              total: Number(ev.total || 0),
              hits: collected.length,
              okSources,
            });
            if (added) {
              setItems([...collected]);
            }
          } else if (ev.type === 'done') {
            setProgress({
              completed: Number(ev.completed || 0),
              total: Number(ev.total || 0),
              hits: collected.length,
              okSources,
            });
          }
        } catch {
          // ignore partial JSON line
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
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        // Keep partial results already streamed in
      }
    } finally {
      if (searchAbortRef.current === ctrl) {
        searchAbortRef.current = null;
        setSearching(false);
      }
    }
  };

  // Open detail modal & fetch full episodes if needed
  const openVodItem = async (item: VodItem) => {
    setSelectedItem(item);
    setActiveGroupIdx(0);
    setActiveEpIdx(0);
    setDetailError(null);

    if (item.playGroups && item.playGroups.length > 0) {
      setLoadingDetail(false);
      return;
    }

    setLoadingDetail(true);
    try {
      const res = await fetch(
        `/api/vod/detail?sourceId=${encodeURIComponent(item.sourceId)}&vodId=${encodeURIComponent(item.vodId)}`
      );
      const data = await res.json();
      if (data?.success && data.item) {
        setSelectedItem(data.item);
        setActiveGroupIdx(0);
        setActiveEpIdx(0);
        if (!data.item.playGroups || data.item.playGroups.length === 0) {
          setDetailError(isZh ? '该源暂未提供可播放地址，可尝试切换到其他片源。' : 'No playable stream in this source.');
        }
      } else {
        setDetailError(data?.error || (isZh ? '详情加载失败，请切换其他片源。' : 'Failed to load detail.'));
      }
    } catch {
      setDetailError(isZh ? '网络请求失败，请重试或换源。' : 'Network error loading detail.');
    } finally {
      setLoadingDetail(false);
    }
  };

  // Same-title alternative sources from current search results
  const alternativeSources = useMemo(() => {
    if (!selectedItem) return [];
    const normTitle = selectedItem.title.trim().toLowerCase();
    return items.filter(
      (it) =>
        it.title.trim().toLowerCase() === normTitle &&
        !(it.sourceId === selectedItem.sourceId && it.vodId === selectedItem.vodId)
    );
  }, [items, selectedItem]);

  // Result source breakdown chips (for filtering multi-source search results)
  const resultSourceCounts = useMemo(() => {
    const counts = new Map<string, { id: string; name: string; count: number }>();
    for (const it of items) {
      const prev = counts.get(it.sourceId);
      if (prev) prev.count += 1;
      else counts.set(it.sourceId, { id: it.sourceId, name: it.sourceName, count: 1 });
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [items]);

  const visibleItems = useMemo(() => {
    if (resultSourceFilter === 'all') return items;
    return items.filter((it) => it.sourceId === resultSourceFilter);
  }, [items, resultSourceFilter]);

  const filteredSourceOptions = useMemo(() => {
    const kw = sourceFilterText.trim().toLowerCase();
    if (!kw) return vodSources;
    return vodSources.filter((s) => s.name.toLowerCase().includes(kw) || s.id.toLowerCase().includes(kw));
  }, [vodSources, sourceFilterText]);

  const selectedSourceName = useMemo(() => {
    if (selectedSourceId === 'all') {
      return isZh ? `全部影视源 (${vodSources.length || 6})` : `All Sources (${vodSources.length || 6})`;
    }
    return vodSources.find((s) => s.id === selectedSourceId)?.name || selectedSourceId;
  }, [selectedSourceId, vodSources, isZh]);

  // Live IPTV loader
  const loadLiveChannels = useCallback(async (srcId: string, q: string, grp: string) => {
    setLoadingLive(true);
    try {
      const params = new URLSearchParams({ sourceId: srcId });
      if (q.trim()) params.set('q', q.trim());
      if (grp.trim()) params.set('group', grp.trim());
      const res = await fetch(`/api/vod/live?${params.toString()}`);
      const data = await res.json();
      if (data?.success) {
        setLiveChannels(Array.isArray(data.channels) ? data.channels : []);
        setLiveGroups(Array.isArray(data.groups) ? data.groups : []);
        setLiveTotal(Number(data.totalMatched || 0));
        setLiveSourceStats(Array.isArray(data.sources) ? data.sources : []);
      }
    } catch {
      // keep existing
    } finally {
      setLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    if (subMode === 'live') {
      void loadLiveChannels(liveSourceId, liveQuery, liveGroup);
    }
  }, [subMode, liveSourceId, liveGroup, loadLiveChannels]);

  const activeGroups = selectedItem?.playGroups || [];
  const activeGroup = activeGroups[activeGroupIdx] || activeGroups[0];
  const activeEpisode = activeGroup?.episodes[activeEpIdx] || activeGroup?.episodes[0];

  const handlePlayerNextSource = () => {
    if (activeGroupIdx + 1 < activeGroups.length) {
      setActiveGroupIdx(activeGroupIdx + 1);
      setActiveEpIdx(0);
      return;
    }
    if (alternativeSources.length > 0) {
      void openVodItem(alternativeSources[0]);
    }
  };

  if (subMode === 'live') {
    return (
      <div className="space-y-5">
        {/* Live IPTV Search & Source Selector */}
        <div className="i2-card space-y-3 rounded-[24px] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-rose-500" />
              <span className="text-sm font-semibold text-[var(--i2-text)]">
                {isZh ? `电视直播源 (${liveSources.length || 6} 个 M3U 频道源)` : `IPTV Live (${liveSources.length || 6} Sources)`}
              </span>
              {liveTotal > 0 && (
                <span className="rounded-full bg-[var(--i2-brand-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--i2-brand)]">
                  {isZh ? `共 ${liveTotal} 个频道` : `${liveTotal} channels`}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadLiveChannels(liveSourceId, liveQuery, liveGroup)}
              disabled={loadingLive}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1 text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]"
            >
              <RefreshCw className={`h-3 w-3 ${loadingLive ? 'animate-spin' : ''}`} />
              {isZh ? '刷新频道' : 'Refresh'}
            </button>
          </div>

          {/* IPTV source chips */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setLiveSourceId('all');
                setLiveGroup('');
              }}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                liveSourceId === 'all'
                  ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                  : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              {isZh ? '全部直播源' : 'All Live'}
            </button>
            {liveSources.map((src) => {
              const stat = liveSourceStats.find((s) => s.id === src.id);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => {
                    setLiveSourceId(src.id);
                    setLiveGroup('');
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    liveSourceId === src.id
                      ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                      : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  {src.name}
                  {stat ? ` · ${stat.count}` : ''}
                </button>
              );
            })}
          </div>

          {/* Search input */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
              <input
                value={liveQuery}
                onChange={(e) => setLiveQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadLiveChannels(liveSourceId, liveQuery, liveGroup);
                }}
                placeholder={isZh ? '搜索电视频道（如 CCTV、4K、湖南卫视、电影、体育）…' : 'Search live TV channels (CCTV, 4K, News)...'}
                className="i2-input h-10 w-full rounded-full pl-10 pr-9 text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
              />
              {liveQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setLiveQuery('');
                    void loadLiveChannels(liveSourceId, '', liveGroup);
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void loadLiveChannels(liveSourceId, liveQuery, liveGroup)}
              disabled={loadingLive}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--i2-brand)] px-5 text-xs font-semibold text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)] disabled:opacity-50"
            >
              {loadingLive ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              {isZh ? '搜索频道' : 'Search'}
            </button>
          </div>

          {/* Group filter chips */}
          {liveGroups.length > 1 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setLiveGroup('')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  !liveGroup
                    ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                    : 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                {isZh ? '全部分组' : 'All Groups'}
              </button>
              {liveGroups.slice(0, 18).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setLiveGroup(g)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    liveGroup === g
                      ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]'
                      : 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active live channel player */}
        {activeChannel && (
          <div className="i2-card-elevated overflow-hidden rounded-[24px]">
            <div className="flex items-center justify-between border-b border-[var(--i2-border)] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-2 w-2 rounded-full bg-rose-500" />
                <h3 className="truncate text-sm font-semibold text-[var(--i2-text)]">{activeChannel.name}</h3>
                <span className="truncate text-xs text-[var(--i2-text-tertiary)]">
                  · {activeChannel.group} · {activeChannel.sourceName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveChannel(null)}
                className="rounded-lg p-1.5 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              <HlsVideoPlayer
                url={activeChannel.url}
                proxyUrl={activeChannel.proxyUrl}
                playKind="hls"
                title={activeChannel.name}
                isZh={isZh}
              />
            </div>
          </div>
        )}

        {/* Channel list */}
        {loadingLive && liveChannels.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-[var(--i2-text-secondary)]">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--i2-brand)]" />
            <span>{isZh ? '正在解析 M3U 直播频道列表…' : 'Loading M3U live channels…'}</span>
          </div>
        ) : liveChannels.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {liveChannels.map((ch) => {
              const isPlaying = activeChannel?.id === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setActiveChannel(ch)}
                  className={`i2-card flex items-center gap-3 rounded-2xl p-3 text-left transition hover:border-[var(--i2-brand)] ${
                    isPlaying ? 'border-[var(--i2-brand)] bg-[var(--i2-brand-soft)]' : ''
                  }`}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--i2-fill-secondary)]">
                    {ch.logo ? (
                      <img
                        src={ch.logo}
                        alt={ch.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <Tv className="h-4 w-4 text-[var(--i2-brand)]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--i2-text)]">{ch.name}</div>
                    <div className="mt-0.5 truncate text-[10px] text-[var(--i2-text-tertiary)]">
                      {ch.group} · {ch.sourceName.split(' ')[0]}
                    </div>
                  </div>
                  <Play className="h-3.5 w-3.5 shrink-0 text-[var(--i2-brand)]" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[24px] border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] py-14 text-center text-sm text-[var(--i2-text-secondary)]">
            {isZh ? '没有找到匹配的直播频道，可尝试清空关键词或切换其他直播源。' : 'No matching live channels found.'}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Search Bar & Source Selector */}
      <div className="i2-card space-y-3 rounded-[24px] p-4 sm:p-5">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--i2-text-tertiary)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runVodSearch();
              }}
              placeholder={
                isZh
                  ? `输入片名、剧名、动漫或演员，实时聚合搜索全部 ${vodSources.length || 6} 个影视源…`
                  : `Search movies, series, or anime across all ${vodSources.length || 6} VOD APIs…`
              }
              className="i2-input h-11 w-full rounded-full pl-10 pr-9 text-base sm:text-sm text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  void runVodSearch('');
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSourcePicker((v) => !v)}
              className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-brand)]"
              title={isZh ? '选择要搜索的影视源' : 'Choose VOD source'}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
              <span className="max-w-[130px] truncate">{selectedSourceName}</span>
            </button>

            {searching ? (
              <button
                type="button"
                onClick={stopSearch}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-rose-600 px-5 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Square className="h-3 w-3 fill-current" />
                {isZh ? '停止' : 'Stop'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runVodSearch()}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--i2-brand)] px-5 text-xs font-semibold text-[var(--i2-on-brand)] hover:bg-[var(--i2-brand-hover)]"
              >
                <Search className="h-3.5 w-3.5" />
                {isZh ? '全源搜索' : 'Search All'}
              </button>
            )}
          </div>
        </div>

        {/* Hot search chips */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[11px] text-[var(--i2-text-tertiary)]">{isZh ? '热搜：' : 'Trending:'}</span>
          {(isZh ? HOT_QUERIES_ZH : HOT_QUERIES_EN).map((kw) => (
            <button
              key={kw}
              type="button"
              onClick={() => void runVodSearch(kw)}
              className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-0.5 text-[11px] text-[var(--i2-text-secondary)] transition hover:border-[var(--i2-brand)] hover:text-[var(--i2-brand)]"
            >
              {kw}
            </button>
          ))}
        </div>

        {/* Expandable source selector panel */}
        {showSourcePicker && (
          <div className="space-y-2.5 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--i2-text)]">
                <Database className="h-3.5 w-3.5 text-[var(--i2-brand)]" />
                <span>
                  {isZh
                    ? `已接入全部 ${vodSources.length} 个影视 API 源（点击可单独指定源）`
                    : `All ${vodSources.length} VOD APIs connected`}
                </span>
              </div>
              <input
                value={sourceFilterText}
                onChange={(e) => setSourceFilterText(e.target.value)}
                placeholder={isZh ? '筛选源名称…' : 'Filter source name…'}
                className="i2-input h-8 w-44 rounded-full px-3 text-xs text-[var(--i2-text)] outline-none"
              />
            </div>

            <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedSourceId('all');
                  setShowSourcePicker(false);
                  if (activeQuery) void runVodSearch(activeQuery, 'all');
                }}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                  selectedSourceId === 'all'
                    ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                    : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                {isZh ? `全部 ${vodSources.length} 个源并发搜索` : `All ${vodSources.length} sources`}
              </button>
              {filteredSourceOptions.map((src) => {
                const isSelected = selectedSourceId === src.id;
                const dotColor =
                  src.health.status === 'ok'
                    ? 'bg-emerald-500'
                    : src.health.status === 'degraded'
                      ? 'bg-amber-400'
                      : 'bg-slate-400/60';
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setSelectedSourceId(src.id);
                      setShowSourcePicker(false);
                      if (activeQuery) void runVodSearch(activeQuery, src.id);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      isSelected
                        ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                        : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? 'bg-white' : dotColor}`} />
                    <span>{src.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Live Search Progress Bar */}
        {(searching || (activeQuery && progress.total > 0)) && (
          <div className="space-y-1.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--i2-text-secondary)]">
              <div className="flex items-center gap-2">
                {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--i2-brand)]" />}
                <span>
                  {searching
                    ? isZh
                      ? `正在并发检索「${activeQuery}」：已完成 ${progress.completed} / ${progress.total} 个源`
                      : `Searching "${activeQuery}": ${progress.completed} / ${progress.total} sources`
                    : isZh
                      ? `「${activeQuery}」检索完成：已查询 ${progress.completed} 个源，共找到 ${progress.hits} 条片源`
                      : `Finished "${activeQuery}": ${progress.hits} results from ${progress.okSources} responsive sources`}
                </span>
              </div>
              {activeQuery && (
                <span className="tabular-nums text-[11px] font-medium text-[var(--i2-brand)]">
                  {progress.hits} {isZh ? '条命中' : 'hits'}
                </span>
              )}
            </div>
            {progress.total > 0 && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--i2-fill-secondary)]">
                <div
                  className="h-full rounded-full bg-[var(--i2-brand)] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.round((progress.completed / Math.max(1, progress.total)) * 100))}%` }}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter results by matched source */}
      {resultSourceCounts.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--i2-text-tertiary)]">
            <Layers className="h-3 w-3" />
            {isZh ? '按命中源筛选：' : 'Filter by source:'}
          </span>
          <button
            type="button"
            onClick={() => setResultSourceFilter('all')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              resultSourceFilter === 'all'
                ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]'
            }`}
          >
            {isZh ? `全部 (${items.length})` : `All (${items.length})`}
          </button>
          {resultSourceCounts.slice(0, 20).map((sc) => (
            <button
              key={sc.id}
              type="button"
              onClick={() => setResultSourceFilter(sc.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                resultSourceFilter === sc.id
                  ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                  : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
              }`}
            >
              {sc.name} ({sc.count})
            </button>
          ))}
        </div>
      )}

      {/* Results Header when browsing latest */}
      {!activeQuery && (
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--i2-text-secondary)]">
            <Film className="h-4 w-4 text-[var(--i2-brand)]" />
            <span>
              {isZh
                ? `最新入库影视（${selectedSourceId === 'all' ? '多源实时聚合' : selectedSourceName}）`
                : `Latest Releases (${selectedSourceName})`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadLatest(selectedSourceId)}
            disabled={loadingLatest}
            className="inline-flex items-center gap-1 text-xs text-[var(--i2-text-secondary)] hover:text-[var(--i2-brand)]"
          >
            <RefreshCw className={`h-3 w-3 ${loadingLatest ? 'animate-spin' : ''}`} />
            {isZh ? '刷新' : 'Refresh'}
          </button>
        </div>
      )}

      {/* Poster Grid */}
      {(loadingLatest || (searching && visibleItems.length === 0)) && visibleItems.length === 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="i2-card overflow-hidden rounded-[20px]">
              <div className="aspect-[2/3] animate-pulse bg-[var(--i2-fill-secondary)]" />
              <div className="space-y-2 p-3">
                <div className="h-3.5 w-3/4 animate-pulse rounded bg-[var(--i2-fill-secondary)]" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--i2-fill-secondary)]" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleItems.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {visibleItems.map((it) => (
            <button
              key={`${it.sourceId}:${it.vodId}`}
              type="button"
              onClick={() => void openVodItem(it)}
              className="i2-card group flex flex-col overflow-hidden rounded-[20px] text-left transition hover:border-[var(--i2-border-strong)]"
            >
              <div className="relative aspect-[2/3] w-full overflow-hidden bg-[var(--i2-surface-sunken)]">
                {it.pic ? (
                  <img
                    src={it.pic}
                    alt={it.title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      if (!e.currentTarget.dataset.fb) {
                        e.currentTarget.dataset.fb = '1';
                        e.currentTarget.src = '/assets/music/ambient-space.jpg';
                      }
                    }}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--i2-text-tertiary)]">
                    <Film className="h-8 w-8" />
                  </div>
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-black/15 opacity-0 transition group-hover:opacity-100">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-lg">
                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                  </div>
                </div>
                <span className="absolute left-2 top-2 max-w-[78%] truncate rounded-md border border-white/15 bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                  {it.sourceName}
                </span>
                {it.remarks && (
                  <span className="absolute bottom-2 right-2 max-w-[85%] truncate rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-medium text-amber-200 backdrop-blur-sm">
                    {it.remarks}
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col justify-between gap-1 p-3">
                <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-[var(--i2-text)] group-hover:text-[var(--i2-brand)]">
                  {it.title}
                </h3>
                <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--i2-text-tertiary)]">
                  <span className="truncate">{it.typeName || it.area || (isZh ? '影视' : 'VOD')}</span>
                  {it.year && <span className="shrink-0 tabular-nums">{it.year}</span>}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="rounded-[24px] border border-dashed border-[var(--i2-border-strong)] bg-[var(--i2-surface)] py-16 text-center text-sm text-[var(--i2-text-secondary)]">
          {activeQuery
            ? isZh
              ? `未在当前所选源中找到「${activeQuery}」，可尝试缩短片名或切回「全部影视源」。`
              : `No matches found for "${activeQuery}".`
            : isZh
              ? `暂无最新影视，请在上方输入片名直接搜索全部 ${vodSources.length || 6} 个影视源。`
              : `Enter a title above to search all ${vodSources.length || 6} VOD sources.`}
        </div>
      )}

      {/* Detail & Episode Player Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,15,20,0.68)] p-2.5 sm:p-4 backdrop-blur-md">
          <div className="i2-card-elevated max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-[24px] shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 border-b border-[var(--i2-border)] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-full bg-[var(--i2-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--i2-brand)]">
                  {selectedItem.sourceName}
                </span>
                <h2 className="truncate text-sm font-semibold text-[var(--i2-text)] sm:text-base">
                  {selectedItem.title}
                </h2>
                {activeEpisode && (
                  <span className="hidden shrink-0 items-center gap-0.5 text-xs text-[var(--i2-text-tertiary)] sm:inline-flex">
                    <ChevronRight className="h-3.5 w-3.5" />
                    {activeEpisode.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="rounded-xl p-2 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Player Area */}
            <div className="relative aspect-video w-full bg-black">
              {loadingDetail ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-white">
                  <Loader2 className="h-7 w-7 animate-spin" />
                  <span className="text-xs text-white/80">
                    {isZh ? '正在获取选集与播放地址…' : 'Fetching episodes and stream URLs…'}
                  </span>
                </div>
              ) : activeEpisode ? (
                <HlsVideoPlayer
                  url={activeEpisode.url}
                  proxyUrl={activeEpisode.proxyUrl}
                  playKind={activeEpisode.playKind}
                  title={`${selectedItem.title} - ${activeEpisode.name}`}
                  poster={selectedItem.pic}
                  isZh={isZh}
                  onErrorFallback={
                    activeGroupIdx + 1 < activeGroups.length || alternativeSources.length > 0
                      ? handlePlayerNextSource
                      : undefined
                  }
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/80">
                  <span>{detailError || (isZh ? '当前源暂无可播放地址' : 'No playable episodes available')}</span>
                </div>
              )}
            </div>

            {/* Playback Controls: Lines, Next Episode & Alternative Sources */}
            <div className="space-y-4 p-4 sm:p-5">
              {/* Line switcher + Next Episode */}
              {activeGroups.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--i2-border)] pb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-medium text-[var(--i2-text-secondary)]">
                      {isZh ? '播放线路：' : 'Lines:'}
                    </span>
                    {activeGroups.map((grp, idx) => (
                      <button
                        key={`${grp.groupName}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveGroupIdx(idx);
                          setActiveEpIdx((cur) => Math.min(cur, Math.max(0, grp.episodes.length - 1)));
                        }}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          idx === activeGroupIdx
                            ? 'bg-[var(--i2-brand)] text-[var(--i2-on-brand)]'
                            : 'border border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)]'
                        }`}
                      >
                        {grp.groupName} ({grp.episodes.length})
                      </button>
                    ))}
                  </div>

                  {activeGroup && activeEpIdx + 1 < activeGroup.episodes.length && (
                    <button
                      type="button"
                      onClick={() => setActiveEpIdx(activeEpIdx + 1)}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--i2-brand-soft)] px-3 py-1 text-xs font-semibold text-[var(--i2-brand)] hover:opacity-85"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      {isZh ? '下一集' : 'Next Ep'}
                    </button>
                  )}
                </div>
              )}

              {/* Episode selector grid */}
              {activeGroup && activeGroup.episodes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--i2-text-secondary)]">
                    {isZh ? `选集列表（共 ${activeGroup.episodes.length} 集）` : `Episodes (${activeGroup.episodes.length})`}
                  </div>
                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {activeGroup.episodes.map((ep, idx) => {
                      const isCur = idx === activeEpIdx;
                      return (
                        <button
                          key={`${ep.name}-${idx}`}
                          type="button"
                          onClick={() => setActiveEpIdx(idx)}
                          className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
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
                </div>
              )}

              {/* Same-title other sources switcher */}
              {alternativeSources.length > 0 && (
                <div className="space-y-2 border-t border-[var(--i2-border)] pt-3">
                  <div className="text-xs font-semibold text-[var(--i2-text-secondary)]">
                    {isZh ? `同名切换其他源（${alternativeSources.length} 个备用源）` : `Switch Source (${alternativeSources.length})`}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {alternativeSources.slice(0, 16).map((alt) => (
                      <button
                        key={`${alt.sourceId}:${alt.vodId}`}
                        type="button"
                        onClick={() => void openVodItem(alt)}
                        className="rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-1 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:border-[var(--i2-brand)] hover:text-[var(--i2-brand)]"
                      >
                        {alt.sourceName}
                        {alt.remarks ? ` · ${alt.remarks}` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Metadata & Synopsis */}
              <div className="space-y-1.5 border-t border-[var(--i2-border)] pt-3 text-xs text-[var(--i2-text-secondary)]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {selectedItem.year && <span>{selectedItem.year}</span>}
                  {selectedItem.area && <span>{selectedItem.area}</span>}
                  {selectedItem.typeName && <span>{selectedItem.typeName}</span>}
                  {selectedItem.remarks && <span className="text-[var(--i2-brand)]">{selectedItem.remarks}</span>}
                </div>
                {selectedItem.director && (
                  <p className="line-clamp-1">
                    <span className="font-medium text-[var(--i2-text)]">{isZh ? '导演：' : 'Director: '}</span>
                    {selectedItem.director}
                  </p>
                )}
                {selectedItem.actor && (
                  <p className="line-clamp-2">
                    <span className="font-medium text-[var(--i2-text)]">{isZh ? '主演：' : 'Cast: '}</span>
                    {selectedItem.actor}
                  </p>
                )}
                {selectedItem.blurb && (
                  <p className="pt-1 leading-relaxed text-[var(--i2-text-secondary)]">{selectedItem.blurb}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

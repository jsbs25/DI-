// ONE SEARCH 搜索状态机：提交 → SSE 真实事件 → 增量结果 → 完成/失败/取消。
// 进度阶段只由真实事件点亮，计数只读事件 payload 里的真实数字。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelSearch,
  extractResults,
  fetchResults,
  streamSearch,
  submitQuery,
  SearchApiError,
} from '../services/searchApi';
import type {
  SearchCategoryId,
  SearchLanguage,
  SearchMode,
  SearchPhase,
  SearchResultItem,
  SearchStats,
  SearchStreamEvent,
} from '../types';

export interface StageState {
  key: string;
  labelZh: string;
  labelEn: string;
  /** 真实事件到达后才为 true */
  reached: boolean;
  /** 事件 payload 里的真实计数（如候选数/抓取数），无则 undefined */
  count?: number;
  detail?: string;
}

const STAGE_DEFS: Array<{ key: string; zh: string; en: string; events: string[] }> = [
  { key: 'understand', zh: '理解查询', en: 'Understanding query', events: ['search.started'] },
  { key: 'discover', zh: '发现候选', en: 'Discovering candidates', events: ['discovery.started', 'discovery.candidates_found'] },
  { key: 'crawler', zh: '激活 ONE 爬虫', en: 'Activating ONE Crawler', events: ['crawler.started'] },
  { key: 'fetch', zh: '抓取文档', en: 'Fetching documents', events: ['fetch.started', 'fetch.completed'] },
  { key: 'extract', zh: '抽取分析', en: 'Extracting content', events: ['extraction.completed'] },
  { key: 'index', zh: '更新索引', en: 'Updating index', events: ['index.updated'] },
  { key: 'rank', zh: '评估与排序', en: 'Evaluating & ranking', events: ['results.partial'] },
  { key: 'ready', zh: '准备结果', en: 'Preparing results', events: ['results.final', 'search.completed'] },
];

function pickCount(payload: Record<string, unknown>): number | undefined {
  for (const key of ['count', 'candidates', 'candidateCount', 'fetched', 'fetchCount', 'total', 'documents', 'indexed', 'resultsCount']) {
    const v = payload[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  if (Array.isArray(payload.results)) return payload.results.length;
  if (Array.isArray(payload.urls)) return payload.urls.length;
  return undefined;
}

function initialStages(): StageState[] {
  return STAGE_DEFS.map((d) => ({ key: d.key, labelZh: d.zh, labelEn: d.en, reached: false }));
}

export interface UseOneSearch {
  phase: SearchPhase;
  results: SearchResultItem[];
  stages: StageState[];
  stats?: SearchStats;
  error: string | null;
  searchId: string | null;
  /** 后端 SSE 真实事件（发现详情用，只增不造） */
  events: SearchStreamEvent[];
  startedAt: number | null;
  firstResultAt: number | null;
  run: (input: { query: string; category: SearchCategoryId; language: SearchLanguage; mode: SearchMode }) => Promise<void>;
  cancel: () => Promise<void>;
  reset: () => void;
}

export function useOneSearch(): UseOneSearch {
  const [phase, setPhase] = useState<SearchPhase>('idle');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [stages, setStages] = useState<StageState[]>(initialStages);
  const [stats, setStats] = useState<SearchStats | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [searchId, setSearchId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [firstResultAt, setFirstResultAt] = useState<number | null>(null);
  const [events, setEvents] = useState<SearchStreamEvent[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const searchIdRef = useRef<string | null>(null);
  const runSeqRef = useRef(0);

  const mergeResults = useCallback((incoming: SearchResultItem[], replace: boolean) => {
    if (incoming.length === 0) return;
    setFirstResultAt((prev) => prev ?? Date.now());
    setResults((prev) => {
      if (replace) return incoming;
      const seen = new Set(prev.map((r) => r.documentId || r.url));
      const merged = [...prev];
      for (const item of incoming) {
        const key = item.documentId || item.url;
        const idx = merged.findIndex((r) => (r.documentId || r.url) === key);
        if (idx >= 0) merged[idx] = item;
        else if (!seen.has(key)) merged.push(item);
      }
      return merged;
    });
  }, []);

  const applyEvent = useCallback((event: SearchStreamEvent) => {
    setEvents((prev) => [...prev.slice(-199), event]);
    setStages((prev) =>
      prev.map((stage, i) => {
        const def = STAGE_DEFS[i];
        if (!def.events.includes(event.type)) return stage;
        const count = pickCount(event.payload);
        const url = typeof event.payload.url === 'string' ? event.payload.url : undefined;
        return {
          ...stage,
          reached: true,
          count: count ?? stage.count,
          detail: url ?? stage.detail,
        };
      }),
    );
    if (event.type === 'results.partial') {
      mergeResults(extractResults(event.payload), false);
    } else if (event.type === 'results.final') {
      const finalResults = extractResults(event.payload);
      if (finalResults.length > 0) mergeResults(finalResults, true);
      if (event.payload.stats && typeof event.payload.stats === 'object') {
        setStats(event.payload.stats as SearchStats);
      }
    } else if (event.type === 'search.failed') {
      const msg = event.payload.error ?? event.payload.message;
      setError(typeof msg === 'string' && msg ? msg : '搜索失败');
      setPhase('failed');
    } else if (event.type === 'search.completed') {
      if (event.payload.stats && typeof event.payload.stats === 'object') {
        setStats(event.payload.stats as SearchStats);
      }
      setPhase((prev) => (prev === 'failed' || prev === 'cancelled' ? prev : 'completed'));
    }
  }, [mergeResults]);

  const run = useCallback<UseOneSearch['run']>(async (input) => {
    const seq = ++runSeqRef.current;
    abortRef.current?.abort();
    setPhase('submitting');
    setResults([]);
    setStages(initialStages());
    setStats(undefined);
    setError(null);
    setSearchId(null);
    searchIdRef.current = null;
    setFirstResultAt(null);
    setEvents([]);
    setStartedAt(Date.now());
    try {
      const { searchId: id } = await submitQuery(input);
      if (seq !== runSeqRef.current) return;
      setSearchId(id);
      searchIdRef.current = id;
      setPhase('streaming');
      const controller = new AbortController();
      abortRef.current = controller;
      await streamSearch(id, (event) => {
        if (seq === runSeqRef.current) applyEvent(event);
      }, controller.signal);
      if (seq !== runSeqRef.current) return;
      // 流结束但没收到 completed/failed：拉一次最终结果如实收尾
      setPhase((prev) => {
        if (prev === 'streaming') {
          void fetchResults(id)
            .then(({ results: finalResults, stats: finalStats }) => {
              if (seq !== runSeqRef.current) return;
              if (finalResults.length > 0) mergeResults(finalResults, true);
              if (finalStats) setStats(finalStats);
            })
            .catch(() => { /* 已有增量结果则保留，不覆盖 */ });
          return 'completed';
        }
        return prev;
      });
    } catch (e) {
      if (seq !== runSeqRef.current) return;
      if ((e as Error)?.name === 'AbortError') return; // 用户取消/新查询接管
      const message = e instanceof SearchApiError ? e.message : '搜索失败，请稍后重试';
      setError(message);
      setPhase('failed');
    }
  }, [applyEvent, mergeResults]);

  const cancel = useCallback(async () => {
    const id = searchIdRef.current;
    abortRef.current?.abort();
    setPhase('cancelled');
    if (id) {
      try { await cancelSearch(id); } catch { /* 本地已停，后端取消失败不阻塞界面 */ }
    }
  }, []);

  const reset = useCallback(() => {
    runSeqRef.current += 1;
    abortRef.current?.abort();
    setPhase('idle');
    setResults([]);
    setStages(initialStages());
    setStats(undefined);
    setError(null);
    setSearchId(null);
    searchIdRef.current = null;
    setEvents([]);
    setStartedAt(null);
    setFirstResultAt(null);
  }, []);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return { phase, results, stages, stats, error, searchId, events, startedAt, firstResultAt, run, cancel, reset };
}

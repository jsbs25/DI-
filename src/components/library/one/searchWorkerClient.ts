import type { SearchIndexUnit, SearchWorkerHit } from './librarySearch.worker.ts';

export type { SearchIndexUnit, SearchWorkerHit };

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err?: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
let workerFailed = false;
let seq = 0;
const pending = new Map<string, PendingCall>();

function getSearchWorker(): Worker | null {
  if (workerFailed || typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (worker) return worker;
  try {
    const w = new Worker(new URL('./librarySearch.worker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg?.id) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(String(msg.error || 'Search worker error')));
      } else {
        entry.resolve(msg.result);
      }
    };
    w.onerror = (err) => {
      workerFailed = true;
      worker = null;
      const reason = new Error(err?.message || 'Search worker crashed');
      for (const [k, entry] of pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(reason);
        pending.delete(k);
      }
      try {
        w.terminate();
      } catch {}
    };
    worker = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

function callSearchWorker<T>(
  action: string,
  payload: Record<string, unknown>,
  timeoutMs = 15000
): Promise<T> {
  const w = getSearchWorker();
  if (!w) return Promise.reject(new Error('Search worker unavailable'));
  const id = `sw_${++seq}_${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Search worker timeout: ${action}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      w.postMessage({ id, action, payload });
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      reject(err);
    }
  });
}

export async function indexBookUnitsInWorker(
  bookId: string,
  units: SearchIndexUnit[],
  replace = false
): Promise<number> {
  if (!bookId || !units.length) return 0;
  try {
    const res = await callSearchWorker<{ count: number }>('indexUnits', {
      bookId,
      units,
      replace,
    });
    return res?.count || 0;
  } catch {
    return 0;
  }
}

export async function searchBookInWorker(
  bookId: string,
  query: string,
  limit = 60
): Promise<SearchWorkerHit[]> {
  if (!bookId || !query.trim()) return [];
  try {
    const res = await callSearchWorker<{ hits: SearchWorkerHit[] }>('search', {
      bookId,
      query,
      limit,
    });
    return Array.isArray(res?.hits) ? res.hits : [];
  } catch {
    return [];
  }
}

export function dropBookSearchIndexInWorker(bookId: string): void {
  if (!bookId) return;
  callSearchWorker('drop', { bookId }).catch(() => {});
}

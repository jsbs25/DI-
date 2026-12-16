import type {
  WorkerPdfOutlineNode,
  WorkerPdfSearchHit,
  WorkerPdfTextSpan,
} from './pdfLibrary.worker.ts';

export type { WorkerPdfOutlineNode, WorkerPdfSearchHit, WorkerPdfTextSpan };

export interface WorkerInspectPdfResult {
  arrayBuffer: ArrayBuffer;
  fileHash: string;
  title: string;
  author: string;
  description?: string;
  language: 'zh' | 'en' | 'ar';
  coverImageBase64?: string;
  pageCount: number;
  cleanPages: number;
  isScannedPdf: boolean;
  isRtl: boolean;
  fileBase64?: string;
}

export interface WorkerOpenDocResult {
  docId: string;
  numPages: number;
  firstPageWidth: number;
  firstPageHeight: number;
}

export interface WorkerRenderPageResult {
  bitmap: ImageBitmap;
  w: number;
  h: number;
  dpr: number;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  onProgress?: (pct: number, stage: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

let workerInstance: Worker | null = null;
let workerFailed = false;
let reqSeq = 0;
const pending = new Map<string, PendingRequest>();

export function canUsePdfWebWorker(): boolean {
  return (
    !workerFailed &&
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined'
  );
}

function isAppleWebKitBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Android/i.test(ua);
  return isIOS || isSafari;
}

export function canUseOffscreenPdfRender(): boolean {
  if (isAppleWebKitBrowser()) return false;
  return (
    canUsePdfWebWorker() &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof ImageBitmap !== 'undefined'
  );
}

function getWorker(): Worker | null {
  if (!canUsePdfWebWorker()) return null;
  if (workerInstance) return workerInstance;
  try {
    const w = new Worker(new URL('./pdfLibrary.worker.ts', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || !msg.id) return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(Number(msg.pct) || 0, String(msg.stage || ''));
        return;
      }
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(String(msg.error || 'PDF worker error')));
      } else {
        entry.resolve(msg.result);
      }
    };
    w.onerror = (err) => {
      workerFailed = true;
      workerInstance = null;
      const reason = new Error(err?.message || 'PDF worker crashed');
      for (const [key, entry] of pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(reason);
        pending.delete(key);
      }
      try {
        w.terminate();
      } catch {}
    };
    workerInstance = w;
    return w;
  } catch {
    workerFailed = true;
    return null;
  }
}

function callWorker<T>(
  action: string,
  payload: Record<string, unknown>,
  options?: {
    transfer?: Transferable[];
    timeoutMs?: number;
    onProgress?: (pct: number, stage: string) => void;
  }
): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('PDF Web Worker unavailable'));
  const id = `pdfw_${++reqSeq}_${Date.now()}`;
  const timeoutMs = options?.timeoutMs ?? 45000;

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`PDF worker timeout on ${action}`));
    }, timeoutMs);

    pending.set(id, {
      resolve,
      reject,
      onProgress: options?.onProgress,
      timer,
    });

    try {
      w.postMessage({ id, action, payload }, options?.transfer || []);
    } catch (err) {
      clearTimeout(timer);
      pending.delete(id);
      reject(err);
    }
  });
}

/**
 * Pre-warm the PDF Web Worker on idle so the first PDF import or open has zero cold-start lag.
 */
export function prewarmPdfWorker(): void {
  if (!canUsePdfWebWorker()) return;
  callWorker('ping', {}, { timeoutMs: 8000 }).catch(() => {
    // Graceful silent fallback if worker cannot boot in this browser
  });
}

export async function inspectPdfInWorker(params: {
  arrayBuffer: ArrayBuffer;
  baseTitle: string;
  wantBase64?: boolean;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<WorkerInspectPdfResult> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const workBuffer = params.arrayBuffer.slice(0);
  const res = await callWorker<Omit<WorkerInspectPdfResult, 'arrayBuffer'>>(
    'inspectPdf',
    {
      arrayBuffer: workBuffer,
      baseTitle: params.baseTitle,
      origin,
      wantBase64: params.wantBase64 ?? true,
    },
    {
      transfer: [workBuffer],
      timeoutMs: 60000,
      onProgress: params.onProgress,
    }
  );
  return {
    ...res,
    arrayBuffer: params.arrayBuffer,
  };
}

export async function openPdfDocInWorker(params: {
  docId: string;
  arrayBuffer?: ArrayBuffer;
  url?: string;
  initialPage?: number;
}): Promise<WorkerOpenDocResult> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  // Pass a fresh slice so caller's cached ArrayBuffer in RAM stays intact
  const transferBuf = params.arrayBuffer ? params.arrayBuffer.slice(0) : undefined;
  return callWorker<WorkerOpenDocResult>(
    'openDoc',
    {
      docId: params.docId,
      origin,
      arrayBuffer: transferBuf,
      url: params.url,
      initialPage: params.initialPage,
    },
    {
      transfer: transferBuf ? [transferBuf] : [],
      timeoutMs: 45000,
    }
  );
}

export interface WorkerRenderTileResult {
  bitmap: ImageBitmap;
  clipX: number;
  clipY: number;
  w: number;
  h: number;
  dpr: number;
  pageW: number;
  pageH: number;
}

export async function renderPdfPageInWorker(params: {
  docId: string;
  pageNumber: number;
  scale: number;
  dpr: number;
}): Promise<WorkerRenderPageResult> {
  return callWorker<WorkerRenderPageResult>('renderPage', params, { timeoutMs: 30000 });
}

export async function renderPdfTileInWorker(params: {
  docId: string;
  pageNumber: number;
  scale: number;
  dpr: number;
  clipX: number;
  clipY: number;
  clipW: number;
  clipH: number;
}): Promise<WorkerRenderTileResult> {
  return callWorker<WorkerRenderTileResult>('renderTile', params, { timeoutMs: 30000 });
}

export async function renderPdfPageJpegInWorker(params: {
  docId: string;
  pageNumber: number;
  maxEdge?: number;
  quality?: number;
}): Promise<{ dataUrl: string; w: number; h: number }> {
  return callWorker<{ dataUrl: string; w: number; h: number }>('renderPageJpeg', params, {
    timeoutMs: 30000,
  });
}

export async function getPdfPageTextInWorker(params: {
  docId: string;
  pageNumber: number;
  scale: number;
}): Promise<{ spans: WorkerPdfTextSpan[]; plainText: string }> {
  return callWorker('getPageText', params, { timeoutMs: 20000 });
}

export async function probeAndOutlinePdfInWorker(docId: string): Promise<{
  isScanned: boolean;
  outline: WorkerPdfOutlineNode[];
}> {
  return callWorker('probeAndOutline', { docId }, { timeoutMs: 25000 });
}

export async function searchPdfDocInWorker(
  docId: string,
  query: string,
  maxPages = 180
): Promise<{ hits: WorkerPdfSearchHit[] }> {
  return callWorker('searchDoc', { docId, query, maxPages }, { timeoutMs: 45000 });
}

export async function closePdfDocInWorker(docId: string): Promise<void> {
  if (!workerInstance) return;
  await callWorker('closeDoc', { docId }, { timeoutMs: 8000 }).catch(() => {});
}

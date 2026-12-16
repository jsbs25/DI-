/// <reference lib="webworker" />
if (typeof URL === 'function' && typeof (URL as any).parse !== 'function') {
  (URL as any).parse = (url: string | URL, base?: string | URL) => {
    try {
      return base !== undefined ? new URL(url, base) : new URL(url);
    } catch {
      return null;
    }
  };
}
if (typeof Response === 'function' && typeof (Response.prototype as any).bytes !== 'function') {
  (Response.prototype as any).bytes = function () {
    return this.arrayBuffer().then((buf: ArrayBuffer) => new Uint8Array(buf));
  };
}
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/build/pdf.mjs';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';

// Run pdf.js worker message handler directly inside this dedicated Web Worker thread.
// This keeps 100% of PDF parsing, WASM decoding, text extraction, and OffscreenCanvas
// rendering completely off the UI main thread without relying on nested sub-workers.
(globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

class WorkerOffscreenCanvasFactory {
  create(width: number, height: number) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const canvas = new OffscreenCanvas(w, h);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    return { canvas, context };
  }

  reset(
    canvasAndContext: { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D | null },
    width: number,
    height: number
  ) {
    if (!canvasAndContext?.canvas) return;
    canvasAndContext.canvas.width = Math.max(1, Math.floor(width));
    canvasAndContext.canvas.height = Math.max(1, Math.floor(height));
  }

  destroy(canvasAndContext: {
    canvas: OffscreenCanvas | null;
    context: OffscreenCanvasRenderingContext2D | null;
  }) {
    if (!canvasAndContext?.canvas) return;
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }

  getNoAlphaContext(canvas: OffscreenCanvas) {
    return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  }
}

class WorkerFilterFactory {
  addFilter() {
    return 'none';
  }
  addHCMFilter() {
    return 'none';
  }
  addAlphaFilter() {
    return 'none';
  }
  addLuminosityFilter() {
    return 'none';
  }
  addKnockoutFilter() {
    return 'none';
  }
  addHighlightHCMFilter() {
    return 'none';
  }
  addSelectionHCMFilter() {
    return 'none';
  }
  addSelectionFilter() {
    return 'none';
  }
  createSelectionStyle() {
    return null;
  }
  destroy() {}
}

export interface WorkerPdfTextSpan {
  str: string;
  leftPct: number;
  topPct: number;
  fontSizePx: number;
}

export interface WorkerPdfOutlineNode {
  title: string;
  pageNumber: number;
}

export interface WorkerPdfSearchHit {
  pageNumber: number;
  snippet: string;
}

interface OpenDocEntry {
  doc: PDFDocumentProxy;
  textCache: Map<number, string>;
}

const openDocs = new Map<string, OpenDocEntry>();

function buildPdfAssetUrls(origin: string) {
  const base = origin.replace(/\/+$/, '');
  return {
    cMapUrl: `${base}/pdfjs-assets/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}/pdfjs-assets/standard_fonts/`,
    wasmUrl: `${base}/pdfjs-assets/wasm/`,
    iccUrl: `${base}/pdfjs-assets/iccs/`,
    useWorkerFetch: true,
    useWasm: true,
    disableWorkerRendering: true,
    CanvasFactory: WorkerOffscreenCanvasFactory as any,
    FilterFactory: WorkerFilterFactory as any,
    disableFontFace: true,
    isOffscreenCanvasSupported: typeof OffscreenCanvas !== 'undefined',
  };
}

function detectScriptLang(text: string): 'zh' | 'en' | 'ar' {
  const ar = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const zh = (text.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (ar > 10 && ar >= zh) return 'ar';
  if (zh > 5) return 'zh';
  return 'en';
}

function encodeArrayBufferToBase64(buf: ArrayBuffer): string {
  // FileReaderSync is native C++ inside Web Workers — ultra-fast, zero main-thread blocking
  if (typeof FileReaderSync !== 'undefined' && typeof Blob !== 'undefined') {
    const reader = new FileReaderSync();
    const dataUrl = reader.readAsDataURL(new Blob([buf], { type: 'application/octet-stream' }));
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function computeSha256Hex(buf: ArrayBuffer): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

async function renderCoverOffscreen(doc: PDFDocumentProxy): Promise<string | undefined> {
  if (typeof OffscreenCanvas === 'undefined') return undefined;
  try {
    const page = await doc.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const maxEdge = 420;
    const longest = Math.max(1, baseVp.width, baseVp.height);
    const scale = Math.max(0.35, Math.min(0.75, maxEdge / longest));
    const vp = page.getViewport({ scale });
    const w = Math.max(1, Math.floor(vp.width));
    const h = Math.max(1, Math.floor(vp.height));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport: vp }).promise;
    let blob: Blob | null = null;
    let mime = 'image/jpeg';
    try {
      blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
    } catch {}
    if (!blob || blob.size < 256) {
      mime = 'image/png';
      blob = await canvas.convertToBlob({ type: 'image/png' });
    }
    const ab = await blob.arrayBuffer();
    canvas.width = 0;
    canvas.height = 0;
    return `data:${mime};base64,${encodeArrayBufferToBase64(ab)}`;
  } catch {
    return undefined;
  }
}

function postProgress(id: string, pct: number, stage: string) {
  self.postMessage({ type: 'progress', id, pct, stage });
}

async function handleInspectPdf(id: string, payload: {
  arrayBuffer: ArrayBuffer;
  baseTitle: string;
  origin: string;
  wantBase64?: boolean;
}) {
  const { arrayBuffer, baseTitle, origin, wantBase64 } = payload;
  postProgress(id, 15, 'Computing fingerprint…');

  // Keep a working copy for PDF.js (which may transfer/detach its own buffer internally)
  const pdfBytes = new Uint8Array(arrayBuffer.slice(0));
  const [fullHash, pdfDoc] = await Promise.all([
    computeSha256Hex(arrayBuffer),
    getDocument({
      data: pdfBytes,
      ...buildPdfAssetUrls(origin),
    }).promise,
  ]);

  try {
    const pageCount = pdfDoc.numPages || 1;
    postProgress(id, 46, 'Extracting cover & metadata…');

    const sampleCount = Math.min(pageCount, 2);
    const [metaResult, coverImageBase64, sampleTexts] = await Promise.all([
      pdfDoc.getMetadata().catch(() => null),
      renderCoverOffscreen(pdfDoc),
      Promise.all(
        Array.from({ length: sampleCount }, (_, idx) => idx + 1).map(async (p) => {
          try {
            const page = await pdfDoc.getPage(p);
            const tc = await page.getTextContent();
            return tc.items
              .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
          } catch {
            return '';
          }
        })
      ),
    ]);

    const info = (metaResult?.info || {}) as Record<string, unknown>;
    const pdfTitle =
      typeof info.Title === 'string' && info.Title.trim().length > 1 ? info.Title.trim() : baseTitle;
    const pdfAuthor =
      typeof info.Author === 'string' && info.Author.trim().length > 1 ? info.Author.trim() : '';
    const pdfDescription =
      typeof info.Subject === 'string' && info.Subject.trim().length > 1 ? info.Subject.trim() : '';

    const pagesWithText = sampleTexts.filter((s: string) => s.length >= 40).length;
    const sampleText = sampleTexts.join(' ');
    const isScannedPdf = pagesWithText === 0;
    const language = detectScriptLang(`${pdfTitle} ${sampleText.slice(0, 800)}`);

    let fileBase64: string | undefined;
    if (wantBase64) {
      postProgress(id, 78, 'Preparing upload stream…');
      fileBase64 = encodeArrayBufferToBase64(arrayBuffer);
    }

    postProgress(id, 94, 'Ready');

    self.postMessage({
      type: 'result',
      id,
      result: {
        fileHash: fullHash.slice(0, 12),
        title: pdfTitle,
        author: pdfAuthor,
        description: pdfDescription || undefined,
        language,
        coverImageBase64,
        pageCount,
        cleanPages: isScannedPdf ? 0 : pageCount,
        isScannedPdf,
        isRtl: language === 'ar',
        fileBase64,
      },
    });
  } finally {
    try {
      await (pdfDoc as any).destroy?.();
    } catch {}
  }
}

async function handleOpenDoc(
  id: string,
  payload: {
    docId: string;
    origin: string;
    arrayBuffer?: ArrayBuffer;
    url?: string;
    initialPage?: number;
  }
) {
  const { docId, origin, arrayBuffer, url, initialPage = 1 } = payload;

  // Close any previous doc with the same id
  const existing = openDocs.get(docId);
  if (existing) {
    openDocs.delete(docId);
    try {
      await (existing.doc as any).destroy?.();
    } catch {}
  }

  const assetOpts = buildPdfAssetUrls(origin);
  const task = arrayBuffer
    ? getDocument({
        data: new Uint8Array(arrayBuffer),
        ...assetOpts,
      })
    : getDocument({
        url: url || '',
        withCredentials: true,
        rangeChunkSize: 262144,
        disableAutoFetch: true,
        disableStream: false,
        ...assetOpts,
      });

  const doc = await task.promise;
  openDocs.set(docId, { doc, textCache: new Map() });

  const start = Math.min(Math.max(1, initialPage), doc.numPages);
  let firstPageWidth = 612;
  let firstPageHeight = 792;
  try {
    const pg = await doc.getPage(start);
    const vp = pg.getViewport({ scale: 1 });
    if (vp.width > 50 && vp.height > 50) {
      firstPageWidth = vp.width;
      firstPageHeight = vp.height;
    }
  } catch {}

  self.postMessage({
    type: 'result',
    id,
    result: {
      docId,
      numPages: doc.numPages,
      firstPageWidth,
      firstPageHeight,
    },
  });
}

async function handleRenderPage(
  id: string,
  payload: { docId: string; pageNumber: number; scale: number; dpr: number }
) {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas unavailable in worker');
  }
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');

  const page = await entry.doc.getPage(payload.pageNumber);
  const vp = page.getViewport({ scale: payload.scale });
  const cssWidth = Math.max(1, Math.round(vp.width));
  const cssHeight = Math.max(1, Math.round(vp.height));
  const pixelWidth = Math.max(1, Math.floor(cssWidth * payload.dpr));
  const pixelHeight = Math.max(1, Math.floor(cssHeight * payload.dpr));

  const offscreen = new OffscreenCanvas(pixelWidth, pixelHeight);
  const ctx = offscreen.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  ctx.restore();

  const transform = payload.dpr !== 1 ? [payload.dpr, 0, 0, payload.dpr, 0, 0] : undefined;
  await page.render({
    canvasContext: ctx as any,
    canvas: offscreen as any,
    viewport: vp,
    transform,
  }).promise;

  const bitmap = offscreen.transferToImageBitmap();
  self.postMessage(
    {
      type: 'result',
      id,
      result: {
        bitmap,
        w: cssWidth,
        h: cssHeight,
        dpr: payload.dpr,
      },
    },
    [bitmap]
  );
}

/**
 * Multi-Resolution Tile Pyramid Renderer:
 * Renders ONLY a bounded viewport tile [clipX, clipY, clipW, clipH] at high DPI,
 * preventing full-page GPU memory spikes when zooming 2x-4x on 100MB scanned manuscripts.
 */
async function handleRenderTile(
  id: string,
  payload: {
    docId: string;
    pageNumber: number;
    scale: number;
    dpr: number;
    clipX: number;
    clipY: number;
    clipW: number;
    clipH: number;
  }
) {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas unavailable in worker');
  }
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');

  const page = await entry.doc.getPage(payload.pageNumber);
  const fullVp = page.getViewport({ scale: payload.scale });
  const tileCssW = Math.max(1, Math.min(Math.round(payload.clipW), Math.ceil(fullVp.width - payload.clipX)));
  const tileCssH = Math.max(1, Math.min(Math.round(payload.clipH), Math.ceil(fullVp.height - payload.clipY)));
  const pixelW = Math.max(1, Math.floor(tileCssW * payload.dpr));
  const pixelH = Math.max(1, Math.floor(tileCssH * payload.dpr));

  const tileVp = page.getViewport({
    scale: payload.scale,
    offsetX: -payload.clipX,
    offsetY: -payload.clipY,
  });

  const offscreen = new OffscreenCanvas(pixelW, pixelH);
  const ctx = offscreen.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pixelW, pixelH);
  ctx.restore();

  const transform = payload.dpr !== 1 ? [payload.dpr, 0, 0, payload.dpr, 0, 0] : undefined;
  await page.render({
    canvasContext: ctx as any,
    canvas: offscreen as any,
    viewport: tileVp,
    transform,
  }).promise;

  const bitmap = offscreen.transferToImageBitmap();
  self.postMessage(
    {
      type: 'result',
      id,
      result: {
        bitmap,
        clipX: payload.clipX,
        clipY: payload.clipY,
        w: tileCssW,
        h: tileCssH,
        dpr: payload.dpr,
        pageW: Math.max(1, Math.round(fullVp.width)),
        pageH: Math.max(1, Math.round(fullVp.height)),
      },
    },
    [bitmap]
  );
}

async function handleRenderPageJpeg(
  id: string,
  payload: { docId: string; pageNumber: number; maxEdge?: number; quality?: number }
) {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas unavailable in worker');
  }
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');

  const page = await entry.doc.getPage(payload.pageNumber);
  const baseVp = page.getViewport({ scale: 1 });
  const maxEdge = Math.max(600, Math.min(1600, payload.maxEdge || 1200));
  const longest = Math.max(1, baseVp.width, baseVp.height);
  let scale = Math.min(1.8, maxEdge / longest);
  const estArea = baseVp.width * scale * (baseVp.height * scale);
  if (estArea > 1_400_000) {
    scale *= Math.sqrt(1_400_000 / estArea);
  }
  const vp = page.getViewport({ scale });
  const w = Math.max(1, Math.round(vp.width));
  const h = Math.max(1, Math.round(vp.height));

  const offscreen = new OffscreenCanvas(w, h);
  const ctx = offscreen.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  await page.render({ canvasContext: ctx as any, canvas: offscreen as any, viewport: vp }).promise;

  let blob: Blob | null = null;
  let mime = 'image/jpeg';
  try {
    blob = await offscreen.convertToBlob({
      type: 'image/jpeg',
      quality: payload.quality ?? 0.78,
    });
  } catch {}
  if (!blob || blob.size < 256) {
    mime = 'image/png';
    blob = await offscreen.convertToBlob({ type: 'image/png' });
  }
  const ab = await blob.arrayBuffer();
  offscreen.width = 0;
  offscreen.height = 0;
  const dataUrl = `data:${mime};base64,${encodeArrayBufferToBase64(ab)}`;

  self.postMessage({
    type: 'result',
    id,
    result: { dataUrl, w, h },
  });
}

async function handleGetPageText(
  id: string,
  payload: { docId: string; pageNumber: number; scale: number }
) {
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');

  const page = await entry.doc.getPage(payload.pageNumber);
  const viewport = page.getViewport({ scale: payload.scale });
  const tc = await page.getTextContent();

  const spans: WorkerPdfTextSpan[] = [];
  const lines: { y: number; fontSize: number; parts: string[] }[] = [];
  for (const raw of tc.items as any[]) {
    const str = typeof raw?.str === 'string' ? raw.str : '';
    if (!Array.isArray(raw.transform)) continue;
    const tx = raw.transform;
    const [vx, vy] = viewport.convertToViewportPoint(tx[4], tx[5]);
    const fontSizePx = Math.max(8, Math.hypot(tx[2], tx[3]) * payload.scale);
    if (str.trim()) {
      spans.push({
        str,
        leftPct: (vx / viewport.width) * 100,
        topPct: ((vy - fontSizePx * 0.85) / viewport.height) * 100,
        fontSizePx,
      });
    }
    const lastLine = lines[lines.length - 1];
    const sameLine = lastLine && Math.abs(lastLine.y - vy) <= Math.max(4, fontSizePx * 0.55);
    if (sameLine) {
      if (str) lastLine.parts.push(str);
    } else if (str.trim()) {
      lines.push({ y: vy, fontSize: fontSizePx, parts: [str] });
    }
    if (raw.hasEOL && lines.length > 0 && lines[lines.length - 1].parts.length > 0) {
      // Mark natural line ending without forcing extra empty lines
    }
  }

  // Reconstruct clean paragraphs based on vertical line spacing
  const paragraphs: string[] = [];
  let currentParaLines: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i].parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!lineText) continue;
    if (i > 0) {
      const gap = Math.abs(lines[i].y - lines[i - 1].y);
      const baseLineH = Math.max(10, lines[i - 1].fontSize);
      if (gap > baseLineH * 1.75 && currentParaLines.length > 0) {
        paragraphs.push(currentParaLines.join(' '));
        currentParaLines = [];
      }
    }
    currentParaLines.push(lineText);
  }
  if (currentParaLines.length > 0) {
    paragraphs.push(currentParaLines.join(' '));
  }

  const plainText = paragraphs.join('\n\n').trim();
  entry.textCache.set(payload.pageNumber, plainText);

  self.postMessage({
    type: 'result',
    id,
    result: { spans, plainText },
  });
}

async function handleProbeAndOutline(id: string, payload: { docId: string }) {
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');
  const { doc, textCache } = entry;

  let textChars = 0;
  const probeCount = Math.min(2, doc.numPages);
  for (let p = 1; p <= probeCount; p += 1) {
    let txt: string = textCache.get(p) ?? '';
    if (!textCache.has(p)) {
      try {
        const pg = await doc.getPage(p);
        const tc = await pg.getTextContent();
        txt = tc.items
          .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
          .join(' ')
          .trim();
        textCache.set(p, txt);
      } catch {
        txt = '';
      }
    }
    textChars += txt.length;
  }

  const outline: WorkerPdfOutlineNode[] = [];
  try {
    const rawOutline = await doc.getOutline();
    if (Array.isArray(rawOutline) && rawOutline.length > 0) {
      for (const item of rawOutline.slice(0, 60)) {
        try {
          let dest = item.dest;
          if (typeof dest === 'string') dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const idx = await doc.getPageIndex(dest[0]);
            outline.push({ title: String(item.title || `Page ${idx + 1}`), pageNumber: idx + 1 });
          }
        } catch {}
      }
    }
  } catch {}

  self.postMessage({
    type: 'result',
    id,
    result: {
      isScanned: textChars < 40,
      outline,
    },
  });
}

function normalizePdfSearchText(raw: string): string {
  return String(raw || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

async function handleSearchDoc(id: string, payload: { docId: string; query: string; maxPages?: number }) {
  const entry = openDocs.get(payload.docId);
  if (!entry) throw new Error('PDF document not open in worker');
  const { doc, textCache } = entry;

  const q = normalizePdfSearchText(payload.query).trim();
  const hits: WorkerPdfSearchHit[] = [];
  if (!q) {
    self.postMessage({ type: 'result', id, result: { hits } });
    return;
  }

  const maxScan = Math.min(doc.numPages, payload.maxPages || 240);
  for (let p = 1; p <= maxScan && hits.length < 50; p += 1) {
    let txt: string = textCache.get(p) ?? '';
    if (!textCache.has(p)) {
      try {
        const pg = await doc.getPage(p);
        const tc = await pg.getTextContent();
        txt = tc.items
          .map((it: any) => (typeof it?.str === 'string' ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ');
        textCache.set(p, txt);
      } catch {
        txt = '';
      }
    }
    const normTxt = normalizePdfSearchText(txt);
    const idx = normTxt.indexOf(q);
    if (idx >= 0) {
      const start = Math.max(0, idx - 32);
      const end = Math.min(txt.length, idx + q.length + 52);
      hits.push({
        pageNumber: p,
        snippet: `${start > 0 ? '…' : ''}${txt.slice(start, end)}${end < txt.length ? '…' : ''}`,
      });
    }
  }

  self.postMessage({ type: 'result', id, result: { hits } });
}

async function handleCloseDoc(id: string, payload: { docId: string }) {
  const entry = openDocs.get(payload.docId);
  if (entry) {
    openDocs.delete(payload.docId);
    try {
      await (entry.doc as any).destroy?.();
    } catch {}
  }
  self.postMessage({ type: 'result', id, result: { closed: true } });
}

self.onmessage = (event: MessageEvent) => {
  const { id, action, payload } = event.data || {};
  if (!id || !action) return;

  const run = async () => {
    switch (action) {
      case 'ping':
        self.postMessage({
          type: 'result',
          id,
          result: { ok: true, offscreen: typeof OffscreenCanvas !== 'undefined' },
        });
        return;
      case 'inspectPdf':
        await handleInspectPdf(id, payload);
        return;
      case 'openDoc':
        await handleOpenDoc(id, payload);
        return;
      case 'renderPage':
        await handleRenderPage(id, payload);
        return;
      case 'renderTile':
        await handleRenderTile(id, payload);
        return;
      case 'renderPageJpeg':
        await handleRenderPageJpeg(id, payload);
        return;
      case 'getPageText':
        await handleGetPageText(id, payload);
        return;
      case 'probeAndOutline':
        await handleProbeAndOutline(id, payload);
        return;
      case 'searchDoc':
        await handleSearchDoc(id, payload);
        return;
      case 'closeDoc':
        await handleCloseDoc(id, payload);
        return;
      default:
        throw new Error(`Unknown PDF worker action: ${String(action)}`);
    }
  };

  run().catch((err: any) => {
    self.postMessage({
      type: 'error',
      id,
      error: err?.message || String(err || 'PDF worker error'),
    });
  });
};

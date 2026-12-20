export interface OcrWordBox {
  text: string;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export interface ClientOcrResult {
  text: string;
  words: OcrWordBox[];
}

function mapLanguageToTesseract(lang?: string): string {
  const l = String(lang || '').toLowerCase();
  if (l.startsWith('zh') || l.includes('chi') || l.includes('han')) return 'chi_sim+eng';
  if (l.startsWith('ar') || l.includes('arab')) return 'ara+eng';
  if (l.startsWith('fr')) return 'fra+eng';
  if (l.startsWith('es')) return 'spa+eng';
  if (l.startsWith('de')) return 'deu+eng';
  if (l.startsWith('ja')) return 'jpn+eng';
  return 'eng+chi_sim';
}

let activeWorkerPromise: Promise<any> | null = null;
let activeWorkerLang = '';
let ocrQueue: Promise<unknown> = Promise.resolve();

async function getOrCreateWorker(langs: string): Promise<any> {
  if (activeWorkerPromise && activeWorkerLang === langs) {
    return activeWorkerPromise;
  }
  if (activeWorkerPromise) {
    try {
      const old = await activeWorkerPromise;
      await old?.terminate?.();
    } catch {
      // ignore teardown errors
    }
    activeWorkerPromise = null;
  }
  activeWorkerLang = langs;
  activeWorkerPromise = (async () => {
    const mod = await import('tesseract.js');
    const createWorkerFn = mod.createWorker || (mod as any).default?.createWorker;
    if (typeof createWorkerFn !== 'function') {
      throw new Error('tesseract.js createWorker unavailable');
    }
    return await createWorkerFn(langs);
  })();
  try {
    return await activeWorkerPromise;
  } catch (err) {
    activeWorkerPromise = null;
    activeWorkerLang = '';
    throw err;
  }
}

async function resolveInputDimensions(
  source: HTMLCanvasElement | string,
): Promise<{ image: HTMLCanvasElement | string; width: number; height: number }> {
  if (typeof source !== 'string') {
    const w = Math.max(1, source.width);
    const h = Math.max(1, source.height);
    const longest = Math.max(w, h);
    if (longest <= 1400) {
      return { image: source, width: w, height: h };
    }
    const scale = 1400 / longest;
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(1, Math.round(w * scale));
    tmp.height = Math.max(1, Math.round(h * scale));
    const ctx = tmp.getContext('2d', { alpha: false });
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, tmp.width, tmp.height);
      ctx.drawImage(source, 0, 0, tmp.width, tmp.height);
      return { image: tmp, width: tmp.width, height: tmp.height };
    }
    return { image: source, width: w, height: h };
  }

  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        image: source,
        width: Math.max(1, img.naturalWidth || img.width || 1000),
        height: Math.max(1, img.naturalHeight || img.height || 1400),
      });
    };
    img.onerror = () => resolve({ image: source, width: 1000, height: 1400 });
    img.src = source;
  });
}

function hasCjkChar(str: string): boolean {
  return /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/.test(str);
}

/**
 * Serialized browser-side OCR using tesseract.js.
 * Produces clean plain text plus percentage bounding boxes for every clickable word/CJK character.
 */
export async function runClientOcrFallback(
  source: HTMLCanvasElement | string,
  language?: string,
  opts?: { signal?: AbortSignal },
): Promise<ClientOcrResult> {
  if (opts?.signal?.aborted) {
    return { text: '', words: [] };
  }

  const runJob = async (): Promise<ClientOcrResult> => {
    if (opts?.signal?.aborted) return { text: '', words: [] };
    const langs = mapLanguageToTesseract(language);
    const { image, width, height } = await resolveInputDimensions(source);
    try {
      const worker = await getOrCreateWorker(langs);
      if (opts?.signal?.aborted) return { text: '', words: [] };
      const res = await worker.recognize(image, {}, { text: true, blocks: true });
      const data = res?.data;
      const text = typeof data?.text === 'string' ? data.text.trim() : '';
      const words: OcrWordBox[] = [];

      const clampPct = (v: number) => Math.max(0, Math.min(100, Number(v.toFixed(3))));
      const pushBox = (tok: string, bbox?: { x0: number; y0: number; x1: number; y1: number }) => {
        const cleaned = tok.trim();
        if (!cleaned || !bbox) return;
        const wPx = Math.max(2, bbox.x1 - bbox.x0);
        const hPx = Math.max(2, bbox.y1 - bbox.y0);
        words.push({
          text: cleaned,
          leftPct: clampPct((bbox.x0 / width) * 100),
          topPct: clampPct((bbox.y0 / height) * 100),
          widthPct: clampPct((wPx / width) * 100),
          heightPct: clampPct((hPx / height) * 100),
        });
      };

      const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
      for (const block of blocks) {
        const paragraphs = Array.isArray(block?.paragraphs) ? block.paragraphs : [];
        for (const para of paragraphs) {
          const lines = Array.isArray(para?.lines) ? para.lines : [];
          for (const line of lines) {
            const lineWords = Array.isArray(line?.words) ? line.words : [];
            for (const w of lineWords) {
              const raw = String(w?.text || '').trim();
              if (!raw) continue;
              // Split long CJK chunks into individual clickable character boxes when symbol bboxes exist
              if (hasCjkChar(raw) && Array.isArray(w?.symbols) && w.symbols.length > 1) {
                for (const sym of w.symbols) {
                  const sTxt = String(sym?.text || '').trim();
                  if (sTxt && !/^[\s,.;:!?'"()[\]{}]+$/.test(sTxt)) {
                    pushBox(sTxt, sym.bbox);
                  }
                }
              } else {
                pushBox(raw, w.bbox);
              }
            }
          }
        }
      }

      return { text, words };
    } finally {
      // Clean temporary downscaled canvas if one was allocated
      if (typeof source !== 'string' && image !== source && image instanceof HTMLCanvasElement) {
        image.width = 0;
        image.height = 0;
      }
    }
  };

  const chained = ocrQueue.then(runJob, runJob);
  ocrQueue = chained.catch(() => undefined);
  return await chained;
}

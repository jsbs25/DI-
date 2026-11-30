import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { pathToFileURL } from 'url';

const execFileAsync = promisify(execFile);

const PDF_PAGE_CACHE_DIR = path.resolve(
  process.env.EARTH_ONE_DATA_DIR || path.join(process.cwd(), 'server_data'),
  'pdf-page-cache'
);
const PDF_PAGE_CACHE_MAX_BOOKS = 30;

export interface ServerRenderedPageImage {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png';
  dataUrl: string;
}

// ---------- Lightweight CRC32 + Pure-Node PNG Encoder (zero native deps) ----------
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, payload: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length, 0);
  const body = Buffer.concat([typeBuf, payload]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodeGrayscalePng(pixels: Uint8Array, width: number, height: number): Buffer {
  const stride = width + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOut = y * stride;
    raw[rowOut] = 0; // filter None
    const rowIn = y * width;
    raw.set(pixels.subarray(rowIn, rowIn + width), rowOut + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type: grayscale
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeRgbPng(pixels: Uint8Array, width: number, height: number): Buffer {
  const rowBytes = width * 3;
  const stride = rowBytes + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOut = y * stride;
    raw[rowOut] = 0; // filter None
    const rowIn = y * rowBytes;
    raw.set(pixels.subarray(rowIn, rowIn + rowBytes), rowOut + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function rotatePixels(
  src: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3,
  rotation: number
): { pixels: Uint8Array; width: number; height: number } {
  const deg = ((rotation % 360) + 360) % 360;
  if (deg === 0) return { pixels: src, width, height };
  const dstW = deg === 90 || deg === 270 ? height : width;
  const dstH = deg === 90 || deg === 270 ? width : height;
  const dst = new Uint8Array(dstW * dstH * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx = x;
      let dy = y;
      if (deg === 90) {
        dx = height - 1 - y;
        dy = x;
      } else if (deg === 180) {
        dx = width - 1 - x;
        dy = height - 1 - y;
      } else if (deg === 270) {
        dx = y;
        dy = width - 1 - x;
      }
      const sOff = (y * width + x) * channels;
      const dOff = (dy * dstW + dx) * channels;
      for (let c = 0; c < channels; c += 1) {
        dst[dOff + c] = src[sOff + c];
      }
    }
  }
  return { pixels: dst, width: dstW, height: dstH };
}

// ---------- Disk Cache Helpers ----------
function computePdfKey(pdfFilePath: string): string {
  try {
    const stat = fs.statSync(pdfFilePath);
    return crypto
      .createHash('sha1')
      .update(`${path.basename(pdfFilePath)}:${stat.size}:${Math.floor(stat.mtimeMs)}`)
      .digest('hex')
      .slice(0, 20);
  } catch {
    return crypto.createHash('sha1').update(pdfFilePath).digest('hex').slice(0, 20);
  }
}

function readCachedPageImage(bookKey: string, pageNumber: number): ServerRenderedPageImage | null {
  for (const [ext, mimeType] of [
    ['jpg', 'image/jpeg'],
    ['png', 'image/png'],
  ] as const) {
    const p = path.join(PDF_PAGE_CACHE_DIR, bookKey, `p${pageNumber}.${ext}`);
    try {
      if (fs.existsSync(p)) {
        const buffer = fs.readFileSync(p);
        if (buffer.length >= 256) {
          return {
            buffer,
            mimeType,
            dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
          };
        }
      }
    } catch {}
  }
  return null;
}

function writeCachedPageImage(bookKey: string, pageNumber: number, img: ServerRenderedPageImage): void {
  try {
    const ext = img.mimeType === 'image/jpeg' ? 'jpg' : 'png';
    const dir = path.join(PDF_PAGE_CACHE_DIR, bookKey);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `p${pageNumber}.${ext}`);
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, img.buffer);
    fs.renameSync(tmp, target);

    const entries = fs
      .readdirSync(PDF_PAGE_CACHE_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => ({ name: e.name, mtime: fs.statSync(path.join(PDF_PAGE_CACHE_DIR, e.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const extra of entries.slice(PDF_PAGE_CACHE_MAX_BOOKS)) {
      fs.rmSync(path.join(PDF_PAGE_CACHE_DIR, extra.name), { recursive: true, force: true });
    }
  } catch {
    // Disk cache is best-effort
  }
}

// ---------- Tier 1: Native CLI Renderers (pdftoppm / Ghostscript) ----------
let detectedRenderer: 'pdftoppm' | 'gs' | 'none' | null = null;

async function detectCliRenderer(): Promise<'pdftoppm' | 'gs' | 'none'> {
  if (detectedRenderer !== null) return detectedRenderer;
  for (const bin of ['pdftoppm', 'gs'] as const) {
    try {
      await execFileAsync(bin, [bin === 'gs' ? '--version' : '-v'], { timeout: 2500 });
      detectedRenderer = bin;
      return bin;
    } catch {}
  }
  detectedRenderer = 'none';
  return 'none';
}

async function renderViaCli(
  pdfFilePath: string,
  pageNumber: number,
  maxEdge: number
): Promise<ServerRenderedPageImage | null> {
  const bin = await detectCliRenderer();
  if (bin === 'none') return null;

  const tmpBase = path.join(
    PDF_PAGE_CACHE_DIR,
    `_tmp_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  );
  fs.mkdirSync(PDF_PAGE_CACHE_DIR, { recursive: true });

  try {
    if (bin === 'pdftoppm') {
      await execFileAsync(
        'pdftoppm',
        [
          '-jpeg',
          '-jpegopt',
          'quality=78',
          '-scale-to',
          String(maxEdge),
          '-f',
          String(pageNumber),
          '-l',
          String(pageNumber),
          '-singlefile',
          pdfFilePath,
          tmpBase,
        ],
        { timeout: 14_000 }
      );
      const outPath = `${tmpBase}.jpg`;
      if (fs.existsSync(outPath)) {
        const buffer = fs.readFileSync(outPath);
        try {
          fs.unlinkSync(outPath);
        } catch {}
        if (buffer.length >= 256) {
          return {
            buffer,
            mimeType: 'image/jpeg',
            dataUrl: `data:image/jpeg;base64,${buffer.toString('base64')}`,
          };
        }
      }
      return null;
    }

    // Ghostscript
    const outPath = `${tmpBase}.jpg`;
    await execFileAsync(
      'gs',
      [
        '-q',
        '-dSAFER',
        '-dNOPAUSE',
        '-dBATCH',
        '-sDEVICE=jpeg',
        '-dJPEGQ=78',
        '-r120',
        `-dFirstPage=${pageNumber}`,
        `-dLastPage=${pageNumber}`,
        `-sOutputFile=${outPath}`,
        pdfFilePath,
      ],
      { timeout: 16_000 }
    );
    if (fs.existsSync(outPath)) {
      const buffer = fs.readFileSync(outPath);
      try {
        fs.unlinkSync(outPath);
      } catch {}
      if (buffer.length >= 256) {
        return {
          buffer,
          mimeType: 'image/jpeg',
          dataUrl: `data:image/jpeg;base64,${buffer.toString('base64')}`,
        };
      }
    }
    return null;
  } catch {
    try {
      if (fs.existsSync(`${tmpBase}.jpg`)) fs.unlinkSync(`${tmpBase}.jpg`);
    } catch {}
    return null;
  }
}

// ---------- Tier 2: Pure-Node pdfjs-dist Scanned Image Extractor (Zero Native Deps!) ----------
interface CachedNodePdfDoc {
  task: any;
  doc: any;
  timer: NodeJS.Timeout;
}

const openNodeDocs = new Map<string, CachedNodePdfDoc>();
const MAX_OPEN_NODE_DOCS = 3;

async function getCachedNodePdfDoc(pdfFilePath: string): Promise<{ pdfjs: any; doc: any }> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const existing = openNodeDocs.get(pdfFilePath);
  if (existing) {
    clearTimeout(existing.timer);
    existing.timer = setTimeout(() => {
      openNodeDocs.delete(pdfFilePath);
      void existing.task?.destroy?.().catch(() => {});
    }, 90_000);
    return { pdfjs, doc: existing.doc };
  }

  while (openNodeDocs.size >= MAX_OPEN_NODE_DOCS) {
    const oldestKey = openNodeDocs.keys().next().value;
    if (!oldestKey) break;
    const evicted = openNodeDocs.get(oldestKey);
    openNodeDocs.delete(oldestKey);
    if (evicted) {
      clearTimeout(evicted.timer);
      void evicted.task?.destroy?.().catch(() => {});
    }
  }

  const pdfjsRoot = path.resolve(process.cwd(), 'node_modules/pdfjs-dist');
  const data = new Uint8Array(fs.readFileSync(pdfFilePath));
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${pathToFileURL(path.join(pdfjsRoot, 'cmaps')).href}/`,
    cMapPacked: true,
    standardFontDataUrl: `${pathToFileURL(path.join(pdfjsRoot, 'standard_fonts')).href}/`,
    wasmUrl: `${pathToFileURL(path.join(pdfjsRoot, 'wasm')).href}/`,
    iccUrl: `${pathToFileURL(path.join(pdfjsRoot, 'iccs')).href}/`,
    useWasm: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  const timer = setTimeout(() => {
    openNodeDocs.delete(pdfFilePath);
    void task?.destroy?.().catch(() => {});
  }, 90_000);
  openNodeDocs.set(pdfFilePath, { task, doc, timer });
  return { pdfjs, doc };
}

async function extractScannedImagePureNode(
  pdfFilePath: string,
  pageNumber: number,
  maxEdge: number
): Promise<ServerRenderedPageImage | null> {
  try {
    const { pdfjs, doc } = await getCachedNodePdfDoc(pdfFilePath);
    if (pageNumber < 1 || pageNumber > doc.numPages) return null;

    const page = await doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const ops = await page.getOperatorList();

    // Find all painted image XObjects on this page and select the largest (dominant page scan)
    const imageCandidates: string[] = [];
    for (let i = 0; i < ops.fnArray.length; i += 1) {
      const fn = ops.fnArray[i];
      if (
        fn === pdfjs.OPS.paintImageXObject ||
        fn === pdfjs.OPS.paintImageMaskXObject ||
        fn === pdfjs.OPS.paintImageXObjectRepeat
      ) {
        const name = ops.argsArray[i]?.[0];
        if (typeof name === 'string' && !imageCandidates.includes(name)) {
          imageCandidates.push(name);
        }
      }
    }

    let bestObj: any = null;
    let bestArea = 0;
    for (const name of imageCandidates) {
      const obj = await new Promise<any>((resolve) => {
        const timeout = setTimeout(() => resolve(null), 8000);
        try {
          page.objs.get(name, (val: any) => {
            clearTimeout(timeout);
            resolve(val);
          });
        } catch {
          clearTimeout(timeout);
          resolve(null);
        }
      });
      if (obj && obj.width >= 32 && obj.height >= 32 && obj.data && obj.data.length > 0) {
        const area = obj.width * obj.height;
        if (area > bestArea) {
          bestArea = area;
          bestObj = obj;
        }
      }
    }

    if (!bestObj) return null;

    const srcW = Number(bestObj.width);
    const srcH = Number(bestObj.height);
    const kind = Number(bestObj.kind || 1);
    const srcData: Uint8Array = bestObj.data;
    const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    const rotation = Number(vp.rotation || 0);

    if (kind === 1) {
      // GRAYSCALE_1BPP (JBIG2 / CCITT scanned books — most Noor-Book / Archive.org Arabic books!)
      const rowStride = (srcW + 7) >> 3;
      const gray = new Uint8Array(dstW * dstH);
      for (let y = 0; y < dstH; y += 1) {
        const sy0 = Math.floor((y * srcH) / dstH);
        const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * srcH) / dstH));
        for (let x = 0; x < dstW; x += 1) {
          const sx0 = Math.floor((x * srcW) / dstW);
          const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * srcW) / dstW));
          let sum = 0;
          let cnt = 0;
          for (let sy = sy0; sy < sy1; sy += 1) {
            const rOff = sy * rowStride;
            for (let sx = sx0; sx < sx1; sx += 1) {
              const byte = srcData[rOff + (sx >> 3)] ?? 255;
              const bit = (byte >> (7 - (sx & 7))) & 1;
              sum += bit ? 255 : 0;
              cnt += 1;
            }
          }
          gray[y * dstW + x] = cnt > 0 ? Math.round(sum / cnt) : 255;
        }
      }
      const rotated = rotatePixels(gray, dstW, dstH, 1, rotation);
      const png = encodeGrayscalePng(rotated.pixels, rotated.width, rotated.height);
      return {
        buffer: png,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      };
    }

    if (kind === 2 || kind === 3) {
      // RGB_24BPP (2) or RGBA_32BPP (3)
      const bpp = kind === 3 ? 4 : 3;
      const rgb = new Uint8Array(dstW * dstH * 3);
      for (let y = 0; y < dstH; y += 1) {
        const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / dstH));
        for (let x = 0; x < dstW; x += 1) {
          const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / dstW));
          const sOff = (sy * srcW + sx) * bpp;
          const dOff = (y * dstW + x) * 3;
          rgb[dOff] = srcData[sOff] ?? 255;
          rgb[dOff + 1] = srcData[sOff + 1] ?? 255;
          rgb[dOff + 2] = srcData[sOff + 2] ?? 255;
        }
      }
      const rotated = rotatePixels(rgb, dstW, dstH, 3, rotation);
      const png = encodeRgbPng(rotated.pixels, rotated.width, rotated.height);
      return {
        buffer: png,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
      };
    }

    return null;
  } catch (err) {
    console.warn('[ServerPdfPageRenderer] Pure-Node extraction failed:', (err as any)?.message || err);
    return null;
  }
}

// Deduplicate concurrent renders for the same PDF page
const inFlightRenders = new Map<string, Promise<ServerRenderedPageImage | null>>();

/**
 * Render any page of a server-side PDF file into a crisp, compact JPEG/PNG buffer + data URL.
 * Uses disk cache -> pdftoppm / Ghostscript -> pure-Node pdfjs-dist scanned image extractor.
 */
export async function renderServerPdfPageImage(
  pdfFilePath: string,
  pageNumber: number,
  opts?: { maxEdge?: number }
): Promise<ServerRenderedPageImage | null> {
  const safePage = Math.max(1, Math.floor(Number(pageNumber) || 1));
  if (!pdfFilePath || !fs.existsSync(pdfFilePath)) return null;

  const bookKey = computePdfKey(pdfFilePath);
  const cached = readCachedPageImage(bookKey, safePage);
  if (cached) return cached;

  const flightKey = `${bookKey}:${safePage}`;
  const existingFlight = inFlightRenders.get(flightKey);
  if (existingFlight) return existingFlight;

  const maxEdge = Math.max(640, Math.min(1400, opts?.maxEdge ?? 1100));
  const task = (async () => {
    try {
      const cliImg = await renderViaCli(pdfFilePath, safePage, maxEdge);
      if (cliImg) {
        writeCachedPageImage(bookKey, safePage, cliImg);
        return cliImg;
      }
      const pureNodeImg = await extractScannedImagePureNode(pdfFilePath, safePage, maxEdge);
      if (pureNodeImg) {
        writeCachedPageImage(bookKey, safePage, pureNodeImg);
        return pureNodeImg;
      }
      return null;
    } finally {
      inFlightRenders.delete(flightKey);
    }
  })();

  inFlightRenders.set(flightKey, task);
  return task;
}

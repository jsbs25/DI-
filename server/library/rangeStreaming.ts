import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Request, Response } from 'express';

export interface StreamRangeOptions {
  contentType: string;
  disposition?: string;
  cacheControl?: string;
  corsOrigin?: string;
}

export interface RemoteStreamCacheOptions extends StreamRangeOptions {
  cacheKey: string;
  cacheSubdir?: 'pdf' | 'epub';
  maxBytes: number;
  magicPrefix?: Buffer;
  fetchUpstream: (rangeHeader?: string) => Promise<globalThis.Response>;
}

const STREAM_CACHE_ROOT = path.resolve(process.cwd(), 'data', 'stream-cache');
const ACTIVE_CACHE_WARMS = new Map<string, Promise<string | null>>();

function ensureCacheDir(subdir: 'pdf' | 'epub'): string {
  const dir = path.join(STREAM_CACHE_ROOT, subdir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getCacheFilePath(cacheKey: string, subdir: 'pdf' | 'epub'): string {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex');
  return path.join(ensureCacheDir(subdir), `${hash}.${subdir}`);
}

export function applyRangeCorsAndSecurityHeaders(
  res: Response,
  opts: StreamRangeOptions
): void {
  res.setHeader('Content-Type', opts.contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Cache-Control',
    opts.cacheControl || 'private, max-age=3600, stale-while-revalidate=86400'
  );
  res.setHeader('Access-Control-Allow-Origin', opts.corsOrigin || '*');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Range, Content-Length, ETag'
  );
  if (opts.disposition) {
    res.setHeader('Content-Disposition', opts.disposition);
  }
}

export function parseByteRangeHeader(
  rangeHeader: string | undefined,
  totalSize: number
): { start: number; end: number } | 'invalid' | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return 'invalid';
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';

  let start: number;
  let end: number;
  if (!rawStart) {
    const suffixLen = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'invalid';
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd ? Number.parseInt(rawEnd, 10) : totalSize - 1;
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalSize ||
    end < start
  ) {
    return 'invalid';
  }
  end = Math.min(totalSize - 1, end);
  return { start, end };
}

/**
 * Zero-buffering local disk HTTP 206 Partial Content / ETag / HEAD streamer.
 */
export function streamLocalFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  opts: StreamRangeOptions
): void {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const etag = `"${totalSize.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  applyRangeCorsAndSecurityHeaders(res, opts);
  res.setHeader('ETag', etag);

  const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : '';
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.status(304).end();
    return;
  }

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(totalSize));
    res.status(200).end();
    return;
  }

  const parsedRange = parseByteRangeHeader(
    typeof req.headers.range === 'string' ? req.headers.range : undefined,
    totalSize
  );

  if (parsedRange === 'invalid') {
    res.status(416);
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.end();
    return;
  }

  if (parsedRange) {
    const { start, end } = parsedRange;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 128 * 1024 });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  const stream = fs.createReadStream(filePath, { highWaterMark: 128 * 1024 });
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}

/**
 * Serves an arbitrary Buffer with full HTTP 206 Range / HEAD / ETag semantics.
 */
export function sendBufferWithRange(
  req: Request,
  res: Response,
  buf: Buffer,
  opts: StreamRangeOptions
): void {
  const totalSize = buf.byteLength;
  const digest = crypto.createHash('sha1').update(buf.subarray(0, Math.min(totalSize, 4096))).digest('hex').slice(0, 12);
  const etag = `"${totalSize.toString(16)}-${digest}"`;

  applyRangeCorsAndSecurityHeaders(res, opts);
  res.setHeader('ETag', etag);

  const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : '';
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.status(304).end();
    return;
  }

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(totalSize));
    res.status(200).end();
    return;
  }

  const parsedRange = parseByteRangeHeader(
    typeof req.headers.range === 'string' ? req.headers.range : undefined,
    totalSize
  );
  if (parsedRange === 'invalid') {
    res.status(416);
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.end();
    return;
  }
  if (parsedRange) {
    const { start, end } = parsedRange;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    res.send(buf.subarray(start, end + 1));
    return;
  }
  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  res.send(buf);
}

async function warmDiskCacheFromUpstream(opts: RemoteStreamCacheOptions): Promise<string | null> {
  const subdir = opts.cacheSubdir || 'pdf';
  const targetPath = getCacheFilePath(opts.cacheKey, subdir);
  if (fs.existsSync(targetPath)) return targetPath;

  const existing = ACTIVE_CACHE_WARMS.get(targetPath);
  if (existing) return existing;

  const task = (async () => {
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      const upstream = await opts.fetchUpstream();
      if (!upstream.ok || !upstream.body) return null;
      const declared = upstream.headers.get('content-length');
      if (declared && /^\d+$/.test(declared) && Number(declared) > opts.maxBytes) {
        try { await upstream.body.cancel(); } catch {}
        return null;
      }

      const reader = upstream.body.getReader();
      const ws = fs.createWriteStream(tmpPath);
      let total = 0;
      let magicPrefix = Buffer.alloc(0);

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          total += chunk.byteLength;
          if (total > opts.maxBytes) {
            throw new Error('Archive exceeds maxBytes');
          }
          if (opts.magicPrefix && magicPrefix.length < opts.magicPrefix.length) {
            const need = opts.magicPrefix.length - magicPrefix.length;
            magicPrefix = Buffer.concat([magicPrefix, chunk.subarray(0, need)]);
            if (magicPrefix.length === opts.magicPrefix.length && !magicPrefix.equals(opts.magicPrefix)) {
              throw new Error('Archive failed magic header verification');
            }
          }
          if (!ws.write(chunk)) {
            await new Promise<void>((resolve, reject) => {
              ws.once('drain', resolve);
              ws.once('error', reject);
            });
          }
        }
        if (opts.magicPrefix && (!magicPrefix.length || !magicPrefix.equals(opts.magicPrefix))) {
          throw new Error('Missing expected magic header');
        }
        await new Promise<void>((resolve, reject) => {
          ws.end(() => resolve());
          ws.on('error', reject);
        });
        fs.renameSync(tmpPath, targetPath);
        return targetPath;
      } catch {
        try { await reader.cancel(); } catch {}
        try { ws.destroy(); } catch {}
        try { fs.rmSync(tmpPath, { force: true }); } catch {}
        return null;
      }
    } catch {
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
      return null;
    } finally {
      ACTIVE_CACHE_WARMS.delete(targetPath);
    }
  })();

  ACTIVE_CACHE_WARMS.set(targetPath, task);
  return task;
}

/**
 * Hybrid streaming remote proxy:
 * 1. Disk SSD cache hit -> instant HTTP 206 Range streaming (zero RAM bloat).
 * 2. Cold remote Range request -> zero-delay upstream 206 passthrough + async disk cache warm.
 * 3. Cold remote full request -> real-time chunked pipe to client while writing SSD cache atomically.
 */
export async function streamRemoteWithCacheAndRange(
  req: Request,
  res: Response,
  opts: RemoteStreamCacheOptions
): Promise<void> {
  const subdir = opts.cacheSubdir || 'pdf';
  const cachePath = getCacheFilePath(opts.cacheKey, subdir);

  if (fs.existsSync(cachePath)) {
    streamLocalFileWithRange(req, res, cachePath, opts);
    return;
  }

  const incomingRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';

  if (incomingRange) {
    try {
      const rangedUpstream = await opts.fetchUpstream(incomingRange);
      if (rangedUpstream.status === 206 && rangedUpstream.body) {
        applyRangeCorsAndSecurityHeaders(res, opts);
        const contentRange = rangedUpstream.headers.get('content-range');
        const contentLength = rangedUpstream.headers.get('content-length');
        if (contentRange) res.setHeader('Content-Range', contentRange);
        if (contentLength) res.setHeader('Content-Length', contentLength);
        res.status(206);
        const nodeStream = Readable.fromWeb(rangedUpstream.body as any);
        nodeStream.on('error', () => res.destroy());
        nodeStream.pipe(res);
        // Background warm the whole file onto local SSD so subsequent pages/ranges are instantaneous
        void warmDiskCacheFromUpstream(opts);
        return;
      }
      // Upstream ignored Range or returned 200: fall back to warming disk cache then slicing cleanly
      try { await rangedUpstream.body?.cancel(); } catch {}
    } catch {
      // Fall through to full stream warm below
    }
  }

  // Wait for / drive streamed disk write so Range or HEAD can be served cleanly without full-RAM Buffer.concat
  const warmTask = ACTIVE_CACHE_WARMS.get(cachePath);
  if (warmTask) {
    const cached = await warmTask;
    if (cached && fs.existsSync(cached)) {
      streamLocalFileWithRange(req, res, cached, opts);
      return;
    }
  }

  const upstream = await opts.fetchUpstream();
  if (!upstream.ok || !upstream.body) {
    res.status(502).json({ success: false, error: `Upstream ${upstream.status}` });
    return;
  }
  const declared = upstream.headers.get('content-length');
  if (declared && /^\d+$/.test(declared) && Number(declared) > opts.maxBytes) {
    try { await upstream.body.cancel(); } catch {}
    res.status(413).json({ success: false, code: 'EPUB_TOO_LARGE', error: `File exceeds ${opts.maxBytes} bytes limit` });
    return;
  }

  if (req.method === 'HEAD') {
    try { await upstream.body.cancel(); } catch {}
    applyRangeCorsAndSecurityHeaders(res, opts);
    if (declared) res.setHeader('Content-Length', declared);
    res.status(200).end();
    return;
  }

  // If client explicitly asked for a byte Range and upstream didn't support 206, cache to temp disk then serve Range
  if (incomingRange) {
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    const reader = upstream.body.getReader();
    const ws = fs.createWriteStream(tmpPath);
    let total = 0;
    let prefix = Buffer.alloc(0);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.byteLength;
        if (total > opts.maxBytes) throw new Error('EPUB_TOO_LARGE');
        if (opts.magicPrefix && prefix.length < opts.magicPrefix.length) {
          prefix = Buffer.concat([prefix, chunk.subarray(0, opts.magicPrefix.length - prefix.length)]);
          if (prefix.length === opts.magicPrefix.length && !prefix.equals(opts.magicPrefix)) {
            throw new Error('INVALID_MAGIC');
          }
        }
        if (!ws.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            ws.once('drain', resolve);
            ws.once('error', reject);
          });
        }
      }
      if (opts.magicPrefix && !prefix.equals(opts.magicPrefix)) throw new Error('INVALID_MAGIC');
      await new Promise<void>((resolve, reject) => {
        ws.end(() => resolve());
        ws.on('error', reject);
      });
      fs.renameSync(tmpPath, cachePath);
      streamLocalFileWithRange(req, res, cachePath, opts);
      return;
    } catch (err: any) {
      try { await reader.cancel(); } catch {}
      try { ws.destroy(); } catch {}
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
      const status = err?.message === 'EPUB_TOO_LARGE' ? 413 : 502;
      if (!res.headersSent) res.status(status).json({ success: false, error: err?.message || 'Proxy stream failed' });
      return;
    }
  }

  // Standard GET without Range: stream directly to client AND tee to SSD cache atomically!
  applyRangeCorsAndSecurityHeaders(res, opts);
  if (declared) res.setHeader('Content-Length', declared);
  res.status(200);

  const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
  const reader = upstream.body.getReader();
  const ws = fs.createWriteStream(tmpPath);
  let total = 0;
  let prefix = Buffer.alloc(0);
  let aborted = false;
  req.on('close', () => {
    if (!res.writableEnded) aborted = true;
  });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.byteLength;
      if (total > opts.maxBytes) {
        aborted = true;
        break;
      }
      if (opts.magicPrefix && prefix.length < opts.magicPrefix.length) {
        prefix = Buffer.concat([prefix, chunk.subarray(0, opts.magicPrefix.length - prefix.length)]);
        if (prefix.length === opts.magicPrefix.length && !prefix.equals(opts.magicPrefix)) {
          aborted = true;
          if (!res.headersSent) res.status(502).json({ success: false, error: 'Invalid archive signature' });
          else res.destroy();
          break;
        }
      }
      if (!res.writableEnded && !res.destroyed) {
        res.write(chunk);
      }
      ws.write(chunk);
    }

    if (!aborted && (!opts.magicPrefix || prefix.equals(opts.magicPrefix))) {
      await new Promise<void>((resolve) => ws.end(() => resolve()));
      fs.renameSync(tmpPath, cachePath);
      if (!res.writableEnded && !res.destroyed) res.end();
    } else {
      try { ws.destroy(); } catch {}
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
      if (!res.writableEnded && !res.destroyed) res.destroy();
    }
  } catch {
    try { await reader.cancel(); } catch {}
    try { ws.destroy(); } catch {}
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    if (!res.writableEnded && !res.destroyed) res.destroy();
  }
}

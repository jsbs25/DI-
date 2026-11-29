import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

/**
 * Shared server-side URL & filesystem safety primitives:
 * - Blocks loopback, private, link-local, metadata, and reserved IPv4/IPv6 ranges
 * - Resolves DNS before connecting and re-validates every HTTP redirect hop
 * - Provides HTML escaping and strict path-confinement helpers
 */

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
]);

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && nums[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && nums[2] === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') return true;

  // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1)
  const mappedDotted = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) return isBlockedIpv4(mappedDotted[1]);

  // IPv4-mapped IPv6 in hex form (::ffff:7f00:1)
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4(v4);
  }

  // Unique local addresses (fc00::/7 -> fc.. or fd..)
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
  // Link-local (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
  // Multicast (ff00::/8)
  if (/^ff[0-9a-f]{2}:/.test(ip)) return true;
  // 6to4 / Teredo / NAT64 well-known private prefixes
  if (ip.startsWith('64:ff9b:') || ip.startsWith('2001:db8:') || ip.startsWith('100::')) return true;

  return false;
}

export function isBlockedIpOrHost(hostOrIp: string): boolean {
  const cleaned = String(hostOrIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!cleaned) return true;

  if (BLOCKED_HOSTNAMES.has(cleaned)) return true;
  if (
    cleaned.endsWith('.localhost') ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.internal') ||
    cleaned.endsWith('.home.arpa') ||
    cleaned.endsWith('.lan')
  ) {
    return true;
  }

  const ipType = net.isIP(cleaned);
  if (ipType === 4) return isBlockedIpv4(cleaned);
  if (ipType === 6) return isBlockedIpv6(cleaned);

  // Reject bare integer / octal / hex IP shorthands if any survive URL parsing
  if (/^\d+$/.test(cleaned) || /^0x[0-9a-f]+$/i.test(cleaned)) return true;
  return false;
}

export function parseSafePublicUrlSync(
  rawUrl: unknown,
  opts?: { allowHttp?: boolean; maxLength?: number }
): URL | null {
  const maxLength = opts?.maxLength ?? 4096;
  const allowHttp = opts?.allowHttp !== false;
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) return null;
    if (parsed.username || parsed.password) return null;
    if (isBlockedIpOrHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * DNS 解析缓存（60 秒 TTL，上限 512 条）：小浏览器每个子资源都要过一次安全校验，
 * 无缓存时同一域名几十个资源各查一遍 DNS，白白拖慢首屏。缓存只存解析结果，
 * 每次命中仍逐条过 isBlockedIpOrHost 校验，安全口径不变。
 */
const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX = 512;
const dnsCache = new Map<string, { records: Array<{ address: string; family: number }>; expiresAt: number }>();

async function lookupWithCache(hostname: string): Promise<Array<{ address: string; family: number }>> {
  const now = Date.now();
  const hit = dnsCache.get(hostname);
  if (hit && hit.expiresAt > now) return hit.records;
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (dnsCache.size >= DNS_CACHE_MAX) {
    const oldest = dnsCache.keys().next().value;
    if (oldest !== undefined) dnsCache.delete(oldest);
  }
  dnsCache.set(hostname, { records, expiresAt: now + DNS_CACHE_TTL_MS });
  return records;
}

export async function assertSafePublicUrl(
  rawUrl: unknown,
  opts?: { allowHttp?: boolean; maxLength?: number }
): Promise<URL> {
  const parsed = parseSafePublicUrlSync(rawUrl, opts);
  if (!parsed) {
    throw new Error('Blocked unsafe or non-public URL');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isBlockedIpOrHost(hostname)) {
      throw new Error('Blocked private or internal IP address');
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupWithCache(hostname);
  } catch {
    throw new Error('Unable to resolve target hostname');
  }
  if (!records.length) {
    throw new Error('Target hostname resolved to no addresses');
  }
  for (const rec of records) {
    if (isBlockedIpOrHost(rec.address)) {
      throw new Error('Blocked target resolving to a private or internal network address');
    }
  }
  return parsed;
}

export interface SafeFetchInit extends Omit<RequestInit, 'redirect'> {
  maxRedirects?: number;
  timeoutMs?: number;
  allowHttp?: boolean;
  /** 每一跳（包括重定向跳）拿到响应后回调，供调用方收集 Set-Cookie 等 */
  onResponse?: (response: Response, url: string) => void;
}

export async function safePublicFetch(
  rawUrl: unknown,
  init: SafeFetchInit = {}
): Promise<{ response: Response; finalUrl: string }> {
  const { maxRedirects = 5, timeoutMs = 12000, allowHttp = true, headers: rawHeaders, onResponse, ...restInit } = init;
  let currentUrl = (await assertSafePublicUrl(rawUrl, { allowHttp })).toString();
  let currentMethod = (restInit.method || 'GET').toUpperCase();
  let currentBody = restInit.body;
  let currentHeaders = new Headers(rawHeaders || {});

  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remaining = Math.max(500, deadline - Date.now());
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), remaining);

    const externalSignal = restInit.signal;
    const onExternalAbort = () => ctrl.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new Error('Request aborted');
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        ...restInit,
        method: currentMethod,
        body: currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody,
        headers: currentHeaders,
        redirect: 'manual',
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    if (onResponse) {
      try { onResponse(response, currentUrl); } catch {}
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: currentUrl };
      }
      if (hop === maxRedirects) {
        try { await response.body?.cancel(); } catch {}
        throw new Error('Too many redirects');
      }
      const prevOrigin = new URL(currentUrl).origin;
      let nextCandidate: string;
      try {
        nextCandidate = new URL(location, currentUrl).toString();
      } catch {
        try { await response.body?.cancel(); } catch {}
        throw new Error('Invalid redirect location');
      }
      try { await response.body?.cancel(); } catch {}

      const validatedNext = await assertSafePublicUrl(nextCandidate, { allowHttp });
      if (validatedNext.origin !== prevOrigin) {
        currentHeaders.delete('authorization');
        currentHeaders.delete('cookie');
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
        currentHeaders.delete('content-type');
        currentHeaders.delete('content-length');
      }
      currentUrl = validatedNext.toString();
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Too many redirects');
}

export async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number,
  timeoutMs = 20_000
): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    try { await response.body?.cancel(); } catch {}
    throw new Error('Upstream response exceeds maximum allowed size');
  }
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  // 正文总截止时间：safePublicFetch 的计时只管到响应头，正文涓流/卡住时旧实现无限挂起
  // （小浏览器永久白屏的头号机制，2026-11-29 诊断确认）。到点取消读取并抛错，走上层兜底。
  const deadlineAt = Date.now() + Math.max(1_000, timeoutMs);
  while (true) {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      try { await reader.cancel(); } catch {}
      throw new Error('Upstream response body read timed out');
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Upstream response body read timed out')), remaining);
    });
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await Promise.race([reader.read(), timedOut]);
    } catch (err) {
      try { await reader.cancel(); } catch {}
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const { done, value } = chunk;
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch {}
      throw new Error('Upstream response exceeds maximum allowed size');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}

/** 按 Content-Type / meta 嗅探字符集解码 HTML 字节（GBK 等中文站不乱码） */
export function decodeHtmlBuffer(buf: Buffer, contentTypeHeader: string | null | undefined): string {
  let charset = '';
  const ctMatch = /charset=([^;\s]+)/i.exec(contentTypeHeader || '');
  if (ctMatch) charset = ctMatch[1].replace(/["']/g, '').trim().toLowerCase();
  if (!charset) {
    const head = buf.subarray(0, 2048).toString('latin1');
    const metaMatch =
      /<meta[^>]+charset=["']?([a-z0-9._-]+)/i.exec(head) ||
      /<meta[^>]+content=["'][^"']*charset=([a-z0-9._-]+)/i.exec(head);
    if (metaMatch) charset = metaMatch[1].trim().toLowerCase();
  }
  if (charset === 'gb2312' || charset === 'gb_2312' || charset === 'x-gbk') charset = 'gbk';
  if (charset === 'utf8') charset = 'utf-8';
  if (charset && charset !== 'utf-8') {
    try {
      return new TextDecoder(charset).decode(buf);
    } catch {
      // 未知字符集标签时退回 utf-8
    }
  }
  return buf.toString('utf8');
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveConfinedFilePath(
  baseDir: string,
  rawName: string,
  fallbackName?: string
): { safeName: string; resolvedPath: string } | null {
  const cleaned = String(rawName || '')
    .replace(/[/\\]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/[^\w.\-\u4e00-\u9fa5]/g, '')
    .replace(/^\.+/, '')
    .slice(0, 80);
  const safeName = cleaned || fallbackName || '';
  if (!safeName || safeName === '.' || safeName === '..' || safeName.includes('..')) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedPath = path.resolve(resolvedBase, safeName);
  if (!resolvedPath.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return { safeName, resolvedPath };
}

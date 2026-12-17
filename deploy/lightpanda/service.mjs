#!/usr/bin/env node
/**
 * ONE 受控抓取服务（VPS 侧）— 2026-12-17 用户批准路线。
 *
 * 背景：ONE 主站跑在免费托管机，看不见 VPS 上的 Lightpanda 二进制。
 * 本服务在 VPS 本机监听（默认 127.0.0.1:8796），经 Caddy 在现有域名下
 * 以受控路径反代暴露；只接受带共享密钥的主站调用，用 Lightpanda 抓
 * 公开网页并只返回清洗后 Markdown + 真实来源 URL。
 *
 * 安全边界：
 * - 认证：Authorization: Bearer <ONE_FETCH_SHARED_SECRET>，常数时间比较；
 *   密钥只走环境变量（VPS 上 /root/one-lightpanda-fetch.env，600 权限），
 *   不进仓库、不进日志。密钥缺失/过短时拒绝启动。
 * - SSRF：只 http/https、禁 URL 凭据、禁内网/本地/链路本地/元数据/
 *   保留地址（含 IPv4-mapped IPv6 与整数/十六进制 IP 写法）；DNS 解析
 *   全部记录逐条校验；重定向预检逐跳复检，跳向内网直接拒绝。
 *   Lightpanda 内部子资源另有 systemd IPAddressDeny 私网出站兜底
 *   （见 one-lightpanda-fetch.service）。
 * - 限流：单 IP 30 次/分钟、全站 120 次/分钟；并发默认 2，满了 429
 *   不排队；单页超时默认 8 秒；请求体上限 8KB；返回正文截断。
 * - 日志：只记时间/状态/耗时/目标主机名，不记密钥、不记 URL 路径与
 *   查询串、不记正文。
 *
 * Lightpanda（AGPL-3.0）只作独立外部进程调用，二进制不进仓库。
 */
import http from 'node:http';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PORT = Math.max(1, Math.min(65535, Math.floor(Number(process.env.ONE_FETCH_PORT) || 8796)));
const HOST = String(process.env.ONE_FETCH_HOST || '127.0.0.1').trim();
const SECRET = String(process.env.ONE_FETCH_SHARED_SECRET || '');
const BIN = String(process.env.ONE_LIGHTPANDA_BIN || '/usr/local/bin/lightpanda').trim();
const TIMEOUT_MS = Math.max(1000, Math.min(20000, Math.floor(Number(process.env.ONE_LIGHTPANDA_TIMEOUT_MS) || 8000)));
const CONCURRENCY = Math.max(1, Math.min(8, Math.floor(Number(process.env.ONE_LIGHTPANDA_CONCURRENCY) || 2)));
const RATE_PER_IP = Math.max(1, Math.floor(Number(process.env.ONE_FETCH_RATE_PER_IP) || 30));
const RATE_GLOBAL = Math.max(1, Math.floor(Number(process.env.ONE_FETCH_RATE_GLOBAL) || 120));
const MAX_BODY_BYTES = 8 * 1024;

/* ---------- SSRF 判定（与 server/urlSafety.ts 同口径的独立实现） ---------- */

const BLOCKED_HOSTNAMES = new Set([
  'localhost', 'ip6-localhost', 'ip6-loopback',
  'metadata.google.internal', 'metadata.goog', 'metadata', 'instance-data',
]);

export function isBlockedIpv4(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

export function isBlockedIpv6(rawIp) {
  const ip = String(rawIp).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') return true;
  const mappedDotted = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mappedDotted) return isBlockedIpv4(mappedDotted[1]);
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
  if (/^ff[0-9a-f]{2}:/.test(ip)) return true;
  if (ip.startsWith('64:ff9b:') || ip.startsWith('2001:db8:') || ip.startsWith('100::')) return true;
  return false;
}

export function isBlockedIpOrHost(hostOrIp) {
  const cleaned = String(hostOrIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!cleaned) return true;
  if (BLOCKED_HOSTNAMES.has(cleaned)) return true;
  if (['.localhost', '.local', '.internal', '.home.arpa', '.lan'].some((s) => cleaned.endsWith(s))) return true;
  const ipType = net.isIP(cleaned);
  if (ipType === 4) return isBlockedIpv4(cleaned);
  if (ipType === 6) return isBlockedIpv6(cleaned);
  if (/^\d+$/.test(cleaned) || /^0x[0-9a-f]+$/i.test(cleaned)) return true;
  return false;
}

/** 同步层校验：协议/凭据/主机名。返回 URL 或 null。 */
export function parseFetchUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 4096) return null;
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return null; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isBlockedIpOrHost(parsed.hostname)) return null;
  return parsed;
}

/** DNS 层校验：全部解析记录逐条过私网判定。 */
export async function assertPublicDns(parsed, lookup = (h) => dns.lookup(h, { all: true, verbatim: true })) {
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isBlockedIpOrHost(hostname)) throw new Error('blocked_ip');
    return;
  }
  const records = await lookup(hostname);
  if (!records.length) throw new Error('dns_empty');
  for (const rec of records) {
    if (isBlockedIpOrHost(rec.address)) throw new Error('blocked_dns');
  }
}

/**
 * 重定向预检：逐跳手动跟随并复检（同步+DNS），返回最终 URL。
 * 预检网络层失败（超时/重置/对方拦 HEAD 式请求）时退回已校验的原 URL
 * 交 Lightpanda 真抓——原 URL 的 DNS 已校验；跳向内网被明确检出则抛错拒绝。
 */
export async function resolveRedirects(parsed, fetchImpl = fetch, maxHops = 5) {
  let current = parsed;
  for (let hop = 0; hop <= maxHops; hop++) {
    await assertPublicDns(current);
    let res;
    try {
      res = await fetchImpl(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
        headers: { 'user-agent': 'ONE-Fetch/1.0 (+https://xn--dqry4os3s3gb.com)' },
      });
    } catch {
      return current; // 预检不通不等于目标不安全，交给真抓判定
    }
    try { await res.body?.cancel(); } catch { /* ignore */ }
    if (res.status < 300 || res.status >= 400) return current;
    const location = res.headers.get('location');
    if (!location) return current;
    if (hop === maxHops) throw new Error('too_many_redirects');
    let next;
    try { next = new URL(location, current); } catch { throw new Error('bad_redirect'); }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error('blocked_redirect');
    if (next.username || next.password) throw new Error('blocked_redirect');
    if (isBlockedIpOrHost(next.hostname)) throw new Error('blocked_redirect');
    current = next;
  }
  return current;
}

/* ---------- 认证 / 限流 / 清洗 ---------- */

export function isAuthorized(authHeader, secret) {
  if (!secret || typeof authHeader !== 'string') return false;
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createRateLimiter(limitPerMinute) {
  const buckets = new Map();
  return {
    allow(key, now = Date.now()) {
      const windowStart = Math.floor(now / 60000);
      const id = `${key}:${windowStart}`;
      const count = (buckets.get(id) || 0) + 1;
      buckets.set(id, count);
      if (buckets.size > 4096) {
        for (const k of buckets.keys()) {
          if (!k.endsWith(`:${windowStart}`)) buckets.delete(k);
        }
      }
      return count <= limitPerMinute;
    },
  };
}

export function cleanMarkdown(raw, maxChars = 12000) {
  let text = String(raw || '');
  text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/\[\[(?:ACTION|BROWSER_ACTION)[\s\S]*?\]\]/g, ' ');
  text = text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const heading = text.match(/^#\s+(.+)$/m);
  const title = heading ? heading[1].replace(/[*_`]/g, '').trim().slice(0, 200) : '';
  return { title, markdown: text.slice(0, Math.max(500, maxChars)) };
}

/* ---------- 服务主体 ---------- */

const ipLimiter = createRateLimiter(RATE_PER_IP);
const globalLimiter = createRateLimiter(RATE_GLOBAL);
let activeCount = 0;

function logLine(status, ms, host, code) {
  // 只记主机名，不记路径/查询串/正文/密钥
  console.log(JSON.stringify({ t: new Date().toISOString(), status, ms, host: host || '', code: code || '' }));
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function runLightpanda(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      BIN,
      ['fetch', '--dump', 'markdown', url],
      {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
          HOME: process.env.HOME || '/tmp',
          TMPDIR: process.env.TMPDIR || '/tmp',
          ...(process.env.SSL_CERT_FILE ? { SSL_CERT_FILE: process.env.SSL_CERT_FILE } : {}),
          ...(process.env.SSL_CERT_DIR ? { SSL_CERT_DIR: process.env.SSL_CERT_DIR } : {}),
        },
      },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout || ''))),
    );
  });
}

async function handleFetch(req, res) {
  const started = Date.now();
  let host = '';
  const done = (status, obj, code) => { logLine(status, Date.now() - started, host, code); sendJson(res, status, obj); };

  if (!isAuthorized(req.headers.authorization, SECRET)) {
    return done(401, { ok: false, error: 'unauthorized' }, 'auth');
  }
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const clientIp = xff || req.socket.remoteAddress || 'unknown';
  if (!globalLimiter.allow('global') || !ipLimiter.allow(clientIp)) {
    return done(429, { ok: false, error: 'rate_limited' }, 'rate');
  }

  let rawBody = '';
  for await (const chunk of req) {
    rawBody += chunk;
    if (rawBody.length > MAX_BODY_BYTES) return done(413, { ok: false, error: 'body_too_large' }, 'body');
  }
  let payload;
  try { payload = JSON.parse(rawBody || '{}'); } catch { return done(400, { ok: false, error: 'bad_json' }, 'json'); }

  const parsed = parseFetchUrl(payload.url);
  if (!parsed) return done(400, { ok: false, error: 'blocked_url' }, 'ssrf_sync');
  host = parsed.hostname;
  const maxChars = Math.max(500, Math.min(12000, Math.floor(Number(payload.maxChars) || 6000)));

  let finalUrl;
  try {
    finalUrl = await resolveRedirects(parsed);
  } catch (err) {
    const code = String(err?.message || 'ssrf');
    return done(400, { ok: false, error: code }, code);
  }
  host = finalUrl.hostname;

  if (activeCount >= CONCURRENCY) return done(429, { ok: false, error: 'busy' }, 'concurrency');
  activeCount += 1;
  try {
    const stdout = await runLightpanda(finalUrl.toString(), TIMEOUT_MS);
    const { title, markdown } = cleanMarkdown(stdout, maxChars);
    if (!markdown || /^#\s*Navigation failed\b/m.test(markdown)) {
      return done(502, { ok: false, error: 'fetch_failed' }, 'empty');
    }
    return done(200, {
      ok: true,
      title: title || finalUrl.hostname,
      markdown,
      sourceUrl: finalUrl.toString(),
      finalUrl: finalUrl.toString(),
    }, 'ok');
  } catch {
    return done(502, { ok: false, error: 'fetch_failed' }, 'exec');
  } finally {
    activeCount -= 1;
  }
}

export function createServer() {
  return http.createServer((req, res) => {
    const path = String(req.url || '').split('?')[0];
    if (req.method === 'GET' && path === '/healthz') {
      if (!isAuthorized(req.headers.authorization, SECRET)) return sendJson(res, 401, { ok: false });
      return sendJson(res, 200, { ok: true, service: 'one-lightpanda-fetch' });
    }
    if (req.method === 'POST' && path === '/fetch') {
      handleFetch(req, res).catch(() => { try { sendJson(res, 500, { ok: false, error: 'internal' }); } catch { /* ignore */ } });
      return;
    }
    return sendJson(res, 404, { ok: false, error: 'not_found' });
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (SECRET.length < 32) {
    console.error('ONE_FETCH_SHARED_SECRET 缺失或过短（需 >=32 字符），拒绝启动');
    process.exit(1);
  }
  createServer().listen(PORT, HOST, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: 'one-lightpanda-fetch listening', host: HOST, port: PORT }));
  });
}

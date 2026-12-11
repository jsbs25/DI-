// Boss 实时在线：在线访客 IP 粗定位（国家 / 地区 / 城市级）。
// 免费、免钥匙：ipwho.is 为主，ip-api.com 兜底；与天气模块已在用的两条免费路一致。
// 只做到国家 / 省 / 城市，不做街道、不做 GPS、不向用户弹定位授权。
// 隐私：IP 只用于当时定位，不落库、不写日志、不返回给前端；内存缓存以 IP 的
// SHA-256 摘要为键，不存 IP 原文；定位结果只放内存，随在线会话清掉。

import crypto from 'node:crypto';
import type express from 'express';

export interface PresenceLocation {
  country: string;
  region: string;
  city: string;
  /** 粗粒度展示文案，例如「约旦 · 安曼」「沙特阿拉伯 · 利雅得」「中国 · 北京」。 */
  label: string;
}

const GEO_TTL_MS = 6 * 60 * 60 * 1000;
const GEO_NULL_TTL_MS = 10 * 60 * 1000;
const GEO_CACHE_MAX = 2000;

const cache = new Map<string, { expiresAt: number; loc: PresenceLocation | null }>();
const inFlight = new Map<string, Promise<PresenceLocation | null>>();

function cacheKey(ip: string): string {
  return crypto.createHash('sha256').update(ip).digest('hex');
}

function setBounded(key: string, value: { expiresAt: number; loc: PresenceLocation | null }): void {
  if (cache.size >= GEO_CACHE_MAX) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

function isPrivateOrLocal(ip: string): boolean {
  if (!ip || ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const n = Number(m[1]);
    if (n >= 16 && n <= 31) return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

/**
 * 取真实访客公网 IP：X-Forwarded-For 第一项即原始客户端（Cloudflare 会把真实
 * 客户端 IP 放在链首）；只有链首不可用时才退到 req.ip / socket 地址。
 * 注意与 Express req.ip 的口径不同：trust proxy 1 下 req.ip 取链尾（连到服务
 * 器的出口 IP），那个是 Cloudflare 边缘节点，定位会错到机房所在地，所以
 * 定位必须用链首。返回 null 表示本机 / 内网请求，不定位。
 */
export function extractPublicClientIp(req: express.Request): string | null {
  const fwd = req.headers['x-forwarded-for'];
  const chain = Array.isArray(fwd) ? fwd.join(',') : typeof fwd === 'string' ? fwd : '';
  const candidates = chain
    .split(',')
    .map((s) => s.trim().replace(/^::ffff:/i, ''))
    .filter(Boolean);
  for (const ip of candidates) {
    if (!isPrivateOrLocal(ip)) return ip;
  }
  const fallback = String((req as any).ip || req.socket?.remoteAddress || '')
    .trim()
    .replace(/^::ffff:/i, '');
  if (fallback && !isPrivateOrLocal(fallback)) return fallback;
  return null;
}

function buildLocation(country: string, region: string, city: string): PresenceLocation | null {
  const c = String(country || '').trim();
  if (!c) return null;
  const r = String(region || '').trim();
  const ci = String(city || '').trim();
  const label = [c, ci && ci !== r ? ci : r].filter(Boolean).join(' · ');
  return { country: c, region: r, city: ci, label };
}

async function lookup(ip: string): Promise<PresenceLocation | null> {
  const key = cacheKey(ip);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.loc;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const job = (async (): Promise<PresenceLocation | null> => {
    try {
      const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?lang=zh-CN`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        const d: any = await res.json();
        if (d?.success !== false) {
          const loc = buildLocation(d?.country, d?.region, d?.city);
          if (loc) {
            setBounded(key, { expiresAt: Date.now() + GEO_TTL_MS, loc });
            return loc;
          }
        }
      }
    } catch {
      // fall through to secondary provider
    }
    try {
      const res = await fetch(
        `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city&lang=zh-CN`,
        { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(2500) }
      );
      if (res.ok) {
        const d: any = await res.json();
        if (d?.status === 'success') {
          const loc = buildLocation(d?.country, d?.regionName, d?.city);
          if (loc) {
            setBounded(key, { expiresAt: Date.now() + GEO_TTL_MS, loc });
            return loc;
          }
        }
      }
    } catch {
      // ignore
    }
    // 查不到也短暂缓存，避免同一 IP 反复打免费接口。
    setBounded(key, { expiresAt: Date.now() + GEO_NULL_TTL_MS, loc: null });
    return null;
  })();

  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}

/** 解析一个公网 IP 的粗位置；IP 为空（本机/内网）时返回 null。定位失败返回 null。 */
export function resolvePresenceLocation(ip: string | null): Promise<PresenceLocation | null> {
  if (!ip) return Promise.resolve(null);
  return lookup(ip);
}

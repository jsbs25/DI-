// SSRF 防护（Part IX）：复用仓库既有 urlSafety（私网/localhost/云元数据封锁、
// DNS 解析校验、重定向逐跳校验），在此加爬虫口径：仅 http/https、无凭据、长度上限。
// DNS rebinding 说明：urlSafety 在连接前解析并校验全部 A/AAAA 记录；残余 TOCTOU
// （校验后解析结果被换）靠 60s 解析缓存收窄，无法在 fetch 层完全钉 IP——如实标注。
import { assertSafePublicUrl, isBlockedIpOrHost, parseSafePublicUrlSync } from '../../urlSafety.ts';

export { isBlockedIpOrHost };

export function parseCrawlUrlSync(raw: unknown): URL | null {
  return parseSafePublicUrlSync(raw, { allowHttp: true, maxLength: 2048 });
}

export async function assertCrawlUrlSafe(raw: unknown): Promise<URL> {
  return assertSafePublicUrl(raw, { allowHttp: true, maxLength: 2048 });
}

/** 恶意/非法 URL 快速判定（不发网络）：scheme、凭据、私网字面量、超长 */
export function isObviouslyUnsafeUrl(raw: string): boolean {
  if (!raw || raw.length > 2048) return true;
  return parseCrawlUrlSync(raw) === null;
}

/**
 * ONE 内部服务封锁（M10）：爬虫/probe 绝不访问 ONE 内部服务。
 * - 私网/localhost/云元数据/保留段：urlSafety 已封（isObviouslyUnsafeUrl）。
 * - 内部 API 路径：任何主机上的 /api/internal/、/api/admin/ 一律不抓不探
 *   （防被外部站重定向/链接诱导打内部端点）。
 * - ONE_SEARCH_INTERNAL_HOSTS（逗号分隔主机名）可追加自有内部主机。
 */
const INTERNAL_PATH_RE = /^\/(api\/(internal|admin)\/|internal\/)/i;

export function isInternalServiceUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return true; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  if (INTERNAL_PATH_RE.test(u.pathname)) return true;
  const extra = (process.env.ONE_SEARCH_INTERNAL_HOSTS || '')
    .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (extra.includes(u.hostname.toLowerCase())) return true;
  return false;
}

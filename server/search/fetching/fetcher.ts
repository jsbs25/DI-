// 智能抓取（M2-C）：重定向逐跳校验（urlSafety）、压缩（fetch 自动解压，
// 解压后字节仍受上限钳制=解压炸弹防护）、超时、条件请求、大小上限、
// MIME 校验、字符集解码。绝不带 cookie/凭据，不绕登录/付费墙/CAPTCHA：
// 401/403 如实记失败，不重试绕过。
import { safePublicFetch, readResponseBufferWithLimit, decodeHtmlBuffer } from '../../urlSafety.ts';
import type { OneSearchConfig } from '../config.ts';
import { isInternalServiceUrl } from '../security/ssrf.ts';

export interface FetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  text: string;
  bytes: number;
  etag: string | null;
  lastModified: string | null;
  notModified: boolean;
  durationMs: number;
  error?: string;
  retryable?: boolean;
}

const ALLOWED_MIME = /^(text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml|application\/rss\+xml|application\/atom\+xml|application\/pdf|application\/json|application\/ld\+json)/i;

export async function fetchPage(
  url: string,
  cfg: OneSearchConfig,
  opts: { etag?: string | null; lastModified?: string | null; signal?: AbortSignal; acceptXml?: boolean } = {},
): Promise<FetchResult> {
  const started = Date.now();
  const headers: Record<string, string> = {
    'user-agent': cfg.userAgent,
    accept: opts.acceptXml
      ? 'application/xml,text/xml,text/html;q=0.8,*/*;q=0.5'
      : 'text/html,application/xhtml+xml,text/plain;q=0.8',
    'accept-language': 'ar,zh,en;q=0.8',
  };
  if (opts.etag) headers['if-none-match'] = opts.etag;
  if (opts.lastModified) headers['if-modified-since'] = opts.lastModified;

  // 测试注入：本地测试站走直连 fetch（仍限大小/超时/MIME），生产永不开启
  const doFetch = async (): Promise<{ response: Response; finalUrl: string }> => {
    if (cfg.allowPrivateForTests) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.fetchTimeoutMs);
      const onAbort = () => ctrl.abort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        let current = url;
        for (let hop = 0; hop <= cfg.maxRedirects; hop++) {
          const response = await fetch(current, { headers, redirect: 'manual', signal: ctrl.signal });
          if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
            current = new URL(response.headers.get('location')!, current).toString();
            continue;
          }
          return { response, finalUrl: current };
        }
        throw new Error('Too many redirects');
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      }
    }
    return safePublicFetch(url, {
      headers,
      timeoutMs: cfg.fetchTimeoutMs,
      maxRedirects: cfg.maxRedirects,
      signal: opts.signal,
    });
  };

  try {
    const { response, finalUrl } = await doFetch();
    if (isInternalServiceUrl(finalUrl)) {
      // 重定向落入 ONE 内部服务路径：丢弃响应，绝不读内部端点内容
      try { await response.body?.cancel(); } catch { /* noop */ }
      return {
        ok: false, status: response.status, finalUrl, contentType: '', text: '', bytes: 0,
        etag: null, lastModified: null, notModified: false,
        durationMs: Date.now() - started, error: 'internal_service_blocked', retryable: false,
      };
    }
    const contentType = response.headers.get('content-type') || '';
    const base: FetchResult = {
      ok: false, status: response.status, finalUrl, contentType, text: '', bytes: 0,
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
      notModified: response.status === 304,
      durationMs: Date.now() - started,
    };
    if (response.status === 304) return { ...base, ok: true };
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      // 访问控制/限流：如实失败，不绕过；429 可退避重试，其余不重试
      try { await response.body?.cancel(); } catch { /* noop */ }
      return { ...base, error: `http_${response.status}`, retryable: response.status === 429 };
    }
    if (response.status < 200 || response.status >= 300) {
      try { await response.body?.cancel(); } catch { /* noop */ }
      return { ...base, error: `http_${response.status}`, retryable: response.status >= 500 };
    }
    if (contentType && !ALLOWED_MIME.test(contentType)) {
      try { await response.body?.cancel(); } catch { /* noop */ }
      return { ...base, error: `mime_rejected:${contentType.split(';')[0]}`, retryable: false };
    }
    const buf = await readResponseBufferWithLimit(response, cfg.maxResponseBytes, cfg.fetchTimeoutMs);
    return {
      ...base,
      ok: true,
      bytes: buf.byteLength,
      // PDF 走 latin1 保字节（适配器做字符串扫描）；其余按字符集解码
      text: /application\/pdf/i.test(contentType) ? buf.toString('latin1') : decodeHtmlBuffer(buf, contentType),
      durationMs: Date.now() - started,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const aborted = opts.signal?.aborted || /abort/i.test(msg);
    return {
      ok: false, status: 0, finalUrl: url, contentType: '', text: '', bytes: 0,
      etag: null, lastModified: null, notModified: false,
      durationMs: Date.now() - started,
      error: aborted ? 'aborted' : msg.slice(0, 300),
      retryable: !aborted && !/Blocked|unsafe|private/i.test(msg),
    };
  }
}

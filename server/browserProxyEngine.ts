import { fetchAndExtract } from './webFetcher.ts';

export function isBlockedBrowserFetchHostname(hostname: string): boolean {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  if (/^fe[89ab][0-9a-f]:/i.test(h) || /^f[cd][0-9a-f]{2}:/i.test(h)) return true;
  const mapped = h.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) return isBlockedBrowserFetchHostname(mapped[1]);
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function getSafeBrowserFetchUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isBlockedBrowserFetchHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildIframeBridgeScript(targetUrl: string): string {
  const safeTargetJson = JSON.stringify(targetUrl).replace(/</g, '\\u003c');
  return `<script data-one-browser-bridge="1">
(function(){
  var ORIGIN_URL = ${safeTargetJson};
  function toAbs(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var trimmed = raw.trim();
    if (!trimmed || trimmed.indexOf('#') === 0 || /^javascript:/i.test(trimmed) || /^mailto:/i.test(trimmed) || /^tel:/i.test(trimmed)) return '';
    try { return new URL(trimmed, ORIGIN_URL).toString(); } catch(e) { return ''; }
  }
  function notifyNav(absUrl) {
    if (!absUrl || !/^https?:\\/\\//i.test(absUrl)) return false;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'one-browser-nav', url: absUrl }, '*');
        return true;
      }
    } catch(e) {}
    window.location.href = '/api/browser/proxy?url=' + encodeURIComponent(absUrl);
    return true;
  }
  try {
    window.open = function(u) {
      var abs = toAbs(u);
      if (abs) notifyNav(abs);
      return null;
    };
  } catch(e) {}
  document.addEventListener('click', function(ev) {
    var el = ev.target;
    while (el && el.tagName !== 'A') el = el.parentElement;
    if (!el) return;
    var href = el.getAttribute('href');
    var abs = toAbs(href);
    if (abs) {
      ev.preventDefault();
      ev.stopPropagation();
      notifyNav(abs);
    }
  }, true);
  document.addEventListener('submit', function(ev) {
    var form = ev.target;
    if (!form || !form.getAttribute) return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'get') return;
    var action = form.getAttribute('action') || ORIGIN_URL;
    var abs = toAbs(action);
    if (!abs) return;
    try {
      var u = new URL(abs);
      var fd = new FormData(form);
      fd.forEach(function(v, k) { if (typeof v === 'string') u.searchParams.set(k, v); });
      ev.preventDefault();
      notifyNav(u.toString());
    } catch(e) {}
  }, true);
  function sendLoaded() {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'one-browser-loaded', url: ORIGIN_URL, title: document.title || ORIGIN_URL }, '*');
      }
    } catch(e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sendLoaded);
  } else {
    sendLoaded();
  }
  window.addEventListener('load', sendLoaded);
})();
</script>`;
}

/**
 * Rewrite fetched HTML for smooth iframe rendering inside ONE Browser & AI Center:
 * - Injects `<base href="...">` so relative stylesheets/images/scripts resolve to target host
 * - Strips frame-blocking meta tags (`X-Frame-Options`, `Content-Security-Policy`)
 * - Removes `target="_top"` / `target="_parent"` traps
 * - Injects lightweight postMessage navigation bridge so link clicks stay in-app
 */
export function rewriteHtmlForProxy(rawHtml: string, finalUrl: URL): string {
  const pathDir = finalUrl.pathname.endsWith('/')
    ? finalUrl.pathname
    : finalUrl.pathname.substring(0, finalUrl.pathname.lastIndexOf('/') + 1);
  const baseHref = `${finalUrl.protocol}//${finalUrl.host}${pathDir || '/'}`;
  const baseTag = `<base href="${escapeHtmlAttr(baseHref)}">`;
  const bridge = buildIframeBridgeScript(finalUrl.toString());

  let html = rawHtml
    .replace(/<meta[^>]+http-equiv=["']?X-Frame-Options["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv=["']?Content-Security-Policy["']?[^>]*>/gi, '')
    .replace(/<base[^>]*>/gi, '')
    .replace(/\btarget=["'](_top|_parent)["']/gi, 'target="_self"');

  if (/<head([^>]*)>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}${bridge}`);
  } else if (/<html([^>]*)>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, `<html$1><head>${baseTag}${bridge}</head>`);
  } else {
    html = `<!DOCTYPE html><html><head><meta charset="utf-8">${baseTag}${bridge}</head><body>${html}</body></html>`;
  }

  return html;
}

export async function proxyFetchWebPage(targetUrl: string): Promise<{
  ok: boolean;
  finalUrl: string;
  contentType: string;
  html?: string;
  buffer?: Buffer;
  status: number;
  error?: string;
}> {
  const initialSafe = getSafeBrowserFetchUrl(targetUrl);
  if (!initialSafe) {
    return { ok: false, finalUrl: targetUrl, contentType: 'text/plain', status: 400, error: 'A safe public HTTP(S) URL is required.' };
  }

  const response = await fetch(initialSafe.toString(), {
    redirect: 'follow',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    },
    signal: AbortSignal.timeout(12_000),
  });

  const resolvedSafe = getSafeBrowserFetchUrl(response.url || initialSafe.toString());
  if (!resolvedSafe) {
    return { ok: false, finalUrl: initialSafe.toString(), contentType: 'text/plain', status: 403, error: 'Redirect target blocked by security policy.' };
  }

  const contentType = response.headers.get('content-type') || 'text/html; charset=utf-8';
  if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    const ab = await response.arrayBuffer();
    return {
      ok: true,
      finalUrl: resolvedSafe.toString(),
      contentType,
      buffer: Buffer.from(ab),
      status: response.status,
    };
  }

  const rawHtml = await response.text();
  const rewritten = rewriteHtmlForProxy(rawHtml, resolvedSafe);
  return {
    ok: true,
    finalUrl: resolvedSafe.toString(),
    contentType: 'text/html; charset=utf-8',
    html: rewritten,
    status: response.status,
  };
}

export async function fetchCleanReaderSafe(url: string) {
  const safe = getSafeBrowserFetchUrl(url);
  if (!safe) {
    throw new Error('A safe public HTTP(S) URL is required.');
  }
  return fetchAndExtract(safe.toString());
}

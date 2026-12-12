// ONE WEB 后端（工程规格 M5）：网页版安全浏览评估 + 内嵌探测。
//
// 现状评估（只读核查代码，2026-12-12，未动 VPS 生产）：
// - 仓库已有真浏览器容器路：server/agentBrowser/playwright.ts
//   （开关 ONE_AGENT_BROWSER_PLAYWRIGHT / ONE_AGENT_BROWSER_HEADLESS /
//   ONE_AGENT_BROWSER_CDP_URL，playwright optionalDependency，浏览器池
//   并发与空闲回收在该模块内）。那是 AI 代理浏览面，不是给用户任意
//   网页的浏览服务；把它直接开放成 ONE WEB 会把代理会话/凭据面暴露
//   给任意网页，必须另建隔离会话层后才能评估启用，本路不擅自接通。
// - 网页版 ONE WEB 的安全形态（设计，待前端/原生端落地）：
//   1) 默认 ORIGINAL 原网页；READER 只能用户主动点，绝不自动切阅读模式。
//   2) 会话/cookie 隔离：每个 ONE WEB 会话独立 cookie jar（原生端
//      WKWebView/WebView 的独立 data store / 桌面 Chromium 独立 profile），
//      与 ONE 站点 cookie、AI 代理浏览器池互不共享；会话结束可一键清除。
//   3) 绝不向任意网页暴露 ONE 令牌/私有 API/用户数据：浏览面不注入
//      Authorization、不共享 earth_one_session、不开放 JS bridge 到 ONE API；
//      本 probe 端点自身也不转发任何 cookie/凭据（只带探测 UA）。
//   4) 防恶意重定向：probe 逐跳 SSRF 校验（urlSafety），重定向超限/落入
//      私网/内部路径如实拒绝；浏览面同样须拦截 file:/intent: 等 scheme。
//   5) CSP/X-Frame-Options 正确处理：嵌不了就如实返回不可内嵌原因，
//      给打开原站/原生浏览面路径，不假装支持、不做绕过代理改写响应头。
// - 本文件真实现 probe：真实请求目标站、读真实响应头判定可否内嵌。
import { safePublicFetch } from '../../urlSafety.ts';
import type { OneSearchConfig } from '../config.ts';
import { isInternalServiceUrl, parseCrawlUrlSync } from '../security/ssrf.ts';

export interface WebProbeResult {
  url: string;
  finalUrl: string;
  status: number;
  embeddable: boolean;
  /** 不可内嵌的确切原因；可内嵌为 null */
  reason: string | null;
  evidence: {
    xFrameOptions: string | null;
    contentSecurityPolicy: string | null;
    frameAncestors: string | null;
  };
  recommendation: 'iframe-ok' | 'native-webview-or-open-original';
  checkedAt: string;
}

function frameAncestorsOf(csp: string | null): string | null {
  if (!csp) return null;
  const m = /frame-ancestors\s+([^;]+)/i.exec(csp);
  return m ? m[1].trim() : null;
}

/** 纯判定函数（可测）：给定真实响应头与内嵌方 origin，判定可否内嵌。 */
export function judgeEmbeddable(opts: {
  targetUrl: string;
  embedderOrigin?: string | null;
  xFrameOptions: string | null;
  contentSecurityPolicy: string | null;
}): { embeddable: boolean; reason: string | null } {
  const targetOrigin = new URL(opts.targetUrl).origin;
  const embedder = opts.embedderOrigin || null;
  const sameOrigin = embedder !== null && embedder === targetOrigin;

  // CSP frame-ancestors 优先于 X-Frame-Options（现代浏览器口径）
  const fa = frameAncestorsOf(opts.contentSecurityPolicy);
  if (fa !== null) {
    const tokens = fa.split(/\s+/).map((t) => t.toLowerCase());
    if (tokens.includes("'none'")) {
      return { embeddable: false, reason: "CSP frame-ancestors 'none'：该站禁止任何内嵌" };
    }
    if (tokens.includes('*')) return { embeddable: true, reason: null };
    if (tokens.includes("'self'") && sameOrigin) return { embeddable: true, reason: null };
    if (embedder && tokens.some((t) => t === embedder.toLowerCase()
      || t === `${new URL(embedder).protocol}//${new URL(embedder).hostname}`
      || (t.startsWith('*.') && new URL(embedder).hostname.endsWith(t.slice(1))))) {
      return { embeddable: true, reason: null };
    }
    return {
      embeddable: false,
      reason: `CSP frame-ancestors ${fa}：内嵌方${embedder ? ` ${embedder}` : '（未知）'}不在允许列表`,
    };
  }

  const xfo = (opts.xFrameOptions || '').trim().toUpperCase();
  if (xfo === 'DENY') {
    return { embeddable: false, reason: 'X-Frame-Options: DENY：该站禁止任何内嵌' };
  }
  if (xfo === 'SAMEORIGIN' && !sameOrigin) {
    return { embeddable: false, reason: 'X-Frame-Options: SAMEORIGIN：仅同源可内嵌' };
  }
  if (xfo.startsWith('ALLOW-FROM')) {
    const allowed = xfo.slice('ALLOW-FROM'.length).trim().toLowerCase();
    if (!embedder || allowed !== embedder.toLowerCase()) {
      return { embeddable: false, reason: `X-Frame-Options: ALLOW-FROM ${allowed}：内嵌方不在允许范围` };
    }
  }
  return { embeddable: true, reason: null };
}

export async function probeWebEmbed(
  rawUrl: string,
  cfg: OneSearchConfig,
  opts: { embedderOrigin?: string | null; signal?: AbortSignal } = {},
): Promise<WebProbeResult> {
  const parsed = cfg.allowPrivateForTests
    ? (() => { try { return new URL(rawUrl); } catch { return null; } })()
    : parseCrawlUrlSync(rawUrl);
  if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('url 无效或不允许探测（仅公开 http/https 地址）');
  }
  if (isInternalServiceUrl(parsed.toString())) {
    throw new Error('内部服务地址不探测');
  }
  const headers = {
    'user-agent': 'ONE-Web-Probe/1.0 (+https://www.xn--dqry4os3s3gb.com/crawler)',
    accept: 'text/html,application/xhtml+xml',
    // 绝不转发 ONE cookie/令牌：此处不设置任何凭据头。
  };
  let response: Response;
  let finalUrl: string;
  if (cfg.allowPrivateForTests) {
    // 测试注入：本地测试站直连，仍逐跳查内部路径与重定向上限
    let current = parsed.toString();
    for (let hop = 0; ; hop++) {
      if (hop > cfg.maxRedirects) throw new Error('重定向次数超限');
      if (isInternalServiceUrl(current)) throw new Error('重定向落入内部服务，已拒绝');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.fetchTimeoutMs);
      try {
        response = await fetch(current, { headers, redirect: 'manual', signal: ctrl.signal });
      } finally { clearTimeout(timer); }
      finalUrl = current;
      const loc = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && loc) {
        try { await response.body?.cancel(); } catch { /* noop */ }
        current = new URL(loc, current).toString();
        continue;
      }
      break;
    }
  } else {
    // safePublicFetch：DNS 解析校验 + 每跳重定向复检 + 跨源剥凭据头
    ({ response, finalUrl } = await safePublicFetch(parsed.toString(), {
      headers, timeoutMs: cfg.fetchTimeoutMs, maxRedirects: cfg.maxRedirects,
      signal: opts.signal,
    }));
    if (isInternalServiceUrl(finalUrl)) {
      try { await response.body?.cancel(); } catch { /* noop */ }
      throw new Error('重定向落入内部服务，已拒绝');
    }
  }
  const xfo = response.headers.get('x-frame-options');
  const csp = response.headers.get('content-security-policy');
  const status = response.status;
  try { await response.body?.cancel(); } catch { /* 只读头，不读正文 */ }
  const verdict = judgeEmbeddable({
    targetUrl: finalUrl, embedderOrigin: opts.embedderOrigin ?? null,
    xFrameOptions: xfo, contentSecurityPolicy: csp,
  });
  return {
    url: parsed.toString(),
    finalUrl,
    status,
    embeddable: verdict.embeddable,
    reason: verdict.reason,
    evidence: {
      xFrameOptions: xfo,
      contentSecurityPolicy: csp,
      frameAncestors: frameAncestorsOf(csp),
    },
    recommendation: verdict.embeddable ? 'iframe-ok' : 'native-webview-or-open-original',
    checkedAt: new Date().toISOString(),
  };
}

/** 网页版安全浏览服务评估（只读开关存在性，不读密钥值、不动生产）。 */
export function webAssessment(): Record<string, unknown> {
  const switchOn = (name: string) => process.env[name] === '1';
  return {
    existingBrowserContainer: {
      module: 'server/agentBrowser/playwright.ts',
      role: 'AI 代理真浏览器池（非用户任意网页浏览服务）',
      switches: {
        ONE_AGENT_BROWSER: switchOn('ONE_AGENT_BROWSER'),
        ONE_AGENT_BROWSER_PLAYWRIGHT: switchOn('ONE_AGENT_BROWSER_PLAYWRIGHT'),
        ONE_AGENT_BROWSER_HEADLESS: switchOn('ONE_AGENT_BROWSER_HEADLESS'),
        cdpConfigured: Boolean((process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim()),
      },
      verdict: '不可直接开放为 ONE WEB：代理会话面与用户浏览面必须隔离；1G 上 Chromium 单实例约 300MB+，只能选择性限额。',
    },
    webVersionPlan: {
      defaultMode: 'ORIGINAL（原网页）；READER 仅用户主动点，绝不自动切换',
      sessionIsolation: '每会话独立 cookie jar/data store，与 ONE 站点 cookie 与 AI 代理池互不共享；结束可清除',
      tokenExposure: '浏览面不注入 ONE 令牌、不共享 earth_one_session、无 JS bridge 到私有 API',
      redirectGuard: '逐跳 SSRF 校验、scheme 白名单、重定向上限；probe 已真实现同口径校验',
      embedPolicy: 'CSP frame-ancestors / X-Frame-Options 真实判定；嵌不了如实明示并给原站路径，不改写响应头绕过',
      nativePath: 'iOS WKWebView / Android WebView / 桌面 Chromium 运行时（前端/原生端落地，后端只供 probe 与存书库）',
    },
    implementedHere: ['GET /api/search/v1/web/probe（真实响应头判定）', '本评估端点'],
    notImplemented: ['用户浏览会话服务本身（需原生端或隔离容器单独批准）', '开放代理（明确不做）'],
  };
}

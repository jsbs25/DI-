/**
 * One Browser · 汇总导出（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * 接线（协调人合并时做，本任务不改 server.ts）：
 *   import { registerAgentBrowserRoutes } from './server/agentBrowser/index.ts';
 *   registerAgentBrowserRoutes(app, { getSessionUser });
 * 开关：ONE_AGENT_BROWSER==='1' 启用路由；ONE_AGENT_BROWSER_HEADLESS==='1'
 * 且服务器有 Chromium 时启用无头层。工具层可直接调 snapshotUrl() 纯函数版。
 */

import { extractPageSnapshot, type PageSnapshot } from './snapshot.ts';

export { extractPageSnapshot, detectBlockedHint } from './snapshot.ts';
export type {
  PageSnapshot,
  SnapshotLink,
  SnapshotForm,
  SnapshotField,
  SnapshotButton,
  SnapshotImage,
} from './snapshot.ts';
export { AgentBrowserTaskStore, getAgentBrowserTaskStore } from './browserTasks.ts';
export type { BrowserTask, BrowserTaskStep, BrowserTaskStatus } from './browserTasks.ts';
export { detectHeadless, headlessEnabled, headlessScreenshot, headlessRenderSnapshot, findChromiumBinary } from './headless.ts';
export type { HeadlessCapability, ScreenshotResult, RenderSnapshotResult } from './headless.ts';
export {
  detectPlaywright,
  playwrightEnabled,
  runPlaywrightActions,
  closeBrowserSession,
  shutdownBrowserPool,
  getBrowserPoolMetrics,
} from './playwright.ts';
export type { PlaywrightCapability, PlaywrightAction, PlaywrightActionResult } from './playwright.ts';
export { registerAgentBrowserRoutes, agentBrowserEnabled } from './routes.ts';
export type { AgentBrowserRouteDeps } from './routes.ts';

export interface SnapshotUrlResult {
  ok: boolean;
  snapshot?: PageSnapshot;
  error?: string;
  status?: number;
  finalUrl?: string;
}

const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/**
 * 给工具层用的纯函数版：抓取 URL 并提取快照。
 * 不带登录 Cookie、不走代理重写；失败返回 ok:false + 中文原因，不抛异常。
 */
export async function snapshotUrl(
  url: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<SnapshotUrlResult> {
  let target: URL;
  try {
    target = new URL(String(url || '').trim());
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return { ok: false, error: '只支持 http/https 网址' };
    }
  } catch {
    return { ok: false, error: '网址格式不对' };
  }
  const fetchImpl = opts.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
  try {
    const resp = await fetchImpl(target.toString(), {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      redirect: 'follow',
      signal: controller.signal,
    });
    const buf = await resp.arrayBuffer();
    const sliced = buf.byteLength > 2_000_000 ? buf.slice(0, 2_000_000) : buf;
    const html = new TextDecoder('utf-8', { fatal: false }).decode(sliced);
    const finalUrl = resp.url || target.toString();
    const snapshot = extractPageSnapshot(html, finalUrl, { status: resp.status });
    return { ok: true, snapshot, status: resp.status, finalUrl };
  } catch (err) {
    const message = err instanceof Error ? err.message : '抓取失败';
    return { ok: false, error: /abort/i.test(message) ? '抓取超时，对方站点响应太慢' : `抓取失败：${message}` };
  } finally {
    clearTimeout(timer);
  }
}

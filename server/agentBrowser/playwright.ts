/**
 * ONE AI CENTER 2.0 · High-Performance Real Chromium Browser Pool (Phase 4 & 7)
 *
 * - Warm Chromium process pool (auto-relaunch on crash + idle reaper)
 * - Per-user & per-session isolated BrowserContext reuse (cookies/DOM survive consecutive steps)
 * - Multi-tab actions (newTab / switchTab / closeTab / listTabs / goBack / reload)
 * - Fast resource blocking for media/font/image when screenshots aren't requested
 * - Strict SSRF defense, confined upload/download inside user workspace, AbortSignal cancellation
 * - Live pool telemetry (launches, crash recoveries, session hit rate)
 */

import fs from 'node:fs';
import path from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { getAgentBrowserTaskStore } from './browserTasks.ts';
import { findChromiumBinary } from './headless.ts';
import { confinePath, ensureWorkspace, sanitizeUserId } from '../agentWorkspace/workspaceService.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';

export interface PlaywrightCapability {
  available: boolean;
  reason: string;
  executablePath?: string;
  viaCdp?: boolean;
}

export interface PlaywrightActionResult {
  ok: boolean;
  reason?: string;
  finalUrl?: string;
  title?: string;
  httpStatus?: number | null;
  imageBase64?: string;
  accessibility?: unknown;
  downloadPath?: string;
  sessionId?: string;
  reusedSession?: boolean;
  browserWarm?: boolean;
  activeTabIndex?: number;
  tabs?: Array<{ index: number; url: string; title: string }>;
  results?: Array<Record<string, unknown>>;
  durationMs: number;
}

export type PlaywrightAction =
  | { type: 'goto'; url: string; waitUntil?: 'domcontentloaded' | 'load' | 'networkidle' }
  | { type: 'click'; selector: string }
  | { type: 'fill'; selector: string; value: string }
  | { type: 'type'; selector: string; text: string }
  | { type: 'press'; selector?: string; key: string }
  | { type: 'scroll'; deltaY?: number }
  | { type: 'waitFor'; selector: string }
  | { type: 'waitMs'; ms?: number }
  | { type: 'extractText'; selector?: string; maxChars?: number }
  | { type: 'screenshot' }
  | { type: 'accessibility' }
  | { type: 'download'; selector: string }
  | { type: 'upload'; selector: string; filePath: string }
  | { type: 'newTab'; url?: string }
  | { type: 'switchTab'; index: number }
  | { type: 'closeTab'; index?: number }
  | { type: 'listTabs' }
  | { type: 'goBack' }
  | { type: 'reload' };

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_CONCURRENT = 4;
const CONTEXT_IDLE_TTL_MS = 90_000;
const BROWSER_IDLE_TTL_MS = 180_000;
const MAX_POOLED_SESSIONS = 8;

let runningCount = 0;

export function playwrightEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_BROWSER_PLAYWRIGHT');
}

interface PwResponse {
  status(): number;
}
interface PwRoute {
  request(): { resourceType(): string; url(): string };
  abort(): Promise<void>;
  continue(): Promise<void>;
}
interface PwDownload {
  suggestedFilename(): string;
  saveAs(filePath: string): Promise<void>;
}
interface PwPage {
  isClosed(): boolean;
  setDefaultTimeout(timeout: number): void;
  goto(url: string, opts?: Record<string, unknown>): Promise<PwResponse | null>;
  url(): string;
  title(): Promise<string>;
  click(selector: string, opts?: Record<string, unknown>): Promise<void>;
  fill(selector: string, value: string, opts?: Record<string, unknown>): Promise<void>;
  type(selector: string, text: string, opts?: Record<string, unknown>): Promise<void>;
  press(selector: string, key: string, opts?: Record<string, unknown>): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void> };
  waitForSelector(selector: string, opts?: Record<string, unknown>): Promise<unknown>;
  waitForLoadState(state: string, opts?: Record<string, unknown>): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  textContent(selector: string, opts?: Record<string, unknown>): Promise<string | null>;
  evaluate<T>(fn: () => T): Promise<T>;
  screenshot(opts?: Record<string, unknown>): Promise<Buffer | Uint8Array>;
  accessibility: { snapshot(): Promise<unknown> };
  waitForEvent(event: 'download', opts?: Record<string, unknown>): Promise<PwDownload>;
  setInputFiles(selector: string, files: string): Promise<void>;
  goBack(opts?: Record<string, unknown>): Promise<PwResponse | null>;
  reload(opts?: Record<string, unknown>): Promise<PwResponse | null>;
  close(): Promise<void>;
}
interface PwContext {
  newPage(): Promise<PwPage>;
  route(pattern: string, handler: (route: PwRoute) => Promise<void> | void): Promise<void>;
  storageState(opts?: { path?: string }): Promise<unknown>;
  close(): Promise<void>;
}
interface PwBrowser {
  isConnected(): boolean;
  newContext(opts?: Record<string, unknown>): Promise<PwContext>;
  on(event: 'disconnected', listener: () => void): void;
  close(): Promise<void>;
}
interface PwModule {
  chromium: {
    launch(opts?: Record<string, unknown>): Promise<PwBrowser>;
    connectOverCDP?(url: string): Promise<PwBrowser>;
    executablePath?: () => string;
  };
}

let cachedModule: PwModule | null | undefined;
let cachedCap: { value: PlaywrightCapability; at: number } | null = null;
const CAP_TTL_MS = 30_000;

interface PooledSession {
  key: string;
  userId: string;
  sessionId: string;
  context: PwContext;
  pages: PwPage[];
  activePageIndex: number;
  createdAt: number;
  lastUsedAt: number;
  opsCount: number;
  inUse: boolean;
  blockingResources: boolean;
}

let warmBrowser: PwBrowser | null = null;
let warmBrowserLaunching: Promise<PwBrowser> | null = null;
let warmBrowserLaunchedAt = 0;
let warmBrowserLastUsedAt = 0;
let warmBrowserUnexpectedDisconnect = false;
let browserLaunches = 0;
let browserCrashRecoveries = 0;
let sessionHits = 0;
let sessionMisses = 0;

const sessionPool = new Map<string, PooledSession>();
let reaperTimer: ReturnType<typeof setInterval> | null = null;

function ensureReaper(): void {
  if (reaperTimer) return;
  reaperTimer = setInterval(() => {
    void reapIdleSessions();
  }, 30_000);
  reaperTimer.unref?.();
}

async function reapIdleSessions(): Promise<void> {
  const now = Date.now();
  for (const [key, sess] of sessionPool.entries()) {
    if (!sess.inUse && now - sess.lastUsedAt > CONTEXT_IDLE_TTL_MS) {
      sessionPool.delete(key);
      await sess.context.close().catch(() => undefined);
    }
  }
  if (
    warmBrowser &&
    sessionPool.size === 0 &&
    runningCount === 0 &&
    now - warmBrowserLastUsedAt > BROWSER_IDLE_TTL_MS
  ) {
    const b = warmBrowser;
    warmBrowser = null;
    await b.close().catch(() => undefined);
  }
}

async function loadPlaywright(): Promise<PwModule | null> {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = (await import('playwright')) as unknown as PwModule;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export async function detectPlaywright(force = false): Promise<PlaywrightCapability> {
  const now = Date.now();
  if (!force && cachedCap && now - cachedCap.at < CAP_TTL_MS) return cachedCap.value;

  const setResult = (val: PlaywrightCapability): PlaywrightCapability => {
    cachedCap = { value: val, at: now };
    return val;
  };

  if (!playwrightEnabled()) {
    return setResult({ available: false, reason: '真浏览器未启用（ONE_AGENT_BROWSER_PLAYWRIGHT 未开）。' });
  }
  const pw = await loadPlaywright();
  if (!pw) {
    return setResult({
      available: false,
      reason: '服务器还没装 playwright 包（见 deploy/agent-workspace/README.md）。',
    });
  }
  const cdpUrl = (process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim();
  if (cdpUrl) {
    return setResult({ available: true, reason: '经 CDP 连接外部 Chromium。', viaCdp: true });
  }
  let executablePath = '';
  try {
    executablePath = pw.chromium.executablePath ? pw.chromium.executablePath() : '';
  } catch {
    executablePath = '';
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    const fallbackBin = findChromiumBinary(force);
    if (fallbackBin && fs.existsSync(fallbackBin)) {
      executablePath = fallbackBin;
    }
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    return setResult({
      available: false,
      reason: '服务器还没装 Chromium 浏览器二进制。',
    });
  }
  return setResult({
    available: true,
    reason: '本机 Playwright Chromium 池已就绪。',
    executablePath,
  });
}

function isPublicBrowserIp(address: string): boolean {
  const ip = String(address || '').replace(/^\[|\]$/g, '').toLowerCase();
  const version = isIP(ip);
  if (version === 4) {
    const n = ip.split('.').reduce((v, part) => ((v << 8) | Number(part)) >>> 0, 0);
    const blocked: Array<[number, number]> = [
      [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8],
      [0xa9fe0000, 16], [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24],
      [0xc0586300, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24],
      [0xcb007100, 24], [0xe0000000, 4], [0xf0000000, 4],
    ];
    return !blocked.some(([network, bits]) => {
      const mask = (0xffffffff << (32 - bits)) >>> 0;
      return (n & mask) === (network & mask);
    });
  }
  if (version !== 6 || ip.startsWith('::ffff:') || !/^2[0-9a-f]{3}:/.test(ip)) return false;
  return ![
    '2001:db8:', '2001:0db8:', '2001:0000:', '2001::',
    '2001:0002:', '2001:2:', '2001:0010:', '2001:10:',
    '2001:0020:', '2001:20:', '2002:', '3fff:',
  ].some((prefix) => ip.startsWith(prefix));
}

async function assertHttpUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(String(raw || '').trim()); }
  catch { throw new Error('ONE AI 拒绝：网址格式无效。'); }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
    throw new Error('ONE AI 拒绝：只允许不含凭据的 HTTP/HTTPS 公网网页。');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  // The loopback exception exists only for the isolated local fixture in verify-ai-center-2.ts.
  if (process.env.ONE_AI_ALLOW_LOCAL_BROWSER_TEST === '1' &&
      (host === 'localhost' || host === '127.0.0.1' || host === '::1')) return u;
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
      host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid') ||
      host.endsWith('.example')) {
    throw new Error('ONE AI 安全拒绝：禁止浏览器访问本机或保留域名。');
  }
  let records: Array<{ address: string; family: number }>;
  try {
    records = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('ONE AI 安全拒绝：目标域名 DNS 解析失败。');
  }
  if (!records.length || records.some((record) => !isPublicBrowserIp(record.address))) {
    throw new Error('ONE AI 安全拒绝：目标域名解析到非公网或保留 IP。');
  }
  return u;
}

function storageStatePath(userId: string): string {
  const wsDir = ensureWorkspace(userId);
  return path.join(wsDir, '.one-browser-state.json');
}

function buildSanitizedBrowserEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || '/tmp',
    LANG: process.env.LANG || 'C.UTF-8',
    ...(process.env.PLAYWRIGHT_BROWSERS_PATH
      ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
      : {}),
  };
}

async function launchBrowserInternal(pw: PwModule, cap: PlaywrightCapability): Promise<PwBrowser> {
  const cdpUrl = (process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim();
  const browser =
    cdpUrl && pw.chromium.connectOverCDP
      ? await pw.chromium.connectOverCDP(cdpUrl)
      : await pw.chromium.launch({
          headless: true,
          ...(cap.executablePath ? { executablePath: cap.executablePath } : {}),
          env: buildSanitizedBrowserEnv(),
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--disable-software-rasterizer',
            '--disable-extensions',
            '--disable-background-networking',
            '--disable-default-apps',
            '--disable-sync',
            '--disable-features=TranslateUI',
            '--disable-breakpad',
            '--metrics-recording-only',
            '--mute-audio',
            '--no-first-run',
            '--no-default-browser-check',
            '--renderer-process-limit=2',
            '--disable-blink-features=AutomationControlled',
          ],
        });
  browserLaunches += 1;
  warmBrowserLaunchedAt = Date.now();
  warmBrowserLastUsedAt = warmBrowserLaunchedAt;
  browser.on('disconnected', () => {
    if (warmBrowser === browser) {
      warmBrowser = null;
      warmBrowserUnexpectedDisconnect = true;
      for (const [k, s] of sessionPool.entries()) {
        if (!s.inUse) sessionPool.delete(k);
      }
    }
  });
  return browser;
}

async function getOrLaunchWarmBrowser(
  pw: PwModule,
  cap: PlaywrightCapability
): Promise<{ browser: PwBrowser; wasWarm: boolean }> {
  if (warmBrowser && warmBrowser.isConnected()) {
    warmBrowserLastUsedAt = Date.now();
    return { browser: warmBrowser, wasWarm: true };
  }
  if (warmBrowserUnexpectedDisconnect || (warmBrowser && !warmBrowser.isConnected())) {
    browserCrashRecoveries += 1;
    warmBrowserUnexpectedDisconnect = false;
    warmBrowser = null;
  }
  if (warmBrowserLaunching) {
    const b = await warmBrowserLaunching;
    return { browser: b, wasWarm: false };
  }
  warmBrowserLaunching = launchBrowserInternal(pw, cap)
    .then((b) => {
      warmBrowser = b;
      return b;
    })
    .finally(() => {
      warmBrowserLaunching = null;
    });
  const browser = await warmBrowserLaunching;
  ensureReaper();
  return { browser, wasWarm: false };
}

function sessionKey(safeUser: string, sessionId: string): string {
  const cleanSess = String(sessionId || 'default')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 48);
  return `${safeUser}:${cleanSess || 'default'}`;
}

async function acquireSession(params: {
  browser: PwBrowser;
  safeUser: string;
  sessionId: string;
  needVisuals: boolean;
}): Promise<{ session: PooledSession; reused: boolean }> {
  const key = sessionKey(params.safeUser, params.sessionId);
  const existing = sessionPool.get(key);
  if (existing && !existing.inUse) {
    const alivePages = existing.pages.filter((p) => !p.isClosed());
    if (alivePages.length > 0 && warmBrowser?.isConnected()) {
      existing.pages = alivePages;
      existing.activePageIndex = Math.min(existing.activePageIndex, alivePages.length - 1);
      existing.inUse = true;
      existing.lastUsedAt = Date.now();
      sessionHits += 1;
      return { session: existing, reused: true };
    }
    sessionPool.delete(key);
    await existing.context.close().catch(() => undefined);
  }

  sessionMisses += 1;
  if (sessionPool.size >= MAX_POOLED_SESSIONS) {
    let oldestKey: string | null = null;
    let oldestAt = Infinity;
    for (const [k, s] of sessionPool.entries()) {
      if (!s.inUse && s.lastUsedAt < oldestAt) {
        oldestAt = s.lastUsedAt;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const evicted = sessionPool.get(oldestKey);
      sessionPool.delete(oldestKey);
      await evicted?.context.close().catch(() => undefined);
    }
  }

  const statePath = storageStatePath(params.safeUser);
  const contextOpts: Record<string, unknown> = {
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
  if (fs.existsSync(statePath)) {
    contextOpts.storageState = statePath;
  }

  const context = await params.browser.newContext(contextOpts);
  let blockingResources = !params.needVisuals;
  await context.route('**/*', async (route) => {
    const requestUrl = route.request().url();
    try {
      // 校验每一个网络请求，而不只校验最初的 goto；重定向会触发新请求并再次校验。
      await assertHttpUrl(requestUrl);
    } catch {
      return route.abort();
    }
    if (blockingResources) {
      const rtype = route.request().resourceType();
      if (rtype === 'image' || rtype === 'media' || rtype === 'font') return route.abort();
    }
    return route.continue();
  });

  const page = await context.newPage();
  const sess: PooledSession = {
    key,
    userId: params.safeUser,
    sessionId: params.sessionId,
    context,
    pages: [page],
    activePageIndex: 0,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    opsCount: 0,
    inUse: true,
    blockingResources,
  };
  sessionPool.set(key, sess);
  return { session: sess, reused: false };
}

export async function closeBrowserSession(userId: string, sessionId = 'default'): Promise<boolean> {
  const safeUser = sanitizeUserId(userId);
  const key = sessionKey(safeUser, sessionId);
  const sess = sessionPool.get(key);
  if (!sess) return false;
  sessionPool.delete(key);
  await sess.context.close().catch(() => undefined);
  return true;
}

export async function shutdownBrowserPool(): Promise<void> {
  warmBrowserUnexpectedDisconnect = false;
  for (const [, sess] of sessionPool.entries()) {
    await sess.context.close().catch(() => undefined);
  }
  sessionPool.clear();
  if (warmBrowser) {
    const b = warmBrowser;
    warmBrowser = null;
    await b.close().catch(() => undefined);
  }
}

export async function forceCrashWarmBrowserForTest(): Promise<boolean> {
  if (!warmBrowser) return false;
  const b = warmBrowser;
  await b.close().catch(() => undefined);
  return true;
}

export function getBrowserPoolMetrics(): {
  warmBrowserAlive: boolean;
  warmBrowserAgeMs: number;
  activeSessions: number;
  runningTasks: number;
  browserLaunches: number;
  browserCrashRecoveries: number;
  sessionHits: number;
  sessionMisses: number;
  sessionReuseRate: number;
} {
  const totalLookups = sessionHits + sessionMisses;
  return {
    warmBrowserAlive: Boolean(warmBrowser && warmBrowser.isConnected()),
    warmBrowserAgeMs: warmBrowser && warmBrowser.isConnected() ? Date.now() - warmBrowserLaunchedAt : 0,
    activeSessions: sessionPool.size,
    runningTasks: runningCount,
    browserLaunches,
    browserCrashRecoveries,
    sessionHits,
    sessionMisses,
    sessionReuseRate: totalLookups > 0 ? Number((sessionHits / totalLookups).toFixed(4)) : 0,
  };
}

export async function runPlaywrightActions(
  userId: string,
  actions: PlaywrightAction[],
  opts: { timeoutMs?: number; sessionId?: string; keepAlive?: boolean; signal?: AbortSignal } = {}
): Promise<PlaywrightActionResult> {
  const startedAt = Date.now();
  if (opts.signal?.aborted) {
    return { ok: false, reason: '浏览器操作已取消。', durationMs: 0 };
  }
  const cap = await detectPlaywright();
  if (!cap.available) {
    return { ok: false, reason: cap.reason, durationMs: Date.now() - startedAt };
  }
  if (runningCount >= MAX_CONCURRENT) {
    return {
      ok: false,
      reason: 'ONE AI 提示：真浏览器同时运行的任务已达上限，请稍后再试。',
      durationMs: Date.now() - startedAt,
    };
  }
  const pw = await loadPlaywright();
  if (!pw) {
    return { ok: false, reason: 'Playwright 加载失败。', durationMs: Date.now() - startedAt };
  }

  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, 2_000), 60_000);
  const safeUser = sanitizeUserId(userId);
  const sessionId = opts.sessionId || 'default';
  const keepAlive = opts.keepAlive !== false;
  const needVisuals = actions.some((a) => a.type === 'screenshot');
  const firstUrl = actions.find((a): a is Extract<PlaywrightAction, { type: 'goto' }> => a.type === 'goto')?.url || '';

  const store = getAgentBrowserTaskStore();
  const task = store.createTask({ userId: safeUser, action: 'playwright', url: firstUrl });
  const result: PlaywrightActionResult = {
    ok: false,
    sessionId,
    results: [],
    durationMs: 0,
  };

  runningCount += 1;
  let session: PooledSession | null = null;

  const executeAttempt = async (): Promise<void> => {
    const { browser, wasWarm } = await getOrLaunchWarmBrowser(pw, cap);
    result.browserWarm = wasWarm;
    const acquired = await acquireSession({
      browser,
      safeUser,
      sessionId,
      needVisuals,
    });
    session = acquired.session;
    result.reusedSession = acquired.reused;

    const actionTimeout = Math.min(15_000, Math.max(4_000, Math.floor(timeoutMs / Math.max(1, actions.length))));
    const getActivePage = (): PwPage => {
      if (!session || session.pages.length === 0) throw new Error('浏览器标签页不可用。');
      const idx = Math.min(Math.max(0, session.activePageIndex), session.pages.length - 1);
      session.activePageIndex = idx;
      const p = session.pages[idx];
      p.setDefaultTimeout(actionTimeout);
      return p;
    };

    for (const action of actions) {
      if (opts.signal?.aborted) {
        throw new Error('浏览器操作已取消。');
      }
      const stepStart = Date.now();
      const page = getActivePage();
      try {
        switch (action.type) {
          case 'goto': {
            const u = await assertHttpUrl(action.url);
            const resp = await page.goto(u.toString(), {
              waitUntil: action.waitUntil || 'domcontentloaded',
              timeout: Math.min(timeoutMs, 22_000),
            });
            result.httpStatus = resp ? resp.status() : null;
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => '');
            if (result.httpStatus && result.httpStatus >= 400) {
              throw new Error(`目标页面返回 HTTP ${result.httpStatus}`);
            }
            result.results!.push({
              type: 'goto',
              ok: true,
              ms: Date.now() - stepStart,
              httpStatus: result.httpStatus,
              finalUrl: result.finalUrl,
              title: result.title,
            });
            break;
          }
          case 'click':
            await page.click(action.selector, { timeout: actionTimeout });
            await page.waitForLoadState('domcontentloaded', { timeout: 3_000 }).catch(() => undefined);
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => result.title || '');
            result.results!.push({ type: 'click', ok: true, ms: Date.now() - stepStart, finalUrl: result.finalUrl });
            break;
          case 'fill':
            await page.fill(action.selector, String(action.value ?? ''), { timeout: actionTimeout });
            result.results!.push({ type: 'fill', ok: true, ms: Date.now() - stepStart });
            break;
          case 'type':
            await page.type(action.selector, String(action.text ?? ''), { timeout: actionTimeout });
            result.results!.push({ type: 'type', ok: true, ms: Date.now() - stepStart });
            break;
          case 'press':
            if (action.selector) await page.press(action.selector, action.key);
            else await page.keyboard.press(action.key);
            result.results!.push({ type: 'press', ok: true, ms: Date.now() - stepStart });
            break;
          case 'scroll':
            await page.mouse.wheel(0, Number(action.deltaY) || 600);
            result.results!.push({ type: 'scroll', ok: true, ms: Date.now() - stepStart });
            break;
          case 'waitFor':
            await page.waitForSelector(action.selector, { timeout: actionTimeout });
            result.results!.push({ type: 'waitFor', ok: true, ms: Date.now() - stepStart });
            break;
          case 'waitMs':
            await page.waitForTimeout(Math.min(Number(action.ms) || 500, 5_000));
            result.results!.push({ type: 'waitMs', ok: true, ms: Date.now() - stepStart });
            break;
          case 'extractText': {
            const maxChars = Math.min(Math.max(Number(action.maxChars) || 6000, 200), 16000);
            const text = action.selector
              ? await page.textContent(action.selector, { timeout: actionTimeout })
              : await page.evaluate(() => {
                  const main = document.querySelector('main, article, [role="main"]') as HTMLElement | null;
                  const target = main && main.innerText.trim().length > 80 ? main : document.body;
                  return target ? target.innerText : '';
                });
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => result.title || '');
            result.results!.push({
              type: 'extractText',
              ok: true,
              ms: Date.now() - stepStart,
              text: String(text || '').trim().slice(0, maxChars),
            });
            break;
          }
          case 'screenshot': {
            const buf = await page.screenshot({ type: 'png', timeout: 12_000 });
            result.imageBase64 = Buffer.from(buf).toString('base64');
            result.results!.push({ type: 'screenshot', ok: true, ms: Date.now() - stepStart, screenshot: true });
            break;
          }
          case 'accessibility':
            result.accessibility = await page.accessibility.snapshot();
            result.results!.push({ type: 'accessibility', ok: true, ms: Date.now() - stepStart });
            break;
          case 'download': {
            const downloadPromise = page.waitForEvent('download', { timeout: actionTimeout });
            await page.click(action.selector, { timeout: actionTimeout });
            const download = await downloadPromise;
            const wsDir = ensureWorkspace(userId);
            const rel = path.posix.join('downloads', download.suggestedFilename());
            const abs = confinePath(userId, rel);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            await download.saveAs(abs);
            result.downloadPath = path.relative(wsDir, abs).split(path.sep).join('/');
            const size = fs.existsSync(abs) ? fs.statSync(abs).size : 0;
            result.results!.push({
              type: 'download',
              ok: true,
              ms: Date.now() - stepStart,
              file: result.downloadPath,
              size,
            });
            break;
          }
          case 'upload': {
            const abs = confinePath(userId, action.filePath);
            if (!fs.existsSync(abs)) throw new Error('ONE AI 没找到要上传的文件。');
            await page.setInputFiles(action.selector, abs);
            result.results!.push({ type: 'upload', ok: true, ms: Date.now() - stepStart });
            break;
          }
          case 'newTab': {
            const np = await session!.context.newPage();
            np.setDefaultTimeout(actionTimeout);
            session!.pages.push(np);
            session!.activePageIndex = session!.pages.length - 1;
            if (action.url) {
              const u = await assertHttpUrl(action.url);
              const resp = await np.goto(u.toString(), { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 22_000) });
              result.httpStatus = resp ? resp.status() : null;
            }
            result.finalUrl = np.url();
            result.title = await np.title().catch(() => '');
            result.results!.push({
              type: 'newTab',
              ok: true,
              ms: Date.now() - stepStart,
              tabIndex: session!.activePageIndex,
              finalUrl: result.finalUrl,
              title: result.title,
            });
            break;
          }
          case 'switchTab': {
            const idx = Math.floor(Number(action.index) || 0);
            if (idx < 0 || idx >= session!.pages.length) {
              throw new Error(`标签页索引越界：${idx}（共 ${session!.pages.length} 个标签页）`);
            }
            session!.activePageIndex = idx;
            const tp = session!.pages[idx];
            result.finalUrl = tp.url();
            result.title = await tp.title().catch(() => '');
            result.results!.push({
              type: 'switchTab',
              ok: true,
              ms: Date.now() - stepStart,
              tabIndex: idx,
              finalUrl: result.finalUrl,
              title: result.title,
            });
            break;
          }
          case 'closeTab': {
            const idx = action.index !== undefined ? Math.floor(Number(action.index)) : session!.activePageIndex;
            if (session!.pages.length <= 1) {
              throw new Error('不能关闭最后一个标签页。');
            }
            if (idx < 0 || idx >= session!.pages.length) {
              throw new Error(`标签页索引越界：${idx}`);
            }
            const [closed] = session!.pages.splice(idx, 1);
            await closed.close().catch(() => undefined);
            session!.activePageIndex = Math.min(session!.activePageIndex, session!.pages.length - 1);
            result.results!.push({ type: 'closeTab', ok: true, ms: Date.now() - stepStart, remainingTabs: session!.pages.length });
            break;
          }
          case 'listTabs': {
            const tabs = await Promise.all(
              session!.pages.map(async (p, idx) => ({
                index: idx,
                url: p.url(),
                title: await p.title().catch(() => ''),
              }))
            );
            result.tabs = tabs;
            result.activeTabIndex = session!.activePageIndex;
            result.results!.push({ type: 'listTabs', ok: true, ms: Date.now() - stepStart, tabs });
            break;
          }
          case 'goBack':
            await page.goBack({ waitUntil: 'domcontentloaded', timeout: actionTimeout }).catch(() => null);
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => '');
            result.results!.push({ type: 'goBack', ok: true, ms: Date.now() - stepStart, finalUrl: result.finalUrl });
            break;
          case 'reload':
            await page.reload({ waitUntil: 'domcontentloaded', timeout: actionTimeout });
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => '');
            result.results!.push({ type: 'reload', ok: true, ms: Date.now() - stepStart, finalUrl: result.finalUrl });
            break;
        }
        store.appendStep(task.id, { action: action.type, ok: true, durationMs: Date.now() - stepStart });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result.results!.push({ type: action.type, ok: false, ms: Date.now() - stepStart, error: message.slice(0, 300) });
        store.appendStep(task.id, { action: action.type, ok: false, detail: message, durationMs: Date.now() - stepStart });
        throw err;
      }
    }

    session.opsCount += actions.length;
    session.lastUsedAt = Date.now();
    warmBrowserLastUsedAt = Date.now();
    result.activeTabIndex = session.activePageIndex;

    const statePath = storageStatePath(userId);
    await session.context.storageState({ path: statePath }).catch(() => undefined);
    result.ok = true;
  };

  try {
    try {
      await executeAttempt();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      const isCrash =
        !opts.signal?.aborted &&
        /Target page, context or browser has been closed|browser has been closed|Protocol error|Connection closed|Target closed/i.test(msg);
      if (isCrash) {
        browserCrashRecoveries += 1;
        const deadSess = session as PooledSession | null;
        if (deadSess) {
          sessionPool.delete(deadSess.key);
          session = null;
        }
        if (warmBrowser && !warmBrowser.isConnected()) {
          warmBrowser = null;
        }
        result.results = [];
        await executeAttempt();
      } else {
        throw firstErr;
      }
    }

    store.finishTask(task.id, {
      ok: true,
      detail: `真浏览器完成 ${actions.length} 步（${result.reusedSession ? '复用会话' : '新建会话'}）`,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    result.reason = err instanceof Error ? err.message : String(err);
    store.finishTask(task.id, {
      ok: false,
      detail: result.reason,
      durationMs: Date.now() - startedAt,
    });
  } finally {
    runningCount = Math.max(0, runningCount - 1);
    const activeSess = session as PooledSession | null;
    if (activeSess) {
      activeSess.inUse = false;
      activeSess.lastUsedAt = Date.now();
      if (!keepAlive) {
        sessionPool.delete(activeSess.key);
        await activeSess.context.close().catch(() => undefined);
      }
    }
    result.durationMs = Date.now() - startedAt;
  }
  return result;
}

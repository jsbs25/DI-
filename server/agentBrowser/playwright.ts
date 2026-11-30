/**
 * One Browser · 真浏览器层（Chromium + Playwright/CDP，Boss 2026-11-28 22:27 授权）
 *
 * 在现有代理小浏览器（browserProxy.ts，站内嵌页）之外，补齐「真浏览器」：
 * 服务端无头 Chromium，经 Playwright（CDP）驱动，支持打开网页、点击、输入、
 * 滚动、截图、无障碍树快照、下载、上传、多标签（页），每用户独立
 * BrowserContext + storageState 文件隔离登录状态，每步动作写
 * agent_browser_tasks 记录（治没记忆与谎报，回执带真实结果）。
 *
 * 与现有小浏览器共存：本层是服务端自动化执行层（AI 干活），小浏览器是
 * 用户可见的站内嵌页；接口形状与 headless.ts 的可选层兼容
 * （available/reason 诚实降级）。
 *
 * 开关：ONE_AGENT_BROWSER_PLAYWRIGHT === '1' 才启用。
 * 依赖：playwright 为 optionalDependency（免费 MIT）；未装包或 Chromium
 * 二进制缺失时 detectPlaywright() 返回 {available:false, reason}，不假装可用。
 * 容器模式：工作空间镜像内预装 Chromium（deploy/agent-workspace/Dockerfile），
 * PLAYWRIGHT_BROWSERS_PATH 指向镜像内路径；也可经 ONE_AGENT_BROWSER_CDP_URL
 * 连接外部 Chromium（CDP over WebSocket）。
 *
 * 安全边界：只接受 http/https URL；下载/上传文件一律落在该用户工作区内
 * （经 workspaceService.confinePath 校验）；单次会话超时与并发上限；
 * 不透传任何密钥类环境变量给浏览器进程。
 */

import fs from 'node:fs';
import path from 'node:path';
import { getAgentBrowserTaskStore } from './browserTasks.ts';
import { confinePath, ensureWorkspace, sanitizeUserId } from '../agentWorkspace/workspaceService.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import { findChromiumBinary } from './headless.ts';

export interface PlaywrightCapability {
  available: boolean;
  reason: string;
  executablePath?: string;
  viaCdp?: boolean;
}

export interface PlaywrightActionResult {
  ok: boolean;
  reason?: string;
  taskId?: string;
  /** 截图 PNG base64（action=screenshot 时） */
  imageBase64?: string;
  /** 无障碍树快照（action=accessibility 时） */
  accessibility?: unknown;
  /** 下载落地的工作区相对路径（action=download 时） */
  downloadPath?: string;
  /** 每步动作结构化结果（与 vps_browser_act 对齐） */
  results?: Array<Record<string, unknown>>;
  finalUrl?: string;
  title?: string;
  durationMs: number;
}

export type PlaywrightAction =
  | { type: 'goto'; url: string }
  | { type: 'click'; selector: string }
  | { type: 'fill'; selector: string; value: string }
  | { type: 'type'; selector: string; text: string }
  | { type: 'press'; selector?: string; key: string }
  | { type: 'scroll'; deltaY: number }
  | { type: 'waitFor'; selector: string }
  | { type: 'waitMs'; ms?: number }
  | { type: 'extractText'; selector?: string }
  | { type: 'screenshot' }
  | { type: 'accessibility' }
  | { type: 'download'; selector: string }
  | { type: 'upload'; selector: string; filePath: string };

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_CONCURRENT = 2;
let runningCount = 0;

export function playwrightEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_BROWSER_PLAYWRIGHT');
}

type PwModule = typeof import('playwright');

let cachedModule: PwModule | null | undefined;

/** 动态加载 playwright（未装包返回 null，诚实降级） */
async function loadPlaywright(): Promise<PwModule | null> {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = (await import('playwright')) as PwModule;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export async function detectPlaywright(): Promise<PlaywrightCapability> {
  if (!playwrightEnabled()) {
    return { available: false, reason: '真浏览器未启用（ONE_AGENT_BROWSER_PLAYWRIGHT 未开）。' };
  }
  const pw = await loadPlaywright();
  if (!pw) {
    return {
      available: false,
      reason: '服务器还没装 playwright 包（见 deploy/agent-workspace/README.md）。',
    };
  }
  const cdpUrl = (process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim();
  if (cdpUrl) {
    return { available: true, reason: '经 CDP 连接外部 Chromium。', viaCdp: true };
  }
  let executablePath = '';
  try {
    executablePath = pw.chromium.executablePath();
  } catch {
    executablePath = '';
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    const fallbackBin = findChromiumBinary();
    if (fallbackBin && fs.existsSync(fallbackBin)) {
      executablePath = fallbackBin;
    }
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    return {
      available: false,
      reason: 'Chromium 浏览器二进制还没装（npx playwright install chromium，或用工作空间镜像）。',
      executablePath: executablePath || undefined,
    };
  }
  return { available: true, reason: '真浏览器可用。', executablePath };
}

function assertHttpUrl(raw: string): URL {
  const u = new URL(String(raw || '').trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('ONE AI 拒绝：只打开 http/https 网页。');
  }
  return u;
}

/** 每用户登录状态文件（工作区内，互不串号） */
function storageStatePath(userId: string): string {
  const wsDir = ensureWorkspace(userId);
  return path.join(wsDir, '.one-browser-state.json');
}

/**
 * 执行一串真浏览器动作（同一会话内顺序执行），每步写任务记录。
 * 返回最后一步的回执；任何一步失败即停并如实报原因（不谎报完成）。
 */
export async function runPlaywrightActions(
  userId: string,
  actions: PlaywrightAction[],
  opts: { timeoutMs?: number } = {},
): Promise<PlaywrightActionResult> {
  const startedAt = Date.now();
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
    return { ok: false, reason: 'playwright 包不可用。', durationMs: Date.now() - startedAt };
  }

  const timeoutMs = Math.min(
    Math.max(Math.floor(Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS), 5_000),
    120_000,
  );
  const safeUser = sanitizeUserId(userId);
  const store = getAgentBrowserTaskStore();
  const firstUrl =
    actions.find((a): a is Extract<PlaywrightAction, { type: 'goto' }> => a.type === 'goto')?.url || '';
  const task = store.createTask({ userId: safeUser, action: 'playwright', url: firstUrl });

  runningCount += 1;
  let browser: Awaited<ReturnType<PwModule['chromium']['launch']>> | null = null;
  const result: PlaywrightActionResult = { ok: false, taskId: task.id, results: [], durationMs: 0 };
  try {
    const cdpUrl = (process.env.ONE_AGENT_BROWSER_CDP_URL || '').trim();
    browser = cdpUrl
      ? await (pw.chromium as unknown as {
          connectOverCDP(url: string): Promise<Awaited<ReturnType<PwModule['chromium']['launch']>>>;
        }).connectOverCDP(cdpUrl)
      : await pw.chromium.launch({
          headless: true,
          ...(cap.executablePath ? { executablePath: cap.executablePath } : {}),
          // 启动参数全集（2026-11-30 研究 §1.2，与 VPS agent 对齐）：
          // 明确不开 --single-process（官方不健壮）、不开 --memory-pressure-off（保留压力回收）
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

    const statePath = storageStatePath(userId);
    const context = await browser.newContext({
      ...(fs.existsSync(statePath) ? { storageState: statePath } : {}),
      acceptDownloads: true,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    const actionTimeout = Math.min(timeoutMs, 15_000);
    page.setDefaultTimeout(actionTimeout);

    for (const action of actions) {
      const stepStart = Date.now();
      try {
        switch (action.type) {
          case 'goto': {
            const u = assertHttpUrl(action.url);
            try {
              await page.goto(u.toString(), { waitUntil: 'domcontentloaded', timeout: Math.min(timeoutMs, 22_000) });
            } catch (navErr) {
              const hasBody = await page.evaluate(() => Boolean(document.body && document.body.innerText.trim())).catch(() => false);
              if (!hasBody) throw navErr;
            }
            // domcontentloaded 优先：不再无条件等 networkidle（聊天型页面会白等满 2.5 秒），
            // 只短等 load 尽力而为，后续动作靠 Playwright 自动等待元素就绪
            await page.waitForLoadState('load', { timeout: 1200 }).catch(() => {});
            result.finalUrl = page.url();
            result.title = await page.title().catch(() => '');
            result.results!.push({ type: 'goto', ok: true, ms: Date.now() - stepStart, finalUrl: result.finalUrl, title: result.title });
            break;
          }
          case 'click':
            await page.click(action.selector, { timeout: actionTimeout });
            result.results!.push({ type: 'click', ok: true, ms: Date.now() - stepStart });
            break;
          case 'fill':
            await page.fill(action.selector, action.value, { timeout: actionTimeout });
            result.results!.push({ type: 'fill', ok: true, ms: Date.now() - stepStart });
            break;
          case 'type':
            await page.type(action.selector, action.text, { timeout: actionTimeout });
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
            await page.waitForTimeout(Math.min(Number(action.ms) || 1000, 10_000));
            result.results!.push({ type: 'waitMs', ok: true, ms: Date.now() - stepStart });
            break;
          case 'extractText': {
            const text = action.selector
              ? await page.textContent(action.selector, { timeout: actionTimeout })
              : await page.evaluate(() => (document.body ? document.body.innerText : ''));
            result.results!.push({ type: 'extractText', ok: true, ms: Date.now() - stepStart, text: String(text || '').trim().slice(0, 8000) });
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
            result.results!.push({ type: 'download', ok: true, ms: Date.now() - stepStart, file: result.downloadPath, size });
            break;
          }
          case 'upload': {
            const abs = confinePath(userId, action.filePath);
            if (!fs.existsSync(abs)) throw new Error('ONE AI 没找到要上传的文件。');
            await page.setInputFiles(action.selector, abs);
            result.results!.push({ type: 'upload', ok: true, ms: Date.now() - stepStart });
            break;
          }
        }
        store.appendStep(task.id, {
          action: action.type,
          ok: true,
          durationMs: Date.now() - stepStart,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result.results!.push({ type: action.type, ok: false, ms: Date.now() - stepStart, error: message.slice(0, 300) });
        store.appendStep(task.id, {
          action: action.type,
          ok: false,
          detail: message,
          durationMs: Date.now() - stepStart,
        });
        throw err;
      }
    }

    // 保存登录状态（每用户独立文件，下次会话复用）
    await context.storageState({ path: statePath }).catch(() => undefined);
    await context.close().catch(() => undefined);
    result.ok = true;
    store.finishTask(task.id, {
      ok: true,
      detail: `真浏览器完成 ${actions.length} 步`,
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
    if (browser) await browser.close().catch(() => undefined);
    result.durationMs = Date.now() - startedAt;
  }
  return result;
}

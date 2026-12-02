/**
 * One Browser · 无头浏览器层（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * Boss 2026-11-30 定版：AI 干活只用 VPS 云端真 Chromium 一条路，假浏览器全删。
 * 本层不再启动网站服务器本机 Chromium（原 chromium-cli 本机引擎已删），
 * 截图与真渲染一律经 VPS 远程真浏览器（remoteBrowserScreenshot /
 * remoteBrowserRenderHtml）。VPS 未配置/不可达时诚实返回不可用，
 * 绝不拿本机或抓取冒充云端真浏览器。
 *
 * 开关 ONE_AGENT_BROWSER_HEADLESS==='1' 才启用（routes/capabilities 用）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractPageSnapshot, type PageSnapshot } from './snapshot.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import {
  remoteBrowserRenderHtml,
  remoteBrowserScreenshot,
  remoteContainerStatusCached,
} from '../agentWorkspace/remoteContainerRunner.ts';

let cachedChromiumBin: string | null | undefined;

/**
 * Discovers an installed Chromium / headless-shell binary on the local host
 * (used by server/agentBrowser/playwright.ts when local Playwright Chromium is available).
 */
export function findChromiumBinary(force = false): string | null {
  if (!force && cachedChromiumBin !== undefined) return cachedChromiumBin;
  const envBin = (process.env.ONE_AGENT_CHROMIUM_BIN || process.env.CHROMIUM_PATH || '').trim();
  if (envBin && fs.existsSync(envBin)) {
    cachedChromiumBin = envBin;
    return envBin;
  }
  const directCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const p of directCandidates) {
    if (fs.existsSync(p)) {
      cachedChromiumBin = p;
      return p;
    }
  }
  const pwRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH || '',
    '/ms-playwright',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/root/.cache/ms-playwright',
  ].filter(Boolean);
  for (const root of pwRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const dirs = fs.readdirSync(root).sort().reverse();
      for (const d of dirs) {
        if (d.startsWith('chromium_headless_shell-')) {
          const cand = path.join(root, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
          if (fs.existsSync(cand)) {
            cachedChromiumBin = cand;
            return cand;
          }
        }
        if (d.startsWith('chromium-')) {
          const cand = path.join(root, d, 'chrome-linux', 'chrome');
          if (fs.existsSync(cand)) {
            cachedChromiumBin = cand;
            return cand;
          }
        }
      }
    } catch {}
  }
  cachedChromiumBin = null;
  return null;
}

export interface HeadlessCapability {
  available: boolean;
  reason: string;
  engine?: 'remote-vps';
}

export interface ScreenshotResult {
  available: boolean;
  reason?: string;
  /** PNG 的 base64（仅 available 时有） */
  imageBase64?: string;
  url?: string;
}

export interface RenderSnapshotResult {
  available: boolean;
  reason?: string;
  snapshot?: PageSnapshot;
}

export function headlessEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_BROWSER_HEADLESS');
}

export function detectHeadless(): HeadlessCapability {
  if (!headlessEnabled()) {
    return { available: false, reason: '无头浏览器未开启（开关 ONE_AGENT_BROWSER_HEADLESS 未设为 1）' };
  }
  const remote = remoteContainerStatusCached();
  if (remote?.available) {
    return { available: true, reason: '可用（经 VPS 远程真浏览器）', engine: 'remote-vps' };
  }
  return {
    available: false,
    reason: 'VPS 云端真浏览器未配置或不可达，无头截图/真渲染不可用',
  };
}

/** 无头截图（经 VPS 远程真浏览器）。不可用时诚实降级，不伪造图片。 */
export async function headlessScreenshot(url: string, opts: { timeoutMs?: number } = {}): Promise<ScreenshotResult> {
  const cap = detectHeadless();
  if (!cap.available) return { available: false, reason: cap.reason };
  const r = await remoteBrowserScreenshot(url, opts.timeoutMs ?? 30_000);
  return r.ok && r.imageBase64
    ? { available: true, imageBase64: r.imageBase64, url }
    : { available: false, reason: r.ok ? '远程真浏览器没有返回图片。' : r.reason };
}

/** 真渲染（经 VPS 远程真浏览器执行页面 JS）后提取快照。不可用时诚实降级。 */
export async function headlessRenderSnapshot(url: string, opts: { timeoutMs?: number } = {}): Promise<RenderSnapshotResult> {
  const cap = detectHeadless();
  if (!cap.available) return { available: false, reason: cap.reason };
  const r = await remoteBrowserRenderHtml(url, opts.timeoutMs ?? 30_000);
  return r.ok && r.html
    ? { available: true, snapshot: extractPageSnapshot(r.html, url) }
    : { available: false, reason: r.ok ? '远程真浏览器没有返回页面内容。' : r.reason };
}

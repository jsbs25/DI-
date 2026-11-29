/**
 * One Browser · 无头浏览器可选层（ONE AUTONOMOUS INTELLIGENCE 任务 D）
 *
 * 结论（2026-11-28 沙箱实查）：当前环境无 chromium 二进制、无 playwright/
 * puppeteer 依赖 → 本层默认不可用，诚实降级返回 {available:false, reason}。
 *
 * 设计：不新增大依赖。若运行环境装有 Chromium 二进制（环境变量 CHROMIUM_PATH
 * 或系统 PATH），用其官方无头 CLI 实现：
 *   - screenshot：chromium --headless=new --screenshot=out.png <url>
 *   - renderSnapshot：chromium --headless=new --dump-dom <url> 后再提取快照
 * 开关 ONE_AGENT_BROWSER_HEADLESS==='1' 才启用；带超时与并发上限（默认 2）。
 *
 * 生产服务器（Enzonic 小机）落地条件（供 Boss 拍板，本任务不擅自安装）：
 *   - 需在服务器上安装 Chromium（Debian/Ubuntu: apt install chromium，或
 *     Playwright 自带浏览器约 150MB+）；小机内存/磁盘需预留，单实例峰值
 *     内存约 200–500MB，建议并发 ≤2；
 *   - 费用：软件本身免费（Chromium 开源 / Playwright MIT），成本只有服务器
 *     资源；若用托管无头浏览器服务则按量付费，不符合免费优先，不推荐；
 *   - Enzonic 若只有 NAT 端口、无完整系统权限，装不了系统包，需换可装包的
 *     VPS 或用 Docker 镜像（需 Docker 权限）——落地前需先确认服务器权限。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { extractPageSnapshot, type PageSnapshot } from './snapshot.ts';
import { isOneAiSwitchOn } from '../ai/oneAiSwitches.ts';
import {
  remoteBrowserRenderHtml,
  remoteBrowserScreenshot,
  remoteContainerStatusCached,
} from '../agentWorkspace/remoteContainerRunner.ts';

export interface HeadlessCapability {
  available: boolean;
  reason: string;
  engine?: 'chromium-cli' | 'remote-vps';
  binaryPath?: string;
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

const CANDIDATE_BINARIES = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  'chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
];

function findPlaywrightCachedChromium(): string | undefined {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    '/ms-playwright',
    path.join(process.env.HOME || '/root', '.cache', 'ms-playwright'),
  ].filter((d): d is string => Boolean(d && fs.existsSync(d)));
  for (const root of roots) {
    try {
      const entries = fs.readdirSync(root);
      for (const name of entries) {
        if (!/^chrom/i.test(name)) continue;
        const candidates = [
          path.join(root, name, 'chrome-linux', 'chrome'),
          path.join(root, name, 'chrome-linux64', 'chrome'),
          path.join(root, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(root, name, 'chrome-linux', 'headless_shell'),
          path.join(root, name, 'chrome-headless-shell'),
        ];
        for (const cand of candidates) {
          try {
            fs.accessSync(cand, fs.constants.X_OK);
            return cand;
          } catch { /* continue */ }
        }
      }
    } catch { /* ignore */ }
  }
  return undefined;
}

export function findChromiumBinary(): string | undefined {
  const fromEnv = (process.env.CHROMIUM_PATH || '').trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const cand of CANDIDATE_BINARIES) {
    if (cand.startsWith('/')) {
      try {
        fs.accessSync(cand, fs.constants.X_OK);
        return cand;
      } catch {
        continue;
      }
    }
    // PATH 查找：遍历 PATH 目录
    const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of dirs) {
      const p = path.join(dir, cand);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch { /* continue */ }
    }
  }
  return findPlaywrightCachedChromium();
}

export function headlessEnabled(): boolean {
  return isOneAiSwitchOn('ONE_AGENT_BROWSER_HEADLESS');
}

export function detectHeadless(): HeadlessCapability {
  if (!headlessEnabled()) {
    return { available: false, reason: '无头浏览器未开启（开关 ONE_AGENT_BROWSER_HEADLESS 未设为 1）' };
  }
  const binary = findChromiumBinary();
  if (!binary) {
    const remote = remoteContainerStatusCached();
    if (remote?.available) {
      return { available: true, reason: '可用（经 VPS 远程真浏览器）', engine: 'remote-vps' };
    }
    return {
      available: false,
      reason: '服务器上没有找到 Chromium 浏览器程序，无头截图/真渲染不可用；页面快照仍可走服务端抓取（不执行页面 JS）',
    };
  }
  return { available: true, reason: '可用', engine: 'chromium-cli', binaryPath: binary };
}

// 并发上限：避免小服务器被无头浏览器拖垮
const MAX_CONCURRENT = 2;
let running = 0;

function runChromium(args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    if (running >= MAX_CONCURRENT) {
      reject(new Error('无头浏览器正忙（并发已满），稍后再试'));
      return;
    }
    const cap = detectHeadless();
    if (!cap.available || !cap.binaryPath) {
      reject(new Error(cap.reason));
      return;
    }
    running += 1;
    const child = spawn(cap.binaryPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error(`无头浏览器超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); if (stdout.length > 5_000_000) stdout = stdout.slice(0, 5_000_000); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); if (stderr.length > 200_000) stderr = stderr.slice(0, 200_000); });
    child.on('error', (err) => { clearTimeout(timer); running -= 1; reject(err); });
    child.on('close', (code) => { clearTimeout(timer); running -= 1; resolve({ stdout, stderr, code }); });
  });
}

function baseArgs(): string[] {
  return ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,900'];
}

/** 无头截图。不可用时诚实降级，不伪造图片。 */
export async function headlessScreenshot(url: string, opts: { timeoutMs?: number } = {}): Promise<ScreenshotResult> {
  const cap = detectHeadless();
  if (cap.engine === 'remote-vps') {
    const r = await remoteBrowserScreenshot(url, opts.timeoutMs ?? 30_000);
    return r.ok && r.imageBase64
      ? { available: true, imageBase64: r.imageBase64, url }
      : { available: false, reason: r.ok ? '远程真浏览器没有返回图片。' : r.reason };
  }
  if (!cap.available) return { available: false, reason: cap.reason };
  const outFile = path.join(os.tmpdir(), `one-agent-shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`);
  try {
    const { code, stderr } = await runChromium(
      [...baseArgs(), `--screenshot=${outFile}`, url],
      opts.timeoutMs ?? 30_000,
    );
    if (code !== 0 || !fs.existsSync(outFile)) {
      return { available: false, reason: `截图失败：浏览器退出码 ${code ?? '未知'}${stderr ? `（${stderr.slice(0, 200)}）` : ''}` };
    }
    const buf = fs.readFileSync(outFile);
    return { available: true, imageBase64: buf.toString('base64'), url };
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : '截图失败' };
  } finally {
    try { fs.rmSync(outFile, { force: true }); } catch { /* ignore */ }
  }
}

/** 真渲染（执行页面 JS）后提取快照。不可用时诚实降级。 */
export async function headlessRenderSnapshot(url: string, opts: { timeoutMs?: number } = {}): Promise<RenderSnapshotResult> {
  const cap = detectHeadless();
  if (cap.engine === 'remote-vps') {
    const r = await remoteBrowserRenderHtml(url, opts.timeoutMs ?? 30_000);
    return r.ok && r.html
      ? { available: true, snapshot: extractPageSnapshot(r.html, url) }
      : { available: false, reason: r.ok ? '远程真浏览器没有返回页面内容。' : r.reason };
  }
  if (!cap.available) return { available: false, reason: cap.reason };
  try {
    const { stdout, code, stderr } = await runChromium(
      [...baseArgs(), '--dump-dom', url],
      opts.timeoutMs ?? 30_000,
    );
    if (code !== 0 || !stdout) {
      return { available: false, reason: `真渲染失败：浏览器退出码 ${code ?? '未知'}${stderr ? `（${stderr.slice(0, 200)}）` : ''}` };
    }
    return { available: true, snapshot: extractPageSnapshot(stdout, url) };
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : '真渲染失败' };
  }
}

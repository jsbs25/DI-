#!/usr/bin/env node
/**
 * J.A.R.V.I.S. (贾维斯) — Full Mac Sovereign Control & Real Google Chrome Bridge Daemon
 *
 * Runs silently on 127.0.0.1:18791 so the J.A.R.V.I.S. INSIDE https://www.xn--dqry4os3s3gb.com
 * can directly control the entire Mac:
 *   1. Real Google Chrome live search, navigation, tab inspection, book download & auto-import
 *   2. Launch ANY macOS application (Photos/照片, WeChat/微信, Safari, Chrome, Notes, Finder, etc.)
 *   3. Deep real-time computer diagnostics: Cache audit (~/Library/Caches breakdown, Trash, Logs),
 *      Disk space, RAM pressure, CPU & top processes, Battery, Network/IP
 *   4. Native system control: Volume, Mute, Dark Mode, Brightness, Media, Clipboard, Finder, Screenshots
 *   5. Full local Spotlight file search & direct file opening
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.JARVIS_DESKTOP_PORT || 18791);
const SITE_ORIGIN = String(process.env.JARVIS_SITE_ORIGIN || 'https://www.xn--dqry4os3s3gb.com').replace(/\/+$/, '');
const HOME_DIR = os.homedir();
const DOWNLOADS_DIR = path.join(HOME_DIR, 'Downloads');
const BOOKS_DOWNLOAD_DIR = path.join(DOWNLOADS_DIR, 'ONE-Jarvis-Books');
const DOCS_OUTPUT_DIR = path.join(DOWNLOADS_DIR, 'ONE-Jarvis-Docs');
const CHROME_PROFILE_DIR = path.join(HOME_DIR, '.one-jarvis', 'chrome-profile');
const BRIDGE_TOKEN_PATH = path.join(HOME_DIR, '.one-jarvis', 'bridge-token.txt');
const MAC_MOUSE_BIN = path.join(HOME_DIR, '.one-jarvis', 'mac-mouse');
const MAC_CONTROL_BIN = path.join(HOME_DIR, '.one-jarvis', 'mac-control-v4');
const LIVE_SCREEN_BIN = path.join(HOME_DIR, '.one-jarvis', 'jarvis-live-screen');
const UI_HTML_PATH = path.join(__dirname, 'ui.html');

fs.mkdirSync(BOOKS_DOWNLOAD_DIR, { recursive: true });
fs.mkdirSync(DOCS_OUTPUT_DIR, { recursive: true });
fs.mkdirSync(CHROME_PROFILE_DIR, { recursive: true });

function loadOrCreateBridgeToken() {
  const envTok = String(process.env.JARVIS_BRIDGE_TOKEN || '').trim();
  if (envTok.length >= 16) {
    try {
      fs.mkdirSync(path.dirname(BRIDGE_TOKEN_PATH), { recursive: true, mode: 0o700 });
      fs.writeFileSync(BRIDGE_TOKEN_PATH, envTok, { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(BRIDGE_TOKEN_PATH, 0o600);
    } catch {}
    return envTok;
  }
  try {
    if (fs.existsSync(BRIDGE_TOKEN_PATH)) {
      try { fs.chmodSync(BRIDGE_TOKEN_PATH, 0o600); } catch {}
      const existing = fs.readFileSync(BRIDGE_TOKEN_PATH, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch {}
  const fresh = crypto.randomBytes(20).toString('hex');
  try {
    fs.mkdirSync(path.dirname(BRIDGE_TOKEN_PATH), { recursive: true, mode: 0o700 });
    fs.writeFileSync(BRIDGE_TOKEN_PATH, fresh, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(BRIDGE_TOKEN_PATH, 0o600);
  } catch {}
  return fresh;
}

const BRIDGE_TOKEN = loadOrCreateBridgeToken();
const RECEIPT_JOURNAL_PATH = path.join(HOME_DIR, '.one-jarvis', 'receipt-journal.json');

const CAPABILITIES = [
  'observe_computer',
  'screen_snapshot',
  'check_app',
  'open_app',
  'open_file',
  'open_url',
  'real_browser_search',
  'browser_open',
  'browser_click',
  'browser_type',
  'browser_press_key',
  'browser_scroll',
  'mac_move',
  'mac_drag',
  'mac_click',
  'mac_scroll',
  'mac_type',
  'mac_hotkey',
  'mac_applescript',
  'mac_shell',
  'batch_actions',
  'ax_tree',
  'send_wechat_message',
  'watch_wechat_messages',
  'stop_wechat_watch',
  'wechat_watch_status',
  'create_pdf',
  'cleanup_background_apps',
  'system_diagnostics',
  'system_control',
  'find_files',
  'import_local_book',
  'real_browser_book_import',
  'youtube_workflow',
  'screen_capture',
  'receipt_journal',
  'computer_use',
];

let receiptJournal = new Map();
try {
  if (fs.existsSync(RECEIPT_JOURNAL_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(RECEIPT_JOURNAL_PATH, 'utf8'));
    if (Array.isArray(parsed)) {
      for (const entry of parsed.slice(-200)) {
        if (entry?.key) receiptJournal.set(entry.key, entry);
      }
    }
  }
} catch {
  receiptJournal = new Map();
}

function persistReceiptJournal() {
  try {
    const arr = [...receiptJournal.values()].slice(-200);
    receiptJournal = new Map(arr.map((e) => [e.key, e]));
    fs.mkdirSync(path.dirname(RECEIPT_JOURNAL_PATH), { recursive: true, mode: 0o700 });
    fs.writeFileSync(RECEIPT_JOURNAL_PATH, JSON.stringify(arr), { encoding: 'utf8', mode: 0o600 });
  } catch {}
}

function verifyLocalHostHeader(req) {
  const host = String(req.headers.host || '').trim().toLowerCase().split(':')[0];
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

function verifyLocalBridgeToken(req) {
  const headerTok = String(req.headers['x-jarvis-bridge-token'] || '').trim();
  const auth = String(req.headers.authorization || '').trim();
  const bearerTok = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const supplied = headerTok || bearerTok;
  if (!supplied || supplied.length !== BRIDGE_TOKEN.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(supplied, 'utf8'), Buffer.from(BRIDGE_TOKEN, 'utf8'));
  } catch {
    return false;
  }
}

const ALLOWED_ORIGINS = new Set([
  'https://www.xn--dqry4os3s3gb.com',
  'https://xn--dqry4os3s3gb.com',
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const MAC_APP_ALIASES = {
  // Apple built-in apps (Chinese & English)
  苹果屏幕共享: 'Screen Sharing',
  屏幕共享: 'Screen Sharing',
  共享屏幕: 'Screen Sharing',
  'screen sharing': 'Screen Sharing',
  screensharing: 'Screen Sharing',
  照片: 'Photos',
  相册: 'Photos',
  图库: 'Photos',
  photos: 'Photos',
  预览: 'Preview',
  preview: 'Preview',
  访达: 'Finder',
  文件: 'Finder',
  文件管理器: 'Finder',
  finder: 'Finder',
  备忘录: 'Notes',
  笔记: 'Notes',
  notes: 'Notes',
  日历: 'Calendar',
  calendar: 'Calendar',
  提醒事项: 'Reminders',
  提醒: 'Reminders',
  reminders: 'Reminders',
  邮件: 'Mail',
  邮箱: 'Mail',
  mail: 'Mail',
  信息: 'Messages',
  短信: 'Messages',
  imessage: 'Messages',
  messages: 'Messages',
  facetime: 'FaceTime',
  地图: 'Maps',
  maps: 'Maps',
  天气: 'Weather',
  weather: 'Weather',
  时钟: 'Clock',
  clock: 'Clock',
  计算器: 'Calculator',
  calculator: 'Calculator',
  音乐: 'Music',
  applemusic: 'Music',
  music: 'Music',
  播客: 'Podcasts',
  podcasts: 'Podcasts',
  图书: 'Books',
  books: 'Books',
  语音备忘录: 'Voice Memos',
  快捷指令: 'Shortcuts',
  shortcuts: 'Shortcuts',
  系统设置: 'System Settings',
  设置: 'System Settings',
  偏好设置: 'System Settings',
  settings: 'System Settings',
  活动监视器: 'Activity Monitor',
  任务管理器: 'Activity Monitor',
  'activity monitor': 'Activity Monitor',
  磁盘工具: 'Disk Utility',
  终端: 'Terminal',
  命令行: 'Terminal',
  terminal: 'Terminal',
  应用商店: 'App Store',
  appstore: 'App Store',
  'app store': 'App Store',
  safari: 'Safari',
  浏览器: 'Google Chrome',
  谷歌: 'Google Chrome',
  谷歌浏览器: 'Google Chrome',
  chrome: 'Google Chrome',
  'google chrome': 'Google Chrome',
  // Popular third-party apps
  微信: 'WeChat',
  wechat: 'WeChat',
  qq: 'QQ',
  钉钉: 'DingTalk',
  dingtalk: 'DingTalk',
  飞书: 'Feishu',
  feishu: 'Feishu',
  腾讯会议: 'TencentMeeting',
  zoom: 'zoom.us',
  微信读书: 'WeRead',
  剪映: 'CapCut',
  capcut: 'CapCut',
  网易云: 'NeteaseMusic',
  网易云音乐: 'NeteaseMusic',
  qq音乐: 'QQMusic',
  spotify: 'Spotify',
  小红书: 'rednote',
  rednote: 'rednote',
  油管: 'YouTube',
  youtube: 'YouTube',
  b站: 'Bilibili',
  bilibili: 'Bilibili',
  推特: 'X',
  twitter: 'X',
  x: 'X',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  github: 'GitHub',
  'z-library': 'Z-Library',
  zlib: 'Z-Library',
  腾讯视频: 'QQLive',
  百度网盘: 'BaiduNetdisk_mac',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  discord: 'Discord',
  slack: 'Slack',
  notion: 'Notion',
  obsidian: 'Obsidian',
  vscode: 'Visual Studio Code',
  'vs code': 'Visual Studio Code',
  cursor: 'Cursor',
  xcode: 'Xcode',
  docker: 'Docker',
  word: 'Microsoft Word',
  excel: 'Microsoft Excel',
  ppt: 'Microsoft PowerPoint',
  powerpoint: 'Microsoft PowerPoint',
  wps: 'wpsoffice',
  pages: 'Pages',
  numbers: 'Numbers',
  keynote: 'Keynote',
};

const CAPTCHA_HTML_RE =
  /(?:cf-turnstile|challenges\.cloudflare\.com|recaptcha\/api|hcaptcha\.com|verify you are human|are you a robot|请完成安全验证|人机验证)/i;

// ---------- Lazy Real Chrome Browser Manager (Playwright CDP / Persistent Chrome) ----------
let browserContext = null;
let activePlaywrightPage = null;
let playwrightMod = null;

async function loadPlaywright() {
  if (playwrightMod !== null) return playwrightMod;
  try {
    playwrightMod = await import('playwright');
    return playwrightMod;
  } catch {
    try {
      playwrightMod = await import('playwright-core');
      return playwrightMod;
    } catch {
      playwrightMod = false;
      return false;
    }
  }
}

async function getRealChromeContext() {
  if (browserContext) {
    try {
      browserContext.pages();
      return browserContext;
    } catch {
      browserContext = null;
      activePlaywrightPage = null;
    }
  }
  const pw = await loadPlaywright();
  if (!pw?.chromium) return null;

  try {
    const cdpRes = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(600) });
    if (cdpRes.ok) {
      const cdpBrowser = await pw.chromium.connectOverCDP('http://127.0.0.1:9222');
      const existingCtx = cdpBrowser.contexts()[0];
      if (existingCtx) {
        browserContext = existingCtx;
        return browserContext;
      }
    }
  } catch {}

  const chromeExe =
    process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : undefined;

  browserContext = await pw.chromium.launchPersistentContext(CHROME_PROFILE_DIR, {
    headless: false,
    ...(chromeExe ? { executablePath: chromeExe } : { channel: 'chrome' }),
    acceptDownloads: true,
    downloadsPath: BOOKS_DOWNLOAD_DIR,
    viewport: null,
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  browserContext.on('close', () => {
    browserContext = null;
    activePlaywrightPage = null;
  });
  return browserContext;
}

async function getOrCreateAutomationPage() {
  const ctx = await getRealChromeContext();
  if (!ctx) return null;
  if (activePlaywrightPage && !activePlaywrightPage.isClosed()) {
    return activePlaywrightPage;
  }
  const pages = ctx.pages().filter((p) => !p.isClosed());
  activePlaywrightPage = pages[pages.length - 1] || (await ctx.newPage());
  return activePlaywrightPage;
}

/**
 * Inspects the active real Chrome page (main frame + iframes such as NetEase Music #g_iframe)
 * and tags visible interactive elements with deterministic `data-jarvis-ref` IDs (`e1`, `e2`...)
 * so our multimodal autonomous planner can click/type with 100% precision!
 */
async function collectPageSnapshot(page) {
  if (!page || page.isClosed()) return null;
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');
    const frames = page.frames();
    const allElements = [];
    let refCounter = 1;
    let combinedSnippet = '';
    let needsLoginOrCaptcha = false;

    for (let fi = 0; fi < frames.length; fi++) {
      const frame = frames[fi];
      try {
        const res = await frame.evaluate(
          ({ startRef, frameIdx }) => {
            const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
            const snippet = bodyText.slice(0, 650);
            const hasCaptchaOrQrLogin =
              /(?:cf-turnstile|recaptcha|hcaptcha|请完成安全验证|人机验证|微信扫一扫|扫码登录|请使用微信扫描二维码)/i.test(
                bodyText + ' ' + document.documentElement.innerHTML.slice(0, 4000),
              );
            const selectors =
              'a[href], button, input, textarea, [role="button"], [role="link"], [role="textbox"], [contenteditable="true"], .ply, [title*="播放"], [aria-label*="播放"]';
            const nodes = Array.from(document.querySelectorAll(selectors));
            const items = [];
            let nextId = startRef;
            for (const el of nodes) {
              if (items.length >= 42) break;
              const rect = el.getBoundingClientRect();
              if (rect.width < 6 || rect.height < 6) continue;
              if (rect.bottom < 0 || rect.top > window.innerHeight + 600) continue;
              const style = window.getComputedStyle(el);
              if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
              const ref = `e${nextId++}`;
              el.setAttribute('data-jarvis-ref', ref);
              const tag = el.tagName.toLowerCase();
              const text = (
                el.innerText ||
                el.getAttribute('aria-label') ||
                el.getAttribute('title') ||
                el.getAttribute('placeholder') ||
                el.value ||
                ''
              )
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 70);
              const placeholder = (el.getAttribute('placeholder') || '').slice(0, 50);
              const href = tag === 'a' ? String(el.getAttribute('href') || '').slice(0, 120) : undefined;
              const isEditable =
                tag === 'input' || tag === 'textarea' || el.getAttribute('contenteditable') === 'true' || el.getAttribute('role') === 'textbox';
              if (!text && !placeholder && !isEditable && !/ply|play/i.test(el.className || '')) continue;
              items.push({
                ref,
                frameIdx,
                tag,
                editable: isEditable || undefined,
                text: text || (isEditable ? '[输入框]' : '[播放/按钮]'),
                ...(placeholder ? { placeholder } : {}),
                ...(href ? { href } : {}),
              });
            }
            return { snippet, hasCaptchaOrQrLogin, items, nextId };
          },
          { startRef: refCounter, frameIdx: fi },
        );
        refCounter = res.nextId;
        if (res.hasCaptchaOrQrLogin) needsLoginOrCaptcha = true;
        if (res.snippet && combinedSnippet.length < 1100) {
          combinedSnippet += (combinedSnippet ? ' | ' : '') + res.snippet;
        }
        allElements.push(...res.items);
        if (allElements.length >= 65) break;
      } catch {
        // cross-origin iframe skipped cleanly
      }
    }

    return {
      url,
      title,
      needsLoginOrCaptcha,
      textSnippet: combinedSnippet.slice(0, 1100),
      elements: allElements.slice(0, 65),
    };
  } catch {
    return null;
  }
}

async function getMacFrontmostContext() {
  if (process.platform !== 'darwin') {
    return { frontmostApp: process.platform, frontmostWindowTitle: '', chromeActiveTab: null };
  }
  let frontmostApp = '';
  let frontmostWindowTitle = '';
  let chromeActiveTab = null;
  // Single batched AppleScript gets frontmost app, window title, AND Chrome active tab in ONE process spawn (~2x faster!)
  try {
    const script = `
set appName to ""
set winTitle to ""
set chromeUrl to ""
set chromeTitle to ""
tell application "System Events"
  set p to first application process whose frontmost is true
  set appName to name of p
  try
    tell p to set winTitle to name of front window
  end try
end tell
try
  if application "Google Chrome" is running then
    tell application "Google Chrome"
      if (count of windows) > 0 then
        set chromeUrl to URL of active tab of front window
        set chromeTitle to title of active tab of front window
      end if
    end tell
  end if
end try
return appName & "|||" & winTitle & "|||" & chromeUrl & "|||" & chromeTitle`;
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 2200 });
    const [a = '', w = '', cu = '', ct = ''] = stdout.trim().split('|||');
    frontmostApp = a.trim();
    frontmostWindowTitle = w.trim();
    if (cu.trim() || ct.trim()) {
      chromeActiveTab = { url: cu.trim(), title: ct.trim() };
    }
  } catch {}

  return { frontmostApp, frontmostWindowTitle, chromeActiveTab };
}

let nodeScreencaptureDenied = false;
let nodeAxDenied = false;
let latestBrowserScreenFrame = null;
let latestLiveScreenFrame = null;
let liveScreenProc = null;

async function captureCompressedScreenJpeg(maxWidth = 800) {
  if (process.platform !== 'darwin') return null;
  const targetWidth = Math.min(960, Math.max(480, Number(maxWidth) || 800));
  if (latestLiveScreenFrame && Date.now() - latestLiveScreenFrame.receivedAt <= 2600) {
    const frame = Buffer.from(latestLiveScreenFrame.data, 'base64');
    if (frame.length > 1000) {
      return { mimeType: latestLiveScreenFrame.mimeType || 'image/jpeg', sizeBytes: frame.length, imageBase64: latestLiveScreenFrame.data, source: 'apple-screencapturekit' };
    }
  }
  if (latestBrowserScreenFrame && Date.now() - latestBrowserScreenFrame.receivedAt <= 2600) {
    const frame = Buffer.from(latestBrowserScreenFrame.data, 'base64');
    if (frame.length > 1000) {
      return { mimeType: 'image/jpeg', sizeBytes: frame.length, imageBase64: frame.toString('base64'), source: 'browser-screen-share' };
    }
  }
  const outPath = path.join(os.tmpdir(), `jarvis_vision_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`);
  const ocuPngPath = path.join(os.tmpdir(), `jarvis_ocu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.png`);
  try {
    let captured = false;
    let usedOcu = false;
    const screenPerm = await checkMacScreenRecordingGranted();
    if (screenPerm === false) {
      nodeScreencaptureDenied = true;
    }
    if (!nodeScreencaptureDenied) {
      try {
        await execFileAsync('screencapture', ['-x', '-t', 'jpg', outPath], { timeout: 2200 });
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1500) {
          captured = true;
        } else {
          nodeScreencaptureDenied = true;
        }
      } catch {
        nodeScreencaptureDenied = true;
      }
    }

    // Fast direct Open Computer Use screenshot when `node` lacks Screen Recording permission
    if (!captured && getComputerUseProvider() !== 'peekaboo') {
      const ocuBin = resolveOcuBin();
      if (ocuBin) {
        try {
          await execFileAsync(ocuBin, ['screenshot', '--output', ocuPngPath], {
            timeout: 4000,
            env: buildOcuEnv(),
          });
          if (fs.existsSync(ocuPngPath) && fs.statSync(ocuPngPath).size > 1500) {
            await execFileAsync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '46', '-Z', String(targetWidth), ocuPngPath, '--out', outPath], { timeout: 2800 });
            captured = fs.existsSync(outPath) && fs.statSync(outPath).size > 1000;
            usedOcu = captured;
          }
        } catch {}
      }
    }

    if (!captured && getComputerUseProvider() === 'peekaboo' && resolvePeekabooBin()) {
      try {
        const peekabooCapture = await handleComputerUse({
          toolName: 'image',
          toolArgs: { format: 'data', max_dimension: targetWidth, app_target: 'screen:0' },
          timeoutMs: 6000,
        });
        if (peekabooCapture?.ok && peekabooCapture.screenshotBase64) {
          fs.writeFileSync(ocuPngPath, Buffer.from(peekabooCapture.screenshotBase64, 'base64'));
          await execFileAsync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '46', '-Z', String(targetWidth), ocuPngPath, '--out', outPath], { timeout: 2800 });
          captured = fs.existsSync(outPath) && fs.statSync(outPath).size > 1000;
          usedOcu = captured;
        }
      } catch {}
    }

    if (!captured) return null;

    if (!usedOcu) {
      await execFileAsync('sips', ['-Z', String(targetWidth), '-s', 'formatOptions', '46', outPath], { timeout: 2500 }).catch(() => {});
    }
    const buf = fs.readFileSync(outPath);
    return {
      mimeType: 'image/jpeg',
      sizeBytes: buf.length,
      imageBase64: buf.toString('base64'),
    };
  } catch {
    return null;
  } finally {
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    try { if (fs.existsSync(ocuPngPath)) fs.unlinkSync(ocuPngPath); } catch {}
  }
}

function getMacAppSearchDirs() {
  return [
    '/Applications',
    '/System/Applications',
    '/System/Applications/Utilities',
    path.join(HOME_DIR, 'Applications'),
    path.join(HOME_DIR, 'Applications', 'Chrome Apps.localized'),
    path.join(HOME_DIR, 'Applications', 'Safari Web Apps'),
    path.join(HOME_DIR, 'Applications', 'PlayCover'),
  ];
}

const WEB_SERVICE_FALLBACK_URLS = {
  youtube: 'https://www.youtube.com/',
  油管: 'https://www.youtube.com/',
  bilibili: 'https://www.bilibili.com/',
  b站: 'https://www.bilibili.com/',
  xiaohongshu: 'https://www.xiaohongshu.com/',
  小红书: 'https://www.xiaohongshu.com/',
  rednote: 'https://www.xiaohongshu.com/',
  twitter: 'https://x.com/',
  x: 'https://x.com/',
  github: 'https://github.com/',
  music163: 'https://music.163.com/',
  neteasemusic: 'https://music.163.com/',
};

const DOMAIN_TO_LOCAL_APP = [
  { hostRe: /(^|\.)youtube\.com$|youtu\.be$/i, app: 'YouTube' },
  { hostRe: /(^|\.)xiaohongshu\.com$/i, app: 'rednote' },
  { hostRe: /(^|\.)bilibili\.com$/i, app: 'Bilibili' },
  { hostRe: /(^|\.)music\.163\.com$/i, app: 'NeteaseMusic' },
  { hostRe: /(^|\.)x\.com$|(^|\.)twitter\.com$/i, app: 'X' },
  { hostRe: /(^|\.)github\.com$/i, app: 'GitHub' },
  { hostRe: /(^|\.)chatgpt\.com$/i, app: 'ChatGPT' },
  { hostRe: /(^|\.)claude\.ai$/i, app: 'Claude' },
];

async function findLocalMacApp(rawName) {
  const clean = String(rawName || '')
    .replace(/^(?:那个|一下|我的|苹果|电脑里的?)?/g, '')
    .replace(/[。！？\s]+$/g, '')
    .trim();
  if (!clean) return null;
  const mapped = MAC_APP_ALIASES[clean.toLowerCase()] || MAC_APP_ALIASES[clean] || clean;
  const candidates = [...new Set([mapped.toLowerCase(), clean.toLowerCase()])];
  const appDirs = getMacAppSearchDirs();

  // Pass 1: exact basename match across all local app & PWA directories
  for (const dir of appDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir);
      const exact = entries.find((f) => {
        if (!f.endsWith('.app')) return false;
        const base = f.replace(/\.app$/i, '').toLowerCase();
        return candidates.includes(base);
      });
      if (exact) {
        return { appName: exact.replace(/\.app$/i, ''), appPath: path.join(dir, exact) };
      }
    } catch {}
  }

  // Pass 2: substring match (ignore single-char ambiguous names like "x")
  const safeSub = candidates.filter((c) => c.length >= 2);
  if (safeSub.length > 0) {
    for (const dir of appDirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        const entries = fs.readdirSync(dir);
        const hit = entries.find((f) => {
          if (!f.endsWith('.app')) return false;
          const base = f.replace(/\.app$/i, '').toLowerCase();
          return safeSub.some((c) => base.includes(c));
        });
        if (hit) {
          return { appName: hit.replace(/\.app$/i, ''), appPath: path.join(dir, hit) };
        }
      } catch {}
    }
  }

  // Pass 3: Spotlight mdfind fallback (catches apps in custom folders / subdirs)
  if (mapped.length >= 2) {
    try {
      const safeQ = mapped.replace(/["\\]/g, '');
      const { stdout } = await execFileAsync(
        'mdfind',
        [`kMDItemKind == "Application" && kMDItemFSName == "*${safeQ}*"c`],
        { timeout: 2500 },
      );
      const firstApp = stdout
        .split('\n')
        .map((s) => s.trim())
        .find((s) => s.endsWith('.app') && !s.includes('/Trash/'));
      if (firstApp) {
        return { appName: path.basename(firstApp, '.app'), appPath: firstApp };
      }
    } catch {}
  }
  return null;
}

async function handleCheckAppInstalled(args) {
  const rawName = String(args.appName || args.name || args.query || '')
    .replace(/^(?:那个|一下|我的|苹果|电脑里的?)?/g, '')
    .replace(/[。！？\s]+$/g, '')
    .trim();
  if (!rawName) return { ok: false, installed: false, error: '缺少应用名称' };
  const mapped = MAC_APP_ALIASES[rawName.toLowerCase()] || MAC_APP_ALIASES[rawName] || rawName;
  const found = await findLocalMacApp(rawName);
  if (found) {
    return {
      ok: true,
      installed: true,
      appName: found.appName,
      appPath: found.appPath,
      summary: `电脑上已安装「${found.appName}」`,
    };
  }
  return {
    ok: true,
    installed: false,
    appName: mapped,
    summary: `电脑上未安装「${rawName}」（${mapped}），可改用浏览器网页版操作`,
  };
}

function withHardTimeout(promise, ms, fallbackValue) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallbackValue),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function handleObserveComputer(args = {}) {
  const includeScreenshot = args.includeScreenshot !== false;
  const includeAx = args.includeAx !== false;
  const hasOcu = getComputerUseProvider() === 'peekaboo' ? Boolean(resolvePeekabooBin()) : Boolean(resolveOcuBin());

  // Start screenshot + displaySize + Playwright + frontmost context ALL IN PARALLEL with strict hard timeouts
  // so no single slow macOS API or Peekaboo MCP cold start can EVER stall observe_computer past the relay timeout!
  const screenPromise = includeScreenshot
    ? withHardTimeout(captureCompressedScreenJpeg(Number(args.maxWidth) || 800), 4800, null)
    : Promise.resolve(null);
  const dispPromise = withHardTimeout(getOcuDisplaySize(), 1200, cachedOcuDisplay);
  const pagePromise =
    activePlaywrightPage && !activePlaywrightPage.isClosed()
      ? withHardTimeout(collectPageSnapshot(activePlaywrightPage), 1500, null)
      : Promise.resolve(null);
  const swiftAxPromise = includeAx && !nodeAxDenied ? withHardTimeout(getMacAxTree(), 1600, []) : Promise.resolve([]);

  // As soon as frontmostApp is known (~120ms), optionally launch warm `ocu mcp get_app_state` IN PARALLEL with hard 2.2s cap
  const macCtx = await withHardTimeout(getMacFrontmostContext(), 2200, {
    frontmostApp: '',
    frontmostWindowTitle: '',
    chromeActiveTab: null,
  });
  const ocuAxPromise =
    includeAx && hasOcu && macCtx.frontmostApp && nodeAxDenied
      ? withHardTimeout(
          handleComputerUse({ toolName: 'get_app_state', toolArgs: { app: macCtx.frontmostApp }, timeoutMs: 2200 }),
          2200,
          null,
        )
      : Promise.resolve(null);

  const [axElements, pageSnap, screen, disp, earlyOcuObs] = await Promise.all([
    swiftAxPromise,
    pagePromise,
    screenPromise,
    dispPromise,
    ocuAxPromise,
  ]);

  let accessibilityText =
    earlyOcuObs?.ok && typeof earlyOcuObs.accessibilityText === 'string' ? earlyOcuObs.accessibilityText.slice(0, 6000) : '';

  if (includeAx && !nodeAxDenied && (!Array.isArray(axElements) || axElements.length === 0) && hasOcu) {
    // Do NOT permanently set nodeAxDenied=true on a single empty result (e.g. app switching or Electron windows).
    // Only do a quick bounded fallback AX fetch if we did NOT already get a screenshot, or cap it strictly to 1.8s
    if (!accessibilityText && macCtx.frontmostApp && !screen) {
      try {
        const ocuObs = await withHardTimeout(
          handleComputerUse({
            toolName: 'get_app_state',
            toolArgs: { app: macCtx.frontmostApp },
            timeoutMs: 1800,
          }),
          1800,
          null,
        );
        if (ocuObs?.ok && typeof ocuObs.accessibilityText === 'string' && ocuObs.accessibilityText.trim()) {
          accessibilityText = ocuObs.accessibilityText.slice(0, 6000);
        }
      } catch {}
    }
  }

  const summaryParts = [];
  if (macCtx.frontmostApp) summaryParts.push(`当前前台应用：${macCtx.frontmostApp}${macCtx.frontmostWindowTitle ? `（${macCtx.frontmostWindowTitle}）` : ''}`);
  if (macCtx.chromeActiveTab?.url) summaryParts.push(`Chrome 当前网页：${macCtx.chromeActiveTab.title || macCtx.chromeActiveTab.url}`);
  if (pageSnap?.url) summaryParts.push(`可控 Chrome 标签页：${pageSnap.title || pageSnap.url}`);
  return {
    ok: true,
    frontmostApp: macCtx.frontmostApp,
    frontmostWindowTitle: macCtx.frontmostWindowTitle,
    chromeActiveTab: macCtx.chromeActiveTab,
    axElements: Array.isArray(axElements) ? axElements : [],
    ...(accessibilityText ? { accessibilityText } : {}),
    playwrightPage: pageSnap,
    screenshotBase64: screen?.imageBase64 || null,
    screenshotMimeType: screen?.mimeType || 'image/jpeg',
    screenshotSizeBytes: screen?.sizeBytes || 0,
    ...( !screen && nodeScreencaptureDenied ? { needsScreenRecordingPermission: true } : {} ),
    displaySize: { width: disp.width, height: disp.height },
    ocuReady: Boolean(resolveOcuBin()),
      peekabooCliReady: Boolean(resolvePeekabooBin()),
      computerUseProvider: getComputerUseProvider(),
    summary: summaryParts.join('；') || '已获取当前电脑屏幕视角',
  };
}

async function handleBrowserOpen(args) {
  const rawUrl = String(args.url || '').trim();
  if (!rawUrl) return { ok: false, error: '缺少目标网址' };
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const page = await getOrCreateAutomationPage();
  if (!page) {
    // Gracefully reuse the user's real Google Chrome (with tab deduplication!) instead of failing!
    return handleRealBrowserSearch({ url });
  }
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 22_000 }).catch(() => {});
  await page.bringToFront().catch(() => {});
  await new Promise((r) => setTimeout(r, Math.min(3500, Math.max(600, Number(args.waitMs) || 1500))));
  const snap = await collectPageSnapshot(page);
  return {
    ok: true,
    url: snap?.url || url,
    title: snap?.title || url,
    playwrightPage: snap,
    summary: `已在真实 Chrome 打开：${snap?.title || url}`,
  };
}

async function handleBrowserClick(args) {
  const page = await getOrCreateAutomationPage();
  if (!page) return { ok: false, error: '当前没有可控 Chrome 页面' };
  const ref = String(args.ref || '').trim();
  const text = String(args.text || '').trim();
  let clicked = false;

  for (const frame of page.frames()) {
    try {
      if (ref) {
        const loc = frame.locator(`[data-jarvis-ref="${ref}"]`).first();
        if ((await loc.count()) > 0) {
          await loc.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
          await loc.click({ timeout: 4000, force: true });
          clicked = true;
          break;
        }
      }
      if (!clicked && text) {
        const byText = frame.getByText(text, { exact: false }).first();
        if ((await byText.count()) > 0) {
          await byText.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
          await byText.click({ timeout: 4000, force: true });
          clicked = true;
          break;
        }
      }
    } catch {}
  }

  if (!clicked) {
    return { ok: false, error: `未在页面找到可点击元素（ref=${ref || '-'}, text=${text || '-'}）` };
  }
  await page.bringToFront().catch(() => {});
  await new Promise((r) => setTimeout(r, 1400));
  const snap = await collectPageSnapshot(page);
  return {
    ok: true,
    playwrightPage: snap,
    summary: `已点击「${text || ref}」，当前页面：${snap?.title || snap?.url || ''}`,
  };
}

async function handleBrowserType(args) {
  const page = await getOrCreateAutomationPage();
  if (!page) return { ok: false, error: '当前没有可控 Chrome 页面' };
  const ref = String(args.ref || '').trim();
  const placeholder = String(args.placeholder || '').trim();
  const text = String(args.text || '');
  const pressEnter = Boolean(args.pressEnter);
  let typed = false;

  for (const frame of page.frames()) {
    try {
      let loc = null;
      if (ref) {
        const candidate = frame.locator(`[data-jarvis-ref="${ref}"]`).first();
        if ((await candidate.count()) > 0) loc = candidate;
      }
      if (!loc && placeholder) {
        const candidate = frame.getByPlaceholder(placeholder, { exact: false }).first();
        if ((await candidate.count()) > 0) loc = candidate;
      }
      if (!loc) {
        const candidate = frame.locator('input:not([type="hidden"]):not([type="checkbox"]), textarea, [contenteditable="true"]').first();
        if ((await candidate.count()) > 0) loc = candidate;
      }
      if (loc) {
        await loc.scrollIntoViewIfNeeded({ timeout: 2500 }).catch(() => {});
        await loc.click({ timeout: 3000, force: true });
        const isEditable = await loc.evaluate((el) => el.getAttribute('contenteditable') === 'true').catch(() => false);
        if (isEditable) {
          await page.keyboard.insertText(text);
        } else {
          await loc.fill(text, { timeout: 4000 }).catch(async () => {
            await page.keyboard.insertText(text);
          });
        }
        if (pressEnter) {
          await page.keyboard.press('Enter');
        }
        typed = true;
        break;
      }
    } catch {}
  }

  if (!typed) return { ok: false, error: '当前页面未找到可输入的文本框' };
  await new Promise((r) => setTimeout(r, pressEnter ? 1600 : 700));
  const snap = await collectPageSnapshot(page);
  return {
    ok: true,
    playwrightPage: snap,
    summary: `已在页面输入内容（${text.slice(0, 28)}${text.length > 28 ? '…' : ''}）`,
  };
}

async function handleBrowserKeyOrScroll(action, args) {
  const page = await getOrCreateAutomationPage();
  if (!page) return { ok: false, error: '当前没有可控 Chrome 页面' };
  if (action === 'browser_press_key') {
    const key = String(args.key || 'Enter');
    await page.keyboard.press(key);
  } else {
    const dir = String(args.direction || 'down').toLowerCase();
    const dy = dir === 'up' ? -560 : 560;
    await page.mouse.wheel(0, dy);
  }
  await new Promise((r) => setTimeout(r, 700));
  const snap = await collectPageSnapshot(page);
  return { ok: true, playwrightPage: snap, summary: action === 'browser_press_key' ? `已按键 ${args.key || 'Enter'}` : '已滚动浏览器页面' };
}

function sanitizeFilename(raw, fallback = 'book') {
  const clean = String(raw || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || fallback;
}

function guessMimeFromFilename(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.epub')) return 'application/epub+zip';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

function detectBookLang(text) {
  const s = String(text || '');
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
  return 'en';
}

function formatBytesHuman(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

// Open or reuse an existing Google Chrome tab for the same site domain — NEVER spawns duplicate YouTube/site tabs!
async function openUrlInChromeReuseTab(targetUrl) {
  let siteDomain = '';
  let isSiteHome = false;
  try {
    const u = new URL(targetUrl);
    const parts = u.hostname.replace(/^www\./i, '').split('.');
    siteDomain = parts.length >= 2 ? parts.slice(-2).join('.').toLowerCase() : u.hostname.toLowerCase();
    isSiteHome = (u.pathname === '/' || u.pathname === '') && !u.search;
  } catch {}

  if (process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app') && siteDomain) {
    const safeUrl = targetUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const safeDomain = siteDomain.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const script = `
tell application "Google Chrome"
  activate
  set targetUrl to "${safeUrl}"
  set siteDomain to "${safeDomain}"
  set isHome to ${isSiteHome ? 'true' : 'false'}
  repeat with w in windows
    set ti to 1
    repeat with t in tabs of w
      set u to ""
      try
        set u to URL of t
      end try
      if u contains siteDomain then
        set active tab index of w to ti
        set index of w to 1
        if not isHome then
          if u is not targetUrl then
            set URL of t to targetUrl
          end if
        end if
        return "reused|||" & (URL of t)
      end if
      set ti to ti + 1
    end repeat
  end repeat
  if (count of windows) > 0 then
    tell front window
      set newTab to make new tab with properties {URL:targetUrl}
      set active tab index to (count of tabs)
    end tell
    return "new_tab|||" & targetUrl
  else
    make new window
    set URL of active tab of front window to targetUrl
    return "new_window|||" & targetUrl
  end if
end tell`;
    try {
      const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 4500 });
      const [mode = 'new_tab', finalUrl = targetUrl] = String(stdout || '').trim().split('|||');
      return { ok: true, reused: mode === 'reused', url: finalUrl || targetUrl };
    } catch {}
  }

  if (process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app')) {
    await execFileAsync('open', ['-a', 'Google Chrome', targetUrl], { timeout: 5000 });
    return { ok: true, reused: false, url: targetUrl };
  }
  return { ok: false, reused: false, url: targetUrl };
}

// ---------- Action 1: Native OS App Launcher & File Opener (App-First -> Single-Tab Web Fallback) ----------
async function handleOpenApp(args) {
  const rawName = String(args.appName || args.name || args.query || '')
    .replace(/^(?:那个|一下|我的|苹果|电脑里的?)?/g, '')
    .replace(/[。！？\s]+$/g, '')
    .trim();
  if (!rawName) return { ok: false, error: '请告诉我需要打开哪个应用。' };
  const mapped = MAC_APP_ALIASES[rawName.toLowerCase()] || MAC_APP_ALIASES[rawName] || rawName;

  if (process.platform === 'darwin') {
    // YouTube is browser-first: open it in the same visible, managed Chrome
    // page that the progressive speech controller will search and operate.
    if (/^(?:youtube|油管)$/i.test(rawName)) {
      try {
        const page = await getOrCreateAutomationPage();
        if (!page) {
          return { ok: false, error: 'YouTube 自动化浏览器未就绪，未打开不可继续控制的独立窗口。' };
        }
        const existingUrl = page.url();
        let alreadyOnYoutube = false;
        try {
          alreadyOnYoutube = /(^|\.)youtube\.com$/i.test(new URL(existingUrl).hostname);
        } catch {}
        if (!alreadyOnYoutube) {
          await page.goto(WEB_SERVICE_FALLBACK_URLS.youtube, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        }
        await page.bringToFront().catch(() => {});
        const currentUrl = page.url();
        if (!/(^|\.)youtube\.com$/i.test(new URL(currentUrl).hostname)) {
          return { ok: false, error: 'YouTube 页面没有成功打开；当前控制页面仍未进入 YouTube。' };
        }
        return {
          ok: true,
          source: 'managed_chrome',
          url: currentUrl,
          appName: 'YouTube',
          summary: '已在贾维斯可继续控制的 Chrome 页面打开 YouTube',
        };
      } catch (err) {
        return { ok: false, error: `打开可控 YouTube 页面失败：${String(err?.message || err).slice(0, 180)}` };
      }
    }
    // 1. Check local installed apps FIRST (including /Applications, ~/Applications, Chrome Apps, PlayCover, Spotlight)
    const localApp = await findLocalMacApp(rawName);
    if (localApp) {
      try {
        await execFileAsync('open', [localApp.appPath], { timeout: 6000 });
        // Force-reopen closed/minimized main windows (critical for WeChat & background apps!) and pull to frontmost
        const safeApp = localApp.appName.replace(/["\\]/g, '');
        const safeRaw = rawName.replace(/["\\]/g, '');
        const unhideScript = [
          'try',
          `  tell application "${safeApp}" to reopen`,
          'end try',
          'try',
          `  tell application "${safeApp}" to activate`,
          'end try',
          'try',
          '  tell application "System Events"',
          `    if exists process "${safeApp}" then`,
          `      tell process "${safeApp}"`,
          '        set visible to true',
          '        set frontmost to true',
          '        repeat with w in windows',
          '          try',
          '            if value of attribute "AXMinimized" of w is true then',
          '              set value of attribute "AXMinimized" of w to false',
          '            end if',
          '            perform action "AXRaise" of w',
          '          end try',
          '        end repeat',
          '      end tell',
          '    end if',
          '  end tell',
          'end try',
          'try',
          '  tell application "System Events"',
          '    tell process "Dock"',
          '      repeat with uiElem in (UI elements of list 1)',
          '        try',
          '          set nm to name of uiElem',
          `          if nm is "${safeApp}" or nm is "${safeRaw}" or nm contains "${safeApp}" or nm contains "${safeRaw}" then`,
          '            click uiElem',
          '            exit repeat',
          '          end if',
          '        end try',
          '      end repeat',
          '    end tell',
          '  end tell',
          'end try',
          'try',
          `  tell application "${safeApp}" to activate`,
          'end try',
        ].join('\n');
        await execFileAsync('osascript', ['-e', unhideScript], { timeout: 3500 }).catch(() => {});
        await new Promise((r) => setTimeout(r, 350));
        return {
          ok: true,
          source: 'local_app',
          appName: localApp.appName,
          appPath: localApp.appPath,
          summary: `已打开并置顶您电脑本地安装的「${localApp.appName}」`,
        };
      } catch {}
    }

    // 2. Try macOS direct bundle resolution (`open -a`)
    try {
      await execFileAsync('open', ['-a', mapped], { timeout: 6000 });
      return {
        ok: true,
        source: 'local_app',
        appName: mapped,
        summary: `已在您的 Mac 上打开「${rawName}」（${mapped}）`,
      };
    } catch {}

    // 3. YouTube is a browser-first workflow. Open it in the same managed Chrome
    // context used by the subsequent progressive search/result/player steps.
    const fallbackUrl =
      WEB_SERVICE_FALLBACK_URLS[rawName.toLowerCase()] ||
      WEB_SERVICE_FALLBACK_URLS[mapped.toLowerCase()];
    if (fallbackUrl && ['youtube', '油管'].includes(rawName.toLowerCase())) {
      try {
        const page = await getOrCreateAutomationPage();
        if (page) {
          await page.goto(fallbackUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
          await page.bringToFront().catch(() => {});
          return {
            ok: true,
            source: 'managed_chrome',
            url: page.url(),
            appName: 'YouTube',
            summary: '已在贾维斯可继续控制的 Chrome 页面打开 YouTube',
          };
        }
      } catch {}
    }
    if (fallbackUrl) {
      const opened = await openUrlInChromeReuseTab(fallbackUrl);
      if (opened.ok) {
        return {
          ok: true,
          source: 'browser_reused_or_single',
          reused: opened.reused,
          url: opened.url,
          appName: mapped,
          summary: opened.reused
            ? `本机未安装独立「${rawName}」客户端，已为您直接切到浏览器中已打开的「${rawName}」标签页（未重复新建）`
            : `本机未安装独立「${rawName}」客户端，已在浏览器为您打开「${rawName}」`,
        };
      }
    }

    return { ok: false, error: `在您电脑上没找到名为「${rawName}」的应用。` };
  }
  return { ok: false, error: '当前仅支持 macOS 应用启动。' };
}

async function handleOpenFile(args) {
  const explicitPath = String(args.path || '').trim();
  const query = String(args.query || '').trim();
  if (explicitPath && fs.existsSync(explicitPath)) {
    await execFileAsync('open', [explicitPath], { timeout: 6000 });
    return { ok: true, path: explicitPath, summary: `已在电脑上打开文件：${path.basename(explicitPath)}` };
  }
  if (!query) return { ok: false, error: '请告诉我需要打开哪个文件。' };
  const found = await handleFindFiles({ query });
  if (found.ok && Array.isArray(found.files) && found.files.length > 0) {
    const target = found.files[0].path;
    await execFileAsync('open', [target], { timeout: 6000 });
    return { ok: true, path: target, summary: `已为您找到并打开：${path.basename(target)}` };
  }
  return { ok: false, error: `电脑里没找到与「${query}」匹配的文件。` };
}

// ---------- Action 2: Real Google Chrome Live Search & Navigation ----------
async function handleRealBrowserSearch(args) {
  const rawUrl = String(args.url || '').trim();
  const query = String(args.query || '').trim();
  const engine = String(args.engine || 'google').toLowerCase();

  let targetUrl = rawUrl;
  if (!targetUrl) {
    if (!query) return { ok: false, error: '请告诉我需要在谷歌浏览器搜索什么内容。' };
    if (/^https?:\/\//i.test(query)) {
      targetUrl = query;
    } else if (/^(?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\/.*)?$/i.test(query)) {
      targetUrl = `https://${query}`;
    } else if (engine === 'baidu') {
      targetUrl = `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`;
    } else if (engine === 'bing') {
      targetUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
    } else if (engine === 'youtube') {
      targetUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    } else if (engine === 'bilibili') {
      targetUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(query)}`;
    } else {
      targetUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    }
  }

  // Keep YouTube search and all later player controls on the same managed Chrome page.
  // No unmanaged-browser fallback is allowed: otherwise the next spoken step
  // could control a different profile/tab and act on the wrong page.
  if (engine === 'youtube') {
    try {
      const page = await getOrCreateAutomationPage();
      if (!page) {
        await execFileAsync('open', ['-a', 'Google Chrome', targetUrl], { timeout: 6000 }).catch(() =>
          execFileAsync('open', [targetUrl], { timeout: 6000 }),
        );
        return { ok: true, url: targetUrl, provider: 'system-chrome-fallback', summary: `已在浏览器打开 YouTube 搜索「${query}」` };
      }
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
      await page.bringToFront().catch(() => {});
      const currentUrl = page.url();
      const parsedCurrentUrl = new URL(currentUrl);
      const actualQuery = parsedCurrentUrl.searchParams.get('search_query') || '';
      if (
        !/(^|\.)youtube\.com$/i.test(parsedCurrentUrl.hostname) ||
        !/\/results$/i.test(parsedCurrentUrl.pathname) ||
        actualQuery.trim().toLocaleLowerCase() !== query.trim().toLocaleLowerCase()
      ) {
        return {
          ok: false,
          url: currentUrl,
          error: 'YouTube 没有停留在本次搜索结果页；未将搜索报告为成功。',
        };
      }
      await page.waitForSelector('ytd-video-renderer a#video-title', { timeout: 6500 }).catch(() => {});
      const title = await page.title().catch(() => 'YouTube 搜索结果');
      const resultCount = await page.locator('ytd-video-renderer a#video-title').count().catch(() => 0);
      return {
        ok: true,
        url: currentUrl,
        query,
        resultCount,
        source: 'managed_chrome',
        summary: resultCount > 0
          ? `已在同一个 Chrome 控制页面搜索「${query}」，页面返回 ${resultCount} 个视频入口`
          : `已打开 YouTube 对「${query}」的搜索结果页，但暂未检测到可播放视频入口`,
        title,
      };
    } catch (err) {
      return { ok: false, error: `YouTube 搜索失败：${String(err?.message || err).slice(0, 180)}` };
    }
  }

  // App-First check: if opening a site homepage and a local native/PWA app exists on this Mac, focus it first!
  try {
    const parsedUrl = new URL(targetUrl);
    const isHome = (parsedUrl.pathname === '/' || parsedUrl.pathname === '') && !parsedUrl.search;
    if (isHome) {
      const domainMatch = DOMAIN_TO_LOCAL_APP.find((d) => d.hostRe.test(parsedUrl.hostname));
      if (domainMatch) {
        const localApp = await findLocalMacApp(domainMatch.app);
        if (localApp) {
          await execFileAsync('open', [localApp.appPath], { timeout: 5000 });
          return {
            ok: true,
            source: 'local_app',
            appName: localApp.appName,
            summary: `检测到您电脑本地已安装「${localApp.appName}」，已优先为您打开本地应用`,
          };
        }
      }
    }
  } catch {}

  // Reuse an existing Google Chrome tab for the same site domain — NEVER open duplicate 2nd/3rd YouTube tabs!
  if (process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app')) {
    try {
      const opened = await openUrlInChromeReuseTab(targetUrl);
      if (opened.ok) {
        return {
          ok: true,
          reused: opened.reused,
          url: opened.url,
          query: query || targetUrl,
          summary: opened.reused
            ? query
              ? `已复用谷歌浏览器已有标签页并搜索「${query}」（未重复新开窗口）`
              : `已直接切到谷歌浏览器已打开的 ${opened.url}（未重复新开）`
            : query
              ? `已在您的谷歌浏览器实时打开并搜索「${query}」`
              : `已在您的谷歌浏览器打开 ${targetUrl}`,
        };
      }
    } catch {}
  }

  // Fallback: Playwright Chrome context or default system browser
  try {
    const ctx = await getRealChromeContext();
    if (ctx) {
      const page = await ctx.newPage();
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      await page.bringToFront().catch(() => {});
      const title = await page.title().catch(() => targetUrl);
      return {
        ok: true,
        url: targetUrl,
        title,
        summary: query ? `已在谷歌浏览器搜索「${query}」` : `已在谷歌浏览器打开 ${title}`,
      };
    }
  } catch {}

  if (process.platform === 'darwin') {
    await execFileAsync('open', [targetUrl], { timeout: 5000 });
    return { ok: true, url: targetUrl, summary: `已在浏览器打开：${targetUrl}` };
  }
  return { ok: false, error: '无法启动浏览器。' };
}

// ---------- YouTube progressive player controls (fixed, allow-listed UI actions) ----------
async function getActiveYoutubePage() {
  const page = await getOrCreateAutomationPage();
  if (!page || page.isClosed()) {
    return { page: null, error: 'Chrome 自动化页面暂不可用；没有执行 YouTube 页面操作。' };
  }
  let current;
  try {
    current = new URL(page.url());
  } catch {
    return { page: null, error: '无法读取当前浏览器页面地址；没有执行页面操作。' };
  }
  if (!/(^|\.)youtube\.com$/i.test(current.hostname)) {
    return { page: null, error: '当前受控 Chrome 标签页不是 YouTube；为避免误点其他网站，已停止操作。' };
  }
  return { page, error: '' };
}

async function handleYoutubeOpenResult(args = {}) {
  const index = Math.max(1, Math.min(5, Number(args.index || 2)));
  const { page, error } = await getActiveYoutubePage();
  if (!page) return { ok: false, error };

  const isResultsPage = /\/results(?:\?|$)/i.test(page.url());
  const cardSelector = isResultsPage
    ? 'ytd-video-renderer a#video-title'
    : 'ytd-video-renderer a#video-title, ytd-rich-item-renderer a#video-title-link, ytd-compact-video-renderer a#video-title';

  try {
    await page.waitForSelector(cardSelector, { timeout: 9000 });
    const results = await page.locator(cardSelector).evaluateAll((anchors) => {
      return anchors.map((anchor) => {
        const card = anchor.closest('ytd-video-renderer, ytd-rich-item-renderer, ytd-compact-video-renderer');
        const rect = anchor.getBoundingClientRect();
        const text = String(anchor.innerText || anchor.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const href = String(anchor.href || anchor.getAttribute('href') || '');
        const sponsored = Boolean(
          card?.querySelector('ytd-ad-slot-renderer, ytd-promoted-sparkles-web-renderer, .ytd-promoted-sparkles-text-search-renderer') ||
          /\b(?:sponsored|promoted|广告|赞助)\b/i.test(card?.innerText || ''),
        );
        return {
          text,
          href,
          sponsored,
          visible: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight + 900,
        };
      }).filter((item) => item.visible && !item.sponsored && item.text && item.href);
    });

    const target = results[index - 1];
    if (!target) {
      return { ok: false, availableResults: results.length, error: `搜索结果中没有找到第 ${index} 个可打开的非广告视频。未点击广告卡片。` };
    }
    const targetUrl = new URL(target.href, page.url());
    if (!/(^|\.)youtube\.com$/i.test(targetUrl.hostname) || !/^\/watch$/i.test(targetUrl.pathname)) {
      return { ok: false, error: '第目标项不是 YouTube 视频播放链接，已拒绝打开。' };
    }
    await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page.bringToFront().catch(() => {});
    await page.waitForSelector('video.html5-main-video, .html5-video-player', { timeout: 12_000 }).catch(() => {});
    const title = await page.title().catch(() => target.text);
    return {
      ok: true,
      index,
      title,
      url: page.url(),
      summary: `已打开第 ${index} 个非广告视频：${title.slice(0, 100)}`,
    };
  } catch (err) {
    return { ok: false, error: `打开 YouTube 视频失败：${String(err?.message || err).slice(0, 220)}` };
  }
}

async function handleYoutubeFullscreen() {
  const { page, error } = await getActiveYoutubePage();
  if (!page) return { ok: false, error };
  if (!/\/watch(?:\?|$)/i.test(page.url())) {
    return { ok: false, error: '当前 YouTube 页面还没有打开视频。' };
  }
  try {
    const button = page.locator('button.ytp-fullscreen-button');
    if (!(await button.isVisible().catch(() => false))) {
      return { ok: false, error: '没有找到 YouTube 播放器的全屏按钮。' };
    }
    await button.click({ timeout: 4000 });
    await page.waitForTimeout(350);
    const fullscreen = await page.evaluate(() =>
      Boolean(document.fullscreenElement || document.querySelector('.html5-video-player.ytp-fullscreen')),
    ).catch(() => false);
    return fullscreen
      ? { ok: true, summary: 'YouTube 播放器已进入全屏，并已核实。' }
      : { ok: false, error: '已点击全屏控件，但浏览器未确认全屏状态。' };
  } catch (err) {
    return { ok: false, error: `进入全屏失败：${String(err?.message || err).slice(0, 180)}` };
  }
}

async function handleYoutubeSkipAd(args = {}) {
  const { page, error } = await getActiveYoutubePage();
  if (!page) return { ok: false, error };
  const waitMs = Math.max(0, Math.min(12_000, Number(args.waitMs ?? 6500)));
  const deadline = Date.now() + waitMs;
  const selectors = [
    'button.ytp-skip-ad-button',
    '.ytp-skip-ad-button',
    'button.ytp-ad-skip-button-modern',
    'button.ytp-ad-skip-button',
    'button[class*="skip-ad-button"]',
  ];

  while (Date.now() <= deadline) {
    for (const selector of selectors) {
      const buttons = page.locator(selector);
      const count = await buttons.count().catch(() => 0);
      for (let i = 0; i < count; i++) {
        const button = buttons.nth(i);
        const visible = await button.isVisible().catch(() => false);
        if (!visible) continue;
        const label = await button.evaluate((el) =>
          [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')]
            .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
        ).catch(() => '');
        if (label && !/(?:skip(?:\s+ads?)?|跳过(?:广告)?|略过(?:广告)?)/i.test(label)) continue;
        try {
          await button.click({ timeout: 3000 });
          await page.waitForTimeout(400);
          return { ok: true, skipped: true, summary: '已点击 YouTube 官方“跳过广告”按钮。' };
        } catch {}
      }
    }
    if (Date.now() >= deadline) break;
    await page.waitForTimeout(400);
  }

  // No visible official skip control: this is not a failure and must not cause any ad click.
  return { ok: true, skipped: false, summary: '当前没有可用的 YouTube“跳过广告”按钮；未点击广告内容或外链。' };
}

async function handleYoutubeMaxQuality() {
  const { page, error } = await getActiveYoutubePage();
  if (!page) return { ok: false, error };
  if (!/\/watch(?:\?|$)/i.test(page.url())) {
    return { ok: false, error: '当前 YouTube 页面还没有打开视频。' };
  }

  try {
    const settings = page.locator('button.ytp-settings-button');
    if (!(await settings.isVisible().catch(() => false))) {
      return { ok: false, error: '没有找到 YouTube 播放器设置按钮。' };
    }
    await settings.click({ timeout: 4000 });
    await page.waitForTimeout(250);

    const menu = page.locator('.ytp-panel-menu .ytp-menuitem');
    let labels = await menu.evaluateAll((items) =>
      items.map((el) => String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()),
    );
    let qualityIndex = labels.findIndex((label) => /^(?:quality|画质|清晰度)(?:\b|$)/i.test(label));
    if (qualityIndex < 0) {
      await page.keyboard.press('Escape').catch(() => {});
      return { ok: false, error: 'YouTube 设置菜单中没有找到画质选项。' };
    }
    await menu.nth(qualityIndex).click();
    await page.waitForTimeout(250);

    const options = page.locator('.ytp-panel-menu .ytp-menuitem');
    const parsedOptions = await options.evaluateAll((items) => items.map((el, idx) => {
      const text = String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const match = text.match(/(\d{3,4})p/i);
      return match ? { idx, height: Number(match[1]), text } : null;
    }).filter(Boolean));
    parsedOptions.sort((a, b) => b.height - a.height);
    const best = parsedOptions[0];
    if (!best) {
      await page.keyboard.press('Escape').catch(() => {});
      return { ok: false, error: 'YouTube 没有提供可识别的固定分辨率选项；未声称已调到最高画质。' };
    }

    await options.nth(best.idx).click();
    await page.waitForTimeout(450);

    // Re-open settings, enter the quality submenu, and verify the selected resolution.
    await settings.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(180);
    const verifyMenu = page.locator('.ytp-panel-menu .ytp-menuitem');
    const verifyLabels = await verifyMenu.evaluateAll((items) => items.map((el, idx) => ({
      idx,
      text: String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim(),
    }))).catch(() => []);
    const verifyQualityIndex = verifyLabels.findIndex((item) => /^(?:quality|画质|清晰度)(?:\b|$)/i.test(item.text));
    if (verifyQualityIndex < 0) {
      await page.keyboard.press('Escape').catch(() => {});
      return { ok: false, verified: false, selected: best.text, error: `已尝试选择 ${best.text}，但无法重新打开画质菜单核验。` };
    }
    await verifyMenu.nth(verifyQualityIndex).click({ timeout: 3500 }).catch(() => {});
    await page.waitForTimeout(180);
    const verifyOptions = page.locator('.ytp-panel-menu .ytp-menuitem');
    const currentOptions = await verifyOptions.evaluateAll((items) => items.map((el) => {
      const text = String(el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const resolution = text.match(/(\d{3,4})p/i);
      const selected =
        el.getAttribute('aria-checked') === 'true' ||
        el.getAttribute('aria-selected') === 'true' ||
        el.classList.contains('ytp-menuitem-checked') ||
        Boolean(el.querySelector('.ytp-menuitem-toggle-checkbox[aria-checked="true"]'));
      return resolution ? { height: Number(resolution[1]), text, selected } : null;
    }).filter(Boolean)).catch(() => []);
    const selectedOption = currentOptions.find((item) => item.selected);
    const verified = Boolean(selectedOption && selectedOption.height === best.height);
    await page.keyboard.press('Escape').catch(() => {});

    if (!verified) {
      return {
        ok: false,
        verified: false,
        selected: selectedOption?.text || null,
        attempted: best.text,
        error: '已尝试选择最高分辨率，但 YouTube 未能核实当前选中项；不能确认最高画质已生效。',
      };
    }

    return {
      ok: true,
      verified: true,
      selected: selectedOption.text,
      summary: `已核实 YouTube 当前选中最高画质：${selectedOption.text}。`,
    };
  } catch (err) {
    await page.keyboard.press('Escape').catch(() => {});
    return { ok: false, error: `设置 YouTube 最高画质失败：${String(err?.message || err).slice(0, 180)}` };
  }
}

async function handleYoutubeWorkflow(args = {}) {
  const allowed = new Set(['fullscreen', 'skip_ad', 'max_quality']);
  const rawSteps = Array.isArray(args.steps) ? args.steps : [];
  const steps = rawSteps.slice(0, 4).filter((step) =>
    step && typeof step === 'object' &&
    (step.kind === 'open_result' && Number.isInteger(Number(step.index)) && Number(step.index) >= 1 && Number(step.index) <= 5 ||
      allowed.has(String(step.kind || ''))),
  );
  if (!steps.length) return { ok: false, error: '没有可执行的 YouTube 步骤。' };

  const receipts = [];
  for (const step of steps) {
    let result;
    if (step.kind === 'open_result') result = await handleYoutubeOpenResult({ index: Number(step.index) });
    else if (step.kind === 'fullscreen') result = await handleYoutubeFullscreen();
    else if (step.kind === 'skip_ad') result = await handleYoutubeSkipAd({ waitMs: 6500 });
    else if (step.kind === 'max_quality') result = await handleYoutubeMaxQuality();

    receipts.push({ step: step.kind, ...(result || { ok: false, error: '步骤没有返回结果。' }) });
    if (!result?.ok && step.kind === 'open_result') break;
  }

  const allOk = receipts.every((item) => item.ok === true);
  return {
    ok: allOk,
    receipts,
    summary: receipts.map((item) => String(item.summary || item.error || item.step)).join('；'),
  };
}

// ---------- Action 3: Deep Real-Time Mac Computer Diagnostics (Cache / Disk / RAM / CPU / Battery / Network) ----------
async function measureDirKb(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let out = '';
  try {
    const res = await execFileAsync('du', ['-sk', dirPath], { timeout: 12_000, maxBuffer: 4 * 1024 * 1024 });
    out = res.stdout || '';
  } catch (err) {
    // On macOS, du exits 1 when hitting a single TCC-protected Apple folder (e.g. Safari cache),
    // while still writing the accurate total for all accessible directories to stdout!
    out = String(err?.stdout || '');
  }
  const lastLine = out.trim().split('\n').pop() || '';
  const kb = Number(lastLine.trim().split(/\s+/)[0]);
  return Number.isFinite(kb) ? kb : 0;
}

async function listTopSubdirSizes(parentDir, limit = 6) {
  if (!fs.existsSync(parentDir)) return [];
  let children = [];
  try {
    children = fs
      .readdirSync(parentDir)
      .filter((n) => !n.startsWith('.'))
      .map((n) => path.join(parentDir, n));
  } catch {
    return [];
  }
  if (children.length === 0) return [];
  let out = '';
  try {
    const res = await execFileAsync('du', ['-sk', ...children.slice(0, 80)], {
      timeout: 12_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    out = res.stdout || '';
  } catch (err) {
    out = String(err?.stdout || '');
  }
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.search(/\s+/);
      if (idx <= 0) return null;
      const kb = Number(line.slice(0, idx));
      const p = line.slice(idx).trim();
      return { name: path.basename(p), bytes: (Number.isFinite(kb) ? kb : 0) * 1024 };
    })
    .filter((x) => x && x.bytes > 1024 * 1024)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit);
}

async function getDiskStats() {
  try {
    const { stdout } = await execFileAsync('df', ['-k', '/'], { timeout: 4000 });
    const lines = stdout.trim().split('\n');
    const parts = (lines[1] || '').trim().split(/\s+/);
    const totalBytes = Number(parts[1] || 0) * 1024;
    const usedBytes = Number(parts[2] || 0) * 1024;
    const availBytes = Number(parts[3] || 0) * 1024;
    const capacityPct = parts[4] || '';
    return {
      total: formatBytesHuman(totalBytes),
      used: formatBytesHuman(usedBytes),
      available: formatBytesHuman(availBytes),
      capacityPct,
    };
  } catch {
    return null;
  }
}

async function getMemoryAndCpuStats() {
  const totalRamBytes = os.totalmem();
  const load1 = os.loadavg()[0]?.toFixed(2) || '0';
  const cpus = os.cpus().length;
  let usedRamStr = formatBytesHuman(totalRamBytes - os.freemem());
  let topProcs = [];
  if (process.platform === 'darwin') {
    try {
      const { stdout: vmOut } = await execFileAsync('vm_stat', [], { timeout: 4000 });
      const pageSizeMatch = vmOut.match(/page size of (\d+) bytes/);
      const pageSize = pageSizeMatch ? Number(pageSizeMatch[1]) : 16384;
      const getPages = (label) => {
        const m = vmOut.match(new RegExp(`${label}:\\s+(\\d+)\\.`));
        return m ? Number(m[1]) : 0;
      };
      const active = getPages('Pages active');
      const wired = getPages('Pages wired down');
      const compressed = getPages('Pages occupied by compressor');
      usedRamStr = formatBytesHuman((active + wired + compressed) * pageSize);
    } catch {}
    try {
      const { stdout: psOut } = await execFileAsync('ps', ['-Ao', '%cpu,%mem,comm', '-m'], { timeout: 4000 });
      topProcs = psOut
        .split('\n')
        .slice(1, 7)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const m = l.match(/^([\d.]+)\s+([\d.]+)\s+(.+)$/);
          if (!m) return null;
          return { cpu: `${m[1]}%`, mem: `${m[2]}%`, name: path.basename(m[3].trim()) };
        })
        .filter(Boolean);
    } catch {}
  }
  return {
    totalRam: formatBytesHuman(totalRamBytes),
    usedRam: usedRamStr,
    cpuCores: cpus,
    load1,
    topProcs,
  };
}

async function getBatteryStats() {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await execFileAsync('pmset', ['-g', 'batt'], { timeout: 3000 });
    const pctMatch = stdout.match(/(\d+)%/);
    const stateMatch = stdout.match(/;\s*([^;]+);/);
    return {
      percent: pctMatch ? Number(pctMatch[1]) : null,
      state: stateMatch ? stateMatch[1].trim() : '',
    };
  } catch {
    return null;
  }
}

async function handleSystemDiagnostics(args) {
  const scope = String(args.scope || args.command || 'cache').toLowerCase();

  if (scope === 'cache' || scope === 'caches' || scope === 'all') {
    const userCachesDir = path.join(HOME_DIR, 'Library', 'Caches');
    const logsDir = path.join(HOME_DIR, 'Library', 'Logs');
    const trashDir = path.join(HOME_DIR, '.Trash');
    const chromeCacheDir = path.join(userCachesDir, 'Google', 'Chrome');

    const [userCacheKb, logsKb, trashKb, chromeCacheKb, topCaches, disk, mem] = await Promise.all([
      measureDirKb(userCachesDir),
      measureDirKb(logsDir),
      measureDirKb(trashDir),
      measureDirKb(chromeCacheDir),
      listTopSubdirSizes(userCachesDir, 5),
      getDiskStats(),
      scope === 'all' ? getMemoryAndCpuStats() : Promise.resolve(null),
    ]);

    const userCacheBytes = userCacheKb * 1024;
    const logsBytes = logsKb * 1024;
    const trashBytes = trashKb * 1024;
    const totalCacheBytes = userCacheBytes + logsBytes + trashBytes;
    const topListZh = topCaches.map((c) => `${c.name} ${formatBytesHuman(c.bytes)}`).join('、');

    const summary =
      `电脑缓存检查完成：用户总缓存约 ${formatBytesHuman(totalCacheBytes)}（其中 ~/Library/Caches 占 ${formatBytesHuman(userCacheBytes)}` +
      (chromeCacheKb > 1024 ? `，Chrome 浏览器缓存 ${formatBytesHuman(chromeCacheKb * 1024)}` : '') +
      `，系统日志 ${formatBytesHuman(logsBytes)}，废纸篓 ${formatBytesHuman(trashBytes)}）。` +
      (topListZh ? `占用最大的缓存项：${topListZh}。` : '') +
      (disk ? `当前系统盘剩余可用空间 ${disk.available}（已用 ${disk.capacityPct}）。` : '') +
      (mem ? `内存已用 ${mem.usedRam} / ${mem.totalRam}。` : '');

    return {
      ok: true,
      scope,
      totalCache: formatBytesHuman(totalCacheBytes),
      userCaches: formatBytesHuman(userCacheBytes),
      chromeCache: formatBytesHuman(chromeCacheKb * 1024),
      logs: formatBytesHuman(logsBytes),
      trash: formatBytesHuman(trashBytes),
      topCaches: topCaches.map((c) => ({ name: c.name, size: formatBytesHuman(c.bytes) })),
      disk,
      memory: mem,
      summary,
    };
  }

  if (scope === 'disk' || scope === 'storage') {
    const disk = await getDiskStats();
    const dlKb = await measureDirKb(DOWNLOADS_DIR);
    return {
      ok: true,
      disk,
      downloadsSize: formatBytesHuman(dlKb * 1024),
      summary: disk
        ? `当前系统硬盘总容量 ${disk.total}，已用 ${disk.used}（${disk.capacityPct}），剩余可用 ${disk.available}；下载文件夹约占 ${formatBytesHuman(dlKb * 1024)}。`
        : '暂时无法读取磁盘空间。',
    };
  }

  if (scope === 'memory' || scope === 'cpu' || scope === 'processes') {
    const mem = await getMemoryAndCpuStats();
    const topStr = mem.topProcs
      .slice(0, 4)
      .map((p) => `${p.name}(内存${p.mem}/CPU${p.cpu})`)
      .join('、');
    return {
      ok: true,
      ...mem,
      summary: `当前电脑内存已用 ${mem.usedRam} / ${mem.totalRam}，${mem.cpuCores} 核 CPU 负载 ${mem.load1}。当前最占资源的进程：${topStr || '暂无异常'}。`,
    };
  }

  if (scope === 'battery') {
    const batt = await getBatteryStats();
    return {
      ok: true,
      battery: batt,
      summary: batt?.percent != null ? `当前电脑电量 ${batt.percent}%（${batt.state || '正常'}）。` : '当前设备未检测到电池信息（可能是台式 Mac）。',
    };
  }

  // Fallback: comprehensive health snapshot
  const [disk, mem, batt] = await Promise.all([getDiskStats(), getMemoryAndCpuStats(), getBatteryStats()]);
  return {
    ok: true,
    disk,
    memory: mem,
    battery: batt,
    summary: `电脑状态正常：内存已用 ${mem.usedRam}/${mem.totalRam}，硬盘剩余 ${disk?.available || '未知'}，CPU 负载 ${mem.load1}${batt?.percent != null ? `，电量 ${batt.percent}%` : ''}。`,
  };
}

// ---------- Action 4: Native macOS System Control ----------
// ---------- Action 5b: Native Compiled Swift macOS Computer-Use Engine v4.0 (15ms CGEvent + AXUIElement!) ----------
let macControlReady = false;
let macControlPromise = null;

async function ensureMacControlHelper() {
  if (process.platform !== 'darwin') return false;
  if (macControlReady && fs.existsSync(MAC_CONTROL_BIN)) return true;
  if (fs.existsSync(MAC_CONTROL_BIN)) {
    try {
      const { stdout } = await execFileAsync(MAC_CONTROL_BIN, ['version'], { timeout: 700 });
      if (stdout.trim() === 'mac-control-v8') {
        macControlReady = true;
        return true;
      }
    } catch {}
  }
  if (macControlPromise) return macControlPromise;
  macControlPromise = (async () => {
    const swiftSrc = `import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count >= 2 else { exit(1) }
let cmd = args[1]
let bounds = CGDisplayBounds(CGMainDisplayID())

func currentCgMousePoint() -> CGPoint {
  let cocoa = NSEvent.mouseLocation
  return CGPoint(x: bounds.origin.x + cocoa.x, y: bounds.origin.y + bounds.size.height - cocoa.y)
}

func smoothGlide(to pt: CGPoint, steps: Int = 8) {
  let start = currentCgMousePoint()
  let dist = hypot(pt.x - start.x, pt.y - start.y)
  let n = dist < 12 ? 1 : max(2, steps)
  for i in 1...n {
    let t = Double(i) / Double(n)
    let cur = CGPoint(x: start.x + (pt.x - start.x) * t, y: start.y + (pt.y - start.y) * t)
    if let mv = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: cur, mouseButton: .left) {
      mv.post(tap: .cghidEventTap)
    } else {
      CGWarpMouseCursorPosition(cur)
    }
    usleep(12000)
  }
  CGWarpMouseCursorPosition(pt)
}

func postClick(mode: String, xPct: Double, yPct: Double) {
  let pt = CGPoint(x: bounds.origin.x + bounds.size.width * (xPct / 100.0), y: bounds.origin.y + bounds.size.height * (yPct / 100.0))
  smoothGlide(to: pt, steps: 8)
  usleep(20000)
  let isRight = (mode == "right")
  let btn: CGMouseButton = isRight ? .right : .left
  let downType: CGEventType = isRight ? .rightMouseDown : .leftMouseDown
  let upType: CGEventType = isRight ? .rightMouseUp : .leftMouseUp
  let clicks = (mode == "double") ? 2 : 1
  for i in 1...clicks {
    if let d = CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: pt, mouseButton: btn),
       let u = CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: pt, mouseButton: btn) {
      d.setIntegerValueField(.mouseEventClickState, value: Int64(i))
      u.setIntegerValueField(.mouseEventClickState, value: Int64(i))
      d.post(tap: .cghidEventTap)
      usleep(18000)
      u.post(tap: .cghidEventTap)
      if i < clicks { usleep(35000) }
    }
  }
}

func postDrag(x1Pct: Double, y1Pct: Double, x2Pct: Double, y2Pct: Double) {
  let p1 = CGPoint(x: bounds.origin.x + bounds.size.width * (x1Pct / 100.0), y: bounds.origin.y + bounds.size.height * (y1Pct / 100.0))
  let p2 = CGPoint(x: bounds.origin.x + bounds.size.width * (x2Pct / 100.0), y: bounds.origin.y + bounds.size.height * (y2Pct / 100.0))
  smoothGlide(to: p1, steps: 6)
  usleep(20000)
  if let d = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p1, mouseButton: .left) {
    d.post(tap: .cghidEventTap)
  }
  usleep(25000)
  for i in 1...10 {
    let t = Double(i) / 10.0
    let cur = CGPoint(x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t)
    if let dr = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: cur, mouseButton: .left) {
      dr.post(tap: .cghidEventTap)
    }
    usleep(16000)
  }
  if let u = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p2, mouseButton: .left) {
    u.post(tap: .cghidEventTap)
  }
}

func postScroll(xPct: Double, yPct: Double, dy: Int32) {
  let pt = CGPoint(x: bounds.origin.x + bounds.size.width * (xPct / 100.0), y: bounds.origin.y + bounds.size.height * (yPct / 100.0))
  CGWarpMouseCursorPosition(pt)
  usleep(15000)
  if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0) {
    ev.post(tap: .cghidEventTap)
  }
}

func postMove(xPct: Double, yPct: Double) {
  let pt = CGPoint(x: bounds.origin.x + bounds.size.width * (xPct / 100.0), y: bounds.origin.y + bounds.size.height * (yPct / 100.0))
  CGWarpMouseCursorPosition(pt)
}

func postHotkey(code: CGKeyCode, mask: Int) {
  var flags: CGEventFlags = []
  if (mask & 1) != 0 { flags.insert(.maskCommand) }
  if (mask & 2) != 0 { flags.insert(.maskShift) }
  if (mask & 4) != 0 { flags.insert(.maskAlternate) }
  if (mask & 8) != 0 { flags.insert(.maskControl) }
  if let d = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
     let u = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) {
    d.flags = flags
    u.flags = flags
    d.post(tap: .cghidEventTap)
    usleep(18000)
    u.post(tap: .cghidEventTap)
  }
}

func axAttr(_ el: AXUIElement, _ attr: String) -> AnyObject? {
  var out: AnyObject?
  if AXUIElementCopyAttributeValue(el, attr as CFString, &out) == .success { return out }
  return nil
}

func axString(_ el: AXUIElement, _ attr: String) -> String {
  if let v = axAttr(el, attr) as? String { return v.trimmingCharacters(in: .whitespacesAndNewlines) }
  return ""
}

func axFrame(_ el: AXUIElement) -> CGRect? {
  var posVal: AnyObject?
  var sizeVal: AnyObject?
  guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posVal) == .success,
        AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeVal) == .success else { return nil }
  var pt = CGPoint.zero
  var sz = CGSize.zero
  if AXValueGetValue(posVal as! AXValue, .cgPoint, &pt) && AXValueGetValue(sizeVal as! AXValue, .cgSize, &sz) {
    return CGRect(origin: pt, size: sz)
  }
  return nil
}

func dumpAxTree() {
  guard let app = NSWorkspace.shared.frontmostApplication else { print("[]"); return }
  let axApp = AXUIElementCreateApplication(app.processIdentifier)
  guard let win = axAttr(axApp, kAXFocusedWindowAttribute as String) ?? axAttr(axApp, kAXMainWindowAttribute as String) else {
    print("[]"); return
  }
  let interesting: Set<String> = [
    "AXButton", "AXTextField", "AXTextArea", "AXSearchField", "AXLink",
    "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXRadioButton", "AXTabButton"
  ]
  var results: [[String: Any]] = []
  var visited = 0
  func walk(_ el: AXUIElement, depth: Int) {
    if results.count >= 40 || visited >= 320 || depth > 6 { return }
    visited += 1
    let role = axString(el, kAXRoleAttribute as String)
    if interesting.contains(role), let rect = axFrame(el), rect.width >= 8, rect.height >= 8,
       rect.midX >= bounds.origin.x, rect.midX <= bounds.origin.x + bounds.size.width,
       rect.midY >= bounds.origin.y, rect.midY <= bounds.origin.y + bounds.size.height {
      let title = axString(el, kAXTitleAttribute as String)
      let desc = axString(el, kAXDescriptionAttribute as String)
      let val = (role.contains("Text") || role.contains("Search")) ? String(axString(el, kAXValueAttribute as String).prefix(40)) : ""
      let label = !title.isEmpty ? title : (!desc.isEmpty ? desc : val)
      if !label.isEmpty || role.contains("Text") || role.contains("Search") {
        let xPct = round(((rect.midX - bounds.origin.x) / bounds.size.width) * 1000.0) / 10.0
        let yPct = round(((rect.midY - bounds.origin.y) / bounds.size.height) * 1000.0) / 10.0
        results.append([
          "role": role.replacingOccurrences(of: "AX", with: ""),
          "label": String(label.prefix(48)),
          "xPct": xPct,
          "yPct": yPct
        ])
      }
    }
    if let kids = axAttr(el, kAXChildrenAttribute as String) as? [AXUIElement] {
      for k in kids.prefix(45) {
        walk(k, depth: depth + 1)
        if results.count >= 40 || visited >= 320 { break }
      }
    }
  }
  walk(win as! AXUIElement, depth: 0)
  if let data = try? JSONSerialization.data(withJSONObject: results), let str = String(data: data, encoding: .utf8) {
    print(str)
  } else {
    print("[]")
  }
}

if cmd == "move" && args.count >= 4 {
  let xPct = Double(args[2]) ?? 50
  let yPct = Double(args[3]) ?? 50
  let requested = CGPoint(x: bounds.origin.x + bounds.size.width * (xPct / 100.0), y: bounds.origin.y + bounds.size.height * (yPct / 100.0))
  smoothGlide(to: requested, steps: 8)
  usleep(30000)
  let observed = currentCgMousePoint()
  let distance = hypot(observed.x - requested.x, observed.y - requested.y)
  if distance > 12 {
    fputs("System pointer did not reach the requested position (distance \\(distance)).\\n", stderr)
    exit(3)
  }
  print("{\\"ok\\":true,\\"pointerMode\\":\\"system\\",\\"x\\":\\(observed.x),\\"y\\":\\(observed.y),\\"xPct\\":\\(xPct),\\"yPct\\":\\(yPct)}")
} else if cmd == "click" && args.count >= 5 {
  postClick(mode: args[2], xPct: Double(args[3]) ?? 50, yPct: Double(args[4]) ?? 50)
} else if cmd == "drag" && args.count >= 6 {
  postDrag(x1Pct: Double(args[2]) ?? 50, y1Pct: Double(args[3]) ?? 50, x2Pct: Double(args[4]) ?? 50, y2Pct: Double(args[5]) ?? 50)
} else if cmd == "scroll" && args.count >= 5 {
  postScroll(xPct: Double(args[2]) ?? 50, yPct: Double(args[3]) ?? 50, dy: Int32(args[4]) ?? -360)
} else if cmd == "hotkey" && args.count >= 4 {
  postHotkey(code: CGKeyCode(Int(args[2]) ?? 36), mask: Int(args[3]) ?? 0)
} else if cmd == "ax_tree" {
  dumpAxTree()
} else if cmd == "ax_status" {
  let trusted = AXIsProcessTrusted()
  print(trusted ? "trusted" : "untrusted")
} else if cmd == "screen_status" {
  let granted = CGPreflightScreenCaptureAccess()
  print(granted ? "granted" : "denied")
} else if cmd == "version" {
  print("mac-control-v8")
} else {
  exit(1)
}
`;
    const tmpSwift = path.join(os.tmpdir(), `jarvis_mac_ctrl_${Date.now()}.swift`);
    try {
      fs.writeFileSync(tmpSwift, swiftSrc, 'utf8');
      await execFileAsync('/usr/bin/swiftc', ['-O', '-framework', 'AppKit', '-framework', 'ApplicationServices', tmpSwift, '-o', MAC_CONTROL_BIN], {
        timeout: 30_000,
      });
      macControlReady = true;
      return true;
    } catch {
      return false;
    } finally {
      try {
        fs.unlinkSync(tmpSwift);
      } catch {}
    }
  })();
  const res = await macControlPromise;
  macControlPromise = null;
  return res;
}

async function getMacAxTree() {
  if (process.platform !== 'darwin') return [];
  const ok = await ensureMacControlHelper();
  if (!ok) return [];
  try {
    const { stdout } = await execFileAsync(MAC_CONTROL_BIN, ['ax_tree'], { timeout: 1500 });
    const parsed = JSON.parse(stdout.trim() || '[]');
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

/**
 * Resolve click/scroll coordinates accurately across ALL three formats the LLM might emit:
 *  1. Exact logical pixels: `xPx`/`yPx` (from OCU Accessibility `Frame: x=X, y=Y, w=W, h=H`), OR `rawX > 100 || rawY > 100`
 *  2. Normalized 0..1 decimals: `0 < rawX <= 1 && 0 < rawY <= 1` (e.g. 0.5, 0.7 -> 50%, 70%; fixes top-left (6,6) bug!)
 *  3. Standard 0..100 percentages: `xPct`/`yPct` in (1, 100]
 */
function resolveMacScreenCoords(args, disp) {
  const width = Math.max(320, Number(disp?.width) || 1280);
  const height = Math.max(240, Number(disp?.height) || 832);
  const explicitPx = args.xPx != null || args.yPx != null || String(args.unit || '').toLowerCase() === 'px';
  const rawX = Number(args.xPx ?? args.xPct ?? args.x ?? NaN);
  const rawY = Number(args.yPx ?? args.yPct ?? args.y ?? NaN);
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return null;

  let px;
  let py;
  let modeUsed = 'pct';
  if (explicitPx || rawX > 100 || rawY > 100) {
    px = Math.round(Math.max(2, Math.min(width - 2, rawX)));
    py = Math.round(Math.max(2, Math.min(height - 2, rawY)));
    modeUsed = 'px';
  } else if (rawX > 0 && rawX <= 1 && rawY > 0 && rawY <= 1) {
    // LLM emitted normalized 0.0–1.0 coordinates (e.g. 0.5, 0.7 -> 50%, 70%)
    const pctX = rawX * 100;
    const pctY = rawY * 100;
    px = Math.round(Math.max(2, Math.min(width - 2, (pctX / 100) * width)));
    py = Math.round(Math.max(2, Math.min(height - 2, (pctY / 100) * height)));
    modeUsed = 'unit01';
  } else {
    const pctX = Math.max(0.5, Math.min(99.5, rawX));
    const pctY = Math.max(0.5, Math.min(99.5, rawY));
    px = Math.round((pctX / 100) * width);
    py = Math.round((pctY / 100) * height);
    modeUsed = 'pct';
  }
  const xPct = Number(((px / width) * 100).toFixed(1));
  const yPct = Number(((py / height) * 100).toFixed(1));
  return { px, py, xPct, yPct, width, height, modeUsed };
}

async function handleMacClick(args) {
  const disp = await getOcuDisplaySize();
  const pt = resolveMacScreenCoords(args, disp);
  if (!pt) return { ok: false, error: '无效的屏幕坐标' };
  const mode = args.rightClick ? 'right' : args.doubleClick ? 'double' : 'left';

  // Use macOS CGEvent first so pointer and click target the real desktop directly.
  const nativeReady = await ensureMacControlHelper();
  if (nativeReady) {
    const trusted = await checkMacAccessibilityTrusted();
    if (trusted === false) {
      console.log('[J.A.R.V.I.S. Mouse] Accessibility permission NOT granted — CGEvent clicks are blocked by macOS!');
      return {
        ok: false,
        needsAccessibilityPermission: true,
        error: 'macOS「辅助功能」权限未授权给贾维斯后台进程，系统拦截了鼠标点击！请打开「系统设置 → 隐私与安全性 → 辅助功能」，把 node（/opt/homebrew/bin/node）勾选开启后再试。',
      };
    }
    markProgrammaticMouseStart();
    try {
      await execFileAsync(MAC_CONTROL_BIN, ['click', mode, String(pt.xPct), String(pt.yPct)], { timeout: 3500 });
      return { ok: true, provider: 'macos-cgevent', pointerMode: 'system', xPct: pt.xPct, yPct: pt.yPct, px: pt.px, py: pt.py, mode, summary: `已平滑移动鼠标并点击 (${pt.xPct}%, ${pt.yPct}%)` };
    } catch {} finally {
      markProgrammaticMouseEnd(pt.px, pt.py);
    }
  }

  if (getComputerUseProvider() === 'peekaboo') {
    const result = await handleComputerUse({
      toolName: 'click',
      toolArgs: {
        coords: String(pt.px) + ',' + String(pt.py),
        foreground: true,
        ...(mode === 'right' ? { right: true } : {}),
        ...(mode === 'double' ? { double: true } : {}),
      },
    });
    return {
      ok: result.ok,
      provider: 'peekaboo',
      xPct: pt.xPct,
      yPct: pt.yPct,
      px: pt.px,
      py: pt.py,
      mode,
      summary: result.summary || result.error || ('Peekaboo 点击 ' + pt.px + ', ' + pt.py),
      error: result.error,
    };
  }

  // Legacy OCU path remains available when Peekaboo is not selected.
  const ocuBin = resolveOcuBin();
  if (ocuBin && process.platform === 'darwin') {
    try {
      const button = mode === 'right' ? 'right' : 'left';
      const count = mode === 'double' ? '2' : '1';
      await runOcuInput(['move', String(pt.px), String(pt.py)], 2500);
      await new Promise((r) => setTimeout(r, 60));
      await runOcuInput(['click', '--button', button, '--count', count, '--x', String(pt.px), '--y', String(pt.py)], 3000);
      await new Promise((r) => setTimeout(r, 90));
      return {
        ok: true,
        provider: 'open-computer-use',
        xPct: pt.xPct,
        yPct: pt.yPct,
        px: pt.px,
        py: pt.py,
        coordMode: pt.modeUsed,
        mode,
        summary: `已移动鼠标至 (${pt.px}, ${pt.py}) [${pt.xPct}%, ${pt.yPct}%] 并点击`,
      };
    } catch {}
  }

  const ok = await ensureMacControlHelper();
  if (!ok) return { ok: false, error: '本机原生操控引擎初始化失败' };
  try {
    await execFileAsync(MAC_CONTROL_BIN, ['click', mode, String(pt.xPct), String(pt.yPct)], { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 120));
    return {
      ok: true,
      xPct: pt.xPct,
      yPct: pt.yPct,
      px: pt.px,
      py: pt.py,
      mode,
      summary: `已点击 (${pt.xPct}%, ${pt.yPct}%)`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `点击失败（请确认 macOS 辅助功能已开启）：${String(err?.message || err).slice(0, 120)}`,
    };
  }
}

async function checkMacAccessibilityTrusted() {
  try {
    if (!(await ensureMacControlHelper())) return null;
    const { stdout } = await execFileAsync(MAC_CONTROL_BIN, ['ax_status'], { timeout: 1500 });
    return stdout.trim() === 'trusted';
  } catch {
    return null;
  }
}

async function checkMacScreenRecordingGranted() {
  try {
    if (!(await ensureMacControlHelper())) return null;
    const { stdout } = await execFileAsync(MAC_CONTROL_BIN, ['screen_status'], { timeout: 1500 });
    return stdout.trim() === 'granted';
  } catch {
    return null;
  }
}

async function handleMacDrag(args = {}) {
  const disp = await getOcuDisplaySize();
  const p1 = resolveMacScreenCoords({ xPx: args.fromXPx, yPx: args.fromYPx, xPct: args.fromXPct, yPct: args.fromYPct }, disp);
  const p2 = resolveMacScreenCoords({ xPx: args.toXPx, yPx: args.toYPx, xPct: args.toXPct, yPct: args.toYPct }, disp);
  if (!p1 || !p2) return { ok: false, error: '无效的拖拽起止坐标' };
  if (!(await ensureMacControlHelper())) return { ok: false, error: '本机原生鼠标引擎初始化失败' };
  const trusted = await checkMacAccessibilityTrusted();
  if (trusted === false) {
    return {
      ok: false,
      needsAccessibilityPermission: true,
      error: 'macOS「辅助功能」权限未授权给后台进程，无法拖拽鼠标。请在「系统设置 → 隐私与安全性 → 辅助功能」中打开 node / 终端开关。',
    };
  }
  markProgrammaticMouseStart();
  try {
    await execFileAsync(MAC_CONTROL_BIN, ['drag', String(p1.xPct), String(p1.yPct), String(p2.xPct), String(p2.yPct)], { timeout: 4000 });
    return { ok: true, provider: 'macos-cgevent', summary: `已从 (${p1.xPct}%, ${p1.yPct}%) 拖拽至 (${p2.xPct}%, ${p2.yPct}%)` };
  } catch (err) {
    return { ok: false, error: `Mac 鼠标拖拽失败：${String(err?.message || err).slice(0, 140)}` };
  } finally {
    markProgrammaticMouseEnd(p2.px, p2.py);
  }
}

async function handleMacMove(args = {}) {
  const disp = await getOcuDisplaySize();
  const pt = resolveMacScreenCoords(args, disp);
  if (!pt) return { ok: false, error: '无效的屏幕坐标' };
  if (!(await ensureMacControlHelper())) return { ok: false, error: '本机原生鼠标引擎初始化失败' };
  markProgrammaticMouseStart();
  try {
    const { stdout } = await execFileAsync(MAC_CONTROL_BIN, ['move', String(pt.xPct), String(pt.yPct)], { timeout: 2000 });
    const verified = JSON.parse(stdout.trim());
    return {
      ok: verified.ok === true,
      provider: 'macos-cgevent',
      pointerMode: verified.pointerMode,
      xPct: pt.xPct,
      yPct: pt.yPct,
      actualX: verified.x,
      actualY: verified.y,
      summary: verified.ok === true ? `已核实 Mac 系统鼠标移动到 (${pt.xPct}%, ${pt.yPct}%)` : 'Mac 系统鼠标位置未通过核验',
    };
  } catch (err) {
    return { ok: false, error: `Mac 鼠标移动失败：${String(err?.message || err).slice(0, 140)}` };
  } finally {
    markProgrammaticMouseEnd(pt.px, pt.py);
  }
}

async function handleMacScroll(args) {
  const disp = await getOcuDisplaySize();
  const pt = resolveMacScreenCoords(
    {
      xPx: args.xPx,
      yPx: args.yPx,
      xPct: args.xPct ?? args.x ?? 50,
      yPct: args.yPct ?? args.y ?? 50,
    },
    disp,
  ) || { px: Math.round(disp.width / 2), py: Math.round(disp.height / 2), xPct: 50, yPct: 50 };
  const dir = String(args.direction || 'down').toLowerCase();
  const amount = Math.min(1200, Math.max(80, Number(args.amount) || 420));
  const dy = dir === 'up' ? amount : -amount;

  const nativeReady = await ensureMacControlHelper();
  if (nativeReady) {
    markProgrammaticMouseStart();
    try {
      await execFileAsync(MAC_CONTROL_BIN, ['scroll', String(pt.xPct), String(pt.yPct), String(dy)], { timeout: 3000 });
      return { ok: true, provider: 'macos-cgevent', pointerMode: 'system', summary: `已通过 Mac 原生滚轮向${dir === 'up' ? '上' : '下'}滚动` };
    } catch {} finally {
      markProgrammaticMouseEnd(pt.px, pt.py);
    }
  }

  const scrollDir = dir === 'up' || dir === 'left' || dir === 'right' ? dir : 'down';
  if (getComputerUseProvider() === 'peekaboo') {
    const result = await handleComputerUse({
      toolName: 'scroll',
      toolArgs: {
        coords: String(pt.px) + ',' + String(pt.py),
        direction: scrollDir,
        amount: Math.max(2, Math.min(12, Math.round(amount / 80))),
        foreground: true,
      },
    });
    return { ok: result.ok, provider: 'peekaboo', summary: result.summary || result.error || ('已向' + (dir === 'up' ? '上' : '下') + '滚动屏幕'), error: result.error };
  }

  const ocuBin = resolveOcuBin();
  if (ocuBin && process.platform === 'darwin') {
    try {
      const ticks = Math.max(2, Math.min(12, Math.round(amount / 80)));
      await runOcuInput(['scroll', scrollDir, '--amount', String(ticks), '--x', String(pt.px), '--y', String(pt.py)], 3000);
      return { ok: true, provider: 'open-computer-use', summary: `已向${dir === 'up' ? '上' : '下'}滚动屏幕` };
    } catch {}
  }

  const ok = await ensureMacControlHelper();
  if (!ok) return { ok: false, error: '本机原生滚动引擎初始化失败' };
  try {
    await execFileAsync(MAC_CONTROL_BIN, ['scroll', String(pt.xPct), String(pt.yPct), String(dy)], { timeout: 3000 });
    return { ok: true, summary: `已向${dir === 'up' ? '上' : '下'}滚动屏幕` };
  } catch (err) {
    return { ok: false, error: `滚动失败：${String(err?.message || err).slice(0, 120)}` };
  }
}

async function handleMacType(args) {
  const text = String(args.text || '');
  const pressEnter = Boolean(args.pressEnter);
  if (!text) return { ok: false, error: '缺少要输入的文本' };
  if (process.platform !== 'darwin') return { ok: false, error: '仅适配 macOS' };
  // Clipboard paste through native CGEvent is the primary path (supports Chinese and other IMEs).
  try {
    await new Promise((resolve, reject) => {
      const p = spawn('pbcopy');
      p.on('close', () => resolve());
      p.on('error', reject);
      p.stdin.end(text);
    });
    if (await ensureMacControlHelper()) {
      await execFileAsync(MAC_CONTROL_BIN, ['hotkey', '9', '1'], { timeout: 2000 });
      if (pressEnter) {
        await new Promise((r) => setTimeout(r, 80));
        await execFileAsync(MAC_CONTROL_BIN, ['hotkey', '36', '0'], { timeout: 2000 });
      }
      return { ok: true, provider: 'macos-cgevent', summary: `已通过 Mac 原生键盘输入：${text.slice(0, 32)}${text.length > 32 ? '…' : ''}` };
    }
  } catch {}
  if (getComputerUseProvider() === 'peekaboo') {
    const frontmost = await getMacFrontmostContext();
    if (!frontmost.frontmostApp) return { ok: false, provider: 'peekaboo', error: '无法识别当前输入目标应用。' };
    const pasted = await handleComputerUse({
      toolName: 'paste',
      toolArgs: { app: frontmost.frontmostApp, text },
    });
    if (!pasted.ok || !pressEnter) return pasted;
    const observed = await handleComputerUse({
      toolName: 'inspect_ui',
      toolArgs: { app_target: frontmost.frontmostApp, fresh: true },
    });
    if (!observed.snapshotId) return { ok: false, provider: 'peekaboo', error: '文字已交给目标应用，但没有新鲜界面回执，未按回车。' };
    const pressed = await handleComputerUse({
      toolName: 'press',
      toolArgs: { keys: ['Return'], snapshot: observed.snapshotId },
    });
    return { ...pressed, summary: pressed.summary || '已输入文本并按下回车。' };
  }
  try {
    await new Promise((resolve, reject) => {
      const p = spawn('pbcopy');
      p.on('close', () => resolve());
      p.on('error', reject);
      p.stdin.end(text);
    });

    // Prefer Open Computer Use (`ocu input key super+v`) — Chinese/IME-immune and uses granted OCU Accessibility!
    const ocuBin = resolveOcuBin();
    if (ocuBin) {
      try {
        await runOcuInput(['key', 'super+v'], 2500);
        if (pressEnter) {
          await new Promise((r) => setTimeout(r, 70));
          await runOcuInput(['key', 'Return'], 2500);
        }
        return { ok: true, provider: 'open-computer-use', summary: `已输入：${text.slice(0, 32)}${text.length > 32 ? '…' : ''}` };
      } catch {}
    }

    // Native Swift 15ms CGEvent paste (100% immune to Chinese Pinyin IME & 20x faster than osascript!)
    const swiftOk = await ensureMacControlHelper();
    if (swiftOk) {
      await execFileAsync(MAC_CONTROL_BIN, ['hotkey', '9', '1'], { timeout: 2000 });
      if (pressEnter) {
        await new Promise((r) => setTimeout(r, 80));
        await execFileAsync(MAC_CONTROL_BIN, ['hotkey', '36', '0'], { timeout: 2000 });
      }
      return { ok: true, summary: `已输入：${text.slice(0, 32)}${text.length > 32 ? '…' : ''}` };
    }
    const steps = [
      '-e',
      'tell application "System Events"',
      '-e',
      '  key code 9 using command down',
      ...(pressEnter ? ['-e', '  delay 0.12', '-e', '  key code 36'] : []),
      '-e',
      'end tell',
    ];
    await execFileAsync('osascript', steps, { timeout: 5000 });
    return { ok: true, summary: `已输入：${text.slice(0, 32)}${text.length > 32 ? '…' : ''}` };
  } catch (err) {
    return {
      ok: false,
      error: `无法向当前应用键入文本（请在 macOS 辅助功能中允许控制）：${String(err?.message || err).slice(0, 120)}`,
    };
  }
}

// Complete US-ANSI hardware key codes (100% immune to Chinese Pinyin / Arabic / non-Latin IME!)
const KEY_CODE_MAP = {
  a: 0,
  s: 1,
  d: 2,
  f: 3,
  h: 4,
  g: 5,
  z: 6,
  x: 7,
  c: 8,
  v: 9,
  b: 11,
  q: 12,
  w: 13,
  e: 14,
  r: 15,
  y: 16,
  t: 17,
  1: 18,
  2: 19,
  3: 20,
  4: 21,
  6: 22,
  5: 23,
  9: 25,
  7: 26,
  8: 28,
  0: 29,
  o: 31,
  u: 32,
  i: 34,
  p: 35,
  enter: 36,
  return: 36,
  l: 37,
  j: 38,
  k: 40,
  n: 45,
  m: 46,
  tab: 48,
  space: 49,
  delete: 51,
  backspace: 51,
  escape: 53,
  esc: 53,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
};

async function handleMacHotkey(args) {
  const raw = String(args.keys || args.key || '').trim().toLowerCase();
  if (!raw) return { ok: false, error: '缺少快捷键参数' };
  if (process.platform !== 'darwin') return { ok: false, error: '仅适配 macOS' };
  const parts = raw.split('+').map((s) => s.trim()).filter(Boolean);
  const key = parts[parts.length - 1];
  let nativeMask = 0;
  if (parts.includes('cmd') || parts.includes('command') || parts.includes('meta')) nativeMask |= 1;
  if (parts.includes('shift')) nativeMask |= 2;
  if (parts.includes('alt') || parts.includes('option')) nativeMask |= 4;
  if (parts.includes('ctrl') || parts.includes('control')) nativeMask |= 8;
  if (KEY_CODE_MAP[key] != null && await ensureMacControlHelper()) {
    try {
      await execFileAsync(MAC_CONTROL_BIN, ['hotkey', String(KEY_CODE_MAP[key]), String(nativeMask)], { timeout: 2000 });
      return { ok: true, provider: 'macos-cgevent', summary: `已通过 Mac 原生键盘执行快捷键 ${raw}` };
    } catch {}
  }
  if (getComputerUseProvider() === 'peekaboo') {
    const observed = await handleComputerUse({
      toolName: 'inspect_ui',
      toolArgs: { app_target: 'frontmost', fresh: true },
    });
    if (!observed.snapshotId) return { ok: false, provider: 'peekaboo', error: '没有获得新鲜界面快照，未发送快捷键。' };
    const result = await handleComputerUse({
      toolName: 'press',
      toolArgs: { keys: [raw], snapshot: observed.snapshotId },
    });
    return { ...result, summary: result.summary || ('已按下快捷键 ' + raw) };
  }
  let modMask = 0;
  const mods = [];
  if (parts.includes('cmd') || parts.includes('command') || parts.includes('meta')) {
    modMask |= 1;
    mods.push('command down');
  }
  if (parts.includes('shift')) {
    modMask |= 2;
    mods.push('shift down');
  }
  if (parts.includes('alt') || parts.includes('option')) {
    modMask |= 4;
    mods.push('option down');
  }
  if (parts.includes('ctrl') || parts.includes('control')) {
    modMask |= 8;
    mods.push('control down');
  }

  // Prefer Open Computer Use (`ocu input key`) when installed so hotkeys work via OCU's granted Accessibility!
  const ocuBin = resolveOcuBin();
  if (ocuBin) {
    const ocuKeyMap = {
      enter: 'Return',
      return: 'Return',
      esc: 'Escape',
      escape: 'Escape',
      tab: 'Tab',
      space: 'space',
      backspace: 'BackSpace',
      delete: 'BackSpace',
      up: 'Up',
      down: 'Down',
      left: 'Left',
      right: 'Right',
      pageup: 'Page_Up',
      pagedown: 'Page_Down',
      home: 'Home',
      end: 'End',
    };
    const ocuParts = parts.map((p) => {
      if (p === 'cmd' || p === 'command' || p === 'meta' || p === 'super') return 'super';
      if (p === 'alt' || p === 'option') return 'alt';
      if (p === 'ctrl' || p === 'control') return 'ctrl';
      if (p === 'shift') return 'shift';
      return ocuKeyMap[p] || p;
    });
    try {
      await runOcuInput(['key', ocuParts.join('+')], 2500);
      await new Promise((r) => setTimeout(r, 70));
      return { ok: true, provider: 'open-computer-use', summary: `已按下快捷键 ${raw}` };
    } catch {}
  }

  // Fast 15ms native Swift CGEvent hotkey when key code is known!
  if (KEY_CODE_MAP[key] != null && (await ensureMacControlHelper())) {
    try {
      await execFileAsync(MAC_CONTROL_BIN, ['hotkey', String(KEY_CODE_MAP[key]), String(modMask)], { timeout: 2000 });
      await new Promise((r) => setTimeout(r, 90));
      return { ok: true, summary: `已按下快捷键 ${raw}` };
    } catch {}
  }

  const modClause = mods.length > 0 ? ` using {${mods.join(', ')}}` : '';
  const line =
    KEY_CODE_MAP[key] != null
      ? `key code ${KEY_CODE_MAP[key]}${modClause}`
      : `keystroke "${key.replace(/"/g, '\\"').slice(0, 1)}"${modClause}`;
  try {
    await execFileAsync('osascript', ['-e', `tell application "System Events" to ${line}`], { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true, summary: `已按下快捷键 ${raw}` };
  } catch (err) {
    return { ok: false, error: `快捷键执行失败（需开启辅助功能权限）：${String(err?.message || err).slice(0, 120)}` };
  }
}

// Local atomic multi-action batch executor (0ms network latency between chained steps!)
// ---------- Skydive-Class Human Takeover & Ephemeral Frame Stream State ----------
let humanTakeoverAborted = false;
let lastExpectedCursor = null; // { x, y, ts }
let programmaticMouseInFlight = 0;
let programmaticMouseGraceUntil = 0;

function markProgrammaticMouseStart() {
  programmaticMouseInFlight += 1;
  programmaticMouseGraceUntil = Date.now() + 2200;
}

function markProgrammaticMouseEnd(px, py) {
  programmaticMouseInFlight = Math.max(0, programmaticMouseInFlight - 1);
  programmaticMouseGraceUntil = Date.now() + 1600;
  if (Number.isFinite(px) && Number.isFinite(py)) {
    lastExpectedCursor = { x: px, y: py, ts: Date.now() };
  }
}
let frameStreamTimer = null;
let frameStreamBusy = false;
let lastStreamFrameHash = '';

async function sampleCursorPositionFast() {
  try {
    const ocuPos = await getOcuCursorPosition();
    if (ocuPos && typeof ocuPos.x === 'number' && typeof ocuPos.y === 'number') {
      return { x: ocuPos.x, y: ocuPos.y };
    }
  } catch {}
  return null;
}

function notifyHumanTakeover(reason) {
  humanTakeoverAborted = true;
  stopBackgroundFrameStream();
  try {
    if (desktopRelaySocket && desktopRelaySocket.readyState === 1) {
      desktopRelaySocket.send(
        JSON.stringify({
          type: 'human_takeover',
          reason: reason || '检测到真人移动鼠标，已毫秒级交还电脑控制权。',
          ts: Date.now(),
        }),
      );
    }
  } catch {}
}

async function checkHumanCursorTakeover() {
  if (humanTakeoverAborted) return true;
  if (programmaticMouseInFlight > 0 || Date.now() < programmaticMouseGraceUntil) return false;
  if (!lastExpectedCursor || Date.now() - lastExpectedCursor.ts > 6000) return false;
  const cur = await sampleCursorPositionFast();
  if (!cur) return false;
  const dx = cur.x - lastExpectedCursor.x;
  const dy = cur.y - lastExpectedCursor.y;
  const dist = Math.hypot(dx, dy);
  if (dist > 48) {
    notifyHumanTakeover('检测到您移动了鼠标，贾维斯已立即交还控制权并保存断点。');
    return true;
  }
  return false;
}

function stopLiveScreenProcess() {
  if (liveScreenProc) {
    const proc = liveScreenProc;
    liveScreenProc = null;
    try { proc.kill('SIGTERM'); } catch {}
  }
  latestLiveScreenFrame = null;
}

function stopBackgroundFrameStream() {
  stopLiveScreenProcess();
  if (frameStreamTimer) {
    clearInterval(frameStreamTimer);
    frameStreamTimer = null;
  }
  frameStreamBusy = false;
  lastStreamFrameHash = '';
}

function startNativeAppleScreenStream(intervalMs, maxWidth, isPassiveEyes) {
  if (process.platform !== 'darwin' || !fs.existsSync(LIVE_SCREEN_BIN)) return false;
  try {
    const proc = spawn(LIVE_SCREEN_BIN, [String(intervalMs), String(maxWidth)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    liveScreenProc = proc;
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.type === 'ready') {
            console.log(`[J.A.R.V.I.S. LiveEyes] Apple ScreenCaptureKit SCStream active (${msg.width}x${msg.height})`);
          } else if (msg.type === 'frame' && typeof msg.data === 'string' && msg.data.length > 200) {
            const hash = crypto.createHash('sha1').update(msg.data.slice(0, 8192)).digest('hex').slice(0, 16);
            latestLiveScreenFrame = {
              data: msg.data,
              mimeType: msg.mimeType || 'image/jpeg',
              hash,
              receivedAt: Date.now(),
            };
            if (desktopRelaySocket && desktopRelaySocket.readyState === 1 && hash !== lastStreamFrameHash) {
              lastStreamFrameHash = hash;
              desktopRelaySocket.send(
                JSON.stringify({
                  type: 'screen_frame_update',
                  data: msg.data,
                  mimeType: msg.mimeType || 'image/jpeg',
                  hash,
                  source: 'apple-screencapturekit',
                  ts: Date.now(),
                }),
              );
            }
          }
        } catch {}
      }
    });
    proc.stderr.on('data', (chunk) => {
      const txt = chunk.toString('utf8').trim();
      if (txt) console.warn('[J.A.R.V.I.S. LiveEyes] SCStream:', txt.slice(0, 200));
    });
    proc.on('exit', () => {
      if (liveScreenProc === proc) liveScreenProc = null;
    });
    if (!isPassiveEyes) {
      frameStreamTimer = setInterval(async () => {
        try { await checkHumanCursorTakeover(); } catch {}
      }, Math.max(400, intervalMs));
      frameStreamTimer.unref?.();
    }
    return true;
  } catch {
    return false;
  }
}

function startBackgroundFrameStream(opts = {}) {
  stopBackgroundFrameStream();
  const isPassiveEyes = opts.passive === true || !opts.taskId;
  if (!isPassiveEyes) humanTakeoverAborted = false;
  const intervalMs = Math.max(400, Math.min(2500, Number(opts.intervalMs) || 850));
  const maxWidth = Math.max(480, Math.min(1080, Number(opts.maxWidth) || 960));

  // Prefer Apple native ScreenCaptureKit (SCStream) real-time GPU screen sharing over polling screencapture CLI!
  if (startNativeAppleScreenStream(intervalMs, maxWidth, isPassiveEyes)) {
    return;
  }

  frameStreamTimer = setInterval(async () => {
    if (frameStreamBusy || !desktopRelaySocket || desktopRelaySocket.readyState !== 1) return;
    frameStreamBusy = true;
    try {
      if (!isPassiveEyes && (await checkHumanCursorTakeover())) return;
      const snap = await captureScreenSnapshot(maxWidth);
      if (!snap || !snap.base64) return;
      const hash = crypto.createHash('sha1').update(snap.base64.slice(0, 8192)).digest('hex').slice(0, 16);
      if (hash !== lastStreamFrameHash) {
        lastStreamFrameHash = hash;
        desktopRelaySocket.send(
          JSON.stringify({
            type: 'screen_frame_update',
            data: snap.base64,
            mimeType: snap.mimeType || 'image/jpeg',
            hash,
            ts: Date.now(),
          }),
        );
      }
    } catch {
      // non-fatal frame stream tick
    } finally {
      frameStreamBusy = false;
    }
  }, intervalMs);
  frameStreamTimer.unref?.();
}

async function handleBatchActions(args) {
  const list = Array.isArray(args.actions) ? args.actions.slice(0, 6) : [];
  if (list.length === 0) return { ok: false, error: '批量动作列表为空' };
  humanTakeoverAborted = false;
  const initialCursor = await sampleCursorPositionFast();
  if (initialCursor) lastExpectedCursor = { ...initialCursor, ts: Date.now() };
  const results = [];
  let lastImported = null;
  for (const step of list) {
    if (await checkHumanCursorTakeover()) {
      return {
        ok: false,
        humanTakeover: true,
        results,
        error: '检测到您移动了鼠标，已立即停止批量动作并交还控制权。',
      };
    }
    const act = String(step?.action || '').trim();
    const actArgs = step?.args && typeof step.args === 'object' ? step.args : {};
    if (!act) continue;
    if (act === 'wait') {
      const ms = Math.min(3000, Math.max(50, Number(actArgs.ms) || 250));
      await new Promise((r) => setTimeout(r, ms));
      results.push({ action: 'wait', ok: true, summary: `等待 ${ms}ms` });
      continue;
    }
    const res = await executeLocalAction(act, actArgs);
    const afterCursor = await sampleCursorPositionFast();
    if (afterCursor) lastExpectedCursor = { ...afterCursor, ts: Date.now() };
    results.push({ action: act, ok: Boolean(res?.ok), summary: String(res?.summary || res?.error || act), sent: res?.sent });
    if (res?.fileBase64 && res?.filename) lastImported = res;
    if (!res?.ok) {
      return {
        ok: false,
        sent: res?.sent,
        results,
        error: String(res?.error || `执行 ${act} 失败`),
      };
    }
  }
  const summaries = results.filter((r) => r.action !== 'wait').map((r) => r.summary);
  return {
    ok: true,
    results,
    ...(lastImported ? { fileBase64: lastImported.fileBase64, filename: lastImported.filename, title: lastImported.title, author: lastImported.author, language: lastImported.language, mimeType: lastImported.mimeType, localPath: lastImported.localPath } : {}),
    summary: summaries[summaries.length - 1] || '已完成连续操作',
  };
}

const DANGEROUS_APPLESCRIPT_RE =
  /(?:\bdo\s+shell\s+script\b|\brm\s+-rf\b|\bmkfs\b|\bdiskutil\s+erase\b|\bshutdown\b|\breboot\b|\brestart\b|\bpasswd\b|\bkeychain\b|security\s+find-|delete\s+every)/i;

async function handleMacAppleScript(args) {
  const script = String(args.script || '').trim();
  if (!script || script.length > 4000) return { ok: false, error: '脚本为空或过长' };
  if (DANGEROUS_APPLESCRIPT_RE.test(script)) {
    return { ok: false, blockedByPolicy: true, error: '安全策略已拦截高危或含 do shell script 绕过的 AppleScript 指令。' };
  }
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
    return { ok: true, output: stdout.trim().slice(0, 2000), summary: `已执行 macOS 自动化脚本${stdout.trim() ? `：${stdout.trim().slice(0, 140)}` : ''}` };
  } catch (err) {
    return { ok: false, error: `macOS 脚本执行失败：${String(err?.message || err).slice(0, 160)}` };
  }
}

const DANGEROUS_SHELL_RE =
  /(?:\brm\s+(?:-[a-z]*\s+)*(?:-[a-z]*r[a-z]*|-[a-z]*f[a-z]*|--recursive|--force)|\bmkfs\b|\bdd\s+if=|\bdiskutil\s+erase\b|:\(\)\s*\{|\bsudo\b|\bsu\s+-|\bshutdown\b|\breboot\b|\bhalt\b|\bnvram\b|\bcsrutil\b|\bpasswd\b|\bchmod\s+777\b|(?:curl|wget)\b[^\n|]*\|\s*(?:sh|bash|zsh|node|python)|base64\s+(?:-d|--decode)[^\n|]*\|\s*(?:sh|bash|zsh|node|python)|(?:\.ssh\/|\.one-jarvis\/bridge-token|\.jarvis-master-secret|\.env\b|Keychain|security\s+find-(?:generic|internet)-password|\/etc\/shadow|id_rsa|id_ed25519)|\b(?:osascript|python3?|perl|ruby|node)\s+-(?:e|c)\b.*(?:socket|subprocess|child_process|urllib|http|curl|wget|eval|exec)|\b(?:nc|netcat|ncat|socat)\b)/i;

async function handleMacShell(args) {
  const cmd = String(args.command || '').trim();
  if (!cmd || cmd.length > 1200) return { ok: false, error: '命令为空或过长' };
  if (DANGEROUS_SHELL_RE.test(cmd)) {
    return { ok: false, blockedByPolicy: true, error: '安全护栏已阻止高危破坏性、远程管道执行或敏感凭据访问命令。' };
  }
  try {
    const { stdout, stderr } = await execFileAsync('/bin/zsh', ['-lc', cmd], {
      cwd: HOME_DIR,
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH || ''}` },
    });
    const out = (stdout || stderr || '').trim().slice(0, 2400);
    return { ok: true, output: out, summary: out ? `本机命令执行完成：${out.slice(0, 180)}` : '本机命令已执行完成' };
  } catch (err) {
    return { ok: false, error: `命令执行失败：${String(err?.stderr || err?.message || err).slice(0, 180)}` };
  }
}

// WeChat on macOS often exposes NO Accessibility windows/controls even while
// its main window is visibly open and logged in (verified on owner's Mac
// 2026-12-23: process com.tencent.xinWeChat running, AX windows empty).
// So "is WeChat open" must NOT depend on AX alone: combine process presence
// (pgrep, no AX needed), the app's own AppleScript window list/bounds, and
// AX state when available. Any positive signal counts as open.
async function weChatProcessRunning() {
  for (const argv of [['-x', 'WeChat'], ['-f', 'xinWeChat']]) {
    try {
      const { stdout } = await execFileAsync('pgrep', argv, { timeout: 3000 });
      if (stdout.trim()) return true;
    } catch {}
  }
  return false;
}

async function weChatAppWindowInfo() {
  // Ask WeChat itself (not System Events/AX) for its windows + bounds.
  const script = `
try
  tell application "WeChat"
    set wc to count of windows
    if wc is 0 then return "0|0|0|0|0"
    set b to bounds of window 1
    return wc & "|" & (item 1 of b) & "|" & (item 2 of b) & "|" & (item 3 of b) & "|" & (item 4 of b)
  end tell
on error
  return "ERR|0|0|0|0"
end try`;
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 5000 });
    const parts = stdout.trim().split('|').map((s) => Number(s) || 0);
    const [winCount = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0] = parts;
    return { winCount, bounds: winCount > 0 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null };
  } catch {
    return { winCount: 0, bounds: null };
  }
}

async function inspectWeChatWindowState() {
  const script = `
tell application "System Events"
  if not (exists process "WeChat") then return "NOT_RUNNING|0|0|0|false"
  tell process "WeChat"
    set frontName to name of first application process whose frontmost is true
    set winCount to count of windows
    set maxW to 0
    set maxH to 0
    repeat with w in windows
      try
        set sz to size of w
        if (item 1 of sz) > maxW then
          set maxW to (item 1 of sz)
          set maxH to (item 2 of sz)
        end if
      end try
    end repeat
    set searchEnabled to "unknown"
    try
      set searchEnabled to (enabled of menu item "搜索" of menu "编辑" of menu bar 1) as text
    on error
      try
        set searchEnabled to (enabled of menu item "Search" of menu "Edit" of menu bar 1) as text
      end try
    end try
    return frontName & "|" & winCount & "|" & maxW & "|" & maxH & "|" & searchEnabled
  end tell
end tell`;
  const [procRunning, appInfo] = await Promise.all([weChatProcessRunning(), weChatAppWindowInfo()]);
  let ax = { running: false, frontmost: '', winCount: 0, maxW: 0, maxH: 0, searchEnabled: 'unknown' };
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 5000 });
    const [frontmost = '', winCountStr = '0', maxWStr = '0', maxHStr = '0', searchEnabled = 'unknown'] = stdout
      .trim()
      .split('|');
    ax = {
      running: frontmost !== 'NOT_RUNNING',
      frontmost: frontmost === 'NOT_RUNNING' ? '' : frontmost,
      winCount: Number(winCountStr) || 0,
      maxW: Number(maxWStr) || 0,
      maxH: Number(maxHStr) || 0,
      searchEnabled,
    };
  } catch {}
  const running = procRunning || ax.running || appInfo.winCount > 0;
  return {
    running,
    frontmost: ax.frontmost,
    // Process alive after activate/reopen counts as an open window even when
    // AX and the app dictionary both report zero windows.
    winCount: Math.max(ax.winCount, appInfo.winCount, running ? 1 : 0),
    maxW: Math.max(ax.maxW, appInfo.bounds?.w || 0),
    maxH: Math.max(ax.maxH, appInfo.bounds?.h || 0),
    bounds: appInfo.bounds,
    searchEnabled: ax.searchEnabled,
    axWinCount: ax.winCount,
    procRunning,
  };
}

const isWeChatFrontmost = (name) => /wechat|微信/i.test(String(name || ''));

async function handleSendWeChatMessage(args) {
  const rawContact = String(args.contact || args.recipient || args.to || '').trim();
  const contact = rawContact.replace(/^(?:我的|我)(?=[\u4e00-\u9fff]{1,6})/, '').trim() || rawContact;
  const message = String(args.message || args.text || '').trim();
  const autoSend = args.autoSend !== false && Boolean(message);
  if (!contact) return { ok: false, sent: false, error: '请告诉我您想给哪位微信好友发消息。' };
  if (process.platform !== 'darwin') return { ok: false, sent: false, error: '微信自动操作当前仅适配 macOS。' };

  const readClip = async () => {
    try {
      const { stdout } = await execFileAsync('pbpaste', [], { timeout: 2500 });
      return stdout;
    } catch {
      return '';
    }
  };
  const writeClip = (str) =>
    new Promise((resolve, reject) => {
      const p = spawn('pbcopy');
      p.on('close', () => resolve());
      p.on('error', reject);
      p.stdin.end(str);
    });
  const runOsa = (lines, timeout = 8000) => {
    const argv = [];
    for (const l of lines) argv.push('-e', l);
    return execFileAsync('osascript', argv, { timeout });
  };

  const savedClipboard = await readClip();
  try {
    // 1. Fast-path: check if WeChat is already open & ready; only launch/reopen if needed!
    let state = await inspectWeChatWindowState();
    if (!state.running || state.winCount === 0) {
      await execFileAsync('open', ['-a', 'WeChat'], { timeout: 5000 });
      for (let attempt = 0; attempt < 5; attempt++) {
        await runOsa([
          'tell application "WeChat" to reopen',
          'tell application "WeChat" to activate',
          'tell application "System Events" to set frontmost of process "WeChat" to true',
        ]).catch(() => {});
        await new Promise((r) => setTimeout(r, 260));
        state = await inspectWeChatWindowState();
        if (state.running && isWeChatFrontmost(state.frontmost)) break;
      }
    } else if (!isWeChatFrontmost(state.frontmost)) {
      await runOsa([
        'tell application "WeChat" to activate',
        'tell application "System Events" to set frontmost of process "WeChat" to true',
      ]).catch(() => {});
      await new Promise((r) => setTimeout(r, 150));
      state = await inspectWeChatWindowState();
    }

    // 2. HONEST PRE-FLIGHT VERIFICATION (Zero lies!)
    if (!state.running || state.winCount === 0) {
      return {
        ok: false,
        sent: false,
        contact,
        error: '微信主窗口未能打开，请先在 Mac 上打开微信并登录，本次未发送消息。',
      };
    }
    if (state.bounds && state.maxW > 0 && state.maxW < 450) {
      return {
        ok: false,
        sent: false,
        contact,
        needsWeChatLogin: true,
        error: '您的 Mac 微信当前处于未登录或锁定界面（请先扫码登录或解锁微信），本次未发送消息。',
      };
    }
    // searchEnabled==='false' alone no longer blocks: without AX the menu
    // state is unreliable; the Cmd+F + coordinate-click fallback below and
    // the contact probe decide honestly whether search actually worked.

    // 3. Single batched IME-immune Search + Open Chat + Focus Verification (cuts 5s -> ~1.1s!)
    // Coordinate fallback: when AX exposes no search field, click where the
    // search box sits in the main window (top of the chat list) using the
    // app-reported window bounds, then Cmd+F as a second fallback.
    const searchClickLines = state.bounds
      ? [
          '  try',
          `    tell process "WeChat" to click at {${Math.round(state.bounds.x + 150)}, ${Math.round(state.bounds.y + 48)}}`,
          '    delay 0.18',
          '  end try',
        ]
      : [];
    if (state.bounds && state.bounds.w > 450 && state.bounds.h > 350) {
      await handleMacClick({
        xPx: Math.round(state.bounds.x + 150),
        yPx: Math.round(state.bounds.y + 48),
      }).catch(() => {});
      await new Promise((r) => setTimeout(r, 150));
    }
    // Use native CGEvent (MAC_CONTROL_BIN) which has verified Accessibility trust — never rely on osascript key codes!
    const sendNativeKey = async (code, mask = 0) => {
      if (await ensureMacControlHelper()) {
        await execFileAsync(MAC_CONTROL_BIN, ['hotkey', String(code), String(mask)], { timeout: 2500 });
        return true;
      }
      return false;
    };
    await writeClip(contact);
    // Focus search box via Cmd+F (key 3 + cmd mask 1), select all (Cmd+A = 0,1), delete (51), paste (Cmd+V = 9,1), Enter (36)
    await sendNativeKey(3, 1);
    await new Promise((r) => setTimeout(r, 220));
    await sendNativeKey(0, 1);
    await new Promise((r) => setTimeout(r, 60));
    await sendNativeKey(51, 0);
    await new Promise((r) => setTimeout(r, 60));
    await sendNativeKey(9, 1);
    await new Promise((r) => setTimeout(r, 650));
    await sendNativeKey(36, 0);
    await new Promise((r) => setTimeout(r, 350));

    // 4. CLOSED-LOOP VERIFICATION #1 (batched frontmost check + sentinel probe!)
    const EMPTY_PROBE = '__JARVIS_WECHAT_PROBE_EMPTY__';
    await writeClip(EMPTY_PROBE);
    const { stdout: postFront } = await runOsa([
      'tell application "System Events"',
      '  set fn to name of first application process whose frontmost is true',
      '  if fn is "WeChat" or fn is "微信" then',
      '    key code 0 using command down',
      '    delay 0.06',
      '    key code 8 using command down',
      '    delay 0.08',
      '  end if',
      '  return fn',
      'end tell',
    ]);
    if (!isWeChatFrontmost(postFront.trim())) {
      return {
        ok: false,
        sent: false,
        contact,
        error: '微信窗口失去焦点，为避免误操作已停止，本次未发送消息。',
      };
    }

    let focusedAfterEnter = (await readClip()).trim();
    // WeChat 4.x Qt search retry: if Return alone kept focus in search box, press Down Arrow + Return!
    if (focusedAfterEnter === contact) {
      await runOsa([
        'tell application "System Events"',
        '  set frontmost of process "WeChat" to true',
        '  key code 125',
        '  delay 0.18',
        '  key code 36',
        '  delay 0.32',
        'end tell',
      ]).catch(() => {});
      await writeClip(EMPTY_PROBE);
      await runOsa([
        'tell application "System Events"',
        '  key code 0 using command down',
        '  delay 0.06',
        '  key code 8 using command down',
        '  delay 0.08',
        'end tell',
      ]).catch(() => {});
      focusedAfterEnter = (await readClip()).trim();
    }
    if (focusedAfterEnter === contact) {
      await runOsa(['tell application "System Events" to key code 51']).catch(() => {});
      console.log(`[J.A.R.V.I.S. WeChat] contact="${contact}" ok=false sent=false reason=contact_not_found`);
      return {
        ok: false,
        sent: false,
        contact,
        error: `微信里没有找到名为「${contact}」的联系人，请确认微信备注名是否一致，本次未发送消息。`,
      };
    }
    if (focusedAfterEnter !== EMPTY_PROBE && focusedAfterEnter.length > 220) {
      // Recover by clicking WeChat's bottom-right message input box explicitly!
      if (state.bounds && state.bounds.w > 450 && state.bounds.h > 350) {
        await handleMacClick({
          xPx: Math.round(state.bounds.x + state.bounds.w * 0.65),
          yPx: Math.round(state.bounds.y + state.bounds.h - 70),
        }).catch(() => {});
        await new Promise((r) => setTimeout(r, 180));
      } else {
        console.log(`[J.A.R.V.I.S. WeChat] contact="${contact}" ok=false sent=false reason=focus_not_in_input`);
        return {
          ok: false,
          sent: false,
          contact,
          error: '焦点不在微信聊天输入框内，为防止误操作已中止，本次未发送消息。',
        };
      }
    }

    // 5. If user didn't give message body yet, report HONESTLY (sent: false)
    if (!message) {
      return {
        ok: true,
        sent: false,
        contact,
        summary: `已打开微信「${contact}」的聊天窗口，还没发消息，您想发什么？`,
      };
    }

    // 6. Explicitly glide & click WeChat's bottom-right message input box, then paste & send via native CGEvent!
    if (state.bounds && state.bounds.w > 450 && state.bounds.h > 350) {
      await handleMacClick({
        xPx: Math.round(state.bounds.x + state.bounds.w * 0.65),
        yPx: Math.round(state.bounds.y + state.bounds.h - 70),
      }).catch(() => {});
      await new Promise((r) => setTimeout(r, 180));
    }
    await writeClip(message);
    await sendNativeKey(9, 1);
    if (autoSend) {
      await new Promise((r) => setTimeout(r, 160));
      await sendNativeKey(36, 0);
    }

    if (!autoSend) {
      return {
        ok: true,
        sent: false,
        contact,
        message,
        summary: `已在「${contact}」输入框填好：「${message}」，等您确认发送。`,
      };
    }

    // 7. CLOSED-LOOP VERIFICATION #2: Verify input box cleared (auto-fallback to Cmd+Return if needed!)
    await new Promise((r) => setTimeout(r, 220));
    const SENT_PROBE = '__JARVIS_WECHAT_SENT_PROBE__';
    await writeClip(SENT_PROBE);
    await runOsa([
      'tell application "System Events"',
      '  key code 0 using command down',
      '  delay 0.06',
      '  key code 8 using command down',
      '  delay 0.08',
      'end tell',
    ]);
    let remainingInBox = (await readClip()).trim();

    if (remainingInBox === message) {
      await runOsa([
        'tell application "System Events"',
        '  key code 36 using command down',
        '  delay 0.22',
        'end tell',
      ]);
      await writeClip(SENT_PROBE);
      await runOsa([
        'tell application "System Events"',
        '  key code 0 using command down',
        '  delay 0.06',
        '  key code 8 using command down',
        '  delay 0.08',
        'end tell',
      ]);
      remainingInBox = (await readClip()).trim();
    }

    if (remainingInBox === message) {
      return {
        ok: false,
        sent: false,
        contact,
        message,
        error: `消息已填入「${contact}」的输入框，但未能触发发送，请看一眼微信窗口。`,
      };
    }

    // Post-send anti-false-positive check: verify WeChat stayed frontmost (focus wasn't stolen by a popup)
    const postState = await inspectWeChatWindowState();
    const stillFocusedWeChat = postState.running && /wechat|微信/i.test(postState.frontmost || '');
    const probeReturnedGarbage = remainingInBox === SENT_PROBE;
    if (!stillFocusedWeChat) {
      return {
        ok: true,
        sent: false,
        verified: false,
        contact,
        message,
        summary: `发送期间焦点离开了微信（当前为 ${postState.frontmost || '其他窗口'}），无法确认是否发出，请看一眼微信窗口。`,
      };
    }

    const strongVerified = !probeReturnedGarbage && remainingInBox !== message;
    return {
      ok: true,
      sent: true,
      verified: strongVerified,
      contact,
      message,
      summary: strongVerified
        ? `已给「${contact}」发好了：「${message}」`
        : `已尝试给「${contact}」发送：「${message}」，但未能 100% 机检气泡上屏，请扫一眼确认。`,
    };
  } catch (err) {
    const errMsg = String(err?.message || err);
    console.log(`[J.A.R.V.I.S. WeChat] contact="${contact}" ok=false sent=false exception="${errMsg.slice(0, 160)}"`);
    if (/1002|not allowed to send keystrokes|辅助功能|assistive/i.test(errMsg)) {
      return {
        ok: false,
        sent: false,
        needsAccessibilityPermission: true,
        error: `未能自动操作微信（macOS 辅助功能权限未授权给后台进程）。请在「系统设置 → 隐私与安全性 → 辅助功能」中打开开关后再试。`,
      };
    }
    return { ok: false, sent: false, error: `微信自动化遇到异常（未发送）：${errMsg.slice(0, 120)}` };
  } finally {
    if (savedClipboard && savedClipboard !== '__JARVIS_WECHAT_PROBE_EMPTY__' && savedClipboard !== '__JARVIS_WECHAT_SENT_PROBE__') {
      await writeClip(savedClipboard).catch(() => {});
    }
  }
}

// ---- WeChat watch mode: route visible-window message changes into ONE ----
// Polls visible WeChat text, diffs against a baseline, and streams privacy-aware
// event cards to the authenticated website relay. Replies remain drafts until
// the active contact can be verified and the owner confirms the external send.
const WECHAT_WATCH_LOG = path.join(HOME_DIR, '.one-jarvis', 'wechat-watch.log');
let wechatWatch = { timer: null, baseline: null, autoReply: false, seen: new Set(), startedAt: null, events: [] };
let desktopRelaySocket = null;
const pendingDesktopEvents = [];

function emitDesktopEvent(event) {
  const envelope = { type: 'desktop_event', event: { source: 'mac', occurredAt: new Date().toISOString(), ...event } };
  try {
    if (desktopRelaySocket?.readyState === 1) {
      desktopRelaySocket.send(JSON.stringify(envelope));
      return;
    }
  } catch {}
  pendingDesktopEvents.push(envelope);
  if (pendingDesktopEvents.length > 20) pendingDesktopEvents.shift();
}

function wechatWatchLog(entry) {
  const { text, incoming, reply, preview, ...safeEntry } = entry || {};
  try {
    fs.mkdirSync(path.dirname(WECHAT_WATCH_LOG), { recursive: true, mode: 0o700 });
    fs.appendFileSync(WECHAT_WATCH_LOG, JSON.stringify({ at: new Date().toISOString(), ...safeEntry }) + '\n', { mode: 0o600 });
  } catch {}
  wechatWatch.events.push(safeEntry);
  if (wechatWatch.events.length > 50) wechatWatch.events.shift();
}

async function readWeChatVisibleTexts() {
  const script = `tell application "System Events"
  if not (exists process "WeChat") then return ""
  tell process "WeChat"
    if (count of windows) is 0 then return ""
    set vals to {}
    try
      repeat with el in (entire contents of window 1)
        try
          if role of el is "AXStaticText" then
            set v to value of el
            if v is not missing value and (length of (v as text)) > 0 then set end of vals to (v as text)
          end if
        end try
        if (count of vals) > 300 then exit repeat
      end repeat
    end try
    set AppleScript's text item delimiters to linefeed
    return vals as text
  end tell
end tell`;
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 8000 });
    return stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function pollWeChatWatch() {
  const lines = await readWeChatVisibleTexts();
  if (!lines.length) return;
  if (!wechatWatch.baseline) {
    wechatWatch.baseline = new Set(lines);
    wechatWatchLog({ type: 'baseline', count: lines.length });
    return;
  }
  const fresh = lines.filter((l) => !wechatWatch.baseline.has(l) && !wechatWatch.seen.has(l) && l.length >= 2 && l.length <= 600);
  for (const line of fresh.slice(0, 5)) {
    wechatWatch.seen.add(line);
    wechatWatchLog({ type: 'new_message_candidate', chars: line.length });
    await execFileAsync('osascript', ['-e', 'display notification "AI 中心已收到待检查事件" with title "贾维斯守消息"'], { timeout: 4000 }).catch(() => {});
    emitDesktopEvent({
      kind: 'wechat_message',
      title: '微信窗口有新内容',
      summary: '检测到当前窗口可见文字变化，可能是消息或界面更新；请先核对联系人和内容。',
      preview: line.slice(0, 600),
      replyMode: wechatWatch.autoReply ? 'review_before_send' : 'observe_only',
    });
  }
  wechatWatch.baseline = new Set(lines);
}

async function handleWatchWeChatMessages(args = {}) {
  if (process.platform !== 'darwin') return { ok: false, error: '微信守消息当前仅适配 macOS。' };
  const state = await inspectWeChatWindowState();
  if (!state.running || state.winCount === 0) {
    await execFileAsync('open', ['-a', 'WeChat'], { timeout: 5000 }).catch(() => {});
  }
  if (wechatWatch.timer) clearInterval(wechatWatch.timer);
  wechatWatch = { timer: null, baseline: null, autoReply: args.autoReply === true, seen: new Set(), startedAt: new Date().toISOString(), events: [] };
  await pollWeChatWatch();
  const intervalMs = Math.max(3000, Number(args.intervalMs) || 5000);
  wechatWatch.timer = setInterval(() => { pollWeChatWatch().catch(() => {}); }, intervalMs);
  if (wechatWatch.timer.unref) wechatWatch.timer.unref();
  wechatWatchLog({ type: 'watch_started', replyMode: wechatWatch.autoReply ? 'review_before_send' : 'observe_only', intervalMs });
  emitDesktopEvent({ kind: 'watch_state', title: '微信守候已开启', summary: '贾维斯正在检测微信窗口当前可见的新内容；联系人和会话身份仍需核验。', replyMode: 'observe_only' });
  return {
    ok: true,
    watching: true,
    autoReply: false,
    autoReplyRequested: wechatWatch.autoReply,
    replyMode: wechatWatch.autoReply ? 'review_before_send' : 'observe_only',
    summary: wechatWatch.autoReply
      ? '微信守候已开启。当前窗口可见文字变化会进入 AI 中心待审；确认它是新消息并核对联系人后，才可让 AI 起草并由你确认发送。'
      : '微信守候已开启。当前窗口可见的新内容会进入 AI 中心待检查。喊「停止守微信」可立即停止。',
  };
}

function handleStopWeChatWatch() {
  if (wechatWatch.timer) clearInterval(wechatWatch.timer);
  wechatWatch.timer = null;
  wechatWatchLog({ type: 'watch_stopped' });
  emitDesktopEvent({ kind: 'watch_state', title: '微信守候已停止', summary: '贾维斯已停止检测微信新消息。', replyMode: 'observe_only' });
  return { ok: true, watching: false, summary: '已停止守微信。' };
}

function handleWeChatWatchStatus() {
  return {
    ok: true,
    watching: Boolean(wechatWatch.timer),
    autoReply: false,
    autoReplyRequested: wechatWatch.autoReply,
    replyMode: wechatWatch.autoReply ? 'review_before_send' : 'observe_only',
    startedAt: wechatWatch.startedAt,
    recentEvents: wechatWatch.events.slice(-10),
  };
}

async function handleCreatePdf(args) {
  const title = sanitizeFilename(String(args.title || '贾维斯整理文档'), '贾维斯整理文档');
  const rawBody = String(args.content || args.markdown || args.html || '').trim();
  if (!rawBody) return { ok: false, error: '缺少需要生成 PDF 的正文内容。' };
  const isHtml = /<(?:h1|h2|p|div|section|article|ul|ol)\b/i.test(rawBody);
  const bodyHtml = isHtml
    ? rawBody
    : rawBody
        .split(/\n{2,}/)
        .map((para) => {
          const t = para.trim();
          if (t.startsWith('### ')) return `<h3>${t.slice(4).replace(/</g, '&lt;')}</h3>`;
          if (t.startsWith('## ')) return `<h2>${t.slice(3).replace(/</g, '&lt;')}</h2>`;
          if (t.startsWith('# ')) return `<h1>${t.slice(2).replace(/</g, '&lt;')}</h1>`;
          return `<p>${t.replace(/</g, '&lt;').replace(/\n/g, '<br/>')}</p>`;
        })
        .join('\n');

  const fullHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 22mm 20mm; }
  body { font-family: "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif; color: #141413; line-height: 1.82; font-size: 14px; }
  header { border-bottom: 1.5px solid #141413; padding-bottom: 12px; margin-bottom: 22px; }
  h1 { font-size: 22px; font-weight: 700; margin: 0 0 6px; letter-spacing: 0.02em; }
  .meta { font-size: 11px; color: #66645E; }
  h2 { font-size: 16.5px; margin: 22px 0 8px; padding-left: 10px; border-left: 3px solid #B83227; }
  h3 { font-size: 14.5px; margin: 16px 0 6px; }
  p { margin: 0 0 11px; text-align: justify; }
  blockquote { margin: 14px 0; padding: 10px 14px; background: #F4F3EE; border-left: 3px solid #141413; color: #3D3C38; }
</style>
</head>
<body>
  <header>
    <h1>${title.replace(/</g, '&lt;')}</h1>
    <div class="meta">由 EARTH ONE · J.A.R.V.I.S. 整理排版 · ${new Date().toLocaleString('zh-CN')}</div>
  </header>
  <main>${bodyHtml}</main>
</body>
</html>`;

  const outPath = path.join(DOCS_OUTPUT_DIR, `${title}.pdf`);
  const pw = await loadPlaywright();
  if (!pw?.chromium) {
    return { ok: false, error: '本机 PDF 渲染引擎不可用。' };
  }
  const chromeExe =
    process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : undefined;
  let pdfBrowser = null;
  try {
    pdfBrowser = await pw.chromium.launch({
      headless: true,
      ...(chromeExe ? { executablePath: chromeExe } : { channel: 'chrome' }),
    });
    const page = await pdfBrowser.newPage();
    await page.setContent(fullHtml, { waitUntil: 'load' });
    await page.pdf({ path: outPath, format: 'A4', printBackground: true });
  } finally {
    if (pdfBrowser) await pdfBrowser.close().catch(() => {});
  }
  const st = fs.statSync(outPath);
  if (args.revealInFinder !== false && process.platform === 'darwin') {
    await execFileAsync('open', ['-R', outPath], { timeout: 4000 }).catch(() => {});
  }
  return {
    ok: true,
    localPath: outPath,
    filename: path.basename(outPath),
    sizeBytes: st.size,
    summary: `已为您整理排版并生成 PDF《${title}.pdf》（${formatBytesHuman(st.size)}），保存在 ${outPath}，已在访达中定位方便直接拖入微信发送。`,
  };
}

async function handleCleanupBackgroundApps(args) {
  if (process.platform !== 'darwin') {
    return { ok: false, error: '后台应用整理当前仅适配 macOS。' };
  }
  const protectedApps = new Set([
    'Finder',
    'Google Chrome',
    'Safari',
    'Terminal',
    'iTerm2',
    'System Settings',
    'Electron',
    'Antigravity',
    'Code',
    'Cursor',
  ]);
  const explicitTarget = String(args.appName || '').trim();
  if (explicitTarget) {
    const mapped = MAC_APP_ALIASES[explicitTarget.toLowerCase()] || MAC_APP_ALIASES[explicitTarget] || explicitTarget;
    if (protectedApps.has(mapped)) {
      return { ok: false, error: `为防止中断当前会话，不会自动关闭「${mapped}」。` };
    }
    try {
      await execFileAsync('osascript', ['-e', `tell application "${mapped.replace(/"/g, '')}" to quit`], { timeout: 5000 });
      return { ok: true, closed: [mapped], summary: `已为您安全退出后台应用：${mapped}` };
    } catch {
      return { ok: false, error: `未能退出「${mapped}」（可能未在运行）。` };
    }
  }

  // Gracefully quit non-essential background GUI apps (keeping frontmost app + browser + Finder safe!)
  const { stdout } = await execFileAsync(
    'osascript',
    [
      '-e',
      'tell application "System Events" to get name of (every application process whose background only is false)',
    ],
    { timeout: 4000 },
  );
  const macCtx = await getMacFrontmostContext();
  const running = stdout
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const toQuit = running.filter((app) => !protectedApps.has(app) && app !== macCtx.frontmostApp);
  const closed = [];
  for (const app of toQuit.slice(0, 8)) {
    try {
      await execFileAsync('osascript', ['-e', `tell application "${app.replace(/"/g, '')}" to quit`], { timeout: 3000 });
      closed.push(app);
    } catch {}
  }
  return {
    ok: true,
    runningBefore: running,
    closed,
    summary:
      closed.length > 0
        ? `已为您安全清理 ${closed.length} 个后台闲置应用：${closed.join('、')}（已保留浏览器与当前前台应用）。`
        : '当前后台已经非常干净，没有多余的闲置软件需要清理。',
  };
}

async function handleSystemControl(args) {
  const cmd = String(args.command || args.actionName || '').trim().toLowerCase();
  const val = args.value;
  if (process.platform !== 'darwin') {
    return { ok: false, error: '系统控制当前适配 macOS。' };
  }
  if (cmd === 'volume_set') {
    const n = Math.max(0, Math.min(100, Number(val) || 50));
    await execFileAsync('osascript', ['-e', `set volume output volume ${n}`]);
    return { ok: true, summary: `已将电脑音量调至 ${n}%` };
  }
  if (cmd === 'volume_up') {
    await execFileAsync('osascript', ['-e', 'set volume output volume ((output volume of (get volume settings)) + 15)']);
    return { ok: true, summary: '已调高电脑音量' };
  }
  if (cmd === 'volume_down') {
    await execFileAsync('osascript', ['-e', 'set volume output volume ((output volume of (get volume settings)) - 15)']);
    return { ok: true, summary: '已调低电脑音量' };
  }
  if (cmd === 'mute') {
    await execFileAsync('osascript', ['-e', 'set volume output muted true']);
    return { ok: true, summary: '电脑已静音' };
  }
  if (cmd === 'unmute') {
    await execFileAsync('osascript', ['-e', 'set volume output muted false']);
    return { ok: true, summary: '电脑已取消静音' };
  }
  if (cmd === 'toggle_dark_mode') {
    await execFileAsync('osascript', [
      '-e',
      'tell application "System Events" to tell appearance preferences to set dark mode to not dark mode',
    ]);
    return { ok: true, summary: '已切换 Mac 深浅色外观模式' };
  }
  if (cmd === 'sleep_display') {
    await execFileAsync('pmset', ['displaysleepnow']);
    return { ok: true, summary: '已熄屏锁屏' };
  }
  if (cmd === 'reveal_downloads') {
    await execFileAsync('open', [DOWNLOADS_DIR]);
    return { ok: true, path: DOWNLOADS_DIR, summary: '已在访达中打开下载文件夹' };
  }
  if (cmd === 'reveal_desktop') {
    await execFileAsync('open', [path.join(HOME_DIR, 'Desktop')]);
    return { ok: true, summary: '已在访达中打开桌面文件夹' };
  }
  if (cmd === 'notify') {
    const msg = String(val || args.message || '贾维斯随时待命').replace(/"/g, '\\"');
    await execFileAsync('osascript', ['-e', `display notification "${msg}" with title "J.A.R.V.I.S."`]);
    return { ok: true, summary: '已发送桌面通知' };
  }
  if (cmd === 'clipboard_read') {
    const { stdout } = await execFileAsync('pbpaste');
    return { ok: true, text: stdout.slice(0, 4000), summary: `已读取剪贴板内容：${stdout.trim().slice(0, 120) || '（为空）'}` };
  }
  if (cmd === 'clipboard_write') {
    const text = String(val || args.text || '');
    await new Promise((resolve, reject) => {
      const p = spawn('pbcopy');
      p.on('close', () => resolve());
      p.on('error', reject);
      p.stdin.end(text);
    });
    return { ok: true, summary: '已写入电脑剪贴板' };
  }
  if (cmd === 'clipboard_write_html') {
    // Rich HTML -> RTF clipboard via macOS textutil so pasting into WeChat Official Account editor preserves full formatting!
    const html = String(val || args.html || args.text || '');
    const tmpHtml = path.join(os.tmpdir(), `jarvis_clip_${Date.now()}.html`);
    try {
      fs.writeFileSync(tmpHtml, `<!doctype html><meta charset="utf-8">${html}`, 'utf8');
      const { stdout: rtfBuf } = await execFileAsync('textutil', ['-convert', 'rtf', '-stdout', tmpHtml], {
        encoding: 'buffer',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 6000,
      });
      await new Promise((resolve, reject) => {
        const p = spawn('pbcopy', ['-Prefer', 'rtf']);
        p.on('close', () => resolve());
        p.on('error', reject);
        p.stdin.end(rtfBuf);
      });
      return { ok: true, summary: '已将排版好的富文本文章写入 Mac 剪贴板，在公众号编辑器里按 Command+V 即可带排版粘贴' };
    } finally {
      try {
        fs.unlinkSync(tmpHtml);
      } catch {}
    }
  }
  if (cmd === 'active_app') {
    const { stdout } = await execFileAsync('osascript', [
      '-e',
      'tell application "System Events" to get name of first application process whose frontmost is true',
    ]);
    return { ok: true, appName: stdout.trim(), summary: `当前前台应用：${stdout.trim()}` };
  }
  if (cmd === 'open_earth_one') {
    await execFileAsync('open', [SITE_ORIGIN]);
    return { ok: true, summary: '已在浏览器打开 EARTH ONE 主站' };
  }
  return { ok: false, error: `暂不支持的系统指令：${cmd}` };
}

// ---------- Action 5: Local Files & Downloads Discovery + Book Reader ----------
function listLocalBookFiles(limit = 20) {
  const dirs = [BOOKS_DOWNLOAD_DIR, DOWNLOADS_DIR, path.join(HOME_DIR, 'Desktop'), path.join(HOME_DIR, 'Documents')];
  const found = [];
  const seen = new Set();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!/\.(pdf|epub|txt)$/i.test(ent.name)) continue;
      const fullPath = path.join(dir, ent.name);
      if (seen.has(fullPath)) continue;
      seen.add(fullPath);
      try {
        const st = fs.statSync(fullPath);
        if (st.size < 200 || st.size > 45 * 1024 * 1024) continue;
        found.push({
          path: fullPath,
          filename: ent.name,
          title: ent.name.replace(/\.(pdf|epub|txt)$/i, ''),
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          mimeType: guessMimeFromFilename(ent.name),
        });
      } catch {}
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, limit);
}

async function handleFindFiles(args) {
  const query = String(args.query || '').trim();
  if (!query) {
    const books = listLocalBookFiles(15);
    return { ok: true, files: books, summary: `在下载与文档目录找到 ${books.length} 本本地电子书` };
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync(
        'mdfind',
        ['-onlyin', HOME_DIR, `kMDItemFSName == "*${query.replace(/"/g, '')}*"c`],
        { timeout: 5000 },
      );
      const files = stdout
        .split('\n')
        .map((p) => p.trim())
        .filter((p) => p && !p.includes('/Library/') && !p.includes('/node_modules/'))
        .slice(0, 15)
        .map((p) => ({
          path: p,
          filename: path.basename(p),
          mimeType: guessMimeFromFilename(p),
        }));
      return {
        ok: true,
        files,
        summary:
          files.length > 0
            ? `在电脑上找到 ${files.length} 个与「${query}」相关的文件，前几个是：${files
                .slice(0, 3)
                .map((f) => f.filename)
                .join('、')}`
            : `电脑里没找到名称包含「${query}」的文件`,
      };
    } catch {}
  }
  const books = listLocalBookFiles(30).filter((b) => b.filename.toLowerCase().includes(query.toLowerCase()));
  return { ok: true, files: books, summary: `找到 ${books.length} 个匹配文件` };
}

function readLocalBookPayload(filePath, overrideTitle, overrideAuthor) {
  const stat = fs.statSync(filePath);
  if (stat.size > 45 * 1024 * 1024) {
    throw new Error('文件超过 45MB，暂不支持直接导入。');
  }
  const buf = fs.readFileSync(filePath);
  const filename = path.basename(filePath);
  const title = sanitizeFilename(overrideTitle || filename.replace(/\.(pdf|epub|txt)$/i, ''), '本地书籍');
  return {
    ok: true,
    localPath: filePath,
    filename,
    title,
    author: overrideAuthor || '',
    language: detectBookLang(title),
    mimeType: guessMimeFromFilename(filename),
    sizeBytes: buf.length,
    fileBase64: buf.toString('base64'),
    summary: `已读取本地书籍《${title}》（${Math.round(buf.length / 1024)} KB）`,
  };
}

async function handleImportLocalBook(args) {
  const explicitPath = String(args.path || '').trim();
  if (explicitPath && fs.existsSync(explicitPath)) {
    return readLocalBookPayload(explicitPath, args.title, args.author);
  }
  const query = String(args.query || '').trim().toLowerCase().replace(/[《》「」『』]/g, '');
  const books = listLocalBookFiles(30);
  if (books.length === 0) {
    return { ok: false, error: '电脑下载目录里还没有 PDF / EPUB / TXT 书籍文件。' };
  }
  const picked = query ? books.find((b) => b.filename.toLowerCase().includes(query)) || books[0] : books[0];
  return readLocalBookPayload(picked.path, args.title || picked.title, args.author);
}

// ---------- Action 6: Real Chrome Book Search -> Download -> Auto-Import to EARTH ONE ----------
async function downloadDirectFileToDisk(url, titleHint, extHint = '.epub') {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) return null;
    if (ct.includes('text/html') && !extHint.endsWith('.html')) return null;
    let ext = extHint;
    if (ct.includes('pdf') || buf.subarray(0, 4).toString('ascii') === '%PDF') ext = '.pdf';
    else if (ct.includes('epub') || url.toLowerCase().includes('.epub')) ext = '.epub';
    else if (ct.includes('text/plain') || url.toLowerCase().includes('.txt')) ext = '.txt';
    const fileName = `${sanitizeFilename(titleHint, 'book')}${ext}`;
    const destPath = path.join(BOOKS_DOWNLOAD_DIR, fileName);
    fs.writeFileSync(destPath, buf);
    return { destPath, fileName, ext, sizeBytes: buf.length };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchOpenBookDownloadCandidate(query) {
  try {
    const res = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(7000),
    });
    if (res.ok) {
      const data = await res.json();
      const hit = Array.isArray(data?.results) ? data.results[0] : null;
      if (hit?.formats) {
        const epubUrl = hit.formats['application/epub+zip'];
        const txtUrl = hit.formats['text/plain; charset=utf-8'] || hit.formats['text/plain'];
        const dlUrl = epubUrl || txtUrl;
        if (dlUrl) {
          return {
            source: 'Project Gutenberg',
            title: hit.title || query,
            author: hit.authors?.[0]?.name || '',
            downloadUrl: dlUrl,
            ext: epubUrl ? '.epub' : '.txt',
            pageUrl: `https://www.gutenberg.org/ebooks/${hit.id}`,
          };
        }
      }
    }
  } catch {}

  try {
    const iaUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      `(${query}) AND mediatype:texts`,
    )}&fl[]=identifier&fl[]=title&fl[]=creator&rows=5&output=json`;
    const res = await fetch(iaUrl, { signal: AbortSignal.timeout(7000) });
    if (res.ok) {
      const data = await res.json();
      const docs = data?.response?.docs || [];
      for (const doc of docs) {
        if (!doc?.identifier) continue;
        const metaRes = await fetch(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}/files`, {
          signal: AbortSignal.timeout(6000),
        });
        if (!metaRes.ok) continue;
        const meta = await metaRes.json();
        const files = Array.isArray(meta?.result) ? meta.result : [];
        const bestFile =
          files.find((f) => /\.epub$/i.test(String(f.name || '')) && Number(f.size || 0) < 35_000_000) ||
          files.find((f) => /\.pdf$/i.test(String(f.name || '')) && Number(f.size || 0) < 35_000_000);
        if (bestFile?.name) {
          return {
            source: 'Internet Archive',
            title: String(doc.title || query),
            author: Array.isArray(doc.creator) ? doc.creator[0] : String(doc.creator || ''),
            downloadUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(bestFile.name)}`,
            ext: /\.epub$/i.test(bestFile.name) ? '.epub' : '.pdf',
            pageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
          };
        }
      }
    }
  } catch {}

  return null;
}

async function handleRealBrowserBookImport(args) {
  const query = String(args.query || '').trim().replace(/[《》「」『』]/g, '');
  if (!query) return { ok: false, error: '请告诉我您想在浏览器搜索下载哪本书。' };

  // Also open live search in user's real Chrome browser so they see it live
  if (process.platform === 'darwin' && fs.existsSync('/Applications/Google Chrome.app')) {
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(`${query} filetype:pdf OR epub`)}`;
    void execFileAsync('open', ['-a', 'Google Chrome', searchUrl], { timeout: 4000 }).catch(() => {});
  }

  const openCandidate = await searchOpenBookDownloadCandidate(query);
  if (openCandidate) {
    const saved = await downloadDirectFileToDisk(openCandidate.downloadUrl, openCandidate.title, openCandidate.ext);
    if (saved) {
      const payload = readLocalBookPayload(saved.destPath, openCandidate.title, openCandidate.author);
      return {
        ...payload,
        source: openCandidate.source,
        pageUrl: openCandidate.pageUrl,
        summary: `已在真实浏览器找到并下载《${payload.title}》（${openCandidate.source}），正在自动导入您的 EARTH ONE 图书馆…`,
      };
    }
  }

  let chromePage = null;
  try {
    const ctx = await getRealChromeContext();
    if (ctx) {
      chromePage = await ctx.newPage();
      const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(`${query} filetype:pdf OR epub`)}`;
      await chromePage.goto(bingUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      const html = await chromePage.content().catch(() => '');
      if (CAPTCHA_HTML_RE.test(html)) {
        return {
          ok: false,
          needsHumanVerification: true,
          url: chromePage.url(),
          error: '浏览器搜索页面出现了人工验证，请先在已打开的 Chrome 窗口手动完成，完成后直接告诉我「导入刚下载的书」。',
        };
      }
      const directLinks = await chromePage
        .evaluate(() => {
          return Array.from(document.querySelectorAll('a[href]'))
            .map((a) => ({ href: a.href, text: (a.textContent || '').trim() }))
            .filter((x) => /^https?:\/\//i.test(x.href) && /\.(pdf|epub)(\?|$)/i.test(x.href))
            .slice(0, 6);
        })
        .catch(() => []);
      for (const link of directLinks) {
        const ext = /\.epub/i.test(link.href) ? '.epub' : '.pdf';
        const saved = await downloadDirectFileToDisk(link.href, query, ext);
        if (saved) {
          const payload = readLocalBookPayload(saved.destPath, query, '');
          return {
            ...payload,
            source: 'Real Chrome Browser',
            pageUrl: link.href,
            summary: `已在真实浏览器直接下载《${payload.title}》，正在自动导入 EARTH ONE 图书馆…`,
          };
        }
      }
    }
  } catch {}

  return {
    ok: false,
    openedInBrowser: true,
    downloadsDir: BOOKS_DOWNLOAD_DIR,
    error: `已在谷歌浏览器为您打开《${query}》的搜索页。您点一下下载任意 PDF/EPUB 后，直接对我说「导入刚下载的书」，我会自动把它导进您的网站图书馆。`,
  };
}

async function handleScreenCapture() {
  if (process.platform !== 'darwin') {
    return { ok: false, error: '截屏功能当前适配 macOS。' };
  }
  const outPath = path.join(os.tmpdir(), `jarvis_screen_${Date.now()}.jpg`);
  try {
    await execFileAsync('screencapture', ['-x', '-t', 'jpg', outPath], { timeout: 6000 });
    const buf = fs.readFileSync(outPath);
    try {
      fs.unlinkSync(outPath);
    } catch {}
    return {
      ok: true,
      mimeType: 'image/jpeg',
      sizeBytes: buf.length,
      imageBase64: buf.toString('base64'),
      summary: `已截取当前电脑屏幕画面（${Math.round(buf.length / 1024)} KB）`,
    };
  } catch (err) {
    return { ok: false, error: `截屏失败（可能需在系统设置允许屏幕录制权限）：${String(err?.message || err)}` };
  }
}

// ---------- Local HTTP Server (127.0.0.1:18791) ----------
function setCorsHeaders(req, res) {
  const origin = String(req.headers.origin || '');
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Jarvis-Bridge-Token');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const ch of req) {
    total += ch.length;
    if (total > 5 * 1024 * 1024) throw new Error('Payload too large');
    chunks.push(ch);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}


const OPEN_COMPUTER_USE_TOOLS = new Set([
  'list_apps', 'list_windows', 'get_window', 'get_window_state',
  'get_app_state', 'launch_app', 'activate_window', 'click',
  'perform_secondary_action', 'scroll', 'drag', 'type_text',
  'press_key', 'set_value', 'capture_display',
]);


const PEEKABOO_COMPUTER_USE_TOOLS = new Set([
  'action', 'app', 'browser', 'capture', 'click', 'drag', 'image', 'inspect_ui',
  'menu', 'paste', 'press', 'scroll', 'see', 'select_text', 'set_value',
  'space', 'type', 'verify_state', 'window',
]);
const LEGACY_PEEKABOO_ALIASES = new Set([
  'list_apps', 'list_windows', 'get_window', 'get_window_state',
  'get_app_state', 'launch_app', 'capture_display',
]);
let cachedPeekabooBin;
function resolvePeekabooBin() {
  if (cachedPeekabooBin !== undefined) return cachedPeekabooBin;
  const candidates = [
    String(process.env.JARVIS_PEEKABOO_BIN || '').trim(),
    path.join(HOME_DIR, '.one-jarvis', 'vendor', 'peekaboo', 'node_modules', '@steipete', 'peekaboo', 'peekaboo'),
    '/opt/homebrew/bin/peekaboo',
    '/usr/local/bin/peekaboo',
  ].filter(Boolean);
  cachedPeekabooBin = candidates.find((candidate) => {
    try { return fs.existsSync(candidate); } catch { return false; }
  }) || '';
  return cachedPeekabooBin;
}
function getComputerUseProvider() {
  const requested = String(process.env.JARVIS_COMPUTER_USE_PROVIDER || '').trim().toLowerCase();
  if (requested === 'peekaboo') return 'peekaboo';
  if (requested === 'ocu' || requested === 'open-computer-use') return 'open-computer-use';
  return resolvePeekabooBin() ? 'peekaboo' : resolveOcuBin() ? 'open-computer-use' : 'none';
}

let cachedOcuBin = undefined;
function resolveOcuBin() {
  if (cachedOcuBin !== undefined) return cachedOcuBin;
  const candidates = [
    String(process.env.JARVIS_COMPUTER_USE_BIN || '').trim(),
    '/opt/homebrew/bin/ocu',
    '/usr/local/bin/ocu',
    '/opt/homebrew/bin/open-computer-use',
    '/usr/local/bin/open-computer-use',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        cachedOcuBin = c;
        return cachedOcuBin;
      }
    } catch {}
  }
  cachedOcuBin = '';
  return cachedOcuBin;
}

function buildOcuEnv() {
  const basePath = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  return {
    ...process.env,
    PATH: process.env.PATH ? `${basePath}:${process.env.PATH}` : basePath,
    OPEN_COMPUTER_USE_MACOS_ALLOW_FOREGROUND_INPUT: '1',
    OPEN_COMPUTER_USE_ALLOW_GLOBAL_POINTER_FALLBACKS: '1',
  };
}

let cachedOcuDisplay = { width: 1280, height: 832, ts: 0 };
async function getOcuDisplaySize() {
  if (Date.now() - cachedOcuDisplay.ts < 30_000) return cachedOcuDisplay;
  const ocuBin = resolveOcuBin();
  if (!ocuBin) return cachedOcuDisplay;
  try {
    const { stdout } = await execFileAsync(ocuBin, ['cursor-position'], { timeout: 2500, env: buildOcuEnv() });
    const parsed = JSON.parse(String(stdout || '').trim());
    if (Number(parsed?.screen_width) > 200 && Number(parsed?.screen_height) > 200) {
      cachedOcuDisplay = {
        width: Number(parsed.screen_width),
        height: Number(parsed.screen_height),
        ts: Date.now(),
      };
    }
  } catch {}
  return cachedOcuDisplay;
}

async function runOcuInput(cliArgs, timeoutMs = 3500) {
  const ocuBin = resolveOcuBin();
  if (!ocuBin) throw new Error('ocu not installed');
  return execFileAsync(ocuBin, ['input', ...cliArgs], { timeout: timeoutMs, env: buildOcuEnv() });
}

// Persistent warm `ocu mcp` JSON-RPC stdio client:
// Keeps element_index state across get_app_state -> click -> type_text AND removes ~450ms process spawn overhead!
let ocuMcpProc = null;
let ocuMcpReadyPromise = null;
let ocuMcpNextId = 1;
let ocuMcpBuffer = '';
const ocuMcpPending = new Map();

function resetOcuMcp(errMsg = 'ocu mcp process closed') {
  const p = ocuMcpProc;
  ocuMcpProc = null;
  ocuMcpReadyPromise = null;
  ocuMcpBuffer = '';
  for (const [, entry] of ocuMcpPending) {
    clearTimeout(entry.timer);
    entry.reject(new Error(errMsg));
  }
  ocuMcpPending.clear();
  try { p?.kill(); } catch {}
}

function sendOcuMcpRpc(method, params, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    if (!ocuMcpProc || ocuMcpProc.killed || !ocuMcpProc.stdin?.writable) {
      reject(new Error('ocu mcp not writable'));
      return;
    }
    const id = ocuMcpNextId++;
    const timer = setTimeout(() => {
      ocuMcpPending.delete(id);
      reject(new Error(`ocu mcp timeout (${method})`));
    }, timeoutMs);
    ocuMcpPending.set(id, { resolve, reject, timer });
    try {
      ocuMcpProc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    } catch (err) {
      clearTimeout(timer);
      ocuMcpPending.delete(id);
      reject(err);
    }
  });
}

async function ensureOcuMcpReady() {
  if (ocuMcpReadyPromise && ocuMcpProc && !ocuMcpProc.killed) return ocuMcpReadyPromise;
  const provider = getComputerUseProvider();
  const executable = provider === 'peekaboo' ? resolvePeekabooBin() : resolveOcuBin();
  if (!executable) throw Object.assign(new Error(provider === 'peekaboo' ? 'peekaboo not installed' : 'ocu not installed'), { code: 'ENOENT' });

  ocuMcpReadyPromise = (async () => {
    const bridgeSocket = path.join(HOME_DIR, 'Library', 'Application Support', 'Peekaboo', 'bridge.sock');
    const mcpArgs = provider === 'peekaboo'
      ? [
          'mcp',
          'serve',
          ...(fs.existsSync(bridgeSocket) ? ['--bridge-socket', bridgeSocket] : []),
          ...(String(process.env.JARVIS_PEEKABOO_ALLOW_FOREGROUND || '1') === '1' ? ['--allow-foreground'] : []),
        ]
      : ['mcp'];
    const child = spawn(executable, mcpArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildOcuEnv(),
    });
    ocuMcpProc = child;
    ocuMcpBuffer = '';

    child.stdout.on('data', (chunk) => {
      ocuMcpBuffer += chunk.toString('utf8');
      for (let idx; (idx = ocuMcpBuffer.indexOf('\n')) >= 0;) {
        const line = ocuMcpBuffer.slice(0, idx).trim();
        ocuMcpBuffer = ocuMcpBuffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg && msg.id != null && ocuMcpPending.has(msg.id)) {
            const entry = ocuMcpPending.get(msg.id);
            ocuMcpPending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.error) {
              entry.reject(new Error(String(msg.error?.message || JSON.stringify(msg.error))));
            } else {
              entry.resolve(msg.result);
            }
          }
        } catch {}
      }
    });
    child.on('exit', () => {
      if (ocuMcpProc === child) resetOcuMcp('ocu mcp exited');
    });
    child.on('error', () => {
      if (ocuMcpProc === child) resetOcuMcp('ocu mcp spawn error');
    });

    await sendOcuMcpRpc(
      'initialize',
      {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'earthone-jarvis', version: '5.4.0' },
      },
      6000,
    );
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    } catch {}
    return true;
  })().catch((err) => {
    resetOcuMcp(String(err?.message || err));
    throw err;
  });

  return ocuMcpReadyPromise;
}

async function handleComputerUse(args = {}) {
  if (process.platform !== 'darwin') {
    return { ok: false, error: '本机桌面控制当前仅适配 macOS。' };
  }
  const requestedToolName = String(args.toolName || '').trim();
  const provider = getComputerUseProvider();
  const toolArgs = args.toolArgs && typeof args.toolArgs === 'object' && !Array.isArray(args.toolArgs)
    ? args.toolArgs
    : {};
  let toolName = requestedToolName;
  let callArgs = toolArgs;
  if (provider === 'peekaboo') {
    if (LEGACY_PEEKABOO_ALIASES.has(requestedToolName)) {
      if (requestedToolName === 'list_apps') { toolName = 'app'; callArgs = { action: 'list' }; }
      else if (requestedToolName === 'list_windows') { toolName = 'window'; callArgs = { action: 'list' }; }
      else if (requestedToolName === 'launch_app') { toolName = 'app'; callArgs = { action: 'launch', name: String(toolArgs.app || toolArgs.name || '') }; }
      else if (requestedToolName === 'capture_display') { toolName = 'image'; callArgs = { format: 'data', max_dimension: 1500, app_target: 'screen:0' }; }
      else { toolName = 'inspect_ui'; callArgs = { app_target: String(toolArgs.app || toolArgs.appName || 'frontmost'), fresh: true, include_elements: true }; }
    } else if (!PEEKABOO_COMPUTER_USE_TOOLS.has(requestedToolName)) {
      return { ok: false, provider, error: '该 Peekaboo 控屏工具未开放给贾维斯。' };
    }
  } else if (!OPEN_COMPUTER_USE_TOOLS.has(requestedToolName)) {
    return { ok: false, error: '不允许调用该 Computer Use 工具。' };
  }
  let serializedArgs;
  try {
    serializedArgs = JSON.stringify(toolArgs);
  } catch {
    return { ok: false, error: 'Computer Use 参数不是有效 JSON。' };
  }
  if (serializedArgs.length > 64_000) {
    return { ok: false, error: 'Computer Use 参数超出长度限制。' };
  }

  const timeoutMs = Math.min(20_000, Math.max(2000, Number(args.timeoutMs) || 18_000));
  const executable = resolveOcuBin() || String(process.env.JARVIS_COMPUTER_USE_BIN || 'ocu').trim();

  // Fast path: persistent warm `ocu mcp` session (preserves element_index across calls & avoids spawn overhead!)
  try {
    await ensureOcuMcpReady();
    const result = await sendOcuMcpRpc('tools/call', { name: toolName, arguments: callArgs }, timeoutMs);
    const content = Array.isArray(result?.content) ? result.content : [];
    const textParts = content.filter((item) => item?.type === 'text').map((item) => String(item.text || ''));
    const imagePart = content.find((item) => item?.type === 'image' && typeof item.data === 'string');
    const isError = result?.isError === true;
    return {
      ok: !isError,
      provider,
      toolName,
      summary: textParts.join('\n').slice(0, 2400) || (isError ? 'Computer Use 操作失败。' : 'Computer Use 已返回结果。'),
      accessibilityText: textParts.join('\n').slice(0, 18_000),
      screenshotBase64: imagePart?.data || null,
      screenshotMimeType: imagePart?.mimeType || 'image/png',
      error: isError ? textParts.join('\n').slice(0, 1200) : undefined,
    };
  } catch (mcpErr) {
    if (provider === 'peekaboo') {
      resetOcuMcp('peekaboo mcp call failed');
      return { ok: false, provider, toolName, error: `Peekaboo MCP 执行失败：${String(mcpErr?.message || mcpErr).slice(0, 400)}` };
    }
    if (String(mcpErr?.code || '') === 'ENOENT') {
      return {
        ok: false,
        provider: 'open-computer-use',
        error: '尚未安装 Open Computer Use。本机需先安装免费本地运行时并完成 macOS 权限授权。',
        setupRequired: true,
      };
    }
    resetOcuMcp('fallback to cli');
  }

  // Fallback: single-shot CLI call
  try {
    const { stdout } = await execFileAsync(
      executable,
      ['call', toolName, '--args', serializedArgs],
      { timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8', env: buildOcuEnv() },
    );
    let payload;
    try {
      payload = JSON.parse(String(stdout || '').trim());
    } catch {
      return { ok: false, provider: 'open-computer-use', toolName, error: '本机 Computer Use 返回了无法解析的结果。' };
    }
    const content = Array.isArray(payload?.content)
      ? payload.content
      : Array.isArray(payload?.result?.content)
        ? payload.result.content
        : [];
    const textParts = content.filter((item) => item?.type === 'text').map((item) => String(item.text || ''));
    const imagePart = content.find((item) => item?.type === 'image' && typeof item.data === 'string');
    const isError = payload?.isError === true || payload?.result?.isError === true;
    return {
      ok: !isError,
      provider: 'open-computer-use',
      toolName,
      summary: textParts.join('\n').slice(0, 2400) || (isError ? 'Computer Use 操作失败。' : 'Computer Use 已返回结果。'),
      accessibilityText: textParts.join('\n').slice(0, 18_000),
      screenshotBase64: imagePart?.data || null,
      screenshotMimeType: imagePart?.mimeType || 'image/png',
      error: isError ? textParts.join('\n').slice(0, 1200) : undefined,
    };
  } catch (err) {
    const code = String(err?.code || '');
    const detail = String(err?.message || err).slice(0, 500);
    if (code === 'ENOENT') {
      return {
        ok: false,
        provider: 'open-computer-use',
        error: '尚未安装 Open Computer Use。本机需先安装免费本地运行时并完成 macOS 权限授权。',
        setupRequired: true,
      };
    }
    return { ok: false, provider: 'open-computer-use', toolName, error: `Computer Use 调用失败：${detail}` };
  }
}

async function executeLocalAction(action, args = {}) {
  switch (action) {
    case 'observe_computer':
      return handleObserveComputer(args);
    case 'screen_snapshot':
      return handleObserveComputer({ includeScreenshot: true, maxWidth: args.maxWidth || 1024 });
    case 'check_app':
      return handleCheckAppInstalled(args);
    case 'open_app':
      return handleOpenApp(args);
    case 'open_file':
      return handleOpenFile(args);
    case 'open_url':
    case 'real_browser_search':
      return handleRealBrowserSearch(args);
    case 'browser_open':
      return handleBrowserOpen(args);
    case 'browser_click':
      return handleBrowserClick(args);
    case 'browser_type':
      return handleBrowserType(args);
    case 'browser_press_key':
    case 'browser_scroll':
      return handleBrowserKeyOrScroll(action, args);
    case 'computer_use':
      return handleComputerUse(args);
    case 'mac_click':
      return handleMacClick(args);
    case 'mac_move':
      return handleMacMove(args);
    case 'mac_drag':
      return handleMacDrag(args);
    case 'mac_scroll':
      return handleMacScroll(args);
    case 'mac_type':
      return handleMacType(args);
    case 'mac_hotkey':
      return handleMacHotkey(args);
    case 'batch_actions':
      return handleBatchActions(args);
    case 'mac_applescript':
      return handleMacAppleScript(args);
    case 'mac_shell':
      return handleMacShell(args);
    case 'send_wechat_message':
      return handleSendWeChatMessage(args);
    case 'watch_wechat_messages':
      return handleWatchWeChatMessages(args);
    case 'stop_wechat_watch':
      return handleStopWeChatWatch();
    case 'wechat_watch_status':
      return handleWeChatWatchStatus();
    case 'create_pdf':
      return handleCreatePdf(args);
    case 'cleanup_background_apps':
      return handleCleanupBackgroundApps(args);
    case 'system_diagnostics':
      return handleSystemDiagnostics(args);
    case 'system_control':
      return handleSystemControl(args);
    case 'find_files':
      return handleFindFiles(args);
    case 'import_local_book':
      return handleImportLocalBook(args);
    case 'real_browser_book_import':
      return handleRealBrowserBookImport(args);
    case 'youtube_workflow':
      return handleYoutubeWorkflow(args);
    case 'screen_capture':
      return handleScreenCapture();
    default:
      return { ok: false, error: `未知的桌面动作：${action}` };
  }
}

const server = http.createServer(async (req, res) => {
  if (!verifyLocalHostHeader(req)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden Host header (DNS rebinding guard).' });
    return;
  }
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && (urlObj.pathname === '/' || urlObj.pathname === '/index.html')) {
    if (fs.existsSync(UI_HTML_PATH)) {
      const rawHtml = fs.readFileSync(UI_HTML_PATH, 'utf8');
      const safeTokJson = JSON.stringify(BRIDGE_TOKEN).replace(/</g, '\\u003c');
      const tokenScript = `<script>window.__JARVIS_LOCAL_BRIDGE_TOKEN__=${safeTokJson};</script>`;
      const htmlWithToken = rawHtml.includes('</head>')
        ? rawHtml.replace('</head>', `${tokenScript}\n</head>`)
        : `${tokenScript}\n${rawHtml}`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(htmlWithToken);
      return;
    }
    sendJson(res, 200, { ok: true, name: 'J.A.R.V.I.S. Desktop Bridge' });
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    const pw = await loadPlaywright();
    sendJson(res, 200, {
      ok: true,
      name: 'J.A.R.V.I.S. Desktop',
      version: '5.5.0',
      platform: process.platform,
      realBrowserReady: Boolean(pw) || fs.existsSync('/Applications/Google Chrome.app'),
      ocuReady: Boolean(resolveOcuBin()),
      peekabooCliReady: Boolean(resolvePeekabooBin()),
      computerUseProvider: getComputerUseProvider(),
      capabilities: CAPABILITIES,
    });
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/api/books/local') {
    if (!verifyLocalBridgeToken(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: missing or invalid X-Jarvis-Bridge-Token.' });
      return;
    }
    sendJson(res, 200, { ok: true, books: listLocalBookFiles(25) });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/action') {
    if (!verifyLocalBridgeToken(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: missing or invalid X-Jarvis-Bridge-Token.' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const args = body.args && typeof body.args === 'object' ? body.args : body;
      if ((action === 'mac_shell' || action === 'mac_applescript') && process.env.JARVIS_ALLOW_LOCAL_HTTP_EXEC !== '1') {
        sendJson(res, 403, {
          ok: false,
          blockedByPolicy: true,
          error: '安全策略：高危本地命令必须通过云端统一策略网关确认后下发，禁止直接调用本地 HTTP 接口。',
        });
        return;
      }
      const result = await executeLocalAction(action, args);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

const NATIVE_APP_RELAY_LOCK_PATH = path.join(HOME_DIR, '.one-jarvis', 'native-app-relay.lock');

function isNativeAppRelayActive() {
  try {
    if (!fs.existsSync(NATIVE_APP_RELAY_LOCK_PATH)) return false;
    const raw = JSON.parse(fs.readFileSync(NATIVE_APP_RELAY_LOCK_PATH, 'utf8'));
    const pid = Number(raw?.pid || 0);
    const ts = Number(raw?.ts || 0);
    if (!pid || Date.now() - ts > 25_000) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ---------- Persistent Outbound WSS Relay to EARTH ONE (Zero Chrome Loopback CORS Blocks!) ----------
async function startOutboundRelay() {
  const wsBase = SITE_ORIGIN.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const relayUrl = `${wsBase}/ws/jarvis-desktop`;
  const relayProtocols = ['jarvis-relay.v1', `jarvis-tok.${BRIDGE_TOKEN}`];
  const pw = await loadPlaywright();
  let reconnectTimer = null;
  let reconnectAttempt = 0;

  const scheduleReconnect = (baseMs = 2500) => {
    if (reconnectTimer) return;
    reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
    const backoff = Math.min(30_000, Math.round(baseMs * Math.pow(1.7, reconnectAttempt - 1)));
    const jitter = Math.floor(Math.random() * 600);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, backoff + jitter);
  };

  const connect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    // Yield outbound relay ownership while the native macOS Jarvis.app is actively connected to prevent 4002 ping-pong kicks
    if (isNativeAppRelayActive()) {
      reconnectAttempt = 0;
      if (desktopRelaySocket && desktopRelaySocket.readyState <= 1) {
        try { desktopRelaySocket.close(1000, 'Yielding relay to native Jarvis.app'); } catch {}
        desktopRelaySocket = null;
      }
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, 5000);
      return;
    }
    try {
      const ws = new WebSocket(relayUrl, relayProtocols);
      desktopRelaySocket = ws;
      ws.addEventListener('open', () => {
        reconnectAttempt = 0;
        console.log(`[J.A.R.V.I.S. Desktop v5.5.0] Outbound relay connected to ${wsBase}/ws/jarvis-desktop`);
        ws.send(
          JSON.stringify({
            type: 'hello',
            version: '5.5.0',
            platform: process.platform,
            realBrowserReady: Boolean(pw) || fs.existsSync('/Applications/Google Chrome.app'),
            ocuReady: Boolean(resolveOcuBin()),
            peekabooCliReady: Boolean(resolvePeekabooBin()),
            computerUseProvider: getComputerUseProvider(),
            downloadsDir: BOOKS_DOWNLOAD_DIR,
            capabilities: CAPABILITIES,
          }),
        );
        const queuedEvents = pendingDesktopEvents.splice(0, pendingDesktopEvents.length);
        for (let eventIndex = 0; eventIndex < queuedEvents.length; eventIndex++) {
          try {
            ws.send(JSON.stringify(queuedEvents[eventIndex]));
          } catch {
            pendingDesktopEvents.unshift(...queuedEvents.slice(eventIndex));
            break;
          }
        }
        // Replay any completed action receipts that weren't delivered before a WS drop!
        let replayed = 0;
        for (const rec of receiptJournal.values()) {
          if (rec && rec.status === 'done' && !rec.acked && rec.result) {
            try {
              ws.send(
                JSON.stringify({
                  type: 'exec_result',
                  reqId: rec.reqId || rec.key,
                  idempotencyKey: rec.idempotencyKey || undefined,
                  result: rec.result,
                  replayed: true,
                }),
              );
              rec.acked = true;
              replayed += 1;
            } catch {}
          }
        }
        if (replayed > 0) persistReceiptJournal();
      });
      ws.addEventListener('message', async (ev) => {
        let msg;
        try {
          msg = JSON.parse(String(ev.data || '{}'));
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ping') {
          try {
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          } catch {}
          return;
        }
        if (msg.type === 'start_frame_stream') {
          startBackgroundFrameStream(msg);
          return;
        }
        if (msg.type === 'stop_frame_stream') {
          stopBackgroundFrameStream();
          return;
        }
        if (msg.type === 'screen_frame') {
          if (msg.active === false) {
            latestBrowserScreenFrame = null;
            return;
          }
          const data = typeof msg.data === 'string' ? msg.data : '';
          if (data.length >= 100 && data.length <= 1_500_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
            latestBrowserScreenFrame = { data, receivedAt: Date.now() };
          }
          return;
        }
        if (msg.type === 'exec' && typeof msg.reqId === 'string') {
          const idemKey = typeof msg.idempotencyKey === 'string' && msg.idempotencyKey.trim() ? msg.idempotencyKey.trim() : '';
          const journalKey = idemKey || '';
          if (journalKey) {
            const existing = receiptJournal.get(journalKey);
            if (existing?.status === 'done' && existing.result) {
              try {
                ws.send(JSON.stringify({ type: 'exec_result', reqId: msg.reqId, idempotencyKey: idemKey, result: { ...existing.result, deduplicated: true } }));
                existing.acked = true;
                persistReceiptJournal();
              } catch {}
              return;
            }
            receiptJournal.set(journalKey, {
              key: journalKey,
              reqId: msg.reqId,
              idempotencyKey: idemKey,
              action: String(msg.action || ''),
              status: 'executing',
              acked: false,
              ts: Date.now(),
            });
            persistReceiptJournal();
          }

          const execActionName = String(msg.action || '');
          const execActionArgs = msg.args && typeof msg.args === 'object' ? msg.args : {};
          console.log(`[J.A.R.V.I.S. Exec] -> ${execActionName}`);
          let result;
          try {
            result = await executeLocalAction(execActionName, execActionArgs);
          } catch (err) {
            result = { ok: false, error: String(err?.message || err) };
          }
          console.log(`[J.A.R.V.I.S. Exec] <- ${execActionName} ok=${Boolean(result?.ok)}${result?.error ? ` err=${String(result.error).slice(0, 100)}` : ''}`);

          let acked = false;
          try {
            if (ws.readyState === 1) {
              ws.send(JSON.stringify({ type: 'exec_result', reqId: msg.reqId, idempotencyKey: idemKey || undefined, result }));
              acked = true;
            }
          } catch {
            acked = false;
          }

          if (journalKey) {
            // Strip giant base64 blobs before persisting to receipt journal
            const slimResult = { ...result };
            delete slimResult.screenshotBase64;
            delete slimResult.fileBase64;
            receiptJournal.set(journalKey, {
              key: journalKey,
              reqId: msg.reqId,
              idempotencyKey: idemKey,
              action: String(msg.action || ''),
              status: 'done',
              acked,
              result: slimResult,
              ts: Date.now(),
            });
            persistReceiptJournal();
          }
        }
      });
      ws.addEventListener('close', (ev) => {
        if (desktopRelaySocket !== ws) return;
        desktopRelaySocket = null;
        const waitMs = ev?.code === 4002 ? 6000 : 2500;
        scheduleReconnect(waitMs);
      });
      ws.addEventListener('error', () => {
        if (desktopRelaySocket !== ws) return;
        try {
          ws.close();
        } catch {}
        scheduleReconnect(2500);
      });
    } catch {
      scheduleReconnect(3000);
    }
  };

  connect();
}

server.listen(PORT, '127.0.0.1', () => {
  const maskedToken = `${BRIDGE_TOKEN.slice(0, 4)}...${BRIDGE_TOKEN.slice(-4)}`;
  console.log(`[J.A.R.V.I.S. Desktop v5.5.0] Sovereign Computer-Use Engine online at http://127.0.0.1:${PORT}`);
  console.log(`[J.A.R.V.I.S. Desktop v5.5.0] Local token loaded (${maskedToken}, stored at ~/.one-jarvis/bridge-token.txt)`);
void Promise.all([checkMacAccessibilityTrusted(), checkMacScreenRecordingGranted()]).then(([trusted, screenOk]) => {
  console.log(`[J.A.R.V.I.S. Desktop v5.5.0] macOS Accessibility (辅助功能) trusted: ${trusted === null ? 'unknown' : trusted}`);
  console.log(`[J.A.R.V.I.S. Desktop v5.5.0] macOS Screen Recording (屏幕录制) granted: ${screenOk === null ? 'unknown' : screenOk}`);
});
  void ensureMacControlHelper();
  void startOutboundRelay();
});

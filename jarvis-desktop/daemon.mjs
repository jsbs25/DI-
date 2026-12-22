#!/usr/bin/env node
/**
 * J.A.R.V.I.S. (贾维斯) — Standalone Sovereign Desktop & Real-Browser Control Daemon
 *
 * Binds strictly to 127.0.0.1:18791 so the user's standalone Jarvis Desktop Window
 * AND the EARTH ONE website (https://www.xn--dqry4os3s3gb.com) can seamlessly command:
 *   1. Real Google Chrome browser automation (Playwright / CDP) — search books, download PDF/EPUB/TXT
 *   2. Direct local-file -> EARTH ONE Digital Library import
 *   3. Native OS / macOS computer control (launch apps, open URLs, volume/media, Spotlight file search,
 *      Finder reveal, clipboard, screen capture)
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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
const CHROME_PROFILE_DIR = path.join(HOME_DIR, '.one-jarvis', 'chrome-profile');
const UI_HTML_PATH = path.join(__dirname, 'ui.html');

fs.mkdirSync(BOOKS_DOWNLOAD_DIR, { recursive: true });
fs.mkdirSync(CHROME_PROFILE_DIR, { recursive: true });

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
  微信: 'WeChat',
  wechat: 'WeChat',
  浏览器: 'Google Chrome',
  谷歌浏览器: 'Google Chrome',
  chrome: 'Google Chrome',
  safari: 'Safari',
  备忘录: 'Notes',
  笔记: 'Notes',
  notes: 'Notes',
  访达: 'Finder',
  文件管理器: 'Finder',
  finder: 'Finder',
  终端: 'Terminal',
  terminal: 'Terminal',
  音乐: 'Music',
  applemusic: 'Music',
  日历: 'Calendar',
  calendar: 'Calendar',
  系统设置: 'System Settings',
  设置: 'System Settings',
  邮件: 'Mail',
  mail: 'Mail',
  计算器: 'Calculator',
  calculator: 'Calculator',
  钉钉: 'DingTalk',
  飞书: 'Feishu',
  qq: 'QQ',
  微信读书: 'WeRead',
  vscode: 'Visual Studio Code',
  cursor: 'Cursor',
  word: 'Microsoft Word',
  excel: 'Microsoft Excel',
  ppt: 'Microsoft PowerPoint',
  powerpoint: 'Microsoft PowerPoint',
  wps: 'wpsoffice',
  网易云音乐: 'NeteaseMusic',
  spotify: 'Spotify',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};

const CAPTCHA_HTML_RE =
  /(?:cf-turnstile|challenges\.cloudflare\.com|recaptcha\/api|hcaptcha\.com|verify you are human|are you a robot|请完成安全验证|人机验证)/i;

// ---------- Lazy Real Chrome Browser Manager (Playwright CDP / Persistent Chrome) ----------
let browserContext = null;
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
      // Verify still alive
      browserContext.pages();
      return browserContext;
    } catch {
      browserContext = null;
    }
  }
  const pw = await loadPlaywright();
  if (!pw?.chromium) return null;

  // 1. Try attaching to user's already-running Chrome with CDP port 9222 if present
  try {
    const cdpRes = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(700) });
    if (cdpRes.ok) {
      const cdpBrowser = await pw.chromium.connectOverCDP('http://127.0.0.1:9222');
      const existingCtx = cdpBrowser.contexts()[0];
      if (existingCtx) {
        browserContext = existingCtx;
        return browserContext;
      }
    }
  } catch {
    // No remote-debugging Chrome running — launch real visible persistent Google Chrome below
  }

  // 2. Launch REAL visible Google Chrome with persistent user profile so logins, history & downloads persist!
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
  });
  return browserContext;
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

// ---------- Action 1: Native OS / Computer Control ----------
async function handleOpenApp(args) {
  const rawName = String(args.appName || args.name || args.query || '').trim();
  if (!rawName) return { ok: false, error: '请告诉我需要打开哪个应用。' };
  const mapped = MAC_APP_ALIASES[rawName.toLowerCase()] || MAC_APP_ALIASES[rawName] || rawName;
  if (process.platform === 'darwin') {
    try {
      await execFileAsync('open', ['-a', mapped], { timeout: 6000 });
      return { ok: true, appName: mapped, summary: `已在电脑上打开 ${mapped}` };
    } catch {
      // Fallback: Spotlight search for .app bundle matching name
      try {
        const { stdout } = await execFileAsync('mdfind', [`kMDItemKind == "Application" && kMDItemFSName == "*${rawName}*"c`], {
          timeout: 4000,
        });
        const firstApp = stdout
          .split('\n')
          .map((s) => s.trim())
          .find((s) => s.endsWith('.app'));
        if (firstApp) {
          await execFileAsync('open', [firstApp], { timeout: 6000 });
          return { ok: true, appName: path.basename(firstApp, '.app'), summary: `已在电脑上打开 ${path.basename(firstApp, '.app')}` };
        }
      } catch {}
      return { ok: false, error: `电脑上未找到应用「${rawName}」。` };
    }
  }
  return { ok: false, error: '当前仅支持 macOS 原生应用唤醒。' };
}

async function handleOpenUrl(args) {
  const raw = String(args.url || args.query || '').trim();
  if (!raw) return { ok: false, error: '缺少网址或搜索词。' };
  const url = /^https?:\/\//i.test(raw) ? raw : `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
  try {
    const ctx = await getRealChromeContext();
    if (ctx) {
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
      await page.bringToFront().catch(() => {});
      const title = await page.title().catch(() => url);
      return { ok: true, url, title, summary: `已在真实 Chrome 浏览器打开：${title || url}` };
    }
  } catch {}
  if (process.platform === 'darwin') {
    await execFileAsync('open', [url], { timeout: 5000 });
    return { ok: true, url, summary: `已在系统浏览器打开：${url}` };
  }
  return { ok: false, error: '无法打开浏览器。' };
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
  if (cmd === 'reveal_downloads') {
    await execFileAsync('open', [BOOKS_DOWNLOAD_DIR]);
    return { ok: true, path: BOOKS_DOWNLOAD_DIR, summary: '已在访达中打开贾维斯书籍下载目录' };
  }
  if (cmd === 'notify') {
    const msg = String(val || args.message || '贾维斯随时待命').replace(/"/g, '\\"');
    await execFileAsync('osascript', ['-e', `display notification "${msg}" with title "J.A.R.V.I.S."`]);
    return { ok: true, summary: '已发送桌面通知' };
  }
  if (cmd === 'clipboard_read') {
    const { stdout } = await execFileAsync('pbpaste');
    return { ok: true, text: stdout.slice(0, 4000), summary: '已读取剪贴板内容' };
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

// ---------- Action 2: Local Files & Downloads Discovery + Book Reader ----------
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
      return { ok: true, files, summary: `在电脑上找到 ${files.length} 个与「${query}」相关的文件` };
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
  const picked = query
    ? books.find((b) => b.filename.toLowerCase().includes(query)) || books[0]
    : books[0];
  return readLocalBookPayload(picked.path, args.title || picked.title, args.author);
}

// ---------- Action 3: Real Chrome Browser Search -> Download Book -> Import to EARTH ONE ----------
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
    // Reject HTML pages masquerading as downloads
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
  // 1. Gutendex (Project Gutenberg official open catalog — direct EPUB & TXT)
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

  // 2. Internet Archive public-domain PDF/EPUB search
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

  // Step 1: Open REAL visible Google Chrome browser to search for the book so the user sees it live!
  let chromePage = null;
  try {
    const ctx = await getRealChromeContext();
    if (ctx) {
      chromePage = await ctx.newPage();
      const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(`${query} filetype:pdf OR epub 电子书 下载`)}`;
      await chromePage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      await chromePage.bringToFront().catch(() => {});
    }
  } catch {}

  // Step 2: Check open digital book libraries first (fastest clean PDF/EPUB without anti-bot walls)
  const openCandidate = await searchOpenBookDownloadCandidate(query);
  if (openCandidate) {
    if (chromePage) {
      await chromePage.goto(openCandidate.pageUrl, { waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
    }
    const saved = await downloadDirectFileToDisk(
      openCandidate.downloadUrl,
      openCandidate.title,
      openCandidate.ext,
    );
    if (saved) {
      const payload = readLocalBookPayload(saved.destPath, openCandidate.title, openCandidate.author);
      return {
        ...payload,
        source: openCandidate.source,
        pageUrl: openCandidate.pageUrl,
        summary: `已在真实浏览器找到并下载《${payload.title}》（${openCandidate.source}），正在导入您的 EARTH ONE 图书馆…`,
      };
    }
  }

  // Step 3: Inspect live search results in the real Chrome page for direct open .pdf / .epub links
  if (chromePage) {
    try {
      const html = await chromePage.content().catch(() => '');
      if (CAPTCHA_HTML_RE.test(html)) {
        return {
          ok: false,
          needsHumanVerification: true,
          url: chromePage.url(),
          error: '浏览器搜索页面出现了人工验证，请先在已打开的 Chrome 窗口中手动完成，完成后直接告诉我「导入下载的书」。',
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
            summary: `已在真实浏览器直接下载《${payload.title}》，正在导入 EARTH ONE 图书馆…`,
          };
        }
      }
    } catch {}
  }

  return {
    ok: false,
    openedInBrowser: Boolean(chromePage),
    downloadsDir: BOOKS_DOWNLOAD_DIR,
    error: `已在真实 Chrome 浏览器为您打开《${query}》的搜索结果页。您可以直接在浏览器点击下载任意 PDF/EPUB，下完后喊一声「贾维斯，导入刚下载的书」，我会立刻自动上传到网站图书馆。`,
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
    return { ok: false, error: `截屏失败（可能需要在系统设置中允许屏幕录制权限）：${String(err?.message || err)}` };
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && (urlObj.pathname === '/' || urlObj.pathname === '/index.html')) {
    if (fs.existsSync(UI_HTML_PATH)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(fs.readFileSync(UI_HTML_PATH, 'utf8'));
      return;
    }
    sendJson(res, 200, { ok: true, name: 'J.A.R.V.I.S. Desktop Daemon' });
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    const pw = await loadPlaywright();
    sendJson(res, 200, {
      ok: true,
      name: 'J.A.R.V.I.S. Desktop',
      version: '1.0.0',
      platform: process.platform,
      realBrowserReady: Boolean(pw),
      downloadsDir: BOOKS_DOWNLOAD_DIR,
      capabilities: [
        'open_app',
        'open_url',
        'system_control',
        'find_files',
        'import_local_book',
        'real_browser_book_import',
        'screen_capture',
      ],
    });
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/api/books/local') {
    sendJson(res, 200, { ok: true, books: listLocalBookFiles(25) });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/action') {
    try {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();
      const args = body.args && typeof body.args === 'object' ? body.args : body;
      let result;
      switch (action) {
        case 'open_app':
          result = await handleOpenApp(args);
          break;
        case 'open_url':
          result = await handleOpenUrl(args);
          break;
        case 'system_control':
          result = await handleSystemControl(args);
          break;
        case 'find_files':
          result = await handleFindFiles(args);
          break;
        case 'import_local_book':
          result = await handleImportLocalBook(args);
          break;
        case 'real_browser_book_import':
          result = await handleRealBrowserBookImport(args);
          break;
        case 'screen_capture':
          result = await handleScreenCapture();
          break;
        default:
          result = { ok: false, error: `未知的桌面动作：${action}` };
      }
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[J.A.R.V.I.S. Desktop] Sovereign local daemon online at http://127.0.0.1:${PORT}`);
  console.log(`[J.A.R.V.I.S. Desktop] Downloads vault: ${BOOKS_DOWNLOAD_DIR}`);
});

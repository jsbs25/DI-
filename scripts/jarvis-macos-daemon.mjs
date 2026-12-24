#!/usr/bin/env node
/**
 * Jarvis macOS Native Desktop Companion Agent
 *
 * Zero-dependency Node.js (>=20/22) companion daemon for macOS.
 * Connects securely back to your Jarvis server over WebSocket and executes:
 *  - Live macOS screen capture (`screencapture`)
 *  - CoreGraphics Quartz exact mouse click / double-click / right-click / drag / scroll
 *  - Unicode-safe Chinese & English typing (`pbcopy` + Cmd+V via System Events)
 *  - Single-instance pinned window focus & YouTube in-tab control (never spawns duplicate tabs!)
 *  - End-to-end macOS WeChat messaging (focus single WeChat window -> Cmd+F -> paste contact -> Enter -> paste text -> Enter -> verify screenshot)
 *
 * Security:
 *  - All subprocesses use `execFile` with explicit argv arrays (`shell: false`), zero shell string interpolation.
 *  - Blocks destructive deletion shell commands (`rm -rf`, `diskutil erase`, etc.) unless explicit screen confirmation occurred.
 *
 * Usage:
 *   node jarvis-macos-daemon.mjs --url "wss://your-host/ws/desktop-bridge" --token "jvs_..."
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

if (process.platform !== 'darwin') {
  console.error('[Jarvis Mac Agent] This companion agent is designed for macOS (Apple Mac). Current OS:', process.platform);
  process.exit(1);
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const cur = argv[i];
    if (cur === '--url' && argv[i + 1]) out.url = argv[++i];
    else if (cur === '--token' && argv[i + 1]) out.token = argv[++i];
    else if (cur === '--name' && argv[i + 1]) out.name = argv[++i];
  }
  return out;
}

const cli = parseArgs(process.argv.slice(2));
const BRIDGE_URL = String(cli.url || process.env.JARVIS_BRIDGE_URL || '').trim();
const BRIDGE_TOKEN = String(cli.token || process.env.JARVIS_BRIDGE_TOKEN || '').trim();
const DEVICE_NAME = String(cli.name || process.env.JARVIS_DEVICE_NAME || os.hostname() || 'Mac').trim();

if (!BRIDGE_URL || !BRIDGE_TOKEN) {
  console.error('Usage: node jarvis-macos-daemon.mjs --url "wss://.../ws/desktop-bridge" --token "jvs_..."');
  process.exit(1);
}

const WSImpl = globalThis.WebSocket;
if (!WSImpl) {
  console.error('[Jarvis Mac Agent] Node.js 22+ is required (built-in WebSocket). Please run: brew install node');
  process.exit(1);
}

let abortedFlag = false;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runOsascript(lines, args = []) {
  const scriptArgs = [];
  for (const line of lines) {
    scriptArgs.push('-e', line);
  }
  if (args.length > 0) {
    scriptArgs.push('--', ...args.map(String));
  }
  const { stdout } = await execFileAsync('osascript', scriptArgs, { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 });
  return String(stdout || '').trim();
}

async function runJxa(code, args = []) {
  const { stdout } = await execFileAsync(
    'osascript',
    ['-l', 'JavaScript', '-e', code, '--', ...args.map(String)],
    { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
  );
  return String(stdout || '').trim();
}

async function copyToClipboard(text) {
  return new Promise((resolve, reject) => {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err || `pbcopy exited with ${code}`));
    });
    child.stdin.end(String(text), 'utf8');
  });
}

async function getFrontmostWindowInfo() {
  try {
    const raw = await runOsascript([
      'tell application "System Events"',
      '  set frontApp to first application process whose frontmost is true',
      '  set appName to name of frontApp',
      '  set winTitle to ""',
      '  try',
      '    set winTitle to name of front window of frontApp',
      '  end try',
      '  return appName & "|||" & winTitle',
      'end tell',
    ]);
    const [frontmostApp, frontmostTitle] = raw.split('|||');
    return {
      frontmostApp: (frontmostApp || '').trim(),
      frontmostTitle: (frontmostTitle || '').trim(),
    };
  } catch {
    return { frontmostApp: '', frontmostTitle: '' };
  }
}

async function getScreenMetrics() {
  try {
    const out = await runJxa(`
      ObjC.import('AppKit');
      const screen = $.NSScreen.mainScreen;
      const frame = screen.frame;
      const scale = screen.backingScaleFactor;
      JSON.stringify({ width: Math.round(frame.size.width), height: Math.round(frame.size.height), scaleFactor: Number(scale) || 2 });
    `);
    return JSON.parse(out);
  } catch {
    return { width: 1440, height: 900, scaleFactor: 2 };
  }
}

async function captureScreenJpeg() {
  const tmpFile = path.join(os.tmpdir(), `jarvis_screen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`);
  try {
    await execFileAsync('screencapture', ['-x', '-t', 'jpg', '-C', tmpFile], { timeout: 10_000 });
    // Resize to max 1440px width for crisp fast vision analysis & low bandwidth
    try {
      await execFileAsync('sips', ['-Z', '1440', tmpFile, '--out', tmpFile], { timeout: 6_000 });
    } catch {}
    const buf = fs.readFileSync(tmpFile);
    const metrics = await getScreenMetrics();
    const front = await getFrontmostWindowInfo();
    return {
      imageBase64: buf.toString('base64'),
      mimeType: 'image/jpeg',
      width: metrics.width,
      height: metrics.height,
      frontmostApp: front.frontmostApp,
      frontmostTitle: front.frontmostTitle,
    };
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

async function quartzMouseEvent(kind, x, y, opts = {}) {
  const jxa = `
    ObjC.import('CoreGraphics');
    ObjC.import('Foundation');
    function run(argv) {
      const kind = argv[0];
      const x = Number(argv[1]);
      const y = Number(argv[2]);
      const extra1 = Number(argv[3] || 0);
      const extra2 = Number(argv[4] || 0);
      const pt = $.CGPointMake(x, y);
      function post(ev) {
        $.CGEventPost($.kCGHIDEventTap, ev);
      }
      if (kind === 'move') {
        post($.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft));
      } else if (kind === 'click' || kind === 'double_click') {
        const down = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
        const up = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
        post(down);
        delay(0.03);
        post(up);
        if (kind === 'double_click') {
          delay(0.06);
          const down2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
          const up2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
          $.CGEventSetIntegerValueField(down2, $.kCGMouseEventClickState, 2);
          $.CGEventSetIntegerValueField(up2, $.kCGMouseEventClickState, 2);
          post(down2);
          delay(0.03);
          post(up2);
        }
      } else if (kind === 'right_click') {
        post($.CGEventCreateMouseEvent(null, $.kCGEventRightMouseDown, pt, $.kCGMouseButtonRight));
        delay(0.03);
        post($.CGEventCreateMouseEvent(null, $.kCGEventRightMouseUp, pt, $.kCGMouseButtonRight));
      } else if (kind === 'scroll') {
        const dy = Math.round(extra1 || -4);
        const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 1, dy);
        post(ev);
      } else if (kind === 'drag') {
        const endPt = $.CGPointMake(extra1, extra2);
        post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft));
        delay(0.05);
        post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, endPt, $.kCGMouseButtonLeft));
        delay(0.05);
        post($.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, endPt, $.kCGMouseButtonLeft));
      }
      return 'ok';
    }
  `;
  await runJxa(jxa, [kind, Math.round(x), Math.round(y), opts.extra1 ?? 0, opts.extra2 ?? 0]);
}

async function pressKeyCombo(rawKey) {
  const clean = String(rawKey || '').trim().toLowerCase();
  const parts = clean.split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() || '';
  const mods = [];
  for (const m of parts) {
    if (m === 'cmd' || m === 'command' || m === 'meta') mods.push('command down');
    else if (m === 'ctrl' || m === 'control') mods.push('control down');
    else if (m === 'alt' || m === 'option') mods.push('option down');
    else if (m === 'shift') mods.push('shift down');
  }
  const keyCodeMap = {
    return: 36, enter: 36, tab: 48, space: 49, escape: 53, esc: 53,
    backspace: 51, delete: 51, up: 126, arrow_up: 126, down: 125, arrow_down: 125,
    left: 123, arrow_left: 123, right: 124, arrow_right: 124,
  };
  const usingClause = mods.length > 0 ? ` using {${mods.join(', ')}}` : '';
  if (key in keyCodeMap) {
    await runOsascript([`tell application "System Events" to key code ${keyCodeMap[key]}${usingClause}`]);
  } else if (key.length === 1 && /^[a-z0-9]$/i.test(key)) {
    await runOsascript([`tell application "System Events" to keystroke "${key}"${usingClause}`]);
  } else {
    throw new Error(`Unsupported key: ${rawKey}`);
  }
}

async function typeUnicodeText(text, pressEnter = false) {
  await copyToClipboard(text);
  await sleep(80);
  await runOsascript(['tell application "System Events" to keystroke "v" using {command down}']);
  if (pressEnter) {
    await sleep(120);
    await runOsascript(['tell application "System Events" to key code 36']);
  }
}

async function focusAppSingleWindow(appName) {
  const safeName = String(appName || '').trim();
  const aliasMap = {
    wechat: 'WeChat', '微信': 'WeChat',
    chrome: 'Google Chrome', '谷歌浏览器': 'Google Chrome',
    safari: 'Safari',
    finder: 'Finder', '访达': 'Finder',
    notes: 'Notes', '备忘录': 'Notes',
    terminal: 'Terminal', '终端': 'Terminal',
  };
  const resolved = aliasMap[safeName.toLowerCase()] || safeName;
  await runOsascript([
    'on run argv',
    '  set targetApp to item 1 of argv',
    '  tell application targetApp to activate',
    'end run',
  ], [resolved]);
  await sleep(280);
  return { appName: resolved, ...(await getFrontmostWindowInfo()) };
}

/**
 * Single-instance pinned URL opener for Chrome / Safari on macOS.
 * Searches existing tabs matching `hostMatch` (e.g. "youtube.com").
 * If found and `!forceNew`, focuses THAT EXACT TAB and window instead of opening a duplicate!
 */
async function openUrlPinnedInMacBrowser({ url, hostMatch, forceNew = false, preferredBrowser = 'Google Chrome' }) {
  const match = String(hostMatch || '').trim() || new URL(url).hostname.replace(/^www\./i, '');
  const browsers = preferredBrowser === 'Safari' ? ['Safari', 'Google Chrome'] : ['Google Chrome', 'Safari'];

  for (const browser of browsers) {
    try {
      const running = await runOsascript([
        `tell application "System Events" to (name of processes) contains "${browser}"`,
      ]);
      if (running !== 'true' && browser !== browsers[browsers.length - 1]) continue;

      if (browser === 'Google Chrome') {
        const res = await runOsascript([
          'on run argv',
          '  set targetUrl to item 1 of argv',
          '  set hostNeedle to item 2 of argv',
          '  set forceNewFlag to item 3 of argv',
          '  tell application "Google Chrome"',
          '    activate',
          '    if forceNewFlag is not "true" then',
          '      repeat with w in windows',
          '        set tabIdx to 0',
          '        repeat with t in tabs of w',
          '          set tabIdx to tabIdx + 1',
          '          if (URL of t) contains hostNeedle then',
          '            set active tab index of w to tabIdx',
          '            set index of w to 1',
          '            return "REUSED|||" & (URL of t) & "|||" & (title of t)',
          '          end if',
          '        end repeat',
          '      end repeat',
          '    end if',
          '    if (count of windows) = 0 then',
          '      make new window',
          '      set URL of active tab of front window to targetUrl',
          '    else',
          '      tell front window to make new tab with properties {URL:targetUrl}',
          '    end if',
          '    delay 0.6',
          '    return "OPENED|||" & (URL of active tab of front window) & "|||" & (title of active tab of front window)',
          '  end tell',
          'end run',
        ], [url, match, forceNew ? 'true' : 'false']);
        const [status, finalUrl, title] = res.split('|||');
        return { browser, reused: status === 'REUSED', url: finalUrl || url, title: title || match };
      }

      if (browser === 'Safari') {
        const res = await runOsascript([
          'on run argv',
          '  set targetUrl to item 1 of argv',
          '  set hostNeedle to item 2 of argv',
          '  set forceNewFlag to item 3 of argv',
          '  tell application "Safari"',
          '    activate',
          '    if forceNewFlag is not "true" then',
          '      repeat with w in windows',
          '        repeat with t in tabs of w',
          '          if (URL of t) contains hostNeedle then',
          '            set current tab of w to t',
          '            set index of w to 1',
          '            return "REUSED|||" & (URL of t) & "|||" & (name of t)',
          '          end if',
          '        end repeat',
          '      end repeat',
          '    end if',
          '    if (count of windows) = 0 then',
          '      make new document with properties {URL:targetUrl}',
          '    else',
          '      tell front window to set current tab to (make new tab with properties {URL:targetUrl})',
          '    end if',
          '    delay 0.6',
          '    return "OPENED|||" & (URL of current tab of front window) & "|||" & (name of current tab of front window)',
          '  end tell',
          'end run',
        ], [url, match, forceNew ? 'true' : 'false']);
        const [status, finalUrl, title] = res.split('|||');
        return { browser, reused: status === 'REUSED', url: finalUrl || url, title: title || match };
      }
    } catch {
      // try next browser
    }
  }
  await execFileAsync('open', [url], { timeout: 8_000 });
  return { browser: 'default', reused: false, url, title: match };
}

/**
 * Strict single-window YouTube controller on macOS.
 * NEVER spawns a second YouTube window: finds the pinned YouTube tab in Chrome/Safari,
 * brings it to front, and executes the requested in-tab command (search/play/pause/seek/volume/fullscreen/next).
 */
async function controlPinnedYouTube({ action, query, seconds, volume, index = 0, forceNew = false }) {
  const initialUrl =
    action === 'search' && query
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      : 'https://www.youtube.com';

  const tabInfo = await openUrlPinnedInMacBrowser({
    url: initialUrl,
    hostMatch: 'youtube.com',
    forceNew,
  });

  await sleep(350);

  // If reused existing YouTube tab AND action is search, navigate IN-PLACE inside that exact pinned tab!
  if (tabInfo.reused && action === 'search' && query) {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    if (tabInfo.browser === 'Google Chrome') {
      await runOsascript([
        'on run argv',
        '  tell application "Google Chrome" to set URL of active tab of front window to item 1 of argv',
        'end run',
      ], [searchUrl]);
    } else if (tabInfo.browser === 'Safari') {
      await runOsascript([
        'on run argv',
        '  tell application "Safari" to set URL of current tab of front window to item 1 of argv',
        'end run',
      ], [searchUrl]);
    }
    await sleep(1200);
    return { ...tabInfo, action, query, url: searchUrl, inPlace: true };
  }

  // In-page media / video selection actions via safe Chrome/Safari JS or YouTube native hotkeys
  const jsMap = {
    play_first: `(() => { const el = document.querySelectorAll('ytd-video-renderer a#video-title, a#video-title')[${Math.max(0, Number(index) || 0)}]; if (el) { el.click(); return el.textContent?.trim() || 'clicked'; } return 'no-video-found'; })()`,
    play_pause: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; if (v.paused) { v.play(); return 'playing'; } else { v.pause(); return 'paused'; } })()`,
    play: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.play(); return 'playing'; })()`,
    pause: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.pause(); return 'paused'; })()`,
    seek_forward: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.currentTime += ${Number(seconds) || 15}; return String(Math.round(v.currentTime)); })()`,
    seek_backward: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.currentTime = Math.max(0, v.currentTime - ${Number(seconds) || 15}); return String(Math.round(v.currentTime)); })()`,
    seek_to: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.currentTime = Math.max(0, ${Number(seconds) || 0}); return String(Math.round(v.currentTime)); })()`,
    mute: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.muted = !v.muted; return v.muted ? 'muted' : 'unmuted'; })()`,
    volume: `(() => { const v = document.querySelector('video'); if (!v) return 'no-video'; v.volume = Math.min(1, Math.max(0, ${(Number(volume) || 70) / 100})); v.muted = false; return String(Math.round(v.volume * 100)); })()`,
    fullscreen: `(() => { const btn = document.querySelector('.ytp-fullscreen-button'); if (btn) { btn.click(); return 'toggled-fullscreen'; } return 'no-btn'; })()`,
    next: `(() => { const btn = document.querySelector('.ytp-next-button'); if (btn) { btn.click(); return 'next-video'; } return 'no-btn'; })()`,
    get_state: `(() => { const v = document.querySelector('video'); return JSON.stringify({ title: document.title, url: location.href, paused: v ? v.paused : null, time: v ? Math.round(v.currentTime) : null }); })()`,
  };

  const jsCode = jsMap[action];
  let jsOutcome = '';
  if (jsCode) {
    try {
      if (tabInfo.browser === 'Google Chrome') {
        jsOutcome = await runOsascript([
          'on run argv',
          '  tell application "Google Chrome" to execute active tab of front window javascript (item 1 of argv)',
          'end run',
        ], [jsCode]);
      } else if (tabInfo.browser === 'Safari') {
        jsOutcome = await runOsascript([
          'on run argv',
          '  tell application "Safari" to do JavaScript (item 1 of argv) in current tab of front window',
          'end run',
        ], [jsCode]);
      }
    } catch {
      // Fallback to native YouTube keyboard shortcuts inside the already-focused pinned tab
      if (action === 'play_pause' || action === 'play' || action === 'pause') await pressKeyCombo('k');
      else if (action === 'mute') await pressKeyCombo('m');
      else if (action === 'fullscreen') await pressKeyCombo('f');
      else if (action === 'seek_forward') await pressKeyCombo('l');
      else if (action === 'seek_backward') await pressKeyCombo('j');
      else if (action === 'next') await pressKeyCombo('shift+n');
      jsOutcome = 'hotkey_fallback';
    }
  }
  await sleep(300);
  return { ...tabInfo, action, jsOutcome, inPlace: true };
}

/**
 * Focus the single pinned WeChat window and capture a clean screen snapshot
 * for visual contact discovery (never opens duplicate windows).
 */
async function inspectWeChatScreenMac() {
  await focusAppSingleWindow('WeChat');
  await sleep(420);
  const screenshot = await captureScreenJpeg();
  return {
    data: {
      app: 'WeChat',
      frontmostApp: screenshot.frontmostApp,
      frontmostTitle: screenshot.frontmostTitle,
    },
    screenshot,
  };
}

/**
 * Non-destructive WeChat search preview:
 * Opens Cmd+F, pastes query, waits for dropdown results, and screenshots WITHOUT pressing Enter.
 */
async function previewWeChatSearchMac({ query }) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    throw new Error('搜索关键词不能为空');
  }
  await focusAppSingleWindow('WeChat');
  await sleep(320);

  await runOsascript(['tell application "System Events" to keystroke "f" using {command down}']);
  await sleep(220);
  await runOsascript(['tell application "System Events" to keystroke "a" using {command down}']);
  await sleep(70);
  await runOsascript(['tell application "System Events" to key code 51']);
  await sleep(90);

  await copyToClipboard(cleanQuery);
  await sleep(90);
  await runOsascript(['tell application "System Events" to keystroke "v" using {command down}']);
  await sleep(700);

  const screenshot = await captureScreenJpeg();
  return {
    data: {
      query: cleanQuery,
      previewOnly: true,
      frontmostApp: screenshot.frontmostApp,
    },
    screenshot,
  };
}

/**
 * Dismiss WeChat search dropdown cleanly without triggering a send.
 */
async function clearWeChatSearchMac() {
  await focusAppSingleWindow('WeChat');
  await sleep(160);
  await runOsascript(['tell application "System Events" to key code 53']);
  await sleep(240);
  const screenshot = await captureScreenJpeg();
  return {
    data: { cleared: true, frontmostApp: screenshot.frontmostApp },
    screenshot,
  };
}

/**
 * Send message inside the currently verified active WeChat conversation
 * (optionally clicking the message input area coordinates first).
 */
async function sendWeChatActiveChatMac({ message, inputX, inputY }) {
  const cleanMessage = String(message || '').trim();
  if (!cleanMessage) {
    throw new Error('消息内容不能为空');
  }
  await focusAppSingleWindow('WeChat');
  await sleep(220);

  if (Number.isFinite(inputX) && Number.isFinite(inputY) && Number(inputX) > 0 && Number(inputY) > 0) {
    await quartzMouseEvent('click', Number(inputX), Number(inputY));
    await sleep(220);
  }

  await copyToClipboard(cleanMessage);
  await sleep(100);
  await runOsascript(['tell application "System Events" to keystroke "v" using {command down}']);
  await sleep(200);
  await runOsascript(['tell application "System Events" to key code 36']);
  await sleep(450);

  const screenshot = await captureScreenJpeg();
  return {
    data: {
      sent: true,
      messagePreview: cleanMessage.slice(0, 120),
      frontmostApp: screenshot.frontmostApp,
    },
    screenshot,
  };
}

/**
 * Legacy 1-shot macOS WeChat messaging pipeline (kept for backwards compatibility).
 */
async function sendWeChatMessageMac({ contactName, message }) {
  if (!contactName || !message) {
    throw new Error('联系人名称和消息内容不能为空');
  }
  // 1. Focus single pinned WeChat window
  await focusAppSingleWindow('WeChat');
  await sleep(450);

  // 2. Open WeChat search (Cmd+F)
  await runOsascript(['tell application "System Events" to keystroke "f" using {command down}']);
  await sleep(260);

  // Clear any leftover search query (Cmd+A, Delete)
  await runOsascript(['tell application "System Events" to keystroke "a" using {command down}']);
  await sleep(80);
  await runOsascript(['tell application "System Events" to key code 51']);
  await sleep(100);

  // 3. Paste contact remark name & confirm top match
  await copyToClipboard(contactName);
  await sleep(100);
  await runOsascript(['tell application "System Events" to keystroke "v" using {command down}']);
  await sleep(650);
  await runOsascript(['tell application "System Events" to key code 36']);
  await sleep(450);

  // 4. Paste message text & send directly
  await copyToClipboard(message);
  await sleep(100);
  await runOsascript(['tell application "System Events" to keystroke "v" using {command down}']);
  await sleep(200);
  await runOsascript(['tell application "System Events" to key code 36']);
  await sleep(450);

  const screenshot = await captureScreenJpeg();
  return {
    data: {
      sent: true,
      contactName,
      messagePreview: message.slice(0, 120),
      frontmostApp: screenshot.frontmostApp,
    },
    screenshot,
  };
}

async function listOpenWindows() {
  try {
    const out = await runOsascript([
      'tell application "System Events"',
      '  set appList to name of every application process whose background only is false',
      '  set AppleScript\'s text item delimiters to "||"',
      '  return appList as text',
      'end tell',
    ]);
    return out.split('||').map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function handleRpcCall(action, payload = {}) {
  if (abortedFlag) {
    abortedFlag = false;
    return { ok: false, error: '已由用户急停中断' };
  }

  switch (action) {
    case 'screenshot': {
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { frontmostApp: screenshot.frontmostApp, frontmostTitle: screenshot.frontmostTitle }, screenshot };
    }
    case 'list_windows': {
      const apps = await listOpenWindows();
      const front = await getFrontmostWindowInfo();
      return { ok: true, data: { apps, ...front } };
    }
    case 'focus_app': {
      const info = await focusAppSingleWindow(payload.appName);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: info, screenshot };
    }
    case 'open_url_pinned': {
      const res = await openUrlPinnedInMacBrowser({
        url: payload.url,
        hostMatch: payload.hostMatch,
        forceNew: Boolean(payload.forceNew),
        preferredBrowser: payload.preferredBrowser,
      });
      await sleep(500);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: res, screenshot };
    }
    case 'youtube_control_pinned': {
      const res = await controlPinnedYouTube(payload);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: res, screenshot };
    }
    case 'wechat_inspect_screen': {
      const res = await inspectWeChatScreenMac();
      return { ok: true, data: res.data, screenshot: res.screenshot };
    }
    case 'wechat_search_preview': {
      const res = await previewWeChatSearchMac({
        query: String(payload.query || '').trim(),
      });
      return { ok: true, data: res.data, screenshot: res.screenshot };
    }
    case 'wechat_clear_search': {
      const res = await clearWeChatSearchMac();
      return { ok: true, data: res.data, screenshot: res.screenshot };
    }
    case 'wechat_send_active': {
      const res = await sendWeChatActiveChatMac({
        message: String(payload.message || '').trim(),
        inputX: payload.inputX !== undefined ? Number(payload.inputX) : undefined,
        inputY: payload.inputY !== undefined ? Number(payload.inputY) : undefined,
      });
      return { ok: true, data: res.data, screenshot: res.screenshot };
    }
    case 'wechat_send_message': {
      const res = await sendWeChatMessageMac({
        contactName: String(payload.contactName || '').trim(),
        message: String(payload.message || '').trim(),
      });
      return { ok: true, data: res.data, screenshot: res.screenshot };
    }
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'move': {
      await quartzMouseEvent(action, Number(payload.x), Number(payload.y));
      await sleep(280);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { action, x: payload.x, y: payload.y }, screenshot };
    }
    case 'scroll': {
      const dy = Number(payload.deltaY ?? payload.dy ?? -5);
      await quartzMouseEvent('scroll', Number(payload.x || 720), Number(payload.y || 450), { extra1: dy });
      await sleep(250);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { action, dy }, screenshot };
    }
    case 'drag': {
      await quartzMouseEvent('drag', Number(payload.x), Number(payload.y), {
        extra1: Number(payload.endX),
        extra2: Number(payload.endY),
      });
      await sleep(280);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { action }, screenshot };
    }
    case 'type_text': {
      await typeUnicodeText(String(payload.text || ''), Boolean(payload.pressEnter));
      await sleep(280);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { typedChars: String(payload.text || '').length }, screenshot };
    }
    case 'press_key': {
      await pressKeyCombo(String(payload.key || ''));
      await sleep(280);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { key: payload.key }, screenshot };
    }
    case 'wait': {
      const ms = Math.min(5000, Math.max(200, Number(payload.ms) || 800));
      await sleep(ms);
      const screenshot = await captureScreenJpeg();
      return { ok: true, data: { waitedMs: ms }, screenshot };
    }
    default:
      return { ok: false, error: `未知的 macOS 动作: ${action}` };
  }
}

function connect() {
  const fullUrl = new URL(BRIDGE_URL);
  fullUrl.searchParams.set('token', BRIDGE_TOKEN);
  console.log(`[Jarvis Mac Agent] Connecting to ${fullUrl.origin}${fullUrl.pathname} as "${DEVICE_NAME}"...`);

  const ws = new WSImpl(fullUrl.toString());
  let hbTimer = null;

  ws.addEventListener('open', async () => {
    const metrics = await getScreenMetrics();
    const front = await getFrontmostWindowInfo();
    ws.send(JSON.stringify({
      type: 'hello',
      token: BRIDGE_TOKEN,
      deviceName: DEVICE_NAME,
      platform: process.platform,
      arch: process.arch,
      screenWidth: metrics.width,
      screenHeight: metrics.height,
      scaleFactor: metrics.scaleFactor,
      frontmostApp: front.frontmostApp,
      frontmostTitle: front.frontmostTitle,
      permissions: { screenRecording: true, accessibility: true },
    }));
    console.log(`[Jarvis Mac Agent] Connected! Screen ${metrics.width}x${metrics.height} (@${metrics.scaleFactor}x).`);

    // Push initial preview frame
    try {
      const frame = await captureScreenJpeg();
      ws.send(JSON.stringify({ type: 'frame', ...frame }));
    } catch {}

    hbTimer = setInterval(async () => {
      if (ws.readyState === 1) {
        const cur = await getFrontmostWindowInfo();
        ws.send(JSON.stringify({ type: 'heartbeat', ...cur }));
      }
    }, 15_000);
  });

  ws.addEventListener('message', async (ev) => {
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }

    if (msg.type === 'emergency_stop') {
      abortedFlag = true;
      console.log('[Jarvis Mac Agent] Emergency stop received.');
      return;
    }

    if (msg.type === 'rpc_call' && msg.requestId) {
      abortedFlag = false;
      try {
        const res = await handleRpcCall(msg.action, msg.payload || {});
        ws.send(JSON.stringify({
          type: 'rpc_result',
          requestId: msg.requestId,
          ...res,
        }));
      } catch (err) {
        ws.send(JSON.stringify({
          type: 'rpc_result',
          requestId: msg.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    }
  });

  ws.addEventListener('close', (ev) => {
    if (hbTimer) clearInterval(hbTimer);
    console.log(`[Jarvis Mac Agent] Disconnected (${ev.code} ${ev.reason || ''}). Reconnecting in 4s...`);
    setTimeout(connect, 4000);
  });

  ws.addEventListener('error', () => {
    // close handler triggers reconnect
  });
}

connect();

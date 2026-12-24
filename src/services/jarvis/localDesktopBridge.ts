/**
 * J.A.R.V.I.S. Local Desktop Bridge Client (Zero-CORS Same-Origin HTTPS Relay!)
 *
 * Routes Website Jarvis commands cleanly through `/api/jarvis/desktop/status` & `/api/jarvis/desktop/exec`
 * (which relay straight down the owner's persistent outbound WSS Mac bridge at `/ws/jarvis-desktop`).
 *
 * Zero Chrome 142+ Loopback CORS blocks, zero Safari Mixed-Content errors!
 */

const BRIDGE_TOKEN_STORAGE_KEY = 'one_jarvis_bridge_token';

/** Capture one-time `?jarvis_pair=<TOKEN>` from URL on arrival, persist to localStorage, and clean URL immediately. */
export function capturePairTokenFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const url = new URL(window.location.href);
    const param = (url.searchParams.get('jarvis_pair') || '').trim();
    if (param.length >= 16) {
      window.localStorage.setItem(BRIDGE_TOKEN_STORAGE_KEY, param);
      url.searchParams.delete('jarvis_pair');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      return param;
    }
    return (window.localStorage.getItem(BRIDGE_TOKEN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function getStoredBridgeToken(): string {
  return capturePairTokenFromUrl();
}

export function saveBridgeToken(token: string): void {
  if (typeof window === 'undefined') return;
  const clean = String(token || '').trim();
  if (clean.length < 16) return;
  try {
    window.localStorage.setItem(BRIDGE_TOKEN_STORAGE_KEY, clean);
  } catch {}
}

function buildRelayHeaders(): Record<string, string> {
  const token = getStoredBridgeToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'X-Jarvis-Bridge-Token': token } : {}),
  };
}

/** Forward the current browser-approved screen frame to the paired Mac in memory only. */
export async function publishJarvisScreenFrame(data: string | null): Promise<boolean> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('/api/jarvis/desktop/screen-frame', {
      method: 'POST',
      headers: buildRelayHeaders(),
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify(data === null ? { active: false } : { active: true, data }),
    });
    const result = await res.json().catch(() => null);
    return Boolean(res.ok && result?.ok);
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface JarvisDesktopStatus {
  connected: boolean;
  version?: string;
  platform?: string;
  realBrowserReady?: boolean;
  ocuReady?: boolean;
  downloadsDir?: string;
  capabilities?: string[];
}

export interface JarvisDesktopEvent {
  id: string;
  cursor: number;
  kind: 'wechat_message' | 'system_notification' | 'watch_state' | string;
  source: string;
  occurredAt: string;
  title: string;
  summary: string;
  preview?: string;
  replyDraft?: string;
  replyMode?: 'review_before_send' | 'observe_only';
}

export interface JarvisDesktopEventBatch {
  connected: boolean;
  cursor: number;
  events: JarvisDesktopEvent[];
}

export interface JarvisConfirmPrompt {
  taskId: string;
  step: number;
  action: string;
  reason: string;
  riskTier: string;
}

export interface JarvisComputerUseDiagnostics {
  ok: boolean;
  stage: 'list_apps' | 'get_app_state' | 'complete';
  summary: string;
  appsSummary?: string;
  accessibilityText?: string;
  screenshotBase64?: string | null;
  screenshotMimeType?: string;
}

export interface DesktopBridgeExecResult {
  ok: boolean;
  sent?: boolean;
  taskId?: string;
  desktopOffline?: boolean;
  summary: string;
  importedBookId?: string;
  importedBookTitle?: string;
  needsHumanVerification?: boolean;
  humanTakeover?: boolean;
  confirmRequired?: JarvisConfirmPrompt;
  screenshotBase64?: string | null;
  frontmostApp?: string;
  frontmostWindowTitle?: string;
  chromeActiveTab?: { url?: string; title?: string } | null;
}

export interface LocalScreenSnapshot {
  ok: boolean;
  frontmostApp: string;
  frontmostWindowTitle: string;
  chromeActiveTab: { url?: string; title?: string } | null;
  screenshotBase64: string | null;
  summary: string;
}

async function callRelayExec(action: string, args: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch('/api/jarvis/desktop/exec', {
    method: 'POST',
    headers: buildRelayHeaders(),
    credentials: 'include',
    body: JSON.stringify({ action, args }),
  });
  return res.json().catch(() => null);
}

/**
 * Read-only end-to-end smoke test for the optional Open Computer Use adapter.
 * Exercises authenticated website -> server policy/HTTP -> outbound WSS relay -> Mac daemon -> OCU.
 * It intentionally does not click, type, launch, or modify anything on the user's Mac.
 */
export async function runJarvisComputerUseDiagnostics(): Promise<JarvisComputerUseDiagnostics> {
  let apps: any;
  try {
    apps = await callRelayExec('computer_use', { toolName: 'list_apps', toolArgs: {} });
  } catch (err: any) {
    return {
      ok: false,
      stage: 'list_apps',
      summary: `无法通过 ONE 控制通道读取应用列表：${String(err?.message || '网络请求失败')}`,
    };
  }
  if (!apps?.ok) {
    return {
      ok: false,
      stage: 'list_apps',
      summary: String(apps?.error || apps?.summary || (apps?.desktopOffline ? 'Mac 中继当前离线。' : 'OCU 应用列表读取失败。')),
    };
  }

  let state: any;
  try {
    state = await callRelayExec('computer_use', {
      toolName: 'get_app_state',
      toolArgs: { app: 'Finder' },
    });
  } catch (err: any) {
    return {
      ok: false,
      stage: 'get_app_state',
      appsSummary: String(apps.summary || ''),
      summary: `应用列表已返回，但 Finder 屏幕观察请求失败：${String(err?.message || '网络请求失败')}`,
    };
  }
  if (!state?.ok) {
    return {
      ok: false,
      stage: 'get_app_state',
      appsSummary: String(apps.summary || ''),
      summary: String(state?.error || state?.summary || (state?.desktopOffline ? 'Mac 中继在屏幕观察前断开。' : 'Finder 屏幕观察失败。')),
    };
  }

  const accessibilityText = String(state.accessibilityText || state.summary || '');
  const screenshotBase64 = typeof state.screenshotBase64 === 'string' ? state.screenshotBase64 : '';
  const screenshotMimeType = String(state.screenshotMimeType || 'image/png');
  const supportedMime = ['image/png', 'image/jpeg', 'image/webp'].includes(screenshotMimeType);
  if (!accessibilityText.trim() || screenshotBase64.length < 200 || !supportedMime) {
    return {
      ok: false,
      stage: 'get_app_state',
      appsSummary: String(apps.summary || ''),
      accessibilityText,
      screenshotBase64: screenshotBase64 || null,
      screenshotMimeType,
      summary: 'Mac 已返回 OCU 响应，但无障碍文本、截图数据或图片格式不完整；真实观察链路尚未通过。',
    };
  }

  return {
    ok: true,
    stage: 'complete',
    appsSummary: String(apps.summary || ''),
    accessibilityText,
    screenshotBase64,
    screenshotMimeType,
    summary: '真实控制链路通过：ONE 已经经认证中继调用 Mac 上的 OCU，并收到 Finder 无障碍信息和屏幕截图。此测试为只读，没有修改电脑内容。',
  };
}

export async function probeJarvisDesktop(): Promise<JarvisDesktopStatus> {
  if (typeof window === 'undefined') return { connected: false };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 2400);
  try {
    const res = await fetch('/api/jarvis/desktop/status', {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) return { connected: false };
    const data = await res.json().catch(() => null);
    if (!data?.connected) return { connected: false };
    return {
      connected: true,
      version: data.version,
      platform: data.platform,
      realBrowserReady: Boolean(data.realBrowserReady),
      ocuReady: Boolean(data.ocuReady),
      downloadsDir: data.downloadsDir,
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
    };
  } catch {
    return { connected: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function pollJarvisDesktopEvents(afterCursor = 0): Promise<JarvisDesktopEventBatch | null> {
  if (typeof window === 'undefined') return null;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch(`/api/jarvis/desktop/events?after=${Math.max(0, Math.floor(afterCursor))}`, {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.success) return null;
    return {
      connected: Boolean(data.connected),
      cursor: Number.isSafeInteger(data.cursor) ? data.cursor : 0,
      events: Array.isArray(data.events) ? data.events.filter((event: any) => event && typeof event.id === 'string') : [],
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLocalScreenSnapshot(maxWidth = 720): Promise<LocalScreenSnapshot | null> {
  try {
    const data = await callRelayExec('screen_snapshot', { maxWidth });
    if (!data?.ok) return null;
    return {
      ok: true,
      frontmostApp: String(data.frontmostApp || ''),
      frontmostWindowTitle: String(data.frontmostWindowTitle || ''),
      chromeActiveTab: data.chromeActiveTab || null,
      screenshotBase64: typeof data.screenshotBase64 === 'string' ? data.screenshotBase64 : null,
      summary: String(data.summary || ''),
    };
  } catch {
    return null;
  }
}

export async function uploadBookPayloadToLibrary(
  data: Record<string, any>,
  onProgress?: (msg: string) => void,
): Promise<DesktopBridgeExecResult> {
  const bookTitle = String(data.title || String(data.filename || 'book').replace(/\.(pdf|epub|txt)$/i, ''));
  onProgress?.(`已拿到《${bookTitle}》，正在导入 EARTH ONE 图书馆…`);
  try {
    const upRes = await fetch('/api/library/upload-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        title: bookTitle,
        author: String(data.author || ''),
        language: String(data.language || 'zh'),
        filename: String(data.filename),
        mimeType: String(data.mimeType || 'application/pdf'),
        fileBase64: data.fileBase64,
        duplicatePolicy: 'use_existing',
      }),
    });
    const upJson = await upRes.json().catch(() => null);
    const savedBook = upJson?.book || upJson?.existingBook;
    if (upRes.ok && upJson?.success && savedBook?.id) {
      return {
        ok: true,
        importedBookId: String(savedBook.id),
        importedBookTitle: String(savedBook.title || bookTitle),
        summary: `已在真实浏览器下载并导入《${String(savedBook.title || bookTitle)}》至图书馆！`,
      };
    }
    return {
      ok: true,
      summary: `《${bookTitle}》已下载到电脑（${String(data.localPath || '')}），但网站入库提示：${String(upJson?.error || '请确认已登录账号')}`,
    };
  } catch (err: any) {
    return {
      ok: true,
      summary: `《${bookTitle}》已保存到电脑下载目录，上传网站时网络波动：${String(err?.message || '请重试')}`,
    };
  }
}

export async function executeDesktopBridgeAction(
  desktopAction: string,
  args: Record<string, unknown> = {},
  onProgress?: (msg: string) => void,
): Promise<DesktopBridgeExecResult> {
  try {
    onProgress?.(
      desktopAction === 'real_browser_book_import'
        ? `正在真实 Chrome 浏览器搜索并下载《${String(args.query || '')}》…`
        : desktopAction === 'real_browser_search' || desktopAction === 'open_url'
          ? `正在谷歌浏览器实时搜索「${String(args.query || args.url || '')}」…`
          : desktopAction === 'system_diagnostics'
            ? '正在深度检查您的电脑缓存与系统状态…'
            : desktopAction === 'observe_computer' || desktopAction === 'screen_snapshot'
              ? '正在查看您的电脑屏幕与当前应用…'
              : desktopAction === 'cleanup_background_apps'
                ? '正在安全清理后台闲置应用…'
                : desktopAction === 'open_app'
                  ? `正在打开电脑应用「${String(args.appName || '')}」…`
                  : desktopAction === 'import_local_book'
                    ? '正在读取电脑下载目录中的电子书…'
                    : '正在指挥本机后台通道执行…',
    );

    const data = await callRelayExec(desktopAction, args);
    if (!data) {
      return { ok: false, summary: '本机后台通道返回异常，请重试。' };
    }
    if (data.desktopOffline) {
      return {
        ok: false,
        desktopOffline: true,
        summary: String(data.error || '未检测到本机电脑控制通道在线，请先在 Mac 上启动后台控制通道。'),
      };
    }
    if (!data.ok) {
      return {
        ok: false,
        needsHumanVerification: Boolean(data.needsHumanVerification),
        summary: String(data.error || data.summary || '桌面动作暂未完成'),
      };
    }

    if (typeof data.fileBase64 === 'string' && data.fileBase64.length > 64 && data.filename) {
      return uploadBookPayloadToLibrary(data, onProgress);
    }

    return {
      ok: true,
      summary: String(data.summary || '本机桌面动作已执行完成'),
      screenshotBase64: typeof data.screenshotBase64 === 'string' ? data.screenshotBase64 : null,
      frontmostApp: typeof data.frontmostApp === 'string' ? data.frontmostApp : undefined,
      frontmostWindowTitle: typeof data.frontmostWindowTitle === 'string' ? data.frontmostWindowTitle : undefined,
      chromeActiveTab: data.chromeActiveTab || null,
    };
  } catch {
    return {
      ok: false,
      desktopOffline: true,
      summary: '连接本机电脑控制通道时网络波动，请稍后再试。',
    };
  }
}

/**
 * Detects whether a single typed or spoken sentence intends to operate the user's Mac computer
 * (WeChat messaging, native Mac apps, Chrome search, music apps, PDF compilation, cache/system checks,
 * background cleanup, screen inspection, local files, or multi-step desktop workflows).
 */
export function isComputerControlCommand(raw: string): boolean {
  const s = String(raw || '').trim();
  if (s.length < 2) return false;
  // Never hijack pure website module navigation
  if (/^(?:帮我|我要|打开|进入|去)?(?:ai\s*中心|实时翻译|同声传译|语言中心|图书馆|数字图书馆|个人日程|待办|通讯中心)[。！？\s]*$/i.test(s)) {
    return false;
  }
  return (
    /(?:微信|wechat).*(?:发|告诉|打开|消息|信息|公众号)|(?:给|向|对).{1,12}发(?:一?[条个份])?(?:微信|消息|信息)/i.test(s) ||
    /(?:谷歌浏览器|chrome|真浏览器|百度|必应|b站|bilibili|youtube|油管|小红书|知乎|微博).*(?:搜|查|找|打开|看|播|写|发|排版)/i.test(s) ||
    /(?:网易云|qq音乐|酷狗|spotify).*(?:听|放|播|搜|打开)/i.test(s) ||
    /(?:清理后台|关闭后台|退出闲置|关掉后台)/i.test(s) ||
    /(?:电脑|系统|本机|mac).*(?:缓存|内存|硬盘|磁盘|电量|电池|音量|静音|深色|浅色|截屏|屏幕|文件|下载)/i.test(s) ||
    /(?:检查|查|看|清理).*(?:电脑缓存|缓存情况|磁盘空间|内存占用|cpu)/i.test(s) ||
    /(?:看.*屏幕|我现在在哪个页面|当前在哪个应用)/i.test(s) ||
    /(?:整理成|生成|做成)\s*pdf/i.test(s) ||
    /(?:帮我|给我|在电脑上|请)?(?:打开|启动)(?:一下|那个|我的)?\s*(?:苹果|apple)?\s*(?:照片|相册|图库|photos|预览|preview|微信|wechat|备忘录|notes|访达|finder|终端|terminal|音乐|music|日历|calendar|提醒事项|reminders|屏幕共享|共享屏幕|screen\s*sharing|screensharing|系统设置|邮件|mail|信息|短信|facetime|地图|计算器|活动监视器|钉钉|飞书|腾讯会议|剪映|网易云音乐|qq音乐|qq|safari|谷歌浏览器|chrome|vscode|cursor|xcode|notion|obsidian|slack|discord|word|excel|ppt|wps|pages|numbers|keynote|spotify|telegram|whatsapp)/i.test(s)
  );
}

/**
 * Operator-Class Streaming Server-Side Computer-Use Runner (`POST /api/jarvis/computer-use/stream` SSE).
 * Eliminates browser↔server screenshot bouncing and executes multi-action batches natively on Mac!
 */
export type JarvisSpeedMode = 'fast' | 'default' | 'careful';

export async function steerJarvisTask(
  taskId: string,
  instruction: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/steer`, {
      method: 'POST',
      headers: buildRelayHeaders(),
      credentials: 'include',
      body: JSON.stringify({ instruction }),
    });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(res.ok && data?.success), error: data?.error };
  } catch {
    return { ok: false, error: '发送中途调整指令失败，请重试。' };
  }
}

export async function resumeAndStreamJarvisTask(
  taskId: string,
  onProgress?: (msg: string) => void,
  onVisionFrame?: (b64Jpeg: string, mimeType?: string) => void,
  signal?: AbortSignal,
): Promise<DesktopBridgeExecResult> {
  try {
    const resumeRes = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/resume`, {
      method: 'POST',
      headers: buildRelayHeaders(),
      credentials: 'include',
    });
    const resumeData = await resumeRes.json().catch(() => null);
    if (!resumeRes.ok || !resumeData?.success) {
      return { ok: false, taskId, summary: String(resumeData?.error || '恢复任务失败。') };
    }
    const res = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/stream?afterSeq=0`, {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
      signal,
    });
    if (!res.ok || !res.body) {
      return { ok: true, taskId, summary: '已恢复任务，正在后台继续执行。' };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: DesktopBridgeExecResult | null = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any;
        try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (!ev || typeof ev !== 'object') continue;
        if ((ev.type === 'progress' || ev.type === 'steered') && typeof ev.text === 'string') onProgress?.(ev.text);
        else if (ev.type === 'action' && typeof ev.summary === 'string') onProgress?.(ev.summary);
        else if (ev.type === 'vision' && typeof ev.screenshotBase64 === 'string') {
          onVisionFrame?.(ev.screenshotBase64, typeof ev.screenshotMimeType === 'string' ? ev.screenshotMimeType : 'image/jpeg');
        } else if (ev.type === 'human_takeover') {
          finalResult = {
            ok: false,
            taskId,
            humanTakeover: true,
            needsHumanVerification: true,
            summary: String(ev.summary || '您已接管鼠标控制权，断点已保存。'),
          };
        } else if (ev.type === 'confirm_required' && ev.confirmPayload) {
          finalResult = {
            ok: false,
            taskId,
            confirmRequired: {
              taskId,
              step: Number(ev.confirmPayload.step || 1),
              action: String(ev.confirmPayload.action || 'computer_use'),
              reason: String(ev.confirmPayload.reason || ev.summary || '该操作需要您的确认。'),
              riskTier: String(ev.confirmPayload.riskTier || 'high_risk'),
            },
            summary: String(ev.summary || ev.confirmPayload.reason || '等待您确认后继续执行。'),
          };
        } else if (ev.type === 'done') {
          finalResult = {
            ok: Boolean(ev.ok),
            taskId,
            desktopOffline: Boolean(ev.desktopOffline),
            needsHumanVerification: Boolean(ev.needsHumanVerification),
            summary: String(ev.summary || (ev.ok ? '已完成。' : '未能完成。')),
          };
        }
      }
    }
    return finalResult || { ok: true, taskId, summary: '已恢复执行。' };
  } catch (err: any) {
    if (err?.name === 'AbortError') return { ok: false, taskId, summary: '已停止监听。' };
    return { ok: false, taskId, summary: '恢复任务时网络波动，请稍后再试。' };
  }
}

export async function subscribeToAutonomousTask(
  taskId: string,
  onProgress?: (msg: string) => void,
  onVisionFrame?: (b64Jpeg: string, mimeType?: string) => void,
  signal?: AbortSignal,
): Promise<DesktopBridgeExecResult> {
  let importedBookId: string | undefined;
  let importedBookTitle: string | undefined;
  try {
    const res = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/stream?afterSeq=0`, {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
      signal,
    });
    if (!res.ok || !res.body) {
      return { ok: false, taskId, summary: '订阅后台自主执行任务流失败，请重试。' };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: DesktopBridgeExecResult | null = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any;
        try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (!ev || typeof ev !== 'object') continue;
        if ((ev.type === 'progress' || ev.type === 'steered') && typeof ev.text === 'string') onProgress?.(ev.text);
        else if (ev.type === 'action' && typeof ev.summary === 'string') onProgress?.(ev.summary);
        else if (ev.type === 'vision' && typeof ev.screenshotBase64 === 'string') {
          onVisionFrame?.(ev.screenshotBase64, typeof ev.screenshotMimeType === 'string' ? ev.screenshotMimeType : 'image/jpeg');
        } else if (ev.type === 'book_payload' && ev.bookPayload) {
          const up = await uploadBookPayloadToLibrary(ev.bookPayload, onProgress);
          if (up.importedBookId) {
            importedBookId = up.importedBookId;
            importedBookTitle = up.importedBookTitle;
          }
        } else if (ev.type === 'human_takeover') {
          finalResult = {
            ok: false,
            taskId,
            humanTakeover: true,
            needsHumanVerification: true,
            summary: String(ev.summary || '检测到您移动了鼠标，已立即交还控制权并保存断点。'),
          };
        } else if (ev.type === 'confirm_required' && ev.confirmPayload) {
          finalResult = {
            ok: false,
            taskId,
            confirmRequired: {
              taskId,
              step: Number(ev.confirmPayload.step || 1),
              action: String(ev.confirmPayload.action || 'computer_use'),
              reason: String(ev.confirmPayload.reason || ev.summary || '该操作需要您的确认。'),
              riskTier: String(ev.confirmPayload.riskTier || 'high_risk'),
            },
            summary: String(ev.summary || ev.confirmPayload.reason || '等待您确认后继续执行。'),
          };
        } else if (ev.type === 'done') {
          finalResult = {
            ok: Boolean(ev.ok),
            taskId,
            sent: typeof ev.sent === 'boolean' ? ev.sent : undefined,
            desktopOffline: Boolean(ev.desktopOffline),
            needsHumanVerification: Boolean(ev.needsHumanVerification),
            importedBookId,
            importedBookTitle,
            summary: String(ev.summary || (ev.ok ? '已完成。' : '未能完成。')),
          };
        }
      }
    }
    return finalResult || { ok: true, taskId, importedBookId, importedBookTitle, summary: '自主任务执行完成。' };
  } catch (err: any) {
    if (err?.name === 'AbortError') return { ok: false, taskId, summary: '已停止监听。' };
    return { ok: false, taskId, summary: '自主任务流连接波动，请重试。' };
  }
}

export async function runAutonomousDesktopTask(
  goal: string,
  onProgress?: (msg: string) => void,
  onVisionFrame?: (b64Jpeg: string, mimeType?: string) => void,
  signal?: AbortSignal,
  opts?: { speedMode?: JarvisSpeedMode; onTaskId?: (taskId: string) => void },
): Promise<DesktopBridgeExecResult> {
  let importedBookId: string | undefined;
  let importedBookTitle: string | undefined;
  let taskId: string | undefined;

  try {
    const res = await fetch('/api/jarvis/computer-use/stream', {
      method: 'POST',
      headers: buildRelayHeaders(),
      credentials: 'include',
      signal,
      body: JSON.stringify({ goal, speedMode: opts?.speedMode || 'default' }),
    });

    if (!res.ok || !res.body) {
      return { ok: false, summary: '电脑自主执行引擎连接失败，请重试。' };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: DesktopBridgeExecResult | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        const line = chunk
          .split('\n')
          .find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any;
        try {
          ev = JSON.parse(line.slice(5).trim());
        } catch {
          continue;
        }
        if (!ev || typeof ev !== 'object') continue;
        if (typeof ev.taskId === 'string' && ev.taskId) {
          if (taskId !== ev.taskId) {
            taskId = ev.taskId;
            opts?.onTaskId?.(ev.taskId);
          }
        }

        if ((ev.type === 'progress' || ev.type === 'steered') && typeof ev.text === 'string') {
          onProgress?.(ev.text);
        } else if (ev.type === 'human_takeover') {
          finalResult = {
            ok: false,
            taskId,
            humanTakeover: true,
            needsHumanVerification: true,
            summary: String(ev.summary || '检测到您移动了鼠标，已立即交还控制权并保存断点。'),
          };
        } else if (ev.type === 'action' && typeof ev.summary === 'string') {
          onProgress?.(ev.summary);
        } else if (ev.type === 'vision' && typeof ev.screenshotBase64 === 'string') {
          onVisionFrame?.(ev.screenshotBase64, typeof ev.screenshotMimeType === 'string' ? ev.screenshotMimeType : 'image/jpeg');
        } else if (ev.type === 'book_payload' && ev.bookPayload) {
          const up = await uploadBookPayloadToLibrary(ev.bookPayload, onProgress);
          if (up.importedBookId) {
            importedBookId = up.importedBookId;
            importedBookTitle = up.importedBookTitle;
          }
        } else if (ev.type === 'confirm_required' && ev.confirmPayload && taskId) {
          finalResult = {
            ok: false,
            taskId,
            confirmRequired: {
              taskId,
              step: Number(ev.confirmPayload.step || 1),
              action: String(ev.confirmPayload.action || 'computer_use'),
              reason: String(ev.confirmPayload.reason || ev.summary || '该操作需要您的确认。'),
              riskTier: String(ev.confirmPayload.riskTier || 'high_risk'),
            },
            summary: String(ev.summary || ev.confirmPayload.reason || '等待您确认后继续执行。'),
          };
        } else if (ev.type === 'done') {
          finalResult = {
            ok: Boolean(ev.ok),
            taskId,
            desktopOffline: Boolean(ev.desktopOffline),
            needsHumanVerification: Boolean(ev.needsHumanVerification),
            importedBookId,
            importedBookTitle,
            summary: String(ev.summary || (ev.ok ? '已完成。' : '未能完成。')),
          };
        }
      }
    }

    return finalResult || { ok: false, taskId, importedBookId, importedBookTitle, summary: '执行已结束，请查看屏幕确认结果。' };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { ok: false, taskId, summary: '已停止执行。' };
    }
    return {
      ok: false,
      taskId,
      desktopOffline: true,
      summary: '连接本机电脑控制引擎时网络波动，请稍后再试。',
    };
  }
}

export async function confirmAndStreamJarvisTask(
  taskId: string,
  approved: boolean,
  onProgress?: (msg: string) => void,
  onVisionFrame?: (b64Jpeg: string, mimeType?: string) => void,
  signal?: AbortSignal,
  opts?: { speedMode?: JarvisSpeedMode; onTaskId?: (taskId: string) => void },
): Promise<DesktopBridgeExecResult> {
  void opts;
  try {
    const confirmRes = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/confirm`, {
      method: 'POST',
      headers: buildRelayHeaders(),
      credentials: 'include',
      body: JSON.stringify({ approved }),
    });
    const confirmData = await confirmRes.json().catch(() => null);
    if (!confirmRes.ok || !confirmData?.success) {
      return { ok: false, taskId, summary: String(confirmData?.error || '确认操作失败。') };
    }
    if (!approved) {
      return { ok: false, taskId, summary: '已取消该高风险动作。' };
    }

    const res = await fetch(`/api/jarvis/tasks/${encodeURIComponent(taskId)}/stream?afterSeq=0`, {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
      signal,
    });
    if (!res.ok || !res.body) {
      return { ok: true, taskId, summary: '已确认放行，任务正在后台继续执行。' };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: DesktopBridgeExecResult | null = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any;
        try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (!ev || typeof ev !== 'object') continue;
        if (ev.type === 'progress' && typeof ev.text === 'string') onProgress?.(ev.text);
        else if (ev.type === 'action' && typeof ev.summary === 'string') onProgress?.(ev.summary);
        else if (ev.type === 'vision' && typeof ev.screenshotBase64 === 'string') {
          onVisionFrame?.(ev.screenshotBase64, typeof ev.screenshotMimeType === 'string' ? ev.screenshotMimeType : 'image/jpeg');
        } else if (ev.type === 'confirm_required' && ev.confirmPayload) {
          finalResult = {
            ok: false,
            taskId,
            confirmRequired: {
              taskId,
              step: Number(ev.confirmPayload.step || 1),
              action: String(ev.confirmPayload.action || 'computer_use'),
              reason: String(ev.confirmPayload.reason || ev.summary || '该操作需要您的确认。'),
              riskTier: String(ev.confirmPayload.riskTier || 'high_risk'),
            },
            summary: String(ev.summary || ev.confirmPayload.reason || '等待您确认后继续执行。'),
          };
        } else if (ev.type === 'done') {
          finalResult = {
            ok: Boolean(ev.ok),
            taskId,
            desktopOffline: Boolean(ev.desktopOffline),
            needsHumanVerification: Boolean(ev.needsHumanVerification),
            summary: String(ev.summary || (ev.ok ? '已完成。' : '未能完成。')),
          };
        }
      }
    }
    return finalResult || { ok: true, taskId, summary: '已完成确认执行。' };
  } catch {
    return { ok: false, taskId, summary: '继续执行时网络波动，请重试。' };
  }
}

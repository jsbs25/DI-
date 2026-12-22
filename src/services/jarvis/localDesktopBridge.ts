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

function buildRelayHeaders(): Record<string, string> {
  const token = getStoredBridgeToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'X-Jarvis-Bridge-Token': token } : {}),
  };
}

export interface JarvisDesktopStatus {
  connected: boolean;
  version?: string;
  platform?: string;
  realBrowserReady?: boolean;
  downloadsDir?: string;
  capabilities?: string[];
}

export interface DesktopBridgeExecResult {
  ok: boolean;
  desktopOffline?: boolean;
  summary: string;
  importedBookId?: string;
  importedBookTitle?: string;
  needsHumanVerification?: boolean;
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

export async function probeJarvisDesktop(): Promise<JarvisDesktopStatus> {
  if (typeof window === 'undefined') return { connected: false };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch('/api/jarvis/desktop/status', {
      method: 'GET',
      headers: buildRelayHeaders(),
      credentials: 'include',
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
      downloadsDir: data.downloadsDir,
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
    };
  } catch {
    return { connected: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLocalScreenSnapshot(maxWidth = 1024): Promise<LocalScreenSnapshot | null> {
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

export async function runAutonomousDesktopTask(
  goal: string,
  onProgress?: (msg: string) => void,
  onVisionFrame?: (b64Jpeg: string) => void,
): Promise<DesktopBridgeExecResult> {
  const MAX_STEPS = 8;
  const history: Array<{ step: number; action: string; args?: Record<string, unknown>; ok: boolean; summary: string }> = [];
  let importedBookId: string | undefined;
  let importedBookTitle: string | undefined;

  for (let step = 1; step <= MAX_STEPS; step++) {
    onProgress?.(`贾维斯自主执行中（第 ${step} 步）：正在观察屏幕与浏览器…`);
    let obs: any;
    try {
      obs = await callRelayExec('observe_computer', { includeScreenshot: true, maxWidth: 1152 });
    } catch {
      return {
        ok: false,
        desktopOffline: true,
        summary: '未检测到本机电脑控制通道在线，请先启动 Mac 后台通道后再执行自主操作。',
      };
    }

    if (obs?.desktopOffline || !obs?.ok) {
      return {
        ok: false,
        desktopOffline: Boolean(obs?.desktopOffline),
        summary: String(obs?.error || '暂时无法观察本机屏幕与窗口状态。'),
      };
    }
    if (typeof obs.screenshotBase64 === 'string' && obs.screenshotBase64.length > 200) {
      onVisionFrame?.(obs.screenshotBase64);
    }

    const planRes = await fetch('/api/jarvis/autonomous-step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        goal,
        stepIndex: step,
        history,
        observation: {
          frontmostApp: obs.frontmostApp,
          frontmostWindowTitle: obs.frontmostWindowTitle,
          chromeActiveTab: obs.chromeActiveTab,
          playwrightPage: obs.playwrightPage,
          screenshotBase64: obs.screenshotBase64,
        },
      }),
    });
    const planJson = await planRes.json().catch(() => null);
    const plan = planJson?.plan;
    if (!planRes.ok || !plan) {
      return { ok: false, summary: '自主规划大脑暂时不可用，请稍后再试。' };
    }

    if (plan.speakProgress) {
      onProgress?.(plan.speakProgress);
    }

    if (plan.status === 'done' || plan.status === 'need_user_action' || !plan.nextAction?.action) {
      return {
        ok: plan.status === 'done',
        needsHumanVerification: plan.status === 'need_user_action',
        importedBookId,
        importedBookTitle,
        summary: String(plan.finalReport || plan.speakProgress || '自主任务已完成'),
      };
    }

    const actName = String(plan.nextAction.action);
    const actArgs = (plan.nextAction.args && typeof plan.nextAction.args === 'object' ? plan.nextAction.args : {}) as Record<
      string,
      unknown
    >;

    const execData = await callRelayExec(actName, actArgs);
    let stepSummary = String(execData?.summary || execData?.error || actName);
    if (execData?.ok && typeof execData.fileBase64 === 'string' && execData.filename) {
      const up = await uploadBookPayloadToLibrary(execData, onProgress);
      stepSummary = up.summary;
      if (up.importedBookId) {
        importedBookId = up.importedBookId;
        importedBookTitle = up.importedBookTitle;
      }
    }

    history.push({
      step,
      action: actName,
      args: actArgs,
      ok: Boolean(execData?.ok),
      summary: stepSummary.slice(0, 260),
    });
  }

  const last = history[history.length - 1];
  return {
    ok: Boolean(last?.ok),
    importedBookId,
    importedBookTitle,
    summary: last?.summary || '已完成多步自主操作，您可以看看屏幕确认结果。',
  };
}

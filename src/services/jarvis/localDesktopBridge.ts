/**
 * J.A.R.V.I.S. Local Desktop Bridge (http://127.0.0.1:18791)
 *
 * Connects the J.A.R.V.I.S. INSIDE https://www.xn--dqry4os3s3gb.com directly to the user's Mac:
 *  - Real-time Screen Vision + Active App/Chrome Tab observation (`fetchLocalScreenSnapshot`)
 *  - Multimodal Multi-Step Autonomous Desktop & Real-Browser Agent Loop (`runAutonomousDesktopTask`)
 *  - Direct Mac Control (`open_app`, `real_browser_search`, `system_diagnostics`, `system_control`, `find_files`, `open_file`)
 *  - Real Chrome Book Download & Automatic Upload into EARTH ONE Digital Library
 */

const DESKTOP_BASE = 'http://127.0.0.1:18791';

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

export async function probeJarvisDesktop(): Promise<JarvisDesktopStatus> {
  if (typeof window === 'undefined') return { connected: false };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 900);
  try {
    const res = await fetch(`${DESKTOP_BASE}/health`, { method: 'GET', signal: ctrl.signal });
    if (!res.ok) return { connected: false };
    const data = await res.json().catch(() => null);
    if (!data?.ok) return { connected: false };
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
    const res = await fetch(`${DESKTOP_BASE}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'screen_snapshot', args: { maxWidth } }),
    });
    const data = await res.json().catch(() => null);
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

async function uploadBookPayloadToLibrary(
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
              : desktopAction === 'open_app'
                ? `正在打开电脑应用「${String(args.appName || '')}」…`
                : desktopAction === 'import_local_book'
                  ? '正在读取电脑下载目录中的电子书…'
                  : '正在指挥本机后台通道执行…',
    );

    const res = await fetch(`${DESKTOP_BASE}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: desktopAction, args }),
    });
    const data = await res.json().catch(() => null);
    if (!data) {
      return { ok: false, summary: '本机后台通道返回异常，请重试。' };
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
      summary: '未检测到本机电脑控制通道运行，请先开启 Mac 后台控制通道。',
    };
  }
}

/**
 * Multi-Step Autonomous Desktop & Real-Browser Agent Loop:
 *   Observe (Screen JPEG + Active App + Chrome DOM tree)
 *   -> Plan (`POST /api/jarvis/autonomous-step` via Gemini 2.5 Flash)
 *   -> Act (`127.0.0.1:18791/api/action`)
 *   -> Repeat autonomously up to 8 steps until goal is done or needs user login/CAPTCHA!
 */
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
      const obsRes = await fetch(`${DESKTOP_BASE}/api/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'observe_computer', args: { includeScreenshot: true, maxWidth: 1152 } }),
      });
      obs = await obsRes.json().catch(() => null);
    } catch {
      return {
        ok: false,
        desktopOffline: true,
        summary: '未检测到本机电脑控制通道运行，请先开启 Mac 后台控制通道后再执行自主操作。',
      };
    }

    if (!obs?.ok) {
      return { ok: false, summary: '暂时无法观察本机屏幕与窗口状态。' };
    }
    if (typeof obs.screenshotBase64 === 'string' && obs.screenshotBase64.length > 200) {
      onVisionFrame?.(obs.screenshotBase64);
    }

    // Ask Multimodal Gemini 2.5 Flash Planner for the single smartest next step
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

    // Execute planned local desktop / Chrome action
    const actName = String(plan.nextAction.action);
    const actArgs = (plan.nextAction.args && typeof plan.nextAction.args === 'object' ? plan.nextAction.args : {}) as Record<
      string,
      unknown
    >;

    const execRes = await fetch(`${DESKTOP_BASE}/api/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: actName, args: actArgs }),
    });
    const execData = await execRes.json().catch(() => ({ ok: false, error: '执行无返回' }));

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

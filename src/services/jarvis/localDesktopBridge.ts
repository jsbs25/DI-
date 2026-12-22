/**
 * J.A.R.V.I.S. Local Desktop Bridge (http://127.0.0.1:18791)
 *
 * Silently detects if the user's Standalone J.A.R.V.I.S. Desktop Daemon is running on their Mac/PC.
 * When connected, unlocks:
 *  - Real Google Chrome browser search & book download (`real_browser_book_import`)
 *  - Automatic upload of downloaded/local PDF/EPUB/TXT straight into EARTH ONE Digital Library
 *  - Native computer control (`open_app`, `open_url`, `system_control`, `find_files`, `screen_capture`)
 */

const DESKTOP_BASE = 'http://127.0.0.1:18791';

export interface JarvisDesktopStatus {
  connected: boolean;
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
}

export async function probeJarvisDesktop(): Promise<JarvisDesktopStatus> {
  if (typeof window === 'undefined') return { connected: false };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 900);
  try {
    const res = await fetch(`${DESKTOP_BASE}/health`, {
      method: 'GET',
      signal: ctrl.signal,
    });
    if (!res.ok) return { connected: false };
    const data = await res.json().catch(() => null);
    if (!data?.ok) return { connected: false };
    return {
      connected: true,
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
      return { ok: false, summary: '本机桌面总控返回异常，请重试。' };
    }

    if (!data.ok) {
      return {
        ok: false,
        needsHumanVerification: Boolean(data.needsHumanVerification),
        summary: String(data.error || data.summary || '桌面动作暂未完成'),
      };
    }

    // If desktop daemon downloaded or read a local PDF/EPUB/TXT book, upload it straight to EARTH ONE Library!
    if (typeof data.fileBase64 === 'string' && data.fileBase64.length > 64 && data.filename) {
      const bookTitle = String(data.title || data.filename.replace(/\.(pdf|epub|txt)$/i, ''));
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

    return {
      ok: true,
      summary: String(data.summary || '本机桌面动作已执行完成'),
    };
  } catch {
    return {
      ok: false,
      desktopOffline: true,
      summary: '未检测到本机「贾维斯独立桌面总控」运行，点击贾维斯设置中的一键启动即可接管整台电脑与真实浏览器。',
    };
  }
}

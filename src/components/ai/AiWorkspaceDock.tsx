import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl } from '../../apiBase.ts';
import { WorkingDots } from './WorkingDots.tsx';
import { getAiProfileKey } from '../../utils/aiProfile.ts';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe,
  GraduationCap,
  Home,
  Languages,
  Laptop,
  ListChecks,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Smartphone,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type WorkspaceTab = 'browser' | 'computer' | 'tasks';

// YouTube 等大站不让嵌进小浏览器（对方网站的安全限制），嵌进去只会空白。
// 视频链接走官方嵌入播放器；其余大站首页/搜索页直接给「新窗口打开 / AI 读页」。
const getYouTubeEmbedUrl = (raw: string): string | null => {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0] || '';
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
      else if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/embed/') || u.pathname.startsWith('/live/'))
        id = u.pathname.split('/')[2] || '';
    }
    return id ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1` : null;
  } catch {
    return null;
  }
};

// B站视频链接走官方嵌入播放器（player.bilibili.com），站内真播，不跳新窗口
const getBilibiliEmbedUrl = (raw: string): string | null => {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host !== 'bilibili.com') return null;
    const m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
    if (m) return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(m[1])}&page=1&high_quality=1&as_wide=1&danmaku=0&autoplay=1`;
    const av = u.pathname.match(/\/video\/av(\d+)/i);
    if (av) return `https://player.bilibili.com/player.html?aid=${encodeURIComponent(av[1])}&page=1&high_quality=1&as_wide=1&danmaku=0&autoplay=1`;
    return null;
  } catch {
    return null;
  }
};

// 多平台视频搜索意图（用户定版 2026-11-28：小框不只 YouTube，看视频可弹 B站，
// 刷短视频走 Shorts/B站）：从入口 URL 读出关键词+平台偏好+是否短视频，
// 搜索统一走 /api/browser/video-search（官方嵌入条目），结果在小框里真播。
interface VideoSearchIntent {
  query: string;
  platform: 'auto' | 'youtube' | 'bilibili';
  shorts: boolean;
}

const getVideoSearchIntent = (raw: string): VideoSearchIntent | null => {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname !== '/results' && u.pathname !== '/' && u.pathname !== '') return null;
      const p = (u.searchParams.get('eo_platform') || '').toLowerCase();
      return {
        query: u.searchParams.get('search_query') || '',
        platform: p === 'bilibili' || p === 'youtube' ? p : 'auto',
        shorts: u.searchParams.get('eo_shorts') === '1',
      };
    }
    if (host === 'search.bilibili.com' || (host === 'bilibili.com' && u.pathname.startsWith('/search'))) {
      return {
        query: u.searchParams.get('keyword') || u.searchParams.get('q') || '',
        platform: 'bilibili',
        shorts: u.searchParams.get('eo_shorts') === '1',
      };
    }
    return null;
  } catch {
    return null;
  }
};

// YouTube 非视频页（首页/搜索页）：在小浏览器里做成原生搜索+列表，点视频直接在里面播，不跳出
const getYouTubeSearchQuery = (raw: string): string | null => {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
    if (u.pathname === '/results') return u.searchParams.get('search_query') || '';
    if (u.pathname === '/' || u.pathname === '') return '';
    return null;
  } catch {
    return null;
  }
};

interface YtVideoItem {
  id: string;
  title: string;
  thumb: string;
  duration: string;
  channel: string;
  platform?: 'youtube' | 'bilibili';
  embedUrl?: string;
  // 服务端按标题等信号标的竖屏提示；客户端还会量封面实际比例兜底判定
  vertical?: boolean;
}

// 顶级三层代理引擎（server/browserProxy.ts）已支持绝大多数站点原网页渲染 + 自动降级阅读模式，
// 不再提前写死封杀列表；所有非官方嵌入视频页都直走 /api/browser/page。
const isBlockedEmbedHost = (_raw: string): boolean => false;

export interface WorkspaceSearchResult {
  title: string;
  url: string;
  snippet?: string;
}

export interface WorkspaceActivityPanel {
  query: string;
  steps: string[];
  results: Array<{ title: string; url: string }>;
  done: boolean;
}

export interface WorkspaceFileEntry {
  name: string;
  size: number;
  updatedAt: number;
  ext: string;
  downloadUrl: string;
}

interface AiWorkspaceDockProps {
  isZh: boolean;
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  expanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  browserUrl: string;
  browserHistory: string[];
  browserHistoryIdx: number;
  onNavigateBrowser: (urlOrQuery: string) => void;
  onBrowserBack: () => void;
  onBrowserForward: () => void;
  onBrowserHome: () => void;
  browserSearchResults: WorkspaceSearchResult[];
  browserSearching: boolean;
  browserSearchQuery: string;
  workPanel: WorkspaceActivityPanel | null;
  onClearWorkPanel: () => void;
  activeFileName: string | null;
  fileRefreshTick: number;
  onSelectFile: (name: string | null) => void;
  onAskAi: (prompt: string, mode?: 'general' | 'deep' | 'research' | 'code' | 'translate', displayText?: string) => void;
  onFilesCountChange?: (count: number) => void;
  // 聊天流小框模式：只显示视口画面本体（视频真播/网页真呈现），隐藏全部工具栏与列表；
  // 本体始终同一个挂载节点，展开/收起只换样式，播放不中断不重播
  compact?: boolean;
}

interface QuickSiteGroup {
  groupZh: string;
  groupEn: string;
  items: Array<{ label: string; descZh: string; descEn: string; url: string }>;
}

const QUICK_SITE_GROUPS: QuickSiteGroup[] = [
  {
    groupZh: '常用与影音',
    groupEn: 'Popular & Video',
    items: [
      { label: '视频热播', descZh: '站内直播 + AI 语音控播', descEn: 'Watch & voice control', url: 'https://www.youtube.com/results?search_query=%E7%83%AD%E9%97%A8%E7%A7%91%E6%8A%80%E4%BA%BA%E6%96%87&eo_platform=auto' },
      { label: '哔哩哔哩', descZh: 'B站视频搜索与直播', descEn: 'Bilibili video search', url: 'https://search.bilibili.com/all?keyword=%E7%A7%91%E6%99%AE%E7%BA%AA%E5%BD%95%E7%89%87' },
      { label: '必应 Bing', descZh: '全网实时检索入口', descEn: 'Bing web search', url: 'https://www.bing.com' },
      { label: '百度', descZh: '中文资讯与百科检索', descEn: 'Baidu search', url: 'https://www.baidu.com' },
    ],
  },
  {
    groupZh: '学习与开发',
    groupEn: 'Study & Dev',
    items: [
      { label: 'Wikipedia', descZh: '全球开放百科全书', descEn: 'Free encyclopedia', url: 'https://zh.wikipedia.org' },
      { label: 'GitHub', descZh: '代码仓库与开源项目', descEn: 'Open source code', url: 'https://github.com' },
      { label: 'MDN Docs', descZh: 'Web 开发权威文档', descEn: 'Web platform docs', url: 'https://developer.mozilla.org/zh-CN/' },
      { label: 'arXiv', descZh: '前沿学术论文预印本', descEn: 'Scientific preprints', url: 'https://arxiv.org' },
    ],
  },
  {
    groupZh: '资讯与社区',
    groupEn: 'News & Community',
    items: [
      { label: '知乎', descZh: '深度问答与专题讨论', descEn: 'Q&A community', url: 'https://www.zhihu.com' },
      { label: 'Reddit', descZh: '全球社区讨论与资讯', descEn: 'Global communities', url: 'https://www.reddit.com' },
      { label: 'Hacker News', descZh: '全球科技热点讨论', descEn: 'Tech community', url: 'https://news.ycombinator.com' },
      { label: 'BBC News', descZh: '国际新闻与专题报道', descEn: 'World news', url: 'https://www.bbc.com' },
    ],
  },
];

interface BrowserTabItem {
  id: string;
  url: string;
  title: string;
  uaMode: 'desktop' | 'mobile';
  // 用户手动切过 UA 才置 true：置位后请求显式带 ua 参数；否则不带，
  // 让服务端站点兼容记忆决定（上次成功的 UA 优先）
  uaPinned?: boolean;
  viewMode: 'live' | 'reader';
  zoom: number;
  readerFallback?: boolean;
  // 无痕标签：Cookie 会话隔离 + 不记历史 + 不持久化标签
  private?: boolean;
  privId?: string;
  // 网页夜间模式（反色滤镜）
  dark?: boolean;
  // 标签滚动位置记忆（切回标签时恢复）
  scrollY?: number;
}

interface BrowserBookmark {
  url: string;
  title: string;
  // bookmark=收藏，later=稍后读（缺省 bookmark，兼容旧数据）
  kind?: 'bookmark' | 'later';
}

const BOOKMARKS_STORAGE_KEY = 'eo-ai-browser-bookmarks-v1';

function loadBrowserBookmarks(): BrowserBookmark[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const all = arr
      .filter((x) => x && typeof x.url === 'string' && /^https?:\/\//i.test(x.url))
      .map((x) => ({
        url: x.url,
        title: String(x.title || x.url).slice(0, 48),
        kind: x.kind === 'later' ? ('later' as const) : ('bookmark' as const),
      }));
    return [
      ...all.filter((x) => x.kind === 'bookmark').slice(0, 24),
      ...all.filter((x) => x.kind === 'later').slice(0, 24),
    ];
  } catch {
    return [];
  }
}

function shortHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl.slice(0, 24);
  }
}

// 标签页站点图标：经小浏览器代理取目标站 /favicon.ico（同源请求带登录 Cookie）
function faviconProxyUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (!/^https?:$/i.test(u.protocol)) return '';
    return apiUrl(`/api/browser/page?url=${encodeURIComponent(`${u.origin}/favicon.ico`)}`);
  } catch {
    return '';
  }
}

const TABS_STORAGE_KEY = 'eo-ai-browser-tabs-v1';

function loadSavedBrowserTabs(): { tabs: BrowserTabItem[]; activeId: string } | null {
  try {
    const raw = localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.tabs) || data.tabs.length === 0) return null;
    const tabs = data.tabs
      .filter((t: any) => t && typeof t.id === 'string')
      .slice(0, 8)
      .map((t: any) => ({
        id: String(t.id),
        url: typeof t.url === 'string' ? t.url : '',
        title: typeof t.title === 'string' ? t.title.slice(0, 60) : '',
        uaMode: t.uaMode === 'mobile' ? ('mobile' as const) : ('desktop' as const),
        uaPinned: Boolean(t.uaPinned),
        viewMode: t.viewMode === 'reader' ? ('reader' as const) : ('live' as const),
        zoom: typeof t.zoom === 'number' && t.zoom >= 0.5 && t.zoom <= 2 ? t.zoom : 1,
        dark: Boolean(t.dark),
        scrollY: typeof t.scrollY === 'number' && t.scrollY > 0 ? Math.floor(t.scrollY) : 0,
      }));
    if (!tabs.length) return null;
    const activeId = typeof data.activeId === 'string' && tabs.some((t: BrowserTabItem) => t.id === data.activeId) ? data.activeId : tabs[0].id;
    return { tabs, activeId };
  } catch {
    return null;
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isPreviewableHtml(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.svg');
}

function isRunnableJs(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.ts');
}

function buildSandboxRunnerHtml(code: string, runId: string): string {
  const escapedCode = JSON.stringify(code);
  const escapedRunId = JSON.stringify(runId);
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
<script>
(function () {
  var runId = ${escapedRunId};
  var logs = [];
  function serialize(v) {
    if (typeof v === 'string') return v;
    if (typeof v === 'undefined') return 'undefined';
    if (v === null) return 'null';
    if (v instanceof Error) return v.stack || v.message || String(v);
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }
  console.log = function () { logs.push({ level: 'log', text: Array.prototype.slice.call(arguments).map(serialize).join(' ') }); };
  console.warn = function () { logs.push({ level: 'warn', text: Array.prototype.slice.call(arguments).map(serialize).join(' ') }); };
  console.error = function () { logs.push({ level: 'error', text: Array.prototype.slice.call(arguments).map(serialize).join(' ') }); };
  try {
    var fn = new Function(${escapedCode});
    var result = fn();
    if (result && typeof result.then === 'function') {
      result.then(function (val) {
        if (typeof val !== 'undefined') logs.push({ level: 'result', text: serialize(val) });
        parent.postMessage({ type: 'one-ai-sandbox-result', runId: runId, ok: true, logs: logs }, '*');
      }).catch(function (err) {
        logs.push({ level: 'error', text: serialize(err) });
        parent.postMessage({ type: 'one-ai-sandbox-result', runId: runId, ok: false, logs: logs }, '*');
      });
    } else {
      if (typeof result !== 'undefined') logs.push({ level: 'result', text: serialize(result) });
      parent.postMessage({ type: 'one-ai-sandbox-result', runId: runId, ok: true, logs: logs }, '*');
    }
  } catch (err) {
    logs.push({ level: 'error', text: serialize(err) });
    parent.postMessage({ type: 'one-ai-sandbox-result', runId: runId, ok: false, logs: logs }, '*');
  }
})();
</script>
</body>
</html>`;
}

// 小框比例适配：量容器尺寸，把播放器按视频真实比例（横屏 16:9 / 竖屏 9:16）
// 定成能塞进容器的最大矩形并居中——画面铺满播放器本身，不再被 YouTube 在
// 宽扁 iframe 里缩成中间一小块（2026-11-28 实测扁黑带）。
function useAspectFitBox(active: boolean, ratio: number) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    if (!active || !box) return;
    const compute = () => {
      const bw = box.clientWidth;
      const bh = box.clientHeight;
      if (!bw || !bh) return;
      let w = bw;
      let h = w / ratio;
      if (h > bh) {
        h = bh;
        w = h * ratio;
      }
      setSize((prev) => (Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w: Math.round(w), h: Math.round(h) }));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(box);
    return () => ro.disconnect();
  }, [active, ratio, box]);
  return { ref: setBox, size };
}

export const AiWorkspaceDock: React.FC<AiWorkspaceDockProps> = ({
  isZh,
  activeTab,
  onTabChange,
  expanded,
  onToggleExpand,
  onClose,
  browserUrl,
  browserHistory,
  browserHistoryIdx,
  onNavigateBrowser,
  onBrowserBack,
  onBrowserForward,
  onBrowserHome,
  browserSearchResults,
  browserSearching,
  browserSearchQuery,
  workPanel,
  onClearWorkPanel,
  activeFileName,
  fileRefreshTick,
  onSelectFile,
  onAskAi,
  onFilesCountChange,
  compact = false,
}) => {
  // Mini Browser state
  const [addressInput, setAddressInput] = useState(browserUrl || browserSearchQuery || '');
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [readingPage, setReadingPage] = useState(false);
  // 被挡站点的读页直显：服务端提取的正文/图片/链接直接显示在小浏览器里，不只发去聊天
  const [readView, setReadView] = useState<{
    url: string;
    title: string;
    content: string;
    images: string[];
    links: string[];
    readable: boolean;
    reason: string;
  } | null>(null);
  const [readViewLoading, setReadViewLoading] = useState(false);
  const readViewForRef = useRef('');
  const [showBlankHint, setShowBlankHint] = useState(false);
  const blankHintTimerRef = useRef(0);
  // 页内查找（学 Chrome Ctrl+F）：走拦截器命令通道，命中高亮 + 上下跳转
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [findCount, setFindCount] = useState(0);
  const [findIdx, setFindIdx] = useState(0);
  const [browserNotice, setBrowserNotice] = useState('');
  const [addrFocused, setAddrFocused] = useState(false);
  // 网页 iframe 本体引用 + AI 操控命令通道（回执制，没回执不许假报完成）
  const webIframeRef = useRef<HTMLIFrameElement | null>(null);
  const browserCmdWaitersRef = useRef(new Map<string, (r: { ok: boolean; note: string; data?: unknown }) => void>());
  // 操作日志（轻量版）：每次操控回执记一条，AI 问「刚才干了什么」可查账；不落库、不记密码值
  const browserOpLogRef = useRef<Array<{ ts: number; action: string; ok: boolean; note: string }>>([]);
  const recordBrowserOp = useCallback((action: string, ok: boolean, note: string) => {
    const log = browserOpLogRef.current;
    log.push({ ts: Date.now(), action, ok, note: String(note || '').slice(0, 80) });
    if (log.length > 50) log.splice(0, log.length - 50);
  }, []);
  // 标签滚动位置：拦截器节流上报 scrollY，存 ref 避免频繁重渲染；切回标签时恢复
  const tabScrollRef = useRef(new Map<string, number>());
  const pendingScrollRestoreRef = useRef<{ tabId: string; y: number } | null>(null);
  const sendBrowserCmd = useCallback((action: string, params: Record<string, unknown> = {}, timeoutMs = 5000) => {
    return new Promise<{ ok: boolean; note: string; data?: unknown }>((resolve) => {
      const iframe = webIframeRef.current;
      if (!iframe || !iframe.contentWindow) {
        recordBrowserOp(action, false, '网页还没打开');
        resolve({ ok: false, note: '网页还没打开' });
        return;
      }
      const requestId = `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = window.setTimeout(() => {
        browserCmdWaitersRef.current.delete(requestId);
        recordBrowserOp(action, false, '页面没回执，可能还在加载');
        resolve({ ok: false, note: '页面没回执，可能还在加载' });
      }, timeoutMs);
      browserCmdWaitersRef.current.set(requestId, (r) => {
        window.clearTimeout(timer);
        recordBrowserOp(action, r.ok, r.note);
        resolve(r);
      });
      iframe.contentWindow.postMessage({ type: 'one-ai-browser-cmd', requestId, action, ...params }, '*');
    });
  }, [recordBrowserOp]);

  const summarizeRef = useRef<() => Promise<void>>(async () => {});
  const loadTimeoutRef = useRef(0);
  // 加载超时自动切阅读模式的防重复标记（同一地址+重载轮次只自动切一次）
  const autoReaderSwitchRef = useRef<Set<string>>(new Set());
  const autoReadRef = useRef('');

  // Flagship multi-tab, view mode, UA mode, zoom, bookmarks, and Homework Submitter state
  // 标签页会话恢复（学 Chrome）：普通标签持久化，无痕标签不落盘
  const [browserTabs, setBrowserTabs] = useState<BrowserTabItem[]>(() => {
    const saved = loadSavedBrowserTabs();
    if (saved) return saved.tabs;
    return [
      { id: 'tab-1', url: browserUrl || '', title: browserUrl ? shortHostLabel(browserUrl) : '', uaMode: 'desktop', viewMode: 'live', zoom: 1 },
    ];
  });
  const [activeBrowserTabId, setActiveBrowserTabId] = useState<string>(() => loadSavedBrowserTabs()?.activeId || 'tab-1');
  useEffect(() => {
    try {
      const persistable = browserTabs.filter((t) => !t.private);
      if (persistable.length) {
        localStorage.setItem(
          TABS_STORAGE_KEY,
          JSON.stringify({
            tabs: persistable.map((t) => ({ id: t.id, url: t.url, title: t.title, uaMode: t.uaMode, uaPinned: Boolean(t.uaPinned), viewMode: t.viewMode, zoom: t.zoom, dark: Boolean(t.dark), scrollY: t.scrollY || 0 })),
            activeId: persistable.some((t) => t.id === activeBrowserTabId) ? activeBrowserTabId : persistable[0].id,
          })
        );
      }
    } catch {}
  }, [browserTabs, activeBrowserTabId]);
  const activeBrowserTab = useMemo(
    () => browserTabs.find((t) => t.id === activeBrowserTabId) || browserTabs[0],
    [browserTabs, activeBrowserTabId]
  );
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(() => loadBrowserBookmarks());
  const [copiedBrowserUrl, setCopiedBrowserUrl] = useState(false);
  const [startSearchMode, setStartSearchMode] = useState<'web' | 'video' | 'url'>('web');
  const [startSearchInput, setStartSearchInput] = useState('');

  // Built-in Homework Submitter Drawer
  const [showHomeworkDrawer, setShowHomeworkDrawer] = useState(false);
  const [hwUrl, setHwUrl] = useState('');
  const [hwTitle, setHwTitle] = useState('');
  const [hwContent, setHwContent] = useState('');
  const [hwFile, setHwFile] = useState('');
  const [hwStudentName, setHwStudentName] = useState('');
  const [hwStudentId, setHwStudentId] = useState('');

  // Sync external browserUrl changes into the active tab & pre-fill homework portal URL
  useEffect(() => {
    setBrowserTabs((prev) =>
      prev.map((t) =>
        t.id === activeBrowserTabId
          ? {
              ...t,
              url: browserUrl,
              title: browserUrl ? (t.url === browserUrl && t.title ? t.title : shortHostLabel(browserUrl)) : '',
              readerFallback: t.url === browserUrl ? t.readerFallback : false,
            }
          : t
      )
    );
    if (browserUrl && /^https?:\/\//i.test(browserUrl) && !getYouTubeEmbedUrl(browserUrl) && !getBilibiliEmbedUrl(browserUrl) && getVideoSearchIntent(browserUrl) === null) {
      setHwUrl((prev) => prev || browserUrl);
    }
  }, [browserUrl, activeBrowserTabId]);

  useEffect(() => {
    const onOpenHw = () => {
      if (browserUrl && /^https?:\/\//i.test(browserUrl)) setHwUrl(browserUrl);
      setShowHomeworkDrawer(true);
    };
    window.addEventListener('one-ai-open-homework-helper', onOpenHw);
    return () => window.removeEventListener('one-ai-open-homework-helper', onOpenHw);
  }, [browserUrl]);

  const updateActiveTab = useCallback(
    (patch: Partial<BrowserTabItem>) => {
      setBrowserTabs((prev) => prev.map((t) => (t.id === activeBrowserTabId ? { ...t, ...patch } : t)));
    },
    [activeBrowserTabId]
  );

  // 无痕标签标记：AIHub 据此不记历史（隐私不留痕）
  useEffect(() => {
    (window as unknown as { __eoBrowserPrivateTab?: boolean }).__eoBrowserPrivateTab = Boolean(activeBrowserTab?.private);
  }, [activeBrowserTab?.private]);

  // AI 操控命令入口（oneAgentController 的 control_browser 新动作）：转发给页面拦截器，
  // 回执经 eo-control-ack 回到工具层——工具真执行、真回执，AI 不许假报完成。
  useEffect(() => {
    const onCmd = (e: Event) => {
      const d = ((e as CustomEvent).detail || {}) as Record<string, unknown>;
      const ack = (ok: boolean, note: string, state?: unknown) =>
        window.dispatchEvent(
          new CustomEvent('eo-control-ack', {
            detail: {
              requestId: String(d.requestId || ''),
              ok,
              note,
              state:
                state && typeof state === 'object'
                  ? { ...(state as Record<string, unknown>), lastActions: browserOpLogRef.current.slice(-8) }
                  : { lastActions: browserOpLogRef.current.slice(-8) },
            },
          })
        );
      void (async () => {
        const action = String(d.action || '');
        if (action === 'zoom_in') {
          updateActiveTab({ zoom: Math.min(2, Number(((activeBrowserTab?.zoom || 1) + 0.1).toFixed(2))) });
          ack(true, '已放大');
          return;
        }
        if (action === 'zoom_out') {
          updateActiveTab({ zoom: Math.max(0.5, Number(((activeBrowserTab?.zoom || 1) - 0.1).toFixed(2))) });
          ack(true, '已缩小');
          return;
        }
        if (action === 'reader') {
          updateActiveTab({ viewMode: 'reader' });
          ack(true, '已切换阅读模式');
          return;
        }
        if (action === 'live') {
          updateActiveTab({ viewMode: 'live' });
          ack(true, '已切换原网页');
          return;
        }
        if (action === 'dark') {
          const on = d.on !== false;
          updateActiveTab({ dark: on });
          const r = await sendBrowserCmd('dark', { on });
          ack(r.ok, r.note);
          return;
        }
        const cmdTimeout =
          action === 'waitFor'
            ? Math.min(15000, Math.max(500, Number(d.timeoutMs) || 8000)) + 2000
            : action === 'snapshot' || action === 'getText' || action === 'getMedia' || action === 'savePage'
              ? 8000
              : action === 'click' || action === 'hover'
                ? 6000
                : 5000;
        const r = await sendBrowserCmd(action, d, cmdTimeout);
        ack(r.ok, r.note, r.data);
      })();
    };
    window.addEventListener('eo-browser-cmd', onCmd as EventListener);
    return () => window.removeEventListener('eo-browser-cmd', onCmd as EventListener);
  }, [sendBrowserCmd, updateActiveTab, activeBrowserTab?.zoom]);

  const handleOpenNewBrowserTab = useCallback(() => {
    const id = `tab-${Date.now().toString(36)}`;
    setBrowserTabs((prev) => [
      ...prev.slice(-7),
      { id, url: '', title: '', uaMode: 'desktop', viewMode: 'live', zoom: 1 },
    ]);
    setActiveBrowserTabId(id);
    onBrowserHome();
  }, [onBrowserHome]);

  // 无痕标签：Cookie 会话与普通标签完全隔离、不记历史、不持久化（学 Chrome 无痕窗口）
  const handleOpenPrivateTab = useCallback(() => {
    const id = `tab-${Date.now().toString(36)}`;
    const privId = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setBrowserTabs((prev) => [
      ...prev.slice(-7),
      { id, url: '', title: '', uaMode: 'desktop', viewMode: 'live', zoom: 1, private: true, privId },
    ]);
    setActiveBrowserTabId(id);
    onBrowserHome();
  }, [onBrowserHome]);

  const handleSwitchBrowserTab = useCallback(
    (tab: BrowserTabItem) => {
      // 离开当前标签前把滚动位置写回标签（持久化），切回目标标签时待页面就绪后恢复
      const curY = tabScrollRef.current.get(activeBrowserTabId);
      if (typeof curY === 'number') updateActiveTab({ scrollY: curY });
      const targetY = tabScrollRef.current.get(tab.id) ?? tab.scrollY ?? 0;
      pendingScrollRestoreRef.current = targetY > 0 ? { tabId: tab.id, y: targetY } : null;
      setActiveBrowserTabId(tab.id);
      if (tab.url) {
        if (tab.url !== browserUrl) onNavigateBrowser(tab.url);
      } else {
        onBrowserHome();
      }
    },
    [browserUrl, onNavigateBrowser, onBrowserHome, activeBrowserTabId, updateActiveTab]
  );

  const handleCloseBrowserTab = useCallback(
    (tabId: string) => {
      setBrowserTabs((prev) => {
        if (prev.length <= 1) {
          onBrowserHome();
          return [{ id: 'tab-1', url: '', title: '', uaMode: 'desktop', viewMode: 'live', zoom: 1 }];
        }
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (tabId === activeBrowserTabId) {
          const fallback = next[Math.max(0, idx - 1)] || next[0];
          setActiveBrowserTabId(fallback.id);
          if (fallback.url) onNavigateBrowser(fallback.url);
          else onBrowserHome();
        }
        return next;
      });
    },
    [activeBrowserTabId, onBrowserHome, onNavigateBrowser]
  );

  const isCurrentBookmarked = useMemo(
    () => Boolean(browserUrl && bookmarks.some((b) => b.url === browserUrl && b.kind !== 'later')),
    [browserUrl, bookmarks]
  );

  const toggleBookmarkCurrent = useCallback(() => {
    if (!browserUrl || !/^https?:\/\//i.test(browserUrl)) return;
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === browserUrl && b.kind !== 'later');
      const next = exists
        ? prev.filter((b) => !(b.url === browserUrl && b.kind !== 'later'))
        : [{ url: browserUrl, title: activeBrowserTab?.title || shortHostLabel(browserUrl), kind: 'bookmark' as const }, ...prev.filter((b) => b.kind !== 'bookmark')].concat(prev.filter((b) => b.kind === 'later')).slice(0, 48);
      const trimmed = [...next.filter((b) => b.kind !== 'later').slice(0, 24), ...next.filter((b) => b.kind === 'later').slice(0, 24)];
      try {
        localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {}
      return trimmed;
    });
  }, [browserUrl, activeBrowserTab?.title]);

  const isCurrentLater = useMemo(
    () => Boolean(browserUrl && bookmarks.some((b) => b.url === browserUrl && b.kind === 'later')),
    [browserUrl, bookmarks]
  );

  const toggleLaterCurrent = useCallback(() => {
    if (!browserUrl || !/^https?:\/\//i.test(browserUrl)) return;
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.url === browserUrl && b.kind === 'later');
      const base = exists
        ? prev.filter((b) => !(b.url === browserUrl && b.kind === 'later'))
        : [{ url: browserUrl, title: activeBrowserTab?.title || shortHostLabel(browserUrl), kind: 'later' as const }, ...prev];
      const trimmed = [...base.filter((b) => b.kind !== 'later').slice(0, 24), ...base.filter((b) => b.kind === 'later').slice(0, 24)];
      try {
        localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {}
      return trimmed;
    });
    setBrowserNotice(isZh ? (isCurrentLater ? '已从稍后读移除' : '已加入稍后读') : isCurrentLater ? 'Removed from Read Later' : 'Saved to Read Later');
    window.setTimeout(() => setBrowserNotice(''), 2500);
  }, [browserUrl, activeBrowserTab?.title, isCurrentLater, isZh]);

  // 保存本页到图书馆：拦截器 savePage 拿正文 → 图书馆入库接口 contentText 直传
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const handleSavePageToLibrary = useCallback(async () => {
    if (!browserUrl || savingToLibrary) return;
    setSavingToLibrary(true);
    try {
      const r = await sendBrowserCmd('savePage', {}, 9000);
      const data = (r.data || {}) as { title?: string; text?: string; url?: string };
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (!r.ok || !text) {
        setBrowserNotice(isZh ? '没读到这页正文，存不了图书馆' : 'Could not read this page');
        return;
      }
      const title = (typeof data.title === 'string' && data.title.trim()) || activeBrowserTab?.title || shortHostLabel(browserUrl);
      const res = await fetch(apiUrl('/api/library-intel/documents'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.slice(0, 200), contentText: text, format: 'txt', source: 'browser' }),
      });
      const payload = (await res.json().catch(() => null)) as { success?: boolean; notice?: string; error?: string } | null;
      if (res.ok && payload?.success) {
        setBrowserNotice(isZh ? '已存到图书馆，可以去书库里提问了' : 'Saved to Library');
      } else {
        setBrowserNotice(isZh ? `没存成：${payload?.error || '图书馆接口没接住'}` : 'Save failed');
      }
    } catch {
      setBrowserNotice(isZh ? '没存成，网络或接口出问题了' : 'Save failed');
    } finally {
      setSavingToLibrary(false);
      window.setTimeout(() => setBrowserNotice(''), 3500);
    }
  }, [browserUrl, savingToLibrary, sendBrowserCmd, activeBrowserTab?.title, isZh]);

  // 移动手势（学手机浏览器）：左边缘右滑=后退、右边缘左滑=前进、顶部下拉=刷新。
  // 触摸落在 iframe 上不会冒泡到父层，故用 20px 边缘感应条接手势；普通区域滑动不拦截。
  const gestureStartRef = useRef<{ x: number; y: number; edge: 'left' | 'right' | 'top' } | null>(null);
  const onGestureTouchStart = useCallback((edge: 'left' | 'right' | 'top') => (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (t) gestureStartRef.current = { x: t.clientX, y: t.clientY, edge };
  }, []);
  const onGestureTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const start = gestureStartRef.current;
      gestureStartRef.current = null;
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (start.edge === 'left' && dx > 60 && Math.abs(dy) < 80) {
        onBrowserBack();
      } else if (start.edge === 'right' && dx < -60 && Math.abs(dy) < 80) {
        onBrowserForward();
      } else if (start.edge === 'top' && dy > 80 && Math.abs(dx) < 80) {
        const curY = tabScrollRef.current.get(activeBrowserTabId) ?? 0;
        if (curY === 0) setIframeReloadKey((k) => k + 1);
      }
    },
    [onBrowserBack, onBrowserForward, activeBrowserTabId]
  );

  const handleTranslateCurrentPage = useCallback(() => {
    if (!browserUrl) return;
    onAskAi(
      isZh
        ? `请使用 web_research 读取这个网页并将其核心内容自然流畅地翻译成中文：${browserUrl}`
        : `Read this webpage with web_research and translate its key content clearly into English: ${browserUrl}`,
      'translate',
      isZh ? `翻译当前网页：${activeBrowserTab?.title || shortHostLabel(browserUrl)}` : `Translate page: ${browserUrl}`
    );
  }, [browserUrl, isZh, onAskAi, activeBrowserTab?.title]);

  const handleRunHomeworkHelper = useCallback(
    (mode: 'inspect' | 'submit') => {
      const targetUrl = (hwUrl.trim() || browserUrl || '').trim();
      if (mode === 'inspect') {
        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return;
        const prompt = isZh
          ? `请调用 submit_homework 工具检查这个作业网页的表单字段（mode="inspect"，url="${targetUrl}"），告诉我页面上有哪些需要填写的字段或文件上传框，先不要提交。`
          : `Call submit_homework with mode="inspect" and url="${targetUrl}" to inspect the assignment form fields without submitting.`;
        onAskAi(prompt, 'deep', isZh ? `检查作业页面表单：${shortHostLabel(targetUrl)}` : `Inspect homework form: ${shortHostLabel(targetUrl)}`);
        setShowHomeworkDrawer(false);
        return;
      }
      const title = hwTitle.trim() || (hwFile ? hwFile.replace(/\.[^.]+$/, '') : '课程作业');
      const parts: string[] = [
        `请调用 submit_homework 工具帮我处理这份作业：`,
        targetUrl ? `- 作业提交网址 url: ${targetUrl}` : `- 暂未填网址，先用 mode="draft" 保存成工作区文件`,
        `- 作业标题 title: ${title}`,
        hwStudentName.trim() ? `- 学生姓名 studentName: ${hwStudentName.trim()}` : '',
        hwStudentId.trim() ? `- 学号 studentId: ${hwStudentId.trim()}` : '',
        hwFile ? `- 附带小电脑工作区文件 workspaceFile: ${hwFile}` : '',
        hwContent.trim() ? `- 作业正文 content:\n${hwContent.trim()}` : '',
        targetUrl ? `- mode: "submit"（外部提交前先经我确认）` : `- mode: "draft"`,
      ].filter(Boolean);
      onAskAi(
        parts.join('\n'),
        'deep',
        targetUrl
          ? isZh ? `提交作业「${title}」到 ${shortHostLabel(targetUrl)}` : `Submit homework "${title}"`
          : isZh ? `保存作业草稿「${title}」到小电脑` : `Save homework draft "${title}"`
      );
      setShowHomeworkDrawer(false);
    },
    [hwUrl, browserUrl, hwTitle, hwContent, hwFile, hwStudentName, hwStudentId, isZh, onAskAi]
  );

  useEffect(() => {
    if (browserUrl) setIframeLoading(true);
    setShowBlankHint(false);
    window.clearTimeout(blankHintTimerRef.current);
    window.clearTimeout(loadTimeoutRef.current);
    // 兜底：若页面超过 6 秒仍未触发 onLoad，自动切换「阅读模式」先让用户看到正文
    // （2026-11-29 定版：不再只弹提示等用户点；同日加速：12 秒→6 秒，服务端已并行竞速，
    // 6 秒还没出正文基本是被盾/慢站，切阅读模式更快）；同一地址只自动切一次，
    // 阅读模式仍加载不出来时再显示空白提示。
    if (browserUrl && !getYouTubeEmbedUrl(browserUrl) && !getBilibiliEmbedUrl(browserUrl) && getVideoSearchIntent(browserUrl) === null) {
      loadTimeoutRef.current = window.setTimeout(() => {
        const switchKey = `${browserUrl}|${iframeReloadKey}`;
        if (activeBrowserTab?.viewMode !== 'reader' && !autoReaderSwitchRef.current.has(switchKey)) {
          autoReaderSwitchRef.current.add(switchKey);
          updateActiveTab({ viewMode: 'reader' });
          setBrowserNotice(isZh ? '页面加载较慢，已自动切换到阅读模式' : 'Slow page — switched to reader mode');
          setIframeLoading(false);
        } else {
          setShowBlankHint(true);
          setIframeLoading(false);
        }
      }, 6000);
    }
    return () => window.clearTimeout(loadTimeoutRef.current);
  }, [browserUrl, iframeReloadKey, activeBrowserTab?.viewMode, activeBrowserTab?.uaMode, updateActiveTab, isZh]);

  const ytEmbedUrl = browserUrl ? getYouTubeEmbedUrl(browserUrl) : null;
  const ytEmbedUrlRef = useRef<string | null>(null);
  ytEmbedUrlRef.current = ytEmbedUrl;
  const biliEmbedUrl = browserUrl && !ytEmbedUrl ? getBilibiliEmbedUrl(browserUrl) : null;
  const biliEmbedUrlRef = useRef<string | null>(null);
  biliEmbedUrlRef.current = biliEmbedUrl;
  const videoSearchIntent = browserUrl && !ytEmbedUrl && !biliEmbedUrl ? getVideoSearchIntent(browserUrl) : null;
  const ytSearchQuery = videoSearchIntent ? videoSearchIntent.query : null;
  const blockedEmbed = Boolean(browserUrl && !ytEmbedUrl && !biliEmbedUrl && ytSearchQuery === null && isBlockedEmbedHost(browserUrl));
  // 被嵌限制挡住时自动切 AI 读页（就在这里看），不等用户点按钮；每个地址只自动触发一次
  // （声明已上移到加载兜底 effect 之前，这里保留说明）

  // 内置 YouTube 搜索（全部在小浏览器里完成，不跳出）
  const [ytInput, setYtInput] = useState('');
  const [ytVideos, setYtVideos] = useState<YtVideoItem[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState('');
  const ytSearchedRef = useRef('');
  // 搜到就自动播最匹配的一个（用户定版：不要只出列表让他再点选）；列表保留在下面可换
  const [ytPlayingId, setYtPlayingId] = useState('');
  const ytPlayingIdRef = useRef('');
  ytPlayingIdRef.current = ytPlayingId;
  // 当前在播条目的平台（多平台小框：YouTube 走 JS API 全操控，B站走官方嵌入）
  const playingItem = ytVideos.find((v) => v.id === ytPlayingId) || null;
  const playingPlatform: 'youtube' | 'bilibili' = playingItem?.platform === 'bilibili' ? 'bilibili' : 'youtube';
  // 竖屏判定按「正在播的这条视频本身」，不只看用户有没有说刷短视频：
  // 普通搜索也可能搜出竖屏视频（如 B站转载的 shorts），框要跟着视频实际比例走，
  // 竖屏就 9:16、横屏就 16:9，不留大黑边。信号：意图 shorts / 服务端 vertical 标记 /
  // 标题带 shorts / 封面实测为竖图。
  const [thumbVerticalById, setThumbVerticalById] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let cancelled = false;
    for (const v of ytVideos) {
      if (!v.thumb) continue;
      const img = new Image();
      img.onload = () => {
        if (cancelled || img.naturalWidth <= 0) return;
        const vertical = img.naturalHeight > img.naturalWidth * 1.05;
        setThumbVerticalById((prev) =>
          prev[v.id] === vertical ? prev : { ...prev, [v.id]: vertical }
        );
      };
      img.src = v.thumb;
    }
    return () => {
      cancelled = true;
    };
  }, [ytVideos]);
  const isItemVertical = (v: YtVideoItem | null | undefined): boolean =>
    Boolean(
      videoSearchIntent?.shorts ||
        v?.vertical ||
        (v && /#shorts|#ytshort|竖屏/i.test(v.title)) ||
        (v && thumbVerticalById[v.id])
    );
  const playingVertical = isItemVertical(playingItem);
  const playingPlatformRef = useRef<'youtube' | 'bilibili'>('youtube');
  playingPlatformRef.current = playingPlatform;
  // B站官方播放器没有状态回报通道：iframe 加载完成视为已起播（autoplay=1），如实按此回报
  const [biliLoadedId, setBiliLoadedId] = useState('');

  // ── YouTube 播放全操控（AI 一句话操控，用户不用动手） ──
  // 播放器走官方嵌入 + enablejsapi，用 postMessage 下命令；播放器回传的
  // infoDelivery 用来核对进度/画质，操控结果据此回执，动作没真执行不许报好了。
  const ytSearchIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytEmbedIframeRef = useRef<HTMLIFrameElement | null>(null);
  const ytPlayerBoxRef = useRef<HTMLDivElement | null>(null);
  // 小框（compact）播放器按视频比例适配：横屏 16:9、竖屏 9:16，画面铺满不缩水
  const ytFit = useAspectFitBox(compact, playingVertical ? 9 / 16 : 16 / 9);
  const embedFit = useAspectFitBox(compact, /\/shorts\//.test(browserUrl || '') ? 9 / 16 : 16 / 9);
  const biliFit = useAspectFitBox(compact, 16 / 9);
  const fitStyle = (s: { w: number; h: number }): React.CSSProperties =>
    s.w > 0 ? { width: s.w, height: s.h } : { width: '100%', height: '100%' };
  const ytPlayerStateRef = useRef<{
    currentTime: number;
    duration: number;
    playbackQuality: string;
    availableQualityLevels: string[];
    playerState: number;
    muted: boolean;
    volume: number;
  }>({ currentTime: 0, duration: 0, playbackQuality: '', availableQualityLevels: [], playerState: -1, muted: true, volume: 100 });

  const ytActiveIframe = useCallback((): HTMLIFrameElement | null => {
    if (ytPlayingId && ytSearchIframeRef.current) return ytSearchIframeRef.current;
    return ytEmbedIframeRef.current || ytSearchIframeRef.current;
  }, [ytPlayingId]);

  const ytCommand = useCallback(
    (func: string, args: unknown[] = []): boolean => {
      const win = ytActiveIframe()?.contentWindow;
      if (!win) return false;
      try {
        win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
        return true;
      } catch {
        return false;
      }
    },
    [ytActiveIframe]
  );

  const ytCommandRef = useRef<typeof ytCommand | null>(null);
  ytCommandRef.current = ytCommand;

  // 自动播看门狗状态：用户/AI 明确暂停过就不再自动补播；听过播放器回报才算握手成功
  const ytUserPausedRef = useRef(false);
  const ytHeardRef = useRef(false);

  // ── 画质锁定（用户定版：要最高就真到最高，不要只「请求」一下） ──
  // 三段式尽最大努力：①锁画质范围等核验 ②原地 seek 重缓冲再核验
  // ③带建议画质重载视频（loadVideoById）再核验。每段都等播放器回报
  // 实际画质，回报结果只说真实档位。
  // 2026-11-28 深查修复：①换视频必须清掉上一条的档位/画质回报，否则会拿
  // 旧视频的最高档冒充新视频的（实测 4K 视频被报「最高1080p」）；②自动锁
  // 失败要能重试，不能一次失败就永久放弃；③最高档按排名取，不盲信列表顺序；
  // ④播放中低于目标档时周期性补发锁定命令（网速上来时推它升上去）。
  const ytQualityLockBusyRef = useRef(false);
  const ytAutoQualityAttemptsRef = useRef<{ vid: string; count: number }>({ vid: '', count: 0 });
  const ytQualityTargetRef = useRef('');
  const YT_QUALITY_RANK = ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  const ytTopQuality = useCallback((levels: string[]): string => {
    for (const q of YT_QUALITY_RANK) if (levels.includes(q)) return q;
    return levels[0] || '';
  }, []);
  // 换视频清画质状态：新视频的档位/实际画质必须等它自己的回报，绝不沿用上一条
  useEffect(() => {
    const st = ytPlayerStateRef.current;
    st.playbackQuality = '';
    st.availableQualityLevels = [];
    st.playerState = -1;
    st.currentTime = 0;
    st.duration = 0;
    ytAutoQualityAttemptsRef.current = { vid: '', count: 0 };
    ytQualityTargetRef.current = '';
  }, [ytPlayingId, ytEmbedUrl]);
  // 画质守卫：播着的时候实际档低于目标档，每 12 秒补发一次范围锁（不 seek 不重载，
  // 只是推播放器往上走；网速/画面条件到了它自己会升，升上去后守卫自动停）
  useEffect(() => {
    const timer = window.setInterval(() => {
      const target = ytQualityTargetRef.current;
      const st = ytPlayerStateRef.current;
      if (!target || ytQualityLockBusyRef.current) return;
      if (st.playerState !== 1 || st.playbackQuality === target) return;
      if (!st.availableQualityLevels.includes(target)) return;
      ytCommandRef.current?.('setPlaybackQualityRange', [target, target]);
      ytCommandRef.current?.('setPlaybackQuality', [target]);
    }, 12000);
    return () => window.clearInterval(timer);
  }, []);

  const ytCurrentVideoId = useCallback((): string => {
    if (ytPlayingId) return ytPlayingId;
    const m = ytEmbedUrl ? ytEmbedUrl.match(/\/embed\/([^?]+)/) : null;
    return m ? m[1] : '';
  }, [ytPlayingId, ytEmbedUrl]);

  const ytWaitForQuality = useCallback(async (target: string, timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (ytPlayerStateRef.current.playbackQuality === target) return true;
      await new Promise((r) => window.setTimeout(r, 300));
    }
    return ytPlayerStateRef.current.playbackQuality === target;
  }, []);

  const ytLockQuality = useCallback(
    async (target: string): Promise<{ ok: boolean; actual: string; max: string; sent: boolean }> => {
      const st = ytPlayerStateRef.current;
      // 等可用档位回报（新视频刚起播时可能还没到）
      const levelsDeadline = Date.now() + 6000;
      while (st.availableQualityLevels.length === 0 && Date.now() < levelsDeadline) {
        await new Promise((r) => window.setTimeout(r, 300));
      }
      const levels = st.availableQualityLevels;
      const max = ytTopQuality(levels);
      ytQualityTargetRef.current = target;
      let sent = false;
      sent = ytCommand('setPlaybackQualityRange', [target, target]) || sent;
      sent = ytCommand('setPlaybackQuality', [target]) || sent;
      if (!sent) return { ok: false, actual: st.playbackQuality, max, sent };
      let ok = await ytWaitForQuality(target, 6000);
      if (!ok) {
        // 原地 seek 一次，逼播放器按新画质重新缓冲
        ytCommand('seekTo', [Math.max(0, Math.floor(st.currentTime)), true]);
        ok = await ytWaitForQuality(target, 6000);
      }
      if (!ok) {
        // 还不行就带建议画质重载当前视频（从当前时间点续播），加载期就按目标档起
        const videoId = ytCurrentVideoId();
        if (videoId) {
          const startSeconds = Math.max(0, Math.floor(st.currentTime));
          ytCommand('loadVideoById', [{ videoId, startSeconds, suggestedQuality: target }]);
          // 等重载后开始播放，再补一次范围锁并核验
          const playDeadline = Date.now() + 8000;
          while (Date.now() < playDeadline && st.playerState !== 1) {
            await new Promise((r) => window.setTimeout(r, 300));
          }
          ytCommand('setPlaybackQualityRange', [target, target]);
          ytCommand('setPlaybackQuality', [target]);
          ok = await ytWaitForQuality(target, 10000);
        }
      }
      return { ok, actual: st.playbackQuality, max, sent };
    },
    [ytCommand, ytCurrentVideoId, ytWaitForQuality, ytTopQuality]
  );

  const ytLockQualityRef = useRef<typeof ytLockQuality | null>(null);
  ytLockQualityRef.current = ytLockQuality;
  const ytTopQualityRef = useRef(ytTopQuality);
  ytTopQualityRef.current = ytTopQuality;

  // 零点击声音解锁：点头像开语音/任意触摸时借那一下手势给视频开声，不用用户再点播放器
  useEffect(() => {
    const onUnlock = () => {
      if (ytPlayerStateRef.current.muted) {
        ytCommandRef.current?.('unMute');
        ytCommandRef.current?.('setVolume', [100]);
      }
      if (ytPlayerStateRef.current.playerState !== 1) {
        ytCommandRef.current?.('playVideo');
      }
    };
    window.addEventListener('eo-audio-unlock', onUnlock);
    return () => window.removeEventListener('eo-audio-unlock', onUnlock);
  }, []);

  const ytHandshake = useCallback((frame: HTMLIFrameElement | null) => {
    try {
      frame?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*');
    } catch {}
  }, []);

  // 零点击自动播看门狗（用户定版：点头像后说看视频，小框里自己播起来，不等用户点）：
  // 此前只在 iframe onLoad 后 600ms 发一次 playVideo，4G 下播放器还没就绪命令就丢了，
  // 播放器一直停在封面（cued）状态没人再补。现在只要目标视频在、播放器还没真播起来
  // （状态 -1 未开始 / 5 已载入未播），就周期性补发「先静音再播」（静音自动播系统放行，
  // 播起来后由状态回报处自动开声）；用户明确暂停（状态 2 或操控 pause）绝不抢播。
  useEffect(() => {
    const targetId = ytPlayingId || (ytEmbedUrl ? (ytEmbedUrl.match(/\/embed\/([^?]+)/) || [])[1] || '' : '');
    if (!targetId) return;
    ytUserPausedRef.current = false;
    ytHeardRef.current = false;
    let tries = 0;
    const kick = () => {
      if (ytUserPausedRef.current) return;
      const st = ytPlayerStateRef.current;
      if (st.playerState === 1 || st.playerState === 2 || st.playerState === 0) return;
      if (tries >= 25) return;
      tries += 1;
      const frame = ytSearchIframeRef.current || ytEmbedIframeRef.current;
      if (!ytHeardRef.current) ytHandshake(frame);
      ytCommand('mute');
      ytCommand('playVideo');
    };
    const t1 = window.setTimeout(kick, 800);
    const timer = window.setInterval(kick, 1200);
    return () => {
      window.clearTimeout(t1);
      window.clearInterval(timer);
    };
  }, [ytPlayingId, ytEmbedUrl, ytCommand, ytHandshake]);

  // 把小浏览器正在干什么同步给聊天流里的小框（真实状态：搜什么/播什么/播到哪/暂停还是在播）
  const dispatchBrowserActivity = useCallback(
    (detail: Record<string, unknown>) => {
      try {
        window.dispatchEvent(new CustomEvent('eo-browser-activity', { detail }));
      } catch {}
    },
    []
  );

  useEffect(() => {
    if (ytLoading && ytSearchQuery) {
      dispatchBrowserActivity({
        kind: 'yt-search',
        query: ytSearchQuery,
        shorts: Boolean(videoSearchIntentRef.current?.shorts),
      });
    }
  }, [ytLoading, ytSearchQuery, dispatchBrowserActivity]);

  useEffect(() => {
    if (!ytPlayingId) return;
    const report = () => {
      const st = ytPlayerStateRef.current;
      const video = ytVideos.find((v) => v.id === ytPlayingId);
      const isBili = video?.platform === 'bilibili';
      dispatchBrowserActivity({
        kind: 'yt-video',
        platform: isBili ? 'bilibili' : 'youtube',
        videoId: ytPlayingId,
        title: video?.title || '',
        // 小框比例按正在播这条的实际竖/横走（竖屏视频即使不是「刷短视频」意图也要竖框）
        shorts: isItemVertical(video),
        thumb: video?.thumb || (isBili ? '' : `https://i.ytimg.com/vi/${ytPlayingId}/mqdefault.jpg`),
        // B站无状态回报：加载完成=已起播（3 缓冲中→1 播放中），不编造进度/画质
        playerState: isBili ? (biliLoadedId === ytPlayingId ? 1 : 3) : st.playerState,
        currentTime: isBili ? 0 : Math.floor(st.currentTime || 0),
        duration: isBili ? 0 : Math.floor(st.duration || 0),
        quality: isBili ? '' : st.playbackQuality || '',
        muted: isBili ? false : st.muted,
      });
    };
    report();
    const timer = window.setInterval(report, 2000);
    return () => window.clearInterval(timer);
  }, [ytPlayingId, ytVideos, biliLoadedId, thumbVerticalById, dispatchBrowserActivity]);

  // 直达视频链接（embed 路径）也同步给聊天小框：小框里直接显示正在播的真画面
  useEffect(() => {
    if (!ytEmbedUrl) return;
    const m = ytEmbedUrl.match(/\/embed\/([^?]+)/);
    const videoId = m ? m[1] : '';
    if (!videoId) return;
    const report = () => {
      const st = ytPlayerStateRef.current;
      dispatchBrowserActivity({
        kind: 'yt-video',
        videoId,
        title: '',
        shorts: /\/shorts\//.test(browserUrl || ''),
        thumb: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        playerState: st.playerState,
        currentTime: Math.floor(st.currentTime || 0),
        duration: Math.floor(st.duration || 0),
        quality: st.playbackQuality || '',
        muted: st.muted,
      });
    };
    report();
    const timer = window.setInterval(report, 2000);
    return () => window.clearInterval(timer);
  }, [ytEmbedUrl, dispatchBrowserActivity]);

  // 直达 B站视频链接也同步给聊天小框（官方嵌入真播）
  useEffect(() => {
    if (!biliEmbedUrl) return;
    const report = () => {
      dispatchBrowserActivity({
        kind: 'yt-video',
        platform: 'bilibili',
        videoId: '',
        title: '',
        thumb: '',
        playerState: biliLoadedId === biliEmbedUrl ? 1 : 3,
        currentTime: 0,
        duration: 0,
        quality: '',
        muted: false,
      });
    };
    report();
    const timer = window.setInterval(report, 2000);
    return () => window.clearInterval(timer);
  }, [biliEmbedUrl, biliLoadedId, dispatchBrowserActivity]);

  useEffect(() => {
    if (browserUrl && !ytEmbedUrl && !biliEmbedUrl && ytSearchQuery === null) {
      // loading 随 iframe 真实加载状态走：状态行据此显示「正在打开网页…」，加载完才切回
      dispatchBrowserActivity({ kind: 'page', url: browserUrl, loading: iframeLoading });
    }
    if (!browserUrl && !ytPlayingId) {
      dispatchBrowserActivity({ kind: 'none' });
    }
  }, [browserUrl, ytEmbedUrl, biliEmbedUrl, ytSearchQuery, ytPlayingId, iframeLoading, dispatchBrowserActivity]);

  // 关浏览器（browserUrl 清空）时一并清掉播放状态，免得 2 秒回报把聊天小框又顶回来
  useEffect(() => {
    if (!browserUrl && ytPlayingId) setYtPlayingId('');
  }, [browserUrl, ytPlayingId]);

  // 字幕模块加载确认（onApiChange）时间戳，供字幕开关回执核对
  const ytCaptionsApiReadyAtRef = useRef(0);

  // 接收播放器回传状态（进度/时长/画质/可用清晰度），供操控回执核对
  useEffect(() => {
    const onYtMessage = (ev: MessageEvent) => {
      if (typeof ev.data !== 'string') return;
      let payload: any = null;
      try {
        payload = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!payload) return;
      if (payload.event === 'onPlaybackQualityChange' && typeof payload.info === 'string') {
        ytPlayerStateRef.current.playbackQuality = payload.info;
        return;
      }
      if (payload.event === 'onApiChange') {
        ytCaptionsApiReadyAtRef.current = Date.now();
        return;
      }
      if (payload.event === 'onReady') {
        // 播放器真就绪了才下播放命令（此前 onLoad 后 600ms 盲发，慢网下命令被丢，
        // 播放器一直停在封面）。先静音播，播起来后由状态回报处自动开声。
        ytHeardRef.current = true;
        if (!ytUserPausedRef.current) {
          ytCommandRef.current?.('mute');
          ytCommandRef.current?.('playVideo');
        }
        return;
      }
      if (payload.event !== 'infoDelivery' && payload.event !== 'initialDelivery') return;
      ytHeardRef.current = true;
      const info = payload.info || {};
      const st = ytPlayerStateRef.current;
      if (typeof info.currentTime === 'number') st.currentTime = info.currentTime;
      if (typeof info.duration === 'number') st.duration = info.duration;
      if (typeof info.playbackQuality === 'string') st.playbackQuality = info.playbackQuality;
      if (Array.isArray(info.availableQualityLevels)) st.availableQualityLevels = info.availableQualityLevels;
      if (typeof info.muted === 'boolean') st.muted = info.muted;
      if (typeof info.volume === 'number') st.volume = info.volume;
      if (typeof info.playerState === 'number') {
        const wasPlaying = st.playerState === 1;
        st.playerState = info.playerState;
        // 零点击：视频一播起来就尝试开声（iOS 允许静音自动播，开声借点头像那一下手势）
        if (info.playerState === 1 && !wasPlaying && st.muted) {
          ytCommandRef.current?.('unMute');
          ytCommandRef.current?.('setVolume', [100]);
        }
      }
      // 新视频默认最高档起播（用户定版：最高是常态，不等他每次说）。
      // 换视频时档位状态已清空，这里拿到的一定是当前视频自己的回报；
      // 锁失败允许重试（最多 3 次），成功或已在最高档就不再动。
      if (
        st.playerState === 1 &&
        st.availableQualityLevels.length > 0 &&
        !ytQualityLockBusyRef.current
      ) {
        const embedM = ytEmbedUrlRef.current ? ytEmbedUrlRef.current.match(/\/embed\/([^?]+)/) : null;
        const vid = ytPlayingIdRef.current || (embedM ? embedM[1] : '');
        const top = ytTopQualityRef.current(st.availableQualityLevels);
        const attempts = ytAutoQualityAttemptsRef.current;
        if (vid && top && st.playbackQuality !== top && (attempts.vid !== vid || attempts.count < 3)) {
          ytAutoQualityAttemptsRef.current = { vid, count: attempts.vid === vid ? attempts.count + 1 : 1 };
          ytQualityLockBusyRef.current = true;
          void ytLockQualityRef
            .current?.(top)
            .then((r) => {
              // 真锁上了就别再重试；没锁上留着次数，下次回报再试
              if (r?.ok) ytAutoQualityAttemptsRef.current = { vid, count: 99 };
            })
            .catch(() => undefined)
            .finally(() => {
              ytQualityLockBusyRef.current = false;
            });
        }
      }
    };
    window.addEventListener('message', onYtMessage);
    return () => window.removeEventListener('message', onYtMessage);
  }, []);

  const YT_QUALITY_LABELS: Record<string, string> = {
    hd2160: '2160p',
    hd1440: '1440p',
    hd1080: '1080p',
    hd720: '720p',
    large: '480p',
    medium: '360p',
    small: '240p',
    tiny: '144p',
    auto: '自动',
  };

  // AI 操控入口：control_youtube / control_browser 工具经事件进来，执行后回执
  useEffect(() => {
    const ack = (requestId: string, ok: boolean, note: string) => {
      window.dispatchEvent(
        new CustomEvent('eo-control-ack', {
          detail: { requestId, ok, note, state: { ...ytPlayerStateRef.current } },
        })
      );
    };
    const onYtControl = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const requestId = String(d.requestId || '');
      const action = String(d.action || '');
      const hasPlayer = Boolean(ytActiveIframe());
      if (action === 'next') {
        if (ytVideos.length > 0 && ytPlayingId) {
          const idx = ytVideos.findIndex((v) => v.id === ytPlayingId);
          const next = ytVideos[idx + 1];
          if (next) {
            setYtPlayingId(next.id);
            ack(requestId, true, `已换到下一个：${next.title}`);
          } else {
            ack(requestId, false, '已经是列表里最后一个视频了，可以换个主题再搜');
          }
        } else {
          ack(requestId, false, '现在不是搜索播放模式，没有下一个可换');
        }
        return;
      }
      // B站官方播放器没有远程操控接口：换一个/关闭能真做（换条目/关小浏览器），
      // 暂停/倍速/跳转/画质/字幕没法远程下命令，如实回执，不许假装执行了。
      const biliActive = playingPlatformRef.current === 'bilibili' || Boolean(biliEmbedUrlRef.current);
      if (biliActive && action !== 'next') {
        if (action === 'fullscreen') {
          const el: any = ytPlayerBoxRef.current;
          try {
            if (el?.requestFullscreen) {
              void el.requestFullscreen();
              ack(requestId, true, '已请求全屏');
            } else if (el?.webkitRequestFullscreen) {
              el.webkitRequestFullscreen();
              ack(requestId, true, '已请求全屏');
            } else {
              ack(requestId, false, '这台设备不让程序直接全屏，点一下播放器右下角的全屏按钮就行');
            }
          } catch {
            ack(requestId, false, '全屏被系统拦住了，点一下播放器右下角的全屏按钮就行');
          }
          return;
        }
        ack(
          requestId,
          false,
          '现在播的是 B站视频，B站官方播放器不让我远程暂停/倍速/跳转，点一下画面就能停；要换一个或者关掉我能直接做'
        );
        return;
      }
      if (!hasPlayer) {
        ack(requestId, false, '小浏览器里还没打开视频，先让我找个视频播放');
        return;
      }
      if (action === 'play') {
        ytUserPausedRef.current = false;
        ack(requestId, ytCommand('playVideo'), '正在继续播放');
      } else if (action === 'pause') {
        ytUserPausedRef.current = true;
        ack(requestId, ytCommand('pauseVideo'), '已暂停');
      } else if (action === 'seek') {
        const sec = Math.max(0, Math.floor(Number(d.seconds) || 0));
        ack(requestId, ytCommand('seekTo', [sec, true]), `已跳到 ${sec} 秒`);
      } else if (action === 'seek_by') {
        const delta = Math.floor(Number(d.seconds) || 0);
        const target = Math.max(0, Math.floor(ytPlayerStateRef.current.currentTime + delta));
        ack(requestId, ytCommand('seekTo', [target, true]), `已${delta >= 0 ? '快进' : '退回'}到 ${target} 秒`);
      } else if (action === 'set_rate') {
        const rate = Number(d.rate) || 1;
        ack(requestId, ytCommand('setPlaybackRate', [rate]), `已设为 ${rate} 倍速`);
      } else if (action === 'set_quality') {
        // 画质锁定三段式（ytLockQuality）：锁范围→seek 重缓冲→带建议画质重载，
        // 每段等播放器回报实际画质核验。回执只报真实档位一句话，不许出现
        // 「已请求/已帮你请求/留意看看」这类说法。
        void (async () => {
          if (ytQualityLockBusyRef.current) {
            // 已有一次锁定在跑（比如新视频自动最高档），等它跑完再核验当前档位
            const busyDeadline = Date.now() + 30000;
            while (ytQualityLockBusyRef.current && Date.now() < busyDeadline) {
              await new Promise((r) => window.setTimeout(r, 300));
            }
          }
          const levels = ytPlayerStateRef.current.availableQualityLevels;
          const topLevel = ytTopQuality(levels);
          const wantMax = String(d.quality || 'auto') === 'max';
          let q = wantMax ? topLevel || 'hd2160' : String(d.quality || 'auto');
          if (q === 'auto') {
            ytQualityTargetRef.current = '';
            const sent = ytCommand('setPlaybackQuality', ['auto']);
            ack(requestId, sent, sent ? '已切回自动画质（播放器按网络自己选）' : '播放器没接住画质命令');
            return;
          }
          // 要的档这个视频没有（按排名比，不盲信列表顺序）：直接锁到它真实最高档再回报
          const rankOf = (x: string) => {
            const i = YT_QUALITY_RANK.indexOf(x);
            return i === -1 ? 99 : i;
          };
          const overMax = Boolean(topLevel) && rankOf(q) < rankOf(topLevel);
          if (overMax) q = topLevel;
          ytQualityLockBusyRef.current = true;
          let result: { ok: boolean; actual: string; max: string; sent: boolean };
          try {
            result = await ytLockQuality(q);
          } finally {
            ytQualityLockBusyRef.current = false;
          }
          if (!result.sent) {
            ack(requestId, false, '播放器没接住画质命令');
            return;
          }
          const actualLabel = YT_QUALITY_LABELS[result.actual] || result.actual || '未知';
          const maxLabel = YT_QUALITY_LABELS[result.max] || result.max || YT_QUALITY_LABELS[q] || q;
          if (result.ok && overMax) {
            ack(requestId, true, `这个视频最高只有 ${maxLabel}，现在就是 ${actualLabel}`);
          } else if (result.ok) {
            ack(
              requestId,
              true,
              q === result.max ? `现在是 ${actualLabel}，已经是这个视频的最高档` : `现在是 ${actualLabel}`
            );
          } else {
            // 如实说清机制，不许用「网络限制」一句话打发，也不许谎报已锁定：
            // 命令真下过、播放器按网速和画面大小定档、点开大画面能到的档更高。
            ack(
              requestId,
              false,
              `现在实际是 ${actualLabel}，这个视频最高是 ${maxLabel}。最高档的命令已经下过，YouTube 播放器按当前网速和画面大小自己定档，暂时没给到更高档；点开大画面能到的档位更高，网速上来它也会自动升上去`
            );
          }
        })();
      } else if (action === 'captions_on' || action === 'captions_off') {
        // 字幕开关：官方 captions 模块。开之前先查这个视频有没有字幕轨、有哪些语言，
        // 没有就如实说没有字幕，不让用户自己去播放器里点。
        void (async () => {
          if (action === 'captions_off') {
            const sentOff = ytCommand('unloadModule', ['captions']);
            ack(requestId, sentOff, sentOff ? '字幕已关掉' : '播放器没接住关字幕命令');
            return;
          }
          const embedId = ytEmbedUrl ? (ytEmbedUrl.match(/\/embed\/([^?]+)/) || [])[1] || '' : '';
          const videoId = ytPlayingId || embedId;
          const wantLang = String(d.language || '').trim().toLowerCase();
          let tracks: Array<{ languageCode: string; name: string; kind?: string }> = [];
          let trackLookupOk = false;
          if (videoId) {
            try {
              const res = await fetch(apiUrl(`/api/browser/youtube-captions?v=${encodeURIComponent(videoId)}`));
              const data = await res.json();
              if (data?.success && Array.isArray(data.tracks)) {
                tracks = data.tracks;
                trackLookupOk = true;
              }
            } catch {}
          }
          if (trackLookupOk && tracks.length === 0) {
            ack(requestId, false, '这个视频没有字幕轨，没法开字幕');
            return;
          }
          const pick =
            tracks.find((t) => wantLang && t.languageCode.toLowerCase().startsWith(wantLang)) ||
            tracks.find((t) => t.languageCode.toLowerCase().startsWith('zh')) ||
            tracks.find((t) => t.languageCode.toLowerCase().startsWith('en')) ||
            tracks.find((t) => t.kind !== 'asr') ||
            tracks[0];
          const langCode = pick?.languageCode || (wantLang || 'en');
          const langName = pick?.name || langCode;
          const readyBefore = ytCaptionsApiReadyAtRef.current;
          const sentLoad = ytCommand('loadModule', ['captions']);
          if (!sentLoad) {
            ack(requestId, false, '播放器没接住开字幕命令');
            return;
          }
          await new Promise((r) => window.setTimeout(r, 500));
          ytCommand('setOption', ['captions', 'track', { languageCode: langCode }]);
          const deadline = Date.now() + 3000;
          let confirmed = false;
          while (Date.now() < deadline) {
            if (ytCaptionsApiReadyAtRef.current > readyBefore) {
              confirmed = true;
              break;
            }
            await new Promise((r) => window.setTimeout(r, 250));
          }
          if (confirmed) {
            ack(requestId, true, `字幕已打开（${langName}）`);
          } else {
            ack(
              requestId,
              false,
              `已请求打开${langName}字幕，但播放器没回确认信号，没法保证字幕真显示了；如实告诉用户字幕可能没开成，不要说已经打开了。`
            );
          }
        })();
      } else if (action === 'fullscreen') {
        const el: any = ytPlayerBoxRef.current || ytActiveIframe();
        try {
          if (el?.requestFullscreen) {
            void el.requestFullscreen();
            ack(requestId, true, '已请求全屏');
          } else if (el?.webkitRequestFullscreen) {
            el.webkitRequestFullscreen();
            ack(requestId, true, '已请求全屏');
          } else {
            ack(requestId, false, '这台设备不让程序直接全屏，点一下播放器右下角的全屏按钮就行');
          }
        } catch {
          ack(requestId, false, '全屏被系统拦住了，点一下播放器右下角的全屏按钮就行');
        }
      } else {
        ack(requestId, false, `不支持的操控：${action}`);
      }
    };
    const onBrowserControl = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (String(d.action || '') === 'refresh') {
        setIframeReloadKey((k) => k + 1);
        ack(String(d.requestId || ''), true, '已刷新当前页面');
      }
    };
    window.addEventListener('eo-yt-control', onYtControl as EventListener);
    window.addEventListener('eo-browser-control', onBrowserControl as EventListener);
    return () => {
      window.removeEventListener('eo-yt-control', onYtControl as EventListener);
      window.removeEventListener('eo-browser-control', onBrowserControl as EventListener);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ytVideos, ytPlayingId, ytActiveIframe, ytCommand, ytEmbedUrl]);

  // 多平台视频搜索：明说平台按说的来；auto 由服务端按相关性在两边结果里选最对题的
  // （不再一律 B站优先）；shorts=刷短视频，短的排前面。条目全是官方嵌入，搜到就自动播第一个。
  const videoSearchIntentRef = useRef<VideoSearchIntent | null>(null);
  videoSearchIntentRef.current = videoSearchIntent;
  const runYtSearch = useCallback(async (query: string) => {
    const q = query.trim();
    if (!q) return;
    ytSearchedRef.current = q;
    setYtLoading(true);
    setYtError('');
    const intent = videoSearchIntentRef.current;
    const platform = intent?.platform || 'auto';
    const shorts = intent?.shorts ? '1' : '0';
    try {
      const res = await fetch(
        apiUrl(`/api/browser/video-search?q=${encodeURIComponent(q)}&platform=${platform}&shorts=${shorts}`)
      );
      const data = await res.json();
      if (ytSearchedRef.current !== q) return;
      if (data?.success && Array.isArray(data.videos) && data.videos.length > 0) {
        const vids = (data.videos as YtVideoItem[]).map((v) => ({
          ...v,
          platform: v.platform === 'bilibili' ? ('bilibili' as const) : ('youtube' as const),
        }));
        setYtVideos(vids);
        setYtPlayingId(vids[0].id);
      } else {
        setYtVideos([]);
        setYtError(data?.error || '没搜到，换个词试试');
      }
    } catch {
      if (ytSearchedRef.current === q) setYtError('搜索失败，稍后再试');
    } finally {
      if (ytSearchedRef.current === q) setYtLoading(false);
    }
  }, []);

  useEffect(() => {
    if (ytSearchQuery === null) return;
    if (ytSearchQuery) {
      setYtInput(ytSearchQuery);
      if (ytSearchedRef.current !== ytSearchQuery) void runYtSearch(ytSearchQuery);
    }
  }, [ytSearchQuery, runYtSearch]);

  // Mini Computer state
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [fileFilter, setFileFilter] = useState('');
  const [showNewFileInput, setShowNewFileInput] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [computerView, setComputerView] = useState<'edit' | 'preview' | 'run'>('edit');
  const [copiedFile, setCopiedFile] = useState(false);

  // Sandboxed JS runner state
  const [runnerSrcDoc, setRunnerSrcDoc] = useState<string>('');
  const [runnerLogs, setRunnerLogs] = useState<Array<{ level: string; text: string }>>([]);
  const [runnerActive, setRunnerActive] = useState(false);
  const activeRunIdRef = useRef<string>('');
  const runTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    setAddressInput(browserUrl || browserSearchQuery || '');
  }, [browserUrl, browserSearchQuery]);

  const profileKey = useMemo(() => getAiProfileKey(), []);

  const filesFetchInFlightRef = useRef(false);
  const fetchFilesList = useCallback(async () => {
    if (filesFetchInFlightRef.current) return;
    filesFetchInFlightRef.current = true;
    setFilesLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/ai/files?profileKey=${encodeURIComponent(profileKey)}`));
      const data = await res.json().catch(() => null);
      if (data?.success && Array.isArray(data.files)) {
        setFiles(data.files);
        onFilesCountChange?.(data.files.length);
      }
    } catch {
    } finally {
      filesFetchInFlightRef.current = false;
      setFilesLoading(false);
    }
  }, [onFilesCountChange, profileKey]);

  useEffect(() => {
    void fetchFilesList();
  }, [fetchFilesList, fileRefreshTick]);

  // Load selected file content
  useEffect(() => {
    if (!activeFileName) {
      setEditorContent('');
      setSavedContent('');
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    fetch(apiUrl(`/api/ai/files/${encodeURIComponent(activeFileName)}/content?profileKey=${encodeURIComponent(profileKey)}`))
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success && typeof data.content === 'string') {
          setEditorContent(data.content);
          setSavedContent(data.content);
          if (isPreviewableHtml(activeFileName)) {
            setComputerView('preview');
          } else if (isRunnableJs(activeFileName)) {
            setComputerView('edit');
          } else {
            setComputerView('edit');
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFileName, fileRefreshTick, profileKey]);

  // 代理页面与内置浏览器的双向通信：标题同步、站内点击链接同步地址栏、AI 读页、回主页
  const latestBrowserUrlRef = useRef(browserUrl);
  latestBrowserUrlRef.current = browserUrl;
  useEffect(() => {
    const onProxyMessage = (ev: MessageEvent) => {
      const payload = ev.data;
      if (!payload || typeof payload.type !== 'string') return;
      if (payload.type === 'one-ai-browser-read-request') {
        void summarizeRef.current();
      } else if (payload.type === 'one-ai-browser-home') {
        onBrowserHome();
      } else if (payload.type === 'one-ai-browser-cmd-result') {
        const rid = typeof payload.requestId === 'string' ? payload.requestId : '';
        const waiter = rid ? browserCmdWaitersRef.current.get(rid) : undefined;
        if (waiter) {
          browserCmdWaitersRef.current.delete(rid);
          waiter({
            ok: Boolean(payload.ok),
            note: typeof payload.note === 'string' ? payload.note : '',
            data: payload.data,
          });
        }
      } else if (payload.type === 'one-ai-browser-download' && typeof payload.url === 'string') {
        // 页内下载链接：经代理带登录态真下载，不让 iframe 跳空白
        if (/^https?:\/\//i.test(payload.url)) {
          const a = document.createElement('a');
          a.href = apiUrl(`/api/browser/page?url=${encodeURIComponent(payload.url)}`);
          a.download = typeof payload.filename === 'string' && payload.filename ? payload.filename : '';
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setBrowserNotice(isZh ? '已开始下载' : 'Download started');
          window.setTimeout(() => setBrowserNotice(''), 3000);
        }
      } else if (payload.type === 'one-ai-browser-ws') {
        // WebSocket 实时站点诚实提示：实时功能在小浏览器里用不了，其余内容照常
        setBrowserNotice(isZh ? '这个站点的实时功能（聊天/直播）在小浏览器里用不了，其余内容照常' : 'Realtime features of this site do not work in the mini browser');
        window.setTimeout(() => setBrowserNotice(''), 4500);
      } else if (payload.type === 'one-ai-browser-ready') {
        setIframeLoading(false);
        // 切回标签的滚动位置恢复：页面就绪后滚回记录位置（瞬间定位，不平滑）
        const pending = pendingScrollRestoreRef.current;
        if (pending && pending.tabId === activeBrowserTabId && pending.y > 0) {
          pendingScrollRestoreRef.current = null;
          window.setTimeout(() => void sendBrowserCmd('scroll', { to: 'y', y: pending.y, instant: true }), 250);
        }
      } else if (payload.type === 'one-ai-browser-meta') {
        const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 80) : '';
        const navUrl = typeof payload.url === 'string' && /^https?:\/\//i.test(payload.url) ? payload.url : '';
        const isReaderFallback = payload.mode === 'reader-fallback';
        if (typeof payload.scrollY === 'number' && Number.isFinite(payload.scrollY)) {
          tabScrollRef.current.set(activeBrowserTabId, Math.max(0, Math.floor(payload.scrollY)));
        }
        setIframeLoading(false);
        setShowBlankHint(false);
        setBrowserTabs((prev) =>
          prev.map((t) =>
            t.id === activeBrowserTabId
              ? {
                  ...t,
                  title: title || t.title || (navUrl ? shortHostLabel(navUrl) : ''),
                  readerFallback: isReaderFallback,
                }
              : t
          )
        );
        if (navUrl && navUrl !== latestBrowserUrlRef.current) {
          setAddressInput(navUrl);
        }
      } else if (payload.type === 'one-ai-browser-nav') {
        const navUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
        if (/^https?:\/\//i.test(navUrl) && navUrl !== latestBrowserUrlRef.current) {
          setAddressInput(navUrl);
          onNavigateBrowser(navUrl);
        }
      }
    };
    window.addEventListener('message', onProxyMessage);
    return () => window.removeEventListener('message', onProxyMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBrowserTabId]);

  // Listen for sandboxed JS execution output
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const payload = ev.data;
      if (!payload || payload.type !== 'one-ai-sandbox-result') return;
      if (payload.runId !== activeRunIdRef.current) return;
      if (runTimeoutRef.current) {
        window.clearTimeout(runTimeoutRef.current);
        runTimeoutRef.current = null;
      }
      setRunnerActive(false);
      setRunnerLogs(
        Array.isArray(payload.logs) && payload.logs.length > 0
          ? payload.logs
          : [{ level: 'log', text: isZh ? '运行完成（无控制台输出）' : 'Finished (no console output)' }]
      );
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (runTimeoutRef.current) window.clearTimeout(runTimeoutRef.current);
    };
  }, [isZh]);

  const handleSaveCurrentFile = async (overrideName?: string, overrideContent?: string) => {
    const targetName = (overrideName ?? activeFileName ?? '').trim();
    const targetContent = overrideContent ?? editorContent;
    if (!targetName) return;
    setSavingFile(true);
    try {
      const res = await fetch(apiUrl('/api/ai/files'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: targetName, content: targetContent, profileKey }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success && data.file?.name) {
        setSavedContent(targetContent);
        setSaveNotice(isZh ? '已保存' : 'Saved');
        setTimeout(() => setSaveNotice(''), 1800);
        void fetchFilesList();
        if (data.file.name !== activeFileName) {
          onSelectFile(data.file.name);
        }
      }
    } catch {
    } finally {
      setSavingFile(false);
    }
  };

  const handleCreateQuickFile = async (name: string, content: string, openView: 'edit' | 'preview' = 'edit') => {
    const clean = name.trim();
    if (!clean) return;
    setSavingFile(true);
    try {
      const res = await fetch(apiUrl('/api/ai/files'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean, content, profileKey }),
      });
      const data = await res.json().catch(() => null);
      if (data?.success && data.file?.name) {
        setShowNewFileInput(false);
        setNewFileName('');
        void fetchFilesList();
        onSelectFile(data.file.name);
        setEditorContent(content);
        setSavedContent(content);
        setComputerView(openView);
      }
    } catch {
    } finally {
      setSavingFile(false);
    }
  };

  const handleDeleteFile = async (name: string) => {
    try {
      const res = await fetch(
        apiUrl(`/api/ai/files/${encodeURIComponent(name)}?profileKey=${encodeURIComponent(profileKey)}`),
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => null);
      if (data?.success) {
        if (activeFileName === name) {
          onSelectFile(null);
          setEditorContent('');
          setSavedContent('');
        }
        void fetchFilesList();
      }
    } catch {}
  };

  const handleRunSandboxCode = () => {
    const code = editorContent.trim();
    if (!code) return;
    setComputerView('run');
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeRunIdRef.current = runId;
    setRunnerActive(true);
    setRunnerLogs([]);
    setRunnerSrcDoc(buildSandboxRunnerHtml(code, runId));
    if (runTimeoutRef.current) window.clearTimeout(runTimeoutRef.current);
    runTimeoutRef.current = window.setTimeout(() => {
      if (activeRunIdRef.current === runId) {
        setRunnerActive(false);
        setRunnerLogs([{ level: 'error', text: isZh ? '执行超时（已自动中止，限制 3 秒）' : 'Execution timed out (3s limit)' }]);
      }
    }, 3000);
  };

  const handleSummarizeCurrentPage = async () => {
    if (!browserUrl || readingPage) return;
    setReadingPage(true);
    // 内部提炼指令只许内部传递：用户气泡和进度行只显示人话 displayText，
    // 绝不把「深度提炼…正文摘录…」这类内部指令原文摆进聊天。
    const displayText = isZh ? `帮我读一下这个页面：${browserUrl}` : `Read this page for me: ${browserUrl}`;
    try {
      const res = await fetch(apiUrl('/api/browser/fetch-preview'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: browserUrl }),
      });
      const data = await res.json().catch(() => null);
      const rawContent = String(data?.content || data?.description || '');
      const unreadable =
        !data?.success ||
        data?.readable === false ||
        /^No extractable text/i.test(rawContent.trim()) ||
        rawContent.replace(/\s+/g, ' ').trim().length < 20;
      if (!unreadable) {
        const excerpt = rawContent.replace(/\s+/g, ' ').slice(0, 2600);
        const prompt = isZh
          ? `请帮我深度提炼这个网页的核心内容与可执行要点：\n标题：${data.title || browserUrl}\n网址：${browserUrl}\n正文摘录：${excerpt}`
          : `Summarize key insights and actionable takeaways from this webpage:\nTitle: ${data.title || browserUrl}\nURL: ${browserUrl}\nExcerpt: ${excerpt}`;
        onAskAi(prompt, 'deep', isZh ? `帮我读一下这个页面：${data.title || browserUrl}` : displayText);
      } else {
        // 读不到正文（如需要登录的面板页）：中文如实说明，不甩英文报错、不编造内容
        onAskAi(
          isZh
            ? `我打开的这个页面读不到正文（可能需要登录才能看）：${browserUrl}。请如实告诉我这个页面需要登录/读不到内容，不要编造页面里的内容。`
            : `This page could not be read (it may require login): ${browserUrl}. Honestly tell me it needs login / cannot be read, do not invent its contents.`,
          'research',
          displayText
        );
      }
    } catch {
      onAskAi(
        isZh
          ? `我打开的这个页面读不到正文（可能需要登录才能看）：${browserUrl}。请如实告诉我这个页面需要登录/读不到内容，不要编造页面里的内容。`
          : `This page could not be read (it may require login): ${browserUrl}. Honestly tell me it needs login / cannot be read, do not invent its contents.`,
        'research',
        displayText
      );
    } finally {
      setReadingPage(false);
    }
  };

  summarizeRef.current = handleSummarizeCurrentPage;

  useEffect(() => {
    if (blockedEmbed && browserUrl && autoReadRef.current !== browserUrl) {
      autoReadRef.current = browserUrl;
      void handleSummarizeCurrentPage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockedEmbed, browserUrl]);

  // 被挡站点：服务端读页内容直接在小浏览器里显示（正文/图片/可点链接），不空白、不跳窗
  useEffect(() => {
    if (!blockedEmbed || !browserUrl) return;
    if (readViewForRef.current === browserUrl) return;
    readViewForRef.current = browserUrl;
    const target = browserUrl;
    setReadViewLoading(true);
    setReadView(null);
    void (async () => {
      try {
        const res = await fetch(apiUrl('/api/browser/fetch-preview'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: target }),
        });
        const data = await res.json().catch(() => null);
        if (readViewForRef.current !== target) return;
        const content = String(data?.content || data?.description || '');
        const readable = Boolean(data?.success) && data?.readable !== false && content.replace(/\s+/g, ' ').trim().length >= 20;
        setReadView({
          url: target,
          title: String(data?.title || target),
          content,
          images: Array.isArray(data?.images) ? data.images.filter((x: unknown) => typeof x === 'string') : [],
          links: Array.isArray(data?.links) ? data.links.filter((x: unknown) => typeof x === 'string') : [],
          readable,
          reason: String(data?.error || ''),
        });
      } catch {
        if (readViewForRef.current === target) {
          setReadView({ url: target, title: target, content: '', images: [], links: [], readable: false, reason: '' });
        }
      } finally {
        if (readViewForRef.current === target) setReadViewLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockedEmbed, browserUrl]);

  const handleSaveResearchReport = async () => {
    if (!workPanel) return;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const md = [
      `# ${workPanel.query || (isZh ? '联网调研记录' : 'Web Research Notes')}`,
      '',
      `## ${isZh ? '执行过程' : 'Execution Steps'}`,
      ...workPanel.steps.map((s, i) => `${i + 1}. ${s}`),
      '',
      `## ${isZh ? '参考来源' : 'Sources'}`,
      ...workPanel.results.map((r, i) => `${i + 1}. [${r.title || r.url}](${r.url})`),
    ].join('\n');
    await handleCreateQuickFile(`research-${stamp}.md`, md, 'preview');
    onTabChange('computer');
  };

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.name.toLowerCase().includes(q));
  }, [files, fileFilter]);

  const isDirty = activeFileName !== null && editorContent !== savedContent;
  const activeFileEntry = files.find((f) => f.name === activeFileName) || null;
  const canBack = browserHistoryIdx > 0;
  const canForward = browserHistoryIdx >= 0 && browserHistoryIdx < browserHistory.length - 1;

  return (
    <aside className={`flex h-full min-h-0 flex-col text-[var(--color-one-text)] ${compact ? 'bg-black' : 'border-l border-[var(--color-one-border)] bg-[var(--color-one-surface)] backdrop-blur-xl'}`}>
      {/* Top Workspace Tabs */}
      <div className={`${compact ? 'hidden' : 'flex'} shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] px-3 py-2`}>
        <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          <button
            type="button"
            onClick={() => onTabChange('browser')}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'browser'
                ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>{isZh ? '小浏览器' : 'Browser'}</span>
          </button>

          <button
            type="button"
            onClick={() => onTabChange('computer')}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'computer'
                ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
            }`}
          >
            <Laptop className="h-3.5 w-3.5" />
            <span>{isZh ? '小电脑' : 'Computer'}</span>
            {files.length > 0 && (
              <span className="font-mono text-[11px] opacity-75 tabular-nums">({files.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onTabChange('tasks')}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'tasks'
                ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]'
            }`}
          >
            {workPanel && !workPanel.done ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />
            ) : (
              <ListChecks className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? '任务流' : 'Tasks'}</span>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleExpand}
            className="hidden h-7 w-7 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer lg:inline-flex"
            title={expanded ? (isZh ? '恢复分屏' : 'Split view') : (isZh ? '放大工作台' : 'Expand workspace')}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
            title={isZh ? '收起工作台' : 'Close workspace'}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* TAB 1: MINI BROWSER（小框模式强制显示浏览器视口） */}
      {(activeTab === 'browser' || compact) && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Multi-Tab Strip */}
          {!compact && (
            <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2 pt-1.5 pb-1 [scrollbar-width:none]">
              {browserTabs.map((tab) => {
                const isActive = tab.id === activeBrowserTabId;
                const tabTitle = tab.title || (tab.url ? shortHostLabel(tab.url) : isZh ? '新标签页' : 'New Tab');
                return (
                  <div
                    key={tab.id}
                    className={`group flex max-w-[170px] shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1 text-[11px] transition-colors ${
                      isActive
                        ? 'border-[var(--color-one-border)] bg-[var(--color-one-surface)] font-medium text-[var(--color-one-text)]'
                        : 'border-transparent bg-transparent text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSwitchBrowserTab(tab)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                      title={tab.url || tabTitle}
                    >
                      <span className="relative inline-flex h-3 w-3 shrink-0">
                        <Globe className="h-3 w-3 opacity-65" />
                        {faviconProxyUrl(tab.url) && (
                          <img
                            src={faviconProxyUrl(tab.url)}
                            alt=""
                            className="absolute inset-0 h-3 w-3 rounded-[2px] bg-white object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        )}
                      </span>
                      <span className="truncate">{tab.private ? `${isZh ? '无痕 · ' : 'Private · '}${tabTitle}` : tabTitle}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseBrowserTab(tab.id);
                      }}
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-black/10 opacity-60 hover:opacity-100 cursor-pointer"
                      title={isZh ? '关闭标签页' : 'Close tab'}
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleOpenNewBrowserTab}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '新建标签页' : 'New tab'}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleOpenPrivateTab}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '新建无痕标签页（不记历史、Cookie 独立）' : 'New private tab'}
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Flagship Precision Omnibox Toolbar */}
          <div className={`${compact ? 'hidden' : 'flex'} relative shrink-0 items-center gap-1 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2 py-1.5`}>
            <button
              type="button"
              onClick={onBrowserBack}
              disabled={!canBack}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] disabled:opacity-30 cursor-pointer"
              title={isZh ? '后退' : 'Back'}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onBrowserForward}
              disabled={!canForward}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] disabled:opacity-30 cursor-pointer"
              title={isZh ? '前进' : 'Forward'}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => (browserUrl ? setIframeReloadKey((k) => k + 1) : onBrowserHome())}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={isZh ? '刷新' : 'Reload'}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${iframeLoading ? 'animate-spin text-[var(--color-one-accent)]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onBrowserHome}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={isZh ? '浏览器主页' : 'Browser home'}
            >
              <Home className="h-3.5 w-3.5" />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (addressInput.trim()) onNavigateBrowser(addressInput.trim());
              }}
              className="relative flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2.5 py-1 focus-within:border-[var(--color-one-accent)] focus-within:bg-[var(--color-one-surface)]"
            >
              {browserUrl && /^https:\/\//i.test(browserUrl) ? (
                <Lock className="h-3 w-3 shrink-0 text-emerald-600" />
              ) : (
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--color-one-text-dim)]" />
              )}
              <input
                type="text"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                onFocus={(e) => {
                  e.currentTarget.select();
                  setAddrFocused(true);
                }}
                onBlur={() => window.setTimeout(() => setAddrFocused(false), 120)}
                placeholder={isZh ? '输入任意网址、搜网页或搜视频…' : 'Enter any URL or search…'}
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none"
              />
              {/* 地址栏建议：历史 + 书签里匹配的条目，点选直达（学 Chrome 全能框） */}
              {addrFocused && addressInput.trim() && (() => {
                const q = addressInput.trim().toLowerCase();
                const seen = new Set<string>();
                const items: { url: string; title: string }[] = [];
                for (const b of bookmarks) {
                  if ((b.url.toLowerCase().includes(q) || b.title.toLowerCase().includes(q)) && !seen.has(b.url)) {
                    seen.add(b.url);
                    items.push(b);
                  }
                }
                for (const h of browserHistory || []) {
                  if (typeof h === 'string' && h.toLowerCase().includes(q) && !seen.has(h)) {
                    seen.add(h);
                    items.push({ url: h, title: shortHostLabel(h) });
                  }
                }
                const top = items.slice(0, 6);
                if (!top.length) return null;
                return (
                  <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] shadow-lg">
                    {top.map((it) => (
                      <button
                        key={it.url}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setAddressInput(it.url);
                          setAddrFocused(false);
                          onNavigateBrowser(it.url);
                        }}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                      >
                        <Globe className="h-3 w-3 shrink-0 opacity-60" />
                        <span className="min-w-0 flex-1 truncate">{it.title}</span>
                        <span className="max-w-[45%] truncate text-[10px] text-[var(--color-one-text-dim)]">{it.url}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}
              {addressInput && (
                <button
                  type="button"
                  onClick={() => setAddressInput('')}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)] cursor-pointer"
                  title={isZh ? '清空' : 'Clear'}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              {browserUrl && (
                <button
                  type="button"
                  onClick={toggleBookmarkCurrent}
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded cursor-pointer ${
                    isCurrentBookmarked ? 'text-[var(--i2-warning)]' : 'text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isCurrentBookmarked ? (isZh ? '取消收藏' : 'Remove bookmark') : (isZh ? '收藏此页' : 'Bookmark page')}
                >
                  <Star className={`h-3.5 w-3.5 ${isCurrentBookmarked ? 'fill-current' : ''}`} />
                </button>
              )}
              {browserUrl && (
                <button
                  type="button"
                  onClick={toggleLaterCurrent}
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded cursor-pointer ${
                    isCurrentLater ? 'text-slate-500' : 'text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isCurrentLater ? (isZh ? '从稍后读移除' : 'Remove from Read Later') : (isZh ? '稍后读' : 'Read Later')}
                >
                  <Clock className="h-3.5 w-3.5" />
                </button>
              )}
            </form>

            <button
              type="button"
              onClick={() => {
                if (!showHomeworkDrawer && browserUrl && /^https?:\/\//i.test(browserUrl)) setHwUrl(browserUrl);
                setShowHomeworkDrawer((v) => !v);
              }}
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                showHomeworkDrawer
                  ? 'bg-emerald-600 text-white'
                  : 'border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-text)] hover:border-emerald-500/50 hover:text-emerald-700'
              }`}
              title={isZh ? '作业检查、建档与提交' : 'Homework inspect & submit helper'}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              <span>{isZh ? '交作业' : 'Homework'}</span>
            </button>

            {browserUrl && (
              <a
                href={browserUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)]"
                title={isZh ? '在系统浏览器新标签打开' : 'Open externally'}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            {/* Slim top loading bar */}
            {iframeLoading && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-transparent">
                <div className="h-full w-2/5 animate-pulse bg-[var(--color-one-accent)]" />
              </div>
            )}
          </div>

          {/* Secondary Power Strip for Active Webpages: Live/Reader, Desktop/Mobile, Zoom, AI Read, AI Translate, Copy */}
          {!compact && browserUrl && !ytEmbedUrl && !biliEmbedUrl && ytSearchQuery === null && (
            <div className="flex shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 px-2.5 py-1 text-[11px] [scrollbar-width:none]">
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateActiveTab({ viewMode: activeBrowserTab?.viewMode === 'reader' ? 'live' : 'reader' })}
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
                    activeBrowserTab?.viewMode === 'reader'
                      ? 'bg-[var(--color-one-accent)] text-white'
                      : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isZh ? '切换原网页 / 杂志级纯净阅读模式' : 'Toggle Live / Reader view'}
                >
                  <BookOpen className="h-3 w-3" />
                  <span>{activeBrowserTab?.viewMode === 'reader' ? (isZh ? '阅读中' : 'Reader') : (isZh ? '阅读模式' : 'Reader')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateActiveTab({ uaMode: activeBrowserTab?.uaMode === 'mobile' ? 'desktop' : 'mobile', uaPinned: true })}
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
                    activeBrowserTab?.uaMode === 'mobile'
                      ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                      : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isZh ? '切换桌面版 / 手机版站点视图（部分网站手机版打开更流畅）' : 'Switch Desktop / Mobile UA'}
                >
                  {activeBrowserTab?.uaMode === 'mobile' ? <Smartphone className="h-3 w-3" /> : <Monitor className="h-3 w-3" />}
                  <span>{activeBrowserTab?.uaMode === 'mobile' ? (isZh ? '手机版' : 'Mobile') : (isZh ? '桌面版' : 'Desktop')}</span>
                </button>
                <div className="mx-0.5 flex items-center rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface)]">
                  <button
                    type="button"
                    onClick={() => updateActiveTab({ zoom: Math.max(0.5, Number(((activeBrowserTab?.zoom || 1) - 0.1).toFixed(2))) })}
                    className="inline-flex h-5 w-5 items-center justify-center text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
                    title={isZh ? '缩小（最低 50%）' : 'Zoom out (min 50%)'}
                  >
                    <ZoomOut className="h-3 w-3" />
                  </button>
                  <span className="px-1 font-mono text-[10px] tabular-nums text-[var(--color-one-text-muted)]">
                    {Math.round((activeBrowserTab?.zoom || 1) * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => updateActiveTab({ zoom: Math.min(2, Number(((activeBrowserTab?.zoom || 1) + 0.1).toFixed(2))) })}
                    className="inline-flex h-5 w-5 items-center justify-center text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
                    title={isZh ? '放大（最高 200%）' : 'Zoom in (max 200%)'}
                  >
                    <ZoomIn className="h-3 w-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSavePageToLibrary()}
                  disabled={savingToLibrary}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium text-[var(--color-one-text-muted)] transition-colors hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] disabled:opacity-50 cursor-pointer"
                  title={isZh ? '把本页正文存到图书馆，之后可检索提问' : 'Save this page to Library'}
                >
                  {savingToLibrary ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                  <span>{isZh ? '存到图书馆' : 'Save to Library'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (findOpen) {
                      setFindOpen(false);
                      void sendBrowserCmd('clearFind');
                    } else {
                      setFindOpen(true);
                    }
                  }}
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
                    findOpen
                      ? 'bg-[var(--color-one-accent)] text-white'
                      : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isZh ? '在当前页面内查找文字' : 'Find in page'}
                >
                  <Search className="h-3 w-3" />
                  <span>{isZh ? '页内查找' : 'Find'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const on = !activeBrowserTab?.dark;
                    updateActiveTab({ dark: on });
                    void sendBrowserCmd('dark', { on });
                  }}
                  className={`inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium transition-colors cursor-pointer ${
                    activeBrowserTab?.dark
                      ? 'bg-[var(--color-one-accent)] text-white'
                      : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]'
                  }`}
                  title={isZh ? '网页夜间模式（整页变深色，护眼）' : 'Dark mode for this page'}
                >
                  <Moon className="h-3 w-3" />
                  <span>{isZh ? '夜间' : 'Dark'}</span>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleSummarizeCurrentPage()}
                  disabled={readingPage}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-[var(--color-one-accent-soft)] px-2 font-medium text-[var(--color-one-accent)] hover:brightness-105 cursor-pointer"
                  title={isZh ? '让 AI 读取并总结当前网页' : 'AI summarize page'}
                >
                  {readingPage ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  <span>{isZh ? '读这页' : 'Read'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleTranslateCurrentPage}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
                  title={isZh ? '翻译当前网页' : 'AI translate page'}
                >
                  <Languages className="h-3 w-3" />
                  <span>{isZh ? '翻译' : 'Translate'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      void navigator.clipboard.writeText(browserUrl);
                      setCopiedBrowserUrl(true);
                      setTimeout(() => setCopiedBrowserUrl(false), 1600);
                    } catch {}
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
                  title={isZh ? '复制当前网址' : 'Copy URL'}
                >
                  {copiedBrowserUrl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                </button>
              </div>
            </div>
          )}

          {/* Find-in-page bar（页内查找：命中高亮 + 上下跳转，计数真实回执） */}
          {!compact && findOpen && browserUrl && !ytEmbedUrl && !biliEmbedUrl && (
            <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--color-one-text-dim)]" />
              <input
                type="text"
                value={findText}
                autoFocus
                onChange={(e) => setFindText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void (async () => {
                      const r = await sendBrowserCmd('find', { text: findText });
                      const data = (r.data || {}) as { count?: number; index?: number };
                      setFindCount(Number(data.count || 0));
                      setFindIdx(Number(data.index || 0));
                    })();
                  }
                }}
                placeholder={isZh ? '在页面里找…' : 'Find in page…'}
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none"
              />
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--color-one-text-muted)]">
                {findCount > 0 ? `${findIdx}/${findCount}` : findText ? '0' : ''}
              </span>
              <button
                type="button"
                onClick={() =>
                  void (async () => {
                    const r = await sendBrowserCmd('findPrev');
                    const data = (r.data || {}) as { count?: number; index?: number };
                    setFindCount(Number(data.count || 0));
                    setFindIdx(Number(data.index || 0));
                  })()
                }
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '上一个' : 'Previous'}
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  void (async () => {
                    const r = await sendBrowserCmd('findNext');
                    const data = (r.data || {}) as { count?: number; index?: number };
                    setFindCount(Number(data.count || 0));
                    setFindIdx(Number(data.index || 0));
                  })()
                }
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '下一个' : 'Next'}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFindOpen(false);
                  void sendBrowserCmd('clearFind');
                }}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] hover:text-[var(--color-one-text)] cursor-pointer"
                title={isZh ? '关闭查找' : 'Close find'}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Built-in Homework Submitter Drawer */}
          {!compact && showHomeworkDrawer && (
            <div className="shrink-0 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-3 text-xs">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--color-one-text)]">
                  <GraduationCap className="h-4 w-4 text-emerald-600" />
                  <span>{isZh ? '作业提交（先确认后提交）' : 'AI Homework Submitter'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHomeworkDrawer(false)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={hwUrl}
                  onChange={(e) => setHwUrl(e.target.value)}
                  placeholder={isZh ? '作业提交网页地址（留空则先存草稿）' : 'Homework portal URL (optional)'}
                  className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2.5 text-xs outline-none focus:border-emerald-500 sm:col-span-2"
                />
                <input
                  type="text"
                  value={hwTitle}
                  onChange={(e) => setHwTitle(e.target.value)}
                  placeholder={isZh ? '作业标题（如：第3次物理作业）' : 'Assignment title'}
                  className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2.5 text-xs outline-none focus:border-emerald-500"
                />
                <select
                  value={hwFile}
                  onChange={(e) => setHwFile(e.target.value)}
                  className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2 text-xs outline-none focus:border-emerald-500"
                >
                  <option value="">{isZh ? '附加小电脑文件（可选）' : 'Attach workspace file (optional)'}</option>
                  {files.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name} ({formatBytes(f.size)})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={hwStudentName}
                  onChange={(e) => setHwStudentName(e.target.value)}
                  placeholder={isZh ? '姓名（可选）' : 'Student name (optional)'}
                  className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2.5 text-xs outline-none focus:border-emerald-500"
                />
                <input
                  type="text"
                  value={hwStudentId}
                  onChange={(e) => setHwStudentId(e.target.value)}
                  placeholder={isZh ? '学号（可选）' : 'Student ID (optional)'}
                  className="h-8 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-2.5 text-xs outline-none focus:border-emerald-500"
                />
                <textarea
                  value={hwContent}
                  onChange={(e) => setHwContent(e.target.value)}
                  rows={3}
                  placeholder={isZh ? '输入作业正文 / 答案内容（会自动同步保存一份到小电脑工作区）…' : 'Paste or write homework answer…'}
                  className="rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-bg)] p-2 text-xs outline-none focus:border-emerald-500 sm:col-span-2"
                />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--color-one-text-muted)]">
                  {isZh ? '自动保留表单安全字段、支持附件上传，真实外部提交前会弹确认卡。' : 'Preserves CSRF tokens & asks confirmation before submit.'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!hwUrl.trim() && !browserUrl}
                    onClick={() => handleRunHomeworkHelper('inspect')}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 text-[11px] font-medium text-[var(--color-one-text)] hover:bg-[var(--color-one-surface-soft)] disabled:opacity-40 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{isZh ? '检查网页表单' : 'Inspect Form'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!hwContent.trim() && !hwFile}
                    onClick={() => handleRunHomeworkHelper('submit')}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{hwUrl.trim() ? (isZh ? '保存并提交作业' : 'Save & Submit') : (isZh ? '保存到小电脑' : 'Save Draft')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Live AI browsing progress bar */}
          {!compact && workPanel && !workPanel.done && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] bg-slate-500/10 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300">
              <div className="flex min-w-0 items-center gap-2">
                <WorkingDots className="shrink-0" />
                <span className="truncate">{workPanel.steps[workPanel.steps.length - 1] || workPanel.query}</span>
              </div>
              <button
                type="button"
                onClick={() => onTabChange('tasks')}
                className="shrink-0 text-[11px] font-medium underline cursor-pointer"
              >
                {isZh ? '看详情' : 'Details'}
              </button>
            </div>
          )}

          {/* Browser Viewport */}
          <div className={`relative min-h-0 flex-1 ${compact ? 'overflow-hidden bg-black' : 'overflow-y-auto bg-[var(--color-one-bg)]'}`}>
            {browserUrl ? (
              ytEmbedUrl ? (
                <>
                  <div className={compact ? 'flex h-full w-full items-center justify-center bg-black' : 'contents'} ref={embedFit.ref}>
                    <div className={compact ? 'relative shrink-0' : 'contents'} style={compact ? fitStyle(embedFit.size) : undefined}>
                      <iframe
                        key={`${ytEmbedUrl}_${iframeReloadKey}`}
                        ref={ytEmbedIframeRef}
                        title={browserUrl}
                        src={ytEmbedUrl}
                        className="h-full w-full bg-black"
                        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                        allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                        allowFullScreen
                        onLoad={() => {
                          setIframeLoading(false);
                          ytHandshake(ytEmbedIframeRef.current);
                          // 先静音播（有声自动播会被系统拦）；播起来后状态回报处自动开声。
                          // 这一脚没接住还有自动播看门狗周期性补发，不会停在封面。
                          window.setTimeout(() => {
                            ytCommand('mute');
                            ytCommand('playVideo');
                          }, 600);
                        }}
                      />
                    </div>
                  </div>
                  {iframeLoading && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-[var(--i2-glass-bg-strong)] px-3 py-2 text-xs text-[var(--i2-text)] backdrop-blur-md">
                      <WorkingDots className="text-[var(--i2-brand)]" />
                      <span className="truncate">{isZh ? '正在打开视频…' : 'Opening video…'}</span>
                    </div>
                  )}
                </>
              ) : biliEmbedUrl ? (
                <>
                  <div className={compact ? 'flex h-full w-full items-center justify-center bg-black' : 'contents'} ref={biliFit.ref}>
                    <div className={compact ? 'relative shrink-0' : 'contents'} style={compact ? fitStyle(biliFit.size) : undefined}>
                      <iframe
                        key={`${biliEmbedUrl}_${iframeReloadKey}`}
                        title={browserUrl}
                        src={biliEmbedUrl}
                        className="h-full w-full bg-black"
                        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                        allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                        allowFullScreen
                        onLoad={() => {
                          setIframeLoading(false);
                          setBiliLoadedId(biliEmbedUrl);
                        }}
                      />
                    </div>
                  </div>
                  {iframeLoading && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-[var(--i2-glass-bg-strong)] px-3 py-2 text-xs text-[var(--i2-text)] backdrop-blur-md">
                      <WorkingDots className="text-[var(--i2-brand)]" />
                      <span className="truncate">{isZh ? '正在打开视频…' : 'Opening video…'}</span>
                    </div>
                  )}
                </>
              ) : ytSearchQuery !== null ? (
                <div className="flex h-full flex-col">
                  <div className={`${compact ? 'hidden' : 'flex'} items-center gap-2 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3 py-2.5`}>
                    <span className="shrink-0 rounded-md bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{videoSearchIntent?.platform === 'bilibili' ? 'B站' : videoSearchIntent?.shorts ? (isZh ? '短视频' : 'Shorts') : isZh ? '视频' : 'Video'}</span>
                    <input
                      value={ytInput}
                      onChange={(e) => setYtInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void runYtSearch(ytInput);
                      }}
                      placeholder={isZh ? '搜视频，点开直接在这里播…' : 'Search videos…'}
                      className="min-w-0 flex-1 rounded-full border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-3 py-1.5 text-base text-[var(--color-one-text)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void runYtSearch(ytInput)}
                      disabled={ytLoading || !ytInput.trim()}
                      className="shrink-0 rounded-full bg-red-600 px-3.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-red-500 disabled:opacity-40 cursor-pointer"
                    >
                      {isZh ? '搜索' : 'Search'}
                    </button>
                  </div>
                  {ytPlayingId && !ytLoading && (
                    <div
                      className={compact ? 'flex h-full w-full items-center justify-center bg-black' : 'shrink-0 bg-black'}
                      ref={(el) => {
                        ytPlayerBoxRef.current = el;
                        ytFit.ref(el);
                      }}
                    >
                      <div className={compact ? 'relative shrink-0' : 'contents'} style={compact ? fitStyle(ytFit.size) : undefined}>
                      {playingPlatform === 'bilibili' ? (
                        <iframe
                          key={ytPlayingId}
                          title={playingItem?.title || 'Bilibili'}
                          src={playingItem?.embedUrl || ''}
                          className={
                            compact
                              ? 'h-full w-full bg-black'
                              : playingVertical
                                ? 'mx-auto aspect-[9/16] h-[min(70vh,640px)] w-auto max-w-full bg-black'
                                : 'aspect-video w-full bg-black'
                          }
                          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                          allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                          allowFullScreen
                          onLoad={() => setBiliLoadedId(ytPlayingId)}
                        />
                      ) : (
                        <iframe
                          key={ytPlayingId}
                          ref={ytSearchIframeRef}
                          title={ytVideos.find((v) => v.id === ytPlayingId)?.title || 'YouTube'}
                          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytPlayingId)}?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1`}
                          className={
                            compact
                              ? 'h-full w-full bg-black'
                              : playingVertical
                                ? 'mx-auto aspect-[9/16] h-[min(70vh,640px)] w-auto max-w-full bg-black'
                                : 'aspect-video w-full bg-black'
                          }
                          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                          allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                          allowFullScreen
                          onLoad={() => {
                            ytHandshake(ytSearchIframeRef.current);
                            // 先静音播（有声自动播会被系统拦），播起来后状态回报处自动开声；
                            // 这一脚没接住还有自动播看门狗周期性补发，不会停在封面。
                            // 真播没播由播放器状态回报，聊天小框按真实状态显示，不谎报已播放。
                            window.setTimeout(() => {
                              ytCommand('mute');
                              ytCommand('playVideo');
                            }, 600);
                          }}
                        />
                      )}
                      </div>
                      <div className={`${compact ? 'hidden' : 'flex'} items-center gap-2 bg-[var(--color-one-surface)] px-3 py-1.5 text-[11px] text-[var(--color-one-text-muted)]`}>
                        <Play className="h-3 w-3 shrink-0 text-red-500" />
                        <span className="truncate">
                          {isZh ? '正在播放：' : 'Now playing: '}
                          {ytVideos.find((v) => v.id === ytPlayingId)?.title || ''}
                        </span>
                      </div>
                    </div>
                  )}
                  {compact && !ytPlayingId && (
                    <div className="flex min-h-0 flex-1 items-center justify-center gap-2 bg-black p-4 text-xs text-white/80">
                      <WorkingDots className="text-red-500" />
                      <span>{ytLoading ? (isZh ? '正在找视频，找到了马上播…' : 'Finding a video…') : (isZh ? '正在打开视频…' : 'Opening video…')}</span>
                    </div>
                  )}
                  <div className={`${compact ? 'hidden' : ''} min-h-0 flex-1 overflow-y-auto p-3`}>
                    {ytLoading ? (
                      <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--color-one-text-muted)]">
                        <WorkingDots className="text-red-500" />
                        <span>{isZh ? '正在找视频，找到了马上播…' : 'Finding a video…'}</span>
                      </div>
                    ) : ytVideos.length > 0 ? (
                      <div className="grid grid-cols-2 gap-3">
                        {ytVideos.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setYtPlayingId(v.id)}
                            className={`group text-left cursor-pointer ${v.id === ytPlayingId ? 'opacity-60' : ''}`}
                          >
                            <span className="relative block overflow-hidden rounded-xl bg-black">
                              <img src={v.thumb} alt="" className="aspect-video w-full object-cover transition group-hover:scale-105" loading="lazy" />
                              <span className={`absolute left-1 top-1 rounded px-1 py-px text-[10px] font-bold text-white ${v.platform === 'bilibili' ? 'bg-slate-500' : 'bg-red-600'}`}>
                                {v.platform === 'bilibili' ? 'B站' : 'YouTube'}
                              </span>
                              {v.duration && (
                                <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 py-px text-[10px] font-medium text-white">{v.duration}</span>
                              )}
                            </span>
                            <span className="mt-1.5 line-clamp-2 block text-[12px] font-medium leading-snug text-[var(--color-one-text)]">{v.title}</span>
                            {v.channel && <span className="block truncate text-[11px] text-[var(--color-one-text-muted)]">{v.channel}</span>}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="py-10 text-center text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                        {ytError || (isZh ? '输入想看的，点搜索，视频直接在这里播放，不用跳出去。' : 'Search and watch right here.')}
                      </div>
                    )}
                  </div>
                </div>
              ) : blockedEmbed ? (
                <div className="flex h-full min-h-0 flex-col">
                  <div className={`${compact ? 'hidden' : 'flex'} shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] px-3 py-2`}>
                    <span className="min-w-0 truncate text-[12px] text-[var(--color-one-text-muted)]">
                      {isZh ? '这个网站不让直接嵌进来，已用读页方式在这里打开' : 'Shown via reader mode'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSummarizeCurrentPage()}
                        disabled={readingPage}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--color-one-accent)] px-3 py-1.5 text-[11.5px] font-semibold text-white cursor-pointer"
                      >
                        {readingPage ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                        {isZh ? '让 AI 提炼要点' : 'AI summary'}
                      </button>
                      <button
                        type="button"
                        onClick={onBrowserHome}
                        className="rounded-full px-2.5 py-1.5 text-[11.5px] text-[var(--color-one-text-muted)] cursor-pointer"
                      >
                        {isZh ? '返回主页' : 'Home'}
                      </button>
                    </span>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-4">
                    {readViewLoading ? (
                      <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--color-one-text-muted)]">
                        <WorkingDots className="text-[var(--color-one-accent)]" />
                        <span>{isZh ? '正在把这个页面读进来…' : 'Reading this page…'}</span>
                      </div>
                    ) : readView && readView.url === browserUrl && readView.readable ? (
                      <article className="mx-auto max-w-[640px]">
                        <h3 className="mb-1 text-[16px] font-bold leading-snug text-[var(--color-one-text)]">{readView.title}</h3>
                        <div className="mb-3 truncate text-[11px] text-[var(--color-one-text-muted)]">{browserUrl}</div>
                        {readView.images.slice(0, 3).map((img) => (
                          <img
                            key={img}
                            src={apiUrl(`/api/browser/page?url=${encodeURIComponent(img)}`)}
                            alt=""
                            className="mb-3 w-full rounded-xl"
                            loading="lazy"
                          />
                        ))}
                        {readView.content.split(/\n\n+/).map((para, i) => (
                          <p key={i} className="mb-3 text-[13.5px] leading-[1.8] text-[var(--color-one-text)]">
                            {para}
                          </p>
                        ))}
                        {readView.links.length > 0 && (
                          <div className="mt-4 border-t border-[var(--color-one-border)] pt-3">
                            <div className="mb-2 text-[12px] font-semibold text-[var(--color-one-text)]">{isZh ? '页面里的链接（点开继续在小浏览器里看）' : 'Links on this page'}</div>
                            <div className="space-y-1.5">
                              {readView.links.slice(0, 12).map((link) => (
                                <button
                                  key={link}
                                  type="button"
                                  onClick={() => onNavigateBrowser(link)}
                                  className="block w-full truncate text-left text-[12px] text-[var(--color-one-accent)] hover:underline cursor-pointer"
                                >
                                  {link}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </article>
                    ) : (
                      <div className="mx-auto max-w-[420px] py-8 text-center">
                        <Globe className="mx-auto mb-3 h-8 w-8 text-[var(--color-one-text-dim)]" />
                        <div className="text-[13px] leading-relaxed text-[var(--color-one-text)]">
                          {readView?.reason ||
                            (isZh
                              ? '这个页面读不到正文（可能需要登录才能看，或对方挡住了自动访问）。'
                              : 'This page could not be read (it may require login).')}
                        </div>
                        <div className="mt-2 truncate text-[11px] text-[var(--color-one-text-muted)]">{browserUrl}</div>
                        <div className="mt-3 text-[11px] leading-relaxed text-[var(--color-one-text-muted)]">
                          {isZh ? '想看视频的话，把视频链接发给 AI，它能在小浏览器里直接播放。' : 'Send a video link and it will play here directly.'}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
              <>
                <div className="h-full w-full overflow-hidden bg-white">
                  <iframe
                    ref={webIframeRef}
                    key={`${browserUrl}_${activeBrowserTab?.uaMode || 'desktop'}_${activeBrowserTab?.viewMode || 'live'}_${iframeReloadKey}`}
                    title={browserUrl}
                    src={apiUrl(
                      `/api/browser/page?url=${encodeURIComponent(browserUrl)}${activeBrowserTab?.uaPinned || activeBrowserTab?.uaMode === 'mobile' ? `&ua=${activeBrowserTab?.uaMode || 'desktop'}` : ''}${activeBrowserTab?.viewMode === 'reader' ? '&mode=reader' : ''}${activeBrowserTab?.private && activeBrowserTab?.privId ? `&priv=${encodeURIComponent(activeBrowserTab.privId)}` : ''}`
                    )}
                    className="h-full w-full bg-white"
                    style={
                      activeBrowserTab && activeBrowserTab.zoom !== 1
                        ? {
                            width: `${100 / activeBrowserTab.zoom}%`,
                            height: `${100 / activeBrowserTab.zoom}%`,
                            transform: `scale(${activeBrowserTab.zoom})`,
                            transformOrigin: '0 0',
                          }
                        : undefined
                    }
                    sandbox="allow-scripts allow-forms allow-popups allow-presentation"
                    onLoad={() => {
                      setIframeLoading(false);
                      window.clearTimeout(blankHintTimerRef.current);
                      blankHintTimerRef.current = window.setTimeout(() => setShowBlankHint(true), 8000);
                      // 夜间模式跨页保持：新页加载完自动重新套用
                      if (activeBrowserTab?.dark) {
                        window.setTimeout(() => void sendBrowserCmd('dark', { on: true }), 350);
                      }
                    }}
                  />
                </div>
                {/* 移动手势感应条：左边缘右滑后退 / 右边缘左滑前进 / 顶部下拉刷新 */}
                <div
                  className="absolute inset-y-0 left-0 z-10 w-5 touch-none"
                  onTouchStart={onGestureTouchStart('left')}
                  onTouchEnd={onGestureTouchEnd}
                />
                <div
                  className="absolute inset-y-0 right-0 z-10 w-5 touch-none"
                  onTouchStart={onGestureTouchStart('right')}
                  onTouchEnd={onGestureTouchEnd}
                />
                <div
                  className="absolute inset-x-5 top-0 z-10 h-5 touch-none"
                  onTouchStart={onGestureTouchStart('top')}
                  onTouchEnd={onGestureTouchEnd}
                />
                {iframeLoading && (
                  <>
                    {/* 骨架屏：页面正文到达前先出框架（标题条+正文行），体感更快；正文一到立刻消失 */}
                    <div className="pointer-events-none absolute inset-0 z-[5] bg-[var(--color-one-surface)] px-5 pt-14" aria-hidden="true">
                      <div className="mx-auto max-w-[640px] animate-pulse">
                        <div className="h-3 w-24 rounded bg-[var(--color-one-surface-soft)]" />
                        <div className="mt-3 h-6 w-4/5 rounded bg-[var(--color-one-surface-soft)]" />
                        <div className="mt-2 h-6 w-3/5 rounded bg-[var(--color-one-surface-soft)]" />
                        <div className="mt-5 h-36 w-full rounded-xl bg-[var(--color-one-surface-soft)]" />
                        <div className="mt-5 space-y-2.5">
                          <div className="h-3.5 w-full rounded bg-[var(--color-one-surface-soft)]" />
                          <div className="h-3.5 w-11/12 rounded bg-[var(--color-one-surface-soft)]" />
                          <div className="h-3.5 w-full rounded bg-[var(--color-one-surface-soft)]" />
                          <div className="h-3.5 w-4/5 rounded bg-[var(--color-one-surface-soft)]" />
                          <div className="h-3.5 w-2/3 rounded bg-[var(--color-one-surface-soft)]" />
                        </div>
                      </div>
                    </div>
                    <div className="pointer-events-none absolute inset-x-0 top-0 z-[6] flex items-center justify-center gap-2 bg-[var(--i2-glass-bg-strong)] px-3 py-2 text-xs text-[var(--i2-text)] backdrop-blur-md">
                      <WorkingDots className="text-[var(--i2-brand)]" />
                      <span className="truncate">{isZh ? `正在打开 ${shortHostLabel(browserUrl)} …` : `Opening ${shortHostLabel(browserUrl)}…`}</span>
                    </div>
                  </>
                )}
                {browserNotice && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center px-3">
                    <span className="rounded-full bg-black/75 px-3 py-1.5 text-[11.5px] font-medium text-white shadow-lg">{browserNotice}</span>
                  </div>
                )}
                {showBlankHint && !iframeLoading && !compact && (
                  <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/95 px-3 py-2 text-[11.5px] text-[var(--color-one-text)] shadow-lg backdrop-blur-sm">
                    <span className="min-w-0 truncate">
                      {isZh ? '网页加载慢或排版异常？可切换「手机版」或「纯净阅读模式」。' : 'Page slow or broken? Try Mobile UA or Reader Mode.'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          updateActiveTab({ viewMode: 'reader' });
                          setShowBlankHint(false);
                        }}
                        className="rounded-lg bg-[var(--color-one-accent)] px-2.5 py-1 font-semibold text-white cursor-pointer"
                      >
                        {isZh ? '阅读模式' : 'Reader'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateActiveTab({ uaMode: activeBrowserTab?.uaMode === 'mobile' ? 'desktop' : 'mobile', uaPinned: true });
                          setShowBlankHint(false);
                        }}
                        className="rounded-lg border border-[var(--color-one-border)] px-2.5 py-1 font-medium cursor-pointer"
                      >
                        {activeBrowserTab?.uaMode === 'mobile' ? (isZh ? '桌面版' : 'Desktop') : (isZh ? '手机版' : 'Mobile')}
                      </button>
                      <button
                        type="button"
                        aria-label={isZh ? '关闭提示' : 'Dismiss'}
                        onClick={() => setShowBlankHint(false)}
                        className="rounded-md px-1 py-1 text-[var(--color-one-text-muted)] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                )}
              </>
              )
            ) : browserSearching ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-xs text-[var(--color-one-text-muted)]">
                <WorkingDots className="text-[var(--color-one-accent)]" />
                <span>{isZh ? `正在全网检索「${browserSearchQuery}」…` : `Searching "${browserSearchQuery}"…`}</span>
              </div>
            ) : browserSearchResults.length > 0 ? (
              <div className="space-y-2 p-3">
                <div className="flex items-center justify-between text-xs text-[var(--color-one-text-muted)]">
                  <span>
                    {isZh
                      ? `「${browserSearchQuery}」的检索结果（点击直接在内置浏览器打开）`
                      : `Results for "${browserSearchQuery}"`}
                  </span>
                  <button
                    type="button"
                    onClick={onBrowserHome}
                    className="text-[11px] hover:text-[var(--color-one-text)] cursor-pointer"
                  >
                    {isZh ? '返回主页' : 'Home'}
                  </button>
                </div>
                {browserSearchResults.map((item, idx) => (
                  <div
                    key={`${item.url}_${idx}`}
                    className="eo-result-in rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-3 transition-colors hover:border-[var(--color-one-accent)]/50"
                    style={{ animationDelay: `${Math.min(idx, 9) * 70}ms` }}
                  >
                    <button
                      type="button"
                      onClick={() => onNavigateBrowser(item.url)}
                      className="block w-full text-left cursor-pointer"
                    >
                      <div className="text-sm font-medium text-[var(--color-one-accent)] hover:underline">
                        {item.title || item.url}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--color-one-text-dim)]">
                        {item.url}
                      </div>
                      {item.snippet && (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                          {item.snippet}
                        </p>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mx-auto max-w-[680px] space-y-5 p-4 sm:p-5">
                {/* Flagship Start Page Search Box */}
                <div className="rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--color-one-text)]">
                        {isZh ? 'AI 中心浏览器' : 'AI Center Universal Browser'}
                      </h3>
                      <p className="mt-0.5 text-[11.5px] text-[var(--color-one-text-muted)]">
                        {isZh
                          ? '支持绝大多数网站原网页直开、手机/桌面切换、阅读模式、站内视频播放与交作业。'
                          : 'Live web browsing, mobile/desktop UA, reader mode, inline video, and homework submission.'}
                      </p>
                    </div>
                  </div>
                  <div className="mb-2 flex items-center gap-1">
                    {([
                      { id: 'web', zh: '全网搜索', en: 'Web Search', icon: Search },
                      { id: 'video', zh: '搜视频播放', en: 'Play Video', icon: Video },
                      { id: 'url', zh: '直达网址', en: 'Open URL', icon: Globe },
                    ] as const).map((m) => {
                      const Icon = m.icon;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setStartSearchMode(m.id)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            startSearchMode === m.id
                              ? 'bg-[var(--color-one-accent)] text-white'
                              : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]'
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          <span>{isZh ? m.zh : m.en}</span>
                        </button>
                      );
                    })}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const val = startSearchInput.trim();
                      if (!val) return;
                      if (startSearchMode === 'video') {
                        onNavigateBrowser(`https://www.youtube.com/results?search_query=${encodeURIComponent(val)}&eo_platform=auto`);
                      } else if (startSearchMode === 'url') {
                        onNavigateBrowser(/^https?:\/\//i.test(val) ? val : `https://${val}`);
                      } else {
                        onNavigateBrowser(val);
                      }
                      setStartSearchInput('');
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={startSearchInput}
                      onChange={(e) => setStartSearchInput(e.target.value)}
                      placeholder={
                        startSearchMode === 'video'
                          ? isZh ? '输入想看的视频关键词（如：量子力学科普）…' : 'Search a video to play inline…'
                          : startSearchMode === 'url'
                            ? isZh ? '输入任意网址（如：github.com 或作业平台网址）…' : 'Enter any URL…'
                            : isZh ? '输入关键词全网搜索，或直接粘贴任意网址…' : 'Search the web or paste any URL…'
                      }
                      className="h-9 min-w-0 flex-1 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-3 text-xs text-[var(--color-one-text)] outline-none focus:border-[var(--color-one-accent)]"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-one-accent)] px-4 text-xs font-semibold text-white hover:brightness-105 cursor-pointer"
                    >
                      {startSearchMode === 'video' ? (isZh ? '搜并播放' : 'Play') : (isZh ? '前往' : 'Go')}
                    </button>
                  </form>
                </div>

                {/* Saved Bookmarks */}
                {bookmarks.some((b) => b.kind !== 'later') && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--color-one-text-muted)]">
                      <Star className="h-3.5 w-3.5 text-[var(--i2-warning)]" />
                      <span>{isZh ? '我的收藏' : 'Bookmarks'}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {bookmarks.filter((b) => b.kind !== 'later').map((bm) => (
                        <div
                          key={bm.url}
                          className="inline-flex max-w-[190px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 py-1 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => onNavigateBrowser(bm.url)}
                            className="truncate text-left font-medium text-[var(--color-one-text)] hover:text-[var(--color-one-accent)] cursor-pointer"
                          >
                            {bm.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBookmarks((prev) => {
                                const next = prev.filter((x) => !(x.url === bm.url && x.kind !== 'later'));
                                try { localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(next)); } catch {}
                                return next;
                              });
                            }}
                            className="text-[var(--color-one-text-dim)] hover:text-[var(--i2-danger)] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Read Later */}
                {bookmarks.some((b) => b.kind === 'later') && (
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--color-one-text-muted)]">
                      <Clock className="h-3.5 w-3.5 text-slate-500" />
                      <span>{isZh ? '稍后读' : 'Read Later'}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {bookmarks.filter((b) => b.kind === 'later').map((bm) => (
                        <div
                          key={bm.url}
                          className="inline-flex max-w-[190px] items-center gap-1 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 py-1 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => onNavigateBrowser(bm.url)}
                            className="truncate text-left font-medium text-[var(--color-one-text)] hover:text-[var(--color-one-accent)] cursor-pointer"
                          >
                            {bm.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBookmarks((prev) => {
                                const next = prev.filter((x) => !(x.url === bm.url && x.kind === 'later'));
                                try { localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(next)); } catch {}
                                return next;
                              });
                            }}
                            className="text-[var(--color-one-text-dim)] hover:text-[var(--i2-danger)] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Categorized Quick Sites */}
                <div className="space-y-4">
                  {QUICK_SITE_GROUPS.map((grp) => (
                    <div key={grp.groupEn}>
                      <div className="mb-2 text-[11px] font-semibold text-[var(--color-one-text-muted)]">
                        {isZh ? grp.groupZh : grp.groupEn}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {grp.items.map((site) => (
                          <button
                            key={site.url}
                            type="button"
                            onClick={() => onNavigateBrowser(site.url)}
                            className="flex flex-col items-start rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3 py-2.5 text-left transition-colors hover:border-[var(--color-one-accent)]/50 cursor-pointer"
                          >
                            <span className="text-xs font-semibold text-[var(--color-one-text)]">{site.label}</span>
                            <span className="mt-0.5 text-[11px] text-[var(--color-one-text-muted)]">
                              {isZh ? site.descZh : site.descEn}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* One-click Homework Submitter Banner */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      <GraduationCap className="h-4 w-4 shrink-0" />
                      <span>{isZh ? '需要写作业或往作业平台提交作业？' : 'Need to draft or submit homework?'}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--color-one-text-muted)]">
                      {isZh ? '打开作业提交助手，自动保存文件、检查网页表单并经你确认后直接提交。' : 'Inspect portal forms, attach files, and submit with confirmation.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHomeworkDrawer(true)}
                    className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                  >
                    {isZh ? '打开交作业助手' : 'Open Helper'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: MINI COMPUTER */}
      {!compact && activeTab === 'computer' && (
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* File Explorer Sidebar */}
          <div className="flex max-h-44 shrink-0 flex-col border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/40 sm:max-h-none sm:w-48 sm:border-r sm:border-b-0">
            <div className="flex items-center justify-between gap-1 border-b border-[var(--color-one-border)] px-2.5 py-2">
              <span className="text-[11px] font-semibold text-[var(--color-one-text-muted)]">
                {isZh ? '小电脑文件' : 'Workspace Files'}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setShowNewFileInput((v) => !v)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
                  title={isZh ? '新建文件' : 'New file'}
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void fetchFilesList()}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
                  title={isZh ? '刷新文件列表' : 'Refresh'}
                >
                  <RefreshCw className={`h-3 w-3 ${filesLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {showNewFileInput && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newFileName.trim();
                  if (!clean) return;
                  const starter = clean.endsWith('.html')
                    ? '<!DOCTYPE html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>Mini App</title><style>body{font-family:system-ui;padding:24px;background:#f8fafc;color:#0f172a}</style></head>\n<body>\n  <h2>ONE AI 小电脑预览</h2>\n  <p>在这里编写或让 AI 生成交互页面。</p>\n</body>\n</html>'
                    : clean.endsWith('.js')
                      ? '// 点击上方「沙箱运行」立即执行\nconst items = [12, 25, 38, 45];\nconst total = items.reduce((a, b) => a + b, 0);\nconsole.log("合计:", total, "均值:", total / items.length);\n'
                      : `# ${clean}\n\n`;
                  void handleCreateQuickFile(clean, starter, clean.endsWith('.html') ? 'preview' : 'edit');
                }}
                className="flex items-center gap-1 border-b border-[var(--color-one-border)] px-2 py-1.5"
              >
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="demo.html / note.md"
                  autoFocus
                  className="min-w-0 flex-1 rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2 py-1 font-mono text-[11px] outline-none focus:border-[var(--color-one-accent)]"
                />
                <button
                  type="submit"
                  className="rounded-md bg-[var(--color-one-accent)] px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                >
                  {isZh ? '建' : 'Add'}
                </button>
              </form>
            )}

            {files.length > 4 && (
              <div className="border-b border-[var(--color-one-border)] px-2 py-1.5">
                <input
                  type="text"
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  placeholder={isZh ? '筛选文件…' : 'Filter files…'}
                  className="w-full rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2 py-1 text-[11px] outline-none"
                />
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {filteredFiles.length === 0 ? (
                <div className="px-2 py-4 text-center text-[11px] text-[var(--color-one-text-dim)]">
                  {isZh ? '暂无文件' : 'No files yet'}
                </div>
              ) : (
                filteredFiles.map((f) => {
                  const selected = f.name === activeFileName;
                  return (
                    <div
                      key={f.name}
                      className={`group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                        selected
                          ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)] font-medium'
                          : 'text-[var(--color-one-text)] hover:bg-[var(--color-one-surface)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectFile(f.name)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                      >
                        {isPreviewableHtml(f.name) || isRunnableJs(f.name) ? (
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        )}
                        <span className="truncate font-mono text-[11px]">{f.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFile(f.name)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--color-one-text-dim)] hover:text-[var(--i2-danger)] cursor-pointer"
                        title={isZh ? '删除' : 'Delete'}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Main Mini Computer Canvas */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--color-one-bg)]">
            {activeFileName ? (
              <>
                {/* File Toolbar */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-[var(--color-one-text)]">
                      {activeFileName}
                    </span>
                    {isDirty && (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--i2-warning)]" title={isZh ? '有未保存更改' : 'Unsaved'} />
                    )}
                    {saveNotice && (
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400">{saveNotice}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setComputerView('edit')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                        computerView === 'edit'
                          ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                          : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]'
                      }`}
                    >
                      <Code2 className="h-3 w-3" />
                      <span>{isZh ? '编辑' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComputerView('preview')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                        computerView === 'preview'
                          ? 'bg-[var(--color-one-accent-soft)] text-[var(--color-one-accent)]'
                          : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      <span>{isZh ? '预览' : 'Preview'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRunSandboxCode}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                        computerView === 'run'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface-soft)]'
                      }`}
                      title={isZh ? '在隔离沙箱中运行 JS 代码' : 'Run JS in sandbox'}
                    >
                      <Play className="h-3 w-3" />
                      <span>{isZh ? '运行' : 'Run'}</span>
                    </button>
                  </div>
                </div>

                {/* Action strip */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/40 px-3 py-1.5 text-[11px]">
                  <span className="font-mono text-[var(--color-one-text-dim)] tabular-nums">
                    {formatBytes(new Blob([editorContent]).size)} · {editorContent.split('\n').length} {isZh ? '行' : 'lines'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSaveCurrentFile()}
                      disabled={savingFile || !isDirty}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-one-text)] hover:border-[var(--color-one-accent)] disabled:opacity-40 cursor-pointer"
                    >
                      <Save className="h-3 w-3" />
                      <span>{isZh ? '保存' : 'Save'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAskAi(
                          isZh
                            ? `请帮我优化或完善小电脑中的文件「${activeFileName}」，并返回改进后的完整内容（附带 [[CREATE_FILE:${activeFileName}]]...[[/CREATE_FILE]] 直接更新）：\n\`\`\`\n${editorContent.slice(0, 6000)}\n\`\`\``
                            : `Please improve workspace file "${activeFileName}" and save it back with [[CREATE_FILE:${activeFileName}]]...[[/CREATE_FILE]]:\n\`\`\`\n${editorContent.slice(0, 6000)}\n\`\`\``,
                          'code',
                          isZh ? `帮我优化小电脑里的文件「${activeFileName}」` : `Improve my workspace file "${activeFileName}"`
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--color-one-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-one-accent)] hover:brightness-105 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{isZh ? '改一改' : 'AI Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          void navigator.clipboard.writeText(editorContent);
                          setCopiedFile(true);
                          setTimeout(() => setCopiedFile(false), 1500);
                        } catch {}
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] cursor-pointer"
                      title={isZh ? '复制全文' : 'Copy'}
                    >
                      {copiedFile ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    </button>
                    {activeFileEntry && (
                      <a
                        href={apiUrl(activeFileEntry.downloadUrl)}
                        download={activeFileEntry.name}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)]"
                        title={isZh ? '下载到本地' : 'Download'}
                      >
                        <Download className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Main Body */}
                <div className="min-h-0 flex-1 overflow-hidden">
                  {fileLoading ? (
                    <div className="flex h-full items-center justify-center text-xs text-[var(--color-one-text-muted)]">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      <span>{isZh ? '加载文件中…' : 'Loading file…'}</span>
                    </div>
                  ) : computerView === 'edit' ? (
                    <textarea
                      value={editorContent}
                      onChange={(e) => setEditorContent(e.target.value)}
                      spellCheck={false}
                      className="h-full w-full resize-none bg-[var(--color-one-bg)] p-3 font-mono text-[12.5px] leading-6 text-[var(--color-one-text)] outline-none"
                    />
                  ) : computerView === 'preview' ? (
                    isPreviewableHtml(activeFileName) ? (
                      <iframe
                        title={activeFileName}
                        srcDoc={editorContent}
                        sandbox="allow-scripts"
                        className="h-full w-full bg-white"
                      />
                    ) : (
                      <div className="h-full overflow-y-auto p-4 text-sm leading-7 text-[var(--color-one-text)] whitespace-pre-wrap break-words">
                        {activeFileName.toLowerCase().endsWith('.json')
                          ? (() => {
                              try {
                                return JSON.stringify(JSON.parse(editorContent), null, 2);
                              } catch {
                                return editorContent;
                              }
                            })()
                          : editorContent}
                      </div>
                    )
                  ) : (
                    <div className="flex h-full flex-col bg-[#14110c] text-slate-100">
                      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1.5 font-mono">
                          <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                          {isZh ? '隔离沙箱控制台 (JS)' : 'Isolated JS Sandbox Console'}
                        </span>
                        <button
                          type="button"
                          onClick={handleRunSandboxCode}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                          <span>{isZh ? '重新运行' : 'Re-run'}</span>
                        </button>
                      </div>
                      <div className="min-h-0 flex-1 overflow-y-auto p-3 font-mono text-xs space-y-1.5">
                        {runnerActive ? (
                          <div className="flex items-center gap-2 text-slate-300">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>{isZh ? '正在执行…' : 'Running…'}</span>
                          </div>
                        ) : runnerLogs.length === 0 ? (
                          <div className="text-slate-400">
                            {isZh ? '点击「运行」在安全隔离沙箱中执行当前 JS 代码。' : 'Click Run to execute JS safely.'}
                          </div>
                        ) : (
                          runnerLogs.map((entry, idx) => (
                            <pre
                              key={idx}
                              className={`whitespace-pre-wrap break-words rounded-md px-2 py-1 ${
                                entry.level === 'error'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : entry.level === 'warn'
                                    ? 'bg-[var(--i2-warning)]/15 text-amber-200'
                                    : entry.level === 'result'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'text-slate-200'
                              }`}
                            >
                              {entry.level === 'result' ? `=> ${entry.text}` : entry.text}
                            </pre>
                          ))
                        )}
                      </div>
                      {runnerSrcDoc && (
                        <iframe
                          title="js-sandbox-runner"
                          srcDoc={runnerSrcDoc}
                          sandbox="allow-scripts"
                          className="hidden"
                        />
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] text-[var(--color-one-accent)]">
                  <FolderOpen className="h-5 w-5" />
                </div>
                <h3 className="qh-serif mt-3 text-sm font-semibold text-[var(--color-one-text)]">
                  {isZh ? 'ONE AI 内置小电脑' : 'ONE AI Mini Computer'}
                </h3>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                  {isZh
                    ? '支持读写文件、实时预览交互 HTML 页面、隔离沙箱运行 JS 脚本，以及保存生成的方案与代码。'
                    : 'Create, edit, live-preview HTML apps, run sandboxed JS, and save files generated by ONE AI.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCreateQuickFile(
                        'mini-dashboard.html',
                        `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ONE AI 效率看板</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; padding: 20px; }
  .card { max-width: 440px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 20px; }
  h2 { margin: 0 0 8px; font-size: 18px; }
  .timer { font-size: 42px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 16px 0; color: #2B2B2E; }
  button { border: 0; border-radius: 10px; padding: 8px 14px; font-weight: 600; cursor: pointer; margin-right: 8px; }
  .primary { background: #2B2B2E; color: #fff; }
  .ghost { background: #e2e8f0; color: #334155; }
</style>
</head>
<body>
  <div class="card">
    <h2>专注番茄钟</h2>
    <div id="clock" class="timer">25:00</div>
    <button class="primary" onclick="toggle()">开始 / 暂停</button>
    <button class="ghost" onclick="reset()">重置</button>
  </div>
  <script>
    let sec = 1500, t = null;
    const render = () => {
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      document.getElementById('clock').textContent = m + ':' + s;
    };
    function toggle() {
      if (t) { clearInterval(t); t = null; return; }
      t = setInterval(() => { if (sec > 0) { sec--; render(); } }, 1000);
    }
    function reset() { clearInterval(t); t = null; sec = 1500; render(); }
  </script>
</body>
</html>`,
                        'preview'
                      )
                    }
                    className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-3 py-2 text-xs font-medium text-[var(--color-one-text)] hover:border-[var(--color-one-accent)] cursor-pointer"
                  >
                    {isZh ? '新建交互网页演示' : 'New Interactive HTML'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskAi(
                        isZh
                          ? '请帮我做一个精美的交互式预算计算器单页 HTML 工具，并用 [[CREATE_FILE:budget-tool.html]]...[[/CREATE_FILE]] 直接存到我的小电脑里。'
                          : 'Build a clean interactive budget calculator HTML app and save it via [[CREATE_FILE:budget-tool.html]]...[[/CREATE_FILE]].',
                        'code',
                        isZh ? '帮我做一个预算计算器小工具存到小电脑里' : 'Build me a budget calculator tool'
                      )
                    }
                    className="rounded-xl bg-[var(--color-one-accent-soft)] px-3 py-2 text-xs font-medium text-[var(--color-one-accent)] hover:brightness-105 cursor-pointer"
                  >
                    {isZh ? '让 AI 写工具并存进来' : 'Ask AI to Build App'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LIVE TASKS & SOURCES */}
      {!compact && activeTab === 'tasks' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
          {workPanel ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--color-one-text)] truncate">
                    {workPanel.query || (isZh ? '当前联网任务' : 'Active Task')}
                  </div>
                  <div className="text-[11px] text-[var(--color-one-text-muted)]">
                    {workPanel.done
                      ? isZh ? '任务已完成' : 'Completed'
                      : isZh ? '正在实时执行…' : 'Running live…'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleSaveResearchReport()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--color-one-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-one-accent)] cursor-pointer"
                  >
                    <Save className="h-3 w-3" />
                    <span>{isZh ? '存到小电脑' : 'Save Note'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClearWorkPanel}
                    className="rounded-lg border border-[var(--color-one-border)] px-2 py-1 text-[11px] text-[var(--color-one-text-muted)] hover:text-[var(--color-one-text)] cursor-pointer"
                  >
                    {isZh ? '清空' : 'Clear'}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] p-3 space-y-2">
                {workPanel.steps.map((step, i) => {
                  const isRunningStep = i === workPanel.steps.length - 1 && !workPanel.done;
                  return (
                    <div key={i} className="flex items-start gap-2 text-xs leading-relaxed">
                      {isRunningStep ? (
                        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-slate-500" />
                      ) : (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      )}
                      <span className="text-[var(--color-one-text)]">{step}</span>
                    </div>
                  );
                })}
              </div>

              {workPanel.results.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--color-one-text-muted)]">
                    {isZh ? '点击来源直接在小浏览器打开' : 'Click any source to open in Mini Browser'}
                  </div>
                  {workPanel.results.map((r, idx) => (
                    <div
                      key={`${r.url}_${idx}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-bg)] px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onNavigateBrowser(r.url);
                          onTabChange('browser');
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="truncate text-xs font-medium text-[var(--color-one-accent)] hover:underline">
                          {r.title || r.url}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[var(--color-one-text-dim)]">
                          {r.url}
                        </div>
                      </button>
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 text-[var(--color-one-text-dim)] hover:text-[var(--color-one-text)]"
                        title={isZh ? '外部打开' : 'Open externally'}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <ListChecks className="h-7 w-7 text-[var(--color-one-text-dim)]" />
              <p className="mt-2 text-xs text-[var(--color-one-text-muted)]">
                {isZh
                  ? '当你让 AI 联网查资料、打开网站或批量处理任务时，每一步实时执行过程和来源都会在这里透明呈现。'
                  : 'Live web research steps, browser actions, and sources will appear here.'}
              </p>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};

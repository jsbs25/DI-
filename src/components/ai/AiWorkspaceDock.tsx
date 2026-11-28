import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl } from '../../apiBase.ts';
import { WorkingDots } from './WorkingDots.tsx';
import { getAiProfileKey } from '../../utils/aiProfile.ts';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus2,
  FileText,
  FolderOpen,
  Globe,
  Home,
  Laptop,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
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

const BLOCKED_EMBED_HOSTS = [
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'netflix.com',
  'twitch.tv',
  'reddit.com',
  'linkedin.com',
];

const isBlockedEmbedHost = (raw: string): boolean => {
  try {
    const host = new URL(raw).hostname.replace(/^www\.|^m\./, '');
    // 谷歌不再直接判死刑：搜索页在 AIHub 已转站内搜索，其余谷歌页面先走服务端代理试打开，
    // 真被挡时代理会回中文分类说明页 + 读页兜底，不再一上来就只给读页面板。
    return BLOCKED_EMBED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
};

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

const QUICK_SITES = [
  { label: 'Wikipedia', descZh: '全球百科词条', descEn: 'Free encyclopedia', url: 'https://zh.wikipedia.org' },
  { label: 'GitHub', descZh: '代码仓库与开源项目', descEn: 'Open source code', url: 'https://github.com' },
  { label: 'MDN Docs', descZh: 'Web 开发权威文档', descEn: 'Web platform docs', url: 'https://developer.mozilla.org' },
  { label: 'arXiv', descZh: '前沿科研论文预印本', descEn: 'Scientific preprints', url: 'https://arxiv.org' },
  { label: 'Bing', descZh: '必应实时网页搜索', descEn: 'Web search engine', url: 'https://www.bing.com' },
  { label: '百度', descZh: '中文资讯与百科检索', descEn: 'Chinese search', url: 'https://www.baidu.com' },
  { label: '知乎', descZh: '深度问答与专题讨论', descEn: 'Q&A community', url: 'https://www.zhihu.com' },
  { label: 'Hacker News', descZh: '全球科技热点讨论', descEn: 'Tech community', url: 'https://news.ycombinator.com' },
];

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

  const summarizeRef = useRef<() => Promise<void>>(async () => {});
  const loadTimeoutRef = useRef(0);
  const autoReadRef = useRef('');

  useEffect(() => {
    if (browserUrl) setIframeLoading(true);
    setShowBlankHint(false);
    window.clearTimeout(blankHintTimerRef.current);
    window.clearTimeout(loadTimeoutRef.current);
    // 死页面兜底：普通网页 12 秒还没加载完（多半被对方限制/代理拿不到内容），
    // 自动切 AI 读页把内容显示出来，不许只剩空白页没下文。每个地址只自动触发一次。
    if (browserUrl && !getYouTubeEmbedUrl(browserUrl) && getYouTubeSearchQuery(browserUrl) === null && !isBlockedEmbedHost(browserUrl)) {
      const target = browserUrl;
      loadTimeoutRef.current = window.setTimeout(() => {
        if (autoReadRef.current !== target) {
          autoReadRef.current = target;
          setShowBlankHint(true);
          void summarizeRef.current();
        }
      }, 12000);
    }
    return () => window.clearTimeout(loadTimeoutRef.current);
  }, [browserUrl, iframeReloadKey]);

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
  const ytQualityLockBusyRef = useRef(false);
  const ytAutoQualityLockedForRef = useRef('');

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
      const max = levels[0] || '';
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
    [ytCommand, ytCurrentVideoId, ytWaitForQuality]
  );

  const ytLockQualityRef = useRef<typeof ytLockQuality | null>(null);
  ytLockQualityRef.current = ytLockQuality;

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
      // 每个视频只自动锁一次；已经在最高档就不用动。
      if (
        st.playerState === 1 &&
        st.availableQualityLevels.length > 0 &&
        !ytQualityLockBusyRef.current
      ) {
        const embedM = ytEmbedUrlRef.current ? ytEmbedUrlRef.current.match(/\/embed\/([^?]+)/) : null;
        const vid = ytPlayingIdRef.current || (embedM ? embedM[1] : '');
        const top = st.availableQualityLevels[0];
        if (vid && top && ytAutoQualityLockedForRef.current !== vid && st.playbackQuality !== top) {
          ytAutoQualityLockedForRef.current = vid;
          ytQualityLockBusyRef.current = true;
          void ytLockQualityRef
            .current?.(top)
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
          const wantMax = String(d.quality || 'auto') === 'max';
          let q = wantMax ? levels[0] || 'hd2160' : String(d.quality || 'auto');
          if (q === 'auto') {
            const sent = ytCommand('setPlaybackQuality', ['auto']);
            ack(requestId, sent, sent ? '已切回自动画质（播放器按网络自己选）' : '播放器没接住画质命令');
            return;
          }
          // 要的档这个视频没有：直接锁到它真实最高档再回报
          const overMax = levels.length > 0 && !levels.includes(q);
          if (overMax) q = levels[0];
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
            ack(requestId, false, `现在实际是 ${actualLabel}，这个视频最高是 ${maxLabel}，当前网络没给到更高档`);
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

  // 代理失败说明页里的按钮（让 AI 读 / 回主页）通过 postMessage 回到这里执行
  useEffect(() => {
    const onProxyMessage = (ev: MessageEvent) => {
      const payload = ev.data;
      if (!payload || typeof payload.type !== 'string') return;
      if (payload.type === 'one-ai-browser-read-request') {
        void summarizeRef.current();
      } else if (payload.type === 'one-ai-browser-home') {
        onBrowserHome();
      }
    };
    window.addEventListener('message', onProxyMessage);
    return () => window.removeEventListener('message', onProxyMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    <aside className={`flex h-full min-h-0 flex-col text-[var(--color-one-text)] ${compact ? 'bg-black' : 'border-l border-[var(--color-one-border)] bg-[var(--color-one-surface)]'}`}>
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
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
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
          {/* Browser Toolbar */}
          <div className={`${compact ? 'hidden' : 'flex'} shrink-0 items-center gap-1.5 border-b border-[var(--color-one-border)] bg-[var(--color-one-surface-soft)]/50 px-2.5 py-2`}>
            <button
              type="button"
              onClick={onBrowserBack}
              disabled={!canBack}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] disabled:opacity-30 cursor-pointer"
              title={isZh ? '后退' : 'Back'}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onBrowserForward}
              disabled={!canForward}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] disabled:opacity-30 cursor-pointer"
              title={isZh ? '前进' : 'Forward'}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => (browserUrl ? setIframeReloadKey((k) => k + 1) : onBrowserHome())}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={isZh ? '刷新' : 'Reload'}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onBrowserHome}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)] cursor-pointer"
              title={isZh ? '小浏览器主页' : 'Browser home'}
            >
              <Home className="h-3.5 w-3.5" />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (addressInput.trim()) onNavigateBrowser(addressInput.trim());
              }}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--color-one-border)] bg-[var(--color-one-surface)] px-2.5 py-1 focus-within:border-[var(--color-one-accent)]"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--color-one-text-dim)]" />
              <input
                type="text"
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                placeholder={isZh ? '输入网址或搜索关键词…' : 'Enter URL or search web…'}
                className="min-w-0 flex-1 bg-transparent text-xs text-[var(--color-one-text)] placeholder:text-[var(--color-one-text-dim)] outline-none"
              />
            </form>

            {browserUrl && (
              <>
                <button
                  type="button"
                  onClick={() => void handleSummarizeCurrentPage()}
                  disabled={readingPage}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--color-one-accent-soft)] px-2 text-[11px] font-medium text-[var(--color-one-accent)] hover:brightness-105 cursor-pointer whitespace-nowrap"
                  title={isZh ? '让 AI 读取并总结当前网页' : 'Ask AI to summarize this page'}
                >
                  {readingPage ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  <span>{isZh ? 'AI 读页' : 'Read'}</span>
                </button>
                <a
                  href={browserUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-one-text-muted)] hover:bg-[var(--color-one-surface)] hover:text-[var(--color-one-text)]"
                  title={isZh ? '外部浏览器打开' : 'Open externally'}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </>
            )}
          </div>

          {/* Live AI browsing progress bar */}
          {!compact && workPanel && !workPanel.done && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--color-one-border)] bg-sky-500/10 px-3 py-1.5 text-xs text-sky-700 dark:text-sky-300">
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
                  {iframeLoading && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-white/85 px-3 py-2 text-xs text-[#374151] backdrop-blur-sm">
                      <WorkingDots className="text-[#0284c7]" />
                      <span className="truncate">{isZh ? '正在打开视频…' : 'Opening video…'}</span>
                    </div>
                  )}
                </>
              ) : biliEmbedUrl ? (
                <>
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
                  {iframeLoading && (
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-white/85 px-3 py-2 text-xs text-[#374151] backdrop-blur-sm">
                      <WorkingDots className="text-[#0284c7]" />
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
                    <div className={compact ? 'h-full bg-black' : 'shrink-0 bg-black'} ref={ytPlayerBoxRef}>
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
                              <span className={`absolute left-1 top-1 rounded px-1 py-px text-[10px] font-bold text-white ${v.platform === 'bilibili' ? 'bg-sky-500' : 'bg-red-600'}`}>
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
                <iframe
                  key={`${browserUrl}_${iframeReloadKey}`}
                  title={browserUrl}
                  src={apiUrl(`/api/browser/page?url=${encodeURIComponent(browserUrl)}`)}
                  className="h-full w-full bg-white"
                  sandbox="allow-scripts allow-forms allow-popups"
                  onLoad={() => {
                    setIframeLoading(false);
                    window.clearTimeout(blankHintTimerRef.current);
                    blankHintTimerRef.current = window.setTimeout(() => setShowBlankHint(true), 7000);
                  }}
                />
                {iframeLoading && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-white/85 px-3 py-2 text-xs text-[#374151] backdrop-blur-sm">
                    <WorkingDots className="text-[#0284c7]" />
                    <span className="truncate">{isZh ? `正在打开 ${browserUrl} …` : `Opening ${browserUrl}…`}</span>
                  </div>
                )}
                {showBlankHint && !iframeLoading && (
                  <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--color-one-border)] bg-[var(--color-one-surface)]/95 px-3 py-2 text-[11.5px] text-[var(--color-one-text)] shadow-lg backdrop-blur-sm">
                    <span className="min-w-0 truncate">
                      {isZh ? '页面没打开或一直空白？可能是网站限制或暂时故障（如 502），可以重试或让 AI 读。' : 'Page not loading? It may be blocked or temporarily down (e.g. 502). Retry or let AI read it.'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIframeReloadKey((k) => k + 1)}
                        className="rounded-full border border-[var(--color-one-border)] px-3 py-1 font-semibold cursor-pointer"
                      >
                        {isZh ? '重新加载' : 'Reload'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSummarizeCurrentPage()}
                        disabled={readingPage}
                        className="rounded-full bg-[var(--color-one-accent)] px-3 py-1 font-semibold text-white cursor-pointer"
                      >
                        {isZh ? '让 AI 读这个页面' : 'Read it here'}
                      </button>
                      <button
                        type="button"
                        aria-label={isZh ? '关闭提示' : 'Dismiss'}
                        onClick={() => setShowBlankHint(false)}
                        className="rounded-full px-1.5 py-1 text-[var(--color-one-text-muted)] cursor-pointer"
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
                      ? `「${browserSearchQuery}」的检索结果（点击直接在小浏览器打开）`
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
              <div className="p-4">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-[var(--color-one-text)]">
                    {isZh ? '内置安全小浏览器' : 'Built-in Mini Browser'}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--color-one-text-muted)]">
                    {isZh
                      ? '可直接输入网址或关键词浏览，也可在左侧文字或语音对 AI 说“帮我打开维基百科 / 查一下最新动态”。'
                      : 'Browse URLs or search directly here, or ask AI in chat/voice to open sites and summarize pages.'}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {QUICK_SITES.map((site) => (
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
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--color-one-text-dim)] hover:text-rose-500 cursor-pointer"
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
                      <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title={isZh ? '有未保存更改' : 'Unsaved'} />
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
                      <span>{isZh ? 'AI 优化' : 'AI Edit'}</span>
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
                    <div className="flex h-full flex-col bg-[#0f172a] text-slate-100">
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
                          <div className="flex items-center gap-2 text-sky-300">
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
                                    ? 'bg-amber-500/15 text-amber-200'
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
                <h3 className="mt-3 text-sm font-semibold text-[var(--color-one-text)]">
                  {isZh ? 'ONE AI 内置小电脑' : 'ONE AI Mini Computer'}
                </h3>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--color-one-text-muted)]">
                  {isZh
                    ? '支持读写文件、实时预览交互 HTML 页面、隔离沙箱运行 JS 脚本，以及一键保存 AI 生成的方案与代码。'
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
  .timer { font-size: 42px; font-weight: 700; font-variant-numeric: tabular-nums; margin: 16px 0; color: #0284c7; }
  button { border: 0; border-radius: 10px; padding: 8px 14px; font-weight: 600; cursor: pointer; margin-right: 8px; }
  .primary { background: #0284c7; color: #fff; }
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
                        <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-sky-500" />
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

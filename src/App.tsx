import React, { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import type { User, Post, GlobeUserNode, GlobeCountryStat, Conversation, CreatorArticle, Community, Language } from './types/index.ts';
import { translations } from './i18n/translations.ts';
import { Navbar } from './components/layout/Navbar.tsx';
// 入场动画已撤（2026-12-13 用户下令「入场动画不要」）：组件代码保留在 components/home/EntranceSplash.tsx，不再渲染入口，打开直接进庭院。
import { HomeBottomNav } from './components/home/HomeBottomNav.tsx';
import { OneHome } from './components/home/OneHome.tsx';
import { getCompanionEdition, getMemberCompanionEdition, type MemberCompanionGender } from './components/ai/companionEditions.ts';
import { GlobalMessenger, type MessengerQuickAction, type IncomingMessengerAlert, type MessengerUnreadSummary } from './components/chat/GlobalMessenger.tsx';
// 悬浮 AI 已下线（2026-12-01 用户定版）：组件代码保留在 components/ai/HolographicAICompanion.tsx，不再渲染入口。
import { CoupleCallOverlay } from './components/ai/CoupleCallOverlay.tsx';
import { ShieldCheck, Compass, MessageCircle, X } from 'lucide-react';
import { OfflineIndicator } from './components/layout/OfflineIndicator.tsx';
import { SwUpdatePrompt, IosInstallGuide } from './components/pwa/PwaPrompts.tsx';
import { ParadiseBrandEmblem } from './components/brand/ParadiseBrandEmblem.tsx';
import { PlayerProvider } from './music/PlayerContext.tsx';
import { GlobalMiniPlayer } from './music/GlobalMiniPlayer.tsx';
import { OneToastHost } from './components/ui/interactions.tsx';
import { syncPushSubscriptionToServer, updateAppBadge } from './utils/pushNotifications.ts';
import type { LibraryAgentAction, SaturnAgentAction, VenusAgentAction } from './utils/oneAgentController.ts';
import { uiStateManager, useAgentUiState } from './agent/uiStateManager.ts';
import { initWebVitalsMonitor } from './utils/webVitalsMonitor.ts';
import { isNativeApp, setNativeBackButtonHandler } from './utils/nativeRuntime.ts';
import {
  registerAgentClientHandlers,
  pauseActiveSpiritTask,
  type LearningAgentAction,
} from './agent/agentClient.ts';

// Resilient lazy wrapper: retries transient dynamic import / Vite dep-optimization fetch glitches
function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): React.LazyExoticComponent<T> {
  return lazy(() => {
    const attempt = (remaining: number): Promise<{ default: T }> =>
      factory().catch((err) => {
        if (remaining <= 0) {
          // 分块加载最终失败多为部署换哈希后旧客户端拿旧分块：一次性整页刷新
          // 拿新版索引自愈（60s 内只刷一次防死循环；2026-12-01 AI 中心打不开）
          try {
            const KEY = 'one-chunk-reload-at';
            const last = Number(window.sessionStorage.getItem(KEY) || 0);
            if (Date.now() - last > 60_000) {
              window.sessionStorage.setItem(KEY, String(Date.now()));
              window.location.reload();
            }
          } catch {}
          throw err;
        }
        const delayMs = remaining === 3 ? 350 : remaining === 2 ? 900 : 1800;
        return new Promise<{ default: T }>((resolve, reject) => {
          window.setTimeout(() => {
            attempt(remaining - 1).then(resolve, reject);
          }, delayMs);
        });
      });
    return attempt(3);
  });
}

// Lazy-loaded workspaces for optimal LCP / INP / mobile bundle performance
const AIHub = lazyWithRetry(() => import('./components/ai/AIHub.tsx').then(m => ({ default: m.AIHub })));
const DigitalLibrary = lazyWithRetry(() => import('./components/library/DigitalLibrary.tsx').then(m => ({ default: m.DigitalLibrary })));
const ArabicLearningHub = lazyWithRetry(() => import('./components/learning/ArabicLearningHub.tsx').then(m => ({ default: m.ArabicLearningHub })));
const VenusMusicSpace = lazyWithRetry(() => import('./universe/VenusMusicSpace.tsx').then(m => ({ default: m.VenusMusicSpace })));
const SaturnSpace = lazyWithRetry(() => import('./universe/SaturnSpace.tsx').then(m => ({ default: m.SaturnSpace })));
const MercurySearch = lazyWithRetry(() => import('./components/search/MercurySearch.tsx').then(m => ({ default: m.MercurySearch })));
const MoonSpaceObservatory = lazyWithRetry(() => import('./universe/MoonSpaceObservatory.tsx').then(m => ({ default: m.MoonSpaceObservatory })));
const MoonAcademy = lazyWithRetry(() => import('./universe/MoonAcademy.tsx').then(m => ({ default: m.MoonAcademy })));
const KnowledgeUniverse = lazyWithRetry(() => import('./components/knowledge/KnowledgeUniverse.tsx').then(m => ({ default: m.KnowledgeUniverse })));
const GlobalFeed = lazyWithRetry(() => import('./components/social/GlobalFeed.tsx').then(m => ({ default: m.GlobalFeed })));
const CreatorHub = lazyWithRetry(() => import('./components/creator/CreatorHub.tsx').then(m => ({ default: m.CreatorHub })));
const GameCenter = lazyWithRetry(() => import('./components/games/GameCenter.tsx').then(m => ({ default: m.GameCenter })));
const CommunityList = lazyWithRetry(() => import('./components/community/CommunityList.tsx').then(m => ({ default: m.CommunityList })));
const CrawlerDashboard = lazyWithRetry(() => import('./components/crawler/CrawlerDashboard.tsx').then(m => ({ default: m.CrawlerDashboard })));
const OneNetworkCenter = lazyWithRetry(() => import('./components/network/OneNetworkCenter.tsx').then(m => ({ default: m.OneNetworkCenter })));
const BrandIdentitySystem = lazyWithRetry(() => import('./components/brand/BrandIdentitySystem.tsx').then(m => ({ default: m.BrandIdentitySystem })));
const BossAdminPortal = lazyWithRetry(() => import('./components/boss/BossAdminPortal.tsx').then(m => ({ default: m.BossAdminPortal })));
const OneInterpreter = lazyWithRetry(() => import('./components/interpreter/sovereign/SovereignInterpreter.tsx').then(m => ({ default: m.SovereignInterpreter })));
const OneResearchStudio = lazyWithRetry(() => import('./components/research/OneResearchStudio.tsx').then(m => ({ default: m.OneResearchStudio })));
const UnifiedMediaHub = lazyWithRetry(() => import('./components/media/UnifiedMediaHub.tsx').then(m => ({ default: m.UnifiedMediaHub })));
// ONE SEARCH（2026-12-12）：独立搜索环境，懒加载；入口先只走 /search 直达，
// 不进底部导航/庭院，等用户批准上线后再定入口位置。后端开关默认关时页面明示未开启。
const OneSearchPage = lazyWithRetry(() => import('./features/search/pages/OneSearchPage.tsx').then(m => ({ default: m.OneSearchPage })));

// ONE ORIGIN 体验层（2026-12-12）：结果页可直达/恢复 + ONE WEB 浏览面，懒加载直达。
const SearchResultsPage = lazyWithRetry(() => import('./features/search/pages/SearchResultsPage.tsx').then(m => ({ default: m.SearchResultsPage })));
const OneWebPage = lazyWithRetry(() => import('./features/search/pages/OneWebPage.tsx').then(m => ({ default: m.OneWebPage })));

// Round2 P1：非首屏/打开才用的重件改懒加载（首屏不拉）。
// DesktopSidebar 仅桌面 lg 显示、FloatingCommWidget 只在图书馆页头、LuxuryAdBanner 在页尾、
// LoveHomeLayer 只在爱情版主页出现。GlobalMessenger / HolographicAICompanion / CoupleCallOverlay
// 是常驻监听件（未读/来电/悬浮伙伴），保持急加载不动（见 Round2 报告说明）。
const DesktopSidebar = lazyWithRetry(() => import('./components/layout/DesktopSidebar.tsx').then(m => ({ default: m.DesktopSidebar })));
const FloatingCommWidget = lazyWithRetry(() => import('./components/chat/FloatingCommWidget.tsx').then(m => ({ default: m.FloatingCommWidget })));
const LuxuryAdBanner = lazyWithRetry(() => import('./components/commercial/LuxuryAdBanner.tsx').then(m => ({ default: m.LuxuryAdBanner })));
const LoveHomeLayer = lazyWithRetry(() => import('./components/love/LoveHomeLayer.tsx').then(m => ({ default: m.LoveHomeLayer })));
const PrivateSpace = lazyWithRetry(() => import('./components/love/PrivateSpace.tsx').then(m => ({ default: m.PrivateSpace })));

// Interface 2.0 阶段 5 性能：按需弹窗懒加载（首次打开才拉 chunk，之后常驻保状态）。
// 常驻监听件保持急加载：GlobalMessenger / HolographicAICompanion（常驻悬浮层）、CoupleCallOverlay（通话）。
// 性能修复（2026-11-30 卡顿）：LoginPage 只在未登录分支渲染、CommandPalette 只在打开时用，
// 两者改懒加载移出首屏主包（登录后冷启动不再解析这两块）；Cmd+K 由 App 层监听兜底打开。
const CommandPalette = lazyWithRetry(() => import('./components/layout/CommandPalette.tsx').then(m => ({ default: m.CommandPalette })));
const UserProfileModal = lazyWithRetry(() => import('./components/profile/UserProfileModal.tsx').then(m => ({ default: m.UserProfileModal })));
const AuthModal = lazyWithRetry(() => import('./components/auth/AuthModal.tsx').then(m => ({ default: m.AuthModal })));
const OnboardingModal = lazyWithRetry(() => import('./components/auth/OnboardingModal.tsx').then(m => ({ default: m.OnboardingModal })));
const AccountSecurityModal = lazyWithRetry(() => import('./components/auth/AccountSecurityModal.tsx').then(m => ({ default: m.AccountSecurityModal })));

// 模块懒加载占位：骨架屏（阶段 3），不再用转圈
const WorkspaceFallback: React.FC = () => (
  <div className="min-h-[60dvh] w-full bg-[var(--color-one-bg)] px-4 pt-[calc(4.5rem+var(--one-safe-top,0px))]" aria-hidden="true">
    <div className="mx-auto w-full max-w-[720px]">
      <div className="i2-skeleton h-8 w-2/5" />
      <div className="i2-skeleton mt-3 h-4 w-3/5" />
      <div className="mt-6 grid grid-cols-2 gap-3">
        <div className="i2-skeleton h-28" style={{ borderRadius: 'var(--i2-radius-card)' }} />
        <div className="i2-skeleton h-28" style={{ borderRadius: 'var(--i2-radius-card)' }} />
        <div className="i2-skeleton h-28" style={{ borderRadius: 'var(--i2-radius-card)' }} />
        <div className="i2-skeleton h-28" style={{ borderRadius: 'var(--i2-radius-card)' }} />
      </div>
      <div className="i2-skeleton mt-4 h-16 w-full" style={{ borderRadius: 'var(--i2-radius-card)' }} />
    </div>
  </div>
);

// Interpreter keeps its own loading geometry so the global navigation stays absent
// without showing the generic workspace card grid while the lazy chunk is loading.
const InterpreterWorkspaceFallback: React.FC<{ lang: Language; onBack: () => void }> = ({ lang, onBack }) => (
  <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="mx-auto flex h-[var(--one-vvh,100dvh)] w-full max-w-[980px] flex-col px-3 pt-[calc(var(--one-safe-top,0px)+6px)] pb-[calc(var(--one-safe-bottom,0px)+4px)] sm:px-5" role="status" aria-label={lang === 'zh' ? '正在加载实时翻译' : lang === 'ar' ? 'جارٍ تحميل الترجمة الفورية' : 'Loading live translation'} aria-busy="true">
    <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--i2-border)]">
      <button type="button" onClick={onBack} className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]" aria-label={lang === 'zh' ? '返回主页' : lang === 'ar' ? 'العودة إلى الرئيسية' : 'Back to home'}>
        <span className="text-xl leading-none">{lang === 'ar' ? '→' : '←'}</span>
      </button>
      <div className="i2-skeleton h-4 w-24 rounded-full" />
      <div className="i2-skeleton h-10 w-20 rounded-full" />
    </div>
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <div className="i2-skeleton h-14 w-14 rounded-full" />
    </div>
    <div className="shrink-0 border-t border-[var(--i2-border)] pt-3">
      <div className="mb-3 flex gap-2">
        <div className="i2-skeleton h-11 flex-1 rounded-full" />
        <div className="i2-skeleton h-11 w-11 rounded-full" />
        <div className="i2-skeleton h-11 flex-1 rounded-full" />
      </div>
      <div className="flex items-center justify-between px-1">
        <div className="i2-skeleton h-12 w-12 rounded-full" />
        <div className="i2-skeleton h-[68px] w-[68px] rounded-full" />
        <div className="i2-skeleton h-12 w-12 rounded-full" />
      </div>
    </div>
  </div>
);

// 页签顺序（转场方向判定：向后走滑入右、往回走滑入左）
const TAB_ORDER = ['globe', 'library', 'arabic-learning', 'interpreter', 'research', 'media', 'venus', 'chat', 'aihub', 'settings', 'profile', 'call'];

class WorkspaceErrorBoundary extends React.Component<
  { resetKey: string; lang: Language; children: React.ReactNode; onBack?: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div dir={this.props.lang === 'ar' ? 'rtl' : 'ltr'} className="flex min-h-[60dvh] w-full flex-col items-center justify-center gap-3 px-6 text-center bg-[var(--color-one-bg)] text-[var(--color-one-text)]">
          <p className="text-sm text-[var(--color-one-text-muted)]">
            {this.props.lang === 'zh' ? '模块加载暂时中断，请重试或返回主页。' : this.props.lang === 'ar' ? 'توقف تحميل الوحدة مؤقتاً. أعد المحاولة أو ارجع إلى الرئيسية.' : 'Module loading was interrupted. Retry or return home.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="min-h-10 rounded-full bg-[var(--color-one-accent)] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {this.props.lang === 'zh' ? '重新加载' : this.props.lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            </button>
            {this.props.resetKey === 'interpreter' && this.props.onBack && (
              <button
                type="button"
                onClick={this.props.onBack}
                className="min-h-10 rounded-full border border-[var(--i2-border)] bg-[var(--i2-surface)] px-4 py-2 text-xs font-medium text-[var(--i2-text)] cursor-pointer"
              >
                {this.props.lang === 'zh' ? '返回主页' : this.props.lang === 'ar' ? 'العودة إلى الرئيسية' : 'Back home'}
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [lang, setLang] = useState<Language>('zh');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      // ONE 3.0 Quiet Intelligence: 默认纯白/暖白浅色主题，保留手动深色切换
      const saved = localStorage.getItem('earth-one-theme-v4');
      if (saved === 'light' || saved === 'dark') return saved;
      return 'light';
    } catch { return 'light'; }
  });
  useEffect(() => {
    const root = document.documentElement;
    // better-motion：切换主题时先关掉所有过渡、强制样式刷新、下一帧恢复，
    // 否则全站颜色过渡同时触发，切换会「抹」过去
    const killTransitions = document.createElement('style');
    killTransitions.append(document.createTextNode('*,*::before,*::after{transition:none !important}'));
    document.head.append(killTransitions);
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    void document.body.offsetHeight; // 强制同步样式刷新，让新主题在抑制期落定
    requestAnimationFrame(() => {
      requestAnimationFrame(() => killTransitions.remove());
    });
    try {
      localStorage.setItem('earth-one-theme', theme);
      localStorage.setItem('earth-one-theme-v4', theme);
    } catch {}
  }, [theme]);
  const toggleTheme = () => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  // 背景选择（默认黄河水墨，六种可选）：刷新后恢复上次选择
  useEffect(() => { document.documentElement.removeAttribute('data-one-bg'); try { localStorage.removeItem('one-home-bg-v1'); } catch { /* ignore */ } }, []);

  const t = translations[lang] || translations.zh;
  // ONE 3.0 保留并打通八大核心系统：AI中心、实时翻译、语言中心、图书馆、研究中心、媒体空间、通讯中心、Personal OS。
  // 其余旧实验模块代码保留在仓库里，导航回主页。
  const DISABLED_TABS = new Set(['feed', 'mercury', 'moon', 'academy', 'universe', 'knowledge', 'network', 'crawler', 'creator', 'game', 'community', 'brand']);
  const normalizeModule = (m: string | null | undefined): string => {
    const raw = (m || '').trim().toLowerCase();
    const alias: Record<string, string> = { search: 'one-search', web: 'one-web', browser: 'one-web', ai: 'aihub', aihub: 'aihub', 'ai-center': 'aihub', ai_center: 'aihub', interpreter: 'interpreter', translate: 'interpreter', 'one-interpreter': 'interpreter', 'one-search': 'one-search', 'one-web': 'one-web', research: 'research', study: 'research', media: 'media', venus: 'media', music: 'media', saturn: 'media', video: 'media', movies: 'media', movie: 'media', drama: 'media', films: 'media', cinema: 'media', games: 'globe', studio: 'globe', academy: 'arabic-learning', learning: 'arabic-learning', arabic: 'arabic-learning', messages: 'chat', comm: 'chat', discover: 'globe', universe: 'globe', spaces: 'globe', home: 'globe', 'personal-os': 'globe', vpn: 'globe', proxy: 'globe' };
    const resolved = alias[raw] || raw || 'globe';
    return DISABLED_TABS.has(resolved) ? 'globe' : resolved;
  };
  const [currentTab, setCurrentTab] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const mod = params.get('module');
    if (mod) return normalizeModule(mod);
    const pathLower = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
    if (pathLower === '/ai-center' || pathLower === '/ai' || pathLower.startsWith('/ai-center/')) {
      return 'aihub';
    }
    if (pathLower === '/interpreter' || pathLower.startsWith('/interpreter/')) {
      return 'interpreter';
    }
    if (/^\/search\/results\/[^/]+$/.test(pathLower)) {
      return 'one-search-results';
    }
    if (pathLower === '/search' || pathLower.startsWith('/search/')) {
      return 'one-search';
    }
    if (pathLower === '/web' || pathLower.startsWith('/web/')) {
      return 'one-web';
    }
    if (params.get('conv')) return 'chat';
    if (window.location.pathname.startsWith('/jupiter/')) {
      // 旧搜索链接：改为站内小浏览器打开（用户定版：全部在本地小浏览器，不许跳外部窗口）
      const q = new URLSearchParams(window.location.search).get('q') || '';
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('eo-open-browser', { detail: { url: `https://www.google.com/search?q=${encodeURIComponent(q)}`, label: q } }));
      }, 900);
      return 'globe';
    }
    return 'globe';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [showGlobeTools, setShowGlobeTools] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  // 性能修复：命令面板懒加载——首次打开才挂载（拉 cmdk chunk），之后常驻。
  // App 层 Cmd/Ctrl+K 只负责「挂载+打开」；挂载后开关切换仍由面板自带监听处理。
  const [paletteMounted, setPaletteMounted] = useState(false);
  const openCommandPalette = useCallback(() => {
    setPaletteMounted(true);
    setCommandOpen(true);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCommandPalette();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openCommandPalette]);
  // Interface 2.0 主页搜索入口：主页派发事件打开全局命令面板（复用现有搜索）
  useEffect(() => {
    const onOpenPalette = () => openCommandPalette();
    window.addEventListener('one-open-command-palette', onOpenPalette);
    return () => window.removeEventListener('one-open-command-palette', onOpenPalette);
  }, [openCommandPalette]);
  const [immersive, setImmersive] = useState(false);
  const [libraryReaderActive, setLibraryReaderActive] = useState(false);
  const [readerSurface, setReaderSurface] = useState<{ bg: string; isDark: boolean } | null>(null);
  useEffect(() => {
    const onReaderActive = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      const active = Boolean(detail?.active);
      setLibraryReaderActive(active);
      if (!active) setReaderSurface(null);
    };
    const onReaderSurface = (e: Event) => {
      const detail = (e as CustomEvent<{ bg?: string; isDark?: boolean } | null>).detail;
      if (detail && typeof detail.bg === 'string' && detail.bg) {
        setReaderSurface({ bg: detail.bg, isDark: Boolean(detail.isDark) });
      } else {
        setReaderSurface(null);
      }
    };
    window.addEventListener('one-library-reader-active', onReaderActive);
    window.addEventListener('one-library-reader-surface', onReaderSurface);
    return () => {
      window.removeEventListener('one-library-reader-active', onReaderActive);
      window.removeEventListener('one-library-reader-surface', onReaderSurface);
    };
  }, []);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  // 2026-12-11 游客藏通讯：会话是否已确认（/api/auth/me 已回包），用于游客落地通讯页时回庭院
  const [authChecked, setAuthChecked] = useState(false);
  // 001/002 专属：拥有爱情的主界面（普通会员没有）
  const loveEdition = getCompanionEdition(currentUser?.memberNumber);
  // 底部导航正中间的活 AI 形象（与原主页 OneHome 同一解析逻辑，阶段 3 提升到 App 常驻挂载）
  const navCompanionEdition = useMemo(() => {
    const exclusive = getCompanionEdition(currentUser?.memberNumber);
    if (exclusive) return exclusive;
    let gender: MemberCompanionGender | null = null;
    try {
      const saved = localStorage.getItem('eo-member-companion-gender') ?? localStorage.getItem('eo_companion_gender');
      if (saved === 'boy' || saved === 'girl') gender = saved;
    } catch { /* ignore */ }
    return getMemberCompanionEdition(gender);
  }, [currentUser?.memberNumber]);
  // 002 粉色范围定版：只有庭院主页（globe）的文字/界面是粉色；
  // 建筑原色、顶栏原色、点进功能页后全部恢复原来的颜色。
  // 粉色跟账号走（妻子 002），不跟伴侣形象走。
  const isWifePinkTheme = currentUser?.memberNumber === '00002' && currentTab === 'globe';
  useEffect(() => {
    const root = document.documentElement;
    const readerOn = libraryReaderActive && readerSurface !== null;
    root.classList.toggle('pink-theme', isWifePinkTheme && !libraryReaderActive);
    root.classList.toggle('one-reader-active', libraryReaderActive);
    if (readerOn && readerSurface) {
      root.style.setProperty('--one-reader-bg', readerSurface.bg);
      root.style.setProperty('--one-reader-chrome-surface', readerSurface.bg);
    } else {
      root.style.removeProperty('--one-reader-bg');
      root.style.removeProperty('--one-reader-chrome-surface');
    }
    const effectiveDark = readerOn && readerSurface ? readerSurface.isDark : theme === 'dark';
    const bgColor = readerOn && readerSurface
      ? readerSurface.bg
      : currentTab === 'interpreter'
        ? theme === 'dark' ? '#141312' : '#FAF8F5'
        : isWifePinkTheme
          ? theme === 'dark' ? '#260a18' : '#fff1f5'
          : theme === 'dark' ? '#141312' : '#FAF8F5';
    root.style.colorScheme = effectiveDark ? 'dark' : 'light';
    root.style.backgroundColor = bgColor;
    document.body.style.backgroundColor = bgColor;
    const rootMount = document.getElementById('root');
    if (rootMount) {
      if (readerOn && readerSurface) rootMount.style.backgroundColor = bgColor;
      else rootMount.style.removeProperty('background-color');
    }
    const existingThemeMetas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    if (existingThemeMetas.length === 0) {
      const themeMeta = document.createElement('meta');
      themeMeta.name = 'theme-color';
      themeMeta.content = bgColor;
      document.head.appendChild(themeMeta);
    } else {
      existingThemeMetas.forEach((m) => {
        m.removeAttribute('media');
        m.setAttribute('content', bgColor);
      });
    }
    document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.setAttribute('content', effectiveDark ? 'black-translucent' : 'default');
    // Do not clear reader styles in effect cleanup: the cleanup runs on every
    // theme/progress change and briefly exposes the underlying Library surface.
    // State-driven class/style updates above already restore the Library theme
    // as soon as the reader becomes inactive.
  }, [isWifePinkTheme, libraryReaderActive, readerSurface, theme, currentTab]);
  const [nodes, setNodes] = useState<GlobeUserNode[]>([]);
  const [countries, setCountries] = useState<GlobeCountryStat[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [articles, setArticles] = useState<CreatorArticle[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isSecurityModalOpen, setIsSecurityModalOpen] = useState(false);
  const [isOnboardingModalOpen, setIsOnboardingModalOpen] = useState(false);
  // 2026-12-11 全开放定版：点 logo 的私人空间落点（仅 00001/00002 打开）
  const [isPrivateSpaceOpen, setIsPrivateSpaceOpen] = useState(false);
  // 阶段 5 懒加载门闩：弹窗首次打开后常驻挂载（与原急加载行为一致，仅推迟 chunk 拉取）
  const [authModalMounted, setAuthModalMounted] = useState(false);
  const [securityModalMounted, setSecurityModalMounted] = useState(false);
  const [onboardingModalMounted, setOnboardingModalMounted] = useState(false);
  useEffect(() => { if (isAuthModalOpen) setAuthModalMounted(true); }, [isAuthModalOpen]);
  useEffect(() => { if (isSecurityModalOpen) setSecurityModalMounted(true); }, [isSecurityModalOpen]);
  useEffect(() => { if (isOnboardingModalOpen) setOnboardingModalMounted(true); }, [isOnboardingModalOpen]);
  const [activeCountry, setActiveCountry] = useState<string | null>(null);
  const [profileModalUser, setProfileModalUser] = useState<User | null>(null);
  const [activeConversationId, setActiveConversationId] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('conv') || 'conv_global';
    } catch {
      return 'conv_global';
    }
  });
  const [focusCoordinates, setFocusCoordinates] = useState<{ lat: number; lng: number; timestamp?: number } | null>(null);
  const [welcomeToast, setWelcomeToast] = useState<string | null>(null);
  const [libraryFocusBookId, setLibraryFocusBookId] = useState<string | null>(null);
  const [libraryFocusSeq, setLibraryFocusSeq] = useState<number>(0);
  const [libraryFocusAutoRead, setLibraryFocusAutoRead] = useState<boolean>(false);
  const [hasOpenedLibrary, setHasOpenedLibrary] = useState<boolean>(() => currentTab === 'library');
  useEffect(() => {
    if (currentTab === 'library' || libraryFocusBookId) {
      setHasOpenedLibrary(true);
    }
  }, [currentTab, libraryFocusBookId]);
  // AI 中心保活（Boss 2026-11-29）：打开过就常驻不卸载，站内切页时实时语音会话不断，
  // 回到 AI 中心还是同一个会话（仿图书馆 hasOpenedLibrary 写法）。
  const [hasOpenedAiHub, setHasOpenedAiHub] = useState<boolean>(() => currentTab === 'aihub');
  useEffect(() => {
    if (currentTab === 'aihub') {
      setHasOpenedAiHub(true);
    }
  }, [currentTab]);
  const [knowledgeFocusNodeId, setKnowledgeFocusNodeId] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [directOpenSeq, setDirectOpenSeq] = useState<number>(() => {
    try {
      return new URLSearchParams(window.location.search).get('conv') ? 1 : 0;
    } catch {
      return 0;
    }
  });
  const [messengerQuickAction, setMessengerQuickAction] = useState<MessengerQuickAction | null>(null);
  const [isMobileKeyboardOpen, setIsMobileKeyboardOpen] = useState(false);
  const [venusQuickAction, setVenusQuickAction] = useState<VenusAgentAction | null>(null);
  const [saturnQuickAction, setSaturnQuickAction] = useState<SaturnAgentAction | null>(null);
  const [libraryQuickAction, setLibraryQuickAction] = useState<LibraryAgentAction | null>(null);
  const [learningQuickAction, setLearningQuickAction] = useState<LearningAgentAction | null>(null);
  const [aiHubSelfDevGoal, setAiHubSelfDevGoal] = useState<string>('');
  const [aiHubSelfDevSeq, setAiHubSelfDevSeq] = useState<number>(0);
  const [unreadSummary, setUnreadSummary] = useState<MessengerUnreadSummary>({
    totalUnreadMessages: 0,
    notifUnread: 0,
    missedCalls: 0,
    totalBadge: 0,
  });
  const [incomingBanners, setIncomingBanners] = useState<IncomingMessengerAlert[]>([]);
  const bannerTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const agentSnap = useAgentUiState();

  const tabHistoryRef = useRef<string[]>([currentTab]);
  const currentTabRef = useRef<string>(currentTab);
  useEffect(() => { currentTabRef.current = currentTab; }, [currentTab]);

  // 实时在线心跳（匿名）：每 10 秒向服务端报一次当前页签；关页面时报离线。
  // 统计结果只在 Boss 后台可见，普通用户、游客在任何地方都看不到在线数据。
  useEffect(() => {
    let sessionId = '';
    try {
      sessionId = window.sessionStorage.getItem('one-presence-id') || '';
      if (!sessionId) {
        sessionId = window.crypto?.randomUUID
          ? window.crypto.randomUUID()
          : `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        window.sessionStorage.setItem('one-presence-id', sessionId);
      }
    } catch {
      sessionId = `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    const send = (offline = false) => {
      try {
        void fetch('/api/presence/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, tab: currentTabRef.current, offline }),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    };
    send(false);
    const timer = window.setInterval(() => send(false), 10_000);
    const onVisible = () => { if (!document.hidden) send(false); };
    const onHide = () => send(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onHide);
    };
  }, [currentTab]);

  // ── 阶段 3：转场方向 + 滚动恢复 ──
  // 方向：按 TAB_ORDER 比较新旧页签，向后走从右滑入、往回走从左滑入（只用 transform/opacity，尊重 reduced-motion 由 CSS 兜底）
  const prevTabForFxRef = useRef<string>(currentTab);
  const navDirectionRef = useRef<'i2-slide-in-right' | 'i2-slide-in-left'>('i2-slide-in-right');
  if (prevTabForFxRef.current !== currentTab) {
    const a = TAB_ORDER.indexOf(prevTabForFxRef.current);
    const b = TAB_ORDER.indexOf(currentTab);
    navDirectionRef.current = b >= a ? 'i2-slide-in-right' : 'i2-slide-in-left';
    prevTabForFxRef.current = currentTab;
  }
  const pageEnterClass = navDirectionRef.current;
  // 滚动恢复：普通滚动页按页签记住 window 滚动位置，返回时恢复；chat/aihub 是视口锁定工作区（内部滚动），不参与
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    try { window.history.scrollRestoration = 'manual'; } catch { /* ignore */ }
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const tab = currentTabRef.current;
        if (tab !== 'chat' && tab !== 'aihub') scrollPositionsRef.current.set(tab, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);
  const prevTabForScrollRef = useRef<string>(currentTab);
  useEffect(() => {
    const prev = prevTabForScrollRef.current;
    prevTabForScrollRef.current = currentTab;
    if (prev === currentTab) return;
    if (currentTab === 'chat' || currentTab === 'aihub') return;
    const target = scrollPositionsRef.current.get(currentTab) ?? 0;
    const restore = () => window.scrollTo(0, target);
    const raf = window.requestAnimationFrame(restore);
    // 懒加载模块内容高度稍后才撑开，再补一次（用户已开始滚动则不抢）
    const timer = window.setTimeout(() => {
      if (target > 0 && window.scrollY < target * 0.5) restore();
    }, 320);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [currentTab]);
  const mobileChatOpenRef = useRef<boolean>(mobileChatOpen);
  useEffect(() => { mobileChatOpenRef.current = mobileChatOpen; }, [mobileChatOpen]);

  const navigateToTab = useCallback((nextTab: string) => {
    const normalized = normalizeModule(nextTab);
    // 2026-12-11 游客藏通讯：游客点任何通讯入口都回庭院（AI 聊天不受影响，仍走 aihub）。
    const target = !currentUser && normalized === 'chat' ? 'globe' : normalized;
    if (target !== 'globe' && uiStateManager.getSnapshot().commDrawerOpen) {
      uiStateManager.setCommDrawerOpen(false);
    }
    setCurrentTab((prev) => {
      if (prev === target) return prev;
      tabHistoryRef.current = [...tabHistoryRef.current.slice(-20), target];
      try {
        window.history.pushState(
          { oneTab: target, oneHistoryIdx: tabHistoryRef.current.length - 1 },
          '',
          window.location.pathname + window.location.search
        );
      } catch {}
      return target;
    });
  }, [currentUser]);

  const goBack = useCallback(() => {
    if (currentTabRef.current === 'chat' && mobileChatOpenRef.current) {
      window.dispatchEvent(new Event('one-messenger-close-chat'));
      return;
    }
    if (tabHistoryRef.current.length > 1) {
      const nextHistory = tabHistoryRef.current.slice(0, -1);
      const target = nextHistory[nextHistory.length - 1] || 'globe';
      tabHistoryRef.current = nextHistory;
      setCurrentTab(target);
      return;
    }
    tabHistoryRef.current = ['globe'];
    setCurrentTab('globe');
  }, []);

  const handleMobileChatChange = useCallback((open: boolean) => {
    setMobileChatOpen(open);
    if (open) {
      try {
        if (!window.history.state?.oneMobileChat) {
          window.history.pushState(
            { oneTab: currentTabRef.current, oneMobileChat: true },
            '',
            window.location.pathname + window.location.search
          );
        }
      } catch {}
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (currentTabRef.current === 'chat' && mobileChatOpenRef.current) {
        window.dispatchEvent(new Event('one-messenger-close-chat'));
        return;
      }
      if (tabHistoryRef.current.length > 1) {
        const nextHistory = tabHistoryRef.current.slice(0, -1);
        const target = nextHistory[nextHistory.length - 1] || 'globe';
        tabHistoryRef.current = nextHistory;
        setCurrentTab(target);
      } else if (currentTabRef.current !== 'globe') {
        tabHistoryRef.current = ['globe'];
        setCurrentTab('globe');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    setNativeBackButtonHandler(() => {
      if (currentTabRef.current === 'chat' && mobileChatOpenRef.current) {
        window.dispatchEvent(new Event('one-messenger-close-chat'));
        return true;
      }
      if (tabHistoryRef.current.length > 1) {
        const nextHistory = tabHistoryRef.current.slice(0, -1);
        const target = nextHistory[nextHistory.length - 1] || 'globe';
        tabHistoryRef.current = nextHistory;
        setCurrentTab(target);
        return true;
      }
      if (currentTabRef.current !== 'globe') {
        tabHistoryRef.current = ['globe'];
        setCurrentTab('globe');
        return true;
      }
      return false;
    });
    return () => setNativeBackButtonHandler(null);
  }, []);

  useEffect(() => { document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.documentElement.lang = lang; }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    const isIOS =
      /iP(hone|ad|od)/i.test(window.navigator.userAgent || '') ||
      (window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1);
    const updateSafeAreaFallback = () => {
      const root = document.documentElement;
      const isStandalone =
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
        window.matchMedia?.('(display-mode: standalone)').matches ||
        window.matchMedia?.('(display-mode: fullscreen)').matches;
      root.classList.toggle('pwa-standalone', Boolean(isStandalone));

      if (!isIOS || !isStandalone) {
        root.style.setProperty('--one-safe-top-fallback', '0px');
        root.style.setProperty('--one-safe-bottom-fallback', '0px');
        return;
      }

      // Measure hardware env(safe-area-inset-top/bottom) and supply a fallback only if WebKit reports 0px
      let measuredTop = 0;
      let measuredBottom = 0;
      try {
        const probe = document.createElement('div');
        probe.style.cssText =
          'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
          'padding-top:env(safe-area-inset-top, 0px);padding-bottom:env(safe-area-inset-bottom, 0px);';
        document.body.appendChild(probe);
        const cs = window.getComputedStyle(probe);
        measuredTop = parseFloat(cs.paddingTop) || 0;
        measuredBottom = parseFloat(cs.paddingBottom) || 0;
        probe.remove();
      } catch {}

      const isLandscape = window.innerWidth > window.innerHeight;
      const maxDim = Math.max(window.screen?.width || 0, window.screen?.height || 0);
      const isFaceIdIphone = /iPhone/i.test(window.navigator.userAgent || '') && maxDim >= 812;
      // 网页视图本身已被系统顶到状态栏下方时（env=0 且可视高度比屏幕矮一截），
      // 不能再加兜底偏移，否则顶栏会被重复顶下去，顶部多出一截空的毛玻璃带（看着发糊）。
      // 阈值取 10：iPad 状态栏只有 20–24px，旧阈值 30 测不到，平板浅色独立模式
      // 被误判成「没顶下去」而多加 24px 兜底（2026-12-01 平板顶部模糊修复）。
      // 真全屏（black-translucent 且 env 报 0 的 WebKit 异常）时高度差≈0，不受影响。
      const screenH = window.screen?.height || 0;
      const webviewAlreadyInset = measuredTop === 0 && screenH > 0 && screenH - window.innerHeight >= 10;
      const fallbackTop = measuredTop > 0 || webviewAlreadyInset ? 0 : isLandscape ? 0 : isFaceIdIphone ? 54 : 24;
      const fallbackBottom = measuredBottom > 0 ? 0 : isFaceIdIphone ? (isLandscape ? 21 : 34) : 0;
      root.style.setProperty('--one-safe-top-fallback', `${fallbackTop}px`);
      root.style.setProperty('--one-safe-bottom-fallback', `${fallbackBottom}px`);
    };

    const updateViewport = () => {
      const narrow = window.innerWidth < 1024;
      setIsNarrowViewport(window.innerWidth < 768);
      const kbOpen = narrow && vv ? (window.innerHeight - vv.height > 140) : false;
      setIsMobileKeyboardOpen(kbOpen);
      // 容器高度一律以 visualViewport 可见高为准：旧逻辑非键盘时取
      // max(vv.height, innerHeight)，iOS 键盘升降/页面滚动期间会让容器
      // 比可见区高一截，输入框下方留出空白缝（2026-12-01 截图实证）。
      // 键盘收起后钳制（2026-12-01 16:06 截图实证）：iOS Safari 键盘关闭后
      // vv.offsetTop 残留大值、vv.height 残留小值，fixed 工作区被顶到下半屏、
      // 上半屏空白、输入框掉出屏幕。键盘关时顶边强制 0、高度回布局视口高，
      // 并把文档滚动归零，容器永远钉回屏幕顶部。
      const h = kbOpen && vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty('--one-vvh', `${Math.round(h)}px`);
      document.documentElement.style.setProperty('--one-vv-top', `${kbOpen && vv ? Math.round(vv.offsetTop) : 0}px`);
      document.documentElement.style.setProperty('--one-vv-left', `${kbOpen && vv ? Math.round(vv.offsetLeft) : 0}px`);
      if (!kbOpen && document.documentElement.classList.contains('one-viewport-locked')) {
        if (window.scrollY > 0 || window.scrollX > 0) window.scrollTo(0, 0);
      }
      updateSafeAreaFallback();
    };
    updateViewport();
    const rafId = window.requestAnimationFrame(updateSafeAreaFallback);
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    // iOS Safari 键盘收起有时不及时发 vv resize：失焦后补测两次，把残留的
    // offsetTop/小高度清掉（2026-12-01 布局下移修复）。
    let focusOutTimer = 0;
    const onFocusOut = () => {
      window.clearTimeout(focusOutTimer);
      focusOutTimer = window.setTimeout(updateViewport, 60);
      window.setTimeout(updateViewport, 350);
    };
    window.addEventListener('focusout', onFocusOut);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(focusOutTimer);
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      window.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  const isViewportWorkspace = ['chat', 'aihub', 'interpreter'].includes(currentTab);
  const isSpaceExperience = isViewportWorkspace || ['globe', 'aihub', 'venus', 'media', 'research', 'library', 'arabic-learning', 'interpreter', 'settings', 'profile', 'call'].includes(currentTab);
  useEffect(() => { if (currentTab !== 'globe') setImmersive(false); }, [currentTab]);

  // AI中心/通讯中心工作区：锁文档滚动，防止 iOS 键盘弹起时窗口自动滚动把界面滚出可视区（界面消失只剩背景+键盘）
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('one-viewport-locked', isViewportWorkspace);
    root.classList.toggle('one-interpreter-active', currentTab === 'interpreter');
    return () => {
      root.classList.remove('one-viewport-locked');
      root.classList.remove('one-interpreter-active');
    };
  }, [isViewportWorkspace, currentTab]);

  // 夫妻定制款互相感知：固定账号（00001/00002）定时上报当前活动，对方的 AI 可查询。
  useEffect(() => {
    const mn = (currentUser?.memberNumber || '').trim();
    if (mn !== '00001' && mn !== '00002') return;
    const activityMap: Record<string, string> = {
      globe: '在庭院主页', library: '在书库看书', 'arabic-learning': '在语言中心学习', interpreter: '在使用实时同声传译',
      venus: '在听音乐', aihub: '在AI中心聊天', chat: '在通讯中心看消息', call: '在通话中',
      feed: '在看发现动态', saturn: '在看纪录片', video: '在看视频', game: '在玩游戏',
      knowledge: '在看知识图谱', moon: '在看天文探索', academy: '在学习学院', mercury: '在搜索',
      network: '在网络中心', crawler: '在数据中心', creator: '在创作中心', community: '在社区',
      browser: '在浏览网页', settings: '在设置里', profile: '在个人主页', brand: '在品牌系统',
    };
    let detail = '';
    const report = () => {
      fetch('/api/presence/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberNumber: mn, activity: activityMap[currentTab] || '在网站里', detail }),
      })
        .then((r) => r.json())
        .then((data) => {
          // 夫妻互叫/分享：对方传来的消息交给悬浮伙伴出声询问
          const deliveries = Array.isArray(data?.deliveries) ? data.deliveries : [];
          for (const d of deliveries) {
            window.dispatchEvent(new CustomEvent('one-partner-delivery', { detail: d }));
          }
        })
        .catch(() => {});
    };
    const onDetail = (e: Event) => {
      const d = (e as CustomEvent).detail;
      detail = typeof d?.detail === 'string' ? d.detail.slice(0, 120) : '';
      report();
    };
    window.addEventListener('one-activity-detail', onDetail as EventListener);
    report();
    const timer = setInterval(report, 30000);
    return () => { clearInterval(timer); window.removeEventListener('one-activity-detail', onDetail as EventListener); };
  }, [currentTab, currentUser?.memberNumber]);
  useEffect(() => { initWebVitalsMonitor(); }, []);


  useEffect(() => {
    if (currentTab === 'settings') setIsSecurityModalOpen(true);
    if (currentTab === 'profile' && currentUser) setProfileModalUser(currentUser);
  }, [currentTab, currentUser]);


  const refreshConversations = async () => { try { const res = await fetch('/api/conversations'); const data = await res.json(); if (data.success) setConversations(data.conversations || []); } catch {} };
  const refreshIntegrations = async () => { try { const res = await fetch('/api/integrations'); const data = await res.json(); if (data.success) setIntegrations(data.integrations || []); } catch {} };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get('auth_error');
    if (authErr) {
      const map: Record<string,string> = { wechat_unbound: '该微信账号尚未绑定 ONE 账户，请先使用已有账户登录后绑定。', wechat_state: '微信登录验证失败，请重试。', wechat_config: '微信登录尚未配置。', wechat_token: '微信授权失败。', wechat_profile: '未获取到微信身份信息。', wechat_failed: '微信登录失败。', google_unbound: '该 Google 账号还没绑定。请先用钥匙码进入，在通讯中心绑定 Google 后，就能用 Google 登录。', google_state: 'Google 登录验证失败。', google_config: 'Google 登录尚未配置。', google_token: 'Google 授权失败。', google_profile: '未获取到 Google 资料。', google_failed: 'Google 登录失败。' };
      setWelcomeToast(map[authErr] || `Login failed: ${authErr}`);
      setTimeout(() => setWelcomeToast(null), 6000);
      window.history.replaceState({}, '', window.location.pathname);
    }
    // 从其他 App 分享过来的内容：存起来，AI 中心打开时自动处理
    const shareText = params.get('share_text') || '';
    const shareUrl = params.get('share_url') || '';
    const shareTitle = params.get('share_title') || '';
    if (shareText || shareUrl || shareTitle) {
      try {
        localStorage.setItem('eo_shared_content', JSON.stringify({ title: shareTitle, text: shareText, url: shareUrl, at: Date.now() }));
      } catch {}
      setWelcomeToast('已收到你分享的内容，打开 AI 中心就能让我处理。');
      setTimeout(() => setWelcomeToast(null), 6000);
      window.history.replaceState({}, '', window.location.pathname);
    }
    if ((window.location.hash || '').startsWith('#auth=')) {
      try {
        const raw = window.location.hash.slice('#auth='.length);
        const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
        const json = JSON.parse(decodeURIComponent(escape(atob(b64))));
        if (json?.token) localStorage.setItem('earth_one_token', String(json.token));
        if (json?.user) setCurrentUser(json.user);
      } catch {}
      window.history.replaceState({}, '', window.location.pathname + window.location.search);
    }
    fetch('/api/auth/me').then(async (r) => { const d = await r.json().catch(() => ({})); if (r.ok && d?.success && d?.user) { setCurrentUser(d.user); if (d.user.hasCompletedOnboarding === false) setIsOnboardingModalOpen(true); } else { setCurrentUser(null); try { localStorage.removeItem('earth_one_token'); } catch {} } setAuthChecked(true); }).catch(() => { setAuthChecked(true); });
    fetch('/api/globe/nodes').then(r => r.json()).then(d => { if (d.success) setNodes(d.nodes); }).catch(() => {});
    fetch('/api/globe/countries').then(r => r.json()).then(d => { if (d.success) setCountries(d.countries); }).catch(() => {});
    fetch('/api/posts').then(r => r.json()).then(d => { if (d.success) setPosts(d.posts); }).catch(() => {});
    fetch('/api/conversations').then(r => r.json()).then(d => { if (d.success) setConversations(d.conversations || []); }).catch(() => {});
    fetch('/api/integrations').then(r => r.json()).then(d => { if (d.success) setIntegrations(d.integrations || []); }).catch(() => {});
    fetch('/api/articles').then(r => r.json()).then(d => { if (d.success) setArticles(d.articles); }).catch(() => {});
    fetch('/api/communities').then(r => r.json()).then(d => { if (d.success) setCommunities(d.communities); }).catch(() => {});
  }, []);

  // 2026-12-11 游客藏通讯：会话确认后仍是游客、却落在通讯页（深链 ?conv=、module=chat 或历史记录）
  // 或通讯抽屉开着时，回庭院；登录用户不受影响。
  useEffect(() => {
    if (!authChecked || currentUser) return;
    if (currentTab === 'chat') navigateToTab('globe');
    if (uiStateManager.getSnapshot().commDrawerOpen) uiStateManager.setCommDrawerOpen(false);
  }, [authChecked, currentUser, currentTab, navigateToTab]);

  // Keep Web Push subscription synced across sessions once user logs in, and re-check access-key validity on focus
  useEffect(() => {
    if (!currentUser) return;
    void syncPushSubscriptionToServer(false);
    void updateAppBadge(0);
    if (currentUser.isBoss || currentUser.role === 'boss') return;
    const verifyAccessKeySession = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/api/auth/me')
        .then((r) => r.json().catch(() => ({})))
        .then((d) => {
          if (!d?.success || !d?.user) {
            try { localStorage.removeItem('earth_one_token'); } catch {}
            setCurrentUser(null);
            setWelcomeToast(lang === 'en' ? 'Your session is no longer valid. Please sign in again.' : '当前登录已失效（可能在其他设备登录或钥匙码被锁定），请重新登录。');
            setTimeout(() => setWelcomeToast(null), 6000);
          }
        })
        .catch(() => {});
    };
    document.addEventListener('visibilitychange', verifyAccessKeySession);
    const interval = setInterval(verifyAccessKeySession, 30000);
    return () => { document.removeEventListener('visibilitychange', verifyAccessKeySession); clearInterval(interval); };
  }, [currentUser?.id, currentUser?.isBoss, currentUser?.role, lang]);

  useEffect(() => {
    const openFromNotificationPayload = (data: { conversationId?: string | null; callId?: string | null; url?: string | null }) => {
      if (data.conversationId) {
        setActiveConversationId(data.conversationId);
        setDirectOpenSeq((s) => s + 1);
      }
      if (data.callId || data.conversationId || (data.url && data.url.includes('module=chat'))) {
        navigateToTab('chat');
      }
    };

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'EARTH_ONE_NOTIFICATION_CLICK') {
        openFromNotificationPayload(event.data);
      }
    };
    const onCustomNotifOpen = (event: Event) => {
      const detail = (event as CustomEvent<any>).detail || {};
      openFromNotificationPayload(detail);
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    window.addEventListener('earthone-open-notification', onCustomNotifOpen);

    // Handle deep-link from OS background incoming call notification (?incomingCall=1)
    try {
      const p = new URLSearchParams(window.location.search);
      if (p.get('incomingCall') === '1' || p.get('callId')) {
        const cid = p.get('conv');
        if (cid) setActiveConversationId(cid);
        setDirectOpenSeq((s) => s + 1);
        navigateToTab('chat');
      }
    } catch {}

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      window.removeEventListener('earthone-open-notification', onCustomNotifOpen);
    };
  }, [navigateToTab]);

  const handleLikePost = async (postId: string) => { try { const res = await fetch(`/api/posts/${postId}/like`, { method: 'POST' }); const data = await res.json(); if (data.success) setPosts(prev => prev.map(p => p.id === postId ? { ...p, liked: data.liked, likesCount: data.likesCount } : p)); } catch {} };
  const handleAddComment = async (postId: string, content: string) => { try { const res = await fetch(`/api/posts/${postId}/comment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content }) }); const data = await res.json(); if (data.success && data.post) setPosts(prev => prev.map(p => p.id === postId ? data.post : p)); } catch {} };
  const handleCreatePost = async (postData: { content: string; mediaUrl?: string; category: any }) => { try { const res = await fetch('/api/posts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(postData) }); const data = await res.json(); if (data.success && data.post) setPosts(prev => [data.post, ...prev]); } catch {} };
  const handleCreateArticle = async (artData: any) => { try { const res = await fetch('/api/articles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(artData) }); const data = await res.json(); if (data.success && data.article) setArticles(prev => [data.article, ...prev]); } catch {} };
  const handleToggleJoinCommunity = async (commId: string) => { try { const res = await fetch(`/api/communities/${commId}/join`, { method: 'POST' }); const data = await res.json(); if (data.success) setCommunities(prev => prev.map(c => c.id === commId ? { ...c, isJoined: data.isJoined, membersCount: data.membersCount } : c)); } catch {} };
  const handleToggleLocationPrivacy = async () => { try { const res = await fetch('/api/auth/toggle-location', { method: 'POST' }); const data = await res.json(); if (data.success && data.user) { setCurrentUser(data.user); const nodesRes = await fetch('/api/globe/nodes'); const nodesData = await nodesRes.json(); if (nodesData.success) setNodes(nodesData.nodes); } } catch {} };
  const handleUpdateProfile = async (userData: Partial<User>) => { try { const res = await fetch('/api/auth/update-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(userData) }); const data = await res.json(); if (data.success && data.user) { setCurrentUser(data.user); setProfileModalUser(prev => (prev && prev.id === data.user.id ? data.user : prev)); } } catch {} };
  const handleAuthSuccess = (user: User, token: string, isNewRegistration: boolean) => { try { if (token) localStorage.setItem('earth_one_token', token); } catch {} setCurrentUser(user); void refreshConversations(); void refreshIntegrations(); let hasExplicitModule = false; try { const url = new URL(window.location.href); const m = url.searchParams.get('module'); const pLower = url.pathname.toLowerCase().replace(/\/+$/, '') || '/'; if (m === 'brand') { url.searchParams.delete('module'); window.history.replaceState({}, '', url.pathname + url.search); navigateToTab('globe'); } else if (m || url.searchParams.get('conv') || pLower === '/ai-center' || pLower === '/ai' || pLower.startsWith('/ai-center/')) { hasExplicitModule = true; } } catch {} if (isNewRegistration || user.hasCompletedOnboarding === false) setIsOnboardingModalOpen(true); else { setWelcomeToast(`Welcome back, ${user.displayName}!`); setTimeout(() => setWelcomeToast(null), 4000); if (!hasExplicitModule && user.location?.isPublic) { navigateToTab('globe'); setFocusCoordinates({ lat: user.location.lat, lng: user.location.lng, timestamp: Date.now() }); } } };
  const handleOnboardingComplete = async (updatedUser: User) => { setCurrentUser(updatedUser); setIsOnboardingModalOpen(false); const nodesRes = await fetch('/api/globe/nodes'); const nodesData = await nodesRes.json(); if (nodesData.success) setNodes(nodesData.nodes); setWelcomeToast(`Beacon active in ${updatedUser.location?.cityName || ''}`); setTimeout(() => setWelcomeToast(null), 5000); navigateToTab('globe'); setFocusCoordinates({ lat: updatedUser.location.lat, lng: updatedUser.location.lng, timestamp: Date.now() }); };
  // 2026-12-11 全开放定版：点 logo 按身份分流。游客只见登录薄层（钥匙码+密码，
  // 复用 AuthModal 的夫妻识别与 NEED_PASSWORD 流程），绝不渲染私人空间内容；
  // 00001/00002 进私人空间；普通会员进自己的个人中心。
  const handleOpenPrivateSpace = () => {
    if (!currentUser) { setIsAuthModalOpen(true); return; }
    const mn = String((currentUser as any).memberNumber || (currentUser as any).earthId || '').trim();
    if (mn === '00001' || mn === '00002') { setIsPrivateSpaceOpen(true); return; }
    setProfileModalUser(currentUser);
  };
  const handleLogout = async () => { window.dispatchEvent(new Event('one-music-force-stop')); try { await fetch('/api/auth/logout', { method: 'POST' }); } catch {} try { localStorage.removeItem('earth_one_token'); } catch {} setCurrentUser(null); setConversations([]); setIntegrations([]); setActiveConversationId('conv_global'); setWelcomeToast('Logged out.'); setTimeout(() => setWelcomeToast(null), 3000); };
  const handleSelectGlobeUser = (node: GlobeUserNode) => { const fullUser: User = { id: node.userId, username: node.userId, displayName: node.displayName, avatar: node.avatar, bio: node.latestThought || '', location: { countryCode: node.countryCode, countryName: node.countryName, cityName: node.cityName, lat: node.lat, lng: node.lng, isPublic: true }, interests: [], followersCount: 0, followingCount: 0, tipsReceived: 0, isOnline: node.isOnline, verified: true, joinedAt: '' } as any; setProfileModalUser(fullUser); };
  const handleOpenDirectChat = async (targetUser: User) => { const existing = conversations.find(c => c.type === 'direct' && c.participantIds?.includes(targetUser.id)); if (existing) { setActiveConversationId(existing.id); setDirectOpenSeq(s => s + 1); navigateToTab('chat'); return; } try { const res = await fetch('/api/conversations/direct', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetUserId: targetUser.id }) }); const data = await res.json().catch(() => ({})); if (data.success) { if (Array.isArray(data.conversations)) setConversations(data.conversations); else await refreshConversations(); if (data.conversation?.id) setActiveConversationId(data.conversation.id); setDirectOpenSeq(s => s + 1); navigateToTab('chat'); return; } } catch {} setDirectOpenSeq(s => s + 1); navigateToTab('chat'); };
  const handleQuickCall = (kind: 'audio' | 'video', target: { targetUserId?: string; conversationId?: string }) => {
    if (target.conversationId) setActiveConversationId(target.conversationId);
    setMessengerQuickAction({ seq: Date.now(), kind, targetUserId: target.targetUserId, conversationId: target.conversationId });
    if (currentTabRef.current === 'globe') {
      uiStateManager.setCommDrawerOpen(true);
    } else {
      navigateToTab('chat');
    }
  };
  const handleOpenConversationFromHome = (conversationId: string) => {
    setActiveConversationId(conversationId);
    setMessengerQuickAction({ seq: Date.now(), kind: 'open_chat', conversationId });
    if (currentTabRef.current === 'globe') {
      uiStateManager.setCommDrawerOpen(true);
    } else {
      navigateToTab('chat');
    }
  };
  const handleOpenCallCenterFromHome = () => {
    setMessengerQuickAction({ seq: Date.now(), kind: 'open_calls' });
    navigateToTab('chat');
  };
  const dismissIncomingBanner = useCallback((id: string) => {
    const t = bannerTimersRef.current.get(id);
    if (t) {
      clearTimeout(t);
      bannerTimersRef.current.delete(id);
    }
    setIncomingBanners((prev) => prev.filter((b) => b.id !== id));
  }, []);
  const handleIncomingAlert = useCallback((alert: IncomingMessengerAlert) => {
    setIncomingBanners((prev) => [alert, ...prev.filter((b) => b.id !== alert.id)].slice(0, 2));
    const oldTimer = bannerTimersRef.current.get(alert.id);
    if (oldTimer) clearTimeout(oldTimer);
    const t = setTimeout(() => {
      bannerTimersRef.current.delete(alert.id);
      setIncomingBanners((prev) => prev.filter((b) => b.id !== alert.id));
    }, 7000);
    bannerTimersRef.current.set(alert.id, t);
  }, []);
  useEffect(() => {
    return () => {
      for (const t of bannerTimersRef.current.values()) clearTimeout(t);
      bannerTimersRef.current.clear();
    };
  }, []);

  // Register unified ONE AI Agent frontend handlers & pause SQLite session on Communication Drawer open
  useEffect(() => {
    registerAgentClientHandlers({
      onNavigateTab: navigateToTab,
      onOpenBookById: (bookId, opts) => {
        setLibraryFocusBookId(bookId);
        setLibraryFocusAutoRead(opts?.autoRead !== false);
        setLibraryFocusSeq((s) => s + 1);
        navigateToTab('library');
      },
      onOpenBookAction: (opts) => {
        setLibraryQuickAction({
          seq: Date.now(),
          query: opts.query,
          autoOpen: true,
        });
        navigateToTab('library');
      },
      onOpenLanguageLesson: (action) => {
        setLearningQuickAction(action);
        navigateToTab('arabic-learning');
      },
      onBrowserSearchAction: (query) => {
        // 站内小浏览器打开（用户定版：不许跳外部新窗口）
        window.dispatchEvent(new CustomEvent('eo-open-browser', { detail: { url: `https://www.google.com/search?q=${encodeURIComponent(query)}`, label: query } }));
      },
      onGlobalSearchAction: (query) => {
        setSearchQuery(query);
        navigateToTab('mercury');
      },
      onPlayMusicAction: (_opts) => {
        // 2026-12-11 音乐下线：本站没有音乐功能，如实告知，不播放。
        setWelcomeToast('本站已没有音乐功能。');
        setTimeout(() => setWelcomeToast(null), 3000);
      },
      onWatchDocumentaryAction: (opts) => {
        setSaturnQuickAction({
          seq: Date.now(),
          query: opts.query,
          platform: opts.platform,
          autoPlayRandom: opts.randomPick ?? true,
        });
        navigateToTab('saturn');
      },
      onSetTheme: setTheme,
      onSetLang: setLang,
      onFlyTo: (lat, lng) => {
        setFocusCoordinates({ lat, lng, timestamp: Date.now() });
        navigateToTab('globe');
      },
      onOpenCommDrawer: (convId) => {
        if (convId) {
          setActiveConversationId(convId);
          setMessengerQuickAction({ seq: Date.now(), kind: 'open_chat', conversationId: convId });
        }
        if (currentTabRef.current !== 'chat') {
          uiStateManager.setCommDrawerOpen(true);
        } else {
          navigateToTab('chat');
        }
      },
      onQuickCall: handleQuickCall,
      onOpenAuth: () => setIsAuthModalOpen(true),
      onOpenCommandPalette: openCommandPalette,
      onOpenSelfDev: (goal) => {
        setAiHubSelfDevGoal(goal || '');
        setAiHubSelfDevSeq(Date.now());
        navigateToTab('aihub');
      },
    });
  }, [navigateToTab]);

  useEffect(() => {
    if (agentSnap.commDrawerOpen) {
      void pauseActiveSpiritTask();
    }
  }, [agentSnap.commDrawerOpen]);

  // Handle interactive quick action buttons inside the Butterfly's ambient speech bubble
  useEffect(() => {
    const onSpiritQuickAction = (e: Event) => {
      const detail = (e as CustomEvent<{ action?: string; query?: string }>).detail || {};
      if (detail.action === 'open_library') {
        navigateToTab('library');
      }
    };
    window.addEventListener('one-spirit-quick-action', onSpiritQuickAction);
    return () => window.removeEventListener('one-spirit-quick-action', onSpiritQuickAction);
  }, [navigateToTab]);

  const isMobileSubpage = currentTab !== 'globe';
  const mobileSubpageTitleMap: Record<string, string> = lang === 'ar'
    ? {
        feed: 'اكتشف',
        chat: 'الرسائل',
        venus: 'الموسيقى',
        saturn: 'السينما',
        mercury: 'البحث',
        moon: 'المرصد',
        academy: 'الأكاديمية',
        'arabic-learning': 'تعلم العربية',
        interpreter: 'الترجمة الفورية',
        library: 'المكتبة',
        knowledge: 'المعرفة',
        universe: 'الاستكشاف',
        aihub: 'الذكاء',
        browser: 'المتصفح',
        network: 'الشبكة',
        crawler: 'الزاحف',
        creator: 'المبدعون',
        video: 'الفيديو',
        game: 'الألعاب',
        community: 'المجتمعات',
        settings: 'الإعدادات',
        profile: 'الملف الشخصي',
        call: 'المكالمات',
        brand: 'الهوية',
      }
    : lang === 'en'
      ? {
          feed: 'Discover',
          chat: 'Messages',
          venus: 'Music',
          saturn: 'Cinema',
          mercury: 'Search',
          moon: 'Observatory',
          academy: 'Academy',
          'arabic-learning': 'Learning',
          interpreter: 'Live Translate',
          library: 'Library',
          knowledge: 'Knowledge',
          universe: 'Explore',
          aihub: 'AI Hub',
          browser: 'Browser',
          network: 'Network',
          crawler: 'Crawler',
          creator: 'Creator',
          video: 'Videos',
          game: 'Games',
          community: 'Communities',
          settings: 'Settings',
          profile: 'Profile',
          call: 'Calls',
          brand: 'Brand',
        }
      : {
          feed: '发现广场',
          chat: '信息与聊天',
          venus: '音乐空间',
          saturn: '纪录片影院',
          mercury: '全站搜索',
          moon: '天文探索',
          academy: '学习学院',
          'arabic-learning': '语言学习',
          interpreter: '实时翻译',
          library: '书库',
          knowledge: '知识图谱',
          universe: '探索空间',
          aihub: 'AI 中心',
          browser: '内置浏览器',
          network: '网络中心',
          crawler: '数据爬虫',
          creator: '创作者',
          game: '游戏中心',
          community: '全球社区',
          settings: '设置与安全',
          profile: '个人主页',
          call: '通话',
          brand: '品牌系统',
        };
  const mobileSubpageTitle = mobileSubpageTitleMap[currentTab] || currentTab;

  // 2026-12-13 浏览器只供 001/002：普通人直达 /web 回庭院，不显示入口。
  // 必须放在 brand/Boss 条件 return 之前：hooks 顺序不能随登录态变化，
  // 否则 Boss 登录瞬间 hook 数量变化，整页进错误边界（2026-12-13 截图）。
  useEffect(() => {
    if (currentTab === 'one-web' && authChecked && !(currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002')) {
      setCurrentTab('globe');
    }
  }, [currentTab, authChecked, currentUser]);

  // 2026-12-11 全开放定版：取消钥匙码门禁，未登录也能浏览全站；登录只在点 logo 后
  // 的私人空间入口（AuthModal 薄层）发生。brand 页例外保留。
  if (!currentUser && currentTab === 'brand') {
      return (
        <>
          <OfflineIndicator lang={lang} />
      {/* Interactions 36 · 08 Toast 轻提示宿主 */}
      <OneToastHost />
      <SwUpdatePrompt lang={lang} />
      <IosInstallGuide lang={lang} />
          <Suspense fallback={<WorkspaceFallback />}>
            <BrandIdentitySystem
              lang={lang}
              onBackToGlobe={() => {
                setCurrentTab('globe');
                try {
                  const url = new URL(window.location.href);
                  url.searchParams.delete('module');
                  window.history.replaceState({}, '', url.pathname + url.search);
                } catch {}
              }}
            />
          </Suspense>
        </>
      );
  }

  const isBossSession = Boolean(
    currentUser &&
    (currentUser.isBoss === true || currentUser.role === 'boss')
  );

  // Boss account enters dedicated pure Management Backend — no consumer features or world views
  if (isBossSession && currentUser) {
    return (
      <>
        <Suspense fallback={<WorkspaceFallback />}>
          <BossAdminPortal
            currentUser={currentUser}
            lang={lang}
            theme={theme}
            onToggleTheme={toggleTheme}
            onSelectLang={setLang}
            onLogout={handleLogout}
          />
        </Suspense>
        <OfflineIndicator lang={lang} />
      </>
    );
  }

  // 平板/电脑端左侧导航所有页常驻（2026-12-15 用户定版：实时翻译/AI 中心也不许消失）；
  // 仅 Boss 会话、沉浸模式、阅读器沉浸阅读时隐藏。
  const showDesktopSidebar = !isBossSession && !immersive && !libraryReaderActive;
  // 阶段 3：手机底部悬浮导航常驻（HomeBottomNav，正中间活 AI）。悬浮式 + 内容区底部留足间距（各页签 wrapper 的 pb），不遮挡内容；
  // aihub 是视口锁定全屏工作区（底部有输入框），隐藏导航防遮挡，靠左上角返回键与桌面侧栏切换。
  // chat（通话/通讯中心）Boss 2026-12-03 点名恢复底部导航：内容区 pb 已留导航高度（见下方 workspaceClassName），不挡输入框。
  const showMobileNav = !isBossSession && !immersive; // 底导航全页常驻含 AI 中心/同传（2026-12-15 定版）

  return (
    <PlayerProvider>
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-[100dvh] w-full max-w-full bg-[var(--qi-bg)] text-[var(--color-one-text)] font-sans overflow-x-clip transition-colors">
      {welcomeToast && currentTab !== 'interpreter' && <div className="fixed top-[calc(var(--one-safe-top)+4.25rem)] left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-glass-bg-strong)] backdrop-blur-[var(--i2-blur-lg)] text-[var(--i2-text)] shadow-[var(--i2-shadow-md)] text-xs flex items-center gap-2"><Compass className="w-4 h-4 text-[var(--i2-text-secondary)]" /><span>{welcomeToast}</span></div>}

      <Suspense fallback={null}>
      <DesktopSidebar
        currentTab={currentTab}
        onSelectTab={navigateToTab}
        lang={lang}
        collapsed={showGlobeTools ? false : true}
        onToggleCollapsed={() => setShowGlobeTools((v) => !v)}
        onOpenPrivateSpace={handleOpenPrivateSpace}
        hidden={!showDesktopSidebar}
        flushTop={currentTab === 'aihub' || currentTab === 'interpreter'}
        wifeNames={currentUser?.memberNumber === '00002'}
        hideCommunication={!currentUser}
        hideBrowser={!(currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002')}
      />
      </Suspense>

      <div className={showDesktopSidebar ? (showGlobeTools ? 'lg:pl-[232px]' : 'lg:pl-[72px]') : ''}>
      {/* Boss 2026-12-03 定版：书库顶部与全站同一套——书库页也渲染全局顶栏（ONE 徽标+标题+头像），
          书库自带 header 降为顶栏下的工具条（搜索/导入/主题/通讯），不再自成一套顶栏。AI 中心仍为全屏工作区除外。 */}
      {currentTab !== 'aihub' && currentTab !== 'interpreter' && !libraryReaderActive && (
        <Navbar
          currentTab={currentTab}
          immersive={immersive}
          desktopSidebarVisible={showDesktopSidebar}
          onSelectTab={navigateToTab}
          lang={lang}
          onSelectLang={setLang}
          theme={theme}
          onToggleTheme={toggleTheme}
          currentUser={currentUser}
          onOpenProfile={() => currentUser && setProfileModalUser(currentUser)}
          onOpenPrivateSpace={handleOpenPrivateSpace}
          onOpenSecurity={() => setIsSecurityModalOpen(true)}
          onLogout={handleLogout}
          onOpenOnboarding={() => setIsOnboardingModalOpen(true)}
          onToggleLocationPrivacy={handleToggleLocationPrivacy}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenBook={bookId => { setLibraryFocusBookId(bookId); navigateToTab('library'); }}
          onOpenKnowledge={nodeId => { setKnowledgeFocusNodeId(nodeId); navigateToTab('knowledge'); }}
          onOpenCommand={openCommandPalette}
        />
      )}

      {incomingBanners.length > 0 && currentTab !== 'chat' && currentTab !== 'interpreter' && (
        <div
          aria-live="polite"
          className="fixed top-[calc(3.65rem+var(--one-safe-top))] right-3 sm:right-5 z-[86] flex w-[calc(100vw-1.5rem)] max-w-[356px] flex-col gap-2 pointer-events-none"
        >
          {incomingBanners.map((b) => (
            <div
              key={b.id}
              className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-sky-300/35 bg-[#081529]/90 px-3 py-2.5 text-slate-100 shadow-[0_14px_38px_rgba(2,10,24,0.58)] backdrop-blur-2xl transition-transform duration-200"
            >
              <button
                type="button"
                onClick={() => {
                  dismissIncomingBanner(b.id);
                  handleOpenConversationFromHome(b.conversationId);
                }}
                className="flex flex-1 min-w-0 items-start gap-2.5 text-left cursor-pointer"
              >
                {b.senderAvatar ? (
                  <img
                    src={b.senderAvatar}
                    alt={b.senderName}
                    className="h-9 w-9 rounded-full object-cover shrink-0 border border-sky-300/30"
                  />
                ) : (
                  <div className="h-9 w-9 rounded-full bg-sky-500/20 border border-sky-300/35 flex items-center justify-center shrink-0 text-sky-300">
                    <MessageCircle className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      {b.senderName}
                    </span>
                    <span className="shrink-0 text-[10px] font-medium text-sky-300">
                      {lang === 'zh' ? '点击回复' : 'Reply'}
                    </span>
                  </div>
                  {b.conversationName && b.conversationName !== b.senderName && (
                    <p className="truncate text-[10.5px] text-sky-200/75">
                      {b.conversationName}
                    </p>
                  )}
                  <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-slate-200">
                    {b.preview}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissIncomingBanner(b.id);
                }}
                aria-label="Dismiss incoming message alert"
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            lang={lang}
            onSelectTab={navigateToTab}
            onOpenBook={(bookId) => {
              setLibraryFocusBookId(bookId);
              setLibraryFocusAutoRead(true);
              setLibraryFocusSeq((s) => s + 1);
              navigateToTab('library');
            }}
            onSearch={(q) => { setSearchQuery(q); }}
            wifeNames={currentUser?.memberNumber === '00002'}
            hideCommunication={!currentUser}
          />
        </Suspense>
      )}

      <main
        style={isViewportWorkspace ? { height: 'var(--one-vvh, 100dvh)' } : undefined}
        className={`w-full max-w-full overflow-x-clip ${isViewportWorkspace ? 'one-workspace-fixed overflow-hidden' : 'relative min-h-[100dvh]'}`}
      >
        <WorkspaceErrorBoundary resetKey={currentTab} lang={lang} onBack={() => navigateToTab('globe')}>
        <Suspense fallback={currentTab === 'interpreter' ? <InterpreterWorkspaceFallback lang={lang} onBack={() => navigateToTab('globe')} /> : <WorkspaceFallback />}>
        {currentTab === 'globe' && (
          <OneHome
            lang={lang}
            currentUser={currentUser}
            nodes={nodes}
            countries={countries}
            posts={posts}
            articles={articles}
            conversations={conversations}
            focusCoordinates={focusCoordinates}
            onSelectCountry={code => { setActiveCountry(code); if (code) navigateToTab('feed'); }}
            onSelectUser={handleSelectGlobeUser}
            onSelectTab={navigateToTab}
            onOpenBook={bookId => {
              setLibraryFocusBookId(bookId);
              setLibraryFocusAutoRead(true);
              setLibraryFocusSeq((s) => s + 1);
              navigateToTab('library');
            }}
            onQuickCall={handleQuickCall}
            onOpenConversation={handleOpenConversationFromHome}
            onOpenCallCenter={handleOpenCallCenterFromHome}
            onSelectLang={setLang}
            theme={theme}
            onToggleTheme={toggleTheme}
            immersive={immersive}
            onImmersiveChange={setImmersive}
            unreadCommCount={Math.max(
              conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0),
              unreadSummary.totalBadge
            )}
          />
        )}
        {currentTab === 'globe' && loveEdition && <Suspense fallback={null}><LoveHomeLayer edition={loveEdition} lang={lang} /></Suspense>}

        {currentTab === 'research' && (
          <div className={`min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--color-one-text)] ${pageEnterClass}`}>
            <OneResearchStudio
              lang={lang}
              authenticated={Boolean(currentUser)}
              onBack={goBack}
              onOpenBook={(bookId) => {
                setLibraryFocusBookId(bookId);
                setLibraryFocusAutoRead(true);
                setLibraryFocusSeq((s) => s + 1);
                navigateToTab('library');
              }}
            />
          </div>
        )}
        {(currentTab === 'media' || currentTab === 'venus') && (
          <div className={`min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--color-one-text)] ${pageEnterClass}`}>
            <UnifiedMediaHub
              lang={lang}
              authenticated={Boolean(currentUser)}
              memberNumber={currentUser?.memberNumber}
              venusQuickAction={venusQuickAction}
              saturnQuickAction={saturnQuickAction}
              onBack={goBack}
            />
          </div>
        )}
        {false && currentTab === 'saturn' && <div className="min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><SaturnSpace lang={lang} onBack={goBack} quickAction={saturnQuickAction} /></div>}
        {false && currentTab === 'mercury' && <div className="min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><MercurySearch lang={lang} onBack={goBack} onOpenBook={bookId => { setLibraryFocusBookId(bookId); navigateToTab('library'); }} onOpenKnowledge={nodeId => { setKnowledgeFocusNodeId(nodeId); navigateToTab('knowledge'); }} onSelectTab={navigateToTab} /></div>}
        {false && currentTab === 'feed' && <div className="w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><GlobalFeed posts={posts} countries={countries} activeCountry={activeCountry} onSelectCountry={setActiveCountry} currentUser={currentUser} onLikePost={handleLikePost} onAddComment={handleAddComment} onCreatePost={handleCreatePost} onSelectUser={u => setProfileModalUser(u)} onFlyToCoordinates={(lat,lng) => { setFocusCoordinates({ lat, lng, timestamp: Date.now() }); navigateToTab('globe'); }} onOpenLibrary={() => navigateToTab('library')} lang={lang} /></div>}
        {currentUser && currentTab !== 'chat' && currentTab !== 'interpreter' && agentSnap.commDrawerOpen && (
          <div
            className="i2-modal-backdrop i2-fade-in fixed inset-0 z-[77] bg-slate-950/45"
            onClick={() => uiStateManager.setCommDrawerOpen(false)}
            aria-hidden="true"
          />
        )}
        {currentUser && (<GlobalMessenger
          conversations={conversations}
          activeConversationId={activeConversationId}
          onSelectConversation={setActiveConversationId}
          currentUser={currentUser}
          lang={lang}
          integrations={integrations}
          onRefreshIntegrations={refreshIntegrations}
          onRefreshConversations={refreshConversations}
          onUserUpdate={(u) => { setCurrentUser(u); void refreshIntegrations(); }}
          directOpenSeq={directOpenSeq}
          isVisible={currentTab === 'chat' || (currentTab !== 'interpreter' && agentSnap.commDrawerOpen)}
          drawerMode={currentTab !== 'chat' && currentTab !== 'interpreter' && agentSnap.commDrawerOpen}
          workspaceClassName={
            currentTab !== 'chat' && currentTab !== 'interpreter' && agentSnap.commDrawerOpen
              ? 'fixed top-[var(--one-vv-top,0px)] h-[var(--one-vvh,100dvh)] right-0 z-[78] w-full max-w-[420px] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] shadow-2xl border-l border-[var(--color-one-border)] bg-[var(--color-one-bg)] flex flex-col min-h-0'
              : 'h-full w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] flex flex-col min-h-0'
          }
          quickAction={messengerQuickAction}
          onBackToHome={() => {
            if (currentTab !== 'chat' && agentSnap.commDrawerOpen) {
              uiStateManager.setCommDrawerOpen(false);
            } else {
              goBack();
            }
          }}
          onOpenInterpreter={() => {
            if (agentSnap.commDrawerOpen) uiStateManager.setCommDrawerOpen(false);
            setCurrentTab('interpreter');
          }}
          onMobileChatChange={handleMobileChatChange}
          onIncomingAlert={handleIncomingAlert}
          onUnreadSummaryChange={setUnreadSummary}
        />)}
        {hasOpenedAiHub && (
          <div className={currentTab === 'aihub' ? `h-full w-full max-w-full pb-[calc(5.5rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] box-border ${pageEnterClass}` : 'hidden'} aria-hidden={currentTab !== 'aihub'}>
            <AIHub lang={lang} theme={theme} onToggleTheme={toggleTheme} memberNumber={currentUser?.memberNumber} isBoss={Boolean(currentUser?.isBoss)} onBack={() => navigateToTab('globe')} onNavigateTab={navigateToTab} currentUser={currentUser} onOpenProfile={() => currentUser && setProfileModalUser(currentUser)} />
          </div>
        )}
        {hasOpenedLibrary && (
        <div className={currentTab === 'library' ? (libraryReaderActive ? 'block' : `block ${pageEnterClass}`) : 'hidden'} aria-hidden={currentTab !== 'library'}>
          <div className={libraryReaderActive ? 'h-full w-full max-w-full flex flex-col text-[var(--color-one-text)]' : 'h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] flex flex-col text-[var(--color-one-text)]'}>
            <DigitalLibrary
              lang={lang}
              currentUser={currentUser}
              theme={theme}
              onToggleTheme={toggleTheme}
              onBackToApp={() => navigateToTab('globe')}
              focusBookId={libraryFocusBookId}
              focusBookSeq={libraryFocusSeq}
              focusBookAutoRead={libraryFocusAutoRead}
              quickAction={libraryQuickAction}
              onOpenProfile={() => currentUser && setProfileModalUser(currentUser)}
              headerCommSlot={currentUser ? (
                <Suspense fallback={null}>
                <FloatingCommWidget
                  variant="header"
                  lang={lang}
                  currentUser={currentUser}
                  conversations={conversations}
                  unreadCountOverride={Math.max(
                    conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0),
                    unreadSummary.totalBadge
                  )}
                  onOpenDrawerChat={(convId) => {
                    if (convId) {
                      setActiveConversationId(convId);
                      setMessengerQuickAction({ seq: Date.now(), kind: 'open_chat', conversationId: convId });
                    }
                    uiStateManager.setCommDrawerOpen(true);
                  }}
                  onOpenFullCenter={() => {
                    uiStateManager.setCommDrawerOpen(false);
                    navigateToTab('chat');
                  }}
                  onStartVoiceCall={(target) => {
                    if (target.conversationId) setActiveConversationId(target.conversationId);
                    setMessengerQuickAction({
                      seq: Date.now(),
                      kind: 'audio',
                      targetUserId: target.targetUserId,
                      conversationId: target.conversationId,
                      startMinimized: true,
                    });
                  }}
                  onStartVideoCall={(target) => {
                    if (target.conversationId) setActiveConversationId(target.conversationId);
                    setMessengerQuickAction({
                      seq: Date.now(),
                      kind: 'video',
                      targetUserId: target.targetUserId,
                      conversationId: target.conversationId,
                      startMinimized: false,
                    });
                  }}
                />
                </Suspense>
              ) : null}
            />
          </div>
        </div>
        )}
        {false && currentTab === 'moon' && <div className="min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><MoonSpaceObservatory lang={lang} onBack={goBack} /></div>}
        {currentTab === 'arabic-learning' && (
          <div className={`w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--color-one-text)] min-h-[100dvh] ${pageEnterClass}`}>
            <ArabicLearningHub
              lang={lang}
              onOpenLibrary={() => navigateToTab('library')}
              quickAction={learningQuickAction}
              memberNumber={currentUser?.memberNumber}
            />
          </div>
        )}
        {currentTab === 'interpreter' && (
          <div className={`h-[var(--one-vvh,100dvh)] w-full max-w-full overflow-hidden text-[var(--color-one-text)] ${pageEnterClass}`}>
            <OneInterpreter
              lang={lang}
              theme={theme}
              onToggleTheme={toggleTheme}
              onNavigateHome={() => navigateToTab('globe')}
            />
          </div>
        )}
        {currentTab === 'one-search' && (
          <div className={`w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--i2-text)] min-h-[100dvh] ${pageEnterClass}`}>
            <OneSearchPage lang={lang} isBoss={Boolean(currentUser?.isBoss || currentUser?.role === 'boss')} canUseBrowser={currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002'} onNavigateTab={navigateToTab} />
          </div>
        )}
        {currentTab === 'one-search-results' && (
          <div className={`w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--i2-text)] min-h-[100dvh] ${pageEnterClass}`}>
            <SearchResultsPage searchId={decodeURIComponent(window.location.pathname.replace(/\/+$/, '').split('/').pop() || '')} lang={lang} canUseBrowser={currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002'} onNavigateTab={navigateToTab} />
          </div>
        )}
        {currentTab === 'one-web' && (currentUser?.memberNumber === '00001' || currentUser?.memberNumber === '00002') && (
          <div className={`w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] text-[var(--i2-text)] min-h-[100dvh] ${pageEnterClass}`}>
            <OneWebPage lang={lang} onNavigateTab={navigateToTab} />
          </div>
        )}
        {false && currentTab === 'knowledge' && <div className="min-h-[100dvh] w-full max-w-full pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><KnowledgeUniverse lang={lang} focusNodeId={knowledgeFocusNodeId} onOpenLibrary={() => navigateToTab('library')} onOpenBook={bookId => { setLibraryFocusBookId(bookId); navigateToTab('library'); }} /></div>}
        {false && currentTab === 'network' && (
          <OneNetworkCenter
            lang={lang}
            onOpenBrowserProxy={() => {
              window.open('https://www.google.com', '_blank', 'noopener,noreferrer');
            }}
            onOpenCalls={() => navigateToTab('chat')}
          />
        )}
        {false && currentTab === 'crawler' && <div className="pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)] min-h-[100dvh]"><CrawlerDashboard lang={lang} /></div>}
        {false && currentTab === 'creator' && <div className="pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><CreatorHub articles={articles} onCreateArticle={handleCreateArticle} lang={lang} /></div>}
        {false && currentTab === 'game' && <div className="pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)] min-h-[100dvh]"><GameCenter currentUser={currentUser} lang={lang} /></div>}
        {false && currentTab === 'community' && <div className="pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><CommunityList communities={communities} onToggleJoin={handleToggleJoinCommunity} lang={lang} /></div>}
        {false && currentTab === 'academy' && <div className="min-h-[100dvh] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><MoonAcademy lang={lang} currentUser={currentUser} onBack={goBack} /></div>}
        {currentTab === 'settings' && (
          <div className={`min-h-[100dvh] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] flex items-center justify-center px-4 ${pageEnterClass}`}>
            <div className="i2-card i2-vars-original max-w-lg w-full rounded-[24px] border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 sm:p-8 space-y-4 shadow-sm">
              <h1 className="i2-section-title text-xl font-semibold text-[var(--color-one-text)]">{lang==='zh'?'设置与安全':'Settings & Security'}</h1>
              <p className="text-sm text-[var(--color-one-text-muted)] leading-relaxed">{lang==='zh'?'账户、安全、隐私与绑定等设置已在「账户与安全」中统一管理。':'Account, security, privacy, and linking controls are managed in Account & Security.'}</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setIsSecurityModalOpen(true)} className="px-4 py-2.5 rounded-xl bg-[var(--color-one-accent)] text-white text-sm font-medium cursor-pointer">Account &amp; Security</button>
                <button onClick={() => { if (currentUser) setProfileModalUser(currentUser); }} className="px-4 py-2.5 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] text-sm font-medium cursor-pointer">{lang==='zh'?'个人资料':'Profile'}</button>
              </div>
            </div>
          </div>
        )}
        {currentTab === 'profile' && (
          <div className={`min-h-[100dvh] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] flex items-center justify-center px-4 ${pageEnterClass}`}>
            <div className="i2-card i2-vars-original max-w-lg w-full rounded-[24px] border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 sm:p-8 space-y-4 shadow-sm">
              <h1 className="i2-section-title text-xl font-semibold text-[var(--color-one-text)]">{lang==='zh'?'个人主页':'Profile'}</h1>
              <p className="text-sm text-[var(--color-one-text-muted)] leading-relaxed">{lang==='zh'?'你的个人资料与位置坐标通过资料面板管理。':'Manage your profile and location from your profile sheet.'}</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => { if (currentUser) setProfileModalUser(currentUser); }} className="px-4 py-2.5 rounded-xl bg-[var(--color-one-accent)] text-white text-sm font-medium cursor-pointer">{lang==='zh'?'打开个人资料':'Open profile'}</button>
                <button onClick={() => setIsOnboardingModalOpen(true)} className="px-4 py-2.5 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] text-sm font-medium cursor-pointer">{lang==='zh'?'编辑个人坐标':'Edit location'}</button>
                <button onClick={() => navigateToTab('settings')} className="px-4 py-2.5 rounded-xl border border-[var(--color-one-border-strong)] bg-[var(--color-one-surface-soft)] text-[var(--color-one-text)] text-sm font-medium cursor-pointer">{lang==='zh'?'设置':'Settings'}</button>
              </div>
            </div>
          </div>
        )}
        {currentTab === 'call' && (
          <div className={`min-h-[100dvh] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[calc(5.75rem+var(--one-safe-bottom))] lg:pb-[var(--one-safe-bottom)] flex items-center justify-center px-4 ${pageEnterClass}`}>
            <div className="i2-card i2-vars-original max-w-lg w-full rounded-[24px] border border-[var(--color-one-border)] bg-[var(--color-one-surface)] p-6 sm:p-8 space-y-4 shadow-sm">
              <h1 className="i2-section-title text-xl font-semibold text-[var(--color-one-text)]">{lang==='zh'?'通话':'Calls'}</h1>
              <p className="text-sm text-[var(--color-one-text-muted)] leading-relaxed">{lang==='zh'?'你可以在通讯中心或右下角悬浮通信入口发起高清语音与视频通话，通话过程中不退出当前阅读或浏览页面。':'Start HD voice or video calls from Communications or the floating communication dock without leaving your current page.'}</p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => navigateToTab('chat')} className="px-4 py-2.5 rounded-xl bg-[var(--color-one-accent)] text-white text-sm font-medium cursor-pointer">{lang==='zh'?'打开通讯中心':'Open Communications'}</button>
              </div>
            </div>
          </div>
        )}
        {false && currentTab === 'brand' && <div className="min-h-[100dvh] pt-[calc(var(--one-topbar-h)+var(--one-safe-top))] pb-[var(--one-safe-bottom)] bg-[var(--color-one-bg)] text-[var(--color-one-text)]"><BrandIdentitySystem lang={lang} onBackToGlobe={goBack} /></div>}
        </Suspense>
        </WorkspaceErrorBoundary>
      </main>

      {!isSpaceExperience && <div className="pb-[var(--one-safe-bottom)] md:pb-0"><Suspense fallback={null}><LuxuryAdBanner lang={lang} /></Suspense></div>}

      {profileModalUser && <Suspense fallback={null}><UserProfileModal user={profileModalUser} currentUser={currentUser} onClose={() => setProfileModalUser(null)} onFollow={id => { fetch(`/api/users/${id}/follow`, { method: 'POST' }).catch(() => {}); }} onDirectMessage={handleOpenDirectChat} onUpdateProfile={handleUpdateProfile} onOpenSettings={() => { setProfileModalUser(null); navigateToTab('settings'); }} lang={lang} /></Suspense>}
      {authModalMounted && <Suspense fallback={null}><AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} onAuthSuccess={handleAuthSuccess} lang={lang} theme={theme} heading={lang === 'zh' ? '私人空间登录' : 'Private Space Sign-In'} subheading={lang === 'zh' ? '输入钥匙码与密码进入私人空间' : 'Enter your unlock key and password'} /></Suspense>}
      {currentUser && isPrivateSpaceOpen && <Suspense fallback={null}><PrivateSpace currentUser={currentUser} lang={lang} onClose={() => setIsPrivateSpaceOpen(false)} onOpenProfile={() => setProfileModalUser(currentUser)} onOpenSecurity={() => setIsSecurityModalOpen(true)} onOpenBossLogin={() => setIsAuthModalOpen(true)} onLogout={handleLogout} onBackToGarden={() => navigateToTab('globe')} /></Suspense>}
      {currentUser && securityModalMounted && <Suspense fallback={null}><AccountSecurityModal isOpen={isSecurityModalOpen} onClose={() => setIsSecurityModalOpen(false)} currentUser={currentUser} onUserUpdate={(u) => { setCurrentUser(u); void refreshIntegrations(); }} /></Suspense>}
      {currentUser && onboardingModalMounted && <Suspense fallback={null}><OnboardingModal isOpen={isOnboardingModalOpen} user={currentUser} onComplete={handleOnboardingComplete} lang={lang} /></Suspense>}

      {/* 夫妻语音通话全局弹框：任何页面原地接听/挂断，不跳 AI 中心（仅 00001/00002 显示）。
          AI 中心内的夫妻聊天卡已于 2026-12-01 下线，通话界面统一由本弹框渲染（含 AI 中心）。 */}
      {currentUser && <CoupleCallOverlay memberNumber={currentUser.memberNumber || currentUser.earthId} lang={lang} />}


      {!isSpaceExperience && (
        <footer className="w-full border-t border-sky-400/18 bg-white/65 dark:bg-[#061122]/78 backdrop-blur-xl py-5 px-4 text-xs text-[var(--color-one-text-muted)]">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ParadiseBrandEmblem variant="medallion" size={24} surface={theme === 'dark' ? 'dark' : 'light'} />
              <span className="font-semibold text-[var(--color-one-text)] tracking-[0.14em]">EARTH ONE</span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[var(--color-one-text-muted)]"><span>{t.motto}</span><span className="flex items-center gap-1 text-sky-600 dark:text-cyan-300"><ShieldCheck className="w-3.5 h-3.5" /><span>{t.locationPrivate}</span></span></div>
          </div>
        </footer>
      )}
      {!libraryReaderActive && currentTab !== 'interpreter' && (
        <GlobalMiniPlayer
          currentTab={currentTab}
          lang={lang}
          onOpenMusic={() => navigateToTab('media')}
        />
      )}
      {/* Interactions 36 · 08 Toast 轻提示宿主（主界面） */}
      <OneToastHost />

      {currentTab !== 'interpreter' && <OfflineIndicator lang={lang} />}
      </div>
      {!libraryReaderActive && currentTab !== 'globe' && currentTab !== 'aihub' && currentTab !== 'interpreter' && !isBossSession && (
        <button
          type="button"
          onClick={() => { window.dispatchEvent(new Event('one-close-live-companion')); navigateToTab('globe'); }}
          aria-label={lang === 'zh' ? '返回主页' : 'Back to home'}
          className="fixed left-3 top-[calc(env(safe-area-inset-top,0px)+64px)] z-[90] flex h-10 w-10 items-center justify-center rounded-full bg-slate-900/85 text-white shadow-lg backdrop-blur transition active:scale-[0.96]"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
      )}
      {/* 阶段 3：手机底部悬浮导航常驻（正中间活 AI）。002 粉色只在主页，专属叫法全站一致；功能页恢复原色 */}
      {showMobileNav && !libraryReaderActive && (
        <HomeBottomNav
          lang={lang}
          currentTab={currentTab}
          onSelectTab={navigateToTab}
          unreadCommCount={Math.max(
            conversations.reduce((s, c) => s + Number(c.unreadCount || 0), 0),
            unreadSummary.totalBadge
          )}
          pinkTheme={currentUser?.memberNumber === '00002' && currentTab === 'globe'}
          wifeNames={currentUser?.memberNumber === '00002'}
          hideCommunication={!currentUser}
          companionEdition={navCompanionEdition}
          onOpenAiChat={() => navigateToTab('aihub')}
        />
      )}
    </div>
    </PlayerProvider>
  );
}

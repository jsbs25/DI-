import React, { useEffect, useRef, useState } from 'react';
import type { User, Language } from '../../types/index.ts';
import { translations } from '../../i18n/translations.ts';
import {
  ArrowLeft,
  User as UserIcon,
  MapPin,
  ShieldCheck,
  Eye,
  EyeOff,
  LogOut,
  ChevronDown,
  Cpu,
  Sun,
  Moon,
  BatteryCharging,
  BatteryFull,
  BatteryMedium,
  BatteryLow,
  Bell,
  BellRing,
  KeyRound,
  Crown,
  Search,
  Compass,
  PlayCircle,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { SupportButton } from './SupportButton.tsx';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { useAgentUiState } from '../../agent/uiStateManager.ts';
import { getCompanionEdition, getMemberCompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import {
  enableBackgroundPushNotifications,
  getNotificationPermissionState,
  type PushPermissionState,
} from '../../utils/pushNotifications.ts';

interface NavbarProps {
  currentTab: string;
  immersive?: boolean;
  // 桌面侧栏可见时，顶栏不再重复渲染品牌（侧栏已带 logo），避免左上角两套 logo 重叠
  desktopSidebarVisible?: boolean;
  onSelectTab: (tab: string) => void;
  lang: Language;
  onSelectLang: (lang: Language) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  currentUser: User | null;
  onOpenProfile: () => void;
  // 2026-12-11 全开放定版：点 logo 按身份分流进私人空间（游客只见登录薄层）
  onOpenPrivateSpace?: () => void;
  onOpenSecurity?: () => void;
  onOpenBossKeys?: () => void;
  onLogout: () => void;
  onOpenOnboarding: () => void;
  onToggleLocationPrivacy: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenBook?: (bookId: string) => void;
  onOpenKnowledge?: (nodeId: string) => void;
  onReplayIntro?: () => void;
  onOpenCommand?: () => void;
}

const SUBPAGE_TITLES: Record<string, { zh: string; en: string; ar: string }> = {
  library: { zh: '书库', en: 'Library', ar: 'المكتبة' },
  'arabic-learning': { zh: '语言中心', en: 'Language Center', ar: 'مركز اللغات' },
  interpreter: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' },
  aihub: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' },
  chat: { zh: '通讯中心', en: 'Messages', ar: 'التواصل' },
  venus: { zh: '媒体空间', en: 'Media', ar: 'الوسائط' },
  media: { zh: '媒体空间', en: 'Media', ar: 'الوسائط' },
  research: { zh: '研究中心', en: 'Research', ar: 'البحث' },
  knowledge: { zh: '知识星图', en: 'Knowledge', ar: 'المعرفة' },
  browser: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' },
  'one-search': { zh: '搜索中心', en: 'Search', ar: 'البحث' },
  'one-web': { zh: '浏览器', en: 'Browser', ar: 'المتصفح' },
  feed: { zh: '全球动态', en: 'Feed', ar: 'الأخبار' },
  saturn: { zh: '影音空间', en: 'Cinema', ar: 'السينما' },
  mercury: { zh: '全网探索', en: 'Explore', ar: 'استكشاف' },
  moon: { zh: '天文观星', en: 'Observatory', ar: 'المرصد' },
  academy: { zh: '学院', en: 'Academy', ar: 'الأكاديمية' },
  network: { zh: '网络中心', en: 'Network', ar: 'الشبكة' },
  brand: { zh: '品牌理念', en: 'Brand', ar: 'الهوية' },
  settings: { zh: '设置与安全', en: 'Settings', ar: 'الإعدادات' },
  profile: { zh: '个人主页', en: 'Profile', ar: 'الملف' },
  call: { zh: '实时通话', en: 'Calls', ar: 'المكالمات' },
};

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  immersive = false,
  desktopSidebarVisible = false,
  onSelectTab,
  lang,
  onSelectLang,
  theme = 'light',
  onToggleTheme,
  currentUser,
  onOpenProfile,
  onOpenPrivateSpace,
  onOpenSecurity,
  onOpenBossKeys,
  onLogout,
  onOpenOnboarding,
  onToggleLocationPrivacy,
  onReplayIntro,
  onOpenCommand,
}) => {
  const isGardenHome = currentTab === 'globe';
  // 002 粉色范围定版：最上面顶栏（时间/温度/个人账号）不要粉色，恢复原来的颜色
  const pinkTheme = false;
  // 002 专属模块名（只改她看到的页面标题）
  const isWife002 = currentUser?.memberNumber === '00002';
  // 定制账号的个人头像用对方的伴侣形象（001 头像=成成、AI=晓晓；002 头像=晓晓、AI=成成）
  const crossAvatarMember = currentUser?.memberNumber === '00001' ? '00002' : currentUser?.memberNumber === '00002' ? '00001' : undefined;
  const memberGender = (() => { try { return localStorage.getItem('eo-member-companion-gender') === 'boy' ? 'boy' as const : 'girl' as const; } catch { return 'girl' as const; } })();
  const companionEdition = crossAvatarMember
    ? getCompanionEdition(crossAvatarMember)
    : (!currentUser?.isBoss ? getMemberCompanionEdition(memberGender) : null);
  const companionAvatarSrc = companionEdition?.avatarSrc;
  // 用户自己换的头像优先（个人中心上传）；没换过才用伴侣形象
  const customAvatar = currentUser?.avatar?.startsWith('/api/messenger/avatar/') ? currentUser.avatar : undefined;
  const displayAvatar = customAvatar || companionAvatarSrc || currentUser?.avatar;
  const agentSnap = useAgentUiState();
  const isGardenDay = agentSnap.gardenDaylight > 0.44;
  const t = translations[lang] || translations.zh;
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [batteryState, setBatteryState] = useState<{ level: number; charging: boolean } | null>(null);
  const [pushPerm, setPushPerm] = useState<PushPermissionState>(() => getNotificationPermissionState());
  const [pushToast, setPushToast] = useState<string | null>(null);

  const langMenuRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const handleEnablePush = async () => {
    const res = await enableBackgroundPushNotifications();
    setPushPerm(res.permission);
    if (res.ok) {
      setPushToast(lang === 'zh' ? '后台来电与消息推送已开启' : 'Background alerts enabled');
    } else if (res.error) {
      setPushToast(res.error);
    }
    window.setTimeout(() => setPushToast(null), 4200);
  };

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (type: string, listener: () => void) => void;
        removeEventListener: (type: string, listener: () => void) => void;
      }>;
    };
    if (typeof nav?.getBattery !== 'function') return;

    let cancelled = false;
    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener: (type: string, listener: () => void) => void;
      removeEventListener: (type: string, listener: () => void) => void;
    } | null = null;

    const updateBattery = () => {
      if (!batteryObj || cancelled) return;
      setBatteryState({
        level: Math.round(batteryObj.level * 100),
        charging: Boolean(batteryObj.charging),
      });
    };

    nav
      .getBattery()
      .then((bat) => {
        if (cancelled) return;
        batteryObj = bat;
        updateBattery();
        bat.addEventListener('levelchange', updateBattery);
        bat.addEventListener('chargingchange', updateBattery);
      })
      .catch(() => {
        // Ignore if blocked by browser policy
      });

    return () => {
      cancelled = true;
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', updateBattery);
        batteryObj.removeEventListener('chargingchange', updateBattery);
      }
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (langMenuRef.current && !langMenuRef.current.contains(target)) {
        setLangMenuOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setUserDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setUserDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const languages: { code: Language; label: string }[] = [
    { code: 'zh', label: '中文' },
    { code: 'en', label: 'English' },
    { code: 'ar', label: 'العربية' },
    { code: 'es', label: 'Español' },
    { code: 'fr', label: 'Français' },
    { code: 'ru', label: 'Русский' },
  ];

  if (isGardenHome && immersive) {
    return null;
  }

  // Boss 2026-12-01 更正：顶栏玻璃必须保留（不要去玻璃色），且玻璃要与朱砂融合。
  // 顶部清晰靠状态栏跟主题+安全区统一解决，不靠改实色；顶栏恢复 i2-glass 玻璃，
  // 朱砂融合由 .one-topbar 的朱砂微洗+朱砂发丝边实现（见 index.css）。粉色分支不变。
  const headerSurface = pinkTheme
    ? 'border-b border-slate-300/35 bg-[#5c1f3d]/95 text-slate-50'
    : 'i2-glass border-b text-[var(--i2-text)]';

  const navItemHover = pinkTheme
    ? 'hover:bg-slate-300/[0.18] text-slate-50'
    : 'hover:bg-[var(--i2-fill-secondary)] text-[var(--i2-text)]';

  const subtleBorderBtn = pinkTheme
    ? 'border-slate-300/35 bg-slate-400/18 text-slate-50 hover:bg-slate-400/28'
    : 'border-[var(--i2-border)] bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] hover:bg-[var(--i2-fill)]';

  return (
    <>
      {pushToast && (
        <div className="i2-glass-strong fixed top-[calc(var(--one-topbar-h)+0.25rem+var(--one-safe-top))] right-4 z-[70] max-w-xs rounded-lg border px-3.5 py-2.5 text-xs text-[var(--i2-text)]">
          {pushToast}
        </div>
      )}
      {/* Unified Floating Clear-Glass Top Header Bar — single-row 3-zone grid */}
      <header
        className={`one-topbar eo-original-vars i2-vars-original fixed inset-x-0 top-0 z-[55] pointer-events-auto transition-colors duration-300 pt-[calc(var(--one-safe-top)+6px)] ${headerSurface}`}
      >
        <div className="mx-auto grid h-12 sm:h-[52px] lg:h-[56px] w-full max-w-[1440px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 pl-[max(0.75rem,var(--one-safe-left))] pr-[max(0.75rem,var(--one-safe-right))] sm:pl-[max(1.25rem,var(--one-safe-left))] sm:pr-[max(1.25rem,var(--one-safe-right))] lg:pl-[max(2rem,var(--one-safe-left))] lg:pr-[max(2rem,var(--one-safe-right))]">
          {/* Column 1 (Left): Brand Medallion + Clear Back to ONE Home on Subpages */}
          <div className="flex min-w-0 items-center gap-2 justify-self-start">
              <button
                type="button"
                onClick={() => {
                  if (onOpenPrivateSpace) onOpenPrivateSpace();
                  else { onSelectTab('globe'); window.dispatchEvent(new Event('one-garden-reset-view')); }
                }}
                title={lang === 'zh' ? '私人空间' : 'Private Space'}
                className={`flex h-9 items-center gap-2 rounded-lg px-1.5 sm:px-2 transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer shrink-0 ${desktopSidebarVisible ? 'lg:hidden' : ''} ${navItemHover}`}
              >
                <ParadiseBrandEmblem
                  surface="garden-night"
                  variant="medallion"
                  size={22}
                />
                <span className="qh-brand hidden sm:inline whitespace-nowrap text-[13px]">
                  ONE
                </span>
                <span className="qh-sealmark hidden sm:inline-flex" aria-hidden="true">独一</span>
              </button>
              {!isGardenHome && (
                <button
                  type="button"
                  onClick={() => onSelectTab('globe')}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${subtleBorderBtn}`}
                  aria-label={lang === 'ar' ? 'العودة إلى الرئيسية ONE' : lang === 'en' ? 'Back to ONE Home' : '返回 ONE 主页'}
                >
                  <ArrowLeft className="h-3.5 w-3.5 qi-flip-rtl shrink-0" />
                  <span className="hidden xs:inline sm:inline">
                    {lang === 'ar' ? 'الرئيسية ONE' : lang === 'en' ? 'ONE Home' : '返回 ONE'}
                  </span>
                </button>
              )}
              <nav aria-label={lang === 'en' ? 'Quick portals' : '快捷直达'} className="hidden xl:flex items-center gap-1 ms-1">
                <button
                  type="button"
                  onClick={() => onSelectTab('research')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    currentTab === 'research' ? 'text-[var(--i2-brand)] bg-[var(--i2-brand-soft)]' : navItemHover
                  }`}
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'ar' ? 'البحث' : lang === 'en' ? 'Research' : '研究'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab('media')}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    currentTab === 'media' || currentTab === 'venus' ? 'text-[var(--i2-brand)] bg-[var(--i2-brand-soft)]' : navItemHover
                  }`}
                >
                  <PlayCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'ar' ? 'الوسائط' : lang === 'en' ? 'Media' : '媒体'}</span>
                </button>
              </nav>
          </div>

          {/* Column 2 (Center): Live Clock/Weather Slot on Home; Crisp Title inside Sub-Modules */}
          <div className="flex min-w-0 items-center justify-center justify-self-center">
            {isGardenHome ? (
              <div
                id="navbar-center-slot"
                className="flex min-w-0 items-center justify-center"
              />
            ) : (
              <>
                {SUBPAGE_TITLES[currentTab] && (
                  <h1 className="qh-serif truncate max-w-[10rem] sm:max-w-[16rem] lg:max-w-[24rem] text-center text-[13.5px] sm:text-sm font-semibold tracking-tight text-[var(--i2-text)]">
                    {lang === 'ar'
                      ? SUBPAGE_TITLES[currentTab].ar
                      : lang === 'en'
                        ? SUBPAGE_TITLES[currentTab].en
                        : isWife002
                          ? ({ library: '书库', 'arabic-learning': '语言中心', chat: '通讯中心', venus: '媒体空间', media: '媒体空间', research: '研究中心' } as Record<string, string>)[currentTab] || SUBPAGE_TITLES[currentTab].zh
                          : SUBPAGE_TITLES[currentTab].zh}
                  </h1>
                )}
              </>
            )}
          </div>

          {/* Column 3 (Right): Clean Integrated Utilities & Profile Avatar */}
          <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-1.5">
            {onOpenCommand && (
              <button
                type="button"
                onClick={onOpenCommand}
                title={lang === 'zh' ? '全站统一搜索 (⌘K)' : 'Unified Search (⌘K)'}
                aria-label={lang === 'zh' ? '全站搜索' : 'Unified Search'}
                className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors cursor-pointer shrink-0 ${subtleBorderBtn}`}
              >
                <Search className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden md:inline whitespace-nowrap">
                  {lang === 'ar' ? 'بحث' : lang === 'en' ? 'Search' : '搜索'}
                </span>
                <kbd className="hidden lg:inline font-mono text-[10px] opacity-65">⌘K</kbd>
              </button>
            )}

            {currentUser?.isBoss && onOpenBossKeys && (
              <button
                type="button"
                onClick={onOpenBossKeys}
                title={lang === 'zh' ? 'Boss 钥匙码管理（生成 1月/2月/3月/1年解锁码）' : 'Boss Unlock Key Manager'}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-[var(--color-one-gold)] bg-[var(--color-one-gold-soft)] px-2.5 text-[11.5px] font-semibold text-[var(--color-one-gold)] transition hover:bg-[var(--i2-fill)] active:scale-[0.96] cursor-pointer shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5 text-[var(--color-one-gold)] shrink-0" />
                <span className="whitespace-nowrap">{lang === 'en' ? 'Keys' : '钥匙码'}</span>
              </button>
            )}


            {currentUser && (
              <button
                type="button"
                onClick={() => void handleEnablePush()}
                title={
                  pushPerm === 'granted'
                    ? lang === 'zh' ? '后台来电与消息推送已启用（点击测试推送）' : 'Background alerts active'
                    : lang === 'zh' ? '开启后台来电与消息推送通知' : 'Enable background call & message alerts'
                }
                aria-label="Enable background notifications"
                className={`flex h-9 w-9 items-center justify-center rounded-lg transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer ${navItemHover}`}
              >
                {pushPerm === 'granted' ? (
                  <BellRing className="h-4 w-4 text-[var(--i2-brand)]" />
                ) : (
                  <Bell className="h-4 w-4 text-[var(--i2-text-secondary)]" />
                )}
              </button>
            )}

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                title={theme === 'dark' ? (lang === 'zh' ? '切换浅色' : 'Switch to light') : (lang === 'zh' ? '切换深色' : 'Switch to dark')}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className={`flex h-9 w-9 items-center justify-center rounded-lg transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer ${navItemHover}`}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4 text-[var(--color-one-gold)]" /> : <Moon className="h-4 w-4 text-[var(--i2-text-secondary)]" />}
              </button>
            )}

            {/* 支持：深浅切换旁边，点开赞赏码（2026-12-15 定版） */}
            <SupportButton lang={lang} />

            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={langMenuOpen}
                aria-haspopup="menu"
                onClick={() => { setLangMenuOpen(v => !v); setUserDropdownOpen(false); }}
                className={`flex h-9 items-center gap-0.5 rounded-lg px-2 text-[11px] font-medium transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer ${navItemHover}`}
              >
                <span className="uppercase">{lang}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
              {langMenuOpen && (
                <div role="menu" className="i2-glass-strong absolute right-0 z-[60] mt-2 w-40 rounded-lg border py-1.5 text-[var(--i2-text)]">
                  {languages.map(l => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => { onSelectLang(l.code); setLangMenuOpen(false); }}
                      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs cursor-pointer ${
                        lang === l.code
                          ? 'text-[var(--i2-brand)] font-semibold'
                          : 'text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)]'
                      }`}
                    >
                      <span>{l.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {currentUser ? (
              <div ref={userMenuRef} className="relative">
                <button
                  type="button"
                  aria-expanded={userDropdownOpen}
                  aria-haspopup="menu"
                  onClick={() => { setUserDropdownOpen(v => !v); setLangMenuOpen(false); }}
                  className={`flex h-9 items-center gap-2 rounded-lg px-1.5 sm:px-2 transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] cursor-pointer ${navItemHover}`}
                  title={currentUser.displayName}
                >
                  <span className="relative h-6 w-6 sm:h-7 sm:w-7 shrink-0">
                    {companionEdition && !customAvatar ? (
                      <CompanionAvatar edition={companionEdition} size={28} phase="idle" />
                    ) : (
                      <img src={displayAvatar} alt={currentUser.displayName} className="h-full w-full rounded-full object-cover ring-1 ring-[var(--i2-border-strong)]" />
                    )}
                  </span>
                  <span className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} max-w-[84px] truncate text-xs font-medium`}>
                    {currentUser.displayName}
                  </span>
                  <ChevronDown className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} h-3 w-3 opacity-65`} />
                </button>
                {userDropdownOpen && (
                  <div role="menu" className="i2-glass-strong absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-lg border py-2 text-xs text-[var(--i2-text)]">
                    <div className="mb-1 flex items-center gap-2.5 border-b border-[var(--i2-separator)] px-3.5 py-2.5">
                      {companionEdition && !customAvatar ? (
                        <CompanionAvatar edition={companionEdition} size={36} phase="idle" />
                      ) : (
                        <img src={displayAvatar} alt={currentUser.displayName} className="h-9 w-9 rounded-full object-cover shrink-0 ring-1 ring-[var(--i2-border-strong)]" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="block font-semibold text-[var(--i2-text)] truncate">{currentUser.displayName}</span>
                          {currentUser.isBoss && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-[var(--color-one-gold-soft)] border border-[var(--color-one-gold)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-one-gold)] shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              BOSS
                            </span>
                          )}
                        </div>
                        <span className="block text-[11px] font-mono text-[var(--i2-text-secondary)] truncate">
                          {currentUser.isBoss
                            ? 'BOSS · 主控账号'
                            : `NO. ${currentUser.memberNumber || currentUser.earthId || '00002'}${
                                currentUser.accessExpiresAt
                                  ? new Date(currentUser.accessExpiresAt).getFullYear() >= 9999
                                    ? ` · ${lang === 'en' ? 'Permanent' : '永久账号'}`
                                    : ` · ${lang === 'en' ? 'Valid until' : '有效期至'} ${new Date(currentUser.accessExpiresAt).toLocaleDateString()}`
                                  : ''
                              }`}
                        </span>
                      </div>
                    </div>
                    {currentUser.isBoss && onOpenBossKeys && (
                      <button
                        type="button"
                        onClick={() => { setUserDropdownOpen(false); onOpenBossKeys(); }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--color-one-gold)] font-semibold hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                      >
                        <KeyRound className="h-4 w-4" />
                        <span>{lang === 'en' ? 'Boss Unlock Key Manager' : 'Boss 钥匙码管理（生成解锁码）'}</span>
                      </button>
                    )}
                    <PWAInstallButton lang={lang} variant="menu-item" onActionDone={() => setUserDropdownOpen(false)} />
                    <button type="button" onClick={() => { setUserDropdownOpen(false); void handleEnablePush(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      <BellRing className="h-4 w-4 text-[var(--i2-brand)]" />
                      <span>{pushPerm === 'granted' ? (lang === 'zh' ? '后台来电/消息通知（测试）' : 'Test Background Alerts') : (lang === 'zh' ? '开启后台来电与消息推送' : 'Enable Push Alerts')}</span>
                    </button>
                    {onToggleTheme && (
                      <button type="button" onClick={() => { onToggleTheme(); setUserDropdownOpen(false); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                        {theme === 'dark' ? <Sun className="h-4 w-4 text-[var(--color-one-gold)]" /> : <Moon className="h-4 w-4 text-[var(--i2-text-secondary)]" />}
                        <span>{theme === 'dark' ? (lang === 'zh' ? '切换浅色' : 'Arctic Light Glass') : (lang === 'zh' ? '切换深色' : 'Obsidian Dark Glass')}</span>
                      </button>
                    )}
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenProfile(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      <UserIcon className="h-4 w-4" />
                      <span>{t.myProfile || 'Profile'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenOnboarding(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      <MapPin className="h-4 w-4" />
                      <span>{lang === 'zh' ? '编辑个人坐标' : lang === 'ar' ? 'تعديل الموقع' : 'Edit Location'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onToggleLocationPrivacy(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      {currentUser.location?.isPublic ? <Eye className="h-4 w-4 text-[var(--i2-success)]" /> : <EyeOff className="h-4 w-4 text-[var(--i2-text-tertiary)]" />}
                      <span>{currentUser.location?.isPublic ? t.locationPublic : t.locationPrivate}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenSecurity?.(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--i2-text)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      <ShieldCheck className="h-4 w-4" />
                      <span>{lang === 'zh' ? '账户、安全与系统健康' : 'Account, Security & Health'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onLogout(); }} className="mt-1 flex w-full items-center gap-2.5 border-t border-[var(--i2-separator)] px-3.5 py-2.5 text-[var(--i2-danger)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer">
                      <LogOut className="h-4 w-4" />
                      <span>{t.logOut || 'Log out'}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : null /* 2026-12-11 游客藏登录入口：顶栏不再显示 Sign in，登录只走 logo 私人空间入口 */}
          </div>
        </div>
      </header>

    </>
  );
};

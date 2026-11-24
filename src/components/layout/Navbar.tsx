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
  Sparkles,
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
  Film,
  MessageCircle,
} from 'lucide-react';
import { CORE_PILLAR_NAV } from '../globe/globeNav.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import { useAgentUiState } from '../../agent/uiStateManager.ts';
import {
  enableBackgroundPushNotifications,
  getNotificationPermissionState,
  type PushPermissionState,
} from '../../utils/pushNotifications.ts';

interface NavbarProps {
  currentTab: string;
  immersive?: boolean;
  onSelectTab: (tab: string) => void;
  lang: Language;
  onSelectLang: (lang: Language) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  currentUser: User | null;
  onOpenProfile: () => void;
  onOpenAuth: () => void;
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
  onOpenPromoFilm?: () => void;
  unreadCommCount?: number;
  onOpenCommCenter?: () => void;
  commWidgetSlot?: React.ReactNode;
}

const SUBPAGE_TITLES: Record<string, { zh: string; en: string; ar: string }> = {
  library: { zh: '图书馆', en: 'Library', ar: 'المكتبة' },
  'arabic-learning': { zh: '语言中心', en: 'Language Center', ar: 'مركز اللغات' },
  aihub: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' },
  chat: { zh: '通讯中心', en: 'Messages', ar: 'التواصل' },
  venus: { zh: '音乐中心', en: 'Music', ar: 'الموسيقى' },
  knowledge: { zh: '知识星图', en: 'Knowledge', ar: 'المعرفة' },
  browser: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' },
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
  onSelectTab,
  lang,
  onSelectLang,
  theme = 'light',
  onToggleTheme,
  currentUser,
  onOpenProfile,
  onOpenAuth,
  onOpenSecurity,
  onOpenBossKeys,
  onLogout,
  onOpenOnboarding,
  onToggleLocationPrivacy,
  onReplayIntro,
  onOpenPromoFilm,
  unreadCommCount = 0,
  onOpenCommCenter,
  commWidgetSlot,
}) => {
  const isGardenHome = currentTab === 'globe';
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

  const languages: { code: Language; label: string; flag: string }[] = [
    { code: 'zh', label: '中文', flag: '🇨🇳' },
    { code: 'en', label: 'English', flag: '🇺🇸' },
    { code: 'ar', label: 'العربية', flag: '🇯🇴' },
    { code: 'es', label: 'Español', flag: '🇪🇸' },
    { code: 'fr', label: 'Français', flag: '🇫🇷' },
    { code: 'ru', label: 'Русский', flag: '🇷🇺' },
  ];

  if (isGardenHome && immersive) {
    return null;
  }

  const headerSurface = isGardenHome
    ? isGardenDay
      ? 'border-b border-sky-300/20 bg-[#061122]/48 text-[#eef6ff] backdrop-blur-xl'
      : 'border-b border-sky-300/18 bg-[#050c1a]/62 text-[#eef6ff] backdrop-blur-xl'
    : 'border-b border-sky-900/12 dark:border-sky-300/18 bg-[#eaf3fd]/76 dark:bg-[#061020]/68 backdrop-blur-2xl text-[#0b192c] dark:text-[#eef6ff]';

  const navItemHover = isGardenHome
    ? 'hover:bg-sky-300/[0.14] text-[#eef6ff]'
    : 'hover:bg-sky-500/[0.1] dark:hover:bg-sky-300/[0.12] text-[#0b192c] dark:text-[#eef6ff]';

  const subtleBorderBtn = isGardenHome
    ? 'border-sky-300/22 bg-sky-400/12 text-[#eef6ff] hover:bg-sky-400/22'
    : 'border-sky-900/14 dark:border-sky-300/20 bg-white/65 dark:bg-sky-400/10 text-[#0b192c] dark:text-[#eef6ff] hover:bg-white/85 dark:hover:bg-sky-400/18';

  return (
    <>
      {pushToast && (
        <div className="fixed top-[calc(3.6rem+env(safe-area-inset-top))] right-4 z-[70] max-w-xs rounded-2xl border border-sky-300/28 bg-[#061224]/88 px-3.5 py-2.5 text-xs text-sky-100 shadow-2xl backdrop-blur-2xl">
          {pushToast}
        </div>
      )}
      {/* Unified Floating Cool Glassmorphic Top Header Bar — single-row 3-zone grid */}
      <header
        className={`fixed inset-x-0 top-0 z-[55] pointer-events-auto transition-colors duration-300 pt-[env(safe-area-inset-top)] ${headerSurface}`}
        style={{ WebkitBackdropFilter: 'blur(20px)' }}
      >
        <div className="mx-auto grid h-12 sm:h-[52px] w-full max-w-[1440px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 sm:px-5">
          {/* Column 1 (Left): Brand Medallion on Home; Single Return-Home Control inside Sub-Modules */}
          <div className="flex min-w-0 items-center justify-self-start">
            {isGardenHome ? (
              <button
                type="button"
                onClick={() => {
                  onSelectTab('globe');
                  window.dispatchEvent(new Event('one-garden-reset-view'));
                }}
                title={lang === 'zh' ? 'EARTH ONE 主页' : 'EARTH ONE Home'}
                className={`flex h-9 items-center gap-2 rounded-lg px-1.5 sm:px-2 transition-colors active:scale-[0.98] cursor-pointer shrink-0 ${navItemHover}`}
              >
                <ParadiseBrandEmblem
                  surface="garden-night"
                  variant="medallion"
                  size={22}
                />
                <span className="hidden sm:inline whitespace-nowrap text-[11.5px] font-semibold tracking-[0.15em]">
                  EARTH ONE
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectTab('globe')}
                title={lang === 'zh' ? '返回主界面' : 'Return Home'}
                className={`flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-[12px] font-medium transition-colors active:scale-[0.98] cursor-pointer shrink-0 ${subtleBorderBtn}`}
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">
                  {lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : '返回主页'}
                </span>
              </button>
            )}
          </div>

          {/* Column 2 (Center): Live Clock/Weather Slot on Home; Unified 4-Pillar Nav Bar (Desktop) & Crisp Title (Mobile) inside Sub-Modules */}
          <div className="flex min-w-0 items-center justify-center justify-self-center">
            {isGardenHome ? (
              <div
                id="navbar-center-slot"
                className="flex min-w-0 items-center justify-center"
              />
            ) : (
              <>
                <nav
                  aria-label={lang === 'zh' ? '核心功能导航' : 'Primary feature navigation'}
                  className="hidden md:flex items-center gap-1 rounded-xl border border-sky-900/10 dark:border-sky-300/18 bg-white/55 dark:bg-[#071428]/70 p-1"
                >
                  {CORE_PILLAR_NAV.map((item) => {
                    const Icon = item.icon;
                    const active = currentTab === item.tab;
                    const labelText =
                      lang === 'ar' ? item.labelAr : lang === 'en' ? item.labelEn : item.labelZh;
                    return (
                      <button
                        key={item.tab}
                        type="button"
                        onClick={() => onSelectTab(item.tab)}
                        aria-current={active ? 'page' : undefined}
                        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-600 text-white dark:bg-sky-400/22 dark:text-sky-200 shadow-xs'
                            : 'text-[#28405c] dark:text-slate-300 hover:bg-sky-500/10 dark:hover:bg-sky-300/10 hover:text-[#0b192c] dark:hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{labelText}</span>
                      </button>
                    );
                  })}
                </nav>
                {SUBPAGE_TITLES[currentTab] && (
                  <h1 className="md:hidden truncate max-w-[9.5rem] sm:max-w-[14rem] text-center text-[13.5px] font-semibold tracking-tight text-[#0b192c] dark:text-[#eef6ff]">
                    {lang === 'ar'
                      ? SUBPAGE_TITLES[currentTab].ar
                      : lang === 'en'
                        ? SUBPAGE_TITLES[currentTab].en
                        : SUBPAGE_TITLES[currentTab].zh}
                  </h1>
                )}
              </>
            )}
          </div>

          {/* Column 3 (Right): Clean Integrated Utilities & Profile Avatar */}
          <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-1.5">
            {batteryState && (
              <div
                title={
                  batteryState.charging
                    ? lang === 'zh'
                      ? `正在充电 · ${batteryState.level}%`
                      : `Charging · ${batteryState.level}%`
                    : lang === 'zh'
                      ? `设备电量 ${batteryState.level}%`
                      : `Battery ${batteryState.level}%`
                }
                aria-label={`Battery ${batteryState.level}%${batteryState.charging ? ' charging' : ''}`}
                className={`${isGardenHome ? 'hidden lg:flex' : 'hidden sm:flex'} h-8 items-center gap-1 px-2 text-[11px] font-medium tabular-nums opacity-85`}
              >
                {batteryState.charging ? (
                  <BatteryCharging className="h-4 w-4 text-cyan-400" />
                ) : batteryState.level >= 70 ? (
                  <BatteryFull className="h-4 w-4 text-sky-400" />
                ) : batteryState.level >= 25 ? (
                  <BatteryMedium className="h-4 w-4 opacity-80" />
                ) : (
                  <BatteryLow className="h-4 w-4 text-rose-400" />
                )}
                <span className="hidden md:inline">{batteryState.level}%</span>
              </div>
            )}

            {onOpenPromoFilm && (
              <button
                type="button"
                onClick={onOpenPromoFilm}
                title={lang === 'en' ? 'Watch Official Promo Film' : '观看官方高清宣传片'}
                className={`flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors active:scale-[0.97] cursor-pointer shrink-0 ${subtleBorderBtn}`}
              >
                <Film className="h-3.5 w-3.5 shrink-0 text-sky-500 dark:text-sky-300" />
                <span className="whitespace-nowrap">
                  {lang === 'en' ? 'Film' : '宣传片'}
                </span>
              </button>
            )}

            {currentUser?.isBoss && onOpenBossKeys && (
              <button
                type="button"
                onClick={onOpenBossKeys}
                title={lang === 'zh' ? 'Boss 钥匙码管理（生成 1月/2月/3月/1年解锁码）' : 'Boss Unlock Key Manager'}
                className="flex h-8 sm:h-9 items-center gap-1.5 rounded-lg border border-amber-300/40 bg-amber-400/16 px-2.5 text-[11.5px] font-semibold text-amber-700 dark:text-amber-200 transition hover:bg-amber-400/26 active:scale-[0.97] cursor-pointer shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-300 shrink-0" />
                <span className="whitespace-nowrap">{lang === 'en' ? 'Keys' : '钥匙码'}</span>
              </button>
            )}

            {currentUser && (
              commWidgetSlot ? (
                commWidgetSlot
              ) : (
                <button
                  type="button"
                  onClick={() => (onOpenCommCenter ? onOpenCommCenter() : onSelectTab('chat'))}
                  title={
                    unreadCommCount > 0
                      ? lang === 'zh'
                        ? `通讯中心（${unreadCommCount} 条未读消息）`
                        : `Messages (${unreadCommCount} unread)`
                      : lang === 'zh'
                        ? '打开通讯中心'
                        : 'Open Messages'
                  }
                  aria-label={unreadCommCount > 0 ? `Messages (${unreadCommCount} unread)` : 'Open Messages'}
                  className={`relative flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg transition-colors active:scale-[0.96] cursor-pointer ${navItemHover}`}
                >
                  <MessageCircle className={`h-4 w-4 ${unreadCommCount > 0 ? 'text-sky-400' : ''}`} />
                  {unreadCommCount > 0 && (
                    <span
                      data-testid="navbar-unread-badge"
                      className="absolute -right-0.5 -top-0.5 inline-flex min-w-[16px] h-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-bold leading-none text-white tabular-nums shadow-[0_2px_6px_rgba(244,63,94,0.6)]"
                    >
                      {unreadCommCount > 99 ? '99+' : unreadCommCount}
                    </span>
                  )}
                </button>
              )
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
                className={`flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg transition-colors active:scale-[0.96] cursor-pointer ${navItemHover}`}
              >
                {pushPerm === 'granted' ? (
                  <BellRing className="h-4 w-4 text-sky-400" />
                ) : (
                  <Bell className="h-4 w-4 text-sky-300/85" />
                )}
              </button>
            )}

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                title={theme === 'dark' ? (lang === 'zh' ? '切换冰晶亮色玻璃' : 'Switch to Arctic Light Glass') : (lang === 'zh' ? '切换深空暗色玻璃' : 'Switch to Obsidian Glass')}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className={`${isGardenHome ? 'hidden md:flex' : 'flex'} h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg transition-colors active:scale-[0.96] cursor-pointer ${navItemHover}`}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4 text-sky-300" /> : <Moon className="h-4 w-4 text-sky-600" />}
              </button>
            )}

            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={langMenuOpen}
                aria-haspopup="menu"
                onClick={() => { setLangMenuOpen(v => !v); setUserDropdownOpen(false); }}
                className={`flex h-8 sm:h-9 items-center gap-0.5 rounded-lg px-2 text-[11px] font-medium transition-colors active:scale-[0.97] cursor-pointer ${navItemHover}`}
              >
                <span className="uppercase">{lang}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
              {langMenuOpen && (
                <div role="menu" className="absolute right-0 z-[60] mt-2 w-40 rounded-2xl border border-sky-300/22 bg-[#eef6ff]/90 dark:bg-[#071326]/90 backdrop-blur-2xl py-1.5 shadow-2xl">
                  {languages.map(l => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => { onSelectLang(l.code); setLangMenuOpen(false); }}
                      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs cursor-pointer ${
                        lang === l.code
                          ? 'text-sky-600 dark:text-sky-300 font-semibold'
                          : 'text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10'
                      }`}
                    >
                      <span>{l.flag}</span>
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
                  className={`flex h-8 sm:h-9 items-center gap-2 rounded-lg px-1.5 sm:px-2 transition-colors active:scale-[0.97] cursor-pointer ${navItemHover}`}
                  title={currentUser.displayName}
                >
                  <span className="relative h-6 w-6 sm:h-7 sm:w-7 shrink-0">
                    <img src={currentUser.avatar} alt={currentUser.displayName} className="h-full w-full rounded-full object-cover ring-1 ring-sky-300/35" />
                  </span>
                  <span className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} max-w-[84px] truncate text-xs font-medium`}>
                    {currentUser.displayName}
                  </span>
                  <ChevronDown className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} h-3 w-3 opacity-65`} />
                </button>
                {userDropdownOpen && (
                  <div role="menu" className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-sky-300/22 bg-[#eef6ff]/92 dark:bg-[#071326]/92 backdrop-blur-2xl py-2 text-xs shadow-2xl">
                    <div className="mb-1 flex items-center gap-2.5 border-b border-sky-900/10 dark:border-sky-300/14 px-3.5 py-2.5">
                      <img src={currentUser.avatar} alt={currentUser.displayName} className="h-9 w-9 rounded-full object-cover shrink-0 ring-1 ring-sky-300/35" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="block font-semibold text-[#0b192c] dark:text-white truncate">{currentUser.displayName}</span>
                          {currentUser.isBoss && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/20 border border-amber-300/40 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              BOSS
                            </span>
                          )}
                        </div>
                        <span className="block text-[11px] font-mono text-[#3d5675] dark:text-sky-200/75 truncate">
                          {currentUser.isBoss
                            ? 'NO. 00001 · 主控账号'
                            : `NO. ${currentUser.memberNumber || currentUser.earthId || '00002'}${
                                currentUser.accessExpiresAt
                                  ? ` · ${lang === 'en' ? 'Valid until' : '有效期至'} ${new Date(currentUser.accessExpiresAt).toLocaleDateString()}`
                                  : ''
                              }`}
                        </span>
                      </div>
                    </div>
                    {currentUser.isBoss && onOpenBossKeys && (
                      <button
                        type="button"
                        onClick={() => { setUserDropdownOpen(false); onOpenBossKeys(); }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-amber-500 dark:text-amber-300 font-semibold hover:bg-amber-400/10 cursor-pointer"
                      >
                        <KeyRound className="h-4 w-4" />
                        <span>{lang === 'en' ? 'Boss Unlock Key Manager' : 'Boss 钥匙码管理（生成解锁码）'}</span>
                      </button>
                    )}
                    <PWAInstallButton lang={lang} variant="menu-item" onActionDone={() => setUserDropdownOpen(false)} />
                    <button type="button" onClick={() => { setUserDropdownOpen(false); void handleEnablePush(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                      <BellRing className="h-4 w-4 text-sky-500 dark:text-sky-300" />
                      <span>{pushPerm === 'granted' ? (lang === 'zh' ? '后台来电/消息通知（测试）' : 'Test Background Alerts') : (lang === 'zh' ? '开启后台来电与消息推送' : 'Enable Push Alerts')}</span>
                    </button>
                    {onToggleTheme && (
                      <button type="button" onClick={() => { onToggleTheme(); setUserDropdownOpen(false); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                        {theme === 'dark' ? <Sun className="h-4 w-4 text-sky-300" /> : <Moon className="h-4 w-4 text-sky-600" />}
                        <span>{theme === 'dark' ? (lang === 'zh' ? '切换冰晶亮色玻璃' : 'Arctic Light Glass') : (lang === 'zh' ? '切换深空暗色玻璃' : 'Obsidian Dark Glass')}</span>
                      </button>
                    )}
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenProfile(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                      <UserIcon className="h-4 w-4" />
                      <span>{t.myProfile || 'Profile'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenOnboarding(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                      <MapPin className="h-4 w-4" />
                      <span>{lang === 'zh' ? '编辑个人坐标' : lang === 'ar' ? 'تعديل الموقع' : 'Edit Location'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onToggleLocationPrivacy(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                      {currentUser.location?.isPublic ? <Eye className="h-4 w-4 text-cyan-500 dark:text-cyan-400" /> : <EyeOff className="h-4 w-4 text-slate-400" />}
                      <span>{currentUser.location?.isPublic ? t.locationPublic : t.locationPrivate}</span>
                    </button>
                    {onReplayIntro && (
                      <button type="button" onClick={() => { setUserDropdownOpen(false); onReplayIntro(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                        <Sparkles className="h-4 w-4" />
                        <span>{lang === 'zh' ? '重播开场仪式' : 'Replay intro'}</span>
                      </button>
                    )}
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenSecurity?.(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[#0b192c] dark:text-slate-100 hover:bg-sky-500/10 cursor-pointer">
                      <ShieldCheck className="h-4 w-4" />
                      <span>{lang === 'zh' ? '账户、安全与系统健康' : 'Account, Security & Health'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onLogout(); }} className="mt-1 flex w-full items-center gap-2.5 border-t border-sky-900/10 dark:border-sky-300/14 px-3.5 py-2.5 text-rose-500 dark:text-rose-400 hover:bg-sky-500/10 cursor-pointer">
                      <LogOut className="h-4 w-4" />
                      <span>{t.logOut || 'Log out'}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="h-8 sm:h-9 whitespace-nowrap rounded-lg bg-gradient-to-r from-sky-400 to-cyan-300 px-3 sm:px-3.5 text-[11px] sm:text-xs font-semibold text-slate-950 transition hover:brightness-110 cursor-pointer"
              >
                {t.signIn || 'Sign in'}
              </button>
            )}
          </div>
        </div>
      </header>

    </>
  );
};

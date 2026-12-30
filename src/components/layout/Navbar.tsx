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
  Bell,
  BellRing,
  KeyRound,
  Crown,
  Search,
  CalendarCheck2,
  Sun,
  Moon,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { SupportButton } from './SupportButton.tsx';
import { getCompanionEdition, getMemberCompanionEdition } from '../ai/companionEditions.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import {
  enableBackgroundPushNotifications,
  getNotificationPermissionState,
  type PushPermissionState,
} from '../../utils/pushNotifications.ts';
import { useAtelierInkState } from '../atelier/atelierInkBus.ts';
import { JarvisSwitchButton } from '../jarvis/JarvisSwitchButton.tsx';

interface NavbarProps {
  currentTab: string;
  immersive?: boolean;
  desktopSidebarVisible?: boolean;
  desktopSidebarExpanded?: boolean;
  onSelectTab: (tab: string) => void;
  lang: Language;
  onSelectLang: (lang: Language) => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  currentUser: User | null;
  onOpenProfile: () => void;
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
  onOpenPersonalOs?: () => void;
}

const SUBPAGE_TITLES: Record<string, { zh: string; en: string; ar: string }> = {
  library: { zh: '图书馆', en: 'Library', ar: 'المكتبة' },
  'arabic-learning': { zh: '语言中心', en: 'Language Center', ar: 'مركز اللغات' },
  interpreter: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' },
  aihub: { zh: 'AI 中心', en: 'AI Center', ar: 'الذكاء' },
  chat: { zh: '通讯中心', en: 'Messages', ar: 'التواصل' },
  knowledge: { zh: '知识星图', en: 'Knowledge', ar: 'المعرفة' },
  browser: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' },
  'one-search': { zh: '搜索中心', en: 'Search', ar: 'البحث' },
  'one-web': { zh: '浏览器', en: 'Browser', ar: 'المتصفح' },
  settings: { zh: '设置与安全', en: 'Settings', ar: 'الإعدادات' },
  profile: { zh: '个人主页', en: 'Profile', ar: 'الملف' },
  call: { zh: '实时通话', en: 'Calls', ar: 'المكالمات' },
  console: { zh: '控机台', en: 'Mac Console', ar: 'وحدة التحكم' },
};

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  immersive = false,
  desktopSidebarVisible = false,
  desktopSidebarExpanded = false,
  onSelectTab,
  lang,
  onSelectLang,
  theme = 'dark',
  onToggleTheme,
  currentUser,
  onOpenProfile,
  onOpenPrivateSpace,
  onOpenSecurity,
  onOpenBossKeys,
  onLogout,
  onOpenOnboarding,
  onToggleLocationPrivacy,
  onOpenCommand,
  onOpenPersonalOs,
}) => {
  const isGardenHome = currentTab === 'globe';
  const inkState = useAtelierInkState();
  const crossAvatarMember = currentUser?.memberNumber === '00001' ? '00002' : currentUser?.memberNumber === '00002' ? '00001' : undefined;
  const memberGender = (() => { try { return localStorage.getItem('eo-member-companion-gender') === 'boy' ? 'boy' as const : 'girl' as const; } catch { return 'girl' as const; } })();
  const companionEdition = crossAvatarMember
    ? getCompanionEdition(crossAvatarMember)
    : (!currentUser?.isBoss ? getMemberCompanionEdition(memberGender) : null);
  const companionAvatarSrc = companionEdition?.avatarSrc;
  const customAvatar = currentUser?.avatar?.startsWith('/api/messenger/avatar/') ? currentUser.avatar : undefined;
  const displayAvatar = customAvatar || companionAvatarSrc || currentUser?.avatar;
  const t = translations[lang] || translations.zh;
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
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

  return (
    <>
      {pushToast && (
        <div className="fixed top-[calc(var(--one-topbar-h)+0.5rem+var(--one-safe-top))] right-4 z-[70] max-w-xs border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-xs text-[var(--ink-primary)]">
          {pushToast}
        </div>
      )}
      <header
        className={`one-topbar fixed top-0 right-0 z-[55] pointer-events-auto border-b border-[var(--hairline)] text-[var(--ink-primary)] pt-[var(--one-safe-top)] transition-[left,background-color] duration-200 ease-out ${
          desktopSidebarVisible
            ? desktopSidebarExpanded
              ? 'left-0 lg:left-[224px]'
              : 'left-0 lg:left-[68px]'
            : 'left-0'
        }`}
      >
        <div className="mx-auto grid h-[54px] w-full max-w-[1440px] grid-cols-[minmax(0,auto)_minmax(0,1fr)_minmax(0,auto)] items-center gap-2 pl-[max(1rem,var(--one-safe-left))] pr-[max(1rem,var(--one-safe-right))] sm:pl-[max(1.5rem,var(--one-safe-left))] sm:pr-[max(1.5rem,var(--one-safe-right))] lg:pl-[max(1.75rem,var(--one-safe-left))] lg:pr-[max(1.75rem,var(--one-safe-right))]">
          {/* Left: Clean Brand on Home (<lg), Clean Back + Title on Mobile Subpages (<lg), Jarvis Switch */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5 justify-self-start">
            {isGardenHome ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenPrivateSpace) onOpenPrivateSpace();
                    else {
                      onSelectTab('globe');
                      window.dispatchEvent(new Event('one-garden-reset-view'));
                    }
                  }}
                  title={lang === 'zh' ? 'ONE 独一 · 私人空间' : 'ONE · Private Space'}
                  className={`flex h-9 items-center gap-1.5 cursor-pointer shrink-0 ${desktopSidebarVisible ? 'lg:hidden' : ''}`}
                >
                  <span className="atelier-serif text-[20px] font-medium tracking-[0.2em] text-[var(--ink-primary)] leading-none">
                    ONE
                  </span>
                  <span className={`atelier-vermilion-dot${inkState.isLive ? ' is-active' : ''}`} />
                </button>
                <span
                  aria-hidden="true"
                  className={`h-3.5 w-[1px] bg-[var(--hairline-strong)] shrink-0 ${desktopSidebarVisible ? 'lg:hidden' : ''}`}
                />
                <JarvisSwitchButton lang={lang} />
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onSelectTab('globe')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-1.5 text-[12.5px] tracking-[0.03em] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  aria-label={lang === 'ar' ? 'العودة إلى الرئيسية ONE' : lang === 'en' ? 'Back to Home' : '返回首页'}
                >
                  <ArrowLeft className="h-4 w-4 qi-flip-rtl shrink-0 stroke-[1.55]" />
                  <span className="hidden lg:inline">{lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : '首页'}</span>
                </button>

                {SUBPAGE_TITLES[currentTab] && (
                  <h1 className="lg:hidden atelier-serif-zh text-[15px] font-medium tracking-[0.04em] text-[var(--ink-primary)] whitespace-nowrap truncate">
                    {lang === 'ar'
                      ? SUBPAGE_TITLES[currentTab].ar
                      : lang === 'en'
                        ? SUBPAGE_TITLES[currentTab].en
                        : SUBPAGE_TITLES[currentTab].zh}
                  </h1>
                )}

                <span
                  aria-hidden="true"
                  className="hidden lg:inline-block h-3.5 w-[1px] bg-[var(--hairline-strong)] shrink-0"
                />
                <span className="hidden lg:inline-flex">
                  <JarvisSwitchButton lang={lang} />
                </span>
              </>
            )}
          </div>

          {/* Center: Clean Subpage Title on Desktop (lg+); Empty Breathing Space on Home & Mobile Subpages */}
          <div className="flex min-w-0 items-center justify-center justify-self-center">
            {!isGardenHome && SUBPAGE_TITLES[currentTab] && (
              <h1 className="hidden lg:block atelier-serif-zh text-[15px] font-normal tracking-[0.06em] text-[var(--ink-primary)] whitespace-nowrap truncate">
                {lang === 'ar'
                  ? SUBPAGE_TITLES[currentTab].ar
                  : lang === 'en'
                    ? SUBPAGE_TITLES[currentTab].en
                    : SUBPAGE_TITLES[currentTab].zh}
              </h1>
            )}
          </div>

          {/* Right: Quiet Editorial Utilities */}
          <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-2">
            {!isGardenHome && (
              <span className="inline-flex lg:hidden">
                <JarvisSwitchButton lang={lang} compact />
              </span>
            )}
            {onOpenPersonalOs && !isGardenHome && (
              <button
                type="button"
                onClick={onOpenPersonalOs}
                title={lang === 'zh' ? '个人日程与待办' : 'Schedule & Tasks'}
                aria-label={lang === 'zh' ? '个人日程' : 'Schedule & Tasks'}
                className="flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
              >
                <CalendarCheck2 className="h-3.5 w-3.5 stroke-[1.5] shrink-0" />
                <span className="hidden md:inline whitespace-nowrap tracking-[0.02em]">
                  {lang === 'ar' ? 'الجدول' : lang === 'en' ? 'Schedule' : '日程'}
                </span>
              </button>
            )}

            {onOpenCommand && (
              <button
                type="button"
                onClick={onOpenCommand}
                title={lang === 'zh' ? '全站统一搜索 (⌘K)' : 'Unified Search (⌘K)'}
                aria-label={lang === 'zh' ? '全站搜索' : 'Unified Search'}
                className="flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
              >
                <Search className="h-3.5 w-3.5 stroke-[1.5] shrink-0" />
                <kbd className="hidden lg:inline atelier-mono text-[10px] tracking-[0.04em] text-[var(--ink-archive)]">⌘K</kbd>
              </button>
            )}

            {currentUser?.isBoss && onOpenBossKeys && (
              <button
                type="button"
                onClick={onOpenBossKeys}
                title={lang === 'zh' ? 'Boss 钥匙码管理' : 'Boss Unlock Key Manager'}
                className="flex h-8 items-center gap-1 rounded-[6px] border border-[var(--hairline-strong)] px-2.5 text-[12px] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5 stroke-[1.5] shrink-0" />
                <span className="whitespace-nowrap">{lang === 'en' ? 'Keys' : '钥匙码'}</span>
              </button>
            )}

            {currentUser && (
              <button
                type="button"
                onClick={() => void handleEnablePush()}
                title={
                  pushPerm === 'granted'
                    ? lang === 'zh' ? '后台来电与消息推送已启用' : 'Background alerts active'
                    : lang === 'zh' ? '开启后台来电与消息推送通知' : 'Enable background alerts'
                }
                aria-label="Enable background notifications"
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                {pushPerm === 'granted' ? (
                  <BellRing className="h-3.5 w-3.5 stroke-[1.5] text-[var(--ink-primary)]" />
                ) : (
                  <Bell className="h-3.5 w-3.5 stroke-[1.5]" />
                )}
              </button>
            )}

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                title={theme === 'dark' ? (lang === 'en' ? 'Switch to Warm Parchment' : '切换古籍宣纸浅色') : (lang === 'en' ? 'Switch to Noir Obsidian' : '切换玄墨曜石深色')}
                aria-label={theme === 'dark' ? 'Switch to Warm Parchment' : 'Switch to Noir Obsidian'}
                className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-stone)] hover:bg-[var(--i2-fill)] hover:text-[var(--accent-brass)] transition-colors cursor-pointer shrink-0"
              >
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 stroke-[1.55]" />
                ) : (
                  <Moon className="h-3.5 w-3.5 stroke-[1.55]" />
                )}
              </button>
            )}

            <SupportButton lang={lang} />

            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={langMenuOpen}
                aria-haspopup="menu"
                onClick={() => { setLangMenuOpen((v) => !v); setUserDropdownOpen(false); }}
                className="flex h-8 items-center gap-0.5 rounded-[6px] px-2 atelier-mono text-[11px] tracking-[0.04em] text-[var(--ink-stone)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <span className="uppercase">{lang}</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>
              {langMenuOpen && (
                <div role="menu" className="absolute right-0 z-[60] mt-2 w-36 rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] py-1 text-[var(--ink-primary)] shadow-[0_12px_32px_rgba(20,20,19,0.09)]">
                  {languages.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => { onSelectLang(l.code); setLangMenuOpen(false); }}
                      className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs cursor-pointer transition-colors ${
                        lang === l.code
                          ? 'text-[var(--ink-primary)] font-medium bg-[#141413]/[0.045]'
                          : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[#141413]/[0.025]'
                      }`}
                    >
                      <span>{l.label}</span>
                      {lang === l.code && <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-vermilion)]" />}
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
                  onClick={() => { setUserDropdownOpen((v) => !v); setLangMenuOpen(false); }}
                  className="flex h-8 items-center gap-2 rounded-[6px] pl-1 pr-1.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.04] transition-colors cursor-pointer"
                  title={currentUser.displayName}
                >
                  <span className="relative h-6 w-6 shrink-0">
                    {companionEdition && !customAvatar ? (
                      <CompanionAvatar edition={companionEdition} size={24} phase="idle" />
                    ) : (
                      <img src={displayAvatar} alt={currentUser.displayName} className="h-full w-full rounded-full object-cover ring-1 ring-[var(--hairline-strong)]" />
                    )}
                  </span>
                  <span className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} max-w-[84px] truncate text-[12px] tracking-[0.02em]`}>
                    {currentUser.displayName}
                  </span>
                  <ChevronDown className={`${isGardenHome ? 'hidden lg:inline' : 'hidden md:inline'} h-3 w-3 opacity-55`} />
                </button>
                {userDropdownOpen && (
                  <div role="menu" className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-[10px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] py-2 text-xs text-[var(--ink-primary)] shadow-[0_14px_36px_rgba(20,20,19,0.1)]">
                    <div className="mb-1 flex items-center gap-2.5 border-b border-[var(--hairline)] px-3.5 py-2.5">
                      {companionEdition && !customAvatar ? (
                        <CompanionAvatar edition={companionEdition} size={34} phase="idle" />
                      ) : (
                        <img src={displayAvatar} alt={currentUser.displayName} className="h-8 w-8 rounded-full object-cover shrink-0 ring-1 ring-[var(--hairline-strong)]" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="block font-medium text-[var(--ink-primary)] truncate">{currentUser.displayName}</span>
                          {currentUser.isBoss && (
                            <span className="inline-flex items-center gap-0.5 atelier-mono text-[9.5px] tracking-[0.08em] text-[var(--accent-vermilion)] shrink-0">
                              <Crown className="w-2.5 h-2.5" />
                              BOSS
                            </span>
                          )}
                        </div>
                        <span className="block text-[10.5px] atelier-mono text-[var(--ink-archive)] truncate">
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
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--accent-vermilion)] font-medium hover:bg-[#141413]/[0.03] cursor-pointer"
                      >
                        <KeyRound className="h-3.5 w-3.5 stroke-[1.5]" />
                        <span>{lang === 'en' ? 'Boss Unlock Key Manager' : 'Boss 钥匙码管理'}</span>
                      </button>
                    )}
                    <PWAInstallButton lang={lang} variant="menu-item" onActionDone={() => setUserDropdownOpen(false)} />
                    <button type="button" onClick={() => { setUserDropdownOpen(false); void handleEnablePush(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      <BellRing className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>{pushPerm === 'granted' ? (lang === 'zh' ? '后台来电/消息通知（测试）' : 'Test Background Alerts') : (lang === 'zh' ? '开启后台来电与消息推送' : 'Enable Push Alerts')}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenProfile(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      <UserIcon className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>{t.myProfile || 'Profile'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenOnboarding(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      <MapPin className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>{lang === 'zh' ? '编辑个人坐标' : lang === 'ar' ? 'تعديل الموقع' : 'Edit Location'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onToggleLocationPrivacy(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      {currentUser.location?.isPublic ? <Eye className="h-3.5 w-3.5 stroke-[1.5]" /> : <EyeOff className="h-3.5 w-3.5 stroke-[1.5] text-[var(--ink-archive)]" />}
                      <span>{currentUser.location?.isPublic ? t.locationPublic : t.locationPrivate}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onOpenSecurity?.(); }} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-[var(--ink-primary)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      <ShieldCheck className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>{lang === 'zh' ? '账户、安全与系统健康' : 'Account, Security & Health'}</span>
                    </button>
                    <button type="button" onClick={() => { setUserDropdownOpen(false); onLogout(); }} className="mt-1 flex w-full items-center gap-2.5 border-t border-[var(--hairline)] px-3.5 py-2.5 text-[var(--accent-vermilion)] hover:bg-[#141413]/[0.03] cursor-pointer">
                      <LogOut className="h-3.5 w-3.5 stroke-[1.5]" />
                      <span>{t.logOut || 'Log out'}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </header>
    </>
  );
};

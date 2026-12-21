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

interface NavbarProps {
  currentTab: string;
  immersive?: boolean;
  desktopSidebarVisible?: boolean;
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
};

const COMPACT_NAV_TABS: { tab: string; zh: string; en: string; ar: string; authOnly?: boolean }[] = [
  { tab: 'globe', zh: '首页', en: 'Home', ar: 'الرئيسية' },
  { tab: 'aihub', zh: 'AI', en: 'AI', ar: 'ذكاء' },
  { tab: 'interpreter', zh: '翻译', en: 'Translate', ar: 'ترجمة' },
  { tab: 'arabic-learning', zh: '语言', en: 'Language', ar: 'لغة' },
  { tab: 'library', zh: '书库', en: 'Library', ar: 'مكتبة' },
  { tab: 'chat', zh: '通讯', en: 'Chat', ar: 'تواصل', authOnly: true },
];

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  immersive = false,
  desktopSidebarVisible = false,
  onSelectTab,
  lang,
  onSelectLang,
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

  const visibleCompactTabs = COMPACT_NAV_TABS.filter((item) => !item.authOnly || Boolean(currentUser));

  return (
    <>
      {pushToast && (
        <div className="fixed top-[calc(var(--one-topbar-h)+0.5rem+var(--one-safe-top))] right-4 z-[70] max-w-xs border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-3.5 py-2.5 text-xs text-[var(--ink-primary)]">
          {pushToast}
        </div>
      )}
      <header
        className="one-topbar fixed inset-x-0 top-0 z-[55] pointer-events-auto border-b border-[var(--hairline)] bg-[rgba(244,243,238,0.92)] backdrop-blur-md text-[var(--ink-primary)] pt-[var(--one-safe-top)] transition-colors"
      >
        <div className="mx-auto grid h-[54px] w-full max-w-[1440px] grid-cols-[minmax(0,auto)_minmax(0,1fr)_minmax(0,auto)] items-center gap-2 pl-[max(1rem,var(--one-safe-left))] pr-[max(1rem,var(--one-safe-right))] sm:pl-[max(1.5rem,var(--one-safe-left))] sm:pr-[max(1.5rem,var(--one-safe-right))] lg:pl-[max(2rem,var(--one-safe-left))] lg:pr-[max(2rem,var(--one-safe-right))]">
          {/* Left: Atelier ONE Wordmark + Live Vermilion Dot + Quiet Back Link */}
          <div className="flex min-w-0 items-center gap-3 justify-self-start">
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
              className={`flex h-9 items-center gap-2 cursor-pointer shrink-0 ${desktopSidebarVisible ? 'lg:hidden' : ''}`}
            >
              <span className="atelier-serif text-[21px] font-medium tracking-[0.22em] text-[var(--ink-primary)] leading-none">
                ONE
              </span>
              <span className={`atelier-vermilion-dot${inkState.isLive ? ' is-active' : ''}`} />
            </button>

            {!isGardenHome && (
              <button
                type="button"
                onClick={() => onSelectTab('globe')}
                className="hidden sm:inline-flex h-8 items-center gap-1.5 text-[12px] tracking-[0.04em] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                aria-label={lang === 'ar' ? 'العودة إلى الرئيسية ONE' : lang === 'en' ? 'Back to Home' : '返回首页'}
              >
                <ArrowLeft className="h-3.5 w-3.5 qi-flip-rtl shrink-0 stroke-[1.5]" />
                <span>{lang === 'ar' ? 'الرئيسية' : lang === 'en' ? 'Home' : '首页'}</span>
              </button>
            )}
          </div>

          {/* Center: Compact Atelier Underline Nav (<lg) or Subpage Editorial Title (lg+) */}
          <div className="flex min-w-0 items-center justify-center justify-self-center">
            {/* Compact horizontal single-line tabs on screens without desktop sidebar */}
            <nav
              aria-label={lang === 'en' ? 'Primary navigation' : '主导航'}
              className={`flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar ${desktopSidebarVisible ? 'lg:hidden' : ''}`}
            >
              {visibleCompactTabs.map((item) => {
                const active = currentTab === item.tab;
                const label = lang === 'ar' ? item.ar : lang === 'en' ? item.en : item.zh;
                return (
                  <button
                    key={item.tab}
                    type="button"
                    onClick={() => onSelectTab(item.tab)}
                    className={`relative py-1.5 text-[12.5px] tracking-[0.04em] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'text-[var(--ink-primary)] font-medium'
                        : 'text-[var(--ink-archive)] hover:text-[var(--ink-stone)]'
                    }`}
                  >
                    <span>{label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 -bottom-[1px] h-[1px] bg-[var(--ink-primary)]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Desktop (>=lg) centered title or home slot */}
            <div className="hidden lg:flex items-center justify-center">
              {isGardenHome ? (
                <div id="navbar-center-slot" className="flex items-center gap-2.5">
                  <span className="atelier-mono text-[10px] tracking-[0.22em] uppercase text-[var(--ink-archive)]">
                    ATELIER EDITION · 独一
                  </span>
                </div>
              ) : (
                SUBPAGE_TITLES[currentTab] && (
                  <h1 className="atelier-serif-zh text-[15px] font-normal tracking-[0.08em] text-[var(--ink-primary)] whitespace-nowrap">
                    {lang === 'ar'
                      ? SUBPAGE_TITLES[currentTab].ar
                      : lang === 'en'
                        ? SUBPAGE_TITLES[currentTab].en
                        : SUBPAGE_TITLES[currentTab].zh}
                  </h1>
                )
              )}
            </div>
          </div>

          {/* Right: Quiet Editorial Utilities (zero dark-mode toggle) */}
          <div className="flex shrink-0 items-center justify-self-end gap-1 sm:gap-2">
            {onOpenPersonalOs && (
              <button
                type="button"
                onClick={onOpenPersonalOs}
                title={lang === 'zh' ? '个人日程与待办' : 'Schedule & Tasks'}
                aria-label={lang === 'zh' ? '个人日程' : 'Schedule & Tasks'}
                className="flex h-8 items-center gap-1.5 px-2 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
              >
                <CalendarCheck2 className="h-3.5 w-3.5 stroke-[1.5] shrink-0" />
                <span className="hidden md:inline whitespace-nowrap tracking-[0.03em]">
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
                className="flex h-8 items-center gap-1.5 px-2 text-[12px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
              >
                <Search className="h-3.5 w-3.5 stroke-[1.5] shrink-0" />
                <kbd className="hidden lg:inline atelier-mono text-[10px] text-[var(--ink-archive)]">⌘K</kbd>
              </button>
            )}

            {currentUser?.isBoss && onOpenBossKeys && (
              <button
                type="button"
                onClick={onOpenBossKeys}
                title={lang === 'zh' ? 'Boss 钥匙码管理' : 'Boss Unlock Key Manager'}
                className="flex h-8 items-center gap-1 border border-[var(--hairline-strong)] px-2.5 text-[11px] text-[var(--ink-primary)] hover:border-[var(--ink-primary)] transition-colors cursor-pointer shrink-0"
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
                className="hidden sm:flex h-8 w-8 items-center justify-center text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                {pushPerm === 'granted' ? (
                  <BellRing className="h-3.5 w-3.5 stroke-[1.5] text-[var(--ink-primary)]" />
                ) : (
                  <Bell className="h-3.5 w-3.5 stroke-[1.5]" />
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
                className="flex h-8 items-center gap-0.5 px-1.5 atelier-mono text-[10.5px] tracking-[0.06em] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] transition-colors cursor-pointer"
              >
                <span className="uppercase">{lang}</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>
              {langMenuOpen && (
                <div role="menu" className="absolute right-0 z-[60] mt-2 w-36 border border-[var(--hairline-strong)] bg-[var(--bg-paper)] py-1 text-[var(--ink-primary)]">
                  {languages.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => { onSelectLang(l.code); setLangMenuOpen(false); }}
                      className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs cursor-pointer transition-colors ${
                        lang === l.code
                          ? 'text-[var(--ink-primary)] font-medium bg-[#141413]/[0.04]'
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
                  className="flex h-8 items-center gap-2 pl-1.5 pr-1 text-[var(--ink-primary)] hover:opacity-80 transition-opacity cursor-pointer"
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
                  <div role="menu" className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] py-2 text-xs text-[var(--ink-primary)]">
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

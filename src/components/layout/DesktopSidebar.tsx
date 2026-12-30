import React from 'react';
import {
  BookOpen,
  CalendarCheck2,
  Cpu,
  Globe2,
  GraduationCap,
  Home,
  Languages,
  MessageCircle,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
  UserRound,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { useAtelierInkState } from '../atelier/atelierInkBus.ts';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
  flushTop?: boolean;
  onOpenPrivateSpace?: () => void;
  onOpenPersonalOs?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  wifeNames?: boolean;
  hideCommunication?: boolean;
  hideBrowser?: boolean;
}

type NavItem = {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string }>;
  label: { zh: string; en: string; ar: string };
};

const HOME_ITEM: NavItem = {
  id: 'home',
  tab: 'globe',
  icon: Home,
  label: { zh: '首页', en: 'Home', ar: 'الرئيسية' },
};

const CORE_ITEMS: NavItem[] = [
  { id: 'aihub', tab: 'aihub', icon: Cpu, label: { zh: 'AI 中心', en: 'AI Center', ar: 'مركز الذكاء' } },
  { id: 'interpreter', tab: 'interpreter', icon: Languages, label: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' } },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, label: { zh: '语言中心', en: 'Language', ar: 'مركز اللغات' } },
  { id: 'library', tab: 'library', icon: BookOpen, label: { zh: '数字图书馆', en: 'Library', ar: 'المكتبة' } },
  { id: 'console', tab: 'console', icon: Monitor, label: { zh: '控机台', en: 'Mac Console', ar: 'لوحة التحكم' } },
  { id: 'chat', tab: 'chat', icon: MessageCircle, label: { zh: '通讯中心', en: 'Messages', ar: 'مركز التواصل' } },
  { id: 'browser', tab: 'one-web', icon: Globe2, label: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' } },
];

const ACCOUNT_ITEMS: NavItem[] = [
  { id: 'profile', tab: 'profile', icon: UserRound, label: { zh: '个人主页', en: 'Profile', ar: 'الملف الشخصي' } },
  { id: 'settings', tab: 'settings', icon: Settings, label: { zh: '设置', en: 'Settings', ar: 'الإعدادات' } },
];

function labelOf(item: NavItem, lang: Language): string {
  if (lang === 'ar') return item.label.ar;
  if (lang === 'en') return item.label.en;
  return item.label.zh;
}

export const DesktopSidebar: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  lang,
  collapsed,
  onToggleCollapsed,
  hidden,
  hideCommunication = false,
  hideBrowser = false,
  onOpenPrivateSpace,
  onOpenPersonalOs,
  theme = 'dark',
  onToggleTheme,
}) => {
  const inkState = useAtelierInkState();
  if (hidden) return null;

  const visibleCoreItems = CORE_ITEMS.filter(
    (item) => !(hideCommunication && item.tab === 'chat') && !(hideBrowser && item.tab === 'one-web'),
  );

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const label = labelOf(item, lang);
    return (
      <button
        key={item.id}
        type="button"
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={() => onSelectTab(item.tab)}
        className={`group relative flex w-full items-center ${
          collapsed ? 'justify-center px-0 h-10' : 'gap-3 px-3.5 h-10'
        } rounded-[6px] text-[13px] transition-colors duration-150 cursor-pointer focus-visible:outline-none ${
          active
            ? 'text-[var(--ink-primary)] font-medium bg-[var(--i2-fill)]'
            : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[var(--i2-fill)]'
        }`}
      >
        {active && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-2 bottom-2 w-[2px] rounded-full bg-[var(--accent-brass)]"
          />
        )}
        <Icon
          className={`h-[17px] w-[17px] shrink-0 stroke-[1.55] transition-colors ${
            active ? 'text-[var(--accent-brass)]' : 'text-[var(--ink-stone)]/80 group-hover:text-[var(--ink-primary)]'
          }`}
        />
        {!collapsed && <span className="truncate whitespace-nowrap tracking-[0.015em]">{label}</span>}
        {collapsed && (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-full ml-3 z-50 whitespace-nowrap rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-2.5 py-1 text-[12px] tracking-[0.02em] text-[var(--ink-primary)] shadow-[0_6px_18px_rgba(20,20,19,0.08)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
          >
            {label}
          </span>
        )}
      </button>
    );
  };

  const personalOsLabel = lang === 'ar' ? 'المهام والجدول' : lang === 'en' ? 'Schedule' : '个人日程';

  return (
    <aside
      className={`one-neural-rail hidden lg:flex fixed left-0 top-[var(--one-safe-top)] bottom-0 z-[56] flex-col border-r border-[var(--hairline)] bg-[var(--bg-paper)] text-[var(--ink-primary)] transition-[width] duration-200 ease-out ${
        collapsed ? 'w-[68px]' : 'w-[224px]'
      }`}
    >
      {/* Top Brand Header — flush height (54px) with global Navbar hairline */}
      <div
        className={`flex h-[54px] shrink-0 items-center ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        } border-b border-[var(--hairline)]`}
      >
        <button
          type="button"
          onClick={() => {
            if (onOpenPrivateSpace) onOpenPrivateSpace();
            else onSelectTab('globe');
          }}
          title={lang === 'zh' ? 'ONE 独一 · 私人空间' : 'ONE · Private Space'}
          className="flex items-center gap-1.5 cursor-pointer"
        >
          <span
            className={`atelier-serif font-medium text-[var(--ink-primary)] whitespace-nowrap leading-none ${
              collapsed ? 'text-[17px] tracking-[0.16em]' : 'text-[20px] tracking-[0.22em]'
            }`}
          >
            ONE
          </span>
          <span className={`atelier-vermilion-dot${inkState.isLive ? ' is-active' : ''}`} />
        </button>

        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Collapse sidebar' : '收起侧边栏'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[var(--ink-archive)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
            title={lang === 'en' ? 'Collapse' : '收起侧边栏'}
          >
            <PanelLeftClose className="h-4 w-4 stroke-[1.5]" />
          </button>
        )}
      </div>

      {/* Primary Workspace Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1">
        <div>{renderItem(HOME_ITEM)}</div>

        <div className="my-2.5 mx-1.5 border-t border-[var(--hairline)]" />

        <div className="space-y-0.5">
          {visibleCoreItems.map(renderItem)}
          {onOpenPersonalOs && (
            <button
              type="button"
              aria-label={personalOsLabel}
              onClick={onOpenPersonalOs}
              className={`group relative flex w-full items-center ${
                collapsed ? 'justify-center px-0 h-10' : 'gap-3 px-3.5 h-10'
              } rounded-[8px] text-[13px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[#141413]/[0.035] transition-colors duration-150 cursor-pointer focus-visible:outline-none`}
            >
              <CalendarCheck2 className="h-[17px] w-[17px] shrink-0 stroke-[1.55] text-[var(--ink-stone)]/85 group-hover:text-[var(--ink-primary)] transition-colors" />
              {!collapsed && <span className="truncate whitespace-nowrap tracking-[0.015em]">{personalOsLabel}</span>}
              {collapsed && (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full ml-3 z-50 whitespace-nowrap rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-2.5 py-1 text-[12px] tracking-[0.02em] text-[var(--ink-primary)] shadow-[0_6px_18px_rgba(20,20,19,0.08)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
                >
                  {personalOsLabel}
                </span>
              )}
            </button>
          )}
        </div>
      </nav>

      {/* Bottom Account + Theme Switch + Expand Rail Trigger */}
      <div className="border-t border-[var(--hairline)] px-2.5 py-2.5 space-y-0.5">
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? (lang === 'en' ? 'Switch to Warm Parchment' : '切换古籍宣纸浅色') : (lang === 'en' ? 'Switch to Noir Obsidian' : '切换玄墨曜石深色')}
            className={`group relative flex w-full items-center ${
              collapsed ? 'justify-center px-0 h-10' : 'gap-3 px-3.5 h-10'
            } rounded-[6px] text-[13px] text-[var(--ink-stone)] hover:text-[var(--accent-brass)] hover:bg-[var(--i2-fill)] transition-colors duration-150 cursor-pointer focus-visible:outline-none`}
          >
            {theme === 'dark' ? (
              <Sun className="h-[16px] w-[16px] shrink-0 stroke-[1.5]" />
            ) : (
              <Moon className="h-[16px] w-[16px] shrink-0 stroke-[1.5]" />
            )}
            {!collapsed && (
              <span className="truncate whitespace-nowrap tracking-[0.015em]">
                {theme === 'dark'
                  ? (lang === 'en' ? 'Parchment Mode' : lang === 'ar' ? 'ورق عتيق' : '宣纸浅色')
                  : (lang === 'en' ? 'Noir Obsidian' : lang === 'ar' ? 'سبج داكن' : '玄墨曜石')}
              </span>
            )}
            {collapsed && (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-full ml-3 z-50 whitespace-nowrap rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[12px] tracking-[0.02em] text-[var(--ink-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.3)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0"
              >
                {theme === 'dark'
                  ? (lang === 'en' ? 'Warm Parchment' : '切换宣纸浅色')
                  : (lang === 'en' ? 'Noir Obsidian' : '切换玄墨曜石')}
              </span>
            )}
          </button>
        )}
        {ACCOUNT_ITEMS.map(renderItem)}
        {collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Expand sidebar' : '展开侧边栏'}
            className="group relative flex w-full h-9 items-center justify-center rounded-[8px] text-[var(--ink-archive)] hover:bg-[#141413]/[0.04] hover:text-[var(--ink-primary)] cursor-pointer transition-colors mt-1"
            title={lang === 'en' ? 'Expand sidebar' : '展开侧边栏'}
          >
            <PanelLeftOpen className="h-4 w-4 stroke-[1.5]" />
            <span
              role="tooltip"
              className="pointer-events-none absolute left-full ml-3 z-50 whitespace-nowrap rounded-[6px] border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-2.5 py-1 text-[12px] tracking-[0.02em] text-[var(--ink-primary)] shadow-[0_6px_18px_rgba(20,20,19,0.08)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0"
            >
              {lang === 'en' ? 'Expand' : '展开导航'}
            </span>
          </button>
        )}
      </div>
    </aside>
  );
};

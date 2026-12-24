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
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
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
  wifeNames?: boolean;
  hideCommunication?: boolean;
  hideBrowser?: boolean;
}

type NavItem = {
  id: string;
  tab: string;
  num: string;
  icon: React.ComponentType<{ className?: string }>;
  label: { zh: string; en: string; ar: string };
};

const HOME_ITEM: NavItem = {
  id: 'home',
  tab: 'globe',
  num: '00',
  icon: Home,
  label: { zh: '首页', en: 'Home', ar: 'الرئيسية' },
};

const CORE_ITEMS: NavItem[] = [
  { id: 'aihub', tab: 'aihub', num: '01', icon: Cpu, label: { zh: 'AI 中心', en: 'AI Center', ar: 'مركز الذكاء' } },
  { id: 'interpreter', tab: 'interpreter', num: '02', icon: Languages, label: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' } },
  { id: 'language', tab: 'arabic-learning', num: '03', icon: GraduationCap, label: { zh: '语言中心', en: 'Language', ar: 'مركز اللغات' } },
  { id: 'library', tab: 'library', num: '04', icon: BookOpen, label: { zh: '图书馆', en: 'Library', ar: 'المكتبة' } },
  { id: 'chat', tab: 'chat', num: '05', icon: MessageCircle, label: { zh: '通讯中心', en: 'Messages', ar: 'مركز التواصل' } },
  { id: 'browser', tab: 'one-web', num: '06', icon: Globe2, label: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' } },
];

const ACCOUNT_ITEMS: NavItem[] = [
  { id: 'profile', tab: 'profile', num: 'A1', icon: UserRound, label: { zh: '个人主页', en: 'Profile', ar: 'الملف الشخصي' } },
  { id: 'settings', tab: 'settings', num: 'A2', icon: Settings, label: { zh: '设置', en: 'Settings', ar: 'الإعدادات' } },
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
  flushTop = false,
  hideCommunication = false,
  hideBrowser = false,
  onOpenPrivateSpace,
  onOpenPersonalOs,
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
          collapsed ? 'justify-center px-0' : 'justify-between px-3.5'
        } py-2.5 text-[13px] transition-colors duration-150 cursor-pointer focus-visible:outline-none ${
          active
            ? 'text-[var(--ink-primary)] font-medium bg-[#141413]/[0.04]'
            : 'text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[#141413]/[0.025]'
        }`}
      >
        {active && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[1.5px] bg-[var(--ink-primary)]"
          />
        )}
        <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3 min-w-0'}`}>
          <Icon
            className={`h-[16px] w-[16px] shrink-0 stroke-[1.5] transition-colors ${
              active ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-archive)] group-hover:text-[var(--ink-primary)]'
            }`}
          />
          {!collapsed && <span className="truncate whitespace-nowrap tracking-[0.02em]">{label}</span>}
        </span>
        {!collapsed && (
          <span
            className={`atelier-mono text-[10px] tracking-[0.06em] ${
              active ? 'text-[var(--accent-vermilion)]' : 'text-[var(--ink-archive)]'
            }`}
          >
            {item.num}
          </span>
        )}
        {collapsed && (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-2.5 py-1 text-[11px] tracking-[0.04em] text-[var(--ink-primary)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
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
      className={`one-neural-rail hidden lg:flex fixed left-0 ${
        flushTop ? 'top-[var(--one-safe-top)]' : 'top-[calc(var(--one-topbar-h)+var(--one-safe-top))]'
      } bottom-0 z-[54] flex-col border-r border-[var(--hairline)] bg-[var(--bg-paper)] text-[var(--ink-primary)] transition-[width] duration-150 ${
        collapsed ? 'w-[72px]' : 'w-[228px]'
      }`}
    >
      <div
        className={`flex h-[54px] items-center ${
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
          className="flex items-center gap-2 cursor-pointer"
        >
          <span className="atelier-serif text-[20px] font-medium tracking-[0.22em] text-[var(--ink-primary)] whitespace-nowrap leading-none">
            ONE
          </span>
          <span className={`atelier-vermilion-dot${inkState.isLive ? ' is-active' : ''}`} />
          {!collapsed && (
            <span className="atelier-serif-zh text-[11px] tracking-[0.14em] text-[var(--ink-archive)]">
              独一
            </span>
          )}
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Collapse sidebar' : '收起侧边栏'}
            className="inline-flex h-8 w-8 items-center justify-center text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
            title={lang === 'en' ? 'Collapse' : '收起'}
          >
            <PanelLeftClose className="h-4 w-4 stroke-[1.5]" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-2 py-2 border-b border-[var(--hairline)]">
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="mx-auto flex p-2 text-[var(--ink-archive)] hover:text-[var(--ink-primary)] cursor-pointer transition-colors"
            title={lang === 'en' ? 'Expand' : '展开'}
          >
            <PanelLeftOpen className="h-4 w-4 stroke-[1.5]" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto py-3">
        <div>{renderItem(HOME_ITEM)}</div>
        <div className="my-3 mx-3.5 border-t border-[var(--hairline)]" />
        <div>
          {!collapsed && (
            <div className="px-3.5 pb-2 pt-0.5 atelier-mono text-[10px] tracking-[0.18em] uppercase text-[var(--ink-archive)]">
              {lang === 'en' ? 'Index' : lang === 'ar' ? 'الفهرس' : '空间索引'}
            </div>
          )}
          {visibleCoreItems.map(renderItem)}
          {onOpenPersonalOs && (
            <button
              type="button"
              aria-label={personalOsLabel}
              onClick={onOpenPersonalOs}
              className={`group relative flex w-full items-center ${
                collapsed ? 'justify-center px-0' : 'justify-between px-3.5'
              } py-2.5 text-[13px] text-[var(--ink-stone)] hover:text-[var(--ink-primary)] hover:bg-[#141413]/[0.025] transition-colors duration-150 cursor-pointer focus-visible:outline-none`}
            >
              <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3 min-w-0'}`}>
                <CalendarCheck2 className="h-[16px] w-[16px] shrink-0 stroke-[1.5] text-[var(--ink-archive)] group-hover:text-[var(--ink-primary)] transition-colors" />
                {!collapsed && <span className="truncate whitespace-nowrap tracking-[0.02em]">{personalOsLabel}</span>}
              </span>
              {!collapsed && <span className="atelier-mono text-[10px] text-[var(--ink-archive)]">OS</span>}
              {collapsed && (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap border border-[var(--hairline-strong)] bg-[var(--bg-paper)] px-2.5 py-1 text-[11px] tracking-[0.04em] text-[var(--ink-primary)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
                >
                  {personalOsLabel}
                </span>
              )}
            </button>
          )}
        </div>
      </nav>

      <div className="border-t border-[var(--hairline)] py-2">
        <div>{ACCOUNT_ITEMS.map(renderItem)}</div>
      </div>
    </aside>
  );
};

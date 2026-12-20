import React from 'react';
import {
  BookOpen,
  Cpu,
  Globe2,
  GraduationCap,
  Languages,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  UserRound,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
  flushTop?: boolean;
  onOpenPrivateSpace?: () => void;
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
  icon: Globe2,
  label: { zh: '神经中枢', en: 'Neural Hub', ar: 'المحور العصبي' },
};

const CORE_ITEMS: NavItem[] = [
  { id: 'aihub', tab: 'aihub', icon: Cpu, label: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' } },
  { id: 'interpreter', tab: 'interpreter', icon: Languages, label: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' } },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, label: { zh: '语言中心', en: 'Language', ar: 'مركز اللغات' } },
  { id: 'library', tab: 'library', icon: BookOpen, label: { zh: '图书馆', en: 'Library', ar: 'المكتبة' } },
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
  flushTop = false,
  hideCommunication = false,
  hideBrowser = false,
  onOpenPrivateSpace,
}) => {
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
        className={`group relative flex w-full items-center ${collapsed ? 'justify-center' : 'gap-3'} rounded-lg px-3 py-2 text-[13px] font-medium transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--nh-signal)] ${
          active
            ? 'bg-[var(--nh-signal-soft)] text-[var(--nh-signal)] border border-[var(--nh-signal-border)]'
            : 'text-[var(--nh-ink-muted)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] border border-transparent'
        }`}
      >
        <Icon
          className={`h-[17px] w-[17px] shrink-0 transition-colors ${
            active ? 'text-[var(--nh-signal)]' : 'text-[var(--nh-ink-subtle)] group-hover:text-[var(--nh-ink)]'
          }`}
        />
        {!collapsed && <span className="truncate whitespace-nowrap">{label}</span>}
        {active && !collapsed && (
          <span
            aria-hidden="true"
            className="ml-auto h-1.5 w-1.5 rounded-full bg-[var(--nh-signal)] shrink-0"
          />
        )}
        {collapsed && (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap rounded-md border border-[var(--nh-border)] bg-[var(--nh-surface)] px-2.5 py-1 text-xs font-medium text-[var(--nh-ink)] opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
          >
            {label}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside
      className={`one-neural-rail hidden lg:flex fixed left-0 ${flushTop ? 'top-[var(--one-safe-top)]' : 'top-[calc(var(--one-topbar-h)+var(--one-safe-top))]'} bottom-0 z-[54] flex-col border-r border-[var(--nh-border)] bg-[var(--nh-surface)] text-[var(--nh-ink)] transition-[width] duration-150 ${
        collapsed ? 'w-[72px]' : 'w-[232px]'
      }`}
    >
      <div className={`flex h-[52px] items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} border-b border-[var(--nh-border)]`}>
        <button
          type="button"
          onClick={() => {
            if (onOpenPrivateSpace) onOpenPrivateSpace();
            else onSelectTab('globe');
          }}
          title={lang === 'zh' ? '私人空间' : 'Private Space'}
          className="flex items-center gap-2 cursor-pointer"
        >
          <ParadiseBrandEmblem surface="garden-night" variant="medallion" size={22} />
          {!collapsed && (
            <span className="font-mono text-[12px] font-semibold tracking-[0.18em] text-[var(--nh-ink)] whitespace-nowrap">
              ONE
            </span>
          )}
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Collapse sidebar' : '收起侧边栏'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--nh-ink-subtle)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            title={lang === 'en' ? 'Collapse' : '收起'}
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-2 py-2 border-b border-[var(--nh-border)]">
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="mx-auto flex rounded-md p-2 text-[var(--nh-ink-subtle)] hover:bg-[var(--nh-surface-muted)] hover:text-[var(--nh-ink)] cursor-pointer"
            title={lang === 'en' ? 'Expand' : '展开'}
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        <div className="space-y-1">{renderItem(HOME_ITEM)}</div>
        <div className="my-3 border-t border-[var(--nh-border)]" />
        <div className="space-y-1">
          {!collapsed && (
            <div className="px-3 pb-1.5 pt-0.5 text-[11px] font-medium text-[var(--nh-ink-subtle)]">
              {lang === 'en' ? 'Modules' : lang === 'ar' ? 'الوحدات' : '神经节点'}
            </div>
          )}
          {visibleCoreItems.map(renderItem)}
        </div>
      </nav>

      <div className="border-t border-[var(--nh-border)] px-2.5 py-2.5">
        <div className="space-y-1">{ACCOUNT_ITEMS.map(renderItem)}</div>
      </div>
    </aside>
  );
};


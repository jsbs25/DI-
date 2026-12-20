import React, { useState } from 'react';
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';
import {
  ACCOUNT_NAV,
  NAV_GROUPS,
  isNavItemVisible,
  navLabel,
  type NavItem,
} from './navConfig.ts';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
  onOpenPrivateSpace?: () => void;
  wifeNames?: boolean;
  hideCommunication?: boolean;
  hideBrowser?: boolean;
}

export const DesktopSidebar: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  lang,
  collapsed,
  onToggleCollapsed,
  hidden,
  wifeNames = false,
  hideCommunication = false,
  hideBrowser = false,
  onOpenPrivateSpace,
}) => {
  const isMoreActive = NAV_GROUPS.find((g) => g.id === 'more')?.items.some((i) => i.tab === currentTab) ?? false;
  const [moreExpanded, setMoreExpanded] = useState<boolean>(isMoreActive);

  if (hidden) return null;

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const wifeZh: Record<string, string> = { library: '图书馆', language: '语言中心', music: '音乐', chat: '通讯中心' };
    const label = wifeNames && lang === 'zh' && wifeZh[item.id] ? wifeZh[item.id] : navLabel(item, lang);
    return (
      <button
        key={item.id}
        type="button"
        title={collapsed ? label : undefined}
        aria-current={active ? 'page' : undefined}
        onClick={() => onSelectTab(item.tab)}
        className={`group relative flex min-h-[42px] w-full items-center ${collapsed ? 'justify-center' : 'gap-2.5'} rounded-xl px-3 py-2 text-[13px] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
          active
            ? 'bg-[var(--i2-fill-secondary)] text-[var(--i2-text)] font-semibold'
            : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]/70 hover:text-[var(--i2-text)]'
        }`}
      >
        {active && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-full bg-[var(--i2-seal,var(--i2-brand))]"
          />
        )}
        <Icon
          className={`h-[17px] w-[17px] shrink-0 ${
            active ? 'text-[var(--i2-seal,var(--i2-brand))]' : 'text-[var(--i2-text-tertiary)] group-hover:text-[var(--i2-text-secondary)]'
          }`}
        />
        {!collapsed && <span className="truncate">{label}</span>}
      </button>
    );
  };

  return (
    <aside
      className={`hidden lg:flex fixed left-0 top-[calc(var(--one-topbar-h)+var(--one-safe-top))] bottom-0 z-[54] flex-col border-r border-[var(--i2-border)] bg-[var(--i2-bg)] text-[var(--i2-text)] transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[232px]'
      }`}
    >
      <div className={`flex h-[52px] items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} border-b border-[var(--i2-separator)]`}>
        <button
          type="button"
          onClick={() => {
            if (onOpenPrivateSpace) onOpenPrivateSpace();
            else onSelectTab('globe');
          }}
          title={lang === 'zh' ? '私人空间' : 'Private Space'}
          className="flex min-h-[44px] items-center gap-2 cursor-pointer"
        >
          <ParadiseBrandEmblem surface="garden-night" variant="medallion" size={24} />
          {!collapsed && <span className="text-[11px] font-semibold tracking-[0.18em] text-[var(--i2-text)]">ONE</span>}
          {!collapsed && <span className="qh-sealmark" aria-hidden="true">独一</span>}
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Collapse sidebar' : '收起侧边栏'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            title={lang === 'en' ? 'Collapse' : '收起'}
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="px-2 py-2 border-b border-[var(--i2-separator)]">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={lang === 'en' ? 'Expand' : '展开'}
            className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
            title={lang === 'en' ? 'Expand' : '展开'}
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-3">
        {NAV_GROUPS.map((group, idx) => {
          const visibleItems = group.items.filter((i) => isNavItemVisible(i, { hideCommunication, hideBrowser }));
          if (visibleItems.length === 0) return null;
          const isCollapsible = Boolean(group.collapsible);
          const expanded = !isCollapsible || moreExpanded || isMoreActive || collapsed;

          return (
            <div key={group.id}>
              {idx > 0 && <div className="my-2 mx-2 border-t border-[var(--i2-separator)]/70" />}
              {!collapsed && (
                isCollapsible ? (
                  <button
                    type="button"
                    onClick={() => setMoreExpanded((v) => !v)}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium tracking-wide text-[var(--i2-text-tertiary)] hover:text-[var(--i2-text-secondary)] cursor-pointer"
                    aria-expanded={expanded}
                  >
                    <span>{navLabel(group, lang)}</span>
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                  </button>
                ) : (
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium tracking-wide text-[var(--i2-text-tertiary)]">
                    {navLabel(group, lang)}
                  </div>
                )
              )}
              {expanded && (
                <div className="space-y-0.5">
                  {visibleItems.map(renderItem)}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-[var(--i2-separator)] px-2 py-2">
        <div className="space-y-0.5">
          {ACCOUNT_NAV.map(renderItem)}
        </div>
      </div>
    </aside>
  );
};

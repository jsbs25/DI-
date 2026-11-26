import React from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { EXPLORE_NAV, MORE_NAV, PRIMARY_NAV, isTabActive, navLabel } from './navConfig.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
}

export const DesktopSidebar: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  lang,
  collapsed,
  onToggleCollapsed,
  hidden,
}) => {
  if (hidden) return null;

  const section = (title: string, items: typeof PRIMARY_NAV) => (
    <div className="space-y-1">
      {!collapsed && (
        <div className="px-3 pb-1 pt-2 text-[10px] font-semibold tracking-[0.16em] text-slate-400/80 uppercase">
          {title}
        </div>
      )}
      {items.map((item) => {
        const Icon = item.icon;
        const active = isTabActive(currentTab, item.tab);
        const label = navLabel(item, lang);
        return (
          <button
            key={item.id}
            type="button"
            title={collapsed ? label : undefined}
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelectTab(item.tab)}
            className={`group flex w-full items-center ${collapsed ? 'justify-center' : 'gap-3'} rounded-xl px-3 py-2.5 text-[13px] transition-colors cursor-pointer ${
              active
                ? 'bg-sky-500/14 text-sky-300 border border-sky-400/25'
                : 'text-slate-300/88 hover:bg-white/[0.04] hover:text-white border border-transparent'
            }`}
          >
            <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-sky-300' : 'text-slate-400 group-hover:text-slate-200'}`} />
            {!collapsed && <span className="truncate">{label}</span>}
          </button>
        );
      })}
    </div>
  );

  return (
    <aside
      className={`hidden lg:flex fixed left-0 top-0 bottom-0 z-[54] flex-col border-r border-sky-300/12 bg-[#050b16]/84 backdrop-blur-2xl transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[232px]'
      }`}
    >
      <div className={`flex h-[calc(52px+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} border-b border-sky-300/10`}>
        <button type="button" onClick={() => onSelectTab('globe')} className="flex items-center gap-2 cursor-pointer">
          <ParadiseBrandEmblem surface="garden-night" variant="medallion" size={24} />
          {!collapsed && <span className="text-[11px] font-semibold tracking-[0.18em] text-slate-100">EARTH ONE</span>}
        </button>
        {!collapsed && (
          <button type="button" onClick={onToggleCollapsed} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200 cursor-pointer" title={lang === 'en' ? 'Collapse' : '收起'}>
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>
      {collapsed && (
        <div className="px-2 py-2 border-b border-sky-300/10">
          <button type="button" onClick={onToggleCollapsed} className="mx-auto flex rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-slate-200 cursor-pointer" title={lang === 'en' ? 'Expand' : '展开'}>
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}
      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {section(lang === 'en' ? 'Core' : lang === 'ar' ? 'الأساس' : '核心', PRIMARY_NAV)}
        {section(lang === 'en' ? 'Explore' : lang === 'ar' ? 'استكشاف' : '探索', EXPLORE_NAV)}
        {section(lang === 'en' ? 'More' : lang === 'ar' ? 'المزيد' : '更多', MORE_NAV)}
      </nav>
    </aside>
  );
};

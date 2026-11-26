import React from 'react';
import { Globe2, Music2, PanelLeftClose, PanelLeftOpen, Sparkles } from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
}

const SIDEBAR_ITEMS = [
  { id: 'home', tab: 'globe', icon: Globe2, label: { zh: '主页', en: 'Home', ar: 'الرئيسية' } },
  { id: 'aihub', tab: 'aihub', icon: Sparkles, label: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' } },
  { id: 'music', tab: 'venus', icon: Music2, label: { zh: '音乐', en: 'Music', ar: 'الموسيقى' } },
] as const;

function labelOf(item: (typeof SIDEBAR_ITEMS)[number], lang: Language): string {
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
}) => {
  if (hidden) return null;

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
      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-1">
        {SIDEBAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = currentTab === item.tab;
          const label = labelOf(item, lang);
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
      </nav>
    </aside>
  );
};

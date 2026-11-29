import React from 'react';
import type { Language } from '../../types/index.ts';
import { PRIMARY_NAV, isTabActive, navLabel } from './navConfig.ts';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  hidden?: boolean;
  unreadCount?: number;
}

export const MobileTabBar: React.FC<Props> = ({ currentTab, onSelectTab, lang, hidden, unreadCount = 0 }) => {
  if (hidden) return null;
  const badge = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <nav
      aria-label={lang === 'en' ? 'Primary navigation' : '主导航'}
      className="lg:hidden fixed inset-x-0 bottom-0 z-[55] px-3 pb-[max(0.45rem,var(--one-safe-bottom))] pt-1 pointer-events-none"
    >
      <div
        className="pointer-events-auto mx-auto grid max-w-[560px] md:max-w-[640px] grid-cols-5 items-end rounded-[24px] border border-sky-300/18 bg-[#061020]/78 px-1.5 py-1.5 shadow-[0_12px_36px_rgba(2,8,22,0.45)] backdrop-blur-2xl"
        style={{ WebkitBackdropFilter: 'blur(20px)' }}
      >
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = isTabActive(currentTab, item.tab);
          const label = navLabel(item, lang);
          const showBadge = item.tab === 'chat' && unreadCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectTab(item.tab)}
              className={`relative flex min-h-[52px] md:min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-colors cursor-pointer ${
                active ? 'text-sky-300 bg-sky-400/10' : 'text-slate-300/85 hover:text-white'
              }`}
            >
              <span className="relative">
                <Icon className={`h-[20px] w-[20px] ${active ? 'drop-shadow-[0_0_8px_rgba(56,189,248,0.45)]' : ''}`} />
                {showBadge && (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] h-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white ring-2 ring-[#061020]">
                    {badge}
                  </span>
                )}
              </span>
              <span className="text-[10px] md:text-[11px] font-medium leading-none truncate max-w-full">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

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
        className="i2-glass-nav pointer-events-auto mx-auto grid max-w-[560px] md:max-w-[640px] grid-cols-5 items-end rounded-[24px] border px-1.5 py-1.5 text-[var(--i2-text)]"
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
              className={`relative flex min-h-[52px] md:min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
                active ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)]' : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
              }`}
            >
              <span className="relative">
                <Icon className="h-[20px] w-[20px]" />
                {showBadge && (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] h-[16px] items-center justify-center rounded-full bg-[var(--i2-brand)] px-1 text-[9px] font-bold text-[var(--i2-on-brand)] ring-2 ring-[var(--i2-bg-secondary)]">
                    {badge}
                  </span>
                )}
              </span>
              <span className="text-[10px] md:text-[11px] font-medium leading-none truncate max-w-full">{label}</span>
              {active && (
                <span aria-hidden="true" className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--i2-brand)]" />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
};

import React from 'react';
import { DOCK_ITEMS } from '../globe/globeNav.ts';
import type { Language } from '../../types/index.ts';

type Props = {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  hidden?: boolean;
  hideMobileDock?: boolean;
  hideDesktopDock?: boolean;
};

export const AppDock: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  lang,
  hidden,
  hideMobileDock,
}) => {
  const getLabel = (it: (typeof DOCK_ITEMS)[number]) => {
    if (lang === 'ar' && it.labelAr) return it.labelAr;
    if (lang === 'en') return it.labelEn;
    return it.labelZh;
  };

  if (hidden) return null;

  return (
    <nav
      aria-label={lang === 'zh' ? '移动端主导航' : 'Mobile primary navigation'}
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-50 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 ${
        hideMobileDock ? 'hidden' : 'md:hidden'
      }`}
    >
      <div
        className="i2-glass-nav pointer-events-auto mx-auto grid w-full max-w-[460px] grid-cols-5 items-center rounded-[22px] border px-1.5 py-1 text-[var(--i2-text)]"
      >
        {DOCK_ITEMS.map((it) => {
          const Icon = it.icon;
          const active = currentTab === it.tab;
          const text = getLabel(it);
          return (
            <button
              key={it.tab}
              type="button"
              onClick={() => onSelectTab(it.tab)}
              title={text}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-[48px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
                active
                  ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)]'
                  : 'text-[var(--i2-text-secondary)] active:scale-[0.96]'
              }`}
            >
              <Icon
                className={`h-[19px] w-[19px] shrink-0 transition-transform duration-150 ${
                  active ? 'scale-[1.06]' : ''
                }`}
              />
              <span className="max-w-full truncate whitespace-nowrap text-[10px] font-medium leading-none">
                {text}
              </span>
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

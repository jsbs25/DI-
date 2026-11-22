import React, { useMemo, useState } from 'react';
import { MoreHorizontal, X } from 'lucide-react';
import { DOCK_ITEMS, MORE_ITEMS } from '../globe/globeNav.ts';
import type { Language } from '../../types/index.ts';
import { Drawer } from 'vaul';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

type Props = {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  hidden?: boolean;
  hideMobileDock?: boolean;
  hideDesktopDock?: boolean;
};

export const AppDock: React.FC<Props> = ({ currentTab, onSelectTab, lang, hidden, hideMobileDock, hideDesktopDock }) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const items = DOCK_ITEMS;
  const label = (it: { labelZh: string; labelEn: string }) => (lang === 'zh' ? it.labelZh : it.labelEn);

  const moreList = useMemo(() => MORE_ITEMS, []);

  return (
    <div className={hidden ? 'hidden' : 'block'}>
      {/* Mobile Bottom Spatial Dock */}
      <nav
        aria-label={lang === 'zh' ? '移动端主导航' : 'Mobile spatial dock'}
        className={`pointer-events-auto fixed inset-x-0 bottom-0 z-50 ${hideMobileDock ? 'hidden' : 'md:hidden'}`}
      >
        <div className="mx-auto flex max-w-xl items-center justify-around border-t border-sky-400/20 bg-white/75 dark:bg-[#061122]/78 backdrop-blur-2xl px-1 pb-[max(0.45rem,env(safe-area-inset-bottom))] pt-1.5 shadow-[0_-10px_32px_rgba(3,12,28,0.28)]">
          {items.slice(0, 5).map((it) => {
            const Icon = it.icon as any;
            const active = currentTab === it.tab;
            return (
              <button
                key={it.tab}
                type="button"
                onClick={() => onSelectTab(it.tab)}
                title={label(it)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[46px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 rounded-xl transition-colors ${
                  active
                    ? 'text-sky-600 dark:text-cyan-300'
                    : 'text-slate-600 dark:text-slate-400 active:text-slate-900 dark:active:text-sky-50'
                }`}
              >
                <span
                  className={`rounded-lg p-1 transition-colors ${
                    active ? 'bg-sky-500/14 dark:bg-sky-400/18 shadow-[0_0_14px_rgba(56,189,248,0.25)]' : ''
                  }`}
                >
                  <Icon className="h-[20px] w-[20px]" />
                </span>
                <span className="max-w-full truncate px-0.5 text-[10px] font-medium leading-none">{label(it)}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex min-h-[46px] min-w-[44px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-slate-600 dark:text-slate-400 active:text-slate-900 dark:active:text-sky-50"
          >
            <span className="rounded-lg p-1">
              <MoreHorizontal className="h-[20px] w-[20px]" />
            </span>
            <span className="max-w-full truncate px-0.5 text-[10px] font-medium leading-none">{lang === 'zh' ? '更多' : 'More'}</span>
          </button>
        </div>
      </nav>

      {/* Spatial Module Matrix Drawer */}
      <Drawer.Root open={moreOpen} onOpenChange={setMoreOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-sm" />
          <Drawer.Content className="fixed inset-x-0 bottom-0 z-[71] mt-24 flex max-h-[82vh] flex-col rounded-t-[26px] border-t border-sky-400/24 bg-white/84 dark:bg-[#071426]/90 backdrop-blur-2xl outline-none shadow-[0_-16px_48px_rgba(3,12,28,0.45)]">
            <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-sky-400/35" />
            <div className="flex items-center justify-between px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="dark:hidden">
                  <ParadiseBrandEmblem variant="medallion" size={28} surface="light" />
                </span>
                <span className="hidden dark:inline-flex">
                  <ParadiseBrandEmblem variant="medallion" size={28} surface="dark" />
                </span>
                <div>
                  <Drawer.Title className="text-sm font-semibold tracking-wide text-[var(--color-one-text)]">
                    {lang === 'zh' ? '全部空间模块' : 'Spatial Modules'}
                  </Drawer.Title>
                  <p className="text-[10px] tracking-[0.16em] uppercase text-[var(--color-one-text-muted)]">
                    EARTH ONE · PARADISE WORLD
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="rounded-xl p-2 text-[var(--color-one-text-muted)] hover:bg-sky-400/12 hover:text-[var(--color-one-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2.5 overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:grid-cols-4">
              {moreList.map((it) => {
                const Icon = it.icon as any;
                const active = currentTab === it.tab;
                return (
                  <button
                    key={it.tab}
                    type="button"
                    onClick={() => {
                      onSelectTab(it.tab);
                      setMoreOpen(false);
                    }}
                    className={`flex min-h-[78px] flex-col items-center justify-center gap-2 rounded-2xl border px-2 py-3 text-center transition-all duration-200 cursor-pointer ${
                      active
                        ? 'border-sky-400/55 bg-sky-400/16 text-sky-900 dark:text-sky-50 shadow-[0_0_20px_rgba(56,189,248,0.18)]'
                        : 'border-sky-400/16 bg-white/55 dark:bg-sky-200/[0.04] text-[var(--color-one-text-muted)] hover:bg-sky-400/10 hover:border-sky-400/35 hover:text-[var(--color-one-text)]'
                    }`}
                  >
                    <Icon className={`h-5 w-5 ${active ? 'text-sky-600 dark:text-cyan-300' : 'text-slate-500 dark:text-sky-200/75'}`} />
                    <span className="text-[11px] font-medium leading-tight">{label(it as any)}</span>
                  </button>
                );
              })}
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
};


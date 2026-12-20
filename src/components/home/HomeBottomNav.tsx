import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Grid2x2,
  Home,
  Languages,
  X,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { Magnetic } from '../ui/interactions.tsx';
import type { CompanionEdition } from '../ai/companionEditions.ts';
import {
  ACCOUNT_NAV,
  NAV_GROUPS,
  isNavItemVisible,
  navLabel,
} from '../layout/navConfig.ts';

interface HomeBottomNavProps {
  lang: Language;
  currentTab: string;
  onSelectTab: (tab: string) => void;
  unreadCommCount?: number;
  pinkTheme?: boolean;
  wifeNames?: boolean;
  companionEdition?: CompanionEdition | null;
  onOpenAiChat?: () => void;
  hideCommunication?: boolean;
  hideBrowser?: boolean;
}

interface NavItem {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; absoluteStrokeWidth?: boolean }>;
  zh: string;
  en: string;
  ar: string;
}

// 统一极简 5 槽对称底栏：庭院 / 书库 / ONE AI（居中） / 实时翻译 / 更多（展开全部 16+ 模块）
const LEFT_ITEMS: NavItem[] = [
  { id: 'home', tab: 'globe', icon: Home, zh: '主页', en: 'Home', ar: 'الرئيسية' },
  { id: 'library', tab: 'library', icon: BookOpen, zh: '图书馆', en: 'Library', ar: 'المكتبة' },
];

const RIGHT_TRANSLATE: NavItem = {
  id: 'interpreter',
  tab: 'interpreter',
  icon: Languages,
  zh: '翻译',
  en: 'Translate',
  ar: 'ترجمة',
};

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
  pinkTheme = false,
  wifeNames,
  companionEdition = null,
  onOpenAiChat,
  hideCommunication = false,
  hideBrowser = false,
}) => {
  const useWifeNames = wifeNames ?? pinkTheme;
  const [drawerOpen, setDrawerOpen] = useState(false);

  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    if (useWifeNames) {
      const wifeZh: Record<string, string> = { library: '图书馆', interpreter: '翻译' };
      if (wifeZh[item.id]) return wifeZh[item.id];
    }
    return item.zh;
  };

  const [aiPhase, setAiPhase] = useState<string>('idle');
  useEffect(() => {
    const onPhase = (e: Event) => {
      const p = (e as CustomEvent<{ phase?: string }>).detail?.phase;
      if (p) setAiPhase(p);
    };
    window.addEventListener('one-companion-phase', onPhase);
    return () => window.removeEventListener('one-companion-phase', onPhase);
  }, []);

  const navBoxRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const box = navBoxRef.current;
    if (!box || pinkTheme) {
      setPill(null);
      return;
    }
    const measure = () => {
      const active = box.querySelector<HTMLElement>('button[aria-current="page"]');
      if (active) setPill({ left: active.offsetLeft, width: active.offsetWidth });
      else setPill(null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [currentTab, pinkTheme]);

  const [partnerBadge, setPartnerBadge] = useState(false);
  useEffect(() => {
    const onBadge = (e: Event) => {
      setPartnerBadge(Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active));
    };
    window.addEventListener('one-partner-notice-badge', onBadge);
    return () => window.removeEventListener('one-partner-notice-badge', onBadge);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const isPrimaryTab =
    currentTab === 'globe' ||
    currentTab === 'library' ||
    currentTab === 'interpreter' ||
    currentTab === 'aihub';

  const renderSideItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const label = getLabel(item);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setDrawerOpen(false);
          onSelectTab(item.tab);
        }}
        aria-current={active ? 'page' : undefined}
        title={label}
        className={`group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1.5 py-1.5 transition-[color,background-color,scale] duration-150 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
          active
            ? pinkTheme
              ? 'bg-pink-100/80 text-rose-500'
              : 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)]'
            : pinkTheme
              ? 'text-rose-400/80 hover:text-rose-500 active:scale-[0.96]'
              : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] active:scale-[0.96]'
        }`}
      >
        <div className="relative flex items-center justify-center">
          <Icon
            strokeWidth={2}
            absoluteStrokeWidth
            className={`h-[20px] w-[20px] shrink-0 transition-transform duration-150 ${
              active ? 'scale-[1.06]' : 'group-hover:-translate-y-[1px]'
            }`}
          />
        </div>
        <span className="max-w-full truncate whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.02em]">
          {label}
        </span>
        {active && !pinkTheme && (
          <span aria-hidden="true" className="absolute bottom-1 h-1 w-1 rounded-[1px] bg-[var(--i2-seal,var(--i2-brand))]" />
        )}
      </button>
    );
  };

  return (
    <>
      {drawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-[58] flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-[560px] max-h-[82vh] overflow-y-auto rounded-t-[28px] border-t border-[var(--i2-border-strong)] bg-[var(--i2-bg)] px-5 pt-4 pb-[max(1.5rem,var(--one-safe-bottom))] shadow-2xl text-[var(--i2-text)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--i2-border-strong)]" />
            <div className="flex items-center justify-between pb-3 border-b border-[var(--i2-separator)]">
              <h2 className="text-[15px] font-semibold">
                {lang === 'ar' ? 'جميع المساحات' : lang === 'en' ? 'All Spaces' : '全部工作台入口'}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] cursor-pointer"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-5">
              {NAV_GROUPS.map((group) => {
                const items = group.items.filter((i) => isNavItemVisible(i, { hideCommunication, hideBrowser }));
                if (items.length === 0) return null;
                return (
                  <div key={group.id}>
                    <div className="mb-2 text-[11px] font-medium tracking-wide text-[var(--i2-text-tertiary)]">
                      {navLabel(group, lang)}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {items.map((item) => {
                        const Icon = item.icon;
                        const active = currentTab === item.tab;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setDrawerOpen(false);
                              onSelectTab(item.tab);
                            }}
                            className={`flex min-h-[60px] flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-2.5 text-[12px] transition-colors cursor-pointer ${
                              active
                                ? 'border-[var(--i2-seal,var(--i2-brand))]/50 bg-[var(--i2-fill-secondary)] font-semibold text-[var(--i2-text)]'
                                : 'border-[var(--i2-border)] bg-[var(--i2-surface)]/70 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)]'
                            }`}
                          >
                            <Icon className={`h-[19px] w-[19px] ${active ? 'text-[var(--i2-seal,var(--i2-brand))]' : ''}`} />
                            <span className="max-w-full truncate">{navLabel(item, lang)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <div className="pt-3 border-t border-[var(--i2-separator)]">
                <div className="grid grid-cols-2 gap-2">
                  {ACCOUNT_NAV.map((item) => {
                    const Icon = item.icon;
                    const active = currentTab === item.tab;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setDrawerOpen(false);
                          onSelectTab(item.tab);
                        }}
                        className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border px-3 text-[13px] cursor-pointer ${
                          active
                            ? 'border-[var(--i2-seal,var(--i2-brand))]/50 bg-[var(--i2-fill-secondary)] font-semibold text-[var(--i2-text)]'
                            : 'border-[var(--i2-border)] bg-[var(--i2-surface)]/70 text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)]'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        <span>{navLabel(item, lang)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
        className="lg:hidden fixed inset-x-0 bottom-0 z-[52] pointer-events-none pl-[max(0.75rem,var(--one-safe-left))] pr-[max(0.75rem,var(--one-safe-right))] pb-[max(0.55rem,var(--one-safe-bottom))] pt-1 sm:pl-[max(1.5rem,var(--one-safe-left))] sm:pr-[max(1.5rem,var(--one-safe-right))] sm:pb-[max(0.75rem,var(--one-safe-bottom))]"
      >
        <div
          ref={navBoxRef}
          className={`pointer-events-auto relative mx-auto grid w-full max-w-[480px] md:max-w-[560px] grid-cols-5 items-center rounded-[20px] border px-1.5 py-1 ${
            pinkTheme
              ? 'border-pink-200/80 bg-[#fff5f8] text-rose-500 shadow-[var(--i2-pink-shadow-md)]'
              : 'border-[var(--i2-border-strong)] bg-[var(--i2-bg)]/[0.97] text-[var(--i2-text)] shadow-[0_8px_28px_rgba(0,0,0,0.10)] dark:shadow-[0_10px_32px_rgba(0,0,0,0.55)]'
          }`}
        >
          {pill && <span className="one-tabbar-pill" style={{ left: pill.left, width: pill.width, top: 4, bottom: 4 }} aria-hidden="true" />}
          {renderSideItem(LEFT_ITEMS[0])}
          {renderSideItem(LEFT_ITEMS[1])}

          <Magnetic className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                onOpenAiChat?.();
              }}
              aria-label={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
              title={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
              className="group relative flex min-h-[50px] sm:min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 transition-transform duration-150 ease-out cursor-pointer active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]"
            >
              <span
                className={`relative block -mt-2.5 rounded-full transition-transform duration-200 group-hover:scale-[1.06] ${
                  pinkTheme ? 'ring-2 ring-rose-300' : 'ring-1.5 ring-[var(--i2-seal,var(--i2-brand))]'
                }`}
              >
                {companionEdition ? (
                  <CompanionAvatar edition={companionEdition} size={42} phase={aiPhase} />
                ) : (
                  <span className="flex h-[42px] w-[42px] items-center justify-center text-[15px] font-bold text-[var(--i2-brand)]">AI</span>
                )}
                {partnerBadge && (
                  <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center">
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--i2-seal,var(--i2-brand))] ring-2 ring-[var(--i2-bg)]" />
                  </span>
                )}
              </span>
              <span
                className={`max-w-full truncate whitespace-nowrap text-[10.5px] font-semibold leading-none tracking-[0.03em] ${
                  pinkTheme ? 'text-rose-500' : 'text-[var(--i2-text)]'
                }`}
              >
                ONE AI
              </span>
            </button>
          </Magnetic>

          {renderSideItem(RIGHT_TRANSLATE)}

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
            aria-current={!isPrimaryTab ? 'page' : undefined}
            className={`group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1.5 py-1.5 transition-[color,background-color,scale] duration-150 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
              drawerOpen || !isPrimaryTab
                ? pinkTheme
                  ? 'bg-pink-100/80 text-rose-500'
                  : 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)]'
                : pinkTheme
                  ? 'text-rose-400/80 hover:text-rose-500 active:scale-[0.96]'
                  : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] active:scale-[0.96]'
            }`}
          >
            <Grid2x2 strokeWidth={2} absoluteStrokeWidth className="h-[20px] w-[20px] shrink-0" />
            <span className="max-w-full truncate whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.02em]">
              {lang === 'ar' ? 'المزيد' : lang === 'en' ? 'More' : '更多'}
            </span>
          </button>
        </div>
      </nav>
    </>
  );
};

export default HomeBottomNav;

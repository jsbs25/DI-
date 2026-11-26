import React from 'react';
import {
  BookOpen,
  GraduationCap,
  Sparkles,
  MessageCircle,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';

interface HomeBottomNavProps {
  lang: Language;
  currentTab: string;
  onSelectTab: (tab: string) => void;
  unreadCommCount?: number;
  // 002 专属粉色导航
  pinkTheme?: boolean;
}

interface NavItem {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string }>;
  zh: string;
  en: string;
  ar: string;
  featured?: boolean;
}

const CORE_PILLAR_ITEMS: NavItem[] = [
  { id: 'aihub', tab: 'aihub', icon: Sparkles, zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء', featured: true },
  { id: 'comm', tab: 'chat', icon: MessageCircle, zh: '通讯', en: 'Connect', ar: 'التواصل' },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, zh: '语言中心', en: 'Language', ar: 'اللغات' },
  { id: 'library', tab: 'library', icon: BookOpen, zh: '燃灯书库', en: 'Library', ar: 'المكتبة' },
];

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
  unreadCommCount = 0,
  pinkTheme = false,
}) => {
  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    return item.zh;
  };

  return (
    <nav
      aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
      className="fixed inset-x-0 bottom-0 z-[52] pointer-events-none px-3 pb-[max(0.55rem,var(--one-safe-bottom))] pt-1 sm:px-6 sm:pb-[max(0.75rem,var(--one-safe-bottom))]"
    >
      <div
        className={`pointer-events-auto mx-auto grid w-full max-w-[440px] grid-cols-4 items-center rounded-[24px] border px-2 py-1 backdrop-blur-2xl ${
          pinkTheme
            ? 'border-pink-200/80 bg-white/88 text-rose-500 shadow-[0_14px_40px_rgba(244,114,182,0.28),inset_0_1px_0_rgba(255,255,255,0.7)]'
            : 'border-sky-300/22 bg-[#061020]/70 text-slate-100 shadow-[0_14px_40px_rgba(2,8,22,0.58),inset_0_1px_0_rgba(186,230,253,0.16)]'
        }`}
        style={{ WebkitBackdropFilter: 'blur(22px)' }}
      >
        {CORE_PILLAR_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            item.tab === 'aihub'
              ? currentTab === 'aihub' || currentTab === 'globe'
              : currentTab === item.tab;
          const label = getLabel(item);
          const showUnread = item.id === 'comm' && unreadCommCount > 0;
          const badgeText = unreadCommCount > 99 ? '99+' : String(unreadCommCount);

          if (item.featured) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.tab)}
                aria-current={active ? 'page' : undefined}
                title={label}
                className="group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-1.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60"
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full border transition-transform duration-200 group-hover:scale-[1.06] ${
                    active
                      ? pinkTheme
                        ? 'border-pink-300/80 bg-gradient-to-br from-pink-300 via-rose-300 to-pink-400 text-white shadow-[0_0_18px_rgba(244,114,182,0.45)]'
                        : 'border-sky-300/65 bg-gradient-to-br from-sky-400/35 via-cyan-500/25 to-[#091830]/90 text-cyan-200 shadow-[0_0_18px_rgba(56,189,248,0.42)]'
                      : pinkTheme
                        ? 'border-pink-200/80 bg-pink-100/70 text-rose-400'
                        : 'border-sky-300/30 bg-sky-400/12 text-sky-200/90'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                </span>
                <span
                  className={`max-w-full truncate whitespace-nowrap text-[10.5px] font-semibold leading-none tracking-[0.03em] ${
                    active ? (pinkTheme ? 'text-rose-500' : 'text-sky-300') : pinkTheme ? 'text-rose-400/80' : 'text-slate-200/80'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.tab)}
              aria-current={active ? 'page' : undefined}
              title={label}
              className={`group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1.5 py-1.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/50 ${
                active
                  ? pinkTheme ? 'bg-pink-100/80 text-rose-500' : 'bg-sky-400/12 text-sky-300'
                  : pinkTheme ? 'text-rose-400/80 hover:text-rose-500 active:scale-[0.97]' : 'text-slate-200/80 hover:text-white active:scale-[0.97]'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <Icon
                  className={`h-[20px] w-[20px] shrink-0 transition-transform duration-150 ${
                    active ? (pinkTheme ? 'scale-[1.06] drop-shadow-[0_0_8px_rgba(244,114,182,0.6)]' : 'scale-[1.06] drop-shadow-[0_0_8px_rgba(56,189,248,0.55)]') : 'group-hover:-translate-y-[1px]'
                  }`}
                />
                {showUnread && (
                  <span
                    data-testid="bottom-nav-unread-badge"
                    className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] h-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-bold leading-none text-white tabular-nums shadow-[0_2px_8px_rgba(244,63,94,0.65)] ring-2 ring-[#061020]"
                  >
                    {badgeText}
                  </span>
                )}
              </div>
              <span className="max-w-full truncate whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.02em]">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default HomeBottomNav;

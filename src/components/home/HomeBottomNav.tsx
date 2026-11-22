import React from 'react';
import {
  BookOpen,
  Music2,
  GraduationCap,
  Sparkles,
  MessageCircle,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';

interface HomeBottomNavProps {
  lang: Language;
  currentTab: string;
  onSelectTab: (tab: string) => void;
}

interface NavItem {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string }>;
  zh: string;
  en: string;
  ar: string;
}

const LEFT_ITEMS: NavItem[] = [
  { id: 'library', tab: 'library', icon: BookOpen, zh: '图书馆', en: 'Library', ar: 'المكتبة' },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, zh: '语言', en: 'Language', ar: 'اللغات' },
];

const RIGHT_ITEMS: NavItem[] = [
  { id: 'music', tab: 'venus', icon: Music2, zh: '音乐', en: 'Music', ar: 'الموسيقى' },
  { id: 'comm', tab: 'chat', icon: MessageCircle, zh: '通讯', en: 'Connect', ar: 'التواصل' },
];

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
}) => {
  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    return item.zh;
  };

  const renderTab = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const label = getLabel(item);
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.tab)}
        aria-current={active ? 'page' : undefined}
        title={label}
        className={`group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
          active
            ? 'text-[#f2d498]'
            : 'text-white/78 hover:text-white active:scale-[0.97]'
        }`}
      >
        <Icon
          className={`h-[20px] w-[20px] shrink-0 transition-transform duration-150 ${
            active ? 'scale-[1.06]' : 'group-hover:-translate-y-[1px]'
          }`}
        />
        <span className="max-w-full truncate whitespace-nowrap text-[11px] font-medium leading-none tracking-[0.02em]">
          {label}
        </span>
      </button>
    );
  };

  const centerActive = currentTab === 'aihub' || currentTab === 'globe';
  const centerLabel = lang === 'ar' ? 'ONE AI' : lang === 'en' ? 'ONE AI' : 'ONE AI';

  return (
    <nav
      aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
      className="fixed inset-x-0 bottom-0 z-[52] pointer-events-none px-3 pb-[max(0.55rem,env(safe-area-inset-bottom))] pt-1 sm:px-6 sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div
        className="pointer-events-auto mx-auto grid w-full max-w-[460px] grid-cols-5 items-center rounded-[24px] border border-white/[0.16] bg-[#0a1019]/58 px-2 py-0.5 text-[#f6f3ec] shadow-[0_12px_36px_rgba(4,8,16,0.45)] backdrop-blur-xl"
        style={{ WebkitBackdropFilter: 'blur(20px)' }}
      >
        {LEFT_ITEMS.map(renderTab)}

        {/* Centered Prominent ONE AI Spatial Energy Orb */}
        <div className="relative flex flex-col items-center justify-center">
          <button
            type="button"
            onClick={() => onSelectTab('aihub')}
            aria-label={lang === 'zh' ? '进入 ONE AI 空间' : 'Open ONE AI Hub'}
            title={lang === 'zh' ? 'ONE AI 核心空间' : 'ONE AI Hub'}
            className="group relative -mt-4 flex h-[52px] w-[52px] items-center justify-center rounded-full border border-[#f2d498]/45 bg-gradient-to-br from-[#234b5c] via-[#173042] to-[#0f1d2c] text-[#f7e2b2] shadow-[0_8px_24px_rgba(12,24,38,0.6),0_0_18px_rgba(226,192,126,0.28)] transition-transform duration-200 hover:scale-[1.06] active:scale-[0.95] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f2d498]/70"
          >
            <span
              aria-hidden="true"
              className="eo-orb-breathe pointer-events-none absolute -inset-1 rounded-full border border-[#f2d498]/40 bg-[#f2d498]/10"
            />
            <Sparkles className="relative h-[22px] w-[22px] drop-shadow-[0_0_8px_rgba(247,226,178,0.65)]" />
          </button>
          <span
            className={`mt-0.5 whitespace-nowrap text-[10px] font-semibold leading-none tracking-[0.04em] ${
              centerActive ? 'text-[#f2d498]' : 'text-white/75'
            }`}
          >
            {centerLabel}
          </span>
        </div>

        {RIGHT_ITEMS.map(renderTab)}
      </div>
    </nav>
  );
};

export default HomeBottomNav;

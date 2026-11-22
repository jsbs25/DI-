import React from 'react';
import {
  Home,
  BookOpen,
  Music2,
  GraduationCap,
  Sparkles,
  Phone,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { useAgentUiState } from '../../agent/uiStateManager.ts';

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

const HOME_NAV_ITEMS: NavItem[] = [
  { id: 'home', tab: 'globe', icon: Home, zh: '首页', en: 'Home', ar: 'الرئيسية' },
  { id: 'library', tab: 'library', icon: BookOpen, zh: '图书馆', en: 'Library', ar: 'المكتبة' },
  { id: 'music', tab: 'venus', icon: Music2, zh: '音乐馆', en: 'Music', ar: 'الموسيقى' },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, zh: '语言中心', en: 'Language', ar: 'اللغات' },
  { id: 'ai', tab: 'aihub', icon: Sparkles, zh: 'AI 中心', en: 'ONE AI', ar: 'الذكاء' },
  { id: 'comm', tab: 'chat', icon: Phone, zh: '通讯', en: 'Messages', ar: 'التواصل' },
];

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
}) => {
  const agentSnap = useAgentUiState();
  const isGardenDay = agentSnap.gardenDaylight > 0.44;

  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    return item.zh;
  };

  const handleItemClick = (item: NavItem) => {
    if (item.tab === 'globe' && currentTab === 'globe') {
      window.dispatchEvent(new Event('one-garden-reset-view'));
      return;
    }
    onSelectTab(item.tab);
  };

  return (
    <nav
      aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
      className={`relative z-[52] w-full shrink-0 border-t transition-colors duration-300 pb-[env(safe-area-inset-bottom)] ${
        isGardenDay
          ? 'border-[#1d2d25]/12 bg-[#f7f4ec] text-[#1b2b23]'
          : 'border-white/10 bg-[#0e1620] text-[#f4efe4]'
      }`}
    >
      <div className="mx-auto grid w-full max-w-[820px] grid-cols-6 items-stretch px-1 sm:px-4">
        {HOME_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = currentTab === item.tab;
          const label = getLabel(item);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleItemClick(item)}
              aria-current={active ? 'page' : undefined}
              title={label}
              className={`group relative flex min-h-[54px] sm:min-h-[58px] flex-col items-center justify-center gap-1 px-1 py-1.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset ${
                isGardenDay
                  ? active
                    ? 'text-[#1e6a56] focus-visible:ring-[#1e6a56]/50'
                    : 'text-[#4e6056] hover:text-[#1b2b23] hover:bg-[#1d2d25]/[0.04] focus-visible:ring-[#1e6a56]/40'
                  : active
                    ? 'text-[#dfc188] focus-visible:ring-[#dfc188]/50'
                    : 'text-[#9aa8b4] hover:text-[#f5f1e8] hover:bg-white/[0.05] focus-visible:ring-[#dfc188]/40'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className={`absolute top-0 left-1/2 h-[2px] w-7 sm:w-9 -translate-x-1/2 rounded-full ${
                    isGardenDay ? 'bg-[#1e6a56]' : 'bg-[#dfc188]'
                  }`}
                />
              )}
              <Icon
                className={`h-[19px] w-[19px] sm:h-[20px] sm:w-[20px] shrink-0 transition-transform duration-150 ${
                  active ? 'scale-[1.04]' : 'group-hover:-translate-y-[1px]'
                }`}
              />
              <span className="max-w-full truncate whitespace-nowrap text-[10.5px] sm:text-[11.5px] font-medium leading-none tracking-[0.01em]">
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

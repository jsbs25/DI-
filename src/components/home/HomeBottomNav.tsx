import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Clapperboard,
  GraduationCap,
  MessageCircle,
  Music,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import type { CompanionEdition } from '../ai/companionEditions.ts';

interface HomeBottomNavProps {
  lang: Language;
  currentTab: string;
  onSelectTab: (tab: string) => void;
  unreadCommCount?: number;
  // 002 专属粉色导航（仅主页；功能页恢复原色，见 App 传参）
  pinkTheme?: boolean;
  // 002 专属入口叫法（全站导航都用她专属名字，与粉色范围分开）
  wifeNames?: boolean;
  // 导航正中间的活体 AI（悬浮 AI 本人）
  companionEdition?: CompanionEdition | null;
  onOpenAiChat?: () => void;
}

interface NavItem {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string }>;
  zh: string;
  en: string;
  ar: string;
}

const SIDE_ITEMS: NavItem[] = [
  { id: 'library', tab: 'library', icon: BookOpen, zh: '燃灯书库', en: 'Library', ar: 'المكتبة' },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, zh: '语言中心', en: 'Language', ar: 'اللغات' },
  { id: 'comm', tab: 'chat', icon: MessageCircle, zh: '通讯', en: 'Connect', ar: 'التواصل' },
  { id: 'music', tab: 'venus', icon: Music, zh: '音乐', en: 'Music', ar: 'الموسيقى' },
  { id: 'video', tab: 'video', icon: Clapperboard, zh: '视频', en: 'Videos', ar: 'الفيديو' },
];

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
  unreadCommCount = 0,
  pinkTheme = false,
  wifeNames,
  companionEdition = null,
  onOpenAiChat,
}) => {
  const useWifeNames = wifeNames ?? pinkTheme;
  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    // 002 专属模块名（只改她看到的入口文字；粉色只在主页，叫法全站一致）
    if (useWifeNames) {
      const wifeZh: Record<string, string> = { library: '晓晓的书库', language: '晓晓的语言中心', comm: '晓晓的电话厅', music: '晓晓的音乐馆', video: '晓晓的影视馆' };
      if (wifeZh[item.id]) return wifeZh[item.id];
    }
    return item.zh;
  };

  // 中间 AI 跟随说话状态（口型同步），平时自己活动
  const [aiPhase, setAiPhase] = useState<string>('idle');
  useEffect(() => {
    const onPhase = (e: Event) => {
      const p = (e as CustomEvent<{ phase?: string }>).detail?.phase;
      if (p) setAiPhase(p);
    };
    window.addEventListener('one-companion-phase', onPhase);
    return () => window.removeEventListener('one-companion-phase', onPhase);
  }, []);

  // 伴侣通知角标：对方呼叫/分享时中间 AI 亮红点
  const [partnerBadge, setPartnerBadge] = useState(false);
  useEffect(() => {
    const onBadge = (e: Event) => {
      setPartnerBadge(Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active));
    };
    window.addEventListener('one-partner-notice-badge', onBadge);
    return () => window.removeEventListener('one-partner-notice-badge', onBadge);
  }, []);

  const renderSideItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const label = getLabel(item);
    const showUnread = item.id === 'comm' && unreadCommCount > 0;
    const badgeText = unreadCommCount > 99 ? '99+' : String(unreadCommCount);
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
  };

  return (
    <nav
      aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
      className="lg:hidden fixed inset-x-0 bottom-0 z-[52] pointer-events-none pl-[max(0.75rem,var(--one-safe-left))] pr-[max(0.75rem,var(--one-safe-right))] pb-[max(0.55rem,var(--one-safe-bottom))] pt-1 sm:pl-[max(1.5rem,var(--one-safe-left))] sm:pr-[max(1.5rem,var(--one-safe-right))] sm:pb-[max(0.75rem,var(--one-safe-bottom))]"
    >
      <div
        className={`pointer-events-auto mx-auto grid w-full max-w-[480px] md:max-w-[560px] lg:max-w-[620px] grid-cols-6 items-center rounded-[24px] border px-2 py-1 backdrop-blur-2xl ${
          pinkTheme
            ? 'border-pink-200/80 bg-white/88 text-rose-500 shadow-[0_14px_40px_rgba(244,114,182,0.28),inset_0_1px_0_rgba(255,255,255,0.7)]'
            : 'border-sky-300/22 bg-[#061020]/70 text-slate-100 shadow-[0_14px_40px_rgba(2,8,22,0.58),inset_0_1px_0_rgba(186,230,253,0.16)]'
        }`}
        style={{ WebkitBackdropFilter: 'blur(22px)' }}
      >
        {renderSideItem(SIDE_ITEMS[0])}
        {renderSideItem(SIDE_ITEMS[1])}
        {/* 正中间：活体 AI 本人，点开进入全屏聊天 */}
        <button
          type="button"
          onClick={() => onOpenAiChat?.()}
          aria-label={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
          title={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
          className="group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 transition-transform duration-150 cursor-pointer active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60"
        >
          <span className="relative block -mt-3 transition-transform duration-200 group-hover:scale-[1.06]">
            {companionEdition ? (
              <CompanionAvatar edition={companionEdition} size={44} phase={aiPhase} />
            ) : (
              <span className="flex h-[44px] w-[44px] items-center justify-center text-[15px] font-bold text-sky-600">AI</span>
            )}
            {partnerBadge && (
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center"
              >
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-70" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white/90" />
              </span>
            )}
          </span>
          <span
            className={`max-w-full truncate whitespace-nowrap text-[10.5px] font-semibold leading-none tracking-[0.03em] ${
              pinkTheme ? 'text-rose-500' : 'text-sky-300'
            }`}
          >
            ONE AI
          </span>
        </button>
        {renderSideItem(SIDE_ITEMS[2])}
        {renderSideItem(SIDE_ITEMS[3])}
        {renderSideItem(SIDE_ITEMS[4])}
      </div>
    </nav>
  );
};

export default HomeBottomNav;

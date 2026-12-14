import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Globe,
  Home,
  Languages,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { CompanionAvatar } from '../ai/CompanionAvatar.tsx';
import { Magnetic } from '../ui/interactions.tsx';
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
  // 2026-12-11 游客藏通讯：游客不显示通话/通讯入口（该格留空占位，中间 AI 保持居中）
  hideCommunication?: boolean;
}

interface NavItem {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; absoluteStrokeWidth?: boolean }>;
  zh: string;
  en: string;
  ar: string;
}

// 定版导航（2026-12-01 00:36 用户定版）：庭院 / 书库 / ONE AI（中间突出）/ 语言 / 通话。
// 底部去掉「设置」：设置页本身保留，桌面侧栏仍有入口；手机/平板待定新入口。
// 通话 = 通讯中心（tab 'chat'）。音乐/视频入口保留在主页房间卡与快捷圈、桌面侧栏，不丢功能。
const SIDE_ITEMS: NavItem[] = [
  { id: 'home', tab: 'globe', icon: Home, zh: '庭院', en: 'Home', ar: 'الفناء' },
  { id: 'library', tab: 'library', icon: BookOpen, zh: '书库', en: 'Library', ar: 'المكتبة' },
  { id: 'language', tab: 'arabic-learning', icon: Globe, zh: '语言', en: 'Language', ar: 'اللغات' },
  { id: 'interpreter', tab: 'interpreter', icon: Languages, zh: '实时翻译', en: 'Translate', ar: 'ترجمة' },
];

export const HomeBottomNav: React.FC<HomeBottomNavProps> = ({
  lang,
  currentTab,
  onSelectTab,
  pinkTheme = false,
  wifeNames,
  companionEdition = null,
  onOpenAiChat,
  hideCommunication: _hideCommunication = false,
}) => {
  const useWifeNames = wifeNames ?? pinkTheme;
  const getLabel = (item: NavItem) => {
    if (lang === 'ar') return item.ar;
    if (lang === 'en') return item.en;
    // 002 入口文字与全站一致（Boss 2026-12-01 定版：专属叫法取消，粉色保留）
    if (useWifeNames) {
      const wifeZh: Record<string, string> = { library: '书库', language: '语言', interpreter: '实时翻译' };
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

  // Interactions 36 · 28 Tab Bar：选中胶囊在五格间滑移（002 粉色保留原样式不加胶囊）
  const navBoxRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const box = navBoxRef.current; if (!box || pinkTheme) { setPill(null); return; }
    const measure = () => {
      const active = box.querySelector<HTMLElement>('button[aria-current="page"]');
      if (active) setPill({ left: active.offsetLeft, width: active.offsetWidth });
      else setPill(null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [currentTab, pinkTheme]);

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
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.tab)}
        aria-current={active ? 'page' : undefined}
        title={label}
        className={`group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-1.5 rounded-2xl px-1.5 py-1.5 transition-[color,background-color,scale] duration-150 ease-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
          active
            ? pinkTheme ? 'bg-pink-100/80 text-rose-500' : 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)]'
            : pinkTheme ? 'text-rose-400/80 hover:text-rose-500 active:scale-[0.96]' : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] active:scale-[0.96]'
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
    <nav
      aria-label={lang === 'zh' ? '底部主导航' : 'Bottom primary navigation'}
      className="lg:hidden fixed inset-x-0 bottom-0 z-[52] pointer-events-none pl-[max(0.75rem,var(--one-safe-left))] pr-[max(0.75rem,var(--one-safe-right))] pb-[max(0.55rem,var(--one-safe-bottom))] pt-1 sm:pl-[max(1.5rem,var(--one-safe-left))] sm:pr-[max(1.5rem,var(--one-safe-right))] sm:pb-[max(0.75rem,var(--one-safe-bottom))]"
    >
      <div
        ref={navBoxRef}
        className={`pointer-events-auto relative mx-auto grid w-full max-w-[480px] md:max-w-[560px] lg:max-w-[620px] grid-cols-5 items-center rounded-[24px] border px-2 py-1 ${
          pinkTheme
            ? 'border-pink-200/80 bg-white/88 text-rose-500 shadow-[var(--i2-pink-shadow-md)] backdrop-blur-2xl'
            : 'i2-glass-nav text-[var(--i2-text)]'
        }`}
      >
        {pill && <span className="one-tabbar-pill" style={{ left: pill.left, width: pill.width, top: 4, bottom: 4 }} aria-hidden="true" />}
        {renderSideItem(SIDE_ITEMS[0])}
        {renderSideItem(SIDE_ITEMS[1])}
        {/* 正中间：活体 AI 本人，点开进入全屏聊天（Interactions 36 · 14 Magnetic 磁吸） */}
        <Magnetic className="flex justify-center">
        <button
          type="button"
          onClick={() => onOpenAiChat?.()}
          aria-label={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
          title={lang === 'zh' ? '和 ONE AI 聊天' : 'Chat with ONE AI'}
          className="group relative flex min-h-[54px] sm:min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1 transition-transform duration-150 ease-out cursor-pointer active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]"
        >
          <span
            className={`relative block -mt-3 -translate-y-[5px] rounded-full transition-transform duration-200 group-hover:scale-[1.06] ${
              pinkTheme ? 'ring-2 ring-rose-300' : 'ring-2 ring-[var(--i2-seal,var(--i2-brand))]'
            }`}
          >
            {companionEdition ? (
              <CompanionAvatar edition={companionEdition} size={42} phase={aiPhase} />
            ) : (
              <span className="flex h-[42px] w-[42px] items-center justify-center text-[15px] font-bold text-[var(--i2-brand)]">AI</span>
            )}
            {partnerBadge && (
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center"
              >
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--i2-brand)] opacity-70" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--i2-brand)] ring-2 ring-[var(--i2-bg-secondary)]" />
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
        {renderSideItem(SIDE_ITEMS[2])}
        {renderSideItem(SIDE_ITEMS[3])}
      </div>
    </nav>
  );
};

export default HomeBottomNav;

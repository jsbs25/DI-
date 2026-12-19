import React from 'react';
import {
  BookOpen,
  Compass,
  Globe2,
  GraduationCap,
  Languages,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Settings,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type { Language } from '../../types/index.ts';
import { ParadiseBrandEmblem } from '../brand/ParadiseBrandEmblem.tsx';

interface Props {
  currentTab: string;
  onSelectTab: (tab: string) => void;
  lang: Language;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  hidden?: boolean;
  // 无全局顶栏的页（AI 中心/实时翻译）侧栏贴顶，不留顶栏高度的空条
  flushTop?: boolean;
  // 2026-12-11 全开放定版：点 logo 按身份分流进私人空间
  onOpenPrivateSpace?: () => void;
  // 002 专属模块名（只改她看到的入口文字）
  wifeNames?: boolean;
  // 2026-12-11 游客藏通讯：游客不显示通讯中心入口
  hideCommunication?: boolean;
  // 2026-12-13 浏览器入口只留 001/002，普通人不显示
  hideBrowser?: boolean;
}

type NavItem = {
  id: string;
  tab: string;
  icon: React.ComponentType<{ className?: string }>;
  label: { zh: string; en: string; ar: string };
};

const HOME_ITEM: NavItem = {
  id: 'home',
  tab: 'globe',
  icon: Globe2,
  label: { zh: '主界面', en: 'Home', ar: 'الرئيسية' },
};

const CORE_ITEMS: NavItem[] = [
  { id: 'aihub', tab: 'aihub', icon: Sparkles, label: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' } },
  { id: 'interpreter', tab: 'interpreter', icon: Languages, label: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' } },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, label: { zh: '语言中心', en: 'Language', ar: 'مركز اللغات' } },
  { id: 'library', tab: 'library', icon: BookOpen, label: { zh: '书库', en: 'Library', ar: 'المكتبة' } },
  { id: 'research', tab: 'research', icon: Compass, label: { zh: '研究中心', en: 'Research', ar: 'البحث' } },
  { id: 'media', tab: 'media', icon: PlayCircle, label: { zh: '媒体空间', en: 'Media', ar: 'الوسائط' } },
  { id: 'chat', tab: 'chat', icon: MessageCircle, label: { zh: '通讯中心', en: 'Messages', ar: 'مركز التواصل' } },
  { id: 'browser', tab: 'one-web', icon: Globe2, label: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' } },
];

// 阶段 3：侧栏底部补个人/设置入口（与手机导航同一套页签）
const ACCOUNT_ITEMS: NavItem[] = [
  { id: 'profile', tab: 'profile', icon: UserRound, label: { zh: '个人主页', en: 'Profile', ar: 'الملف الشخصي' } },
  { id: 'settings', tab: 'settings', icon: Settings, label: { zh: '设置', en: 'Settings', ar: 'الإعدادات' } },
];

function labelOf(item: NavItem, lang: Language): string {
  if (lang === 'ar') return item.label.ar;
  if (lang === 'en') return item.label.en;
  return item.label.zh;
}

export const DesktopSidebar: React.FC<Props> = ({
  currentTab,
  onSelectTab,
  lang,
  collapsed,
  onToggleCollapsed,
  hidden,
  flushTop = false,
  wifeNames = false,
  hideCommunication = false,
  hideBrowser = false,
  onOpenPrivateSpace,
}) => {
  if (hidden) return null;

  const visibleCoreItems = CORE_ITEMS.filter((item) => !(hideCommunication && item.tab === 'chat') && !(hideBrowser && item.tab === 'one-web'));

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = currentTab === item.tab;
    const wifeZh: Record<string, string> = { library: '书库', language: '语言中心', music: '音乐', chat: '通讯中心' };
    const label = wifeNames && lang === 'zh' && wifeZh[item.id] ? wifeZh[item.id] : labelOf(item, lang);
    return (
      <button
        key={item.id}
        type="button"
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={() => onSelectTab(item.tab)}
        className={`group relative flex w-full items-center ${collapsed ? 'justify-center' : 'gap-3'} rounded-xl px-3 py-2.5 text-[13px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)] ${
          active
            ? 'bg-[var(--i2-brand-soft)] text-[var(--i2-text)] border border-[var(--i2-border)]'
            : 'text-[var(--i2-text-secondary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] border border-transparent'
        }`}
      >
        <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-[var(--i2-brand)]' : 'text-[var(--i2-text-tertiary)] group-hover:text-[var(--i2-text-secondary)]'}`} />
        {!collapsed && <span className="truncate">{label}</span>}
        {active && !collapsed && <span aria-hidden="true" className="qh-seal ml-auto" />}
        {collapsed && (
          <span
            role="tooltip"
            className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1 text-xs font-medium text-[var(--i2-text)] shadow-md opacity-0 translate-x-[-4px] transition-all duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0"
          >
            {label}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside
      className={`i2-glass hidden lg:flex fixed left-0 ${flushTop ? 'top-[var(--one-safe-top)]' : 'top-[calc(var(--one-topbar-h)+var(--one-safe-top))]'} bottom-0 z-[54] flex-col text-[var(--i2-text)] transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[232px]'
      }`}
    >
      {/* 侧栏从顶栏下方开始（2026-12-01 平板顶部修复）：原先 top-0 顶到屏顶，
          侧栏头部（logo 行）压在固定顶栏玻璃底下被 backdrop 双重模糊；
          安全区由顶栏统一承担，这里不再用裸 env()。 */}
      <div className={`flex h-[52px] items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} border-b border-[var(--i2-separator)]`}>
        <button type="button" onClick={() => { if (onOpenPrivateSpace) onOpenPrivateSpace(); else onSelectTab('globe'); }} title={lang === 'zh' ? '私人空间' : 'Private Space'} className="flex items-center gap-2 cursor-pointer">
          <ParadiseBrandEmblem surface="garden-night" variant="medallion" size={24} />
          {!collapsed && <span className="text-[11px] font-semibold tracking-[0.18em] text-[var(--i2-text)]">ONE</span>}
          {!collapsed && <span className="qh-sealmark" aria-hidden="true">独一</span>}
        </button>
        {!collapsed && (
          <button type="button" onClick={onToggleCollapsed} aria-label={lang === 'en' ? 'Collapse sidebar' : '收起侧边栏'} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer" title={lang === 'en' ? 'Collapse' : '收起'}>
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>
      {collapsed && (
        <div className="px-2 py-2 border-b border-[var(--i2-separator)]">
          <button type="button" onClick={onToggleCollapsed} className="mx-auto flex rounded-lg p-2 text-[var(--i2-text-tertiary)] hover:bg-[var(--i2-fill-secondary)] hover:text-[var(--i2-text)] cursor-pointer" title={lang === 'en' ? 'Expand' : '展开'}>
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}
      <nav className="flex-1 overflow-y-auto px-2 py-3">
        <div className="space-y-1">
          {renderItem(HOME_ITEM)}
        </div>
        <div className="qh-rule my-3 mx-2" />
        <div className="space-y-1">
          {!collapsed && (
            <div className="qh-label px-3 pb-1 pt-1">
              {lang === 'en' ? 'Spaces' : lang === 'ar' ? 'المساحات' : '空间'}
            </div>
          )}
          {visibleCoreItems.map(renderItem)}
        </div>
      </nav>
      <div className="border-t border-[var(--i2-separator)] px-2 py-2">
        <div className="space-y-1">
          {ACCOUNT_ITEMS.map(renderItem)}
        </div>
      </div>
    </aside>
  );
};

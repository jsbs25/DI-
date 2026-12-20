import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  Compass,
  Film,
  Gamepad2,
  Globe2,
  GraduationCap,
  Languages,
  MessageCircle,
  Moon,
  Network,
  Palette,
  PenTool,
  Radar,
  Settings,
  Sparkles,
  UserRound,
  Users2,
} from 'lucide-react';

export type NavGroupId = 'workbench' | 'learning' | 'explore' | 'more';

export type NavItem = {
  id: string;
  tab: string;
  icon: LucideIcon;
  label: { zh: string; en: string; ar: string };
  mobilePrimary?: boolean;
  desktopPrimary?: boolean;
  requiresAuth?: boolean;
  vipOnly?: boolean;
};

export type NavGroup = {
  id: NavGroupId;
  label: { zh: string; en: string; ar: string };
  collapsible?: boolean;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'workbench',
    label: { zh: '核心工作台', en: 'Workbench', ar: 'مساحة العمل' },
    items: [
      { id: 'home', tab: 'globe', icon: Globe2, label: { zh: '主界面', en: 'Home', ar: 'الرئيسية' }, mobilePrimary: true, desktopPrimary: true },
      { id: 'aihub', tab: 'aihub', icon: Sparkles, label: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' }, mobilePrimary: true, desktopPrimary: true },
      { id: 'interpreter', tab: 'interpreter', icon: Languages, label: { zh: '实时翻译', en: 'Live Translate', ar: 'الترجمة الفورية' }, mobilePrimary: true, desktopPrimary: true },
    ],
  },
  {
    id: 'learning',
    label: { zh: '学习与阅读', en: 'Study & Read', ar: 'التعلّم والقراءة' },
    items: [
      { id: 'library', tab: 'library', icon: BookOpen, label: { zh: '图书馆', en: 'Library', ar: 'المكتبة' }, mobilePrimary: true, desktopPrimary: true },
      { id: 'language', tab: 'arabic-learning', icon: GraduationCap, label: { zh: '语言中心', en: 'Language', ar: 'مركز اللغات' }, mobilePrimary: true, desktopPrimary: true },
      { id: 'knowledge', tab: 'knowledge', icon: Network, label: { zh: '知识星图', en: 'Knowledge', ar: 'المعرفة' }, desktopPrimary: true },
    ],
  },
  {
    id: 'explore',
    label: { zh: '沟通与探索', en: 'Connect & Explore', ar: 'التواصل والاستكشاف' },
    items: [
      { id: 'chat', tab: 'chat', icon: MessageCircle, label: { zh: '通讯中心', en: 'Messages', ar: 'مركز التواصل' }, desktopPrimary: true, requiresAuth: true },
      { id: 'browser', tab: 'one-web', icon: Globe2, label: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' }, vipOnly: true },
      { id: 'saturn', tab: 'saturn', icon: Film, label: { zh: '影音空间', en: 'Cinema', ar: 'السينما' }, desktopPrimary: true },
      { id: 'moon', tab: 'moon', icon: Moon, label: { zh: '天文观星', en: 'Observatory', ar: 'المرصد' }, desktopPrimary: true },
    ],
  },
  {
    id: 'more',
    label: { zh: '创作与更多', en: 'Create & More', ar: 'الإبداع والمزيد' },
    collapsible: true,
    items: [
      { id: 'feed', tab: 'feed', icon: Compass, label: { zh: '全球动态', en: 'Feed', ar: 'الأخبار' } },
      { id: 'creator', tab: 'creator', icon: PenTool, label: { zh: '创作中心', en: 'Creator', ar: 'الإنشاء' } },
      { id: 'game', tab: 'game', icon: Gamepad2, label: { zh: '游戏空间', en: 'Games', ar: 'الألعاب' } },
      { id: 'community', tab: 'community', icon: Users2, label: { zh: '社区', en: 'Community', ar: 'المجتمع' } },
      { id: 'crawler', tab: 'crawler', icon: Radar, label: { zh: '信息采集', en: 'Crawler', ar: 'الزاحف' } },
      { id: 'network', tab: 'network', icon: Network, label: { zh: '网络中心', en: 'Network', ar: 'الشبكة' } },
      { id: 'brand', tab: 'brand', icon: Palette, label: { zh: '品牌理念', en: 'Brand', ar: 'الهوية' } },
    ],
  },
];

export const ACCOUNT_NAV: NavItem[] = [
  { id: 'profile', tab: 'profile', icon: UserRound, label: { zh: '个人主页', en: 'Profile', ar: 'الملف الشخصي' } },
  { id: 'settings', tab: 'settings', icon: Settings, label: { zh: '设置与安全', en: 'Settings', ar: 'الإعدادات' } },
];

export const PRIMARY_NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.mobilePrimary);
export const EXPLORE_NAV: NavItem[] = NAV_GROUPS.find((g) => g.id === 'explore')?.items || [];
export const MORE_NAV: NavItem[] = NAV_GROUPS.find((g) => g.id === 'more')?.items || [];
export const ALL_NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), ...ACCOUNT_NAV];

export function isNavItemVisible(
  item: NavItem,
  opts: { hideCommunication?: boolean; hideBrowser?: boolean },
): boolean {
  if (opts.hideCommunication && item.requiresAuth) return false;
  if (opts.hideBrowser && item.vipOnly) return false;
  return true;
}

export function navLabel(item: { label: { zh: string; en: string; ar: string } }, lang: 'zh' | 'en' | 'ar' | string): string {
  if (lang === 'ar') return item.label.ar;
  if (lang === 'en') return item.label.en;
  return item.label.zh;
}

export function isTabActive(currentTab: string, tab: string): boolean {
  if (tab === 'globe') return currentTab === 'globe';
  return currentTab === tab;
}

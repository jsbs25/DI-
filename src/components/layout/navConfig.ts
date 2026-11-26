import type { LucideIcon } from 'lucide-react';
import {
  Sparkles,
  MessageCircle,
  GraduationCap,
  BookOpen,
  Globe2,
  Search,
  Film,
  Music2,
  Moon,
  Network,
  Radar,
  Palette,
  Compass,
  PenTool,
  Users2,
  Gamepad2,
} from 'lucide-react';

export type NavItem = {
  id: string;
  tab: string;
  icon: LucideIcon;
  label: { zh: string; en: string; ar: string };
  mobilePrimary?: boolean;
  desktopPrimary?: boolean;
};

export const PRIMARY_NAV: NavItem[] = [
  { id: 'home', tab: 'globe', icon: Globe2, label: { zh: '主页', en: 'Home', ar: 'الرئيسية' }, mobilePrimary: true, desktopPrimary: true },
  { id: 'aihub', tab: 'aihub', icon: Sparkles, label: { zh: 'ONE AI', en: 'ONE AI', ar: 'الذكاء' }, mobilePrimary: true, desktopPrimary: true },
  { id: 'chat', tab: 'chat', icon: MessageCircle, label: { zh: '通讯', en: 'Messages', ar: 'التواصل' }, mobilePrimary: true, desktopPrimary: true },
  { id: 'language', tab: 'arabic-learning', icon: GraduationCap, label: { zh: '语言', en: 'Language', ar: 'اللغات' }, mobilePrimary: true, desktopPrimary: true },
  { id: 'library', tab: 'library', icon: BookOpen, label: { zh: '图书馆', en: 'Library', ar: 'المكتبة' }, mobilePrimary: true, desktopPrimary: true },
];

export const EXPLORE_NAV: NavItem[] = [
  { id: 'browser', tab: 'browser', icon: Search, label: { zh: '浏览器', en: 'Browser', ar: 'المتصفح' }, desktopPrimary: true },
  { id: 'saturn', tab: 'saturn', icon: Film, label: { zh: '影音', en: 'Cinema', ar: 'السينما' }, desktopPrimary: true },
  { id: 'venus', tab: 'venus', icon: Music2, label: { zh: '音乐', en: 'Music', ar: 'الموسيقى' }, desktopPrimary: true },
  { id: 'moon', tab: 'moon', icon: Moon, label: { zh: '观星', en: 'Observatory', ar: 'المرصد' }, desktopPrimary: true },
  { id: 'knowledge', tab: 'knowledge', icon: Network, label: { zh: '知识', en: 'Knowledge', ar: 'المعرفة' }, desktopPrimary: true },
];

export const MORE_NAV: NavItem[] = [
  { id: 'feed', tab: 'feed', icon: Compass, label: { zh: '动态', en: 'Feed', ar: 'الأخبار' } },
  { id: 'creator', tab: 'creator', icon: PenTool, label: { zh: '创作', en: 'Creator', ar: 'الإنشاء' } },
  { id: 'video', tab: 'video', icon: Film, label: { zh: '视频', en: 'Video', ar: 'الفيديو' } },
  { id: 'game', tab: 'game', icon: Gamepad2, label: { zh: '游戏', en: 'Games', ar: 'الألعاب' } },
  { id: 'community', tab: 'community', icon: Users2, label: { zh: '社区', en: 'Community', ar: 'المجتمع' } },
  { id: 'crawler', tab: 'crawler', icon: Radar, label: { zh: '采集', en: 'Crawler', ar: 'الزاحف' } },
  { id: 'network', tab: 'network', icon: Network, label: { zh: '网络中心', en: 'Network', ar: 'الشبكة' } },
  { id: 'brand', tab: 'brand', icon: Palette, label: { zh: '品牌', en: 'Brand', ar: 'الهوية' } },
];

export const ALL_NAV: NavItem[] = [...PRIMARY_NAV, ...EXPLORE_NAV, ...MORE_NAV];

export function navLabel(item: NavItem, lang: 'zh' | 'en' | 'ar' | string): string {
  if (lang === 'ar') return item.label.ar;
  if (lang === 'en') return item.label.en;
  return item.label.zh;
}

export function isTabActive(currentTab: string, tab: string): boolean {
  if (tab === 'globe') return currentTab === 'globe';
  return currentTab === tab;
}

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
  { id: 'venus', tab: 'venus', icon: Music2, label: { zh: '音乐', en: 'Music', ar: 'الموسيقى' }, desktopPrimary: true },
  { id: 'video', tab: 'video', icon: Film, label: { zh: '视频', en: 'Video', ar: 'الفيديو' }, desktopPrimary: true },
];

export const MORE_NAV: NavItem[] = [];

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
